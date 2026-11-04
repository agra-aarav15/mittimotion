/**
 * Transition clamping and edge-effect math.
 *
 * Policy: the timeline does not allow overlapping clips, so transitions are
 * edge effects on a single clip. `transitionIn` plays over the first seconds of
 * the clip and `transitionOut` over its last seconds. Each edge is clamped to
 * half the clip duration so the two can never overlap.
 *
 * `progress` is always "how far through the transition we are": 1 means the
 * clip is fully in its normal state, 0 means it is fully hidden/covered.
 */
import type { FrameSize } from './renderer';
import type { Clip, Transition } from './types';
import { clamp, clamp01, EPSILON, MIN_TRANSITION_DURATION, roundTime } from './util';

export interface TransitionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How a transition edge modifies one clip's drawing. */
export interface TransitionEffect {
  /** multiplier for the clip's opacity */
  alpha: number;
  /** multiplier for the clip's scale */
  scale: number;
  /** output-space offset in px */
  offsetX: number;
  offsetY: number;
  /** clip region in output space, null = whole frame */
  rect: TransitionRect | null;
  /** background-colour matte drawn over the clip, 0..1 */
  matteAlpha: number;
}

export const IDENTITY_EFFECT: TransitionEffect = {
  alpha: 1,
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  rect: null,
  matteAlpha: 0,
};

/**
 * Clamp a transition to what the clip can actually show.
 * `cut`, non-positive and non-finite durations become null.
 */
export function clampTransition(
  clipDuration: number,
  transition: Transition | null | undefined,
): Transition | null {
  if (!transition) return null;
  if (transition.type === 'cut') return null;
  if (!Number.isFinite(transition.duration) || transition.duration <= 0) return null;
  if (clipDuration <= 0.05 + EPSILON) return null;
  const maxDuration = Math.max(0, clipDuration) / 2;
  if (maxDuration < MIN_TRANSITION_DURATION) return null;
  return {
    type: transition.type,
    duration: roundTime(clamp(transition.duration, MIN_TRANSITION_DURATION, maxDuration)),
  };
}

export interface EdgeTransitionState {
  transition: Transition;
  /** 0..1, see file comment */
  progress: number;
  /** effective duration in seconds (clamped) */
  duration: number;
}

/** Where an edge transition is at `time`, or null when it is not playing. */
export function edgeTransitionState(
  clip: Clip,
  edge: 'in' | 'out',
  time: number,
): EdgeTransitionState | null {
  const raw = edge === 'in' ? clip.transitionIn : clip.transitionOut;
  const transition = clampTransition(clip.duration, raw);
  if (!transition) return null;
  const duration = transition.duration;
  if (edge === 'in') {
    const elapsed = time - clip.start;
    if (elapsed <= -EPSILON || elapsed >= duration) return null;
    return { transition, progress: clamp01(elapsed / duration), duration };
  }
  const remaining = clip.start + clip.duration - time;
  if (remaining < -EPSILON || remaining >= duration - EPSILON) return null;
  return { transition, progress: clamp01(remaining / duration), duration };
}

/** Effect of one transition edge at a given progress. */
export function transitionEffect(
  edge: 'in' | 'out',
  transition: Transition,
  progress: number,
  size: FrameSize,
): TransitionEffect {
  const p = clamp01(progress);
  const width = Math.max(0, size.width);
  const height = Math.max(0, size.height);
  // 'gone' is how much of the clip is hidden/covered at this moment.
  const gone = 1 - p;

  switch (transition.type) {
    case 'cut':
      return IDENTITY_EFFECT;
    case 'fade':
      return { ...IDENTITY_EFFECT, alpha: p };
    case 'dip':
      // In: background matte covers the clip, then lifts. Out: matte grows.
      return { ...IDENTITY_EFFECT, matteAlpha: gone };
    case 'wipe-left':
      // The wipe boundary travels left. In: reveal from the right edge.
      // Out: hide towards the left, leaving the right part visible.
      return {
        ...IDENTITY_EFFECT,
        rect:
          edge === 'in'
            ? { x: width * gone, y: 0, width: width * p, height }
            : { x: width * (1 - p), y: 0, width: width * p, height },
      };
    case 'wipe-right':
      // The wipe boundary travels right. In: reveal from the left edge.
      // Out: hide towards the right, leaving the left part visible.
      return {
        ...IDENTITY_EFFECT,
        rect: { x: 0, y: 0, width: width * p, height },
      };
    case 'slide-up':
      // In: enter from below. Out: leave through the top.
      return { ...IDENTITY_EFFECT, offsetY: edge === 'in' ? height * gone : -height * gone };
    case 'zoom-in':
      // In: settle from a slightly larger scale. Out: keep pushing in + fade.
      return { ...IDENTITY_EFFECT, scale: 1 + 0.35 * gone, alpha: p };
  }
}

function intersectRects(a: TransitionRect | null, b: TransitionRect | null): TransitionRect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function mergeEffects(a: TransitionEffect, b: TransitionEffect): TransitionEffect {
  return {
    alpha: clamp01(a.alpha * b.alpha),
    scale: a.scale * b.scale,
    offsetX: a.offsetX + b.offsetX,
    offsetY: a.offsetY + b.offsetY,
    rect: intersectRects(a.rect, b.rect),
    matteAlpha: clamp01(Math.max(a.matteAlpha, b.matteAlpha)),
  };
}

/** Combined edge effect for an active clip at a timeline time. */
export function clipTransitionEffect(clip: Clip, time: number, size: FrameSize): TransitionEffect {
  let effect = IDENTITY_EFFECT;
  const inState = edgeTransitionState(clip, 'in', time);
  if (inState) effect = mergeEffects(effect, transitionEffect('in', inState.transition, inState.progress, size));
  const outState = edgeTransitionState(clip, 'out', time);
  if (outState) effect = mergeEffects(effect, transitionEffect('out', outState.transition, outState.progress, size));
  return effect;
}

/** Human-readable summary used by the inspector. */
export function describeTransition(transition: Transition | null | undefined): string {
  if (!transition || transition.type === 'cut') return 'Cut';
  const label: Record<Exclude<Transition['type'], 'cut'>, string> = {
    fade: 'Fade',
    dip: 'Dip to colour',
    'wipe-left': 'Wipe left',
    'wipe-right': 'Wipe right',
    'slide-up': 'Slide up',
    'zoom-in': 'Zoom in',
  };
  return `${label[transition.type]} · ${transition.duration.toFixed(2)}s`;
}
