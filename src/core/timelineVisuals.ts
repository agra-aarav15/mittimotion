/**
 * Timeline visual data helpers.
 *
 * Pure, deterministic, zero-DOM functions that turn real project data
 * (`MediaAsset.peaks`, `Clip.keyframes`) into the small normalized arrays the
 * timeline UI draws from:
 *
 * - `sliceClipPeaks` resamples an asset's waveform peaks down to the exact
 *   source window a clip plays, so an audio waveform lines up with the clip's
 *   `in` handle, `duration` and `speed`.
 * - `computeClipKeyframeFractions` maps every keyframe's clip-local time to a
 *   `0..1` position inside the clip so the timeline can draw real keyframe
 *   markers instead of hardcoded dots.
 *
 * No canvas, no DOM, no store imports: safe to call from render code and from
 * unit tests in Node.
 */
import type { Clip, Keyframe, MediaAsset } from './types';

/** Clamp into the normalized `0..1` range; non-finite values become `0`. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** A peak sample that is missing or non-finite contributes no amplitude. */
function peakAt(peaks: number[], index: number): number {
  if (index < 0 || index >= peaks.length) return 0;
  const value = peaks[index];
  return Number.isFinite(value) ? value : 0;
}

/**
 * Resample normalized peak amplitudes to the slice of source media a clip
 * actually plays.
 *
 * The source window is `[in, in + duration * speed)` clamped to the asset
 * duration, then resampled into `Math.max(4, Math.min(256, Math.round(targetBars)))`
 * buckets: max-pooling when a bucket covers at least one sample (downsampling),
 * linear interpolation at the bucket centre when it covers less (upsampling).
 * Every returned value is clamped to `[0, 1]`.
 *
 * Returns `undefined` when there is nothing meaningful to draw: no asset, no
 * peaks, a non-positive asset duration, a non-positive clip duration, or an
 * empty source window.
 */
export function sliceClipPeaks(
  clip: Pick<Clip, 'in' | 'duration' | 'speed'>,
  asset: Pick<MediaAsset, 'duration' | 'peaks'> | undefined,
  targetBars = 48,
): number[] | undefined {
  if (!asset?.peaks || asset.peaks.length === 0 || !(asset.duration > 0) || !(clip.duration > 0)) {
    return undefined;
  }

  const peaks = asset.peaks;
  const n = peaks.length;

  const inSec = Math.max(0, clip.in ?? 0);
  const speed = clip.speed > 0 ? clip.speed : 1;
  const spanSec = clip.duration * speed;
  const endSec = Math.min(asset.duration, inSec + spanSec);
  if (!(endSec > inSec)) return undefined;

  const bars = Math.max(4, Math.min(256, Math.round(targetBars)));
  const f0 = clamp01(inSec / asset.duration);
  const f1 = clamp01(endSec / asset.duration);

  const out: number[] = [];
  for (let b = 0; b < bars; b += 1) {
    const t0 = f0 + ((f1 - f0) * b) / bars;
    const t1 = f0 + ((f1 - f0) * (b + 1)) / bars;
    const s0 = t0 * n;
    const s1 = t1 * n;

    let value: number;
    if (s1 - s0 >= 1) {
      // Max-pool: one sample bucket may cover many source peaks.
      const first = Math.floor(s0);
      const last = Math.min(n - 1, Math.max(Math.floor(s0), Math.ceil(s1) - 1));
      let max = 0;
      for (let i = first; i <= last; i += 1) {
        const peak = peakAt(peaks, i);
        if (peak > max) max = peak;
      }
      value = max;
    } else {
      // Upsample: interpolate between the two peaks around the bucket centre.
      const centre = (s0 + s1) / 2;
      const lower = Math.floor(centre);
      const upper = Math.ceil(centre);
      const a = peakAt(peaks, lower);
      const c = peakAt(peaks, upper);
      const frac = centre - lower;
      value = a + (c - a) * frac;
    }

    out.push(clamp01(value));
  }

  return out;
}

/**
 * Collect every keyframe time across all animated properties as a normalized
 * `0..1` position within the clip, deduplicated and sorted ascending.
 *
 * Keyframes are clip-local (`Keyframe.t` is seconds from the clip start), so a
 * value is kept only when it is finite and already inside `[0, 1]` after
 * division. Values within `0.005` of the previously kept value collapse into
 * one marker. Returns `[]` when the clip has no positive duration or no
 * keyframes.
 */
export function computeClipKeyframeFractions(clip: Pick<Clip, 'duration' | 'keyframes'>): number[] {
  if (!(clip.duration > 0)) return [];

  const tracks: (Keyframe[] | undefined)[] = Object.values(clip.keyframes ?? {});
  const fractions: number[] = [];

  for (const track of tracks) {
    if (!track) continue;
    for (const keyframe of track) {
      const t = keyframe?.t;
      if (!Number.isFinite(t)) continue;
      const fraction = t / clip.duration;
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
      fractions.push(fraction);
    }
  }

  fractions.sort((a, b) => a - b);

  const deduped: number[] = [];
  for (const fraction of fractions) {
    const last = deduped[deduped.length - 1];
    if (last !== undefined && Math.abs(fraction - last) < 0.005) continue;
    deduped.push(fraction);
  }

  return deduped;
}
