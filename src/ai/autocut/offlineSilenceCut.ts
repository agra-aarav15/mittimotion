/**
 * Zero-API offline acoustic speech-island removal & jump-cut AutoCut engine.
 *
 * Pure, deterministic math over PCM channels or pre-computed AudioAnalysis:
 *   1. Finds speech islands with an adaptive VAD (see `vad.ts`): 8th-percentile
 *      noise floor + 14 dB speech margin, click bridging, 0.10 s take padding.
 *   2. Pauses longer than `minSilenceSec` shrink to ~0.18 s (0.11 s tail kept
 *      after speech + 0.07 s lead kept before the next word), and every cut
 *      boundary snaps to the 30 fps frame grid so the picture cuts on a frame.
 *   3. An unvoiced gap inside a word is never a cut: when word spans are
 *      available, a pause with >= 0.10 s of a word on both sides is guarded.
 *   4. Each kept candidate is labelled `keep` (it contains speech) or `cover`
 *      (it is kept only to cover the cut, so the UI can put B-roll there).
 *   5. Optionally aligns cut boundaries gently to nearby beat onsets and applies
 *      alternating 1.12x punch-in jump-cut zoom (`update_clip`).
 *
 * WHY the island method: a fixed dBFS line (-38 dB) decides speech by absolute
 * loudness, so it clips quiet words on a quiet recording and glues a noisy room
 * into one long "speech". Islands measured against the clip's own floor then let
 * us cut the gaps that actually read as pauses instead of cutting at a volume.
 */
import type { EditOp, EditPlan, Project } from '../../core/types';
import { MIN_CLIP_DURATION, roundTime } from '../../core/util';
import { analyzePcmChannels } from '../analysis/audio';
import type { AudioAnalysis } from '../types';
import type { AutoCutSource } from './types';
import { analyzeIslands, type SpeechIsland, type SpeechPause } from './vad';

export interface OfflineSilenceCutOptions {
  /**
   * Legacy absolute dBFS gate. The island VAD is adaptive and does not need it;
   * it is kept because `detectSilenceRunsFromPcm` and older callers still pass
   * it, and it is reused for the legacy AudioAnalysis silence layer.
   */
  silenceThresholdDb?: number;
  /** Minimum contiguous pause length in seconds to cut (default 0.26s). */
  minSilenceSec?: number;
  /** Legacy breath padding for the analysis-only path (default 0.08s). */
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
  /** Frame grid every cut boundary snaps to (default 30). */
  fps?: number;
  /**
   * Word spans in source seconds. Used only by the `in_word` guard: a pause with
   * at least 0.10 s of a word on both sides is an unvoiced gap inside that word
   * and must never be cut. Omit when no transcript is available.
   */
  words?: ReadonlyArray<{ start: number; end: number }>;
  /** Seconds of pause kept after the last speech before a cut (default 0.11). */
  trimTailSec?: number;
  /** Seconds of pause kept before the next speech after a cut (default 0.07). */
  trimLeadSec?: number;
  /** Adaptive speech margin above the measured noise floor, in dB (default 14). */
  speechOverFloorDb?: number;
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
  /**
   * `keep` = the segment contains speech and is kept for its content.
   * `cover` = the segment has no speech in it (room tone / breath kept at an
   * edge) and exists only to cover the cut, so the UI can drop B-roll on it.
   */
  label: 'keep' | 'cover';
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
  /** Speech islands measured by the adaptive VAD (PCM input only). */
  islands?: SpeechIsland[];
  /** Pauses between those islands, with their `silent` / `sound` kind. */
  pauses?: SpeechPause[];
}

const DEFAULT_SILENCE_DB = -38;
/** Pauses longer than this are worth cutting; shorter ones are the speaker's rhythm. */
const DEFAULT_MIN_SILENCE_SEC = 0.26;
const DEFAULT_PADDING_SEC = 0.08;
const DEFAULT_MIN_KEEP_SEC = 0.25;
const DEFAULT_PUNCH_IN_EVERY_N = 2;
const DEFAULT_PUNCH_IN_SCALE = 1.12;
const DEFAULT_FPS = 30;
/** Kept after speech before a pause cut. */
const DEFAULT_TRIM_TAIL_SEC = 0.11;
/** Kept before the next speech after a pause cut; 0.11 + 0.07 = ~0.18s of pause. */
const DEFAULT_TRIM_LEAD_SEC = 0.07;
const DEFAULT_SPEECH_OVER_FLOOR_DB = 14;
/** A word needs this much of itself on both sides of a gap to guard the gap. */
const IN_WORD_MARGIN_SEC = 0.1;
const MIN_CUT_SEC = 0.04;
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
 *
 * Kept as a public helper for callers that already have a calibrated dB level;
 * the AutoCut engine itself uses the adaptive island VAD above.
 */
export function detectSilenceRunsFromPcm(
  channels: Float32Array[],
  sampleRate: number,
  silenceThresholdDb = DEFAULT_SILENCE_DB,
  minSilenceSec = 0.35,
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

/** Snap a time DOWN to the nearest frame: a cut may start early, never late. */
function snapDown(time: number, fps: number): number {
  return roundTime(Math.floor(time * fps + 1e-9) / fps);
}

/** Snap a time UP to the nearest frame: a cut may leave early, never mid-speech. */
function snapUp(time: number, fps: number): number {
  return roundTime(Math.ceil(time * fps - 1e-9) / fps);
}

/**
 * `in_word` guard. A gap with >= 0.10 s of the same word on both sides is the
 * unvoiced middle of a word (the "st" in "months", a closed-mouth stop), so a
 * cut there would clip a syllable. Whisper stretches short words over pauses, so
 * overlap alone is not enough — the word must actually cover the gap.
 */
function gapInsideWord(
  pause: { start: number; end: number },
  words?: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  if (!words || words.length === 0) return false;
  return words.some(
    (word) => word.start <= pause.start - IN_WORD_MARGIN_SEC && word.end >= pause.end + IN_WORD_MARGIN_SEC,
  );
}

/**
 * Turn pause spans into cut spans: keep `trimTailSec` of pause after speech and
 * `trimLeadSec` before the next speech, so the pause that survives is ~0.18 s.
 */
function cutSpansForPauses(
  pauses: readonly SpeechPause[],
  minSilenceSec: number,
  trimTailSec: number,
  trimLeadSec: number,
  fps: number,
  words?: ReadonlyArray<{ start: number; end: number }>,
): { cuts: Array<{ start: number; end: number }>; guarded: number } {
  const cuts: Array<{ start: number; end: number }> = [];
  let guarded = 0;

  for (const pause of pauses) {
    if (pause.duration < minSilenceSec) continue;
    if (gapInsideWord(pause, words)) {
      guarded += 1;
      continue;
    }
    const start = snapDown(pause.start + trimTailSec, fps);
    const end = snapUp(pause.end - trimLeadSec, fps);
    if (end - start >= MIN_CUT_SEC) cuts.push({ start, end });
  }

  return { cuts, guarded };
}

function computeKeptRanges(
  duration: number,
  cuts: Array<{ start: number; end: number }>,
  minKeepSec: number,
): Array<{ inStart: number; inEnd: number }> {
  if (cuts.length === 0) return [{ inStart: 0, inEnd: roundTime(duration) }];
  const kept: Array<{ inStart: number; inEnd: number }> = [];
  let cursor = 0;

  for (const cut of cuts) {
    if (cut.start - cursor >= minKeepSec) {
      kept.push({ inStart: roundTime(cursor), inEnd: roundTime(cut.start) });
    }
    cursor = Math.max(cursor, cut.end);
  }
  if (duration - cursor >= minKeepSec) {
    kept.push({ inStart: roundTime(cursor), inEnd: roundTime(duration) });
  }

  // If everything was silent, keep the single loudest/initial slice or return empty?
  // Return kept as-is (empty when 100% dead air) so the caller can fall back honestly.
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
  const fps = Math.max(1, Math.min(240, Math.round(options.fps ?? DEFAULT_FPS)));
  const trimTailSec = Math.max(0, options.trimTailSec ?? DEFAULT_TRIM_TAIL_SEC);
  const trimLeadSec = Math.max(0, options.trimLeadSec ?? DEFAULT_TRIM_LEAD_SEC);
  const speechOverFloorDb = options.speechOverFloorDb ?? DEFAULT_SPEECH_OVER_FLOOR_DB;

  // 1. Obtain AudioAnalysis (and speech islands when PCM is available).
  let audio: AudioAnalysis;
  let islands: SpeechIsland[] | undefined;
  let pauses: SpeechPause[] | undefined;
  let paddedCuts: Array<{ start: number; end: number }> = [];
  let guardedCuts = 0;

  const pcmUsable = Boolean(input.pcm && input.pcm.channels.length > 0 && input.pcm.channels[0].length > 0);

  if (input.pcm && pcmUsable) {
    const pcm = input.pcm;
    const base = analyzePcmChannels(pcm.channels, pcm.sampleRate, {
      silenceThreshold: dbToLinear(silenceThresholdDb),
      minSilenceSeconds: minSilenceSec,
    });
    const length = Math.min(...pcm.channels.map((channel) => channel.length));
    const mono = mixToMono(pcm.channels, length);
    const vad = analyzeIslands(mono, pcm.sampleRate, { speechOverFloorDb });

    islands = vad.islands;
    pauses = vad.pauses;
    // The returned analysis stays a superset of the old shape: silence is now the
    // VAD pause list, so callers that only read `audio.silence` still get cuts.
    audio = {
      ...base,
      silence: vad.pauses.map((pause) => ({ start: pause.start, end: pause.end })),
    };

    if (vad.islands.length === 0) {
      warnings.push(
        'No speech islands were found in this source; kept the full clip untouched instead of cutting.',
      );
    } else {
      const built = cutSpansForPauses(vad.pauses, minSilenceSec, trimTailSec, trimLeadSec, fps, options.words);
      guardedCuts = built.guarded;
      paddedCuts = mergeRanges(built.cuts, source.duration);
    }
  } else if (input.audio) {
    // Analysis-only path: honour the old calibrated silence runs exactly, since
    // that is all the caller gave us (no PCM means no island floor to measure).
    audio = input.audio;
    const rawSilences = mergeRanges(
      (audio.silence ?? []).filter((silence) => silence.end - silence.start >= minSilenceSec),
      source.duration,
    );
    paddedCuts = mergeRanges(
      rawSilences
        .map((silence) => ({
          start: round3(silence.start + paddingSec),
          end: round3(silence.end - paddingSec),
        }))
        .filter((cut) => cut.end - cut.start >= MIN_CUT_SEC),
      source.duration,
    );
  } else {
    audio = { beats: [], loudness: [], silence: [] };
    warnings.push('No audio waveform or PCM provided — kept full source duration.');
  }

  if (guardedCuts > 0) {
    warnings.push(
      `Kept ${guardedCuts} pause${guardedCuts === 1 ? '' : 's'} that sit inside a word — cutting an unvoiced gap there would clip the word.`,
    );
  }

  // 2. Respect schema's 200-op transaction limit by dropping shortest cuts if needed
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

  const overheadOps = (targetTrack ? 0 : 1) + existingSourceClips.length + trailingClips.length;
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

  // Fallback if 100% of the video was below threshold (or had no speech island).
  if (keptRanges.length === 0) {
    warnings.push('Entire source fell below the silence threshold; kept the full clip untouched.');
    keptRanges = [{ inStart: 0, inEnd: roundTime(source.duration) }];
    paddedCuts = [];
  }

  // 3. Optional beat-sync boundary nudge, still snapped to the frame grid.
  if (beatSync && audio.beats.length > 0 && keptRanges.length > 1) {
    for (let i = 0; i < keptRanges.length; i += 1) {
      const seg = keptRanges[i];
      const prevEnd = i > 0 ? keptRanges[i - 1].inEnd : 0;
      const nextStart = i + 1 < keptRanges.length ? keptRanges[i + 1].inStart : source.duration;
      if (i > 0) {
        const snappedStart = snapDown(nearestBeat(seg.inStart, audio.beats), fps);
        if (snappedStart >= prevEnd && seg.inEnd - snappedStart >= minKeepSec) {
          seg.inStart = roundTime(snappedStart);
        }
      }
      if (i + 1 < keptRanges.length) {
        const snappedEnd = snapUp(nearestBeat(seg.inEnd, audio.beats), fps);
        if (snappedEnd <= nextStart && snappedEnd - seg.inStart >= minKeepSec) {
          seg.inEnd = roundTime(snappedEnd);
        }
      }
    }
  }

  // 4. Build seamless timeline placement & EditOps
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
    // `keep` segments carry speech; a `cover` segment is dead air kept only to
    // cover the cut (the UI can drop B-roll on it instead of playing room tone).
    const label: OfflineSilenceCutSegment['label'] =
      islands === undefined
        ? 'keep'
        : islands.some(
              (island) =>
                Math.min(island.end, range.inEnd) - Math.max(island.start, range.inStart) > 0.05,
            )
          ? 'keep'
          : 'cover';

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
      inStart: roundTime(range.inStart),
      inEnd: roundTime(range.inEnd),
      start: cursor,
      duration,
      punchIn,
      label,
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

  const keptDurationSec = round3(segments.reduce((sum, segment) => sum + segment.duration, 0));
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
    ...(islands !== undefined ? { islands } : {}),
    ...(pauses !== undefined ? { pauses } : {}),
  };
}