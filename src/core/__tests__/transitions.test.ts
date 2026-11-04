import { describe, expect, it } from 'vitest';
import {
  clampTransition,
  clipTransitionEffect,
  describeTransition,
  edgeTransitionState,
  transitionEffect,
} from '../transitions';
import { createClip } from '../project';
import type { FrameSize } from '../renderer';
import { TRACK_IDS } from './testUtils';

const SIZE: FrameSize = { width: 1080, height: 1920 };

function clipWithTransition(duration = 6, transition = { type: 'fade' as const, duration: 1 }) {
  return createClip({
    trackId: TRACK_IDS.video,
    kind: 'shape',
    start: 0,
    duration,
    transitionIn: transition,
  });
}

describe('clampTransition', () => {
  it('returns null for missing, cut and invalid transitions', () => {
    expect(clampTransition(6, null)).toBeNull();
    expect(clampTransition(6, undefined)).toBeNull();
    expect(clampTransition(6, { type: 'cut', duration: 1 })).toBeNull();
    expect(clampTransition(6, { type: 'fade', duration: 0 })).toBeNull();
    expect(clampTransition(6, { type: 'fade', duration: -2 })).toBeNull();
    expect(clampTransition(6, { type: 'fade', duration: Number.NaN })).toBeNull();
  });

  it('caps the duration at half the clip', () => {
    expect(clampTransition(6, { type: 'fade', duration: 100 })).toEqual({ type: 'fade', duration: 3 });
    expect(clampTransition(1, { type: 'fade', duration: 100 })).toEqual({ type: 'fade', duration: 0.5 });
  });

  it('refuses transitions on clips too short for them', () => {
    expect(clampTransition(0.05, { type: 'fade', duration: 0.02 })).toBeNull();
  });
});

describe('edge transition state', () => {
  it('is active only inside the transition window', () => {
    const clip = clipWithTransition();
    expect(edgeTransitionState(clip, 'in', -0.01)).toBeNull();
    expect(edgeTransitionState(clip, 'in', 0)?.progress).toBe(0);
    const middle = edgeTransitionState(clip, 'in', 0.5);
    expect(middle?.progress).toBeCloseTo(0.5, 6);
    expect(edgeTransitionState(clip, 'in', 1)).toBeNull();
  });

  it('tracks the out edge from the clip end', () => {
    const clip = createClip({
      trackId: TRACK_IDS.video,
      kind: 'shape',
      start: 0,
      duration: 6,
      transitionOut: { type: 'fade', duration: 2 },
    });
    expect(edgeTransitionState(clip, 'out', 4)).toBeNull();
    expect(edgeTransitionState(clip, 'out', 5)?.progress).toBeCloseTo(0.5, 6);
    expect(edgeTransitionState(clip, 'out', 6)?.progress).toBe(0);
  });
});

describe('transition effects', () => {
  it('fade multiplies alpha', () => {
    const effect = transitionEffect('in', { type: 'fade', duration: 1 }, 0.25, SIZE);
    expect(effect.alpha).toBeCloseTo(0.25, 6);
    expect(effect.rect).toBeNull();
  });

  it('dip paints a background matte', () => {
    expect(transitionEffect('in', { type: 'dip', duration: 1 }, 0.75, SIZE).matteAlpha).toBeCloseTo(0.25, 6);
    expect(transitionEffect('out', { type: 'dip', duration: 1 }, 0.25, SIZE).matteAlpha).toBeCloseTo(0.75, 6);
  });

  it('wipe-right reveals from the left edge', () => {
    const effect = transitionEffect('in', { type: 'wipe-right', duration: 1 }, 0.5, SIZE);
    expect(effect.rect).toEqual({ x: 0, y: 0, width: 540, height: 1920 });
  });

  it('wipe-left travels the other way', () => {
    const effect = transitionEffect('in', { type: 'wipe-left', duration: 1 }, 0.5, SIZE);
    expect(effect.rect).toEqual({ x: 540, y: 0, width: 540, height: 1920 });
  });

  it('slide-up offsets vertically', () => {
    const effectIn = transitionEffect('in', { type: 'slide-up', duration: 1 }, 0.25, SIZE);
    expect(effectIn.offsetY).toBeCloseTo(1440, 6); // 75% of the frame height
    const effectOut = transitionEffect('out', { type: 'slide-up', duration: 1 }, 0.25, SIZE);
    expect(effectOut.offsetY).toBeCloseTo(-1440, 6);
  });

  it('zoom-in scales and fades', () => {
    const effect = transitionEffect('in', { type: 'zoom-in', duration: 1 }, 0.5, SIZE);
    expect(effect.scale).toBeCloseTo(1.175, 6);
    expect(effect.alpha).toBeCloseTo(0.5, 6);
  });

  it('combines both edges and is identity when nothing plays', () => {
    const plain = createClip({ trackId: TRACK_IDS.video, kind: 'shape', start: 0, duration: 6 });
    expect(clipTransitionEffect(plain, 3, SIZE)).toMatchObject({ alpha: 1, scale: 1, offsetX: 0, offsetY: 0 });
    const both = createClip({
      trackId: TRACK_IDS.video,
      kind: 'shape',
      start: 0,
      duration: 6,
      transitionIn: { type: 'fade', duration: 1 },
      transitionOut: { type: 'fade', duration: 1 },
    });
    expect(clipTransitionEffect(both, 0.5, SIZE).alpha).toBeCloseTo(0.5, 6);
    expect(clipTransitionEffect(both, 5.5, SIZE).alpha).toBeCloseTo(0.5, 6);
  });

  it('describes transitions for the inspector', () => {
    expect(describeTransition(null)).toBe('Cut');
    expect(describeTransition({ type: 'fade', duration: 0.5 })).toContain('Fade');
  });
});
