/**
 * Zero-API offline acoustic silence removal & jump-cut AutoCut engine.
 *
 * Pure, deterministic math over PCM channels or pre-computed AudioAnalysis:
 *   1. Detects silent pauses below a dBFS threshold for >= minSilenceSec.
 *   2. Keeps configurable breath padding around speech.
 *   3. Optionally aligns cut boundaries gently to nearby beat onsets.
 *   4. Emits a validated EditPlan that removes dead air, closes gaps
 *      seamlessly (`remove_clip` / `add_clip` / `move_clip`), and applies
 *      alternating 1.12x punch-in jump-cut zoom (`update_clip`).
 */
import type { EditOp, EditPlan, Project } from '../../core/types';
import { MIN_CLIP_DURATION, roundTime } from '../../core/util';
import { analyzePcmChannels } from '../analysis/audio';
import type { AudioAnalysis } from '../types';
import type { AutoCutSource } from './types';

export interface OfflineSilenceCutOptions {
  /** dBFS threshold below which audio counts as silence (default -38 dB). */
  silenceThresholdDb?: number;
  /** Minimum contiguous silence length in seconds to cut out (default 0.35s). */
  minSilenceSec?: number;
  /** Breath padding kept before and after speech in seconds (default 0.08s). */
  paddingSec?: number;
  /** Minimum duration of a kept speech segment in seconds (default 0.25s). */
  minKeepSec?: number;
  /** Apply punch-in zoom every Nth kept clip (0 = off, 2 = alternate, default 2). */
  punchInEveryN?: number;
  /** Scale multiplier for punch-in jump cuts (default 1.12). */
  punchInScale?: number;
  /** Snap cut points gently to nearby beat onsets when within 0.12s (default false). */
  beatSync?: boolean;
  /** Target video track id; defaults to the project's first video track. */
  trackId?: string;
}

export interface OfflineSilenceCutInput {
  project: Project;
  source: AutoCutSource;
  /** Pre-computed audio analysis (silence, loudness, beats). */
  audio?: AudioAnalysis;
  /** Raw decoded PCM channels (used directly when provided). */
  pcm?: { channels: Float32Array[]; sampleRate: number };
  options?: OfflineSilenceCutOptions;
}

export interface OfflineSilenceCutSegment {
  /** Source in-point in seconds. */
  inStart: number;
  /** Source out-point in seconds. */
  inEnd: number;
  /** Timeline start in seconds after closing gaps. */
  start: number;
  /** Kept clip duration in seconds. */
  duration: number;
  /** Whether this segment receives a punch-in zoom transform. */
  punchIn: boolean;
}

export interface OfflineSilenceCutStats {
  sourceDurationSec: number;
  keptDurationSec: number;
  secondsSaved: number;
  silencesRemoved: number;
  segmentsKept: number;
  punchInCount: number;
  silenceRuns: Array<{ start: number; end: number }>;
}

export interface OfflineSilenceCutResult {
  plan: EditPlan;
  stats: OfflineSilenceCutStats;
  segments: OfflineSilenceCutSegment[];
  audio: AudioAnalysis;
  warnings: string[];
}

const DEFAULT_SILENCE_DB = -38;
const DEFAULT_MIN_SILENCE_SEC = 0.35;
const DEFAULT_PADDING_SEC = 0.08;
const DEFAULT_MIN_KEEP_SEC = 0.25;
const DEFAULT_PUNCH_IN_EVERY_N = 2;
const DEFAULT_PUNCH_IN_SCALE = 1.12;
const MAX_PLAN_OPS = 200;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Convert dBFS (-90..0) to linear RMS amplitude. */
export function dbToLinear(db: number): number {
  const clamped = Math.max(-96, Math.min(0, db));
  return Math.pow(10, clamped / 20);
}

function mixToMono(channels: Float32Array[], length: number): Float32Array {
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(length);
  for (const ch of channels) {
    const limit = Math.min(length, ch.length);
    for (let i = 0; i < limit; i += 1) mono[i] += ch[i];
  }
  for (let i = 0; i < length; i += 1) mono[i] /= channels.length;
  return mono;
}

/**
 * Deterministic acoustic VAD: detects silence intervals below `silenceThresholdDb`
 * lasting at least `minSilenceSec`.
 */
export function detectSilenceRunsFromPcm(
  channels: Float32Array[],
  sampleRate: number,
  silenceThresholdDb = DEFAULT_SILENCE_DB,
  minSilenceSec = DEFAULT_MIN_SILENCE_SEC,
): Array<{ start: number; end: number }> {
  if (channels.length === 0 || channels[0].length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return [];
  }
  const length = Math.min(...channels.map((ch) => ch.length));
  const mono = mixToMono(channels, length);
  const hop = Math.max(1, Math.round(0.01 * sampleRate));
  const windowSize = Math.max(hop, Math.round(0.05 * sampleRate));
  const frameCount = Math.max(1, Math.floor((length - windowSize) / hop) + 1);
  const threshold = dbToLinear(silenceThresholdDb);

  const silence: Array<{ start: number; end: number }> = [];
  let runStart: number | null = null;

  for (let frame = 0; frame < frameCount; frame += 1) {
    const from = frame * hop;
    const to = Math.min(length, from + windowSize);
    let sum = 0;
    for (let i = from; i < to; i += 1) sum += mono[i] * mono[i];
    const rms = Math.sqrt(sum / Math.max(1, to - from));
    const time = (frame * hop) / sampleRate;
    if (rms <= threshold) {
      if (runStart === null) runStart = time;
    } else if (runStart !== null) {
      if (time - runStart >= minSilenceSec) {
        silence.push({ start: round3(runStart), end: round3(time) });
      }
      runStart = null;
    }
  }
  if (runStart !== null) {
    const end = length / sampleRate;
    if (end - runStart >= minSilenceSec) {
      silence.push({ start: round3(runStart), end: round3(end) });
    }
  }
  return silence;
}

function mergeRanges(ranges: Array<{ start: number; end: number }>, duration: number): Array<{ start: number; end: number }> {
  const valid = ranges
    .map((r) => ({
      start: Math.max(0, Math.min(duration, r.start)),
      end: Math.max(0, Math.min(duration, r.end)),
    }))
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
    .sort((a, b) => a.start - b.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const r of valid) {
    const prev = merged[merged.length - 1];
    if (prev && r.start <= prev.end + 0.02) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function nearestBeat(time: number, beats: number[], maxDelta = 0.12): number {
  let best = time;
  let bestDist = maxDelta;
  for (const beat of beats) {
    const dist = Math.abs(beat - time);
    if (dist < bestDist) {
      bestDist = dist;
      best = beat;
    }
  }
  return best;
}

function computeKeptRanges(
  duration: number,
  cuts: Array<{ start: number; end: number }>,
  minKeepSec: number,
): Array<{ inStart: number; inEnd: number }> {
  if (cuts.length === 0) return [{ inStart: 0, inEnd: round3(duration) }];
  const kept: Array<{ inStart: number; inEnd: number }> = [];
  let cursor = 0;

  for (const cut of cuts) {
    if (cut.start - cursor >= minKeepSec) {
      kept.push({ inStart: round3(cursor), inEnd: round3(cut.start) });
    }
    cursor = Math.max(cursor, cut.end);
  }
  if (duration - cursor >= minKeepSec) {
    kept.push({ inStart: round3(cursor), inEnd: round3(duration) });
  }

  // If everything was silent, keep the single loudest/initial slice or return empty?
  // Let's return kept as-is (if non-empty) so callers can see 0 segments if 100% dead air.
  return kept;
}

/**
 * Build a deterministic, zero-API EditPlan removing dead air and applying
 * optional jump-cut punch-in zoom.
 */
export function buildOfflineSilenceCutPlan(input: OfflineSilenceCutInput): OfflineSilenceCutResult {
  const { project, source, options = {} } = input;
  const warnings: string[] = [];

  if (!source.duration || source.duration <= 0) {
    throw new Error('Source duration must be positive to build an offline silence cut plan.');
  }

  const silenceThresholdDb = options.silenceThresholdDb ?? DEFAULT_SILENCE_DB;
  const minSilenceSec = Math.max(0.08, options.minSilenceSec ?? DEFAULT_MIN_SILENCE_SEC);
  const paddingSec = Math.max(0, options.paddingSec ?? DEFAULT_PADDING_SEC);
  const minKeepSec = Math.max(MIN_CLIP_DURATION, options.minKeepSec ?? DEFAULT_MIN_KEEP_SEC);
  const punchInEveryN = Math.max(0, Math.floor(options.punchInEveryN ?? DEFAULT_PUNCH_IN_EVERY_N));
  const punchInScale = Math.max(1, Math.min(2, options.punchInScale ?? DEFAULT_PUNCH_IN_SCALE));
  const beatSync = Boolean(options.beatSync);

  // 1. Obtain AudioAnalysis
  let audio: AudioAnalysis;
  if (input.pcm) {
    const base = analyzePcmChannels(input.pcm.channels, input.pcm.sampleRate, {
      silenceThreshold: dbToLinear(silenceThresholdDb),
      minSilenceSeconds: minSilenceSec,
    });
    const dbSilence = detectSilenceRunsFromPcm(
      input.pcm.channels,
      input.pcm.sampleRate,
      silenceThresholdDb,
      minSilenceSec,
    );
    audio = { ...base, silence: dbSilence };
  } else if (input.audio) {
    audio = input.audio;
  } else {
    audio = { beats: [], loudness: [], silence: [] };
    warnings.push('No audio waveform or PCM provided — kept full source duration.');
  }

  // 2. Filter silence runs >= minSilenceSec and shrink inward by paddingSec
  const rawSilences = mergeRanges(
    (audio.silence ?? []).filter((s) => s.end - s.start >= minSilenceSec),
    source.duration,
  );

  let paddedCuts = rawSilences
    .map((s) => ({
      start: round3(s.start + paddingSec),
      end: round3(s.end - paddingSec),
    }))
    .filter((c) => c.end - c.start >= 0.04);

  paddedCuts = mergeRanges(paddedCuts, source.duration);

  // 3. Respect schema's 200-op transaction limit by dropping shortest cuts if needed
  const targetTrack =
    (options.trackId ? project.tracks.find((t) => t.id === options.trackId) : undefined) ??
    project.tracks.find((t) => t.kind === 'video');
  const targetTrackId = targetTrack?.id ?? 'video';
  const existingSourceClips = project.clips.filter(
    (c) => c.trackId === targetTrackId && c.mediaId === source.assetId,
  );
  const trailingClips = project.clips
    .filter((c) => c.trackId === targetTrackId && c.mediaId !== source.assetId)
    .sort((a, b) => a.start - b.start);

  const overheadOps =
    (targetTrack ? 0 : 1) + existingSourceClips.length + trailingClips.length;
  const opsPerSegment = punchInEveryN > 0 ? 2 : 1;
  const maxSegments = Math.max(1, Math.floor((MAX_PLAN_OPS - overheadOps) / opsPerSegment));

  let keptRanges = computeKeptRanges(source.duration, paddedCuts, minKeepSec);
  if (keptRanges.length > maxSegments && paddedCuts.length > 0) {
    // Keep only the longest silence cuts so segment count fits within MAX_PLAN_OPS.
    const byLengthDesc = [...paddedCuts].sort((a, b) => b.end - b.start - (a.end - a.start));
    const trimmedCuts = byLengthDesc.slice(0, Math.max(1, maxSegments - 1)).sort((a, b) => a.start - b.start);
    paddedCuts = trimmedCuts;
    keptRanges = computeKeptRanges(source.duration, paddedCuts, minKeepSec);
    warnings.push(
      `Kept ${paddedCuts.length} longest silence cuts to stay within the ${MAX_PLAN_OPS}-operation timeline limit.`,
    );
  }

  // Fallback if 100% of the video was below threshold
  if (keptRanges.length === 0) {
    warnings.push('Entire source fell below the silence threshold; kept the full clip untouched.');
    keptRanges = [{ inStart: 0, inEnd: round3(source.duration) }];
    paddedCuts = [];
  }

  // 4. Optional beat-sync boundary nudge
  if (beatSync && audio.beats.length > 0 && keptRanges.length > 1) {
    for (let i = 0; i < keptRanges.length; i += 1) {
      const seg = keptRanges[i];
      const prevEnd = i > 0 ? keptRanges[i - 1].inEnd : 0;
      const nextStart = i + 1 < keptRanges.length ? keptRanges[i + 1].inStart : source.duration;
      if (i > 0) {
        const snappedStart = nearestBeat(seg.inStart, audio.beats);
        if (snappedStart >= prevEnd && seg.inEnd - snappedStart >= minKeepSec) {
          seg.inStart = round3(snappedStart);
        }
      }
      if (i + 1 < keptRanges.length) {
        const snappedEnd = nearestBeat(seg.inEnd, audio.beats);
        if (snappedEnd <= nextStart && snappedEnd - seg.inStart >= minKeepSec) {
          seg.inEnd = round3(snappedEnd);
        }
      }
    }
  }

  // 5. Build seamless timeline placement & EditOps
  const ops: EditOp[] = [];
  if (!targetTrack) {
    ops.push({ op: 'add_track', kind: 'video', name: 'Video' });
  }

  const baseTimelineStart =
    existingSourceClips.length > 0
      ? Math.min(...existingSourceClips.map((c) => c.start))
      : 0;

  // Remove existing clips for this source on the target track so kept segments
  // replace them seamlessly without overlap push-back.
  for (const existing of existingSourceClips) {
    ops.push({ op: 'remove_clip', clipId: existing.id });
  }

  const segments: OfflineSilenceCutSegment[] = [];
  let cursor = roundTime(baseTimelineStart);
  let punchInCount = 0;

  keptRanges.forEach((range, index) => {
    const duration = roundTime(Math.max(MIN_CLIP_DURATION, range.inEnd - range.inStart));
    const punchIn = punchInEveryN > 0 && (punchInEveryN === 1 || index % punchInEveryN === 1);
    const clipId = `acut_seg_${index + 1}`;

    ops.push({
      op: 'add_clip',
      id: clipId,
      trackId: targetTrackId,
      kind: 'video',
      mediaId: source.assetId,
      start: cursor,
      duration,
      in: roundTime(range.inStart),
      label: punchIn ? `Cut ${index + 1} (Punch-in)` : `Cut ${index + 1}`,
    });

    if (punchIn) {
      punchInCount += 1;
      ops.push({
        op: 'update_clip',
        clipId,
        props: {
          transform: { x: 0, y: 0, scale: punchInScale, rotation: 0 },
        },
      });
    }

    segments.push({
      inStart: range.inStart,
      inEnd: range.inEnd,
      start: cursor,
      duration,
      punchIn,
    });
    cursor = roundTime(cursor + duration);
  });

  // Close gaps for any trailing unrelated clips that followed the removed source clips.
  if (existingSourceClips.length > 0) {
    const oldEnd = Math.max(...existingSourceClips.map((c) => c.start + c.duration));
    const delta = roundTime(oldEnd - cursor);
    if (Math.abs(delta) > 0.01) {
      let trailingCursor = cursor;
      for (const clip of trailingClips) {
        if (clip.start >= oldEnd - 0.01) {
          const nextStart = roundTime(Math.max(trailingCursor, clip.start - delta));
          if (Math.abs(nextStart - clip.start) > 0.001) {
            ops.push({ op: 'move_clip', clipId: clip.id, start: nextStart });
          }
          trailingCursor = roundTime(nextStart + clip.duration);
        }
      }
    }
  }

  const keptDurationSec = round3(segments.reduce((sum, s) => sum + s.duration, 0));
  const secondsSaved = round3(Math.max(0, source.duration - keptDurationSec));
  const silencesRemoved = paddedCuts.length;

  const summary =
    silencesRemoved > 0
      ? `Removed ${silencesRemoved} silent pause${silencesRemoved === 1 ? '' : 's'} (${secondsSaved.toFixed(1)}s saved), keeping ${keptDurationSec.toFixed(1)}s across ${segments.length} clips.`
      : `No pauses longer than ${minSilenceSec.toFixed(2)}s found; kept ${keptDurationSec.toFixed(1)}s.`;

  return {
    plan: {
      planVersion: 1,
      summary,
      ...(warnings.length > 0 ? { warnings } : {}),
      ops,
    },
    stats: {
      sourceDurationSec: round3(source.duration),
      keptDurationSec,
      secondsSaved,
      silencesRemoved,
      segmentsKept: segments.length,
      punchInCount,
      silenceRuns: paddedCuts,
    },
    segments,
    audio,
    warnings,
  };
}
