/**
 * Studio-grade motion primitives shared by the templates and the render path.
 *
 * Every function is pure and deterministic. It encodes the house animation
 * language: springs with a small overshoot for hero entrances, decelerating
 * settles for support elements, 50-100 ms stagger between children (total
 * under 500 ms), accelerating exits at 65-75% of the entrance, layered
 * parallax depth, soft shadows, a subtle vignette, word-level caption pops,
 * and scene cuts that land on detected audio beats.
 */
import type { Clip, Project, Track, Transition } from '../core/types';
import { getSourceSize } from '../core/render/geometry';
import { clamp, clamp01, ease, hash01, lerp } from './anim';
import { solveSpring } from './sceneDsl/spring';
import type { MotionSize } from './types';

// ---------------------------------------------------------------------------
// entrances, stagger, settles, exits
// ---------------------------------------------------------------------------

export interface SpringEnterOptions {
  stiffness?: number;
  damping?: number;
  mass?: number;
}

/**
 * The house motion tokens — one table that captions, titles and panels all read.
 *
 * Durations follow the motion-design duration table (card enter 200-350 ms,
 * dramatic reveal 600-1200 ms) and the "Premium" personality: the big surfaces
 * (plates, panels, full-bleed media) carry no visible bounce, while the hero
 * type keeps a small spring overshoot for follow-through. Exits run at 70% of
 * their entrance so the entrance always owns the moment.
 */
export interface MotionTokens {
  hero: { duration: number; stiffness: number; damping: number };
  panel: { duration: number; stiffness: number; damping: number };
  support: { duration: number };
  micro: { duration: number };
  exitRatio: number;
  exit: number;
  anticipation: number;
  stagger: { micro: number; standard: number; dramatic: number };
  staggerBudget: number;
  rest: number;
  captionPop: { duration: number; stiffness: number; damping: number; amount: number };
}

export const MOTION: MotionTokens = {
  /** display type: the one element the eye is meant to land on */
  hero: { duration: 0.42, stiffness: 300, damping: 22 },
  /** large surfaces — plate, card, panel, full-bleed subject (no cheap bounce) */
  panel: { duration: 0.46, stiffness: 260, damping: 28 },
  /** supporting copy, eyebrows, roles, rules */
  support: { duration: 0.26 },
  /** micro marks: index numbers, ticks, hairlines */
  micro: { duration: 0.18 },
  /** exits are 65-75% of the entrance */
  exitRatio: 0.7,
  /** default exit length when a caller does not derive it from an entrance */
  exit: 0.3,
  /** raise-to-target in the same direction before travelling (Disney anticipation) */
  anticipation: 0.1,
  /** stagger presets, seconds between children */
  stagger: { micro: 0.03, standard: 0.07, dramatic: 0.12 },
  /** no group may spread its starts wider than this */
  staggerBudget: 0.5,
  /** stillness after a group settles before the next beat starts */
  rest: 0.12,
  /** word-level caption pop: a 4-5% overshoot, never a bounce */
  captionPop: { duration: 0.24, stiffness: 320, damping: 26, amount: 0.05 },
};

/** Hero entrance: 0 -> 1 with a controlled small overshoot, then settles. */
export function springEnter(
  time: number,
  delay = 0,
  duration = MOTION.hero.duration,
  options: SpringEnterOptions = {},
): number {
  const p = clamp01((time - delay) / Math.max(0.001, duration));
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const value = solveSpring(p, {
    stiffness: options.stiffness ?? MOTION.hero.stiffness,
    damping: options.damping ?? MOTION.hero.damping,
    mass: options.mass ?? 1,
    from: 0,
    to: 1,
  });
  return Math.abs(value - 1) < 0.002 ? 1 : value;
}

/**
 * Big-surface entrance: spring-damped but critically so, the way a heavy plate
 * lands. Deliberately near-zero overshoot — a bouncing panel reads cheap.
 */
export function panelEnter(time: number, delay = 0, duration = MOTION.panel.duration): number {
  return springEnter(time, delay, duration, {
    stiffness: MOTION.panel.stiffness,
    damping: MOTION.panel.damping,
  });
}

/** Support entrance: fast decelerate, no bounce (cubic-bezier 0.16, 1, 0.3, 1 feel). */
export function settleEnter(time: number, delay = 0, duration = MOTION.support.duration): number {
  const p = clamp01((time - delay) / Math.max(0.001, duration));
  return 1 - Math.pow(1 - p, 4);
}

/** Micro entrance: same decelerate family, shorter, so small marks snap in. */
export function microEnter(time: number, delay = 0): number {
  return settleEnter(time, delay, MOTION.micro.duration);
}

/**
 * Anticipation curve for the first slice of an entrance: 0 at the start, dips
 * negative just before the element travels, back to 0 by 45% of the move.
 * Returns 0..-1; multiply by a distance and add it to the travel offset.
 */
export function anticipation(progress: number): number {
  const p = clamp01(progress);
  if (p <= 0 || p >= 0.45) return 0;
  const u = p / 0.45;
  // A shallow, rounded dip (~55% of the budget): enough to read as a wind-up,
  // never enough to look like the element twitched the wrong way.
  return -0.55 * Math.sin(Math.PI * u);
}

/**
 * Pixel offset an element still owes its final position, including the small
 * anticipation dip that precedes the travel. `progress` is the raw 0..1 time
 * ratio and `enter` the eased 0..1(+overshoot) value for the same instant.
 */
export function entranceOffset(
  progress: number,
  enter: number,
  distance: number,
  options: { anticipation?: number } = {},
): number {
  const travel = 1 - enter;
  // Never cross the target: the wind-up may only eat travel that is still
  // ahead of the element at this instant, so it reads as a held breath rather
  // than a twitch the wrong way. `travel` refers to the final eased position,
  // which is why the dip is capped against the whole start-to-target span.
  const dip = Math.min(-anticipation(progress), Math.max(0, 1 - enter));
  return Math.max(0, travel + (options.anticipation ?? MOTION.anticipation) * dip) * distance;
}

/** Deliberate exit: starts at `duration - exitDuration`, accelerates out to 1. */
export function exitAccelerate(
  time: number,
  duration: number,
  exitDuration = MOTION.exit,
): number {
  const span = Math.max(0.001, Math.min(exitDuration, duration * 0.45));
  const start = Math.max(0, duration - span);
  const p = clamp01((time - start) / span);
  return p * p * p;
}

/**
 * Exit length derived from the matching entrance, so the pair always reads as
 * one gesture: an entrance that takes 460 ms exits in about 320 ms.
 */
export function exitDurationFor(enterDuration: number): number {
  return clamp(enterDuration * MOTION.exitRatio, 0.16, 0.45);
}

export type ChoreoPreset = 'sequential' | 'reverse' | 'center-out' | 'wave';

/**
 * Delay in seconds for child `index` of `count`, using one of the choreography
 * stagger patterns. The spread is always capped at `MOTION.staggerBudget` so a
 * group never dribbles in for longer than half a second.
 */
export function staggerDelay(
  index: number,
  count: number,
  stepMs = 70,
  preset: ChoreoPreset = 'sequential',
): number {
  const safeCount = Math.max(1, count);
  const rank =
    preset === 'reverse'
      ? safeCount - 1 - clamp(index, 0, safeCount - 1)
      : preset === 'center-out'
        ? Math.abs(clamp(index, 0, safeCount - 1) - (safeCount - 1) / 2)
        : clamp(index, 0, safeCount - 1);
  // A wave keeps reading order but lets each child drift 25% around its slot.
  const jitter = preset === 'wave' ? 0.75 + 0.5 * hash01(index + 1) : 1;
  const budgetMs = MOTION.staggerBudget * 1000;
  const step = Math.min(Math.max(0, stepMs) * jitter, budgetMs / Math.max(1, safeCount - 1));
  return (Math.max(0, rank) * step) / 1000;
}

export interface ChildEnterOptions {
  stepMs?: number;
  duration?: number;
  /** hero children spring; everything else decelerates with no bounce */
  hero?: boolean;
  baseDelay?: number;
  preset?: ChoreoPreset;
}

/** Progress of a staggered child: spring for the hero, settle for the rest. */
export function childEnter(
  time: number,
  index: number,
  count: number,
  options: ChildEnterOptions = {},
): number {
  const delay =
    (options.baseDelay ?? 0) + staggerDelay(index, count, options.stepMs ?? 70, options.preset);
  const duration = options.duration ?? (options.hero ? MOTION.hero.duration : MOTION.support.duration);
  return options.hero
    ? springEnter(time, delay, duration)
    : settleEnter(time, delay, duration);
}

/** Scale an overshooting 0..1 spring value into a 1 -> 0.88 pop. */
export function popScale(progress: number, from = 0.88): number {
  return from + (1 - from) * progress;
}

/** Interpolate a value along a spring curve (allows exceed 1 for overshoot). */
export function springValue(progress: number, from: number, to: number): number {
  return lerp(from, to, progress);
}

// ---------------------------------------------------------------------------
// depth: soft shadow, parallax layers, vignette
// ---------------------------------------------------------------------------

/** Draw with a soft canvas shadow, restoring every shadow property afterwards. */
export function withSoftShadow(
  ctx: CanvasRenderingContext2D,
  options: { blur: number; offsetY: number; color?: string; alpha?: number },
  draw: () => void,
): void {
  ctx.save();
  try {
    ctx.shadowColor = options.color ?? `rgba(0, 0, 0, ${clamp01(options.alpha ?? 0.55)})`;
    ctx.shadowBlur = Math.max(0, options.blur);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = options.offsetY;
    draw();
  } finally {
    ctx.restore();
  }
}

/**
 * Cheap soft shadow for large plates: a stack of translucent offset rectangles
 * with growing inset. Avoids expensive per-frame blur filters on a slow laptop.
 */
export function drawSoftPlateShadow(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
  radius: number,
  options: { spread?: number; offsetY?: number; alpha?: number; layers?: number; color?: string } = {},
): void {
  // One translucent offset plate is much cheaper than blur/stacked paths and
  // keeps the frame cost flat on a slow laptop. It is still a *rounded* plate:
  // a square shadow under a rounded card shows four hard corners poking out
  // from behind the fill, which is the giveaway the eye catches first.
  const spread = Math.max(0, options.spread ?? 10);
  const offsetY = options.offsetY ?? spread * 0.6;
  const alpha = options.alpha ?? 0.16;
  const color = options.color ?? '#000000';
  ctx.save();
  try {
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * alpha);
    ctx.fillStyle = color;
    roundRectPath(
      ctx,
      {
        x: rect.x - spread,
        y: rect.y + offsetY - spread,
        width: rect.width + spread * 2,
        height: rect.height + spread * 2,
      },
      Math.max(0, radius + spread),
    );
    ctx.fill();
  } finally {
    ctx.restore();
  }
}

/** Rounded-corner path helper shared by the studio templates. */
export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
  ctx.beginPath();
  ctx.moveTo(rect.x + r, rect.y);
  ctx.lineTo(rect.x + rect.width - r, rect.y);
  ctx.arcTo(rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + r, r);
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height - r);
  ctx.arcTo(rect.x + rect.width, rect.y + rect.height, rect.x + rect.width - r, rect.y + rect.height, r);
  ctx.lineTo(rect.x + r, rect.y + rect.height);
  ctx.arcTo(rect.x, rect.y + rect.height, rect.x, rect.y + rect.height - r, r);
  ctx.lineTo(rect.x, rect.y + r);
  ctx.arcTo(rect.x, rect.y, rect.x + r, rect.y, r);
  ctx.closePath();
}

/** Layered rounded soft shadow: cheap depth without a per-frame blur filter. */
export function drawRoundedShadow(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
  radius: number,
  options: { spread?: number; offsetY?: number; alpha?: number; layers?: number; color?: string } = {},
): void {
  const spread = Math.max(0, options.spread ?? 14);
  const offsetY = options.offsetY ?? spread * 0.7;
  const alpha = clamp01(options.alpha ?? 0.32);
  const layers = Math.max(1, Math.min(5, Math.floor(options.layers ?? 3)));
  const color = options.color ?? '#000000';
  ctx.save();
  try {
    ctx.fillStyle = color;
    for (let layer = layers; layer >= 1; layer -= 1) {
      const grow = (spread * layer) / layers;
      ctx.globalAlpha = alpha / (layer + 1);
      roundRectPath(
        ctx,
        {
          x: rect.x - grow,
          y: rect.y - grow * 0.5 + offsetY * (0.6 + 0.4 * (layer / layers)),
          width: rect.width + grow * 2,
          height: rect.height + grow * 1.5,
        },
        radius + grow,
      );
      ctx.fill();
    }
  } finally {
    ctx.restore();
  }
}

/** Cover-fit media into a rounded rectangle, with zoom and crop offset. */
export function drawCoverMedia(
  ctx: CanvasRenderingContext2D,
  media: CanvasImageSource,
  rect: { x: number; y: number; width: number; height: number },
  radius: number,
  options: { zoom?: number; offsetX?: number; offsetY?: number } = {},
): void {
  let sourceWidth = 1920;
  let sourceHeight = 1080;
  try {
    const source = getSourceSize(media);
    if (source.width > 0 && source.height > 0) {
      sourceWidth = source.width;
      sourceHeight = source.height;
    }
  } catch {
    // keep the default 16:9 source box
  }
  const zoom = options.zoom ?? 1;
  const fit = Math.max(rect.width / sourceWidth, rect.height / sourceHeight) * zoom;
  const width = sourceWidth * fit;
  const height = sourceHeight * fit;
  ctx.save();
  try {
    roundRectPath(ctx, rect, radius);
    ctx.clip();
    ctx.drawImage(
      media,
      rect.x + (rect.width - width) / 2 + (options.offsetX ?? 0),
      rect.y + (rect.height - height) / 2 + (options.offsetY ?? 0),
      width,
      height,
    );
  } finally {
    ctx.restore();
  }
}

/** Add alpha to a hex colour for tinted plates. */
export function withColorAlpha(color: string, alpha: number): string {
  return withAlpha(color, alpha);
}

export interface ParallaxOptions {
  /** warm dark backdrop colours, back to front */
  background?: [string, string];
  accent?: string;
  /** overall travel in px over the clip; layers move at different fractions */
  distance?: number;
  /** 0..1 progress across the scene (time / duration) */
  progress?: number;
  /** motion strength multiplier (0 disables motion, for stills) */
  intensity?: number;
}

/**
 * 3-layer depth backdrop: a base gradient, a slow drifting accent glow, and a
 * faster grid/hairline layer. Each layer moves at a different speed (0.3x,
 * 0.65x, 1.15x) so the frame reads as layered space instead of a flat card.
 * Draw in top-left canvas coordinates.
 */
export function drawDepthBackdrop(
  ctx: CanvasRenderingContext2D,
  size: MotionSize,
  options: ParallaxOptions = {},
): void {
  const width = Math.max(1, size.width);
  const height = Math.max(1, size.height);
  const colours = options.background ?? ['#1c1917', '#0b0a09'];
  const accent = options.accent ?? '#ff6a1a';
  const progress = clamp01(options.progress ?? 0);
  const intensity = clamp(options.intensity ?? 1, 0, 1.5);
  const distance = (options.distance ?? Math.min(width, height) * 0.09) * intensity;

  ctx.save();
  try {
    // layer 1 (back, 0.3x): vertical gradient
    const base = cachedGradient(ctx, `depth-base:${width}x${height}:${colours[0]}:${colours[1]}`, () => {
      const gradient = ctx.createLinearGradient(0, 0, width * 0.35, height);
      gradient.addColorStop(0, colours[0]);
      gradient.addColorStop(1, colours[1]);
      return gradient;
    });
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);

    // layer 2 (mid, 0.6x): soft accent glow drifting across the frame
    const glow = cachedGradient(ctx, `depth-glow:${width}x${height}:${accent}`, () => {
      const gradient = ctx.createRadialGradient(
        width * 0.4,
        height * 0.3,
        0,
        width * 0.4,
        height * 0.35,
        Math.max(width, height) * 0.72,
      );
      gradient.addColorStop(0, withAlpha(accent, 0.22));
      gradient.addColorStop(0.55, withAlpha(accent, 0.06));
      gradient.addColorStop(1, withAlpha(accent, 0));
      return gradient;
    });
    ctx.fillStyle = glow;
    ctx.fillRect(-width * 0.2 + (progress - 0.5) * distance * 0.6, 0, width * 1.4, height);

    // layer 3 (front, ~1.1x): a very faint drifting texture.
    //
    // This used to be a full-frame graph-paper grid. At any real size the line
    // spacing is visible in the black margins and reads as a wireframe mock-up,
    // which is the opposite of a finished studio frame. What is left is a
    // sparse set of vertical hairlines at roughly a third of the old density,
    // one-tenth of the old opacity, and clipped to the upper third where the
    // glow already lives — enough to keep the parallax layer moving without
    // ever resolving into visible squares.
    ctx.save();
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * 0.03);
    ctx.strokeStyle = '#f3ede4';
    ctx.lineWidth = Math.max(1, Math.min(width, height) / 900);
    const offset = ((progress - 0.5) * distance * 1.1) % Math.max(1, width * 0.3);
    const step = Math.max(64, width * 0.24);
    ctx.beginPath();
    for (let x = -step + offset; x < width + step; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + height * 0.12, height * 0.66);
    }
    ctx.stroke();
    ctx.restore();
  } finally {
    ctx.restore();
  }
}

/** Subtle dark vignette so the subject separates from the background. */
export function drawVignette(
  ctx: CanvasRenderingContext2D,
  size: MotionSize,
  options: { strength?: number; inner?: number; outer?: number; color?: string } = {},
): void {
  const width = Math.max(1, size.width);
  const height = Math.max(1, size.height);
  const strength = clamp01(options.strength ?? 0.34);
  if (strength <= 0) return;
  const cx = width / 2;
  const cy = height / 2;
  const outer = Math.max(width, height) * (options.outer ?? 0.78);
  const inner = Math.max(1, Math.min(width, height) * (options.inner ?? 0.32));
  const rgb = parseRgb(options.color ?? '#000000');
  ctx.save();
  try {
    const gradient = cachedGradient(
      ctx,
      `vignette:${width}x${height}:${rgb}:${strength}:${inner}:${outer}`,
      () => {
        const value = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
        value.addColorStop(0, `rgba(${rgb}, 0)`);
        value.addColorStop(0.62, `rgba(${rgb}, ${(strength * 0.28).toFixed(3)})`);
        value.addColorStop(1, `rgba(${rgb}, ${(strength * 0.9).toFixed(3)})`);
        return value;
      },
    );
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  } finally {
    ctx.restore();
  }
}

/** Scrim gradient over footage so type stays readable (top-left darkening). */
export function drawScrim(
  ctx: CanvasRenderingContext2D,
  size: MotionSize,
  options: { direction?: 'left' | 'bottom' | 'full'; strength?: number } = {},
): void {
  const width = Math.max(1, size.width);
  const height = Math.max(1, size.height);
  const strength = clamp01(options.strength ?? 0.62);
  const direction = options.direction ?? 'full';
  ctx.save();
  try {
    // One flat scrim band is enough to separate type from footage and costs
    // almost nothing on every frame.
    if (direction === 'left') {
      ctx.fillStyle = `rgba(8, 7, 6, ${(strength * 0.72).toFixed(3)})`;
      ctx.fillRect(0, 0, width * 0.62, height);
    } else if (direction === 'bottom') {
      ctx.fillStyle = `rgba(8, 7, 6, ${(strength * 0.6).toFixed(3)})`;
      ctx.fillRect(0, height * 0.55, width, height * 0.45);
    } else {
      ctx.fillStyle = `rgba(8, 7, 6, ${(strength * 0.4).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }
  } finally {
    ctx.restore();
  }
}

// Canvas gradients are context-bound; build each one once per context/size and
// reuse it, so a 60 fps render does not allocate gradients every frame.
const gradientCache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasGradient>>();

function cachedGradient(
  ctx: CanvasRenderingContext2D,
  key: string,
  create: () => CanvasGradient,
): CanvasGradient {
  let perContext = gradientCache.get(ctx);
  if (!perContext) {
    perContext = new Map();
    gradientCache.set(ctx, perContext);
  }
  const existing = perContext.get(key);
  if (existing) return existing;
  const gradient = create();
  perContext.set(key, gradient);
  return gradient;
}

function parseRgb(color: string): string {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!hex) return '0, 0, 0';
  const value = hex[1];
  return `${parseInt(value.slice(0, 2), 16)}, ${parseInt(value.slice(2, 4), 16)}, ${parseInt(value.slice(4, 6), 16)}`;
}

function withAlpha(color: string, alpha: number): string {
  const a = clamp01(alpha);
  const rgb = parseRgb(color);
  return `rgba(${rgb}, ${a.toFixed(4)})`;
}

// ---------------------------------------------------------------------------
// word-level caption reveal synced to real word anchors
// ---------------------------------------------------------------------------

export interface WordTiming {
  /** word start in seconds relative to the caption cue start */
  start: number;
  text: string;
}

export interface WordRevealState {
  index: number;
  text: string;
  /** true once the word has started */
  revealed: boolean;
  /** true for the word currently being spoken */
  active: boolean;
  /** 0..1 pop scale (overshoots past 1 on the active word) */
  scale: number;
  /** 0..1 opacity: active 1, spoken 0.82, upcoming 0.42 */
  alpha: number;
}

/**
 * Evaluate a word-level reveal at `elapsed` seconds after the cue started.
 * The current word pops with a spring overshoot; spoken words settle slightly
 * dimmer; upcoming words stay dim so the eye lands on the active word.
 */
/**
 * The caption word pop, in seconds since the word started: 0 -> a few percent
 * past 1 -> settles at 0. Shared by templates and the caption renderer so the
 * same word pops identically in both paths.
 */
export function captionPop(elapsedSeconds: number): number {
  const { duration, stiffness, damping, amount } = MOTION.captionPop;
  const p = clamp01(elapsedSeconds / Math.max(0.05, duration));
  if (p <= 0 || p >= 1) return 0;
  const omega0 = Math.sqrt(stiffness);
  const zeta = clamp(damping / (2 * omega0), 0.0001, 0.9999);
  const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
  const t = p * duration;
  const envelope = Math.exp(-zeta * omega0 * t);
  const phase = Math.cos(omegaD * t) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * t);
  return amount * (1 - envelope * phase);
}

export function wordRevealStates(words: readonly WordTiming[], elapsed: number): WordRevealState[] {
  if (words.length === 0) return [];
  let activeIndex = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (elapsed >= words[index].start) activeIndex = index;
  }
  return words.map((word, index) => {
    const local = elapsed - word.start;
    const revealed = local >= 0;
    const active = index === activeIndex;
    // One shared caption-pop curve (same tokens the burned-in caption renderer
    // reads): a small 4-6% overshoot that settles, never an elastic bounce.
    const pop = revealed ? captionPop(local) : 0;
    const scale = active ? 1 + pop : revealed ? 0.98 + 0.02 * clamp01(pop / MOTION.captionPop.amount) : 0.94;
    const alpha = active ? 1 : revealed ? 0.74 : 0.36;
    return { index, text: word.text, revealed, active, scale, alpha };
  });
}

// ---------------------------------------------------------------------------
// beat-synced scene cuts + signature transition
// ---------------------------------------------------------------------------

export const SIGNATURE_TRANSITION_TYPE = 'whip-pan-left' as const;
export const SIGNATURE_TRANSITION_DURATION = 0.42;

export interface BeatCutOptions {
  /** desired scene count; the planner returns at most this many scenes */
  maxScenes?: number;
  /** shortest allowed scene in seconds */
  minSceneDuration?: number;
}

/**
 * Pick scene cut times from detected beat onsets (never a fixed grid).
 *
 * Beats outside the safe head/tail, or too close to the previous chosen cut,
 * are skipped. When beats are missing the result is an empty list so the caller
 * can fall back honestly instead of inventing a tempo.
 */
export function planBeatCuts(beats: readonly number[], duration: number, options: BeatCutOptions = {}): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const maxScenes = Math.max(1, Math.floor(options.maxScenes ?? 4));
  if (maxScenes <= 1) return [];
  const minScene = Math.max(0.2, options.minSceneDuration ?? 0.45);
  const ordered = [...new Set(beats.filter((beat) => Number.isFinite(beat) && beat > 0 && beat < duration))].sort(
    (a, b) => a - b,
  );
  const targetCuts = maxScenes - 1;
  if (ordered.length <= targetCuts) {
    // keep only beats that leave every scene long enough
    const picked: number[] = [];
    let previous = 0;
    for (const beat of ordered) {
      if (beat - previous < minScene || duration - beat < minScene) continue;
      picked.push(beat);
      previous = beat;
    }
    return picked;
  }
  // Choose evenly-indexed beat candidates among valid onsets so every cut
  // still lands on a real beat and the scenes stay balanced.
  const valid = ordered.filter((beat) => beat >= minScene && beat <= duration - minScene);
  const candidates = valid.length >= targetCuts ? valid : ordered;
  const picked: number[] = [];
  let previous = 0;
  for (let index = 0; index < targetCuts; index += 1) {
    const remainingCuts = targetCuts - index - 1;
    const maxBeat = duration - minScene * (remainingCuts + 1);
    const idealIndex = Math.round(((index + 1) * candidates.length) / (targetCuts + 1)) - 1;
    let chosen: number | null = null;
    for (const step of [0, -1, 1, -2, 2, -3, 3]) {
      const beat = candidates[idealIndex + step];
      if (beat === undefined) continue;
      if (beat - previous < minScene || beat > maxBeat) continue;
      chosen = beat;
      break;
    }
    if (chosen === null) continue;
    picked.push(chosen);
    previous = chosen;
  }
  return picked;
}

/**
 * The one signature transition index: only the middle cut wears the whip pan,
 * every other cut stays a hard cut. Returns -1 when there are no cuts.
 */
export function signatureCutIndex(cutCount: number): number {
  if (cutCount <= 0) return -1;
  return Math.floor((cutCount - 1) / 2);
}

/** Transition for one cut: the signature whip pan at a single chosen cut, else a hard cut. */
export function transitionForCut(cutIndex: number, cutCount: number): Transition {
  if (cutIndex === signatureCutIndex(cutCount)) {
    return { type: SIGNATURE_TRANSITION_TYPE, duration: SIGNATURE_TRANSITION_DURATION };
  }
  return { type: 'cut', duration: 0 };
}

/** Snap a clip to a beat cut: returns the cut time nearest `desired` or null. */
export function nearestBeat(desired: number, beats: readonly number[], maxDelta = 0.12): number | null {
  let best: number | null = null;
  let bestDelta = maxDelta;
  for (const beat of beats) {
    const delta = Math.abs(beat - desired);
    if (delta <= bestDelta) {
      best = beat;
      bestDelta = delta;
    }
  }
  return best;
}

/** Helper for callers that want eased progress out of a linear time window. */
export function cubicBezierOut(progress: number): number {
  return ease('easeOut', clamp01(progress));
}

/** True when the project has a beat-cut structure to inspect. */
export function hasBeatSyncedCuts(project: Pick<Project, 'clips'>, beats: readonly number[], tolerance = 0.08): boolean {
  const cuts = new Set<number>();
  for (const clip of project.clips) {
    if (clip.kind === 'video' || clip.kind === 'motion') cuts.add(Math.round(clip.start * 1000) / 1000);
  }
  const starts = [...cuts].filter((time) => time > 0);
  if (starts.length === 0) return false;
  return starts.every((time) => beats.some((beat) => Math.abs(beat - time) <= tolerance));
}

/** Tracks referenced by a project (small helper for tests/tooling). */
export function projectTrack(project: Pick<Project, 'tracks'>, id: string): Track | undefined {
  return project.tracks.find((track) => track.id === id);
}

/** Clips that belong to a project's caption track. */
export function captionClips(project: Pick<Project, 'clips'>): Clip[] {
  return project.clips.filter((clip) => clip.kind === 'caption' && clip.caption);
}
