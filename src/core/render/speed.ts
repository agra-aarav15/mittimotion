/**
 * Speed ramp / time remap mapping.
 *
 * `clipSourceTime(clip, timelineTime)` is the single mapping the compositor and
 * every frame-sampling path uses. It is a pure function: same clip and time,
 * same source time.
 *
 * Without `speedRamp` it is the classic mapping
 *   source = clip.in + (timelineTime - clip.start) * clip.speed
 *
 * With `speedRamp.points` the ramp is a rate curve sampled *at clip-local
 * timeline time*: each pair of points integrates the rate over the interval
 * (trapezoid rule over the eased rate curve), accumulating a source-time
 * offset. `eases[i]` describes how the rate reaches `points[i]`, so `hold` on a
 * point keeps the previous rate for the segment that ends there — a `v: 0`
 * clamp with `hold` freezes the picture. Outside the first/last point the
 * first/last rate continues indefinitely, so the mapping stays defined
 * everywhere and the clip's full timeline duration remains reachable.
 */
import { sampleKeyframes } from '../keyframes';
import type { Clip, SpeedRamp } from '../types';
import { clamp } from '../util';

export interface SpeedRampTable {
  /** ramp point times, relative to the clip start, ascending */
  times: number[];
  /** cumulative source-time offset at each point */
  offsets: number[];
  /** rate values, one per point (the last value continues past the end) */
  rates: number[];
  /** ease leading into each point (index i describes the segment i-1 -> i) */
  eases: (string | undefined)[];
}

const EPS = 1e-6;

/**
 * Rate at a clip-local time.
 *
 * The point `ease` shapes the velocity *between* two points (it is the curve
 * the rate travels along), which is what makes an eased ramp feel like
 * acceleration rather than a sudden jump. `hold` therefore means "the rate does
 * not move until the next point", which is how a ramp holds the picture still.
 */
function rateAt(table: SpeedRampTable, t: number): number {
  const times = table.times;
  if (times.length === 0) return 1;
  if (t <= times[0]) return table.rates[0];
  const lastIndex = times.length - 1;
  if (t >= times[lastIndex]) return table.rates[lastIndex];
  for (let index = 0; index < lastIndex; index += 1) {
    const left = times[index];
    const right = times[index + 1];
    // Strictly inside the segment: at a shared boundary the *later* segment
    // owns the time (otherwise a hold would leak a sliver of movement).
    if (t < right - EPS) {
      const span = right - left;
      if (span <= EPS) return table.rates[index + 1];
      return segmentRate(table, index, (t - left) / span);
    }
  }
  return table.rates[lastIndex];
}

/**
 * Rate inside segment `index` at a local progress 0..1.
 * `hold` on a segment's left point keeps that point's rate for the whole
 * segment, so a clamp to `v: 0` with `hold` freezes the picture there.
 */
function segmentRate(table: SpeedRampTable, index: number, local: number): number {
  if (table.eases[index] === 'hold') return table.rates[index];
  const shape = easeCurve(table.eases[index + 1], local);
  return table.rates[index] + (table.rates[index + 1] - table.rates[index]) * shape;
}

/**
 * Integrate the (possibly eased) rate curve between two clip-local times.
 * The rate curve is the only thing the ease changes, so a plain trapezoid over
 * the shaped samples is exact for the model.
 */
export function integrateRate(table: SpeedRampTable, from: number, to: number, steps = 32): number {
  if (!(to > from)) return 0;
  const safeSteps = Math.max(1, Math.min(256, Math.round(steps)));
  const span = to - from;
  const left = rateAt(table, from);
  const right = rateAt(table, to);
  if (left === right) return left * span;
  let total = 0;
  let previousRate = left;
  for (let step = 1; step <= safeSteps; step += 1) {
    // Sample just inside the span: landing exactly on a shared boundary would
    // hand the sample to the next segment and miss the left ramp point's ease.
    const fraction = step / safeSteps;
    const rate = rateAt(table, from + span * Math.min(1 - EPS, fraction));
    total += ((previousRate + rate) / 2) * (span / safeSteps);
    previousRate = rate;
  }
  return total;
}

/** Ease curves used to shape the rate between two ramp points. */
function easeCurve(ease: string | undefined, t: number): number {
  const x = clamp(t, 0, 1);
  switch (ease) {
    case 'hold':
      return 0;
    case 'easeIn':
      return x * x;
    case 'easeOut':
      return 1 - (1 - x) * (1 - x);
    case 'easeInOut':
      return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x);
    case 'spring': {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      return clamp(1 - Math.exp(-6 * x) * Math.cos(9 * x), 0, 1);
    }
    default:
      return x;
  }
}

/**
 * Build the cumulative source-offset table for a ramp. Point times are clamped
 * to >= 0 and sorted; duplicate times keep the last rate.
 */
export function buildSpeedRampTable(points: SpeedRamp | null | undefined): SpeedRampTable {
  const key = rampSignature(points);
  if (key) {
    const cached = rampCache.get(key);
    if (cached) return cached;
  }
  const table = computeSpeedRampTable(points);
  if (key) {
    rampCache.set(key, table);
    if (rampCache.size > RAMP_CACHE_LIMIT) {
      const oldest = rampCache.keys().next().value;
      if (typeof oldest === 'string') rampCache.delete(oldest);
    }
  }
  return table;
}

/** Stable cache key for a ramp (also handy in tests). */
export function rampSignature(points: SpeedRamp | null | undefined): string | null {
  const list = points?.points;
  if (!list || list.length === 0) return null;
  return list
    .map((point) => `${Math.round((point?.t ?? 0) * 1e6)}:${Math.round((point?.v ?? 0) * 1e6)}:${point?.ease ?? ''}`)
    .join('|');
}

const RAMP_CACHE_LIMIT = 64;
const rampCache = new Map<string, SpeedRampTable>();

/** Drop the ramp table cache (tests, and hosts that reload a project). */
export function clearSpeedRampCache(): void {
  rampCache.clear();
}

function computeSpeedRampTable(points: SpeedRamp | null | undefined): SpeedRampTable {
  const list = points?.points ?? [];
  const cleaned: { t: number; v: number; ease?: string }[] = [];
  for (const point of list) {
    if (!point || !Number.isFinite(point.t) || !Number.isFinite(point.v)) continue;
    cleaned.push({ t: Math.max(0, point.t), v: point.v, ease: point.ease });
  }
  cleaned.sort((a, b) => a.t - b.t);
  const times: number[] = [];
  const rates: number[] = [];
  const eases: (string | undefined)[] = [];
  const offsets: number[] = [];
  for (const point of cleaned) {
    if (times.length > 0 && Math.abs(times[times.length - 1] - point.t) <= EPS) {
      rates[rates.length - 1] = point.v;
      eases[eases.length - 1] = point.ease;
      continue;
    }
    times.push(point.t);
    rates.push(point.v);
    eases.push(point.ease);
  }
  let accumulated = 0;
  offsets.push(0);
  for (let index = 1; index < times.length; index += 1) {
    accumulated += integrateRate({ times, rates, eases, offsets: [] }, times[index - 1], times[index]);
    offsets.push(accumulated);
  }
  return { times, offsets, rates, eases };
}

/**
 * Map a timeline time to a source time for one clip.
 *
 * @param clip          the clip (uses `in`, `start`, `speed`, `speedRamp`)
 * @param timelineTime  absolute timeline seconds (may sit outside the clip)
 */
export function clipSourceTime(clip: Clip, timelineTime: number): number {
  const local = Number.isFinite(timelineTime) ? timelineTime - clip.start : 0;
  const base = Number.isFinite(clip.in) ? Math.max(0, clip.in) : 0;
  const constantSpeed = Number.isFinite(clip.speed) && clip.speed !== 0 ? clip.speed : 1;
  if (!clip.speedRamp?.points?.length) {
    return base + local * constantSpeed;
  }
  const table = buildSpeedRampTable(clip.speedRamp);
  if (table.times.length === 0) {
    return base + local * constantSpeed;
  }
  return base + sampleRamp(table, local);
}

function sampleRamp(table: SpeedRampTable, local: number): number {
  const times = table.times;
  if (times.length === 0) return local;
  if (local <= times[0]) {
    // Before the first point the first rate continues backwards.
    return (local - times[0]) * table.rates[0];
  }
  const lastIndex = times.length - 1;
  if (local >= times[lastIndex]) {
    return table.offsets[lastIndex] + (local - times[lastIndex]) * table.rates[lastIndex];
  }
  for (let index = 0; index < lastIndex; index += 1) {
    const left = times[index];
    const right = times[index + 1];
    // Strictly inside the segment, matching `rateAt`: at a shared boundary the
    // later segment owns the time.
    if (local < right - EPS) {
      const span = right - left;
      if (span <= EPS) return table.offsets[index + 1];
      // A `hold` segment keeps the offset at its left point: the source time
      // does not advance inside it.
      if (table.eases[index] === 'hold') return table.offsets[index];
      return table.offsets[index] + integrateRate(table, left, local);
    }
  }
  return table.offsets[lastIndex];
}

/** Source time for a clip that ignores the ramp but honours `speed` keyframes. */
export function clipSourceTimeWithKeyframes(clip: Clip, timelineTime: number): number {
  const local = timelineTime - clip.start;
  const hasSpeedKeys = (clip.keyframes?.speed?.length ?? 0) > 0;
  if (!clip.speedRamp?.points?.length && hasSpeedKeys) {
    const keyed = sampleKeyframes(clip.keyframes?.speed, local);
    if (keyed !== undefined) return clip.in + local * keyed;
  }
  return clipSourceTime(clip, timelineTime);
}
