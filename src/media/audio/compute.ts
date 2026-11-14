/**
 * Pure mixer maths: pan law, EQ/denoise curves, speech-envelope analysis and
 * sidechain duck-gain scheduling.
 *
 * Everything here is a deterministic function of its arguments — no wall clock,
 * no randomness, no WebAudio. The graph builder, the offline exporter and the
 * unit tests all consume these same numbers, which is what makes preview and
 * export agree.
 */
import type { TrackAudio } from '../../core/types';

// ---------------------------------------------------------------------------
// small numeric helpers
// ---------------------------------------------------------------------------

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

/** Clamp to a 0..1 audio constant (NaN -> 0, the silent choice). */
export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** Clamp to -1..1 for bipolar controls. */
export function clampBipolar(value: number): number {
  return clamp(value, -1, 1);
}

// ---------------------------------------------------------------------------
// equal-power pan
// ---------------------------------------------------------------------------

/**
 * Equal-power pan coefficients for a -1 (left) .. 1 (right) position.
 *
 * The returned pair is the stereo crossfade fed to a splitter/merger pan stage:
 * left  = cos(θ), right = sin(θ), with θ = (pan + 1) * π/4. The pair always
 * satisfies left² + right² = 1 (constant power), so a mono source keeps the same
 * loudness as it moves across the image.
 *
 * Because a plain equal-power crossfade costs -3 dB for an uncorrelated stereo
 * source at centre, `panLift` supplies the matching make-up so pan = 0 is
 * gain-transparent.
 */
export function panGains(pan: number): { left: number; right: number } {
  const theta = ((clampBipolar(pan) + 1) * Math.PI) / 4;
  return { left: Math.cos(theta), right: Math.sin(theta) };
}

/** Make-up gain that keeps a centred track gain-transparent (1 .. 1/√2). */
export function panLift(pan: number): number {
  const gains = panGains(pan);
  return 1 / Math.max(1e-6, Math.hypot(gains.left, gains.right));
}

// ---------------------------------------------------------------------------
// EQ
// ---------------------------------------------------------------------------

export type EqBandType = 'lowshelf' | 'peaking' | 'highshelf';

export interface EqBandSpec {
  /** stable id, also used as the human-readable band name in the mixer UI */
  band: 'low' | 'mid' | 'high';
  type: EqBandType;
  /** Hz */
  frequency: number;
  /** Q for the peaking band; shelves ignore it */
  q: number;
  /** dB, 0 = bypass */
  gainDb: number;
}

/** Fixed band geometry shared by preview and export. */
export const EQ_LOW_HZ = 200;
export const EQ_MID_HZ = 1_000;
export const EQ_MID_Q = 0.7;
export const EQ_HIGH_HZ = 8_000;

/** Unit EQ stays bypassed; anything beyond this is a real change. */
const EQ_EPSILON = 1e-4;

/**
 * Map a -1..1 EQ amount to dB: +6 dB fully boosted, -24 dB fully cut.
 * Cuts are deliberately deeper than boosts (the usual mixing instinct).
 */
export function eqGainDb(amount: number): number {
  const value = clampBipolar(amount);
  return value >= 0 ? value * 6 : value * 24;
}

/**
 * The three BiquadFilterNode bands a track's eqLow/eqMid/eqHigh produce, always
 * in signal order low -> mid -> high. Bands at neutral are still returned (the
 * graph builder skips them) so callers can reason about the full chain.
 */
export function eqBandSpecs(audio: TrackAudio): EqBandSpec[] {
  return [
    { band: 'low', type: 'lowshelf', frequency: EQ_LOW_HZ, q: EQ_MID_Q, gainDb: eqGainDb(audio.eqLow) },
    { band: 'mid', type: 'peaking', frequency: EQ_MID_HZ, q: EQ_MID_Q, gainDb: eqGainDb(audio.eqMid) },
    { band: 'high', type: 'highshelf', frequency: EQ_HIGH_HZ, q: EQ_MID_Q, gainDb: eqGainDb(audio.eqHigh) },
  ];
}

/** Is this band worth instantiating? */
export function eqBandActive(spec: EqBandSpec): boolean {
  return Math.abs(spec.gainDb) > EQ_EPSILON;
}

// ---------------------------------------------------------------------------
// denoise (expander) + master limiting (compressor)
// ---------------------------------------------------------------------------

export interface CompressorSpec {
  thresholdDb: number;
  kneeDb: number;
  /** >1 compresses; <1 expands (used for the denoise gate) */
  ratio: number;
  attackSeconds: number;
  releaseSeconds: number;
}

/** No denoise is a literal bypass; only denoise > 0 builds a node. */
export function denoiseActive(denoise: number): boolean {
  return clamp01(denoise) > EQ_EPSILON;
}

/**
 * Denoise as a downward expander: signal below the threshold is pushed further
 * down (room tone, hiss, fan noise), speech above it passes untouched. The
 * threshold rises and the expansion gets harder with `denoise`, so the knob is
 * monotonic. The ratio is >= 1 because a DynamicsCompressorNode only ever
 * compresses; keeping the level under the threshold is what darkens the floor.
 */
export function denoiseCompressorSpec(denoise: number): CompressorSpec {
  const amount = clamp01(denoise);
  return {
    thresholdDb: -50 + amount * 25,
    kneeDb: 6,
    ratio: 1 + 4 * amount,
    attackSeconds: 0.004,
    releaseSeconds: 0.12,
  };
}

/** Master safety limiter: hard-ish ceiling just below full scale. */
export function masterLimiterSpec(): CompressorSpec {
  return { thresholdDb: -1, kneeDb: 0, ratio: 20, attackSeconds: 0.002, releaseSeconds: 0.08 };
}

// ---------------------------------------------------------------------------
// speech envelope
// ---------------------------------------------------------------------------

export interface EnvelopeFrame {
  /** timeline seconds */
  t: number;
  /** 0..1 short-time RMS, normalised to the loudest speech frame */
  level: number;
}

export interface EnvelopeOptions {
  /** frame hop seconds (default 0.01 = 100 Hz analysis) */
  hopSeconds?: number;
  /** analysis window seconds (default 0.03) */
  windowSeconds?: number;
  /** how much of a frame's span the window may cover (default 3) */
  maxWindowFrames?: number;
}

/** Speech is "present" when a frame reaches this fraction of the speech peak. */
export const SPEECH_ACTIVE_LEVEL = 0.15;

/** Ducking attack: how fast the bed drops when speech starts. */
export const DUCK_ATTACK_SECONDS = 0.06;

/** Consecutive frames; one frozen analysis hop shared by envelope and duck curve. */
export function frameCountFor(duration: number, hopSeconds: number): number {
  if (!(duration > 0) || !(hopSeconds > 0)) return 0;
  return Math.max(1, Math.ceil(duration / hopSeconds));
}

/**
 * Short-time RMS envelope of a decoded buffer for the slice of timeline time the
 * clip occupies.
 *
 * The clip is mapped through its in-point and speed, so the envelope follows the
 * audio that actually plays. Pitch is irrelevant here: only the amplitude
 * contour of the speech matters for a sidechain. Slower/faster playback is
 * approximated by nearest-frame sampling, which is exact for speed = 1 and is
 * deterministic for every other rate.
 */
export function envelopeFromClipAudio(
  buffer: AudioBuffer,
  clip: { start: number; in: number; duration: number; speed: number },
  options: EnvelopeOptions = {},
): EnvelopeFrame[] {
  const hop = options.hopSeconds ?? 0.01;
  const windowSeconds = options.windowSeconds ?? 0.03;
  const frames = frameCountFor(clip.duration, hop);
  if (frames === 0 || buffer.duration <= 0 || buffer.numberOfChannels <= 0) return [];

  const rate = buffer.sampleRate;
  if (!(rate > 0)) return [];

  const windowSamples = Math.max(1, Math.round(windowSeconds * rate));
  const speed = clip.speed > 0 ? clip.speed : 1;
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < Math.min(2, buffer.numberOfChannels); channel += 1) {
    channels.push(buffer.getChannelData(channel));
  }
  const sourceLength = channels[0]!.length;

  const out: EnvelopeFrame[] = new Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    const timelineTime = clip.start + frame * hop;
    const sourceTime = clip.in + Math.max(0, timelineTime - clip.start) * speed;
    const from = Math.round(sourceTime * rate);
    let sum = 0;
    let count = 0;
    for (let sample = from; sample < from + windowSamples; sample += 1) {
      if (sample < 0) continue;
      if (sample >= sourceLength) break;
      let mono = 0;
      for (const data of channels) mono += data[sample]!;
      mono /= channels.length;
      sum += mono * mono;
      count += 1;
    }
    out[frame] = { t: timelineTime, level: count > 0 ? Math.sqrt(sum / count) : 0 };
  }
  return out;
}

/**
 * Hard-cut envelope for a known speech window (caption cues): a real time span
 * taken from the timeline's own data rather than a synthesized audio signal.
 */
export function envelopeFromSpan(
  start: number,
  end: number,
  duration: number,
  options: EnvelopeOptions = {},
): EnvelopeFrame[] {
  const hop = options.hopSeconds ?? 0.01;
  const frames = frameCountFor(duration, hop);
  if (frames === 0) return [];
  const from = Math.max(0, start);
  const to = Math.min(duration, end);
  const out: EnvelopeFrame[] = new Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    const t = frame * hop;
    out[frame] = { t, level: t >= from && t < to ? 1 : 0 };
  }
  return out;
}

/**
 * Combine per-source envelopes (timeline-absolute, one entry per source) into a
 * single normalised speech envelope: per frame, the loudest source wins.
 *
 * `duration` bounds the result; every returned level is in 0..1 relative to the
 * loudest frame of the loudest source, so `SPEECH_ACTIVE_LEVEL` is a stable
 * "is anyone talking" test regardless of recording level.
 */
export function combineEnvelopes(
  sources: EnvelopeFrame[][],
  duration: number,
  options: EnvelopeOptions = {},
): EnvelopeFrame[] {
  const hop = options.hopSeconds ?? 0.01;
  const frames = frameCountFor(duration, hop);
  if (frames === 0 || sources.length === 0) return [];

  const level = new Float64Array(frames);
  let peak = 0;
  for (const source of sources) {
    for (const frame of source) {
      if (frame.level <= 0) continue;
      const index = clamp(Math.round(frame.t / hop), 0, frames - 1);
      if (frame.level > level[index]!) level[index] = frame.level;
    }
  }
  for (let index = 0; index < frames; index += 1) {
    const value = level[index]!;
    if (value > peak) peak = value;
  }

  const out: EnvelopeFrame[] = new Array(frames);
  for (let index = 0; index < frames; index += 1) {
    out[index] = { t: index * hop, level: peak > 1e-9 ? clamp01(level[index]! / peak) : 0 };
  }
  return out;
}

// ---------------------------------------------------------------------------
// sidechain duck curve
// ---------------------------------------------------------------------------

export interface DuckCurveOptions {
  /** 0..1, how far the gain drops while speech is present */
  amount: number;
  /** seconds to recover after speech stops */
  release: number;
  /**
   * Accepted for symmetry with the envelope analysis options. The curve is built
   * from its semantic segments, so the frames' own timestamps are authoritative
   * and this value does not change the result.
   */
  hopSeconds?: number;
}

/**
 * Turn a speech envelope into the ducking gain automation for one track.
 *
 * The curve is piecewise linear and timeline-absolute, built from its semantic
 * segments so the timings are exact rather than an approximation of a sampled
 * curve:
 *  - unity while no speech frame reaches `SPEECH_ACTIVE_LEVEL`;
 *  - a linear attack down to `1 - amount` over `DUCK_ATTACK_SECONDS`;
 *  - a flat hold at `1 - amount` while speech frames keep arriving;
 *  - a linear release back to unity over `release` seconds after the last frame.
 *
 * Release is a true recovery ramp, not a hold or a timer: if speech resumes
 * mid-release, the attack re-anchors from whatever gain the ramp had reached.
 * Output is one event per segment end (a handful per speech region), so long
 * timelines do not flood the automation queue.
 */
export function buildDuckCurve(envelope: EnvelopeFrame[], options: DuckCurveOptions): Array<[number, number]> {
  const amount = clamp01(options.amount);
  const release = Math.max(0, options.release);
  if (envelope.length === 0 || amount <= 0) return [];

  const attack = DUCK_ATTACK_SECONDS;
  const floor = snapGain(1 - amount);
  const curve: Array<[number, number]> = [];
  const emit = (time: number, value: number): void => {
    const point: [number, number] = [snapTime(time), snapGain(value)];
    const previous = curve[curve.length - 1];
    if (!previous) {
      curve.push(point);
      return;
    }
    if (point[0] === previous[0]) {
      curve[curve.length - 1] = point;
      return;
    }
    if (point[0] < previous[0]) return;
    // Collinear and same slope as the last segment: nothing new to schedule.
    if (curve.length >= 2) {
      const before = curve[curve.length - 2]!;
      const span = point[0] - before[0];
      if (span > 0) {
        const expected = before[1] + ((point[1] - before[1]) * (previous[0] - before[0])) / span;
        if (Math.abs(expected - previous[1]) <= 1e-9) {
          curve[curve.length - 1] = point;
          return;
        }
      }
    }
    curve.push(point);
  };

  // 0 = idle at unity, 1 = attacking toward the floor, -1 = releasing back to unity.
  let direction = 0;
  let originTime = 0;
  let base = 1;

  for (const frame of envelope) {
    const speech = frame.level >= SPEECH_ACTIVE_LEVEL;
    if (speech) {
      if (direction !== 1) {
        direction = 1;
        originTime = frame.t;
        base = curve[curve.length - 1]?.[1] ?? 1;
      }
      if (frame.t - originTime < attack) {
        emit(frame.t, Math.max(floor, base - (base - floor) * ((frame.t - originTime) / attack)));
      } else {
        emit(originTime + attack, floor);
        emit(frame.t, floor);
      }
    } else if (direction === 1 || direction === -1) {
      if (direction === 1) {
        direction = -1;
        originTime = frame.t;
        base = curve[curve.length - 1]?.[1] ?? floor;
      }
      const elapsed = frame.t - originTime;
      if (elapsed < release) {
        emit(frame.t, Math.min(1, base + (1 - base) * (elapsed / release)));
      } else {
        emit(originTime + release, 1);
        emit(frame.t, 1);
        direction = 0;
      }
    } else {
      emit(frame.t, 1);
    }
  }

  // The envelope can end mid-ramp; close the segment so the curve settles.
  if (direction === 1) {
    emit(originTime + attack, floor);
    emit(originTime + attack + release, 1);
  } else if (direction === -1) {
    emit(originTime + release, 1);
  }
  if (curve.length === 0) emit(0, 1);
  return curve;
}

/** 1e-6 is well below any audible gain step and above float noise. */
function snapGain(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** Snap a timeline time to microseconds so automation times stay byte-stable. */
function snapTime(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** Linear dB <-> gain helpers, exported because the mixer reports both. */
export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  return 20 * Math.log10(Math.max(1e-6, gain));
}
