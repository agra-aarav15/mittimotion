/**
 * Caption cue rendering & SRT/VTT export.
 *
 * Cue times are absolute timeline seconds (see CaptionCue in types.ts). The
 * renderer only draws cues that are live at the current time, supports
 * multi-line wrapping, a background box, per-word highlighting ('karaoke'),
 * and viral animated presets ('hormozi' and 'bounce').
 */
import type { FrameSize } from '../renderer';
import type { CaptionCue, CaptionStyle, CaptionWord, Clip, Project } from '../types';
import { clamp, clamp01 } from '../util';
import { captionPop, MOTION } from '../../motion/craft';
import { projectScale, type Rect } from './geometry';
// Pure geometry: the AI layer owns the platform chrome table and the caption
// ladder, and the renderer is the only thing that knows the output canvas.
import {
  CAPTION_GAP_PX,
  CAPTION_SIDE_PADDING_PX,
  captionSafeArea,
  chooseCaptionPlacement,
  type PlatformId,
} from '../../ai/captions/safezone';

export const HORMOZI_ACTIVE_SCALE = 1.18;
export const BOUNCE_ACTIVE_SCALE = 1.08;
export const DEFAULT_HORMOZI_HIGHLIGHT = '#ff6a1a';

interface CaptionToken {
  text: string;
  width: number;
  active: boolean;
  /** timeline seconds the word starts / ends (from real word anchors when present) */
  start: number;
  end: number;
  /** sequential index for stagger fallback */
  order: number;
}

/**
 * Damped-spring pop for the active caption word: 1 -> ~1.05 -> 1.
 *
 * Reads the shared `MOTION.captionPop` token so a caption word pops on exactly
 * the curve the subtitle-bar template uses — a small overshoot that settles,
 * not an elastic bounce. `elapsedSec` is time since the word started.
 */
export function wordPopScale(elapsedSec: number, introSec = MOTION.captionPop.duration, amount = MOTION.captionPop.amount): number {
  // Scale the shared overshoot by the caller's requested amplitude so presets
  // stay tunable, but the *shape* is always the one house curve.
  const scaled = amount / MOTION.captionPop.amount;
  return 1 + captionPop(elapsedSec * (MOTION.captionPop.duration / Math.max(0.05, introSec))) * scaled;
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
  const ultra = style.preset === 'hormozi';
  const heavy =
    ultra ||
    style.preset === 'bold' ||
    style.preset === 'boxed' ||
    style.preset === 'karaoke' ||
    style.preset === 'bounce';
  const weight = ultra ? 900 : heavy ? 800 : 600;
  const family = "'Bricolage Grotesque Variable', 'Bricolage Grotesque', system-ui, sans-serif";
  return `${weight} ${Math.max(1, Math.round(fontSizePx * 100) / 100)}px ${family}`;
}

function measure(ctx: CanvasRenderingContext2D, text: string): number {
  return text.length === 0 ? 0 : ctx.measureText(text).width;
}

/**
 * Overshoot bounce scale curve for the 'bounce' caption preset:
 * `0.84 -> 1.04 -> 1.0` over `introSec` seconds from cue start.
 */
export function computeBounceScale(elapsedSec: number, introSec = 0.22): number {
  const duration = Math.max(0.05, introSec);
  const p = clamp01(elapsedSec / duration);
  const peakAt = 0.65;
  if (p < peakAt) {
    const u = p / peakAt;
    const eased = 1 - Math.pow(1 - u, 2);
    return 0.84 + (1.04 - 0.84) * eased;
  }
  const u = (p - peakAt) / (1 - peakAt);
  const eased = u * u * (3 - 2 * u);
  return 1.04 + (1.0 - 1.04) * eased;
}

/** Synthesize even per-word timings across `[cue.start, cue.end]` when absent. */
function resolveCueWords(cue: CaptionCue): CaptionWord[] | null {
  if (cue.words && cue.words.length > 0) return cue.words;
  const parts = cue.text.trim().split(/\s+/).filter((w) => w.length > 0);
  if (parts.length === 0) return null;
  const span = Math.max(0.05, cue.end - cue.start);
  const step = span / parts.length;
  return parts.map((text, index) => ({
    start: cue.start + index * step,
    end: cue.start + (index + 1) * step,
    text,
  }));
}

/** Wrap cue words or plain text into caption lines. */
function buildCaptionLines(
  ctx: CanvasRenderingContext2D,
  cue: CaptionCue,
  style: CaptionStyle,
  _fontSizePx: number,
  maxWidth: number,
  time: number,
): CaptionLine[] {
  const spaceWidth = measure(ctx, ' ');
  const forceUpper = style.uppercase || style.preset === 'hormozi';
  const uppercase = (text: string): string => (forceUpper ? text.toUpperCase() : text);

  // Word-level reveal works from real word anchors for every preset; cues
  // without word timings get a deterministic even split so nothing stalls.
  const words = resolveCueWords(cue);

  const tokens: CaptionToken[] = words
    ? words.map((word, index) => {
        const text = uppercase(word.text);
        return {
          text,
          width: measure(ctx, text),
          active: time >= word.start && time < word.end,
          start: word.start,
          end: word.end,
          order: index,
        };
      })
    : uppercase(cue.text)
        .split(/\s+/)
        .filter((word) => word.length > 0)
        .map((text, index, all) => ({
          text,
          width: measure(ctx, text),
          active: false,
          start: cue.start + ((cue.end - cue.start) * index) / Math.max(1, all.length),
          end: cue.start + ((cue.end - cue.start) * (index + 1)) / Math.max(1, all.length),
          order: index,
        }));

  const lines: CaptionLine[] = [];
  let current: CaptionToken[] = [];
  let currentWidth = 0;
  for (const token of tokens) {
    // Punctuation-only tokens (a lone dash, an ellipsis from a transcript
    // segment) carry no reading weight but do consume a line slot. Drop them
    // rather than let them start a line.
    if (!/\p{L}|\p{N}/u.test(token.text)) continue;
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

  // Orphan guard: a wrapped last line holding one short word ("BEAT" alone
  // under "CUT ON THE") is the most visible wrap flaw in a stacked caption.
  // Pull the preceding word down so the last line carries at least two, as
  // long as the pair still fits the measure.
  if (lines.length > 1) {
    const last = lines[lines.length - 1];
    const prev = lines[lines.length - 2];
    if (last.tokens.length === 1 && prev.tokens.length > 1) {
      const carry = prev.tokens[prev.tokens.length - 1];
      const carriedWidth = carry.width + spaceWidth + last.width;
      if (carriedWidth <= maxWidth) {
        prev.tokens.pop();
        prev.width -= carry.width + spaceWidth;
        last.tokens.unshift(carry);
        last.width = carriedWidth;
      }
    }
  }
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
  maxBlockWidthPx?: number,
): CaptionLayout {
  const fontSizePx = Math.max(1, style.fontSize * scale);
  const paddingPx = fontSizePx * 0.3;
  const lineHeightPx = fontSizePx * (style.preset === 'hormozi' ? 1.26 : 1.18);
  ctx.font = captionFont(style, fontSizePx);
  // A caller that knows the platform chrome can hand in the widest block that
  // still fits; without one the layout is exactly the classic frame-relative one.
  const maxWidth =
    maxBlockWidthPx === undefined
      ? Math.max(1, size.width * 0.9 - paddingPx * 2)
      : Math.max(1, maxBlockWidthPx - paddingPx * 2);
  const lines = buildCaptionLines(ctx, cue, style, fontSizePx, maxWidth, time);
  const maxLineWidth = lines.reduce((width, line) => Math.max(width, line.width), 0);
  const widthCap =
    maxBlockWidthPx === undefined ? size.width * 0.94 : Math.min(maxBlockWidthPx, size.width * 0.94);
  const blockWidth = Math.min(widthCap, maxLineWidth + paddingPx * 2);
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
 * Which platform's chrome a canvas has to dodge, or null when it has none.
 *
 * Vertical exports are shown inside a short-form app: 9:16 (and other portrait
 * ratios) use the Shorts/TikTok family, 4:5 uses the Reels family. Landscape and
 * square canvases keep the classic layout untouched.
 */
export function captionSafePlatformForFrame(size: FrameSize): PlatformId | null {
  if (!(size.width > 0) || !(size.height > 0)) return null;
  if (size.height <= size.width) return null;
  const ratio = size.width / size.height;
  return Math.abs(ratio - 4 / 5) <= 0.02 ? 'reels' : 'shorts';
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const anyCtx = ctx as unknown as {
    roundRect?: (rx: number, ry: number, rw: number, rh: number, rr: number) => void;
    quadraticCurveTo?: (cpx: number, cpy: number, dx: number, dy: number) => void;
    closePath?: () => void;
    fill?: () => void;
  };
  if (typeof anyCtx.roundRect === 'function' && typeof anyCtx.fill === 'function') {
    ctx.beginPath();
    anyCtx.roundRect(x, y, w, h, r);
    anyCtx.fill();
    return;
  }
  if (typeof anyCtx.quadraticCurveTo === 'function' && typeof anyCtx.fill === 'function') {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    anyCtx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    anyCtx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    anyCtx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    anyCtx.quadraticCurveTo(x, y, x + r, y);
    anyCtx.closePath?.();
    anyCtx.fill();
    return;
  }
  ctx.fillRect(x, y, w, h);
}

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fontSizePx: number,
  fillStyle: string,
): void {
  const anyCtx = ctx as unknown as {
    strokeText?: (t: string, sx: number, sy: number) => void;
    lineJoin?: string;
  };
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = Math.max(2, fontSizePx * 0.18);
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = Math.max(1, fontSizePx * 0.08);
  if (typeof anyCtx.strokeText === 'function') {
    ctx.lineWidth = Math.max(2, fontSizePx * 0.13);
    anyCtx.lineJoin = 'round';
    ctx.strokeStyle = '#0a0a0c';
    anyCtx.strokeText(text, x, y);
  }
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = fillStyle;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** Accelerating cue exit curve (`t^2.2`): starts slow, leaves decisively. */
function easeExit(t: number): number {
  return Math.pow(clamp01(t), 2.2);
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
  // Portrait canvases reserve platform chrome, so captions are laid out inside
  // the chrome-free rectangle instead of frame-relative. Landscape and square
  // canvases keep the classic framing (null zone) so their output is unchanged.
  const platform = captionSafePlatformForFrame(size);
  const zone = platform ? captionSafeArea(size, platform) : null;
  const blockWidthCap = zone ? Math.max(1, zone.width - CAPTION_SIDE_PADDING_PX * 2) : undefined;
  // Stack cues upward when several overlap (rare, but deterministic).
  let stackOffset = 0;

  for (const cue of live) {
    const layout = layoutCaptionCue(ctx, cue, style, size, time, scale, blockWidthCap);
    // Centre on the *frame*, not on the safe rect. The safe rect is asymmetric
    // (the right action rail is wider than the left margin), so centring in it
    // shifted every portrait caption ~70 px left of the frame and out of line
    // with frame-centred titles, cards and lower thirds. Frame centring is the
    // studio look; the clamp only engages for a block wide enough to reach the
    // rail, which is the one case where alignment must yield to legibility.
    let left: number;
    if (zone) {
      const minLeft = zone.x;
      const maxLeft = Math.max(minLeft, zone.x + zone.width - layout.blockWidth);
      left = Math.min(Math.max(size.width / 2 - layout.blockWidth / 2, minLeft), maxLeft);
    } else {
      left = size.width / 2 - layout.blockWidth / 2;
    }
    const blockCenterX = left + layout.blockWidth / 2;
    let top: number;
    if (zone && platform) {
      // No subject detection yet, so the ladder falls back to its bottom safe
      // band. That band is the *lowest* a caption may sit: a higher positionY
      // still wins, so the style keeps control above the chrome line.
      const placement = chooseCaptionPlacement({
        frame: size,
        platform,
        captionHeight: Math.max(1, Math.round(layout.blockHeight)),
      });
      const anchor = zone.y + zone.height * style.positionY;
      const bandFloor = placement.rect.y + placement.rect.height;
      if (style.positionY < 0.5) {
        top = Math.max(zone.y + CAPTION_GAP_PX, anchor + stackOffset);
      } else {
        top = Math.min(anchor - layout.blockHeight - stackOffset, bandFloor - layout.blockHeight);
      }
      top = Math.max(zone.y, Math.min(top, zone.y + zone.height - layout.blockHeight));
    } else {
      const anchor = margin + (size.height - margin * 2) * style.positionY;
      if (style.positionY < 0.5) top = anchor + stackOffset;
      else top = anchor - layout.blockHeight - stackOffset;
      top = Math.max(size.height * 0.02, Math.min(top, size.height - layout.blockHeight - size.height * 0.02));
    }

    ctx.save();
    ctx.font = captionFont(style, layout.fontSizePx);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    // Cue exit. A caption that is simply absent on the next frame reads as a
    // dropped frame; a short fade under the same accelerating curve the motion
    // templates use reads as intent. The ramp is deliberately short (a caption
    // must stay legible until the words stop) and only applies to held cue
    // boundaries, never to a cue that ends because the clip ends.
    const cueExitDuration = Math.min(0.18, (cue.end - cue.start) * 0.3);
    const cueExit = cueExitDuration > 0
      ? clamp01((time - (cue.end - cueExitDuration)) / cueExitDuration)
      : 0;
    if (cueExit > 0) {
      ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * (1 - easeExit(cueExit)));
      // Drop a hair as it leaves so the plate does not shear off flat.
      ctx.translate(0, easeExit(cueExit) * layout.fontSizePx * 0.18);
    }

    if (style.preset === 'bounce') {
      const bounce = computeBounceScale(time - cue.start);
      const cx = blockCenterX;
      const cy = top + layout.blockHeight / 2;
      ctx.translate(cx, cy);
      ctx.scale(bounce, bounce);
      ctx.translate(-cx, -cy);
    }

    if (style.background) {
      ctx.fillStyle = style.background;
      // Every preset with a plate gets the same soft-cornered shape. A square
      // slab under rounded type is the single cheapest tell of an amateur
      // caption, so the plate radius is part of the house style, not a preset.
      drawRoundedPill(ctx, left, top, layout.blockWidth, layout.blockHeight, layout.fontSizePx * 0.26);
    }

    const highlight = style.highlightColor ?? DEFAULT_HORMOZI_HIGHLIGHT;

    layout.lines.forEach((line, lineIndex) => {
      const y = top + layout.paddingPx + layout.lineHeightPx * (lineIndex + 0.5);
      let x = blockCenterX - line.width / 2;

      line.tokens.forEach((token, tokenIndex) => {
        if (token.text.length > 0) {
          if (style.preset === 'hormozi') {
            if (token.active) {
              const cx = x + token.width / 2;
              const padX = layout.fontSizePx * 0.22;
              const padY = layout.fontSizePx * 0.14;
              const pillW = token.width * HORMOZI_ACTIVE_SCALE + padX * 2;
              const pillH = layout.fontSizePx * HORMOZI_ACTIVE_SCALE + padY * 2;

              ctx.save();
              ctx.fillStyle = highlight;
              drawRoundedPill(
                ctx,
                cx - pillW / 2,
                y - pillH / 2,
                pillW,
                pillH,
                layout.fontSizePx * 0.22,
              );
              ctx.translate(cx, y);
              ctx.scale(HORMOZI_ACTIVE_SCALE, HORMOZI_ACTIVE_SCALE);
              ctx.textAlign = 'center';
              drawOutlinedText(ctx, token.text, 0, 0, layout.fontSizePx, '#ffffff');
              ctx.restore();
            } else {
              drawOutlinedText(ctx, token.text, x, y, layout.fontSizePx, style.color);
            }
          } else if (style.preset === 'bounce') {
            if (token.active) {
              const cx = x + token.width / 2;
              ctx.save();
              ctx.translate(cx, y);
              ctx.scale(BOUNCE_ACTIVE_SCALE, BOUNCE_ACTIVE_SCALE);
              ctx.textAlign = 'center';
              drawOutlinedText(ctx, token.text, 0, 0, layout.fontSizePx, highlight);
              ctx.restore();
            } else {
              drawOutlinedText(ctx, token.text, x, y, layout.fontSizePx, style.color);
            }
          } else {
            // Studio word reveal: the active word pops with an overshoot, spoken
            // words settle at a still-readable weight, and the *next* word or
            // two wait at a dim look-ahead level. The floor used to be 0.55,
            // which left the unspoken tail of a cue reading as a second, ghosted
            // caption under the live one — the most common "why does this look
            // broken" tell. Dropping it to 0.28 helped but still drew the whole
            // remaining cue: a full future line of grey type hung in empty
            // space until it was spoken, which reads as a render bug, not an
            // anticipation. Only words inside a short horizon are drawn at all,
            // so the caption looks like it is being written a word ahead
            // instead of leaking a subtitle nobody has said yet.
            // Bare type has nothing around it to frame a future word, so the horizon
            // is short. Inside a plate the box is the frame: a dim run of upcoming
            // words reads as a caption being written, not as stray grey type in
            // open space, so plated cues keep the full look-ahead.
            const LOOKAHEAD_WINDOW = 0.45;
            const revealed = time >= token.start;
            const lookAhead = !revealed && token.start - time <= LOOKAHEAD_WINDOW;
            const popScale = token.active ? wordPopScale(time - token.start) : 1;
            const aheadAlpha = style.background || lookAhead ? 0.28 : 0;
            // Beyond the horizon the token is neither spoken nor anticipated:
            // draw nothing, but still advance x so later tokens keep their place.
            const alpha = token.active ? 1 : revealed ? 0.86 : aheadAlpha;
            const cx = x + token.width / 2;
            if (alpha > 0) {
              ctx.save();
              try {
                ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * alpha);
                if (popScale !== 1) {
                  ctx.translate(cx, y);
                  ctx.scale(popScale, popScale);
                  ctx.translate(-cx, -y);
                }
                ctx.fillStyle =
                  token.active && style.highlightColor ? style.highlightColor : style.color;
                ctx.fillText(token.text, x, y);
              } finally {
                ctx.restore();
              }
            }
          }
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

// ---------------------------------------------------------------------------
// SRT & WebVTT subtitle exporters
// ---------------------------------------------------------------------------

function formatSubtitleTimestamp(seconds: number, decimalSep: ',' | '.'): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${pad2(hrs)}:${pad2(min)}:${pad2(sec)}${decimalSep}${pad3(ms)}`;
}

function cleanExportCues(cues: CaptionCue[]): CaptionCue[] {
  return cues
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start && c.text.trim().length > 0)
    .slice()
    .sort((a, b) => a.start - b.start);
}

/** Format caption cues into standard SubRip (.srt) text. */
export function formatSrt(cues: CaptionCue[]): string {
  const valid = cleanExportCues(cues);
  if (valid.length === 0) return '';
  return (
    valid
      .map((cue, index) => {
        const start = formatSubtitleTimestamp(cue.start, ',');
        const end = formatSubtitleTimestamp(cue.end, ',');
        return `${index + 1}\n${start} --> ${end}\n${cue.text.trim()}`;
      })
      .join('\n\n') + '\n'
  );
}

/** Format caption cues into standard WebVTT (.vtt) text. */
export function formatVtt(cues: CaptionCue[]): string {
  const valid = cleanExportCues(cues);
  if (valid.length === 0) return 'WEBVTT\n';
  const body = valid
    .map((cue) => {
      const start = formatSubtitleTimestamp(cue.start, '.');
      const end = formatSubtitleTimestamp(cue.end, '.');
      return `${start} --> ${end}\n${cue.text.trim()}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}
