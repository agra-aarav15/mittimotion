import { describe, expect, it } from 'vitest';
import {
  EASES,
  applyEase,
  normaliseKeyframes,
  resolveAnimatedValue,
  resolveNumericProp,
  sampleKeyframes,
  sortKeyframes,
  splitKeyframes,
  staticPropValue,
} from '../keyframes';
import { createClip } from '../project';
import type { EaseName, Keyframe } from '../types';
import { TRACK_IDS } from './testUtils';

const ALL_EASES: EaseName[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring', 'hold'];

describe('easing', () => {
  it('pins every curve to 0 at t=0 and 1 at t=1', () => {
    for (const name of ALL_EASES) {
      expect(EASES[name](0)).toBe(0);
      expect(EASES[name](1)).toBe(1);
      expect(applyEase(name, -5)).toBe(0);
      expect(applyEase(name, 5)).toBe(1);
    }
  });

  it('is monotonic for the standard curves', () => {
    for (const name of ['linear', 'easeIn', 'easeOut', 'easeInOut'] as EaseName[]) {
      let previous = -1;
      for (let step = 0; step <= 20; step += 1) {
        const value = EASES[name](step / 20);
        expect(value).toBeGreaterThanOrEqual(previous);
        previous = value;
      }
    }
  });

  it('spring overshoots before settling and hold is a step', () => {
    expect(EASES.spring(0.45)).toBeGreaterThan(1);
    expect(EASES.hold(0.999)).toBe(0);
    expect(EASES.hold(1)).toBe(1);
  });
});

describe('sampling', () => {
  const linear: Keyframe[] = [
    { t: 0, v: 0 },
    { t: 2, v: 10 },
  ];

  it('returns undefined for an empty track', () => {
    expect(sampleKeyframes(undefined, 1)).toBeUndefined();
    expect(sampleKeyframes([], 1)).toBeUndefined();
  });

  it('holds the first value before and the last value after', () => {
    expect(sampleKeyframes(linear, -3)).toBe(0);
    expect(sampleKeyframes(linear, 10)).toBe(10);
  });

  it('interpolates linearly by default', () => {
    expect(sampleKeyframes(linear, 1)).toBeCloseTo(5, 6);
    expect(sampleKeyframes(linear, 0.5)).toBeCloseTo(2.5, 6);
  });

  it('uses the left keyframe ease', () => {
    const eased: Keyframe[] = [
      { t: 0, v: 0, ease: 'easeIn' },
      { t: 2, v: 10 },
    ];
    expect(sampleKeyframes(eased, 1)).toBeCloseTo(2.5, 6); // easeIn(0.5)^2
  });

  it('hold keeps the previous value until the next keyframe', () => {
    const held: Keyframe[] = [
      { t: 0, v: 0, ease: 'hold' },
      { t: 2, v: 10 },
    ];
    expect(sampleKeyframes(held, 1.9)).toBe(0);
    expect(sampleKeyframes(held, 2)).toBe(10);
  });

  it('sorts and de-duplicates keyframes', () => {
    const messy: Keyframe[] = [
      { t: 2, v: 20 },
      { t: 0, v: 0 },
      { t: 1, v: 5 },
      { t: 1, v: 7 },
      { t: Number.NaN, v: 99 },
    ];
    const sorted = sortKeyframes(messy);
    expect(sorted.map((keyframe) => keyframe.t)).toEqual([0, 1, 2]);
    expect(sorted[1].v).toBe(7); // last duplicate wins
  });
});

describe('animated property resolution', () => {
  const clip = createClip({
    trackId: TRACK_IDS.overlay,
    kind: 'text',
    start: 0,
    duration: 4,
    transform: { x: 10, y: -5, scale: 2, rotation: 45 },
    opacity: 0.5,
    volume: 0.25,
    color: { brightness: 1.2, contrast: 0.8, saturation: 1.1 },
    text: { text: 'hi', fontSize: 120 },
    keyframes: {
      x: [
        { t: 0, v: 0 },
        { t: 2, v: 100 },
      ],
      opacity: [
        { t: 0, v: 0 },
        { t: 1, v: 1 },
      ],
    },
  });

  it('uses keyframes when they exist', () => {
    expect(resolveAnimatedValue(clip, 'x', 1)).toBeCloseTo(50, 6);
    expect(resolveAnimatedValue(clip, 'opacity', 0.5)).toBeCloseTo(0.5, 6);
  });

  it('falls back to static properties', () => {
    expect(staticPropValue(clip, 'y')).toBe(-5);
    expect(resolveAnimatedValue(clip, 'y', 3)).toBe(-5);
    expect(resolveAnimatedValue(clip, 'scale', 3)).toBe(2);
    expect(resolveAnimatedValue(clip, 'rotation', 3)).toBe(45);
    expect(resolveAnimatedValue(clip, 'volume', 1)).toBe(0.25);
    expect(resolveAnimatedValue(clip, 'brightness', 1)).toBeCloseTo(1.2, 6);
    expect(resolveAnimatedValue(clip, 'contrast', 1)).toBeCloseTo(0.8, 6);
    expect(resolveAnimatedValue(clip, 'saturation', 1)).toBeCloseTo(1.1, 6);
    expect(resolveAnimatedValue(clip, 'fontSize', 1)).toBe(120);
  });

  it('returns neutral defaults for colour on clips without colour data', () => {
    const plain = createClip({ trackId: TRACK_IDS.overlay, kind: 'text', start: 0, duration: 1 });
    expect(staticPropValue(plain, 'brightness')).toBe(1);
    expect(resolveAnimatedValue(plain, 'fontSize', 0)).toBeDefined();
  });

  it('returns undefined when the property does not apply', () => {
    const shape = createClip({ trackId: TRACK_IDS.overlay, kind: 'shape', start: 0, duration: 1 });
    expect(resolveAnimatedValue(shape, 'fontSize', 0)).toBeUndefined();
    expect(resolveNumericProp(shape, 'fontSize', 0, 42)).toBe(42);
  });
});

describe('splitKeyframes', () => {
  const frames: Keyframe[] = [
    { t: 0, v: 0 },
    { t: 2, v: 100 },
    { t: 4, v: 0 },
  ];

  it('keeps sampled values continuous on both halves', () => {
    const splitAt = 1.3;
    const { left, right } = splitKeyframes(frames, splitAt);
    for (let step = 0; step <= 10; step += 1) {
      const local = step / 10;
      const original = sampleKeyframes(frames, splitAt + local);
      const shifted = sampleKeyframes(right, local);
      if (original !== undefined && shifted !== undefined) expect(shifted).toBeCloseTo(original, 4);
    }
    const originalBefore = sampleKeyframes(frames, splitAt - 0.5);
    const leftValue = sampleKeyframes(left, Math.max(0, splitAt - 0.5));
    if (originalBefore !== undefined && leftValue !== undefined) expect(leftValue).toBeCloseTo(originalBefore, 4);
  });

  it('splits exactly on a keyframe', () => {
    const { left, right } = splitKeyframes(frames, 2);
    expect(left[left.length - 1]).toMatchObject({ t: 2, v: 100 });
    expect(right[0]).toMatchObject({ t: 0, v: 100 });
  });

  it('returns empty halves for an empty track', () => {
    expect(splitKeyframes(undefined, 1)).toEqual({ left: [], right: [] });
  });
});

describe('normaliseKeyframes', () => {
  it('drops empty tracks and fixes order', () => {
    const cleaned = normaliseKeyframes({
      x: [{ t: 2, v: 2 }, { t: 1, v: 1 }],
      opacity: [],
    });
    expect(cleaned?.x?.map((keyframe) => keyframe.t)).toEqual([1, 2]);
    expect(cleaned?.opacity).toBeUndefined();
    expect(normaliseKeyframes(undefined)).toBeUndefined();
  });
});
