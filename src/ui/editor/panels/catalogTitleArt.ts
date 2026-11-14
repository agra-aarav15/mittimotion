/**
 * Title plate previews: a template's own type style rendered on a dark 16:9
 * plate at the real font-size ratio, with its weight, letter spacing,
 * uppercase, background and shadow.
 */
import { DEFAULT_TEXT_STYLE, type TextStyle } from '@/core/types';
import { PREVIEW_W } from './catalogPreview';

/** Reference output width the catalog's font sizes are authored for. */
const REFERENCE_FRAME_W = 1920;

/** Resolves a catalog text style against the real default text style. */
export function resolveTitleStyle(partial: Partial<TextStyle>): TextStyle {
  return { ...DEFAULT_TEXT_STYLE, ...partial };
}

function wrapLine(ctx: CanvasRenderingContext2D, line: string, maxWidth: number): string[] {
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const out: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(next).width > maxWidth) {
      out.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  out.push(current);
  return out;
}

function drawRounded(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
}

/**
 * Draws a title template on a dark 16:9 plate using the real font-size ratio
 * (PREVIEW_W / 1920), letter spacing, weight, uppercase, background and shadow.
 */
export function drawTitlePreview(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: TextStyle,
  sampleText: string,
): void {
  const plate = ctx.createLinearGradient(0, 0, 0, h);
  plate.addColorStop(0, '#101216');
  plate.addColorStop(0.62, '#191c22');
  plate.addColorStop(1, '#0b0b0d');
  ctx.fillStyle = plate;
  ctx.fillRect(0, 0, w, h);

  const ratio = w / REFERENCE_FRAME_W;
  const size = Math.max(6, style.fontSize * ratio);
  const text = style.uppercase ? sampleText.toUpperCase() : sampleText;
  const rawLines = text.split('\n');
  const padding = Math.max(2, style.padding * ratio);

  ctx.save();
  ctx.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (typeof ctx.letterSpacing === 'string') ctx.letterSpacing = `${style.letterSpacing * ratio}px`;

  const maxWidth = w - padding * 2 - 8;
  const lines = rawLines.flatMap((raw) => wrapLine(ctx, raw, maxWidth));
  const lineHeight = size * (style.lineHeight || 1.1);
  const blockH = lineHeight * lines.length;
  const cx = style.align === 'left' ? w * 0.26 : style.align === 'right' ? w * 0.74 : w / 2;
  const blockTop = h / 2 - blockH / 2 + lineHeight / 2;

  if (style.background) {
    let widest = 0;
    for (const line of lines) widest = Math.max(widest, ctx.measureText(line).width);
    const boxW = Math.min(w - 4, widest + padding * 2);
    ctx.fillStyle = style.background;
    drawRounded(ctx, cx - boxW / 2, blockTop - lineHeight / 2 - padding, boxW, blockH + padding * 2, 3);
  }

  ctx.fillStyle = style.color;
  if (style.shadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
    ctx.shadowBlur = Math.max(2, size * 0.12);
    ctx.shadowOffsetY = Math.max(1, size * 0.04);
  }
  lines.forEach((line, index) => {
    ctx.fillText(line, cx, blockTop + index * lineHeight, maxWidth);
  });
  ctx.restore();
}
