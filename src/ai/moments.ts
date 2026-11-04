/**
 * Moment scoring for Auto Clips.
 *
 * This is deliberately local and explainable: it scores source time using the
 * analysis artifacts the app can actually compute offline (loudness, silence,
 * beat onsets, shot boundaries, transcript density/keywords) and returns ranked
 * candidate windows with a human-readable reason. The planner model then picks
 * from these real candidates instead of inventing timestamps.
 */
import type { MediaAsset } from '../core/types';
import type { AudioAnalysis, MediaAnalysis, MomentCandidate, ShotAnalysis, TranscriptionSegment } from './types';

export interface MomentScoringInput {
  analysis?: MediaAnalysis;
  media?: MediaAsset[];
  transcript?: TranscriptionSegment[];
  /** override the analysed source duration */
  sourceDuration?: number;
}

export interface MomentSelectionOptions {
  maxClips: number;
  targetDuration?: number;
  minDuration?: number;
  maxDuration?: number;
}

const DEFAULT_MIN_DURATION = 2.5;
const DEFAULT_MAX_DURATION = 8;
const DEFAULT_WINDOW = 4;
const MAX_SCORED_CANDIDATES = 120;

/** Words that usually mark a strong short-form moment. */
const HOOK_WORDS = [
  'amazing',
  'incredible',
  'insane',
  'secret',
  'mistake',
  'never',
  'always',
  'best',
  'worst',
  'how',
  'why',
  'because',
  'important',
  'actually',
  'free',
  'money',
  'time',
  'first',
  'last',
  'finally',
  'honestly',
  'literally',
  'remember',
  'stop',
  'start',
  'love',
  'hate',
];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function sourceDurationOf(input: MomentScoringInput): number {
  if (input.sourceDuration && input.sourceDuration > 0) return input.sourceDuration;
  const analyzed = input.analysis?.shots?.duration;
  if (analyzed && analyzed > 0) return analyzed;
  const loudness = input.analysis?.audio?.loudness;
  if (loudness && loudness.length > 0) return loudness.length;
  const transcriptEnd = (input.transcript ?? input.analysis?.transcript ?? []).reduce(
    (max, segment) => Math.max(max, segment.end),
    0,
  );
  if (transcriptEnd > 0) return transcriptEnd;
  return (input.media ?? []).reduce((max, asset) => Math.max(max, asset.duration), 0);
}

function secondsArray(length: number): number[] {
  return new Array<number>(Math.max(0, Math.ceil(length))).fill(0);
}

function nearestBeatDistance(time: number, beats: number[]): number {
  if (beats.length === 0) return Number.POSITIVE_INFINITY;
  let low = 0;
  let high = beats.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (beats[middle] < time) low = middle + 1;
    else high = middle;
  }
  let distance = Math.abs(beats[low] - time);
  if (low > 0) distance = Math.min(distance, Math.abs(beats[low - 1] - time));
  return distance;
}

function nearestShotDistance(time: number, shots: number[]): number {
  if (shots.length === 0) return Number.POSITIVE_INFINITY;
  return nearestBeatDistance(time, shots);
}

function transcriptText(segment: TranscriptionSegment): string {
  return segment.text.trim();
}

function keywordScore(text: string): number {
  const lower = text.toLowerCase();
  let hits = 0;
  for (const word of HOOK_WORDS) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(lower)) hits += 1;
  }
  if (/\d/.test(text)) hits += 0.5;
  if (/[?!]/.test(text)) hits += 0.5;
  return clamp01(hits / 3);
}

interface Signals {
  duration: number;
  loudness: number[];
  motion: number[];
  speech: number[];
  beats: number[];
  shots: number[];
  transcript: TranscriptionSegment[];
}

function buildSignals(input: MomentScoringInput, duration: number): Signals {
  const audio: AudioAnalysis | undefined = input.analysis?.audio;
  const shots: ShotAnalysis | undefined = input.analysis?.shots;
  const transcript = input.transcript ?? input.analysis?.transcript ?? [];

  const loudness = audio?.loudness?.length ? audio.loudness.map(clamp01) : secondsArray(duration).fill(0);
  // Normalise loudness to its own range so quiet recordings still get contrast.
  const maxLoud = loudness.reduce((max, value) => Math.max(max, value), 0);
  const normalisedLoudness = maxLoud > 0.02 ? loudness.map((value) => clamp01(value / maxLoud)) : loudness;

  const motion = shots?.motion?.length ? shots.motion.map(clamp01) : secondsArray(duration).fill(0);

  const speech = secondsArray(duration);
  for (const segment of transcript) {
    const from = Math.max(0, Math.floor(segment.start));
    const to = Math.min(speech.length, Math.ceil(segment.end));
    for (let second = from; second < to; second += 1) {
      const overlapStart = Math.max(segment.start, second);
      const overlapEnd = Math.min(segment.end, second + 1);
      if (overlapEnd > overlapStart) speech[second] = clamp01(speech[second] + (overlapEnd - overlapStart));
    }
  }

  return {
    duration,
    loudness: normalisedLoudness,
    motion,
    speech,
    beats: (audio?.beats ?? []).filter((time) => Number.isFinite(time)).sort((a, b) => a - b),
    shots: (shots?.shots ?? []).filter((time) => Number.isFinite(time)).sort((a, b) => a - b),
    transcript: [...transcript].sort((a, b) => a.start - b.start),
  };
}

function silenceOverlap(analysis: AudioAnalysis | undefined, start: number, end: number): number {
  if (!analysis?.silence?.length) return 0;
  let overlap = 0;
  for (const range of analysis.silence) {
    const from = Math.max(start, range.start);
    const to = Math.min(end, range.end);
    if (to > from) overlap += to - from;
  }
  return clamp01(overlap / Math.max(0.001, end - start));
}

function scoreWindow(
  signals: Signals,
  start: number,
  end: number,
  analysis: AudioAnalysis | undefined,
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  const span = Math.max(0.001, end - start);
  let loud = 0;
  let motion = 0;
  let speech = 0;
  let seconds = 0;
  for (let second = Math.floor(start); second < Math.ceil(end); second += 1) {
    const overlap = Math.max(0, Math.min(end, second + 1) - Math.max(start, second));
    if (overlap <= 0) continue;
    const weight = overlap;
    loud += (signals.loudness[second] ?? 0) * weight;
    motion += (signals.motion[second] ?? 0) * weight;
    speech += (signals.speech[second] ?? 0) * weight;
    seconds += weight;
  }
  const norm = seconds > 0 ? seconds : span;
  const loudAvg = clamp01(loud / norm);
  const motionAvg = clamp01(motion / norm);
  const speechCoverage = clamp01(speech / norm);
  if (loudAvg > 0.55) reasons.push('loud/energetic');
  if (motionAvg > 0.5) reasons.push('high motion');
  if (speechCoverage > 0.6) reasons.push('continuous speech');

  const beatDistance = nearestBeatDistance(start, signals.beats);
  const beatBonus = Number.isFinite(beatDistance) ? clamp01(1 - beatDistance / 0.4) : 0;
  if (beatBonus > 0.6) reasons.push('starts on a beat');

  const shotDistance = nearestShotDistance(start, signals.shots);
  const shotBonus = Number.isFinite(shotDistance) ? clamp01(1 - shotDistance / 0.5) : 0;
  if (shotBonus > 0.6) reasons.push('starts on a shot boundary');

  const silent = silenceOverlap(analysis, start, end);
  if (silent > 0.35) reasons.push(`${Math.round(silent * 100)}% silence`);

  // Transcript content in the window
  let words = 0;
  let text = '';
  for (const segment of signals.transcript) {
    const from = Math.max(start, segment.start);
    const to = Math.min(end, segment.end);
    if (to > from) {
      text += ` ${transcriptText(segment)}`;
      words += transcriptText(segment).split(/\s+/).filter(Boolean).length;
    }
  }
  const wordsPerSecond = words / span;
  const contentScore = clamp01(wordsPerSecond / 3.5);
  const hook = text ? keywordScore(text) : 0;
  if (hook > 0.4) reasons.push('strong spoken hook');

  const base =
    0.28 * loudAvg +
    0.2 * motionAvg +
    0.16 * speechCoverage +
    0.1 * contentScore +
    0.1 * hook +
    0.09 * beatBonus +
    0.07 * shotBonus -
    0.22 * silent;

  return { score: clamp01(base), reasons };
}

function titleFor(signals: Signals, start: number, end: number): string | undefined {
  const overlapping = signals.transcript.filter((segment) => segment.end > start && segment.start < end);
  if (overlapping.length === 0) return undefined;
  const words = overlapping
    .map((segment) => transcriptText(segment))
    .join(' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 7);
  if (words.length === 0) return undefined;
  const title = words.join(' ');
  return title.length > 48 ? `${title.slice(0, 45)}…` : title;
}

/**
 * Score the source and return ranked candidate windows (score 0..1).
 * Returns [] when there is no analysis to score — the caller must not invent
 * candidates in that case.
 */
export function scoreMoments(input: MomentScoringInput): MomentCandidate[] {
  const hasAnySignal = Boolean(
    input.analysis?.shots || input.analysis?.audio || (input.analysis?.transcript?.length ?? 0) > 0 || (input.transcript?.length ?? 0) > 0,
  );
  if (!hasAnySignal) return [];

  const duration = sourceDurationOf(input);
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const signals = buildSignals(input, duration);
  const transcript = signals.transcript;

  const windows: { start: number; end: number }[] = [];

  if (transcript.length > 0) {
    for (let index = 0; index < transcript.length; index += 1) {
      const segment = transcript[index];
      const next = transcript[index + 1];
      const start = Math.max(0, segment.start);
      const naturalEnd = next ? Math.min(next.start, start + DEFAULT_MAX_DURATION) : Math.min(duration, start + DEFAULT_WINDOW);
      const end = Math.min(duration, Math.max(start + DEFAULT_MIN_DURATION, naturalEnd));
      if (end <= start) continue;
      windows.push({ start: round3(start), end: round3(Math.min(end, start + DEFAULT_MAX_DURATION)) });
    }
  }

  // Beat/shot anchored windows even without a transcript.
  const anchors = new Set<number>();
  for (const beat of signals.beats.slice(0, 200)) anchors.add(round3(beat));
  for (const shot of signals.shots.slice(0, 200)) anchors.add(round3(shot));
  if (anchors.size === 0 && windows.length === 0) {
    for (let start = 0; start < duration; start += DEFAULT_WINDOW) anchors.add(round3(start));
  }
  for (const anchor of anchors) {
    if (anchor >= duration) continue;
    const end = Math.min(duration, anchor + DEFAULT_WINDOW);
    if (end <= anchor) continue;
    if (windows.some((window) => Math.abs(window.start - anchor) < 0.75)) continue;
    windows.push({ start: anchor, end: round3(end) });
  }

  const scored: MomentCandidate[] = [];
  for (const window of windows) {
    if (window.end - window.start < DEFAULT_MIN_DURATION - 0.01) continue;
    const { score, reasons } = scoreWindow(signals, window.start, window.end, input.analysis?.audio);
    const title = titleFor(signals, window.start, window.end);
    scored.push({
      start: window.start,
      duration: round3(window.end - window.start),
      score: Math.round(score * 1000) / 1000,
      reason: reasons.length > 0 ? reasons.join(', ') : 'balanced pacing',
      ...(title ? { title } : {}),
    });
  }

  return scored
    .sort((a, b) => b.score - a.score || a.start - b.start)
    .slice(0, MAX_SCORED_CANDIDATES);
}

/**
 * Greedy non-overlapping pick: best score first, respecting max clips and an
 * optional target duration. Returns the selection in timeline order.
 */
export function selectMoments(candidates: MomentCandidate[], options: MomentSelectionOptions): MomentCandidate[] {
  const maxClips = Math.max(0, Math.floor(options.maxClips));
  if (maxClips === 0 || candidates.length === 0) return [];
  const targetDuration = options.targetDuration && options.targetDuration > 0 ? options.targetDuration : undefined;
  const minDuration = options.minDuration ?? 1;
  const maxDuration = options.maxDuration ?? 30;

  const ranked = [...candidates]
    .filter((candidate) => candidate.duration >= minDuration && candidate.score > 0)
    .sort((a, b) => b.score - a.score || a.start - b.start);

  const selected: MomentCandidate[] = [];
  let total = 0;
  for (const candidate of ranked) {
    if (selected.length >= maxClips) break;
    if (candidate.duration > maxDuration) continue;
    const overlaps = selected.some(
      (chosen) => candidate.start < chosen.start + chosen.duration && chosen.start < candidate.start + candidate.duration,
    );
    if (overlaps) continue;
    selected.push(candidate);
    total += candidate.duration;
    if (targetDuration !== undefined && total >= targetDuration) break;
  }

  // Trim the last clip if it overshoots the target significantly.
  if (targetDuration !== undefined && total > targetDuration * 1.25 && selected.length > 1) {
    const last = selected.pop();
    if (last) total -= last.duration;
  }

  return selected.sort((a, b) => a.start - b.start);
}
