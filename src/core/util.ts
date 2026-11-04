/**
 * Small numeric / clone helpers shared by the editor core.
 *
 * Kept in one place so every command, the renderer and the store agree on
 * rounding and bounds. Times are seconds and are rounded to microsecond
 * precision so comparisons stay stable across platforms.
 */

export const EPSILON = 1e-6;

/** Shortest clip we allow. Below this a clip cannot be seen or grabbed. */
export const MIN_CLIP_DURATION = 0.05;

/** Longest clip we allow: six hours. Guards AI plans with absurd durations. */
export const MAX_CLIP_DURATION = 6 * 60 * 60;

/** Shortest transition we render. */
export const MIN_TRANSITION_DURATION = 1 / 120;

/** Playback rates we accept. */
export const MIN_SPEED = 0.1;
export const MAX_SPEED = 10;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Round a time value to microseconds; avoids float drift in the model. */
export function roundTime(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1e6) / 1e6;
}

/** Deep clone model data. structuredClone is fast and available on our targets. */
export function deepClone<T>(value: T): T {
  const structured = (globalThis as { structuredClone?: <U>(input: U) => U }).structuredClone;
  if (typeof structured === 'function') return structured(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Clamp a single clip duration to the allowed range. */
export function clampClipDuration(duration: number): number {
  return roundTime(clamp(duration, MIN_CLIP_DURATION, MAX_CLIP_DURATION));
}

/** Clamp a playback speed to the allowed range. */
export function clampSpeed(speed: number): number {
  return clamp(speed, MIN_SPEED, MAX_SPEED);
}

/**
 * Structural equality for project data. The model is plain JSON-compatible
 * objects, so a canonical JSON string is a safe and cheap comparison.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}
