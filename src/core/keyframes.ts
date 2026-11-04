/**
 * Keyframe math and easing.
 *
 * Pure functions only: the compositor, the audio mix and the inspector all
 * resolve animated properties through this file, so preview and export agree.
 */
import type { AnimatableProp, Clip, EaseName, Keyframe } from './types';
import { clamp, clamp01, EPSILON, roundTime } from './util';

export type EaseFunction = (t: number) => number;

/**
 * Easing curves. All are clamped to t in [0,1] by `applyEase`, and every curve
 * returns exactly 0 at t=0 and exactly 1 at t=1. `spring` may overshoot in the
 * middle (that is the point); callers that need hard bounds clamp the result.
 */
export const EASES: Record<EaseName, EaseFunction> = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)),
  spring: (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    // Damped oscillation: quick overshoot, settles at the next value.
    return 1 - Math.exp(-6 * t) * Math.cos(9 * t);
  },
  hold: (t) => (t < 1 ? 0 : 1),
};

export function applyEase(ease: EaseName | undefined, t: number): number {
  const safeT = clamp01(t);
  return EASES[ease ?? 'linear'](safeT);
}

/** Sort + clean a keyframe track. Duplicate times keep the last value. */
export function sortKeyframes(keyframes: Keyframe[]): Keyframe[] {
  const byTime = new Map<number, Keyframe>();
  for (const keyframe of keyframes) {
    if (!Number.isFinite(keyframe.t) || !Number.isFinite(keyframe.v)) continue;
    const t = roundTime(Math.max(0, keyframe.t));
    byTime.set(t, { ...keyframe, t });
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

/**
 * Sample a keyframe track at a clip-local time.
 *
 * Before the first keyframe the first value holds; after the last the last
 * value holds. Between two keyframes the *left* keyframe's ease is used.
 * Returns undefined for an empty track so the caller can fall back to the
 * clip's static property.
 */
export function sampleKeyframes(keyframes: Keyframe[] | undefined, localTime: number): number | undefined {
  if (!keyframes || keyframes.length === 0) return undefined;
  const sorted = sortKeyframes(keyframes);
  if (sorted.length === 0) return undefined;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (localTime <= first.t) return first.v;
  if (localTime >= last.t) return last.v;

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const left = sorted[index];
    const right = sorted[index + 1];
    if (localTime < right.t) {
      const span = right.t - left.t;
      if (span <= EPSILON) return right.v;
      const progress = applyEase(left.ease, (localTime - left.t) / span);
      return left.v + (right.v - left.v) * progress;
    }
    if (localTime === right.t) return right.v;
  }
  return last.v;
}

/** Static (non-animated) value for an animatable property, when it exists. */
export function staticPropValue(clip: Clip, prop: AnimatableProp): number | undefined {
  switch (prop) {
    case 'x':
    case 'y':
    case 'scale':
    case 'rotation':
      return clip.transform[prop];
    case 'opacity':
      return clip.opacity;
    case 'volume':
      return clip.volume;
    case 'brightness':
    case 'contrast':
    case 'saturation':
      return clip.color?.[prop] ?? 1;
    case 'fontSize':
      return clip.text?.fontSize;
  }
}

/**
 * Resolve an animatable property for a clip at a clip-local time.
 * Uses the keyframe track when present, otherwise the clip's static value.
 * Returns undefined when the property does not apply to the clip kind.
 */
export function resolveAnimatedValue(
  clip: Clip,
  prop: AnimatableProp,
  localTime: number,
): number | undefined {
  const animated = sampleKeyframes(clip.keyframes?.[prop], localTime);
  if (animated !== undefined) return animated;
  return staticPropValue(clip, prop);
}

/** Resolve with a fallback; handy in the renderer. */
export function resolveNumericProp(
  clip: Clip,
  prop: AnimatableProp,
  localTime: number,
  fallback: number,
): number {
  const value = resolveAnimatedValue(clip, prop, localTime);
  return value === undefined || !Number.isFinite(value) ? fallback : value;
}

export interface SplitKeyframes {
  /** Frames before the split, rebased at the same local origin. */
  left: Keyframe[];
  /** Frames after the split, rebased so the split point becomes t=0. */
  right: Keyframe[];
}

/**
 * Split a keyframe track at a local time, keeping the sampled value continuous
 * on both halves (a synthetic boundary keyframe is inserted when needed).
 */
export function splitKeyframes(keyframes: Keyframe[] | undefined, localTime: number): SplitKeyframes {
  const sorted = keyframes ? sortKeyframes(keyframes) : [];
  if (sorted.length === 0) return { left: [], right: [] };
  const splitAt = Math.max(0, localTime);
  const boundary = sampleKeyframes(sorted, splitAt);

  const left = sorted.filter((keyframe) => keyframe.t < splitAt - EPSILON).map((keyframe) => ({ ...keyframe }));
  if (boundary !== undefined && !left.some((keyframe) => Math.abs(keyframe.t - splitAt) < EPSILON)) {
    left.push({ t: roundTime(splitAt), v: boundary, ease: 'linear' });
  }
  if (left.length === 0 && boundary !== undefined) left.push({ t: 0, v: boundary, ease: 'linear' });

  const right = sorted
    .filter((keyframe) => keyframe.t > splitAt + EPSILON)
    .map((keyframe) => ({ ...keyframe, t: roundTime(keyframe.t - splitAt) }));
  if (boundary !== undefined) {
    right.unshift({ t: 0, v: boundary, ease: right[0]?.ease ?? 'linear' });
  }
  return { left, right };
}

/** Every animated property a clip actually uses. */
export function animatedProps(clip: Clip): AnimatableProp[] {
  const keyframes = clip.keyframes;
  if (!keyframes) return [];
  return (Object.keys(keyframes) as AnimatableProp[]).filter((prop) => (keyframes[prop]?.length ?? 0) > 0);
}

/** Normalise keyframe maps coming from AI output or older files. */
export function normaliseKeyframes(
  input: Partial<Record<AnimatableProp, Keyframe[]>> | undefined,
): Partial<Record<AnimatableProp, Keyframe[]>> | undefined {
  if (!input) return undefined;
  const result: Partial<Record<AnimatableProp, Keyframe[]>> = {};
  for (const prop of Object.keys(input) as AnimatableProp[]) {
    const events = input[prop];
    if (!events || events.length === 0) continue;
    const cleaned = sortKeyframes(events).map((keyframe) => ({
      t: Math.max(0, roundTime(keyframe.t)),
      v: keyframe.v,
      ease: keyframe.ease ?? 'linear',
    }));
    if (cleaned.length > 0) result[prop] = cleaned;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}
