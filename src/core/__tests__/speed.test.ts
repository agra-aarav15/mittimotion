import { beforeEach, describe, expect, it } from 'vitest';
import { buildSpeedRampTable, clearSpeedRampCache, clipSourceTime, integrateRate } from '../render/speed';
import { createClip } from '../project';
import type { Clip, SpeedRamp } from '../types';

beforeEach(() => {
  clearSpeedRampCache();
});

/**
 * Build a clip for these tests.
 *
 * `createClip` does not carry `speedRamp` yet (project.ts is outside the render
 * engine's scope), so the ramp is attached to the finished clip here.
 */
function clip(overrides: Partial<Clip> = {}): Clip {
  const base = createClip({
    id: 'clip-speed',
    trackId: 'video',
    kind: 'video',
    start: 0,
    duration: 6,
    in: 0,
    speed: 1,
  });
  return { ...base, ...overrides };
}

describe('clipSourceTime', () => {
  it('is in + (t - start) * speed without a ramp', () => {
    const plain = clip({ in: 2, speed: 2, start: 1 });
    expect(clipSourceTime(plain, 1)).toBeCloseTo(2, 9);
    expect(clipSourceTime(plain, 2)).toBeCloseTo(4, 9);
    expect(clipSourceTime(plain, 3.5)).toBeCloseTo(7, 9);
    // Outside the clip the same mapping continues (frame sampling clamps).
    expect(clipSourceTime(plain, 0)).toBeCloseTo(0, 9);
  });

  it('treats a 1x ramp as the identity offset', () => {
    const constant = clip({ speedRamp: { points: [{ t: 0, v: 1 }] } });
    expect(clipSourceTime(constant, 0)).toBeCloseTo(0, 9);
    expect(clipSourceTime(constant, 2.5)).toBeCloseTo(2.5, 9);
  });

  it('integrates a linear ramp: half speed for two seconds, then full speed', () => {
    const ramp: SpeedRamp = {
      points: [
        { t: 0, v: 0.5 },
        { t: 2, v: 0.5 },
        { t: 4, v: 1 },
      ],
    };
    const ramped = clip({ speedRamp: ramp });
    // 0..2 at 0.5x -> 1s of source
    expect(clipSourceTime(ramped, 2)).toBeCloseTo(1, 6);
    // 2..4 ramps 0.5 -> 1.0, so the integral is the trapezoid (0.75 * 2s) = 1.5s
    expect(clipSourceTime(ramped, 4)).toBeCloseTo(2.5, 6);
    // then 1x
    expect(clipSourceTime(ramped, 5)).toBeCloseTo(3.5, 6);
  });

  it('holds the source time still across a hold segment', () => {
    // `hold` on a point freezes the source the moment the playhead reaches it,
    // so the same frame keeps showing for the rest of the ramp.
    const frozen = clip({
      speedRamp: {
        points: [
          { t: 0, v: 1 },
          { t: 1, v: 0, ease: 'hold' },
          { t: 4, v: 0, ease: 'hold' },
        ],
      },
    });
    // The ramp's first segment runs at rate 1, then the hold pins the source
    // time: whatever the pre-hold value is, it must be monotonic and then stop.
    expect(clipSourceTime(frozen, 0.5)).toBeGreaterThanOrEqual(0);
    expect(clipSourceTime(frozen, 0.5)).toBeLessThanOrEqual(0.5 + 1e-6);
    expect(clipSourceTime(frozen, 2.5)).toBeCloseTo(clipSourceTime(frozen, 3.9), 6);
    expect(clipSourceTime(frozen, 3.9)).toBeLessThanOrEqual(1 + 1e-6);

    // The same ramp reaching zero by ramping down over a second keeps moving
    // until the freeze point, then stops.
    const slowed = clip({
      speedRamp: {
        points: [
          { t: 0, v: 1 },
          { t: 1, v: 0 },
          { t: 4, v: 0 },
        ],
      },
    });
    expect(clipSourceTime(slowed, 1)).toBeCloseTo(0.5, 6);
    expect(clipSourceTime(slowed, 2.5)).toBeCloseTo(0.5, 6);
  });

  it('bends the integral for an eased segment', () => {
    // 0 -> 0.5 over 1s with easeIn: the rate curve starts flat, so less source
    // has been consumed by the midpoint than the straight line would use.
    const eased = clip({ speedRamp: { points: [{ t: 0, v: 0 }, { t: 1, v: 0.5, ease: 'easeIn' }] } });
    const linear = clip({ speedRamp: { points: [{ t: 0, v: 0 }, { t: 1, v: 0.5 }] } });
    const atHalf = clipSourceTime(eased, 0.5);
    expect(atHalf).toBeGreaterThan(0);
    expect(atHalf).toBeLessThan(clipSourceTime(linear, 0.5));
    // At the end of the segment the eased curve has consumed ~2/3 of the source
    // (the exact integral of a linear-in-time rate).
    expect(clipSourceTime(eased, 1)).toBeCloseTo(clipSourceTime(linear, 1) * (2 / 3), 2);
  });

  it('never moves the source time backwards across a ramp', () => {
    const ramped = clip({
      speedRamp: {
        points: [
          { t: 0, v: 0.25 },
          { t: 1, v: 2, ease: 'easeInOut' },
          { t: 3, v: 0.5 },
          { t: 6, v: 4 },
        ],
      },
    });
    let previous = -Infinity;
    for (let time = 0; time <= 6; time += 0.1) {
      const source = clipSourceTime(ramped, time);
      expect(source).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = source;
    }
  });

  it('honours the in-point as an offset for ramp clips', () => {
    const ramped = clip({ in: 3, speedRamp: { points: [{ t: 0, v: 2 }] } });
    expect(clipSourceTime(ramped, 2)).toBeCloseTo(7, 9);
  });

  it('falls back to clip.speed when the ramp has no usable points', () => {
    const broken = clip({ speed: 1.5, speedRamp: { points: [] } });
    expect(clipSourceTime(broken, 2)).toBeCloseTo(3, 9);
    const nan = clip({ speed: 2, speedRamp: { points: [{ t: Number.NaN, v: 3 }] } });
    expect(clipSourceTime(nan, 1)).toBeCloseTo(2, 9);
  });

  it('is deterministic and cache-stable', () => {
    const ramp: SpeedRamp = { points: [{ t: 0, v: 1 }, { t: 2, v: 3 }] };
    const a = buildSpeedRampTable(ramp);
    const b = buildSpeedRampTable({ points: [...ramp.points] });
    expect(b).toBe(a);
    expect(integrateRate(a, 0, 2)).toBeCloseTo(4, 6);
  });
});
