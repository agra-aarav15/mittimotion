/**
 * Canvas2D drawing kit for motion templates.
 *
 * These helpers define the motion-graphic house style: Bricolage Grotesque for
 * type, JetBrains Mono for technical labels, hairline rules, tracked caps,
 * generous safe margins, flat ink/paper plates, no gradients and no images.
 *
 * All functions are pure: they only read arguments and call ctx. They never
 * keep state, never wait for fonts, and never touch the DOM outside the ctx
 * passed in.
 */
import type { MotionSize } from './types';
import type { Rect, Vec2 } from './anim';
import { clamp, clamp01, lerp, maskReveal, pathDraw, type RevealDirection } from './anim';

export type { Rect, Vec2 } from './anim';

/** App font stack (same families the UI loads via @fontsource-variable). */
export const FONT_UI =
  "'Bricolage Grotesque Variable', 'Bricolage Grotesque', system-ui, sans-serif";
export const FONT_MONO = "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace";

/** Standard safe-area inset (6% of each axis, per the design direction). */
export const SAFE_INSET = 0.06;

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------

export function motionScale(size: MotionSize): number {
  return clamp(Math.min(size.width, size.height) / 1080, 0.25, 4);
}

export interface TypeScale {
  display: number;
  h1: number;
  h2: number;
  title: number;
  lead: number;
  body: number;
  small: number;
  mono: number;
  micro: number;
  hairline: number;
}

/**
 * Type ramp scaled off a 1080px reference, shared across 9:16 / 16:9 / 1:1 so
 * the same template keeps the same optical type size in every export format.
 */
export function typeScale(size: MotionSize): TypeScale {
  const s = motionScale(size);
  return {
    display: 148 * s,
    h1: 104 * s,
    h2: 76 * s,
    title: 58 * s,
    lead: 46 * s,
    body: 34 * s,
    small: 26 * s,
    mono: 22 * s,
    micro: 17 * s,
    hairline: Math.max(1, 1.5 * s),
  };
}

/** The 6% inset safe area. Templates must stay inside this rect. */
export function safeArea(size: MotionSize, inset = SAFE_INSET): Rect {
  const x = size.width * inset;
  const y = size.height * inset;
  return { x, y, width: size.width - x * 2, height: size.height - y * 2 };
}

export function insetRect(rect: Rect, dx: number, dy = dx): Rect {
  return { x: rect.x + dx, y: rect.y + dy, width: rect.width - dx * 2, height: rect.height - dy * 2 };
}

export function centreOf(rect: Rect): Vec2 {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

export function rectFromEdges(left: number, top: number, right: number, bottom: number): Rect {
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export type Anchor =
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'center'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

/** Place a box of `width` x `height` inside `area` at a named anchor. */
export function anchorRect(
  anchor: Anchor,
  area: Rect,
  width: number,
  height: number,
  margin = 0,
): Rect {
  const w = Math.min(width, area.width);
  const h = Math.min(height, area.height);
  const centredX = area.x + (area.width - w) / 2;
  const centredY = area.y + (area.height - h) / 2;
  switch (anchor) {
    case 'top':
      return { x: centredX, y: area.y + margin, width: w, height: h };
    case 'bottom':
      return { x: centredX, y: area.y + area.height - h - margin, width: w, height: h };
    case 'left':
      return { x: area.x + margin, y: centredY, width: w, height: h };
    case 'right':
      return { x: area.x + area.width - w - margin, y: centredY, width: w, height: h };
    case 'center':
      return { x: centredX, y: centredY, width: w, height: h };
    case 'top-left':
      return { x: area.x + margin, y: area.y + margin, width: w, height: h };
    case 'top-right':
      return { x: area.x + area.width - w - margin, y: area.y + margin, width: w, height: h };
    case 'bottom-left':
      return { x: area.x + margin, y: area.y + area.height - h - margin, width: w, height: h };
    case 'bottom-right':
      return { x: area.x + area.width - w - margin, y: area.y + area.height - h - margin, width: w, height: h };
  }
}

export function isPortrait(size: MotionSize): boolean {
  return size.height > size.width;
}

// ---------------------------------------------------------------------------
// colour
// ---------------------------------------------------------------------------

function parseHexColor(color: string): { r: number; g: number; b: number; a: number } | null {
  const match = /^#([0-9a-f]{3,8})$/i.exec(color.trim());
  if (!match) return null;
  const hex = match[1];
  const expand = (value: string): number => parseInt(value.length === 1 ? value + value : value, 16);
  if (hex.length === 3 || hex.length === 4) {
    return { r: expand(hex[0]), g: expand(hex[1]), b: expand(hex[2]), a: hex.length === 4 ? expand(hex[3]) / 255 : 1 };
  }
  if (hex.length === 6 || hex.length === 8) {
    return {
      r: expand(hex.slice(0, 2)),
      g: expand(hex.slice(2, 4)),
      b: expand(hex.slice(4, 6)),
      a: hex.length === 8 ? expand(hex.slice(6, 8)) / 255 : 1,
    };
  }
  return null;
}

/**
 * Apply alpha to a colour. Hex colours are converted to rgba() so overlapping
 * ink plates stay flat (never use canvas globalAlpha for plates that share a
 * background — this keeps compositing explicit and deterministic).
 */
export function withAlpha(color: string, alpha: number): string {
  const a = clamp01(alpha);
  if (a >= 1) return color;
  const rgb = parseHexColor(color);
  if (rgb) return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${Number((a * (rgb.a ?? 1)).toFixed(4))})`;
  const fn = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(color);
  if (fn) return `rgba(${fn[1]}, ${fn[2]}, ${fn[3]}, ${Number(a.toFixed(4))})`;
  const hsl = /^hsla?\(\s*([\d.]+)(?:deg)?[,\s]+([\d.]+)%[,\s]+([\d.]+)%/i.exec(color);
  if (hsl) return `hsla(${hsl[1]}, ${hsl[2]}%, ${hsl[3]}%, ${Number(a.toFixed(4))})`;
  return color;
}

/** Muted variant used for supporting copy (62% of the type colour). */
export function muted(color: string, alpha = 0.62): string {
  return withAlpha(color, alpha);
}

// ---------------------------------------------------------------------------
// type
// ---------------------------------------------------------------------------

export interface FontSpec {
  size: number;
  weight?: number;
  family?: string;
}

export function fontString(font: FontSpec): string {
  return `${Math.round(font.weight ?? 500)} ${Math.max(1, Math.round(font.size * 100) / 100)}px ${
    font.family ?? FONT_UI
  }`;
}

export function setFont(ctx: CanvasRenderingContext2D, font: FontSpec): void {
  ctx.font = fontString(font);
}

export function measureText(ctx: CanvasRenderingContext2D, text: string, font: FontSpec): number {
  if (!text) return 0;
  setFont(ctx, font);
  return ctx.measureText(text).width;
}

/** Width of tracked text (manual letter spacing, supported by every canvas). */
export function trackedWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: FontSpec,
  tracking = 0,
): number {
  if (!text) return 0;
  if (tracking === 0) return measureText(ctx, text, font);
  setFont(ctx, font);
  let width = 0;
  const chars = Array.from(text);
  for (const char of chars) width += ctx.measureText(char).width + tracking;
  return Math.max(0, width - tracking);
}

export interface TextOptions extends FontSpec {
  color: string;
  align?: 'left' | 'center' | 'right';
  baseline?: 'alphabetic' | 'top' | 'middle' | 'bottom';
  alpha?: number;
  maxWidth?: number;
}

export function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: TextOptions,
): void {
  if (!text) return;
  ctx.save();
  setFont(ctx, options);
  ctx.fillStyle = options.color;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(options.alpha ?? 1));
  ctx.textAlign = options.align ?? 'left';
  ctx.textBaseline = options.baseline ?? 'alphabetic';
  if (options.maxWidth !== undefined && options.maxWidth > 0) {
    ctx.fillText(text, x, y, options.maxWidth);
  } else {
    ctx.fillText(text, x, y);
  }
  ctx.restore();
}

export interface TrackedTextOptions extends TextOptions {
  /** extra px between characters (negative tightens) */
  tracking?: number;
  uppercase?: boolean;
}

/**
 * Draw text with letter tracking. Used for mono labels and caps eyebrows —
 * the editorial "small type" of the house style.
 */
export function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: TrackedTextOptions,
): number {
  const value = options.uppercase ? text.toUpperCase() : text;
  const tracking = options.tracking ?? 0;
  if (!value) return 0;
  if (tracking === 0) {
    drawText(ctx, value, x, y, options);
    return measureText(ctx, value, options);
  }
  const width = trackedWidth(ctx, value, options, tracking);
  let cursor = x;
  if (options.align === 'center') cursor = x - width / 2;
  else if (options.align === 'right') cursor = x - width;
  const chars = Array.from(value);
  for (let index = 0; index < chars.length; index += 1) {
    drawText(ctx, chars[index], cursor, y, { ...options, align: 'left' });
    cursor += measureText(ctx, chars[index], options) + tracking;
  }
  return width;
}

/** Shorten text with an ellipsis until it fits `maxWidth`. */
export function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: FontSpec,
): string {
  if (!text || maxWidth <= 0) return '';
  if (measureText(ctx, text, font) <= maxWidth) return text;
  let value = text;
  while (value.length > 1 && measureText(ctx, `${value}…`, font) > maxWidth) {
    value = value.slice(0, -1);
  }
  return `${value.trimEnd()}…`;
}

export interface ParagraphOptions {
  maxWidth: number;
  font: FontSpec;
  color: string;
  lineHeight?: number;
  align?: 'left' | 'center' | 'right';
  alpha?: number;
  tracking?: number;
  uppercase?: boolean;
}

export interface TextLayout {
  lines: string[];
  lineHeight: number;
  width: number;
  height: number;
  /** resolved font size the layout was measured at */
  size: number;
}

/** Greedy word wrap. Respects explicit newlines; never splits a word. */
export function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  options: { maxWidth: number; font: FontSpec; lineHeight?: number },
): TextLayout {
  const lineHeight = options.lineHeight ?? options.font.size * 1.12;
  const paragraphs = text.replace(/\r/g, '').split('\n');
  const lines: string[] = [];
  setFont(ctx, options.font);
  for (const paragraph of paragraphs) {
    if (paragraph.trim() === '') {
      lines.push('');
      continue;
    }
    const words = paragraph.split(/\s+/).filter(Boolean);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && ctx.measureText(candidate).width > options.maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  setFont(ctx, options.font);
  let width = 0;
  for (const line of lines) width = Math.max(width, ctx.measureText(line).width);
  return {
    lines,
    lineHeight,
    width,
    height: lines.length * lineHeight,
    size: options.font.size,
  };
}

/**
 * Draw a paragraph with the top edge at (x, y). Returns the layout (height is
 * useful for stacking rules under the block).
 */
export function drawParagraph(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: ParagraphOptions,
): TextLayout {
  const layout = wrapText(ctx, text, options);
  if (layout.lines.length === 0) return layout;
  ctx.save();
  setFont(ctx, options.font);
  ctx.fillStyle = options.color;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(options.alpha ?? 1));
  ctx.textBaseline = 'top';
  ctx.textAlign = options.align ?? 'left';
  const lineText = (line: string): string => (options.uppercase ? line.toUpperCase() : line);
  const lineOptions: TextOptions = {
    size: options.font.size,
    weight: options.font.weight,
    family: options.font.family,
    color: options.color,
    align: options.align ?? 'left',
    baseline: 'top',
    alpha: 1,
    maxWidth: options.maxWidth,
  };
  let cursorY = y;
  for (const line of layout.lines) {
    if (line) drawText(ctx, lineText(line), x, cursorY, lineOptions);
    cursorY += layout.lineHeight;
  }
  ctx.restore();
  return layout;
}

/** Shrink the font until `text` fits `maxWidth` on at most `maxLines` lines. */
export function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  options: {
    maxWidth: number;
    maxLines?: number;
    startSize: number;
    minSize?: number;
    weight?: number;
    family?: string;
    lineHeight?: number;
  },
): TextLayout {
  const maxLines = Math.max(1, options.maxLines ?? 3);
  const minSize = options.minSize ?? 14;
  const lineHeight = options.lineHeight ?? 1.08;
  const font = (size: number): FontSpec => ({
    size,
    weight: options.weight,
    family: options.family,
  });
  let size = options.startSize;
  let layout = wrapText(ctx, text, {
    maxWidth: options.maxWidth,
    font: font(size),
    lineHeight: lineHeight * size,
  });
  while (size > minSize && (layout.lines.length > maxLines || layout.width > options.maxWidth + 0.5)) {
    size = Math.max(minSize, size * 0.94);
    layout = wrapText(ctx, text, {
      maxWidth: options.maxWidth,
      font: font(size),
      lineHeight: lineHeight * size,
    });
  }
  // A greedy wrap balances badly on short display copy: "CUT ON THE BEAT"
  // fills line one and strands "BEAT" on line two, which reads as a typo, not
  // a composition. When the last line is a runt (a single word under 40% of
  // the widest line), tighten the measure so the words redistribute across
  // the lines that already exist. Shrinking the type would only make the same
  // runt smaller, so the size stays put.
  if (layout.lines.length > 1) {
    const widest = layout.width;
    const runt = (candidate: TextLayout): boolean => {
      const last = (candidate.lines[candidate.lines.length - 1] ?? '').trim();
      if (!last || last.split(/\s+/).length !== 1) return false;
      setFont(ctx, font(size));
      return ctx.measureText(last).width < widest * 0.4;
    };
    if (runt(layout)) {
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        const next = wrapText(ctx, text, {
          maxWidth: options.maxWidth * (1 - 0.05 * attempt),
          font: font(size),
          lineHeight: lineHeight * size,
        });
        if (next.lines.length === layout.lines.length && !runt(next)) {
          layout = next;
          break;
        }
      }
    }
  }
  return layout;
}

export interface RevealTextOptions extends ParagraphOptions {
  /** 0..1 */
  progress: number;
  reveal?: 'wipe' | 'rise' | 'fade';
  direction?: RevealDirection;
  stagger?: number;
}

/**
 * Draw a paragraph with an entrance reveal: vertical/horizontal mask wipe, a
 * per-line rise, or a simple fade. Progress 1 draws the finished paragraph.
 */
export function drawRevealParagraph(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: RevealTextOptions,
): TextLayout {
  const progress = clamp01(options.progress);
  const layout = wrapText(ctx, text, options);
  if (layout.lines.length === 0) return layout;
  const reveal = options.reveal ?? 'rise';

  if (reveal === 'wipe') {
    const width = options.maxWidth;
    const rect = {
      x: options.align === 'center' ? x - width / 2 : options.align === 'right' ? x - width : x,
      y,
      width,
      height: layout.height,
    };
    const revealed = maskReveal(progress, rect, { direction: options.direction ?? 'left' });
    clipRect(ctx, revealed, () => {
      drawParagraph(ctx, text, x, y, options);
    });
    return layout;
  }

  if (reveal === 'fade') {
    drawParagraph(ctx, text, x, y, { ...options, alpha: (options.alpha ?? 1) * progress });
    return layout;
  }

  // rise: each line comes up with a stagger, clipped to its own line box
  const staggerAmount = clamp(options.stagger ?? 0.45, 0, 0.9);
  const lineCount = layout.lines.length;
  let cursorY = y;
  for (let index = 0; index < lineCount; index += 1) {
    const rank = lineCount <= 1 ? 0 : index / (lineCount - 1);
    const local = clamp01((progress - rank * staggerAmount) / Math.max(0.1, 1 - staggerAmount));
    const lineRect = {
      x: options.align === 'center' ? x - layout.width / 2 : options.align === 'right' ? x - layout.width : x,
      y: cursorY - layout.lineHeight * 0.15,
      width: Math.max(layout.width, 1),
      height: layout.lineHeight * 1.15,
    };
    clipRect(ctx, lineRect, () => {
      drawParagraph(ctx, layout.lines[index] ?? '', x, cursorY + (1 - local) * layout.lineHeight * 0.45, {
        ...options,
        alpha: (options.alpha ?? 1) * clamp01(local * 1.4),
      });
    });
    cursorY += layout.lineHeight;
  }
  return layout;
}

// ---------------------------------------------------------------------------
// rules + frames
// ---------------------------------------------------------------------------

export interface RuleOptions {
  color: string;
  width?: number;
  alpha?: number;
  dash?: number[];
}

export function drawRule(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  options: RuleOptions,
): void {
  ctx.save();
  ctx.strokeStyle = options.color;
  ctx.lineWidth = options.width ?? 1;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(options.alpha ?? 1));
  ctx.setLineDash(options.dash ?? []);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/** Horizontal rule that wipes in from one side. */
export function drawRuleReveal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  progress: number,
  options: RuleOptions & { from?: 'left' | 'center' | 'right' },
): void {
  const p = clamp01(progress);
  if (p <= 0) return;
  const from = options.from ?? 'left';
  const start = from === 'right' ? x + width * (1 - p) : from === 'center' ? x + (width * (1 - p)) / 2 : x;
  const length = from === 'center' ? width * p : width * p;
  drawRule(ctx, start, y, start + length, y, options);
}

export function drawPlate(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  color: string,
  alpha = 1,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(alpha));
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

/** Run `draw` clipped to `rect` (mask reveals, plate wipes, frame crops). */
export function clipRect(ctx: CanvasRenderingContext2D, rect: Rect, draw: () => void): void {
  if (rect.width <= 0 || rect.height <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  draw();
  ctx.restore();
}

export type BracketCorner = 'tl' | 'tr' | 'bl' | 'br';

/**
 * Corner crop brackets. `progress` draws them on (path-draw), so the frame
 * assembles itself instead of simply fading in.
 */
export function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  options: RuleOptions & { length?: number; corners?: BracketCorner[]; progress?: number },
): void {
  const length = Math.min(options.length ?? 28, rect.width / 2, rect.height / 2);
  const corners = options.corners ?? ['tl', 'tr', 'bl', 'br'];
  const progress = clamp01(options.progress ?? 1);
  const { x, y, width, height } = rect;
  const paths: Record<BracketCorner, Vec2[]> = {
    tl: [
      { x, y: y + length },
      { x, y },
      { x: x + length, y },
    ],
    tr: [
      { x: x + width - length, y },
      { x: x + width, y },
      { x: x + width, y: y + length },
    ],
    bl: [
      { x, y: y + height - length },
      { x, y: y + height },
      { x: x + length, y: y + height },
    ],
    br: [
      { x: x + width - length, y: y + height },
      { x: x + width, y: y + height },
      { x: x + width, y: y + height - length },
    ],
  };
  for (const corner of corners) {
    const trimmed = pathDraw(paths[corner], progress);
    if (trimmed.points.length < 2) continue;
    ctx.save();
    ctx.strokeStyle = options.color;
    ctx.lineWidth = options.width ?? 1;
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(options.alpha ?? 1));
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(trimmed.points[0].x, trimmed.points[0].y);
    for (let index = 1; index < trimmed.points.length; index += 1) {
      ctx.lineTo(trimmed.points[index].x, trimmed.points[index].y);
    }
    ctx.stroke();
    ctx.restore();
  }
}

export interface TickOptions {
  count: number;
  color: string;
  alpha?: number;
  /** longest tick */
  maxLength: number;
  /** shortest tick */
  minLength?: number;
  /** tick spacing; defaults to evenly filling `width` */
  gap?: number;
  seed?: number;
  /** every Nth tick is full length */
  tallEvery?: number;
  width?: number;
}

/**
 * Film-strip style tick rule: deterministic varied tick heights. The rect is
 * the tick band; ticks hang from its bottom edge and grow upwards.
 */
export function drawTicks(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  options: TickOptions,
): void {
  const count = Math.max(1, Math.floor(options.count));
  const gap = options.gap ?? rect.width / count;
  const baseY = rect.y + rect.height;
  const maxLength = options.maxLength;
  const minLength = Math.min(options.minLength ?? maxLength * 0.34, maxLength);
  const tallEvery = Math.max(1, Math.floor(options.tallEvery ?? 5));
  ctx.save();
  ctx.strokeStyle = options.color;
  ctx.lineWidth = options.width ?? 1;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(options.alpha ?? 1));
  for (let index = 0; index < count; index += 1) {
    const t = index / Math.max(1, count - 1);
    const jitter = 0.55 + 0.45 * (0.5 + 0.5 * Math.cos((index + (options.seed ?? 0)) * 1.9));
    const isTall = index % tallEvery === 0;
    const length = isTall ? maxLength : lerp(minLength, maxLength * 0.72, jitter * (1 - Math.abs(t - 0.5) * 0.4));
    const x = rect.x + index * gap;
    ctx.beginPath();
    ctx.moveTo(x, baseY);
    ctx.lineTo(x, baseY - length);
    ctx.stroke();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// draw-on geometry (callouts, highlights, camera marks)
// ---------------------------------------------------------------------------

export interface StrokeOptions {
  color: string;
  width?: number;
  alpha?: number;
  dash?: number[];
}

export interface ArrowOptions extends StrokeOptions {
  headSize?: number;
  /** 0..1 path draw progress */
  progress?: number;
  /** arrowhead alpha, defaults to same as stroke */
  headAlpha?: number;
}

export function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  tip: Vec2,
  angle: number,
  size: number,
  options: StrokeOptions,
): void {
  const spread = Math.PI / 7;
  ctx.save();
  ctx.strokeStyle = options.color;
  ctx.lineWidth = options.width ?? 1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(options.alpha ?? 1));
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(tip.x - Math.cos(angle - spread) * size, tip.y - Math.sin(angle - spread) * size);
  ctx.lineTo(tip.x, tip.y);
  ctx.lineTo(tip.x - Math.cos(angle + spread) * size, tip.y - Math.sin(angle + spread) * size);
  ctx.stroke();
  ctx.restore();
}

/** Draw an open polyline with optional path-draw progress and an arrowhead. */
export function drawArrow(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  options: ArrowOptions,
): void {
  const trimmed = pathDraw(points, clamp01(options.progress ?? 1));
  if (trimmed.points.length >= 2) {
    ctx.save();
    ctx.strokeStyle = options.color;
    ctx.lineWidth = options.width ?? 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(options.alpha ?? 1));
    ctx.setLineDash(options.dash ?? []);
    ctx.beginPath();
    ctx.moveTo(trimmed.points[0].x, trimmed.points[0].y);
    for (let index = 1; index < trimmed.points.length; index += 1) {
      ctx.lineTo(trimmed.points[index].x, trimmed.points[index].y);
    }
    ctx.stroke();
    ctx.restore();
  }
  const tip = trimmed.end;
  const previous = trimmed.points.length >= 2 ? trimmed.points[trimmed.points.length - 2] : null;
  if (previous && (options.progress ?? 1) > 0.02) {
    const angle = Math.atan2(tip.y - previous.y, tip.x - previous.x);
    drawArrowHead(ctx, tip, angle, options.headSize ?? 14, {
      ...options,
      alpha: (options.alpha ?? 1) * (options.headAlpha ?? 1),
    });
  }
}

/** Circle/arc stroke, optionally drawn as a sweeping arc. */
export function drawRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  options: StrokeOptions & { startAngle?: number; endAngle?: number },
): void {
  const start = options.startAngle ?? -Math.PI / 2;
  const end = options.endAngle ?? start + Math.PI * 2;
  if (Math.abs(end - start) < 0.0001) return;
  ctx.save();
  ctx.strokeStyle = options.color;
  ctx.lineWidth = options.width ?? 1;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(options.alpha ?? 1));
  ctx.setLineDash(options.dash ?? []);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, start, end, false);
  ctx.stroke();
  ctx.restore();
}

/** Crosshair ticks around a point (reticle). */
export function drawCrosshair(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  options: StrokeOptions & { size?: number; gap?: number },
): void {
  const size = options.size ?? 22;
  const gap = options.gap ?? 8;
  const segments: [Vec2, Vec2][] = [
    [{ x: cx - gap - size, y: cy }, { x: cx - gap, y: cy }],
    [{ x: cx + gap, y: cy }, { x: cx + gap + size, y: cy }],
    [{ x: cx, y: cy - gap - size }, { x: cx, y: cy - gap }],
    [{ x: cx, y: cy + gap }, { x: cx, y: cy + gap + size }],
  ];
  for (const [from, to] of segments) {
    drawRule(ctx, from.x, from.y, to.x, to.y, options);
  }
}

/** A vertical mono label (rotated -90deg), aligned to a top-left origin. */
export function drawVerticalText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: TrackedTextOptions,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-Math.PI / 2);
  drawTrackedText(ctx, text, 0, 0, { ...options, align: 'left' });
  ctx.restore();
}

/** Small square mark with a mono index (technical editorial detail). */
export function drawIndexMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  options: { size: number; color: string; accent: string; alpha?: number; align?: 'left' | 'right' },
): Rect {
  const box = Math.max(options.size, 1);
  const rect = {
    x: options.align === 'right' ? x - box : x,
    y,
    width: box,
    height: box,
  };
  drawPlate(ctx, rect, options.accent, 0.9);
  ctx.save();
  drawText(ctx, label, rect.x + box / 2, rect.y + box / 2 + box * 0.02, {
    size: box * 0.4,
    weight: 500,
    family: FONT_MONO,
    color: options.color,
    align: 'center',
    baseline: 'middle',
    alpha: options.alpha,
  });
  ctx.restore();
  return rect;
}
