/**
 * Text clip rendering.
 *
 * Layout and drawing are pure functions of the clip and the canvas context.
 * No DOM measurement other than `ctx.measureText`, and letter spacing is
 * implemented manually so the output is identical in every browser (rather
 * than depending on the optional `letterSpacing` canvas property).
 */
import { resolveNumericProp } from '../keyframes';
import { projectScale, type Rect } from './geometry';
import { DEFAULT_TEXT_STYLE } from '../project';
import type { FrameSize } from '../renderer';
import type { Clip, Project, TextStyle } from '../types';

export interface TextLayoutLine {
  text: string;
  width: number;
}

export interface TextLayout {
  lines: TextLayoutLine[];
  fontSizePx: number;
  lineHeightPx: number;
  paddingPx: number;
  letterSpacingPx: number;
  blockWidth: number;
  blockHeight: number;
  font: string;
}

/** Canvas font shorthand for a text style at a pixel size. */
export function buildFont(style: TextStyle, fontSizePx: number, weightOverride?: number): string {
  const weight = weightOverride ?? style.fontWeight;
  const size = Math.max(1, Math.round(fontSizePx * 100) / 100);
  return `${weight} ${size}px ${style.fontFamily}`;
}

function measureLine(ctx: CanvasRenderingContext2D, text: string, letterSpacingPx: number): number {
  if (text.length === 0) return 0;
  const base = ctx.measureText(text).width;
  return base + letterSpacingPx * Math.max(0, text.length - 1);
}

/** Draw text with manual letter spacing (works without canvas letterSpacing). */
export function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacingPx: number,
): void {
  if (text.length === 0) return;
  if (typeof (ctx as any).letterSpacing !== 'undefined') {
    const prev = (ctx as any).letterSpacing;
    (ctx as any).letterSpacing = `${letterSpacingPx}px`;
    ctx.fillText(text, x, y);
    (ctx as any).letterSpacing = prev;
    return;
  }
  if (Math.abs(letterSpacingPx) < 1e-6) {
    ctx.fillText(text, x, y);
    return;
  }
  let cursor = x;
  for (const char of text) {
    ctx.fillText(char, cursor, y);
    cursor += ctx.measureText(char).width + letterSpacingPx;
  }
}

/** Break text into lines that fit `maxWidth`, honouring explicit newlines. */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  letterSpacingPx: number,
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter((word) => word.length > 0);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      if (measureLine(ctx, candidate, letterSpacingPx) <= maxWidth || current.length === 0) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current.length > 0) lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

/** Lay out a text style into lines and total block dimensions. */
export function buildTextLayout(
  ctx: CanvasRenderingContext2D,
  style: TextStyle,
  fontSizePx: number,
  maxWidth: number,
): TextLayout {
  const paddingPx = style.padding * (fontSizePx / Math.max(1, style.fontSize));
  const letterSpacingPx = (style.letterSpacing * fontSizePx) / Math.max(1, style.fontSize);
  const font = buildFont(style, fontSizePx);
  ctx.font = font;
  const raw = style.uppercase ? style.text.toUpperCase() : style.text;
  const lines = wrapText(ctx, raw, Math.max(1, maxWidth - paddingPx * 2), letterSpacingPx).map((line) => ({
    text: line,
    width: measureLine(ctx, line, letterSpacingPx),
  }));
  const lineHeightPx = fontSizePx * Math.max(0.5, style.lineHeight);
  const maxLineWidth = lines.reduce((width, line) => Math.max(width, line.width), 0);
  const blockWidth = Math.min(maxWidth, maxLineWidth + paddingPx * 2);
  const blockHeight = lines.length * lineHeightPx + paddingPx * 2;
  return {
    lines,
    fontSizePx,
    lineHeightPx,
    paddingPx,
    letterSpacingPx,
    blockWidth,
    blockHeight,
    font,
  };
}

export interface TextDrawOptions {
  /** horizontal centre of the text block in output space (default: frame centre) */
  centreX?: number;
  /** vertical centre of the text block in output space */
  centreY?: number;
}

/**
 * Draw a text clip into the frame at a clip-local time.
 * Returns approximate output-space bounds (rotation ignored) for mattes and
 * hit testing; null when the clip has no visible text.
 */
export function drawTextClip(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  localTime: number,
  project: Project,
  size: FrameSize,
): Rect | null {
  const style = clip.text ?? DEFAULT_TEXT_STYLE;
  const raw = style.uppercase ? style.text.toUpperCase() : style.text;
  if (raw.trim().length === 0) return null;

  const scale = projectScale(project, size);
  const fontSizePx = Math.max(
    1,
    resolveNumericProp(clip, 'fontSize', localTime, style.fontSize) * scale,
  );
  const maxWidth = Math.max(1, size.width * 0.82);
  const layout = buildTextLayout(ctx, style, fontSizePx, maxWidth);

  const offsetX = resolveNumericProp(clip, 'x', localTime, clip.transform.x) * scale;
  const offsetY = resolveNumericProp(clip, 'y', localTime, clip.transform.y) * scale;
  const clipScale = resolveNumericProp(clip, 'scale', localTime, clip.transform.scale);
  const rotation = resolveNumericProp(clip, 'rotation', localTime, clip.transform.rotation);

  const centreX = size.width / 2 + offsetX;
  const centreY = size.height / 2 + offsetY;

  ctx.save();
  ctx.translate(centreX, centreY);
  if (rotation !== 0) ctx.rotate((rotation * Math.PI) / 180);
  if (clipScale !== 1) ctx.scale(clipScale, clipScale);
  ctx.font = layout.font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  if (style.background) {
    ctx.fillStyle = style.background;
    ctx.fillRect(-layout.blockWidth / 2, -layout.blockHeight / 2, layout.blockWidth, layout.blockHeight);
  }

  if (style.shadow) {
    const shadowPx = Math.max(1, fontSizePx * 0.12);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = shadowPx;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, fontSizePx * 0.04);
  }

  ctx.fillStyle = style.color;
  const innerWidth = layout.blockWidth - layout.paddingPx * 2;
  layout.lines.forEach((line, index) => {
    let x = -layout.blockWidth / 2 + layout.paddingPx;
    if (style.align === 'center') x = -line.width / 2;
    else if (style.align === 'right') x = -layout.blockWidth / 2 + layout.paddingPx + innerWidth - line.width;
    const y = -layout.blockHeight / 2 + layout.paddingPx + layout.lineHeightPx * (index + 0.5);
    drawSpacedText(ctx, line.text, x, y, layout.letterSpacingPx);
  });

  ctx.restore();

  const boundsWidth = layout.blockWidth * Math.abs(clipScale);
  const boundsHeight = layout.blockHeight * Math.abs(clipScale);
  return {
    x: centreX - boundsWidth / 2,
    y: centreY - boundsHeight / 2,
    width: boundsWidth,
    height: boundsHeight,
  };
}
