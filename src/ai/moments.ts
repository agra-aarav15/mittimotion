/**
 * Moment scoring for Auto Clips.
 *
 * Deliberately local and explainable: it scores source time using the analysis
 * artifacts the app can actually compute offline (loudness, silence, beat
 * onsets, shot boundaries, transcript density) and returns ranked candidate
 * windows with a human-readable reason. The planner model then picks from these
 * real candidates instead of inventing timestamps.
 *
 * A window is judged with a five-dimension rubric instead of a bag of keywords.
 * Keyword lists reward a line that merely contains "secret"; the rubric also
 * asks whether the line is coherent, whether the delivery carries emotion,
 * whether it hands over something useful, and whether it lands instead of
 * trailing off. Every candidate exposes the dimension scores and the hook
 * archetype behind them, so a bad pick can be argued with.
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

/** How many words from the top of a window count as its hook. */
const HOOK_OPENING_WORDS = 12;

/* ------------------------------------------------------------------- rubric */

export const HOOK_DIMENSIONS = ['hook', 'coherence', 'emotion', 'value', 'payoff'] as const;
export type HookDimension = (typeof HOOK_DIMENSIONS)[number];

/**
 * The weights sum to 1, so a candidate's weighted total is directly its 0..100
 * rubric score. The hook carries the most because the first two seconds decide
 * whether the rest is watched at all.
 */
export const HOOK_RUBRIC_WEIGHTS: Record<HookDimension, number> = {
  hook: 0.3,
  coherence: 0.25,
  emotion: 0.2,
  value: 0.15,
  payoff: 0.1,
};

/** A candidate below this is a clip, not a hook; Auto Clips should not lead with it. */
export const HOOK_SCORE_THRESHOLD = 60;

export type HookDimensionScores = Record<HookDimension, number>;

export type HookArchetypeId = 'contrarian' | 'bold' | 'number' | 'curiosity' | 'weak-generic';

export interface HookArchetype {
  id: HookArchetypeId;
  label: string;
  /** the 0..100 band this archetype usually lands in */
  band: readonly [number, number];
  /** cue words that fire it; reported in the one-line reason */
  cues: readonly string[];
  /** matched against the opening words of a window */
  test: (opening: string) => boolean;
}

/**
 * Ordered by specificity: contrarian lines usually also contain a bold cue, so
 * the sharper pattern has to win, and weak-generic is the catch-all.
 */
export const HOOK_ARCHETYPES: readonly HookArchetype[] = [
  {
    id: 'contrarian',
    label: 'Contrarian hook',
    band: [70, 95],
    cues: ['wrong', 'actually', 'myth', 'mistake', 'overrated', 'underrated', 'nobody', 'stop'],
    test: (opening) =>
      /\b(wrong|actually|myth|mistake|overrated|underrated|stop doing|don'?t (need|bother)|everyone (thinks|believes))\b/i.test(
        opening,
      ),
  },
  {
    id: 'bold',
    label: 'Bold claim hook',
    band: [75, 100],
    cues: ['best', 'worst', 'biggest', 'insane', 'incredible', 'amazing', 'secret', 'truth', 'literally', 'guaranteed', 'free', 'everything', 'everyone', 'always', 'never'],
    test: (opening) =>
      /\b(best|worst|biggest|insane|incredible|amazing|secret|truth|literally|guaranteed|free|everything|everyone|always|never)\b/i.test(
        opening,
      ),
  },
  {
    id: 'number',
    label: 'Numbered hook',
    band: [65, 90],
    cues: ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'hundred', 'thousand', 'percent', 'half', 'double', 'first', 'second', 'third'],
    test: (opening) =>
      /\b\d+(?:\.\d+)?\b|\b(one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|percent|half|double|first|second|third)\b/i.test(
        opening,
      ),
  },
  {
    id: 'curiosity',
    label: 'Curiosity hook',
    band: [60, 85],
    cues: ['how', 'why', 'what', 'if', 'imagine', 'reason', 'turns', 'until'],
    test: (opening) => /\b(how|why|what|if you|imagine|the reason|turns out|until you|here'?s)\b/i.test(opening),
  },
  {
    id: 'weak-generic',
    label: 'Flat opening',
    band: [20, 45],
    cues: [],
    test: () => true,
  },
];

const EMOTION_CUES = [
  'love',
  'hate',
  'scared',
  'afraid',
  'angry',
  'happy',
  'sad',
  'shocked',
  'stunned',
  'insane',
  'crazy',
  'wild',
  'painful',
  'beautiful',
  'terrible',
  'amazing',
  'incredible',
  'furious',
  'devastating',
];

const VALUE_CUES = [
  'how',
  'why',
  'because',
  'secret',
  'trick',
  'step',
  'tip',
  'rule',
  'reason',
  'mistake',
  'learn',
  'save',
  'faster',
  'cheaper',
  'better',
  'fix',
  'build',
  'use',
  'work',
  'start',
  'stop',
  'money',
  'time',
  'free',
  'first',
  'last',
  'finally',
];

const CONCLUSION_CUES = ['so', 'therefore', 'finally', 'result', 'point', 'short', 'means', 'turns'];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function countCues(text: string, cues: readonly string[]): number {
  const lower = text.toLowerCase();
  let hits = 0;
  for (const cue of cues) {
    if (new RegExp(`\\b${cue}\\b`).test(lower)) hits += 1;
  }
  return hits;
}

function countNumbers(text: string): number {
  const matches = text.match(/\b\d+(?:\.\d+)?\b|%/g);
  return matches ? matches.length : 0;
}

function lastWords(text: string, count: number): string {
  const words = text.split(/\s+/).filter(Boolean);
  return words.slice(Math.max(0, words.length - count)).join(' ');
}

/** The archetype whose pattern the opening words match first. */
export function classifyHook(opening: string): HookArchetype {
  const text = opening.trim();
  for (const archetype of HOOK_ARCHETYPES) {
    if (archetype.test(text)) return archetype;
  }
  return HOOK_ARCHETYPES[HOOK_ARCHETYPES.length - 1];
}

/** Cue words actually present in the opening, used to explain the archetype. */
function matchedCues(opening: string, archetype: HookArchetype): string[] {
  const lower = opening.toLowerCase();
  const found = archetype.cues.filter((cue) => new RegExp(`\\b${cue}\\b`).test(lower));
  if (archetype.id === 'number') {
    const numeric = opening.match(/\b\d+(?:\.\d+)?\b|%/);
    if (numeric) found.push(numeric[0]);
  }
  return found.slice(0, 3);
}

function hookDimension(archetype: HookArchetype, cueCount: number): number {
  const [low, high] = archetype.band;
  if (archetype.id === 'weak-generic') return Math.round(low + (high - low) * 0.3);
  // The middle of the band is the baseline; each extra cue supports the read.
  const strength = clamp01(0.55 + 0.15 * Math.min(3, cueCount));
  return Math.round(low + (high - low) * strength);
}

function rubricReason(archetype: HookArchetype, cues: string[], hasSpeech: boolean): string {
  if (!hasSpeech) return 'No speech in this window';
  if (archetype.id === 'weak-generic') return 'Flat opening (no hook cue)';
  const quoted = cues.map((cue) => `"${cue}"`).join(', ');
  return quoted ? `${archetype.label} (${quoted})` : archetype.label;
}

export function weightedHookScore(dimensions: HookDimensionScores): number {
  let total = 0;
  for (const dimension of HOOK_DIMENSIONS) {
    total += clampScore(dimensions[dimension]) * HOOK_RUBRIC_WEIGHTS[dimension];
  }
  return Math.round(clampScore(total));
}

export function passesHookThreshold(score: number): boolean {
  return Number.isFinite(score) && score >= HOOK_SCORE_THRESHOLD;
}

export interface HookRubricInput {
  /** spoken text inside the window; empty means the window has no speech */
  text: string;
  /** 0..1 share of the window covered by speech (defaults to 1 when text exists) */
  speechCoverage?: number;
  /** 0..1 share of the window that is silence */
  silence?: number;
  /** 0..1 loudness normalised against the source's own range */
  loudness?: number;
  /** the window ends on punctuation or a transcript segment end */
  endsClean?: boolean;
}

export interface HookRubricResult {
  /** weighted 0..100 score */
  score: number;
  passes: boolean;
  dimensions: HookDimensionScores;
  archetype: HookArchetypeId;
  archetypeLabel: string;
  /** one line explaining the archetype call */
  reason: string;
}

/**
 * Score one window. Audio evidence matters: a promising sentence inside a silent
 * stretch is not a hook, so without loudness or speech coverage the rubric
 * cannot clear the threshold on text alone.
 */
export function evaluateHookRubric(input: HookRubricInput): HookRubricResult {
  const text = input.text.trim();
  const hasSpeech = text.length > 0;
  const words = text.split(/\s+/).filter(Boolean);
  const opening = words.slice(0, HOOK_OPENING_WORDS).join(' ');
  const archetype = classifyHook(opening);
  const matched = matchedCues(opening, archetype);

  const loudness = clamp01(input.loudness ?? 0);
  const silence = clamp01(input.silence ?? 0);
  const speechCoverage = clamp01(input.speechCoverage ?? (hasSpeech ? 1 : 0));
  const endsClean = input.endsClean ?? false;

  const hook = hasSpeech ? hookDimension(archetype, matched.length) : 0;
  const coherence = Math.round(
    100 * clamp01(0.45 * speechCoverage + 0.3 * (1 - silence) + 0.25 * (endsClean ? 1 : 0.45)),
  );
  const emotion = Math.round(
    100 * clamp01(0.45 * loudness + 0.25 * (/[!?]/.test(text) ? 1 : 0) + 0.3 * clamp01(countCues(text, EMOTION_CUES) / 2)),
  );
  const value = Math.round(
    100 *
      clamp01(
        0.4 * clamp01(countNumbers(text) / 2) +
          0.4 * clamp01(countCues(text, VALUE_CUES) / 3) +
          0.2 * clamp01(countCues(text, ['you', 'your', 'yours']) / 2),
      ),
  );
  const payoff = Math.round(
    100 *
      clamp01(
        0.6 * (endsClean ? 1 : 0.35) +
          0.25 * (countCues(lastWords(text, 8), CONCLUSION_CUES) > 0 ? 1 : 0) +
          0.15 * (1 - silence),
      ),
  );

  const dimensions: HookDimensionScores = { hook, coherence, emotion, value, payoff };
  const score = weightedHookScore(dimensions);

  return {
    score,
    passes: passesHookThreshold(score),
    dimensions,
    archetype: archetype.id,
    archetypeLabel: archetype.label,
    reason: rubricReason(archetype, matched, hasSpeech),
  };
}

/* ------------------------------------------------------------------- signals */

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

interface WindowStats {
  text: string;
  loudAvg: number;
  motionAvg: number;
  speechCoverage: number;
  silence: number;
  beatBonus: number;
  shotBonus: number;
  endsClean: boolean;
  reasons: string[];
}

/** A window ends cleanly when punctuation or a segment edge lands near its tail. */
function windowEndsClean(signals: Signals, text: string, end: number): boolean {
  if (!text) return false;
  if (/[.?!]["'”’)\]]*\s*$/.test(text.trim())) return true;
  return signals.transcript.some((segment) => Math.abs(segment.end - end) <= 0.3);
}

function windowStats(
  signals: Signals,
  start: number,
  end: number,
  analysis: AudioAnalysis | undefined,
): WindowStats {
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

  let text = '';
  for (const segment of signals.transcript) {
    const from = Math.max(start, segment.start);
    const to = Math.min(end, segment.end);
    if (to > from) text += ` ${transcriptText(segment)}`;
  }
  text = text.trim();

  return {
    text,
    loudAvg,
    motionAvg,
    speechCoverage,
    silence: silent,
    beatBonus,
    shotBonus,
    endsClean: windowEndsClean(signals, text, end),
    reasons,
  };
}

interface ScoredWindow {
  rubricScore: number;
  dimensions: HookDimensionScores;
  archetype: HookArchetypeId;
  archetypeLabel: string;
  reason: string;
}

function scoreWindow(
  signals: Signals,
  start: number,
  end: number,
  analysis: AudioAnalysis | undefined,
): ScoredWindow {
  const stats = windowStats(signals, start, end, analysis);
  const rubric = evaluateHookRubric({
    text: stats.text,
    speechCoverage: stats.speechCoverage,
    silence: stats.silence,
    loudness: stats.loudAvg,
    endsClean: stats.endsClean,
  });
  return {
    rubricScore: rubric.score,
    dimensions: rubric.dimensions,
    archetype: rubric.archetype,
    archetypeLabel: rubric.archetypeLabel,
    reason: [rubric.reason, ...stats.reasons].join(' · '),
  };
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
  return title.length > 48 ? `${title.slice(0, 45)}...` : title;
}

/* ------------------------------------------------------------------ scoring */

/**
 * A scored window keeps the historical `MomentCandidate` shape (`score` in 0..1)
 * and adds the rubric read on top, so existing consumers keep working unchanged.
 */
export interface ScoredMoment extends MomentCandidate {
  /** weighted rubric score, 0..100 */
  rubricScore: number;
  dimensions: HookDimensionScores;
  archetype: HookArchetypeId;
  archetypeLabel: string;
  /** false when `rubricScore` is below `HOOK_SCORE_THRESHOLD` */
  passesThreshold: boolean;
}

/**
 * Score the source and return ranked candidate windows.
 * Returns [] when there is no analysis to score — the caller must not invent
 * candidates in that case.
 */
export function scoreMoments(input: MomentScoringInput): ScoredMoment[] {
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

  const scored: ScoredMoment[] = [];
  for (const window of windows) {
    if (window.end - window.start < DEFAULT_MIN_DURATION - 0.01) continue;
    const scoredWindow = scoreWindow(signals, window.start, window.end, input.analysis?.audio);
    const title = titleFor(signals, window.start, window.end);
    scored.push({
      start: window.start,
      duration: round3(window.end - window.start),
      score: scoredWindow.rubricScore / 100,
      rubricScore: scoredWindow.rubricScore,
      dimensions: scoredWindow.dimensions,
      archetype: scoredWindow.archetype,
      archetypeLabel: scoredWindow.archetypeLabel,
      passesThreshold: passesHookThreshold(scoredWindow.rubricScore),
      reason: scoredWindow.reason || 'balanced pacing',
      ...(title ? { title } : {}),
    });
  }

  return scored
    .sort((a, b) => b.rubricScore - a.rubricScore || a.start - b.start)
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