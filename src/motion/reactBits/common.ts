/**
 * Shared deterministic Canvas-2D utilities for React-Bits-inspired motion primitives.
 *
 * Pure and DOM-free: no `Math.random`, no `Date.now`, no browser-only globals.
 * Only uses Canvas2D methods implemented across real browsers, `PixelCanvasContext`,
 * and `createRecordingContext`.
 */
import type { MotionSceneTheme } from '../../core/types';
import { clamp, clamp01, lerp } from '../anim';
import { FONT_MONO, FONT_UI, fitText, measureText as measureTextWidth, withAlpha, type FontSpec } from '../draw';

export interface ReactBitsStage {
  width: number;
  height: number;
  cx: number;
  cy: number;
  safe: number;
}

export const RB_DEFAULT_THEME: MotionSceneTheme = {
  bgPrimary: '#0f0e0d',
  bgSecondary: '#12100e',
  surface: '#1b1816',
  border: '#2e2925',
  textPrimary: '#f3ede4',
  textMuted: '#a89e93',
  accent: '#ff6a1a',
  accentBright: '#f0a077',
  fontDisplay: 'Bricolage Grotesque',
  fontBody: 'Bricolage Grotesque',
  fontMono: 'JetBrains Mono',
};

export function rbNum(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function rbStr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

export function rbText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function rbResolveTheme(theme?: Partial<MotionSceneTheme>): MotionSceneTheme {
  return { ...RB_DEFAULT_THEME, ...(theme ?? {}) };
}

export function rbUnit(stage: ReactBitsStage): number {
  return Math.min(stage.width, stage.height) / 1080;
}

export function rbFontString(size: number, weight: number, family: string): string {
  return `${Math.round(weight)} ${Math.max(1, Math.round(size * 100) / 100)}px ${family}`;
}

export function rbCreateRng(seed: number): () => number {
  let state = (Math.floor(Number.isFinite(seed) ? seed : 1) | 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rbEaseOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

export function rbEaseOutBack(t: number): number {
  const v = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(v - 1, 3) + c1 * Math.pow(v - 1, 2);
}

export function rbRoundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(rbNum(r, 0), Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (radius <= 0.01) {
    ctx.rect(x, y, w, h);
    return;
  }
  const steps = 6;
  const corner = (cx: number, cy: number, start: number): void => {
    for (let index = 0; index <= steps; index += 1) {
      const angle = start + (Math.PI / 2) * (index / steps);
      ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    }
  };
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  corner(x + w - radius, y + radius, -Math.PI / 2);
  ctx.lineTo(x + w, y + h - radius);
  corner(x + w - radius, y + h - radius, 0);
  ctx.lineTo(x + radius, y + h);
  corner(x + radius, y + h - radius, Math.PI / 2);
  ctx.lineTo(x, y + radius);
  corner(x + radius, y + radius, Math.PI);
  ctx.closePath();
}

export function rbFillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  alpha = 1,
): void {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.fillStyle = withAlpha(color, clamp01(alpha));
  rbRoundRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

export function rbStrokeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  lineWidth: number,
  alpha = 1,
): void {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.strokeStyle = withAlpha(color, clamp01(alpha));
  ctx.lineWidth = Math.max(0.5, lineWidth);
  rbRoundRectPath(ctx, x, y, w, h, r);
  ctx.stroke();
  ctx.restore();
}

export function rbFillCircle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha = 1,
): void {
  if (r <= 0) return;
  ctx.save();
  ctx.fillStyle = withAlpha(color, clamp01(alpha));
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function rbFillRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  alpha = 1,
): void {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.fillStyle = withAlpha(color, clamp01(alpha));
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

export function rbStrokeLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth: number,
  alpha = 1,
): void {
  ctx.save();
  ctx.strokeStyle = withAlpha(color, clamp01(alpha));
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

export function rbMeasure(ctx: CanvasRenderingContext2D, value: string, font: FontSpec): number {
  return measureTextWidth(ctx, value, font);
}

export function rbDrawLabel(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  options: {
    size: number;
    weight?: number;
    family?: string;
    color: string;
    align?: 'left' | 'center' | 'right';
    baseline?: 'top' | 'middle' | 'bottom' | 'alphabetic';
    alpha?: number;
    maxWidth?: number;
  },
): void {
  const content =
    options.maxWidth !== undefined && options.maxWidth > 0
      ? fitText(ctx, value, {
          maxWidth: options.maxWidth,
          maxLines: 1,
          startSize: options.size,
          minSize: Math.max(8, options.size * 0.5),
          weight: options.weight,
          family: options.family,
        }).lines[0] ?? ''
      : value;
  if (!content) return;
  ctx.save();
  ctx.font = rbFontString(options.size, options.weight ?? 600, options.family ?? FONT_UI);
  ctx.fillStyle = withAlpha(options.color, clamp01(options.alpha ?? 1));
  ctx.textAlign = options.align ?? 'left';
  ctx.textBaseline = options.baseline ?? 'alphabetic';
  ctx.fillText(content, x, y);
  ctx.restore();
}

export { clamp, clamp01, lerp, FONT_MONO, FONT_UI, withAlpha };
