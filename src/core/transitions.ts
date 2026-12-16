/**
 * Transition maths for the compositor.
 *
 * Two ways a transition shows up:
 *
 *  1. **Edge effect** — a clip alone with `transitionIn` / `transitionOut`.
 *     `transitionEffect(edge, transition, progress, size)` describes how that
 *     clip draws: alpha, scale, offset, clip rect, background matte and the
 *     extra character (blur, rotation, shape clip, overlay).
 *  2. **Across a cut** — two adjacent clips A and B on one track with a
 *     transition of duration D. The region is `[cut - D/2, cut + D/2]`; inside
 *     it both clips render, A sampled at `min(t, cut)` and B at `max(t, cut)`,
 *     blended by transition type and progress. Outside the region nothing
 *     changes. A butt cut (no explicit transition) becomes a real cross-dissolve
 *     because that is what keeps A visible instead of hard-cutting away.
 *
 * Everything here is pure: same arguments, same numbers. `progress` is always
 * "how far through the transition we are" — 1 means the incoming clip is fully
 * in its normal state.
 */
import type { FrameSize } from './renderer';
import type { Clip, Transition, TransitionType } from './types';
import { clamp, clamp01, EPSILON, MIN_TRANSITION_DURATION, roundTime } from './util';
import { hashSeed } from './render/grade';

export interface TransitionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Clip path for transitions expressed as a shape (circle / split / iris). */
export interface TransitionClip {
  kind: 'circle' | 'split';
  /** circle: normalised radius around `cx,cy`; split: fraction of the frame */
  value: number;
  cx: number;
  cy: number;
  /** circle only: keep the region *outside* the circle (closing iris) */
  invert?: boolean;
}

/** How a transition edge modifies one clip's drawing. */
export interface TransitionEffect {
  /** multiplier for the clip's opacity (the transition mix) */
  alpha: number;
  /** multiplier for the clip's scale */
  scale: number;
  /** output-space offset in px */
  offsetX: number;
  offsetY: number;
  /** clip region in output space, null = whole frame */
  rect: TransitionRect | null;
  /** background/overlay matte drawn under the clip, 0..1 */
  matteAlpha: number;
  /** degrees of rotation added to the clip (page-turn / spin) */
  rotate: number;
  /** px blur applied to the clip's own layer */
  blur: number;
  /** horizontal motion-smear radius (px) for directional pan transitions */
  panBlur?: number;
  /** shape clip (circle/iris/split), applied in output space */
  clip: TransitionClip | null;
  /** flat colour overlay (flash / light-leak / film-burn scorch) */
  overlay: { color: string; alpha: number } | null;
  /** colour for `matteAlpha` (dips default to the project background) */
  matteColor?: string;
  /** 'copy' keeps a hard edge (tiles/pushes); 'source-over' is a normal mix */
  mode: 'source-over' | 'copy';
  /** the type this effect came from (handy for debugging/tests) */
  type: TransitionType;
}

export const IDENTITY_EFFECT: TransitionEffect = {
  alpha: 1,
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  rect: null,
  matteAlpha: 0,
  rotate: 0,
  blur: 0,
  panBlur: 0,
  clip: null,
  overlay: null,
  mode: 'source-over',
  type: 'cut',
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

// ---------------------------------------------------------------------------
// character maths
// ---------------------------------------------------------------------------

function smoothstep(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

/** 0 at the window edges, 1 at the middle. */
function envelope(progress: number): number {
  return 1 - Math.abs(2 * clamp01(progress) - 1);
}

function hexToRgb(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return [255, 255, 255];
  const value = match[1];
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

/** Alpha-composite a flat colour over another flat colour. */
export function blendOverlayColor(under: string, color: string, alpha: number): string {
  const a = clamp01(alpha);
  if (a <= 0) return under;
  const [r1, g1, b1] = hexToRgb(under);
  const [r2, g2, b2] = hexToRgb(color);
  const r = Math.round(r1 + (r2 - r1) * a);
  const g = Math.round(g1 + (g2 - g1) * a);
  const b = Math.round(b1 + (b2 - b1) * a);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b
    .toString(16)
    .padStart(2, '0')}`;
}

/**
 * Character of one panel at a progress, for one side of the cut.
 *
 * @param type     transition type
 * @param p        overall transition progress (0 = A only, 1 = B only)
 * @param incoming true for the panel being revealed (B)
 * @param size     output frame size
 */
export function transitionCharacter(
  type: TransitionType,
  p: number,
  incoming: boolean,
  size: FrameSize,
): TransitionEffect {
  const progress = clamp01(p);
  const gone = 1 - progress;
  const width = Math.max(0, size.width);
  const height = Math.max(0, size.height);
  const base: TransitionEffect = { ...IDENTITY_EFFECT, type };
  // Edge transitions read `progress` as "how present the clip is" (1 = normal,
  // 0 = gone). `incoming` only chooses the direction of travel for the
  // geometric types, so an `out` edge runs the same path in reverse.
  switch (type) {
    case 'cut':
      return base;
    case 'fade':
    case 'dissolve':
      return { ...base, alpha: progress };
    case 'dip':
      return { ...base, alpha: progress, matteAlpha: gone };
    case 'dip-white':
      return { ...base, alpha: progress, matteAlpha: gone, matteColor: '#ffffff' };
    case 'blur-dissolve':
      // Halfway through, the visible edges of both panels are soft.
      return { ...base, alpha: progress, blur: Math.sin(Math.PI * progress) * Math.max(width, height) * 0.02 };
    case 'wipe-right':
    case 'wipe-left':
    case 'wipe-up':
    case 'wipe-down':
      return { ...base, alpha: 1, mode: 'copy', rect: revealRect(type, progress, size) };
    case 'slide-up':
      return { ...base, alpha: 1, mode: 'copy', offsetY: (incoming ? 1 : -1) * height * gone };
    case 'slide-down':
      return { ...base, alpha: 1, mode: 'copy', offsetY: (incoming ? -1 : 1) * height * gone };
    case 'slide-left':
    case 'push-left':
      return { ...base, alpha: 1, mode: 'copy', offsetX: (incoming ? 1 : -1) * width * gone };
    case 'slide-right':
    case 'push-right':
      return { ...base, alpha: 1, mode: 'copy', offsetX: (incoming ? -1 : 1) * width * gone };
    case 'zoom-in':
      return { ...base, alpha: progress, scale: 1 + 0.35 * gone };
    case 'zoom-out':
      return { ...base, alpha: progress, scale: 0.65 + 0.35 * progress };
    case 'zoom-punch':
      return { ...base, alpha: Math.min(1, progress * 1.6), scale: 1 + 0.4 * Math.sin(Math.PI * progress) };
    case 'spin':
      return { ...base, alpha: progress, rotate: (incoming ? -1 : 1) * 25 * gone };
    case 'circle-open':
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        clip: { kind: 'circle', value: progress, cx: 0.5, cy: 0.5 },
      };
    case 'circle-close':
      // A closing iris: the panel shows outside a circle that shrinks away.
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        clip: { kind: 'circle', value: gone, cx: 0.5, cy: 0.5, invert: true },
      };
    case 'split-open':
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        clip: { kind: 'split', value: progress, cx: 0.5, cy: 0.5 },
      };
    case 'page-turn':
      return { ...base, alpha: 1, mode: 'copy', scale: 1 - 0.18 * gone, rotate: (incoming ? -1 : 1) * 18 * gone };
    case 'whip-pan-right': {
      const punch = 1 + 0.05 * Math.sin(Math.PI * progress);
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        offsetX: (incoming ? -1 : 1) * width * gone,
        scale: punch,
        panBlur: width * 0.016 * Math.sin(Math.PI * progress),
      };
    }
    case 'whip-pan-left': {
      // incoming slides in from the right and moves left; outgoing exits left
      const punch = 1 + 0.05 * Math.sin(Math.PI * progress);
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        offsetX: (incoming ? 1 : -1) * width * gone,
        scale: punch,
        panBlur: width * 0.016 * Math.sin(Math.PI * progress),
      };
    }
    case 'flash':
      return {
        ...base,
        alpha: progress,
        overlay: { color: '#ffffff', alpha: envelope(progress) },
        blur: Math.max(width, height) * 0.02 * envelope(progress),
      };
    case 'glitch': {
      const jitter = Math.sin(progress * 40) * width * 0.03 * envelope(progress);
      const band = Math.sin(progress * 17) > 0.2 ? width * 0.05 * envelope(progress) : 0;
      return {
        ...base,
        alpha: progress,
        offsetX: jitter + band,
        blur: Math.max(1, width * 0.002),
        overlay: { color: '#12e0ff', alpha: 0.12 * envelope(progress) },
      };
    }
    case 'light-leak': {
      const leak = Math.sin(Math.PI * Math.min(1, progress * 1.4)) * 0.55;
      return { ...base, alpha: progress, overlay: { color: '#ff9a3c', alpha: leak } };
    }
    case 'film-burn': {
      const burn = Math.sin(Math.PI * progress);
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        clip: { kind: 'circle', value: Math.min(1, progress * 1.15), cx: 0.5, cy: 0.5 },
        overlay: { color: '#ff7a1a', alpha: burn * 0.7 },
        blur: Math.max(width, height) * 0.01 * burn,
      };
    }
    default:
      return { ...base, alpha: progress };
  }
}

/** Reveal rect for a wipe at a reveal fraction (incoming-panel semantics). */
function revealRect(type: TransitionType, reveal: number, size: FrameSize): TransitionRect {
  const progress = clamp01(reveal);
  const gone = 1 - progress;
  const width = Math.max(0, size.width);
  const height = Math.max(0, size.height);
  switch (type) {
    case 'wipe-left':
      return { x: width * gone, y: 0, width: width * progress, height };
    case 'wipe-up':
      return { x: 0, y: height * gone, width, height: height * progress };
    case 'wipe-down':
      return { x: 0, y: 0, width, height: height * progress };
    case 'wipe-right':
    default:
      return { x: 0, y: 0, width: width * progress, height };
  }
}

/**
 * The region a wipe has *not* revealed yet — where the outgoing panel is still
 * visible. It is the exact complement of `revealRect` for the same type.
 */
function coverRect(type: TransitionType, reveal: number, size: FrameSize): TransitionRect {
  const progress = clamp01(reveal);
  const gone = 1 - progress;
  const width = Math.max(0, size.width);
  const height = Math.max(0, size.height);
  switch (type) {
    case 'wipe-left':
      return { x: 0, y: 0, width: width * gone, height };
    case 'wipe-up':
      return { x: 0, y: 0, width, height: height * gone };
    case 'wipe-down':
      return { x: 0, y: height * progress, width, height: height * gone };
    case 'wipe-right':
    default:
      return { x: width * progress, y: 0, width: width * gone, height };
  }
}

/**
 * Effect of one transition edge at a given progress.
 *
 * `in` mirrors the usual reading of a transition (the clip appears); `out` is
 * the same path in reverse (the clip disappears).
 */
export function transitionEffect(
  edge: 'in' | 'out',
  transition: Transition,
  progress: number,
  size: FrameSize,
): TransitionEffect {
  return transitionCharacter(transition.type, progress, edge === 'in', size);
}

/**
 * Character of one panel across a cut.
 *
 * The incoming panel is always the one being revealed, so it uses the `in`
 * edge character at `progress`. The outgoing panel is what makes each type
 * look different: it may stay put (wipes / slides / iris), move out (pushes),
 * fade away (dissolves) or be dipped through a colour.
 *
 * Both panels are drawn outgoing-first and incoming-on-top; the incoming
 * character decides which part of the frame it covers.
 */
export function crossPanelEffect(
  type: TransitionType,
  p: number,
  side: 'incoming' | 'outgoing',
  size: FrameSize,
): TransitionEffect {
  const progress = clamp01(p);
  const gone = 1 - progress;
  const width = Math.max(0, size.width);
  const height = Math.max(0, size.height);
  const env = envelope(progress);
  const base: TransitionEffect = { ...IDENTITY_EFFECT, type };
  if (side === 'incoming') return transitionCharacter(type, progress, true, size);
  switch (type) {
    case 'cut':
    case 'fade':
      // An incoming fade draws over a still-opaque outgoing panel.
      return { ...base, alpha: 1 };
    case 'dissolve':
      // Classic cross-dissolve: both panels fade; over the opaque background
      // the frame becomes a straight mix of the two.
      return { ...base, alpha: gone };
    case 'dip':
      return { ...base, alpha: 1, matteAlpha: clamp01(progress * 2) };
    case 'dip-white':
      return { ...base, alpha: 1, matteAlpha: clamp01(progress * 2), matteColor: '#ffffff' };
    case 'blur-dissolve':
      return {
        ...base,
        alpha: gone,
        blur: Math.sin(Math.PI * progress) * Math.max(width, height) * 0.02,
      };
    case 'wipe-right':
    case 'wipe-left':
    case 'wipe-up':
    case 'wipe-down':
      // The old panel survives in the region the wipe has not reached yet.
      return { ...base, alpha: 1, mode: 'copy', rect: coverRect(type, progress, size) };
    case 'slide-up':
    case 'slide-down':
    case 'slide-left':
    case 'slide-right':
    case 'circle-open':
    case 'split-open':
    case 'page-turn':
    case 'flash':
    case 'glitch':
    case 'light-leak':
      // The old panel stays put and the new one covers it.
      return { ...base, alpha: 1 };
    case 'push-left':
      return { ...base, alpha: 1, mode: 'copy', offsetX: -width * progress };
    case 'push-right':
      return { ...base, alpha: 1, mode: 'copy', offsetX: width * progress };
    case 'zoom-in':
    case 'zoom-out':
    case 'zoom-punch':
      return { ...base, alpha: gone };
    case 'spin':
      return { ...base, alpha: gone, rotate: 25 * progress };
    case 'circle-close':
      // The old panel is what remains inside the closing iris.
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        clip: { kind: 'circle', value: gone, cx: 0.5, cy: 0.5 },
      };
    case 'whip-pan-right':
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        offsetX: width * progress,
        scale: 1 + 0.05 * env,
        panBlur: width * 0.016 * env,
      };
    case 'whip-pan-left':
      return {
        ...base,
        alpha: 1,
        mode: 'copy',
        offsetX: -width * progress,
        scale: 1 + 0.05 * env,
        panBlur: width * 0.016 * env,
      };
    case 'film-burn':
      return {
        ...base,
        alpha: 1,
        overlay: { color: '#ff7a1a', alpha: Math.sin(Math.PI * progress) * 0.35 },
      };
    default:
      return { ...base, alpha: gone };
  }
}

/** Merge two transition effects (both edges of one clip). */
function intersectRects(a: TransitionRect | null, b: TransitionRect | null): TransitionRect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function mergeOverlay(
  a: TransitionEffect['overlay'],
  b: TransitionEffect['overlay'],
): TransitionEffect['overlay'] {
  if (!a) return b;
  if (!b) return a;
  const [under, over] = a.alpha <= b.alpha ? [a, b] : [b, a];
  return {
    color: blendOverlayColor(under.color, over.color, over.alpha),
    alpha: clamp01(over.alpha + under.alpha * (1 - over.alpha)),
  };
}

function mergeClips(a: TransitionClip | null, b: TransitionClip | null): TransitionClip | null {
  if (!a) return b;
  if (!b) return a;
  const invert = Boolean(a.invert || b.invert);
  if (a.kind === 'split' || b.kind === 'split') {
    return { kind: 'split', value: Math.min(a.value, b.value), cx: a.cx, cy: a.cy, invert };
  }
  return { kind: 'circle', value: Math.min(a.value, b.value), cx: a.cx, cy: a.cy, invert };
}

export function mergeTransitionEffects(a: TransitionEffect, b: TransitionEffect): TransitionEffect {
  return {
    alpha: clamp01(a.alpha * b.alpha),
    scale: a.scale * b.scale,
    offsetX: a.offsetX + b.offsetX,
    offsetY: a.offsetY + b.offsetY,
    rect: intersectRects(a.rect, b.rect),
    matteAlpha: clamp01(Math.max(a.matteAlpha, b.matteAlpha)),
    matteColor: b.matteColor ?? a.matteColor,
    rotate: a.rotate + b.rotate,
    blur: Math.max(a.blur, b.blur),
    panBlur: Math.max(a.panBlur ?? 0, b.panBlur ?? 0),
    clip: mergeClips(a.clip, b.clip),
    overlay: mergeOverlay(a.overlay, b.overlay),
    mode: a.mode === 'copy' || b.mode === 'copy' ? 'copy' : 'source-over',
    type: b.type,
  };
}

/** Combined edge effect for a clip at a timeline time (no cross-cut partner). */
export function clipTransitionEffect(clip: Clip, time: number, size: FrameSize): TransitionEffect {
  let effect = IDENTITY_EFFECT;
  const inState = edgeTransitionState(clip, 'in', time);
  if (inState) effect = mergeTransitionEffects(effect, transitionEffect('in', inState.transition, inState.progress, size));
  const outState = edgeTransitionState(clip, 'out', time);
  if (outState) effect = mergeTransitionEffects(effect, transitionEffect('out', outState.transition, outState.progress, size));
  return effect;
}

// ---------------------------------------------------------------------------
// across-the-cut transitions
// ---------------------------------------------------------------------------

export interface CrossTransition {
  /** clip on the left of the cut */
  left: Clip | null;
  /** clip on the right of the cut */
  right: Clip | null;
  /** timeline time of the cut */
  cut: number;
  type: TransitionType;
  /** effective duration (clamped to both clips) */
  duration: number;
  /** window start (cut - duration/2) */
  start: number;
  /** window end (cut + duration/2) */
  end: number;
  /** 0..1 across the window */
  progress: number;
  /** character applied to the incoming (right) panel */
  incoming: TransitionEffect;
  /** character applied to the outgoing (left) panel */
  outgoing: TransitionEffect;
  /** true when neither edge named a transition (implicit butt-cut dissolve) */
  implicit: boolean;
}

/** Longest gap between clips that still counts as a cut for a butt dissolve. */
const MAX_BUTT_GAP = 0.05;
/**
 * Implicit butt-cut dissolve length. A hard cut that used to be invisible now
 * cross-dissolves over this window (half before the cut, half after), which
 * keeps a straight cut from looking like a glitch without holding on to the
 * outgoing clip for long.
 */
const MAX_BUTT_DURATION = 1;

function sameTrackClips(clips: Clip[], clip: Clip): Clip[] {
  return clips
    .filter((candidate) => candidate.trackId === clip.trackId && candidate.kind !== 'audio')
    .sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function explicitTransition(
  transition: Transition | null | undefined,
  leftDuration: number,
  rightDuration: number,
): { type: TransitionType; duration: number } | null {
  if (!transition || transition.type === 'cut') return null;
  if (!Number.isFinite(transition.duration) || transition.duration <= 0) return null;
  const max = Math.min(leftDuration, rightDuration) / 2;
  if (max < MIN_TRANSITION_DURATION) return null;
  return { type: transition.type, duration: clamp(transition.duration, MIN_TRANSITION_DURATION, max) };
}

/**
 * Build the cross-cut description for one pair of adjacent clips, or null when
 * `time` is outside the transition window.
 */
export function crossTransitionBetween(
  clips: Clip[],
  left: Clip | null,
  right: Clip | null,
  time: number,
  size: FrameSize,
): CrossTransition | null {
  if (!left || !right) return null;
  const cut = (left.start + left.duration + right.start) / 2;
  const named =
    explicitTransition(left.transitionOut, left.duration, right.duration) ??
    explicitTransition(right.transitionIn, left.duration, right.duration);
  // An explicitly authored `cut` on either edge means "no transition here"; it
  // must stay a hard cut rather than falling back to the implicit dissolve.
  if (!named && (left.transitionOut?.type === 'cut' || right.transitionIn?.type === 'cut')) {
    return null;
  }
  // A butt cut becomes an implicit cross-dissolve. Its window is clampable by
  // both clips (half of the shorter one) and capped so a long clip does not
  // hold on to the outgoing frame forever.
  const duration =
    named?.duration ??
    Math.max(
      MIN_TRANSITION_DURATION,
      Math.min(MAX_BUTT_DURATION, clampCrossTransitionDuration(left.duration, right.duration)),
    );
  const type: TransitionType = named?.type ?? 'dissolve';
  if (!(duration > 0)) return null;
  const start = cut - duration / 2;
  const end = cut + duration / 2;
  if (time < start - EPSILON || time > end + EPSILON) return null;
  const progress = clamp01((time - start) / duration);
  return {
    left,
    right,
    cut,
    type,
    duration,
    start,
    end,
    progress,
    incoming: crossPanelEffect(type, progress, 'incoming', size),
    outgoing: crossPanelEffect(type, progress, 'outgoing', size),
    implicit: !named,
  };
}

/**
 * The cross-cut transition active for `clip` at `time`, or null.
 *
 * A butt cut (no explicit transition on either side) still produces a
 * cross-dissolve: the outgoing clip keeps showing for `D/2` after the cut and
 * the incoming clip shows for `D/2` before it. A butt cut's duration is the
 * shorter of two half-clips, capped at 0.5s so it stays snappy.
 */
export function findCrossTransition(
  clips: Clip[],
  clip: Clip,
  time: number,
  size: FrameSize,
): CrossTransition | null {
  const siblings = sameTrackClips(clips, clip);
  const index = siblings.findIndex((candidate) => candidate.id === clip.id);
  if (index === -1) return null;
  const candidates: Array<{ cross: CrossTransition; order: number }> = [];
  for (let offset = -1; offset <= 0; offset += 1) {
    const left = siblings[index + offset] ?? null;
    const right = siblings[index + offset + 1] ?? null;
    if (!left || !right) continue;
    const gap = right.start - (left.start + left.duration);
    const maxButtGap = Math.max(MAX_BUTT_GAP, 0.25 * Math.min(left.duration, right.duration));
    if (gap > maxButtGap) continue;
    const explicit =
      explicitTransition(left.transitionOut, left.duration, right.duration) !== null ||
      explicitTransition(right.transitionIn, left.duration, right.duration) !== null;
    const cross = crossTransitionBetween(clips, left, right, time, size);
    if (!cross) continue;
    candidates.push({ cross, order: explicit ? 0 : 1 });
  }
  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      a.order - b.order ||
      Math.abs(a.cross.cut - time) - Math.abs(b.cross.cut - time) ||
      a.cross.cut - b.cross.cut,
  );
  return candidates[0].cross;
}

/**
 * Timeline time to sample a panel at: A freezes at the cut, B at its head.
 * The result is clamped to the panel's own source range so a transition never
 * asks the source for material it does not have.
 */
export function crossSampleTime(cross: CrossTransition, time: number, side: 'left' | 'right'): number {
  const raw = side === 'left' ? Math.min(time, cross.cut) : Math.max(time, cross.cut);
  const clip = side === 'left' ? cross.left : cross.right;
  if (!clip) return raw;
  return clamp(raw, clip.start, clip.start + clip.duration);
}

/** True when `clip` is one of the two panels of `cross`. */
export function isCrossTransitionClip(cross: CrossTransition, clip: Clip): boolean {
  return cross.left?.id === clip.id || cross.right?.id === clip.id;
}

/** The partner clip of `clip` in `cross`, or null. */
export function crossPartner(cross: CrossTransition, clip: Clip): Clip | null {
  if (cross.left?.id === clip.id) return cross.right;
  if (cross.right?.id === clip.id) return cross.left;
  return null;
}

/** Clamp a cross transition to what both clips can show (used by commands/UI). */
export function clampCrossTransitionDuration(leftDuration: number, rightDuration: number): number {
  return Math.max(0, Math.min(leftDuration, rightDuration) / 2);
}

// ---------------------------------------------------------------------------
// labels
// ---------------------------------------------------------------------------

const TRANSITION_LABELS: Record<TransitionType, string> = {
  cut: 'Cut',
  fade: 'Fade',
  dip: 'Dip to colour',
  'dip-white': 'Dip to white',
  dissolve: 'Cross dissolve',
  'blur-dissolve': 'Blur dissolve',
  'wipe-left': 'Wipe left',
  'wipe-right': 'Wipe right',
  'wipe-up': 'Wipe up',
  'wipe-down': 'Wipe down',
  'slide-up': 'Slide up',
  'slide-down': 'Slide down',
  'slide-left': 'Slide left',
  'slide-right': 'Slide right',
  'push-left': 'Push left',
  'push-right': 'Push right',
  'zoom-in': 'Zoom in',
  'zoom-out': 'Zoom out',
  'zoom-punch': 'Zoom punch',
  spin: 'Spin',
  'circle-open': 'Circle open',
  'circle-close': 'Circle close',
  'split-open': 'Split open',
  'page-turn': 'Page turn',
  'whip-pan-left': 'Whip pan left',
  'whip-pan-right': 'Whip pan right',
  flash: 'Flash',
  glitch: 'Glitch',
  'light-leak': 'Light leak',
  'film-burn': 'Film burn',
};

/** Human-readable summary used by the inspector. */
export function describeTransition(transition: Transition | null | undefined): string {
  if (!transition || transition.type === 'cut') return 'Cut';
  return `${TRANSITION_LABELS[transition.type] ?? transition.type} · ${transition.duration.toFixed(2)}s`;
}

/** Stable per-transition seed for procedural transitions. */
export function transitionSeed(type: TransitionType, cut: number): number {
  return hashSeed(`${type}:${Math.round(cut * 1000)}`);
}

export { smoothstep };
