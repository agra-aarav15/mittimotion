/**
 * Offline speech-island detection (VAD) for the jump-cut AutoCut engine.
 *
 * WHY this replaces a fixed dB line: "silence" thresholds such as -38 dBFS
 * decide speech by absolute loudness, so the same setting behaves differently on
 * every mic. A quiet first word under the line gets clipped; crickets, wind or
 * traffic above it glue the whole recording into one region. This module decides
 * speech against the recording's OWN noise floor instead:
 *
 *   - 32 ms RMS windows (10 ms hop), converted with the mixer's gainToDb so the
 *     app still has exactly one dB conversion;
 *   - adaptive floor = 8th percentile of frame energy, speech = floor + 14 dB;
 *   - pauses are gaps between islands and are labelled `silent` or `sound`: a
 *     breath, click or lip smack is a short rise above the non-speech floor, not
 *     speech;
 *   - clicks/gaps of at most 50 ms are bridged so an unvoiced consonant never
 *     splits a word, and speech blips shorter than 120 ms are not islands
 *     (they are clicks, not words);
 *   - every island gets 0.10 s of lead and tail padding (`takes`), merged when
 *     the padding overlaps, which is what a cut should keep breathing through.
 *
 * This is a dependency-free TypeScript port of the METHOD in ghost-editor's
 * `vad_pauses.py` (MIT). Silero (the Python model) is deliberately not ported:
 * the model is what needs torch, and the percentile floor carries the method's
 * important idea without it.
 *
 * Deterministic by construction: no wall clock, no randomness, no I/O.
 */

import { gainToDb } from '../../media/audio/compute';

// ---------------------------------------------------------------------------
// method constants (exported so the editor and tests can share them)
// ---------------------------------------------------------------------------

/** Analysis window: 32 ms, the window length the ghost-editor method uses. */
export const VAD_WINDOW_SEC = 0.032;
/** Frame hop: 10 ms keeps island edges within one frame of the audio. */
export const VAD_HOP_SEC = 0.01;
/** The non-speech floor is the 8th percentile of frame energy. */
export const VAD_FLOOR_PERCENTILE = 0.08;
/** Speech must clear the floor by this much; a fixed -30 dB line cannot. */
export const VAD_SPEECH_OVER_FLOOR_DB = 14;
/** Unvoiced gaps up to this length stay inside the word they belong to. */
export const VAD_CLICK_BRIDGE_SEC = 0.05;
/** Shorter energy bursts are clicks/lip smacks, not speech. */
export const VAD_MIN_SPEECH_SEC = 0.12;
/** A pause rise this far above the floor means it holds a breath/click. */
export const VAD_SOUND_RISE_DB = 6;
/** A sound must last this long to label the whole pause `sound`. */
export const VAD_MIN_SOUND_SEC = 0.08;
/** Shortest inter-island gap reported as a pause. */
export const VAD_MIN_PAUSE_SEC = 0.08;
/** Edge pauses shorter than this are recording glue, not a pause. */
export const VAD_EDGE_MIN_SEC = 0.05;
/** Lead and tail a kept take keeps around its island. */
export const VAD_PAD_SEC = 0.1;

/** gainToDb(0) is -120; keep it so digital silence has a finite floor. */
const MIN_DB = -120;

// ---------------------------------------------------------------------------
// public types
// ---------------------------------------------------------------------------

export interface VadOptions {
  /** Analysis window seconds (default 0.032). */
  windowSec?: number;
  /** Frame hop seconds (default 0.01). */
  hopSec?: number;
  /** Percentile of frame energy treated as the non-speech floor (default 0.08). */
  floorPercentile?: number;
  /** Speech floor margin above the noise floor, in dB (default 14). */
  speechOverFloorDb?: number;
  /**
   * Absolute speech-floor override in dBFS. Omitted (the normal case) means the
   * adaptive floor; provided, it wins, which is useful for tests and for a
   * future "sensitivity" control. It is never needed for the default promise.
   */
  speechFloorDb?: number;
  /** Gaps and bursts up to this length are click-bridged (default 0.05). */
  clickBridgeSec?: number;
  /** Shortest energy run kept as an island (default 0.12). */
  minSpeechSec?: number;
  /** Rise above the floor that marks a breath/click inside a pause (default 6). */
  soundRiseDb?: number;
  /** Shortest gap reported as a pause (default 0.08). */
  minPauseSec?: number;
  /** Shortest sound inside a pause for it to count as `sound` (default 0.08). */
  minSoundSec?: number;
  /** Lead/tail padding applied to each take (default 0.10). */
  padSec?: number;
}

/** A raw speech region: no padding, times in source seconds. */
export interface SpeechIsland {
  start: number;
  end: number;
  duration: number;
}

/** A kept take: an island plus its lead/tail padding. */
export interface SpeechTake {
  start: number;
  end: number;
  duration: number;
  /** Raw island boundaries, kept so a caller can still cut at speech. */
  speechStart: number;
  speechEnd: number;
}

export type PauseKind = 'silent' | 'sound';

/** A gap between islands (or at the recording edges). */
export interface SpeechPause {
  start: number;
  end: number;
  duration: number;
  kind: PauseKind;
  /** Loudest non-speech rise inside the pause, when `kind` is `sound`. */
  soundAt?: number;
  /** Set for the leading/trailing pause of the source. */
  edge?: 'start' | 'end';
}

export interface VadResult {
  durationSec: number;
  sampleRate: number;
  windowSec: number;
  hopSec: number;
  /** The recording's own noise floor in dBFS. */
  floorDb: number;
  /** The level a frame must clear to count as speech, in dBFS. */
  speechFloorDb: number;
  islands: SpeechIsland[];
  takes: SpeechTake[];
  pauses: SpeechPause[];
  speechDurationSec: number;
}

// ---------------------------------------------------------------------------
// numeric helpers
// ---------------------------------------------------------------------------

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Nearest-rank percentile of a finite sample set. Typed-array sort is numeric,
 * so this is stable across engines without copying into a boxed array.
 */
export function percentileDb(values: ArrayLike<number>, fraction: number): number {
  const length = values.length;
  if (length === 0) return MIN_DB;
  const sorted = Float64Array.from(values).sort();
  const rank = Math.floor((length - 1) * clamp01(fraction));
  return sorted[Math.min(length - 1, Math.max(0, rank))] ?? MIN_DB;
}

/** Frame RMS converted to dBFS with the shared mixer conversion. */
function frameEnvelope(
  samples: Float32Array,
  sampleRate: number,
  windowSec: number,
  hopSec: number,
): { db: Float64Array; frameCount: number } | null {
  const length = samples.length;
  if (length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  const hopSamples = Math.max(1, Math.round(hopSec * sampleRate));
  const windowSamples = Math.max(1, Math.round(windowSec * sampleRate));
  const frameCount = Math.max(1, Math.floor((length - windowSamples) / hopSamples) + 1);
  const db = new Float64Array(frameCount);

  for (let frame = 0; frame < frameCount; frame += 1) {
    const from = frame * hopSamples;
    const to = Math.min(length, from + windowSamples);
    const span = Math.max(1, to - from);
    let sum = 0;
    for (let index = from; index < to; index += 1) {
      const sample = samples[index] ?? 0;
      sum += sample * sample;
    }
    const rms = Math.sqrt(sum / span);
    // gainToDb floors at 1e-6 (-120 dB), which keeps digital silence finite.
    db[frame] = gainToDb(rms);
  }
  return { db, frameCount };
}

/**
 * Fill inactive runs that sit between two active runs and are at most
 * `clickBridgeSec` long. A 50 ms unvoiced stop inside a word is speech with a
 * gap in it, not two words, so it must never become a cut candidate.
 */
function bridgeShortGaps(active: Uint8Array, bridgeFrames: number): void {
  const frameCount = active.length;
  let frame = 0;
  while (frame < frameCount) {
    if (active[frame] === 1) {
      frame += 1;
      continue;
    }
    let end = frame;
    while (end + 1 < frameCount && active[end + 1] === 0) end += 1;
    const runLength = end - frame + 1;
    const isInterior = frame > 0 && end + 1 < frameCount;
    if (isInterior && runLength <= bridgeFrames) {
      for (let index = frame; index <= end; index += 1) active[index] = 1;
    }
    frame = end + 1;
  }
}

/**
 * Drop active runs shorter than `minSpeechFrames`. A 50-120 ms burst is a click,
 * lip smack or door, and letting it become an island would cut a pause in half
 * around noise. Leaving the frames active in the envelope but not in the mask is
 * what makes the surrounding pause come out as `sound`.
 */
function dropShortBursts(active: Uint8Array, minSpeechFrames: number): void {
  const frameCount = active.length;
  let frame = 0;
  while (frame < frameCount) {
    if (active[frame] === 0) {
      frame += 1;
      continue;
    }
    let end = frame;
    while (end + 1 < frameCount && active[end + 1] === 1) end += 1;
    const runLength = end - frame + 1;
    if (runLength < minSpeechFrames) {
      for (let index = frame; index <= end; index += 1) active[index] = 0;
    }
    frame = end + 1;
  }
}

// ---------------------------------------------------------------------------
// pause classification
// ---------------------------------------------------------------------------

function classifyPause(
  db: Float64Array,
  frameCount: number,
  floorDb: number,
  windowSec: number,
  hopSec: number,
  start: number,
  end: number,
  soundRiseDb: number,
  minSoundSec: number,
): { kind: PauseKind; soundAt?: number } {
  // A frame only describes the pause when its whole 32 ms window sits inside the
  // pause. Frames that still overlap the words on either side carry the words'
  // energy and would turn every pause into a false `sound`.
  const epsilon = 1e-6;
  const firstFrame = Math.max(0, Math.ceil(start / hopSec - epsilon));
  const afterLastFrame = Math.min(
    frameCount,
    Math.floor((end - windowSec) / hopSec + epsilon) + 1,
  );
  if (afterLastFrame <= firstFrame) return { kind: 'silent' };

  const riseDb = floorDb + soundRiseDb;

  let loudFrames = 0;
  let soundAt: number | undefined;
  let loudest = Number.NEGATIVE_INFINITY;
  for (let frame = firstFrame; frame < afterLastFrame; frame += 1) {
    const level = db[frame] ?? MIN_DB;
    if (level < riseDb) continue;
    loudFrames += 1;
    if (level > loudest) {
      loudest = level;
      soundAt = frame * hopSec;
    }
  }

  if (loudFrames > 0 && loudFrames * hopSec >= minSoundSec) {
    return { kind: 'sound', soundAt: round3(soundAt ?? start) };
  }
  return { kind: 'silent' };
}

// ---------------------------------------------------------------------------
// main entry point
// ---------------------------------------------------------------------------

const EMPTY_RESULT = (sampleRate: number): VadResult => ({
  durationSec: 0,
  sampleRate,
  windowSec: VAD_WINDOW_SEC,
  hopSec: VAD_HOP_SEC,
  floorDb: MIN_DB,
  speechFloorDb: MIN_DB,
  islands: [],
  takes: [],
  pauses: [],
  speechDurationSec: 0,
});

/**
 * Find speech islands and the pauses between them in mono PCM.
 *
 * The caller passes decoded PCM (the AutoCut modal already has it); channel
 * mixing stays the caller's job so this function has one obvious contract.
 */
export function analyzeIslands(
  samples: Float32Array,
  sampleRate: number,
  options: VadOptions = {},
): VadResult {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length === 0) {
    return EMPTY_RESULT(sampleRate);
  }

  const windowSec = Math.max(VAD_HOP_SEC, options.windowSec ?? VAD_WINDOW_SEC);
  const hopSec = Math.max(0.001, Math.min(windowSec, options.hopSec ?? VAD_HOP_SEC));
  const floorPercentile = clamp01(options.floorPercentile ?? VAD_FLOOR_PERCENTILE);
  const speechOverFloorDb = options.speechOverFloorDb ?? VAD_SPEECH_OVER_FLOOR_DB;
  const clickBridgeSec = Math.max(0, options.clickBridgeSec ?? VAD_CLICK_BRIDGE_SEC);
  const minSpeechSec = Math.max(hopSec, options.minSpeechSec ?? VAD_MIN_SPEECH_SEC);
  const soundRiseDb = options.soundRiseDb ?? VAD_SOUND_RISE_DB;
  const minPauseSec = Math.max(hopSec, options.minPauseSec ?? VAD_MIN_PAUSE_SEC);
  const minSoundSec = Math.max(0, options.minSoundSec ?? VAD_MIN_SOUND_SEC);
  const padSec = Math.max(0, options.padSec ?? VAD_PAD_SEC);

  const envelope = frameEnvelope(samples, sampleRate, windowSec, hopSec);
  if (!envelope) return EMPTY_RESULT(sampleRate);
  const { db, frameCount } = envelope;
  const durationSec = samples.length / sampleRate;

  // 1. Adaptive floor. The 8th percentile is room tone: the quietest 8% of the
  // recording must not be speech, so anything 14 dB above it is a candidate.
  const floorDb = percentileDb(db, floorPercentile);
  const absoluteFloor = options.speechFloorDb;
  const speechFloorDb =
    absoluteFloor !== undefined && Number.isFinite(absoluteFloor)
      ? absoluteFloor
      : floorDb + speechOverFloorDb;

  // 2. Speech mask.
  const active = new Uint8Array(frameCount);
  for (let frame = 0; frame < frameCount; frame += 1) {
    active[frame] = (db[frame] ?? MIN_DB) > speechFloorDb ? 1 : 0;
  }
  bridgeShortGaps(active, Math.max(1, Math.round(clickBridgeSec / hopSec)));
  dropShortBursts(active, Math.max(1, Math.round(minSpeechSec / hopSec)));

  // 3. Raw islands.
  const islands: SpeechIsland[] = [];
  let frame = 0;
  while (frame < frameCount) {
    if (active[frame] === 0) {
      frame += 1;
      continue;
    }
    let end = frame;
    while (end + 1 < frameCount && active[end + 1] === 1) end += 1;
    const startTime = frame * hopSec;
    const endTime = Math.min(durationSec, (end + 1) * hopSec);
    if (endTime > startTime) {
      islands.push({
        start: round3(startTime),
        end: round3(endTime),
        duration: round3(endTime - startTime),
      });
    }
    frame = end + 1;
  }

  // 4. Pauses: interior gaps plus the leading/trailing edges. Interior gaps are
  // reported from minPauseSec; edges from a slightly smaller threshold because a
  // recording that opens on room tone is not "glue" the way a 60 ms gap is.
  const pauses: SpeechPause[] = [];
  const pushPause = (start: number, end: number, edge?: 'start' | 'end'): void => {
    const span = end - start;
    if (!(span > 0)) return;
    if (edge === undefined ? span < minPauseSec : span <= VAD_EDGE_MIN_SEC) return;
    const classified = classifyPause(
      db,
      frameCount,
      floorDb,
      windowSec,
      hopSec,
      start,
      end,
      soundRiseDb,
      minSoundSec,
    );
    pauses.push({
      start: round3(start),
      end: round3(end),
      duration: round3(span),
      kind: classified.kind,
      ...(classified.soundAt !== undefined ? { soundAt: classified.soundAt } : {}),
      ...(edge !== undefined ? { edge } : {}),
    });
  };

  if (islands.length === 0) {
    // No speech at all: the whole recording is one pause. The AutoCut engine
    // keeps the source untouched when it sees this, rather than cutting it away.
    pushPause(0, durationSec, 'start');
  } else {
    const first = islands[0];
    const last = islands[islands.length - 1];
    if (first && first.start > 0) pushPause(0, first.start, 'start');
    for (let index = 1; index < islands.length; index += 1) {
      const before = islands[index - 1];
      const after = islands[index];
      if (before && after) pushPause(before.end, after.start);
    }
    if (last && last.end < durationSec) pushPause(last.end, durationSec, 'end');
  }

  // 5. Takes: 0.10 s lead/tail per island, merged when the padding overlaps.
  const takes: SpeechTake[] = [];
  for (const island of islands) {
    const start = Math.max(0, island.start - padSec);
    const end = Math.min(durationSec, island.end + padSec);
    const previous = takes[takes.length - 1];
    if (previous && start <= previous.end) {
      previous.end = end;
      previous.speechEnd = island.end;
      previous.duration = round3(previous.end - previous.start);
    } else {
      takes.push({
        start: round3(start),
        end: round3(end),
        duration: round3(end - start),
        speechStart: island.start,
        speechEnd: island.end,
      });
    }
  }

  return {
    durationSec: round3(durationSec),
    sampleRate,
    windowSec,
    hopSec,
    floorDb: round3(floorDb),
    speechFloorDb: round3(speechFloorDb),
    islands,
    takes,
    pauses,
    speechDurationSec: round3(islands.reduce((sum, island) => sum + island.duration, 0)),
  };
}