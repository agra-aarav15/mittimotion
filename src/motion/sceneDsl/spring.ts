/**
 * Deterministic animation maths for the Mode 1 scene-graph engine.
 *
 * Everything here is a pure function of its arguments: no clock, no DOM, no
 * randomness other than the seeded Mulberry32 generator. The same inputs always
 * produce the same numbers, in Node, Electron, the browser and the Android
 * WebView alike — that is what makes preview and export pixel-identical.
 */
import type { EaseName } from '../../core/types';
import { clamp, clamp01, ease } from '../anim';

/** A damped harmonic oscillator from `from` to `to`. */
export interface SpringOptions {
  /** Hooke constant; higher = faster. Default 170. */
  stiffness?: number;
  /** Viscous damping; higher = less overshoot. Default 14. */
  damping?: number;
  /** Moving mass; higher = slower. Default 1. */
  mass?: number;
  /** Value at t = 0. Default 0. */
  from?: number;
  /** Resting value. Default 1. */
  to?: number;
}

/** Finite number helper: non-finite input falls back, then is clamped. */
function finite(value: unknown, fallback: number, min = -1e9, max = 1e9): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return numeric < min ? min : numeric > max ? max : numeric;
}

/**
 * Analytical solution of a damped harmonic oscillator with zero initial
 * velocity, evaluated at time `t` (seconds).
 *
 * - underdamped (zeta < 1): the classic decaying cosine, which overshoots once;
 * - critical (zeta ~= 1): the fastest non-overshooting return;
 * - overdamped (zeta > 1): two real exponentials, a slow crawl to `to`.
 *
 * Never returns NaN/Infinity and is exactly `from` at t <= 0.
 */
export function solveSpring(t: number, options: SpringOptions = {}): number {
  const time = finite(t, 0, 0, 1e6);
  const from = finite(options.from, 0);
  const to = finite(options.to, 1);
  if (time <= 0) return from;
  if (from === to) return to;

  const stiffness = finite(options.stiffness, 170, 1, 1e6);
  const damping = finite(options.damping, 14, 0, 1e6);
  const mass = finite(options.mass, 1, 0.0001, 1e6);

  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const amplitude = to - from;

  // Critically / nearly critically damped.
  if (Math.abs(zeta - 1) < 1e-4) {
    const envelope = Math.exp(-omega0 * time);
    return to - amplitude * (1 + omega0 * time) * envelope;
  }

  if (zeta < 1) {
    const omegaD = omega0 * Math.sqrt(Math.max(1e-9, 1 - zeta * zeta));
    const envelope = Math.exp(-zeta * omega0 * time);
    const phase = Math.cos(omegaD * time) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * time);
    return to - amplitude * envelope * phase;
  }

  const rate = omega0 * Math.sqrt(Math.max(1e-9, zeta * zeta - 1));
  const envelope = Math.exp(-zeta * omega0 * time);
  const crawl = Math.cosh(rate * time) + ((zeta * omega0) / rate) * Math.sinh(rate * time);
  return to - amplitude * envelope * crawl;
}

/** A single easing name or a custom 0..1 curve. */
export type Easing = EaseName | ((progress: number) => number);

function applyEasing(easing: Easing | undefined, progress: number): number {
  const p = clamp01(progress);
  if (typeof easing === 'function') {
    const value = easing(p);
    return Number.isFinite(value) ? value : p;
  }
  return ease(easing ?? 'easeInOut', p);
}

/**
 * Piecewise interpolation with easing applied inside each segment.
 *
 * `inputRange` must be ascending; both ranges are read defensively, so a
 * truncated or empty range returns a finite number instead of throwing.
 */
export function interpolate(
  t: number,
  inputRange: readonly number[],
  outputRange: readonly number[],
  easing?: Easing,
): number {
  const count = Math.min(inputRange.length, outputRange.length);
  if (count === 0) return 0;
  if (count === 1) return finite(outputRange[0], 0);

  const inputs: number[] = [];
  for (let index = 0; index < count; index += 1) inputs.push(finite(inputRange[index], index));
  // Keep the range monotonic so a malformed spec cannot invert a segment.
  for (let index = 1; index < count; index += 1) {
    if (inputs[index] < inputs[index - 1]) inputs[index] = inputs[index - 1];
  }

  const time = finite(t, inputs[0]);
  if (time <= inputs[0]) return finite(outputRange[0], 0);
  if (time >= inputs[count - 1]) return finite(outputRange[count - 1], 0);

  for (let index = 0; index < count - 1; index += 1) {
    const a = inputs[index];
    const b = inputs[index + 1];
    if (time > b) continue;
    const span = b - a;
    const local = span <= 0 ? 1 : (time - a) / span;
    const eased = applyEasing(easing, local);
    const from = finite(outputRange[index], 0);
    const to = finite(outputRange[index + 1], 0);
    return from + (to - from) * eased;
  }
  return finite(outputRange[count - 1], 0);
}

/** Seconds a staggered item waits before it starts. Always finite, >= 0. */
export function staggerDelay(index: number, step: number): number {
  const safeIndex = Math.max(0, Math.floor(finite(index, 0, 0, 1e6)));
  const safeStep = Math.max(0, finite(step, 0, 0, 1e3));
  return safeIndex * safeStep;
}

/**
 * Mulberry32: tiny, fast, fully deterministic PRNG.
 * The same seed always yields the same sequence, in every environment.
 */
export function createRng(seed: number): () => number {
  let state = (Number.isFinite(seed) ? Math.floor(seed) : 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic 32-bit hash of a string (FNV-1a + avalanche). */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2545f491);
  hash ^= hash >>> 13;
  return hash >>> 0;
}

/** Clamp helper re-exported so layer code has one import for maths. */
export { clamp, clamp01 };
