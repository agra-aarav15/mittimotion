/**
 * Shot boundary detection from injected downscaled frames.
 *
 * The media layer decodes frames; this module only does frame-difference math
 * (no direct media dependency), so it is pure and unit-testable. Boundaries are
 * frames whose mean luminance difference from the previous frame crosses an
 * adaptive threshold, with a minimum shot length to avoid flicker noise.
 */
import type { ShotAnalysis } from '../types';

export interface DownscaledFrame {
  /** frame time in source seconds */
  time: number;
  width: number;
  height: number;
  /** luminance 0..255, row-major, length = width * height */
  data: ArrayLike<number>;
}

export interface ShotDetectionOptions {
  /** absolute normalised difference threshold (default 0.14) */
  threshold?: number;
  /** also require diff > mean + k*std (default k = 1.25) */
  adaptiveK?: number;
  /** minimum seconds between boundaries (default 0.4) */
  minShotSeconds?: number;
  /** differences are multiplied by this for the 0..1 motion series (default 3) */
  motionGain?: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Mean absolute luminance difference between two frames (0..1). */
export function frameDifference(a: DownscaledFrame, b: DownscaledFrame): number {
  const length = Math.min(a.data.length, b.data.length);
  if (length === 0) return 0;
  let total = 0;
  for (let index = 0; index < length; index += 1) {
    total += Math.abs(a.data[index] - b.data[index]);
  }
  return clamp01(total / length / 255);
}

/** Convert RGBA ImageData-like bytes to a grayscale frame. */
export function toLuminanceFrame(
  time: number,
  width: number,
  height: number,
  rgba: ArrayLike<number>,
): DownscaledFrame {
  const pixels = width * height;
  const data = new Uint8ClampedArray(pixels);
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const offset = pixel * 4;
    if (offset + 2 < rgba.length) {
      // Rec. 601 luma, integer-friendly
      data[pixel] = Math.round(0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2]);
    }
  }
  return { time, width, height, data };
}

/** Frame times to sample a source for shot detection (default every 0.5s). */
export function shotSampleTimes(duration: number, stepSeconds = 0.5): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const step = Math.max(0.1, stepSeconds);
  const times: number[] = [];
  for (let time = 0; time < duration; time += step) times.push(round3(time));
  if (times[times.length - 1] !== round3(duration)) times.push(round3(duration));
  return times;
}

/**
 * Detect shot boundaries + per-second motion energy from sampled frames.
 * Frames may be unsorted and need not share dimensions (they are compared
 * pairwise by their overlapping luminance buffer).
 */
export function detectShots(frames: DownscaledFrame[], options: ShotDetectionOptions = {}): ShotAnalysis {
  const ordered = [...frames].filter((frame) => Number.isFinite(frame.time)).sort((a, b) => a.time - b.time);
  if (ordered.length === 0) return { shots: [], motion: [], duration: 0 };

  const duration = ordered[ordered.length - 1].time;
  const diffs: { time: number; difference: number }[] = [];
  for (let index = 1; index < ordered.length; index += 1) {
    diffs.push({ time: ordered[index].time, difference: frameDifference(ordered[index - 1], ordered[index]) });
  }

  // Adaptive threshold from the differences themselves.
  const values = diffs.map((entry) => entry.difference);
  const mean = values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const variance = values.length > 0 ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length : 0;
  const std = Math.sqrt(variance);
  const absolute = options.threshold ?? 0.14;
  const adaptive = mean + std * (options.adaptiveK ?? 1.25);
  const threshold = Math.max(absolute, adaptive);

  const minShotSeconds = options.minShotSeconds ?? 0.4;
  const shots: number[] = [0];
  let lastBoundary = 0;
  for (const entry of diffs) {
    if (entry.difference < threshold) continue;
    if (entry.time - lastBoundary < minShotSeconds) continue;
    shots.push(round3(entry.time));
    lastBoundary = entry.time;
  }

  // Per-second motion energy (0..1), bucketed from the frame differences.
  const seconds = Math.max(1, Math.ceil(duration));
  const motion = new Array<number>(seconds).fill(0);
  const counts = new Array<number>(seconds).fill(0);
  const gain = options.motionGain ?? 3;
  for (const entry of diffs) {
    const second = Math.min(seconds - 1, Math.floor(entry.time));
    motion[second] += clamp01(entry.difference * gain);
    counts[second] += 1;
  }
  for (let second = 0; second < seconds; second += 1) {
    motion[second] = counts[second] > 0 ? round3(motion[second] / counts[second]) : 0;
  }

  return { shots, motion, duration: round3(duration) };
}
