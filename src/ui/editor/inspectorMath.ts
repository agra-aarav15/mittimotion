/**
 * Pure helpers behind the Inspector.
 *
 * Nothing in this file touches React, the DOM or the store: it is the
 * conversion layer between what the model stores and what the controls show
 * (display <-> model values, wheel position <-> grade triple, ramp point
 * normalising). Keeping it pure means the slider maths, the wheel mapping and
 * the ramp presets are unit-tested in a plain Node environment.
 */
import type {
  AnimatableProp,
  BlendMode,
  ChromaKey,
  ChromaKeyColor,
  Clip,
  EaseName,
  Grade,
  Mask,
  MaskShape,
  RgbTriple,
  SpeedPoint,
  SpeedRamp,
} from '@/core/types';
import { DEFAULT_GRADE, DEFAULT_TRACK_AUDIO } from '@/core/types';
import type { TrackAudio } from '@/core/types';
import { clamp } from '@/core/util';

// ---------------------------------------------------------------------------
// numeric display conversions
// ---------------------------------------------------------------------------

/** Round to `digits` decimals without a trailing "-0". */
export function roundTo(value: number, digits = 3): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Always between 0 and 1, NaN-safe. */
export function clamp01(value: number): number {
  return clamp(Number.isFinite(value) ? value : 0, 0, 1);
}

export function clampSigned(value: number): number {
  return clamp(Number.isFinite(value) ? value : 0, -1, 1);
}

/** Fixed-decimal readout that keeps trailing zeros (e.g. `1.00x`). */
export function formatUnits(value: number, digits = 2, suffix = ''): string {
  return `${(Number.isFinite(value) ? value : 0).toFixed(digits)}${suffix}`;
}

// ---------------------------------------------------------------------------
// grade
// ---------------------------------------------------------------------------

/** Model-space bounds for the numeric grade fields (see Grade in types.ts). */
export const GRADE_LIMITS: Record<
  'exposure' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'temperature' | 'tint' | 'hue' | 'vignette' | 'grain' | 'fade' | 'sharpen' | 'contrast' | 'saturation' | 'vibrance',
  { min: number; max: number }
> = {
  exposure: { min: -1, max: 1 },
  highlights: { min: -1, max: 1 },
  shadows: { min: -1, max: 1 },
  whites: { min: -1, max: 1 },
  blacks: { min: -1, max: 1 },
  temperature: { min: -1, max: 1 },
  tint: { min: -1, max: 1 },
  hue: { min: -180, max: 180 },
  vignette: { min: 0, max: 1 },
  grain: { min: 0, max: 1 },
  fade: { min: 0, max: 1 },
  sharpen: { min: 0, max: 1 },
  contrast: { min: 0.25, max: 2 },
  saturation: { min: 0, max: 2 },
  vibrance: { min: 0, max: 2 },
};

/** Clamp one grade number into the range the renderer accepts. */
export function clampGradeValue(key: keyof typeof GRADE_LIMITS, value: number): number {
  const limits = GRADE_LIMITS[key];
  return roundTo(clamp(Number.isFinite(value) ? value : 1, limits.min, limits.max), 4);
}

/** Clamp a raw colour triple (lift/gamma/gain) to the usable 0..2 range. */
export function clampTriple(triple: RgbTriple): RgbTriple {
  return {
    r: roundTo(clamp(Number.isFinite(triple.r) ? triple.r : 1, 0, 2), 5),
    g: roundTo(clamp(Number.isFinite(triple.g) ? triple.g : 1, 0, 2), 5),
    b: roundTo(clamp(Number.isFinite(triple.b) ? triple.b : 1, 0, 2), 5),
  };
}

/**
 * Map a normalised control position (-1..1, 0 = neutral) onto a grade value.
 *
 * Additive fields (exposure, hue, ...) scale by the side of neutral they sit
 * on; multiplicative fields (contrast, saturation, ...) fade between neutral
 * and the bound, so the middle of the travel is exactly 1.00.
 */
export function gradeFromSlider(key: keyof typeof GRADE_LIMITS, sliderValue: number): number {
  const bounded = clampSigned(sliderValue);
  const limits = GRADE_LIMITS[key];
  const additive = limits.min < 0 && limits.max > 0;
  const scaled = additive
    ? (bounded < 0 ? -bounded : bounded) * (bounded < 0 ? limits.min : limits.max)
    : 1 + bounded * (bounded < 0 ? 1 - limits.min : limits.max - 1);
  return clampGradeValue(key, scaled);
}

/** Merge a grade patch over the current grade without losing neutral fields. */
export function mergeGrade(current: Partial<Grade> | undefined, patch: Partial<Grade>): Grade {
  const store: Partial<Grade> = { ...(current ?? {}) };
  for (const [key, value] of Object.entries(patch) as Array<[keyof Grade, Grade[keyof Grade]]>) {
    if (value === undefined) continue;
    if (key === 'lift' || key === 'gamma' || key === 'gain') {
      store[key] = { ...(store[key] ?? DEFAULT_GRADE[key]), ...(value as RgbTriple) };
    } else {
      (store as Record<string, unknown>)[key] = value;
    }
  }
  return {
    ...DEFAULT_GRADE,
    ...store,
    lift: { ...DEFAULT_GRADE.lift, ...(store.lift ?? {}) },
    gamma: { ...DEFAULT_GRADE.gamma, ...(store.gamma ?? {}) },
    gain: { ...DEFAULT_GRADE.gain, ...(store.gain ?? {}) },
  };
}

/** Drop every field that still matches the neutral grade, so clips stay small. */
export function stripNeutralGrade(grade: Partial<Grade>): Partial<Grade> | undefined {
  const resolved = mergeGrade(undefined, grade);
  const out: Partial<Grade> = {};
  for (const key of Object.keys(resolved) as Array<keyof Grade>) {
    if (key === 'lift' || key === 'gamma' || key === 'gain') {
      const triple = resolved[key];
      const neutral = DEFAULT_GRADE[key];
      if (triple.r !== neutral.r || triple.g !== neutral.g || triple.b !== neutral.b) out[key] = triple;
      continue;
    }
    if (resolved[key] !== DEFAULT_GRADE[key as keyof typeof DEFAULT_GRADE]) {
      (out as Record<string, unknown>)[key] = resolved[key];
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

// ---------------------------------------------------------------------------
// 3-way colour wheels
// ---------------------------------------------------------------------------

/** Vertical units on a wheel: 1 = the neutral stop. Total travel is +/- 2 EV. */
export const WHEEL_EV_UNITS = 1;

/**
 * How hard the wheel pushes a primary at full deflection. 0.22 keeps the
 * near channel under the 2.0 ceiling even with the vertical exposure applied,
 * so the rim stays a usable colour instead of clamping into a flat poster.
 */
const CHROMA_STRENGTH = 0.22;

export interface WheelPosition {
  /** 0..1 across the wheel; 0.5 is neutral */
  cx: number;
  cy: number;
}

/**
 * Wheel position -> channel triple.
 *
 * A trackball, not a luma pad: the marker's angle is the hue and its distance
 * from the centre is how hard that hue is pushed. The opposite side of the disc
 * loses in equal measure, so the centre is a clean neutral and the wheel never
 * introduces a cast at rest. Luma lives on the grade's Exposure control.
 */
export function wheelToTriple(pos: WheelPosition): RgbTriple {
  const dx = (Number.isFinite(pos.cx) ? pos.cx : 0.5) - 0.5;
  const dy = (Number.isFinite(pos.cy) ? pos.cy : 0.5) - 0.5;
  const angle = Math.atan2(dy, dx);
  const distance = Math.min(Math.hypot(dx, dy), 0.5);
  const strength = (distance / 0.5) * CHROMA_STRENGTH;
  return clampTriple({
    r: 1 + Math.cos(angle) * strength,
    g: 1 + Math.cos(angle - (2 * Math.PI) / 3) * strength,
    b: 1 + Math.cos(angle + (2 * Math.PI) / 3) * strength,
  });
}

/**
 * Channel triple -> wheel position, the exact inverse of `wheelToTriple` for
 * every triple in the renderer's 0..2 range: the mean gives the strength, the
 * three coefficients give the hue.
 */
export function tripleToWheel(triple: RgbTriple): WheelPosition {
  const r = Number.isFinite(triple.r) ? triple.r : 1;
  const g = Number.isFinite(triple.g) ? triple.g : 1;
  const b = Number.isFinite(triple.b) ? triple.b : 1;
  // Project the chroma vector (r - mean, g - mean, b - mean) — which lives in a
  // plane at 120 degrees to each other channel — back onto the hue plane.
  const mean = (r + g + b) / 3;
  const cr = r - mean;
  const cg = g - mean;
  const cb = b - mean;
  const u = (2 / 3) * (cr - cg / 2 - cb / 2);
  const v = (1 / Math.sqrt(3)) * (cg - cb);
  const strength = Math.hypot(u, v);
  const angle = strength > 1e-9 ? Math.atan2(v, u) : 0;
  const distance = Math.min(strength / CHROMA_STRENGTH, 1) * 0.5;
  return {
    cx: clamp(0.5 + Math.cos(angle) * distance, 0, 1),
    cy: clamp(0.5 + Math.sin(angle) * distance, 0, 1),
  };
}

/** Per-channel label of a triple vs the neutral 1.0, e.g. `R +4% G -2% B 0%`. */
export function formatTriple(triple: RgbTriple): string {
  const part = (key: keyof RgbTriple): string => {
    const delta = Math.round((triple[key] - 1) * 100);
    const sign = delta > 0 ? '+' : '';
    return `${key.toUpperCase()} ${sign}${delta}%`;
  };
  return `${part('r')} ${part('g')} ${part('b')}`;
}

// ---------------------------------------------------------------------------
// speed ramps
// ---------------------------------------------------------------------------

/** How close two points may sit before the ramp integration gets unstable. */
export const MIN_RAMP_GAP = 0.05;
export const MIN_RATE = 0.1;
export const MAX_RATE = 10;

export function clampRate(rate: number): number {
  return roundTo(clamp(Number.isFinite(rate) ? rate : 1, MIN_RATE, MAX_RATE), 3);
}

/** Sort, clamp and de-duplicate ramp points; times are clip-local seconds. */
export function normaliseRampPoints(points: SpeedPoint[], duration: number): SpeedPoint[] {
  if (!Array.isArray(points)) return [];
  const span = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const byTime = new Map<number, SpeedPoint>();
  for (const point of points) {
    if (!point || !Number.isFinite(point.t) || !Number.isFinite(point.v)) continue;
    const t = roundTo(clamp(point.t, 0, span), 3);
    byTime.set(t, { t, v: clampRate(point.v), ease: point.ease ?? 'linear' });
  }
  const sorted = [...byTime.values()].sort((a, b) => a.t - b.t);
  const out: SpeedPoint[] = [];
  for (const point of sorted) {
    const previous = out[out.length - 1];
    if (previous && point.t - previous.t < MIN_RAMP_GAP) {
      out[out.length - 1] = point;
      continue;
    }
    out.push(point);
  }
  return out;
}

/** One default ramp so "add ramp" never produces an empty editor. */
export function defaultRampPoints(duration: number): SpeedPoint[] {
  const end = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const points: SpeedPoint[] = [
    { t: 0, v: 1, ease: 'linear' },
    { t: roundTo(end * 0.3, 3), v: 0.25, ease: 'easeInOut' },
    { t: roundTo(end * 0.7, 3), v: 0.25, ease: 'easeInOut' },
    { t: roundTo(end, 3), v: 1, ease: 'linear' },
  ];
  return normaliseRampPoints(points, end);
}

/** Move one ramp point in time (and rate), keeping the list ordered. */
export function updateRampPoint(
  points: SpeedPoint[],
  duration: number,
  index: number,
  patch: Partial<SpeedPoint>,
): SpeedPoint[] {
  const next = points.map((point, position) => (position === index ? { ...point, ...patch } : point));
  return normaliseRampPoints(next, duration);
}

/** Remove one ramp point; returns the (possibly empty) list. */
export function removeRampPoint(points: SpeedPoint[], index: number): SpeedPoint[] {
  return points.filter((_, position) => position !== index);
}

/**
 * Insert a point in the widest gap of the ramp, at the midpoint rate, so
 * "add point" always produces a visible, usable control instead of stacking a
 * duplicate on top of the last one.
 */
export function insertRampPoint(points: SpeedPoint[], duration: number): SpeedPoint[] {
  const span = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const sorted = normaliseRampPoints(points, span);
  if (sorted.length < 2) return defaultRampPoints(span);

  let bestGap = 0;
  let insertAt = span / 2;
  let rate = sorted[sorted.length - 1].v;
  let ease: EaseName = 'linear';

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const gap = sorted[index + 1].t - sorted[index].t;
    if (gap > bestGap) {
      bestGap = gap;
      insertAt = (sorted[index].t + sorted[index + 1].t) / 2;
      rate = (sorted[index].v + sorted[index + 1].v) / 2;
      ease = sorted[index].ease ?? 'linear';
    }
  }

  const tail = span - sorted[sorted.length - 1].t;
  if (tail > bestGap) {
    insertAt = (sorted[sorted.length - 1].t + span) / 2;
    rate = sorted[sorted.length - 1].v;
    ease = 'linear';
  }

  return normaliseRampPoints([...sorted, { t: insertAt, v: rate, ease }], span);
}

/** Step the displayed rate by a delta, clamped to the accepted range. */
export function stepRate(rate: number, delta: number): number {
  return clampRate(roundTo((Number.isFinite(rate) ? rate : 1) + delta, 3));
}

/** Ramp presets: named rate curves a click can apply to the selected clip. */
export interface RampPreset {
  id: string;
  label: string;
  note: string;
  points: (duration: number) => SpeedPoint[];
}

export const RAMP_PRESETS: RampPreset[] = [
  {
    id: 'slow-in',
    label: 'Slow in',
    note: 'starts fast, dips to 0.25x, returns to 1x',
    points: (duration) =>
      normaliseRampPoints(
        [
          { t: 0, v: 1, ease: 'easeInOut' },
          { t: 0.3 * duration, v: 0.25, ease: 'linear' },
          { t: 0.7 * duration, v: 0.25, ease: 'easeInOut' },
          { t: duration, v: 1, ease: 'linear' },
        ],
        duration,
      ),
  },
  {
    id: 'slow-out',
    label: 'Slow out',
    note: '4x open, easing down to 0.4x',
    points: (duration) =>
      normaliseRampPoints(
        [
          { t: 0, v: 4, ease: 'easeOut' },
          { t: 0.6 * duration, v: 0.4, ease: 'linear' },
          { t: duration, v: 0.4, ease: 'linear' },
        ],
        duration,
      ),
  },
  {
    id: 'jump-cut',
    label: 'Jump cut',
    note: 'holds, then jumps to 4x with a hard cut',
    points: (duration) =>
      normaliseRampPoints(
        [
          { t: 0, v: 1, ease: 'hold' },
          { t: 0.5 * duration, v: 1, ease: 'linear' },
          { t: 0.5 * duration + 0.05, v: 4, ease: 'linear' },
          { t: duration, v: 4, ease: 'linear' },
        ],
        duration,
      ),
  },
  {
    id: 'freeze',
    label: 'Freeze frame',
    note: '1x, then a frozen frame at 0.1x',
    points: (duration) =>
      normaliseRampPoints(
        [
          { t: 0, v: 1, ease: 'linear' },
          { t: 0.4 * duration, v: 1, ease: 'hold' },
          { t: 0.4 * duration + 0.05, v: MIN_RATE, ease: 'linear' },
          { t: duration, v: MIN_RATE, ease: 'linear' },
        ],
        duration,
      ),
  },
];

/** A ramp editor is "on" when it holds enough points to describe a curve. */
export function isRampUsable(ramp: SpeedRamp | null | undefined): boolean {
  return Boolean(ramp?.points && ramp.points.length >= 2);
}

// ---------------------------------------------------------------------------
// animation
// ---------------------------------------------------------------------------

/** Every property the keyframe picker offers, in a stable display order. */
export const ANIMATABLE_PROPS: Array<{ id: import('@/core/types').AnimatableProp; label: string }> = [
  { id: 'x', label: 'Position X' },
  { id: 'y', label: 'Position Y' },
  { id: 'scale', label: 'Scale' },
  { id: 'rotation', label: 'Rotation' },
  { id: 'opacity', label: 'Opacity' },
  { id: 'volume', label: 'Volume' },
  { id: 'brightness', label: 'Brightness' },
  { id: 'contrast', label: 'Contrast' },
  { id: 'saturation', label: 'Saturation' },
  { id: 'exposure', label: 'Exposure' },
  { id: 'vibrance', label: 'Vibrance' },
  { id: 'temperature', label: 'Temperature' },
  { id: 'tint', label: 'Tint' },
  { id: 'highlights', label: 'Highlights' },
  { id: 'shadows', label: 'Shadows' },
  { id: 'fontSize', label: 'Font size' },
  { id: 'speed', label: 'Speed' },
];

export const EASE_OPTIONS: Array<{ id: EaseName; label: string }> = [
  { id: 'linear', label: 'Linear' },
  { id: 'easeIn', label: 'Ease in' },
  { id: 'easeOut', label: 'Ease out' },
  { id: 'easeInOut', label: 'Ease in-out' },
  { id: 'spring', label: 'Spring' },
  { id: 'hold', label: 'Hold' },
];

/**
 * Animatable properties a render path actually samples.
 *
 * `AnimatableProp` declares six grade fields (exposure, vibrance, temperature,
 * tint, highlights, shadows) plus every property below, but the compositor's
 * grade pass resolves `clip.grade` and never asks the keyframe engine for those
 * six. Offering them in the picker would create keys that never move a pixel, so
 * the editor only offers the properties that resolve through
 * `resolveNumericProp` / the speed mapping today.
 */
export const RENDERED_PROPS: AnimatableProp[] = [
  'x',
  'y',
  'scale',
  'rotation',
  'opacity',
  'volume',
  'brightness',
  'contrast',
  'saturation',
  'fontSize',
  'speed',
];

export function isRenderedProp(prop: AnimatableProp): boolean {
  return RENDERED_PROPS.includes(prop);
}

/**
 * Sensible unit range for a keyframe value, so a new key is seeded with
 * something the renderer can actually use instead of 0.
 */
export function defaultAnimValue(clip: Clip, prop: import('@/core/types').AnimatableProp): number {
  switch (prop) {
    case 'x':
      return clip.transform.x;
    case 'y':
      return clip.transform.y;
    case 'scale':
      return clip.transform.scale;
    case 'rotation':
      return clip.transform.rotation;
    case 'opacity':
      return clip.opacity;
    case 'volume':
      return clip.volume;
    case 'fontSize':
      return clip.text?.fontSize ?? 96;
    case 'speed':
      return clip.speed;
    case 'brightness':
      return clip.color?.brightness ?? 1;
    case 'contrast':
      return clip.grade?.contrast ?? clip.color?.contrast ?? 1;
    case 'saturation':
      return clip.grade?.saturation ?? clip.color?.saturation ?? 1;
    case 'exposure':
      return clip.grade?.exposure ?? 0;
    case 'vibrance':
      return clip.grade?.vibrance ?? 1;
    case 'temperature':
      return clip.grade?.temperature ?? 0;
    case 'tint':
      return clip.grade?.tint ?? 0;
    case 'highlights':
      return clip.grade?.highlights ?? 0;
    case 'shadows':
      return clip.grade?.shadows ?? 0;
    default:
      return 1;
  }
}

/** Local time of the playhead inside the clip, clamped to the clip's span. */
export function localTimeFor(clip: Clip, playhead: number, fps: number): number {
  const raw = clamp(playhead - clip.start, 0, clip.duration);
  return snapToFrame(raw, fps);
}

/** Nearest frame boundary, used when a key is dropped at the playhead. */
export function snapToFrame(time: number, fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return roundTo(time, 4);
  return roundTo(Math.round(time * fps) / fps, 6);
}

/** Insert or replace a keyframe at a time, keeping the track sorted. */
export function upsertKeyframe(
  keys: import('@/core/types').Keyframe[] | undefined,
  time: number,
  value: number,
  ease: EaseName = 'linear',
): import('@/core/types').Keyframe[] {
  const tolerance = 1e-4;
  const kept = (keys ?? []).filter((key) => Math.abs(key.t - time) > tolerance);
  return [...kept, { t: time, v: value, ease }].sort((a, b) => a.t - b.t);
}

/** Replace one keyframe by index (used by the editable key list). */
export function replaceKeyframe(
  keys: import('@/core/types').Keyframe[],
  index: number,
  patch: Partial<import('@/core/types').Keyframe>,
): import('@/core/types').Keyframe[] {
  const next = keys.map((key, position) => (position === index ? { ...key, ...patch } : key));
  return next
    .filter((key) => Number.isFinite(key.t) && Number.isFinite(key.v))
    .map((key) => ({ ...key, t: Math.max(0, roundTo(key.t, 4)), v: roundTo(key.v, 4) }))
    .sort((a, b) => a.t - b.t);
}

// ---------------------------------------------------------------------------
// blend / mask / chroma lists
// ---------------------------------------------------------------------------

export const BLEND_MODES: Array<{ id: BlendMode; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'screen', label: 'Screen' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'darken', label: 'Darken' },
  { id: 'color-dodge', label: 'Colour dodge' },
  { id: 'soft-light', label: 'Soft light' },
  { id: 'hard-light', label: 'Hard light' },
  { id: 'difference', label: 'Difference' },
  { id: 'exclusion', label: 'Exclusion' },
  { id: 'add', label: 'Add' },
];

export const MASK_SHAPES: Array<{ id: MaskShape; label: string }> = [
  { id: 'rect', label: 'Rectangle' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'star', label: 'Star' },
  { id: 'linear', label: 'Linear' },
];

export const DEFAULT_MASK: Mask = {
  shape: 'rect',
  x: 0.5,
  y: 0.5,
  w: 0.5,
  h: 0.5,
  feather: 0.08,
  roundness: 0,
  rotation: 0,
  angle: 0,
  invert: false,
};

export const DEFAULT_CHROMA: ChromaKey = {
  enabled: true,
  color: 'green',
  custom: '#3ac14a',
  tolerance: 0.32,
  softness: 0.12,
  spill: 0.25,
  choke: 0.08,
};

export const CHROMA_COLORS: Array<{ id: ChromaKeyColor; label: string; hex: string }> = [
  { id: 'green', label: 'Green', hex: '#3ac14a' },
  { id: 'blue', label: 'Blue', hex: '#2f6bd8' },
];

/** Clamp a stored mask into the ranges the renderer expects. */
export function normaliseMask(mask: Mask): Mask {
  const shape = MASK_SHAPES.some((entry) => entry.id === mask.shape) ? mask.shape : 'rect';
  return {
    shape,
    x: roundTo(clamp01(mask.x), 4),
    y: roundTo(clamp01(mask.y), 4),
    w: roundTo(clamp(Number.isFinite(mask.w) ? mask.w : 0.5, 0.01, 1), 4),
    h: roundTo(clamp(Number.isFinite(mask.h) ? mask.h : 0.5, 0.01, 1), 4),
    feather: roundTo(clamp01(mask.feather), 4),
    roundness: roundTo(clamp01(mask.roundness), 4),
    rotation: roundTo(clamp(Number.isFinite(mask.rotation) ? mask.rotation : 0, -360, 360), 3),
    angle: roundTo(clamp(Number.isFinite(mask.angle) ? mask.angle : 0, -360, 360), 3),
    invert: Boolean(mask.invert),
  };
}

/** Clamp a stored chroma key into the ranges the renderer expects. */
export function normaliseChroma(chroma: ChromaKey): ChromaKey {
  const color: ChromaKeyColor =
    chroma.color === 'blue' || chroma.color === 'custom' ? chroma.color : 'green';
  return {
    enabled: Boolean(chroma.enabled),
    color,
    custom: typeof chroma.custom === 'string' && chroma.custom.trim() ? chroma.custom : DEFAULT_CHROMA.custom,
    tolerance: roundTo(clamp01(chroma.tolerance), 4),
    softness: roundTo(clamp01(chroma.softness), 4),
    spill: roundTo(clamp01(chroma.spill), 4),
    choke: roundTo(clamp01(chroma.choke), 4),
  };
}

/** A chroma key that is on but silent is a no-op the UI should not pretend about. */
export function isChromaActive(chroma: ChromaKey | null | undefined): boolean {
  return Boolean(chroma?.enabled);
}

// ---------------------------------------------------------------------------
// track audio
// ---------------------------------------------------------------------------

/** Merge a track mixer patch over the track's stored values. */
export function mergeTrackAudio(
  current: Partial<TrackAudio> | undefined,
  patch: Partial<TrackAudio>,
): TrackAudio {
  const merged = { ...DEFAULT_TRACK_AUDIO, ...(current ?? {}), ...patch };
  return {
    volume: roundTo(clamp(merged.volume, 0, 2), 4),
    pan: roundTo(clampSigned(merged.pan), 4),
    duck: Boolean(merged.duck),
    duckAmount: roundTo(clamp01(merged.duckAmount), 4),
    duckRelease: roundTo(clamp(merged.duckRelease, 0, 5), 4),
    eqLow: roundTo(clampSigned(merged.eqLow), 4),
    eqMid: roundTo(clampSigned(merged.eqMid), 4),
    eqHigh: roundTo(clampSigned(merged.eqHigh), 4),
    denoise: roundTo(clamp01(merged.denoise), 4),
  };
}

// ---------------------------------------------------------------------------
// canvas helpers shared by the wheel / curve previews
// ---------------------------------------------------------------------------

/** Scale a canvas for the device pixel ratio and return a 2D context. */
export function prepareCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): CanvasRenderingContext2D | null {
  const ratio = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
  const safeRatio = ratio > 0 && Number.isFinite(ratio) ? Math.min(ratio, 3) : 1;
  canvas.width = Math.round(width * safeRatio);
  canvas.height = Math.round(height * safeRatio);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(safeRatio, 0, 0, safeRatio, 0, 0);
  return ctx;
}

/**
 * Resolve a design token for canvas paint.
 *
 * Canvas cannot read `var(--token)`, so the value is read off the document once
 * per paint; the fallback keeps server-side rendering and tests deterministic.
 */
export function cssToken(name: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof window === 'undefined') return fallback;
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** HSL (h in degrees, s/l in 0..1) to a CSS colour string. */
export function hsl(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  return `hsl(${hue.toFixed(1)} ${(clamp01(s) * 100).toFixed(1)}% ${(clamp01(l) * 100).toFixed(1)}%)`;
}
