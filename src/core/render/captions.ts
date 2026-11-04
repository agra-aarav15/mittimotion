/**
 * Caption cue rendering.
 *
 * Cue times are absolute timeline seconds (see CaptionCue in types.ts). The
 * renderer only draws cues that are live at the current time, supports
 * multi-line wrapping, a background box and optional per-word highlighting
 * (karaoke / karaoke-adjacent presets).
 */
import type { FrameSize } from '../renderer';
import type { CaptionCue, CaptionStyle, Clip, Project } from '../types';
import { projectScale, type Rect } from './geometry';

interface CaptionToken {
  text: string;
  width: number;
  active: boolean;
}

interface CaptionLine {
  tokens: CaptionToken[];
  width: number;
}

export interface CaptionLayout {
  lines: CaptionLine[];
  fontSizePx: number;
  lineHeightPx: number;
  paddingPx: number;
  spaceWidth: number;
  blockWidth: number;
  blockHeight: number;
}

function captionFont(style: CaptionStyle, fontSizePx: number): string {
  const heavy = style.preset === 'bold' || style.preset === 'boxed' || style.preset === 'karaoke';
  const weight = heavy ? 800 : 600;
  const family = "'Bricolage Grotesque Variable', 'Bricolage Grotesque', system-ui, sans-serif";
  return `${weight} ${Math.max(1, Math.round(fontSizePx * 100) / 100)}px ${family}`;
}

function measure(ctx: CanvasRenderingContext2D, text: string): number {
  return text.length === 0 ? 0 : ctx.measureText(text).width;
}

/** Wrap cue words or plain text into caption lines. */
function buildCaptionLines(
  ctx: CanvasRenderingContext2D,
  cue: CaptionCue,
  style: CaptionStyle,
  fontSizePx: number,
  maxWidth: number,
  time: number,
): CaptionLine[] {
  const spaceWidth = measure(ctx, ' ');
  const uppercase = (text: string): string => (style.uppercase ? text.toUpperCase() : text);

  const words = style.highlightColor && cue.words && cue.words.length > 0 ? cue.words : null;
  const tokens: CaptionToken[] = words
    ? words.map((word) => {
        const text = uppercase(word.text);
        return {
          text,
          width: measure(ctx, text),
          active: time >= word.start && time < word.end,
        };
      })
    : uppercase(cue.text)
        .split(/\s+/)
        .filter((word) => word.length > 0)
        .map((text) => ({ text, width: measure(ctx, text), active: false }));

  const lines: CaptionLine[] = [];
  let current: CaptionToken[] = [];
  let currentWidth = 0;
  for (const token of tokens) {
    const added = current.length === 0 ? token.width : spaceWidth + token.width;
    if (current.length > 0 && currentWidth + added > maxWidth) {
      lines.push({ tokens: current, width: currentWidth });
      current = [token];
      currentWidth = token.width;
    } else {
      current.push(token);
      currentWidth += added;
    }
  }
  if (current.length > 0) lines.push({ tokens: current, width: currentWidth });
  return lines.length > 0 ? lines : [{ tokens: [], width: 0 }];
}

/** Lay out one caption cue. Exported for hit testing / tests. */
export function layoutCaptionCue(
  ctx: CanvasRenderingContext2D,
  cue: CaptionCue,
  style: CaptionStyle,
  size: FrameSize,
  time: number,
  scale = 1,
): CaptionLayout {
  const fontSizePx = Math.max(1, style.fontSize * scale);
  const paddingPx = fontSizePx * 0.3;
  const lineHeightPx = fontSizePx * 1.18;
  ctx.font = captionFont(style, fontSizePx);
  const maxWidth = Math.max(1, size.width * 0.9 - paddingPx * 2);
  const lines = buildCaptionLines(ctx, cue, style, fontSizePx, maxWidth, time);
  const maxLineWidth = lines.reduce((width, line) => Math.max(width, line.width), 0);
  const blockWidth = Math.min(size.width * 0.94, maxLineWidth + paddingPx * 2);
  const blockHeight = lines.length * lineHeightPx + paddingPx * 2;
  return {
    lines,
    fontSizePx,
    lineHeightPx,
    paddingPx,
    spaceWidth: measure(ctx, ' '),
    blockWidth,
    blockHeight,
  };
}

/**
 * Draw every caption cue that is live at `time`.
 * Returns the output-space rects that were painted.
 */
export function drawCaptionClip(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  time: number,
  project: Project,
  size: FrameSize,
): Rect[] {
  const caption = clip.caption;
  if (!caption) return [];
  const style = caption.style;
  const live = caption.cues.filter((cue) => time >= cue.start && time < cue.end);
  if (live.length === 0) return [];

  const scale = projectScale(project, size);
  const margin = size.height * 0.06;
  const rects: Rect[] = [];
  // Stack cues upward when several overlap (rare, but deterministic).
  let stackOffset = 0;

  for (const cue of live) {
    const layout = layoutCaptionCue(ctx, cue, style, size, time, scale);
    const anchor = margin + (size.height - margin * 2) * style.positionY;
    let top: number;
    if (style.positionY < 0.5) top = anchor + stackOffset;
    else top = anchor - layout.blockHeight - stackOffset;
    top = Math.max(size.height * 0.02, Math.min(top, size.height - layout.blockHeight - size.height * 0.02));
    const left = size.width / 2 - layout.blockWidth / 2;

    ctx.save();
    ctx.font = captionFont(style, layout.fontSizePx);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    if (style.background) {
      ctx.fillStyle = style.background;
      ctx.fillRect(left, top, layout.blockWidth, layout.blockHeight);
    }

    layout.lines.forEach((line, lineIndex) => {
      const y = top + layout.paddingPx + layout.lineHeightPx * (lineIndex + 0.5);
      let x = size.width / 2 - line.width / 2;
      line.tokens.forEach((token, tokenIndex) => {
        if (token.text.length > 0) {
          ctx.fillStyle =
            token.active && style.highlightColor ? style.highlightColor : style.color;
          ctx.fillText(token.text, x, y);
        }
        x += token.width + (tokenIndex < line.tokens.length - 1 ? layout.spaceWidth : 0);
      });
    });

    ctx.restore();
    rects.push({ x: left, y: top, width: layout.blockWidth, height: layout.blockHeight });
    stackOffset += layout.blockHeight + layout.fontSizePx * 0.15;
  }

  return rects;
}

/** Bounding rect of several caption blocks. */
export function captionBounds(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}
