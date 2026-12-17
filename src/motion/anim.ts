/**
 * Motion animation primitives.
 *
 * Every function here is a pure function of time / progress: no DOM, no timers,
 * no state, no external assets. Preview and export call the same maths, so the
 * same frame + time always produces the same numbers.
 *
 * Units are seconds unless a function name says otherwise (progress is 0..1).
 */
import type { EaseName } from './types';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Every easing name the contract allows, in a stable order (useful for UI pickers). */
export const EASE_NAMES: readonly EaseName[] = [
  'linear',
  'easeIn',
  'easeOut',
  'easeInOut',
  'spring',
  'hold',
];

// ---------------------------------------------------------------------------
// scalar helpers
// ---------------------------------------------------------------------------

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function lerp(a: number, b: number, progress: number): number {
  return a + (b - a) * progress;
}

export function mapRange(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
): number {
  if (inMax === inMin) return outMin;
  return outMin + ((value - inMin) / (inMax - inMin)) * (outMax - outMin);
}

export function smoothstep(progress: number): number {
  const t = clamp01(progress);
  return t * t * (3 - 2 * t);
}

/**
 * 32-bit integer hash -> deterministic float in [0, 1).
 * Used for film ticks and tiny layout jitter so "random-looking" details are
 * identical in preview and export (never Math.random()).
 */
export function hash01(seed: number): number {
  let x = Math.floor(seed) | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  x |= 0;
  return (x >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// easing
// ---------------------------------------------------------------------------

/** Damped analytic spring: 0 -> 1 with one small overshoot. Deterministic. */
export function spring(progress: number, options: { stiffness?: number; damping?: number } = {}): number {
  const t = clamp01(progress);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const stiffness = options.stiffness ?? 170;
  const damping = options.damping ?? 14;
  const omega0 = Math.sqrt(Math.max(1, stiffness));
  const zeta = clamp(damping / (2 * Math.sqrt(Math.max(1, stiffness))), 0.0001, 0.9999);
  const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
  const envelope = Math.exp(-zeta * omega0 * t);
  return 1 - envelope * (Math.cos(omegaD * t) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * t));
}

/**
 * Ease a normalised progress value.
 * `hold` is a step: it stays 0 until progress reaches 1 (keyframe-hold
 * semantics). Motion templates treat hold in/out as an instant switch — see
 * `lifecycle()`.
 */
export function ease(name: EaseName, progress: number): number {
  const t = clamp01(progress);
  switch (name) {
    case 'linear':
      return t;
    case 'easeIn':
      return t * t * t;
    case 'easeOut': {
      const u = 1 - t;
      return 1 - u * u * u;
    }
    case 'easeInOut':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'spring':
      return spring(t);
    case 'hold':
      return t >= 1 ? 1 : 0;
  }
}

/**
 * Progress of item `index` out of `count`, staggered across `progress`.
 * The last item finishes with the group; items start spread over `spread`.
 */
export function stagger(
  index: number,
  count: number,
  progress: number,
  options: { spread?: number; ease?: EaseName } = {},
): number {
  const spread = clamp(options.spread ?? 0.6, 0, 0.95);
  const total = Math.max(1, Math.floor(count));
  const safeIndex = clamp(Math.floor(index), 0, total - 1);
  const rank = total <= 1 ? 0 : safeIndex / (total - 1);
  const local = clamp01((clamp01(progress) - rank * spread) / (1 - spread));
  return ease(options.ease ?? 'easeOut', local);
}

// ---------------------------------------------------------------------------
// lifecycle: template in/out envelopes
// ---------------------------------------------------------------------------

export interface MotionLifecycle {
  /** 0..1 entrance progress (may overshoot slightly with the spring ease). */
  enter: number;
  /** 0..1 exit progress. */
  exit: number;
  /** Combined visibility multiplier, clamped to 0..1. */
  alpha: number;
  /** seconds the entrance uses */
  enterDuration: number;
  /** seconds the exit uses */
  exitDuration: number;
}

/**
 * Resolve how far in/out a motion graphic is at `localTime` using the
 * instance's declared `in` / `out` easings. The exit starts during the last
 * third of the clip (min 0.14s, max 0.55s) so it always finishes on time.
 *
 * `hold` is special-cased: hold-in = visible immediately, hold-out = gone on
 * the final frame (an instant cut, not a fade).
 */
export function lifecycle(
  instance: { in: EaseName; out: EaseName },
  localTime: number,
  duration: number,
): MotionLifecycle {
  const total = Math.max(duration, 0.0001);
  // Entrance: ~30% of the clip but held inside the duration table so a short
  // caption still gets a readable 140 ms and a hero card never drags past 550.
  const enterDuration = clamp(total * 0.3, 0.14, 0.55);
  // Exit = 70% of that entrance (duration table: exit is 65-75% of entrance) so
  // the pair reads as one gesture rather than two unrelated fades.
  const exitDuration = clamp(enterDuration * 0.7, 0.12, 0.4);
  const time = clamp(localTime, 0, total);

  const enter =
    instance.in === 'hold'
      ? time > 0
        ? 1
        : 0
      : ease(instance.in, clamp01(time / enterDuration));

  const exit =
    instance.out === 'hold'
      ? time >= total
        ? 1
        : 0
      : ease(instance.out, clamp01((time - (total - exitDuration)) / exitDuration));

  return {
    enter,
    exit,
    alpha: clamp01(enter) * (1 - clamp01(exit)),
    enterDuration,
    exitDuration,
  };
}

/** Eased progress of a sub-animation that starts at `delay` seconds. */
export function stage(
  localTime: number,
  delay: number,
  span: number,
  easeName: EaseName = 'easeOut',
): number {
  return ease(easeName, clamp01((localTime - delay) / Math.max(span, 0.0001)));
}

// ---------------------------------------------------------------------------
// type + number reveals
// ---------------------------------------------------------------------------

export interface TypewriterState {
  /** the visible substring */
  text: string;
  visibleChars: number;
  totalChars: number;
  complete: boolean;
  cursorVisible: boolean;
}

/** Reveal text left-to-right. Character-aware (handles surrogate pairs). */
export function typewriter(
  text: string,
  progress: number,
  options: { cursor?: boolean } = {},
): TypewriterState {
  const chars = Array.from(text);
  const visibleChars = clamp(Math.round(clamp01(progress) * chars.length), 0, chars.length);
  const complete = visibleChars >= chars.length;
  return {
    text: chars.slice(0, visibleChars).join(''),
    visibleChars,
    totalChars: chars.length,
    complete,
    cursorVisible: options.cursor !== false && !complete,
  };
}

/** Animated number from `from` to `to`, eased. */
export function counter(
  progress: number,
  options: { from?: number; to: number; decimals?: number; ease?: EaseName },
): number {
  const eased = ease(options.ease ?? 'easeOut', progress);
  const value = lerp(options.from ?? 0, options.to, eased);
  const decimals = clamp(Math.round(options.decimals ?? 0), 0, 6);
  return Number(value.toFixed(decimals));
}

/** Format a number with optional thousands separators. */
export function formatNumber(
  value: number,
  options: { decimals?: number; thousands?: boolean } = {},
): string {
  const decimals = clamp(Math.round(options.decimals ?? 0), 0, 6);
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole, fraction] = fixed.split('.');
  const grouped =
    options.thousands === false ? whole : whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = value < 0 ? '-' : '';
  return fraction ? `${sign}${grouped}.${fraction}` : `${sign}${grouped}`;
}

/** mm:ss:ff timecode (30fps default) for technical editorial labels. */
export function formatTimecode(seconds: number, fps = 30): string {
  const safe = Math.max(0, seconds);
  const totalFrames = Math.round(safe * fps);
  const frames = totalFrames % fps;
  const totalSeconds = Math.floor(totalFrames / fps);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60);
  const pad = (n: number, length = 2): string => String(n).padStart(length, '0');
  return `${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export interface RevealedToken {
  /** the token without its separators */
  text: string;
  /** 0..1 token-local reveal progress */
  progress: number;
  index: number;
  count: number;
}

/**
 * Split text into words / characters / lines and give each token its own
 * staggered reveal progress. Templates choose how to animate each token.
 */
export function textReveal(
  text: string,
  progress: number,
  options: {
    mode?: 'words' | 'characters' | 'lines';
    overlap?: number;
    ease?: EaseName;
  } = {},
): RevealedToken[] {
  const mode = options.mode ?? 'words';
  let tokens: string[];
  if (mode === 'characters') tokens = Array.from(text);
  else if (mode === 'lines') tokens = text.split(/\r?\n/);
  else tokens = text.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) return [];
  const count = tokens.length;
  const spread = clamp(1 - clamp(options.overlap ?? 0.5, 0, 0.95), 0.05, 1);
  return tokens.map((token, index) => {
    const rank = count <= 1 ? 0 : index / (count - 1);
    const local = clamp01((clamp01(progress) - rank * spread * 0.85) / Math.max(0.15, 1 - spread * 0.85));
    return {
      text: token,
      progress: ease(options.ease ?? 'easeOut', local),
      index,
      count,
    };
  });
}

// ---------------------------------------------------------------------------
// paths, masks, camera-ish primitives
// ---------------------------------------------------------------------------

/** Total length of an open polyline. */
export function pathLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    length += Math.hypot(dx, dy);
  }
  return length;
}

export interface PathDrawResult {
  /** trimmed polyline (at least the first point) */
  points: Vec2[];
  /** current tip of the line */
  end: Vec2;
  done: boolean;
}

/** Trim an open polyline to `progress` of its length (path-draw animation). */
export function pathDraw(points: readonly Vec2[], progress: number): PathDrawResult {
  if (points.length === 0) return { points: [], end: { x: 0, y: 0 }, done: true };
  if (points.length === 1) return { points: [points[0]], end: points[0], done: true };
  const total = pathLength(points);
  const target = clamp01(progress) * total;
  if (target <= 0) return { points: [points[0]], end: points[0], done: progress >= 1 };
  const drawn: Vec2[] = [points[0]];
  let travelled = 0;
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1];
    const to = points[i];
    const segment = Math.hypot(to.x - from.x, to.y - from.y);
    if (travelled + segment >= target) {
      const local = segment === 0 ? 0 : (target - travelled) / segment;
      const end = { x: lerp(from.x, to.x, local), y: lerp(from.y, to.y, local) };
      drawn.push(end);
      return { points: drawn, end, done: progress >= 1 };
    }
    drawn.push(to);
    travelled += segment;
  }
  return { points: drawn, end: drawn[drawn.length - 1], done: true };
}

export type RevealDirection = 'left' | 'right' | 'up' | 'down' | 'center';

/**
 * The sub-rectangle revealed by a mask at `progress`. Templates use it with
 * ctx.clip() so type wipes never show half a glyph outside the wipe.
 */
export function maskReveal(
  progress: number,
  rect: Rect,
  options: { direction?: RevealDirection } = {},
): Rect {
  const p = clamp01(progress);
  const direction = options.direction ?? 'up';
  switch (direction) {
    case 'left':
      return { x: rect.x, y: rect.y, width: rect.width * p, height: rect.height };
    case 'right':
      return {
        x: rect.x + rect.width * (1 - p),
        y: rect.y,
        width: rect.width * p,
        height: rect.height,
      };
    case 'up':
      return {
        x: rect.x,
        y: rect.y + rect.height * (1 - p),
        width: rect.width,
        height: rect.height * p,
      };
    case 'down':
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height * p };
    case 'center': {
      const inset = (1 - p) / 2;
      return {
        x: rect.x + rect.width * inset,
        y: rect.y + rect.height * inset,
        width: rect.width * p,
        height: rect.height * p,
      };
    }
  }
}

/** Deterministic camera shake offset (decaying sine mix, no random). */
export function shake(
  time: number,
  options: { amplitude?: number; frequency?: number; seed?: number } = {},
): Vec2 {
  const amplitude = options.amplitude ?? 6;
  const frequency = options.frequency ?? 18;
  const seed = options.seed ?? 0;
  const phase = time * frequency + seed * 12.9898;
  return {
    x: Math.sin(phase * 1.7) * Math.cos(phase * 0.9) * amplitude,
    y: Math.sin(phase * 2.3 + 1.7) * amplitude * 0.7,
  };
}

/**
 * Layer offset for a parallax effect: progress 0..1 sweeps from -distance/2 to
 * +distance/2 multiplied by `depth`. Pass smaller depth to slower layers.
 */
export function parallax(progress: number, depth = 0.2, distance = 120): number {
  return (clamp01(progress) - 0.5) * distance * clamp(depth, 0, 1) * 2;
}

/** Decaying pulse envelope on a beat grid (0..1; 1 on the beat). */
export function pulse(
  time: number,
  options: { bpm?: number; decay?: number; offset?: number } = {},
): number {
  const bpm = clamp(options.bpm ?? 120, 30, 300);
  const period = 60 / bpm;
  const decay = clamp(options.decay ?? 6, 0.5, 30);
  const shifted = time + (options.offset ?? 0);
  const phase = ((shifted % period) + period) % period;
  return Math.exp(-decay * (phase / period));
}

/** 0..1 position inside the current beat. */
export function beatPhase(time: number, bpm = 120, offset = 0): number {
  const period = 60 / clamp(bpm, 30, 300);
  const shifted = time + offset;
  return (((shifted % period) + period) % period) / period;
}
