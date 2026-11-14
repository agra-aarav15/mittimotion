import { describe, expect, it } from 'vitest';
import type { RgbTriple, SpeedPoint } from '@/core/types';
import {
  ANIMATABLE_PROPS,
  GRADE_LIMITS,
  RAMP_PRESETS,
  RENDERED_PROPS,
  clampGradeValue,
  clampRate,
  cssToken,
  defaultRampPoints,
  formatTriple,
  formatUnits,
  gradeFromSlider,
  insertRampPoint,
  isRenderedProp,
  localTimeFor,
  mergeTrackAudio,
  normaliseChroma,
  normaliseMask,
  normaliseRampPoints,
  removeRampPoint,
  replaceKeyframe,
  roundTo,
  snapToFrame,
  updateRampPoint,
  upsertKeyframe,
  wheelToTriple,
  tripleToWheel,
} from '../inspectorMath';
import type { Clip } from '@/core/types';

function clipAt(start: number, duration: number): Clip {
  return {
    id: 'clip-1',
    trackId: 'video',
    kind: 'video',
    start,
    duration,
    in: 0,
    speed: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0 },
    opacity: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
}

function close(actual: number, expected: number, precision = 6): void {
  expect(Math.abs(actual - expected)).toBeLessThan(10 ** -precision);
}

function mean(triple: RgbTriple): number {
  return (triple.r + triple.g + triple.b) / 3;
}

describe('value formatting and clamping', () => {
  it('rounds without negative zero and rejects non-finite input', () => {
    expect(roundTo(0.12345, 3)).toBe(0.123);
    expect(roundTo(-0.0001, 2)).toBe(0);
    expect(Object.is(roundTo(-0.0001, 2), -0)).toBe(false);
    expect(roundTo(Number.NaN)).toBe(0);
    expect(roundTo(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('formats fixed-decimal readouts with a unit suffix', () => {
    expect(formatUnits(1, 2, 'x')).toBe('1.00x');
    expect(formatUnits(0.256, 1, 's')).toBe('0.3s');
    expect(formatUnits(Number.NaN, 2)).toBe('0.00');
  });

  it('clamps grade values into the renderer range per key', () => {
    expect(clampGradeValue('exposure', 5)).toBe(GRADE_LIMITS.exposure.max);
    expect(clampGradeValue('exposure', -5)).toBe(GRADE_LIMITS.exposure.min);
    expect(clampGradeValue('contrast', 0)).toBe(GRADE_LIMITS.contrast.min);
    expect(clampGradeValue('hue', 999)).toBe(180);
    expect(clampGradeValue('vignette', -1)).toBe(0);
  });

  it('maps a slider fraction onto the model range', () => {
    // Additive fields scale by the side of neutral they sit on.
    expect(gradeFromSlider('exposure', 0.5)).toBe(0.5);
    expect(gradeFromSlider('exposure', -0.5)).toBe(-0.5);
    expect(gradeFromSlider('hue', -1)).toBe(-180);
    expect(gradeFromSlider('hue', 1)).toBe(180);
    // Multiplicative fields keep 1.00 at the middle of the travel.
    expect(gradeFromSlider('contrast', 0)).toBe(1);
    expect(gradeFromSlider('contrast', 1)).toBe(GRADE_LIMITS.contrast.max);
    expect(gradeFromSlider('contrast', -1)).toBe(GRADE_LIMITS.contrast.min);
    // Out-of-range travel is clamped to the renderer bounds.
    expect(gradeFromSlider('grain', 2)).toBe(1);
    expect(gradeFromSlider('grain', -2)).toBe(0);
  });
});

describe('wheel to grade mapping', () => {
  it('is neutral at the centre', () => {
    const triple = wheelToTriple({ cx: 0.5, cy: 0.5 });
    close(triple.r, 1);
    close(triple.g, 1);
    close(triple.b, 1);
  });

  it('pushes the primary the marker sits on and pulls the complement', () => {
    const right = wheelToTriple({ cx: 0.85, cy: 0.5 });
    expect(right.r).toBeGreaterThan(1);
    expect(right.g).toBeLessThan(1);
    expect(right.b).toBeLessThan(1);
  });

  it('treats the vertical axis as a hue push, not a brightness change', () => {
    const up = wheelToTriple({ cx: 0.5, cy: 0.25 });
    const down = wheelToTriple({ cx: 0.5, cy: 0.75 });
    // No luma drift at rest: every channel keeps the neutral mean.
    close(mean(up), 1, 4);
    close(mean(down), 1, 4);
    // Opposite hue pushes mirror each other.
    close(up.r, down.r, 4);
    close(up.g, down.b, 4);
    expect(up.g).not.toBeCloseTo(up.b, 3);
  });

  it('stays inside the usable 0..2 range at the rim and outside it', () => {
    for (const cx of [0, 0.1, 0.9, 1, -1, 2]) {
      const triple = wheelToTriple({ cx, cy: 0 });
      expect(triple.r).toBeGreaterThanOrEqual(0);
      expect(triple.r).toBeLessThanOrEqual(2);
      expect(triple.g).toBeGreaterThanOrEqual(0);
      expect(triple.g).toBeLessThanOrEqual(2);
      expect(triple.b).toBeGreaterThanOrEqual(0);
      expect(triple.b).toBeLessThanOrEqual(2);
    }
  });

  it('keeps a full-colour rim push without flattening into a clamp', () => {
    const rim = wheelToTriple({ cx: 1, cy: 0.5 });
    expect(rim.r).toBeLessThan(2);
    expect(rim.r).toBeGreaterThan(1.1);
    expect(rim.g).toBeLessThan(1);
  });

  it('round-trips every position through the triple it produces', () => {
    const positions = [
      { cx: 0.5, cy: 0.5 },
      { cx: 0.85, cy: 0.5 },
      { cx: 0.2, cy: 0.3 },
      { cx: 0.8, cy: 0.7 },
      { cx: 0.35, cy: 0.15 },
    ];
    for (const pos of positions) {
      const back = tripleToWheel(wheelToTriple(pos));
      close(back.cx, pos.cx, 4);
      close(back.cy, pos.cy, 4);
    }
  });

  it('reads a stored triple back onto the hue plane', () => {
    // The wheel is a trackball: a triple it cannot reach is projected onto the
    // hue plane rather than pretending the marker can sit anywhere.
    const push = wheelToTriple({ cx: 0.75, cy: 0.5 });
    expect(push.r).toBeGreaterThan(1);
    expect(push.g).toBeLessThan(1);
    const back = tripleToWheel(push);
    expect(back.cx).toBeGreaterThan(0.5);
    close(back.cy, 0.5, 4);

    const inverted = tripleToWheel({ r: 0.94, g: 1, b: 1.06 });
    expect(inverted.cx).toBeLessThan(0.5);
  });

  it('formats a triple as per-channel deltas', () => {
    expect(formatTriple({ r: 1.04, g: 1, b: 0.96 })).toBe('R +4% G 0% B -4%');
  });
});

describe('speed ramp maths', () => {
  it('clamps the rate into the accepted range', () => {
    expect(clampRate(0)).toBe(0.1);
    expect(clampRate(99)).toBe(10);
    expect(clampRate(Number.NaN)).toBe(1);
  });

  it('sorts, clamps and de-duplicates ramp points', () => {
    const points: SpeedPoint[] = [
      { t: 9, v: 2 },
      { t: -3, v: 1 },
      { t: 1, v: 0.0001 },
      { t: 1.01, v: 3 },
      { t: Number.NaN, v: 1 },
    ];
    const clean = normaliseRampPoints(points, 5);
    expect(clean.map((point) => point.t)).toEqual([0, 1.01, 5]);
    expect(clean[0].v).toBe(1);
    expect(clean[1].v).toBe(3);
    expect(clean[2].v).toBe(2);
    expect(clean.every((point) => point.v >= 0.1 && point.v <= 10)).toBe(true);
  });

  it('builds a usable default ramp inside the clip', () => {
    const points = defaultRampPoints(4);
    expect(points.length).toBeGreaterThanOrEqual(2);
    expect(points[0].t).toBe(0);
    expect(points[points.length - 1].t).toBe(4);
    expect(points.some((point) => point.v < 1)).toBe(true);
    const times = points.map((point) => point.t);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('moves a point in time while keeping the list ordered and in range', () => {
    const ramp = defaultRampPoints(4);
    const moved = updateRampPoint(ramp, 4, 1, { t: 3.9 });
    const times = moved.map((point) => point.t);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(Math.max(...times)).toBeLessThanOrEqual(4);

    const widened = updateRampPoint(ramp, 4, 0, { t: 99 });
    expect(Math.max(...widened.map((point) => point.t))).toBeLessThanOrEqual(4);
  });

  it('removes a point by index', () => {
    const ramp = defaultRampPoints(4);
    const fewer = removeRampPoint(ramp, 0);
    expect(fewer).toHaveLength(ramp.length - 1);
    expect(fewer.some((point) => point.t === ramp[0].t && point.v === ramp[0].v)).toBe(false);
  });

  it('inserts a new point in the widest gap, not on top of an existing one', () => {
    const ramp = normaliseRampPoints(
      [
        { t: 0, v: 1 },
        { t: 1, v: 1 },
        { t: 4, v: 1 },
      ],
      4,
    );
    const added = insertRampPoint(ramp, 4);
    expect(added).toHaveLength(4);
    const times = added.map((point) => point.t);
    expect(times).toContain(2.5);
    expect(new Set(times).size).toBe(times.length);
  });

  it('returns a default ramp when asked to add to an unusable one', () => {
    expect(insertRampPoint([], 4).length).toBeGreaterThanOrEqual(2);
    expect(insertRampPoint([{ t: 0, v: 1 }], 4).length).toBeGreaterThanOrEqual(2);
  });

  it('offers four presets that each produce a real curve', () => {
    expect(RAMP_PRESETS).toHaveLength(4);
    for (const preset of RAMP_PRESETS) {
      const points = preset.points(3);
      expect(points.length).toBeGreaterThanOrEqual(2);
      expect(points[0].t).toBe(0);
      expect(points[points.length - 1].t).toBe(3);
      const times = points.map((point) => point.t);
      expect([...times].sort((a, b) => a - b)).toEqual(times);
      expect(points.every((point) => point.v >= 0.1 && point.v <= 10)).toBe(true);
      expect(preset.note.length).toBeGreaterThan(0);
    }
  });

  it('keeps a freeze preset slow and a jump cut fast', () => {
    const freeze = RAMP_PRESETS.find((preset) => preset.id === 'freeze');
    const jump = RAMP_PRESETS.find((preset) => preset.id === 'jump-cut');
    expect(freeze?.points(4).some((point) => point.v <= 0.1)).toBe(true);
    expect(jump?.points(4).some((point) => point.v === 4)).toBe(true);
  });
});

describe('animation helpers', () => {
  it('only offers properties a render path samples', () => {
    for (const prop of RENDERED_PROPS) {
      expect(isRenderedProp(prop)).toBe(true);
      expect(ANIMATABLE_PROPS.some((entry) => entry.id === prop)).toBe(true);
    }
    // The grade fields are declared animatable but nothing samples them yet.
    for (const prop of ['exposure', 'vibrance', 'temperature', 'tint', 'highlights', 'shadows'] as const) {
      expect(isRenderedProp(prop)).toBe(false);
    }
  });

  it('snaps a time to the nearest frame', () => {
    expect(snapToFrame(1.017, 30)).toBeCloseTo(1.033333, 6);
    expect(snapToFrame(1.017, 0)).toBe(1.017);
  });

  it('clamps the local time inside the clip and snaps it to a frame', () => {
    const clip = clipAt(2, 4);
    expect(localTimeFor(clip, 0, 30)).toBe(0);
    expect(localTimeFor(clip, 3, 30)).toBe(1);
    expect(localTimeFor(clip, 99, 30)).toBe(4);
  });

  it('upserts a keyframe, replacing the value at the same time', () => {
    const keys = upsertKeyframe(undefined, 1, 2);
    expect(keys).toEqual([{ t: 1, v: 2, ease: 'linear' }]);
    const replaced = upsertKeyframe(keys, 1, 5, 'easeOut');
    expect(replaced).toEqual([{ t: 1, v: 5, ease: 'easeOut' }]);
  });

  it('keeps a keyframe track sorted when a key moves', () => {
    const keys = replaceKeyframe(
      [
        { t: 0, v: 0 },
        { t: 2, v: 2 },
      ],
      0,
      { t: 3 },
    );
    expect(keys.map((key) => key.t)).toEqual([2, 3]);
  });
});

describe('mask, chroma and mixer normalisation', () => {
  it('returns the token fallback outside a document', () => {
    // Vitest runs in a plain Node environment, which is the same path a
    // server render takes: the canvas painters must not crash.
    expect(cssToken('--accent', '#45c8de')).toBe('#45c8de');
    expect(cssToken('--nope', 'fallback')).toBe('fallback');
  });

  it('clamps mask geometry into the frame and flags', () => {
    const mask = normaliseMask({
      shape: 'star',
      x: 2,
      y: -1,
      w: 99,
      h: 0,
      feather: 5,
      roundness: -2,
      rotation: 999,
      angle: -999,
      invert: true,
    });
    expect(mask.shape).toBe('star');
    expect(mask.x).toBe(1);
    expect(mask.y).toBe(0);
    expect(mask.w).toBe(1);
    expect(mask.h).toBe(0.01);
    expect(mask.feather).toBe(1);
    expect(mask.roundness).toBe(0);
    expect(mask.rotation).toBe(360);
    expect(mask.angle).toBe(-360);
    expect(mask.invert).toBe(true);
  });

  it('falls back to a real chroma colour and clamps thresholds', () => {
    const chroma = normaliseChroma({
      enabled: true,
      color: 'custom',
      custom: '   ',
      tolerance: 4,
      softness: -1,
      spill: 0.5,
      choke: 2,
    });
    expect(chroma.color).toBe('custom');
    expect(chroma.custom).toBe('#3ac14a');
    expect(chroma.tolerance).toBe(1);
    expect(chroma.softness).toBe(0);
    expect(chroma.choke).toBe(1);
  });

  it('merges a mixer patch over the neutral mixer', () => {
    const merged = mergeTrackAudio(undefined, { volume: 0.5, pan: -2, duck: true, denoise: 9 });
    expect(merged.volume).toBe(0.5);
    expect(merged.pan).toBe(-1);
    expect(merged.duck).toBe(true);
    expect(merged.denoise).toBe(1);
    expect(merged.eqMid).toBe(0);
  });
});
