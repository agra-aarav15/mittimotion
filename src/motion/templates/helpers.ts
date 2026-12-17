/**
 * Composition helpers shared by the motion templates.
 *
 * A `MotionFrame` bundles everything a draw function needs: resolved style,
 * the type ramp, the safe area and the entrance/exit envelope. Templates stay
 * short and readable because all the repetitive lifecycle maths lives here.
 */
import type { MotionInstance } from '../../core/types';
import type { EaseName, MotionSize } from '../types';
import { clamp01, lifecycle, maskReveal, stage, type MotionLifecycle, type Rect } from '../anim';
import { baseStyle, type MotionBaseStyle } from '../values';
import {
  clipRect,
  drawPlate,
  drawText,
  drawTrackedText,
  FONT_MONO,
  motionScale,
  safeArea,
  typeScale,
  type TypeScale,
} from '../draw';

export interface MotionFrame {
  readonly instance: MotionInstance;
  /** seconds from the start of the motion clip */
  readonly time: number;
  readonly duration: number;
  readonly size: MotionSize;
  readonly style: MotionBaseStyle;
  readonly types: TypeScale;
  readonly safe: Rect;
  readonly scale: number;
  readonly life: MotionLifecycle;
}

/** Resolve everything a template needs for one frame. Pure. */
export function motionFrame(
  instance: MotionInstance,
  localTime: number,
  duration: number,
  size: MotionSize,
): MotionFrame {
  return {
    instance,
    time: localTime,
    duration,
    size,
    style: baseStyle(instance),
    types: typeScale(size),
    safe: safeArea(size),
    scale: motionScale(size),
    life: lifecycle(instance, localTime, duration),
  };
}

/** Eased progress of a sub-animation starting `delay` seconds into the clip.
 * Spans are capped at 350 ms so every staged entrance stays inside the
 * motion-design card-entrance ceiling. */
export function stageProgress(
  localTime: number,
  delay: number,
  span: number,
  easeName: EaseName = 'easeOut',
): number {
  return stage(localTime, delay, Math.min(0.35, Math.max(0.001, span)), easeName);
}

export interface EnterOptions {
  /** slide distance while entering (px) */
  x?: number;
  y?: number;
  /** scale reduction at t=0 (0.05 = grows in from 95%) */
  scaleFrom?: number;
  /** extra alpha multiplier */
  alpha?: number;
  anchor?: { x: number; y: number };
}

/**
 * Save the context, apply the clip's shared entrance alpha + transform, and
 * (with `endFrame`) guarantee the context is restored for the compositor.
 * Individual template stages refine this with their own staggered reveals.
 */
export function beginFrame(
  ctx: CanvasRenderingContext2D,
  frame: MotionFrame,
  options: EnterOptions = {},
): void {
  ctx.save();
  const enter = clamp01(frame.life.enter);
  const exit = clamp01(frame.life.exit);
  const alpha = clamp01(frame.life.alpha) * clamp01(options.alpha ?? 1);
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * alpha);

  const dx = (1 - enter) * (options.x ?? 0) - exit * (options.x ?? 0) * 0.35;
  const dy = (1 - enter) * (options.y ?? 0) - exit * (options.y ?? 0) * 0.5;
  if (dx !== 0 || dy !== 0) ctx.translate(dx, dy);

  const scaleFrom = options.scaleFrom ?? 0;
  if (scaleFrom > 0) {
    const anchor = options.anchor ?? { x: frame.size.width / 2, y: frame.size.height / 2 };
    const scale = 1 - (1 - enter) * scaleFrom;
    if (scale > 0.01) {
      ctx.translate(anchor.x, anchor.y);
      ctx.scale(scale, scale);
      ctx.translate(-anchor.x, -anchor.y);
    }
  }
}

export function endFrame(ctx: CanvasRenderingContext2D): void {
  ctx.restore();
}

export interface EyebrowOptions {
  size?: number;
  color?: string;
  alpha?: number;
  tracking?: number;
  align?: 'left' | 'center' | 'right';
  weight?: number;
}

/**
 * Small tracked caps label — the editorial micro type used above headlines.
 * Defaults to mono, +0.16em tracking, 70% alpha of the type colour.
 */
export function drawEyebrow(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  frame: MotionFrame,
  options: EyebrowOptions = {},
): number {
  const size = options.size ?? frame.types.micro;
  return drawTrackedText(ctx, text, x, y, {
    size,
    weight: options.weight ?? 500,
    family: FONT_MONO,
    color: options.color ?? frame.style.color,
    align: options.align ?? 'left',
    alpha: options.alpha ?? 0.72,
    tracking: options.tracking ?? size * 0.16,
    uppercase: true,
  });
}

/** Supporting copy in the UI face (a touch muted). */
export function drawMetaCopy(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  frame: MotionFrame,
  options: { size?: number; color?: string; alpha?: number; align?: 'left' | 'center' | 'right'; weight?: number; baseline?: 'top' | 'alphabetic' | 'middle' | 'bottom' } = {},
): void {
  drawText(ctx, text, x, y, {
    size: options.size ?? frame.types.small,
    weight: options.weight ?? 450,
    color: options.color ?? frame.style.color,
    align: options.align ?? 'left',
    baseline: options.baseline ?? 'alphabetic',
    alpha: options.alpha ?? 0.66,
  });
}

/** A plate that wipes on with a mask (used for lower thirds, CTA buttons). */
export function drawPlateWipe(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  color: string,
  progress: number,
  direction: 'left' | 'right' | 'up' | 'down' = 'left',
  alpha = 1,
): void {
  const p = clamp01(progress);
  if (p <= 0) return;
  const revealed = maskReveal(p, rect, { direction });
  clipRect(ctx, revealed, () => drawPlate(ctx, rect, color, alpha));
}
