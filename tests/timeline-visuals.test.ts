/**
 * Contract tests for src/core/timelineVisuals.ts (docs/WORK-DEEPSEEK.md Task 6).
 *
 * These are pure, deterministic, zero-DOM helpers: `sliceClipPeaks` resamples an
 * asset's waveform peaks over exactly the source window a clip plays, and
 * `computeClipKeyframeFractions` maps real `Keyframe.t` values to normalized
 * positions inside the clip. No store, no platform, no globals are needed.
 */
import { describe, expect, it } from 'vitest';
import { computeClipKeyframeFractions, sliceClipPeaks } from '@/core/timelineVisuals';
import type { AnimatableProp, Clip, Keyframe, MediaAsset } from '@/core/types';

type ClipWindow = Pick<Clip, 'in' | 'duration' | 'speed'>;
type AssetPeaks = Pick<MediaAsset, 'duration' | 'peaks'>;
type KeyframeTracks = Partial<Record<AnimatableProp, Keyframe[]>>;

/** Build the exact `Pick<Clip, 'in'|'duration'|'speed'>` shape the helper takes. */
function clip(inSec: number, duration: number, speed = 1): ClipWindow {
  return { in: inSec, duration, speed };
}

/** Build the exact `Pick<MediaAsset, 'duration'|'peaks'>` shape the helper takes. */
function asset(duration: number, peaks: number[] | undefined): AssetPeaks {
  return { duration, peaks };
}

/** Real keyframes, exactly as clips store them. */
function kf(t: number, v = 1): Keyframe {
  return { t, v };
}

describe('sliceClipPeaks', () => {
  it('returns undefined when the asset is missing, has no peaks, or has empty peaks', () => {
    expect(sliceClipPeaks(clip(0, 1), undefined)).toBeUndefined();
    expect(sliceClipPeaks(clip(0, 1), asset(10, undefined))).toBeUndefined();
    expect(sliceClipPeaks(clip(0, 1), asset(10, []))).toBeUndefined();
  });

  it('returns undefined for a non-positive asset duration or clip duration', () => {
    expect(sliceClipPeaks(clip(0, 1), asset(0, [0.4, 0.8]))).toBeUndefined();
    expect(sliceClipPeaks(clip(0, 1), asset(-3, [0.4, 0.8]))).toBeUndefined();
    expect(sliceClipPeaks(clip(0, 0), asset(10, [0.4, 0.8]))).toBeUndefined();
    expect(sliceClipPeaks(clip(0, -1), asset(10, [0.4, 0.8]))).toBeUndefined();
  });

  it('returns undefined when the in-point starts at or beyond the asset end', () => {
    expect(sliceClipPeaks(clip(20, 1), asset(10, [0.5, 0.9]))).toBeUndefined();
    // in === duration leaves an empty [in, end) window
    expect(sliceClipPeaks(clip(10, 1), asset(10, [0.5, 0.9]))).toBeUndefined();
  });

  it('trims to the clip window selected by `in`', () => {
    // 10 samples over 10s => 1 sample per second; seconds 2..5 are loud.
    const peaks = [0, 0, 1, 1, 1, 1, 0, 0, 0, 0];
    const loud = sliceClipPeaks(clip(2, 2), asset(10, peaks), 4);
    expect(loud).toHaveLength(4);
    expect(loud).toEqual([1, 1, 1, 1]);

    // Seconds 6..8 are silent: a window that excludes the loud region reads 0.
    const quiet = sliceClipPeaks(clip(6, 2), asset(10, peaks), 4);
    expect(quiet).toEqual([0, 0, 0, 0]);
  });

  it('scales the source window by clip.speed', () => {
    // 4 samples over 4s; only the last second is loud.
    const peaks = [0, 0, 0, 1];
    // 1s of timeline at speed 1 reads 1s of source (silent);
    // at speed 4 it reads the whole 4s asset (loud at the end).
    const slow = sliceClipPeaks(clip(0, 1, 1), asset(4, peaks), 4);
    const fast = sliceClipPeaks(clip(0, 1, 4), asset(4, peaks), 4);
    expect(slow).toEqual([0, 0, 0, 0]);
    expect(fast).toEqual([0, 0, 0, 1]);
  });

  it('max-pools when downsampling so each bucket reports its loudest sample', () => {
    const peaks = [0.1, 0.2, 0.9, 0.3, 0.4, 0.5, 0.6, 0.7];
    expect(sliceClipPeaks(clip(0, 8), asset(8, peaks), 4)).toEqual([0.2, 0.9, 0.5, 0.7]);
  });

  it('interpolates between samples when upsampling, staying monotone per segment', () => {
    // Linear ramp 0, .25, .5, .75, 1 over 5s: the continuous interpolation is x/4.
    const peaks = [0, 0.25, 0.5, 0.75, 1];
    const bars = sliceClipPeaks(clip(0, 5), asset(5, peaks), 20)!;
    expect(bars).toHaveLength(20);
    expect(bars[0]).toBeCloseTo(0.03125, 10);
    // Buckets 0..15 sample strictly inside the last segment, so they must rise.
    for (let index = 1; index <= 15; index += 1) {
      expect(bars[index]).toBeGreaterThan(bars[index - 1]);
    }
    // Every value stays inside the normalized sampling range.
    for (const value of bars) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('keeps the bucket inside the sampled range when interpolating between unequal neighbours', () => {
    const peaks = [0, 0.5, 1, 0.5];
    const bars = sliceClipPeaks(clip(1, 2), asset(4, peaks), 8)!;
    expect(bars).toHaveLength(8);
    // Interpolation must never undershoot the lower sample nor overshoot the higher one.
    expect(Math.min(...bars)).toBeGreaterThanOrEqual(0.5);
    expect(Math.max(...bars)).toBeLessThanOrEqual(1);
  });

  it('clamps the bar count into [4, 256]', () => {
    const peaks = [0.2, 0.5, 0.8, 0.4, 0.9, 0.1];
    expect(sliceClipPeaks(clip(0, 6), asset(6, peaks), 1)).toHaveLength(4);
    expect(sliceClipPeaks(clip(0, 6), asset(6, peaks), -12)).toHaveLength(4);
    expect(sliceClipPeaks(clip(0, 6), asset(6, peaks), 48)).toHaveLength(48);
    expect(sliceClipPeaks(clip(0, 6), asset(6, peaks), 1000)).toHaveLength(256);
  });

  it('clamps out-of-range and non-finite samples into [0, 1]', () => {
    const peaks = [2, -3, 0.5, Number.NaN, 5];
    for (const bars of [4, 32, 256]) {
      const values = sliceClipPeaks(clip(0, 5), asset(5, peaks), bars)!;
      expect(values).toHaveLength(bars);
      for (const value of values) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('computeClipKeyframeFractions', () => {
  it('returns an empty list for a missing, empty or zero-duration clip', () => {
    const tracks: KeyframeTracks = { opacity: [kf(0)] };
    expect(computeClipKeyframeFractions({ duration: 0, keyframes: tracks })).toEqual([]);
    expect(computeClipKeyframeFractions({ duration: -2, keyframes: tracks })).toEqual([]);
    expect(computeClipKeyframeFractions({ duration: 4 })).toEqual([]);
    expect(computeClipKeyframeFractions({ duration: 4, keyframes: {} })).toEqual([]);
    expect(computeClipKeyframeFractions({ duration: 4, keyframes: { opacity: [] } })).toEqual([]);
  });

  it('collects keyframes from every animated track, sorted ascending', () => {
    const tracks: KeyframeTracks = {
      scale: [kf(7.5)],
      opacity: [kf(5), kf(2)],
      volume: [kf(0)],
    };
    expect(computeClipKeyframeFractions({ duration: 10, keyframes: tracks })).toEqual([0, 0.2, 0.5, 0.75]);
  });

  it('drops fractions past the duration but keeps exactly 1', () => {
    const tracks: KeyframeTracks = { opacity: [kf(10), kf(10.5), kf(12), kf(-1)] };
    expect(computeClipKeyframeFractions({ duration: 10, keyframes: tracks })).toEqual([1]);
  });

  it('deduplicates fractions within 0.005 of the previously kept value', () => {
    const tracks: KeyframeTracks = {
      opacity: [kf(200), kf(201)],
      scale: [kf(206), kf(205)],
    };
    // 0.2 kept; 0.201 within tolerance; 0.205 within tolerance of 0.2; 0.206 is 0.006 away.
    expect(computeClipKeyframeFractions({ duration: 1000, keyframes: tracks })).toEqual([0.2, 0.206]);
  });

  it('keeps a fraction exactly 0.005 away from the previous one', () => {
    const tracks: KeyframeTracks = { opacity: [kf(0), kf(5)] };
    // duration 1000 => 0 and 0.005: the tolerance is "strictly less than 0.005".
    expect(computeClipKeyframeFractions({ duration: 1000, keyframes: tracks })).toEqual([0, 0.005]);
  });

  it('ignores non-finite times and returns values within [0, 1]', () => {
    const tracks: KeyframeTracks = {
      opacity: [kf(Number.NaN), kf(Number.POSITIVE_INFINITY)],
      scale: [kf(4), kf(8)],
    };
    const fractions = computeClipKeyframeFractions({ duration: 8, keyframes: tracks });
    expect(fractions).toEqual([0.5, 1]);
    for (const fraction of fractions) {
      expect(fraction).toBeGreaterThanOrEqual(0);
      expect(fraction).toBeLessThanOrEqual(1);
    }
  });
});
