/**
 * split-screen — meeting/interview layout overlay with 16:9 and 9:16 presets.
 *
 * Top half: an opaque "visual" card (slide, doc page or app screenshot) with a
 * small window chrome, sized from the frame so it fills the top half.
 * Bottom half: left clear for the speaker footage already placed by
 * MittiMotion's stacked-pair clip layout. On the seam: an ink caption pill whose
 * words brighten one by one.
 *
 * The template cannot read timeline media (the `MotionTemplate.draw` contract
 * only receives the canvas, params, time and size), so the visual is a designed
 * mock rather than a live screen capture. The speaker eye line is solved by
 * `splitScreenLayout().speakerVideoTop`, the same `300 - eye_y` rule as the
 * reference `skills/split-screen/build.py`, scaled for the chosen preset. Use
 * that value as the speaker clip's Y offset so the eyes sit `eyeLead` below the
 * seam.
 *
 * Every size lives in `SPLIT_SCREEN_PRESETS`: 16:9 (1920x1080) and 9:16
 * (1080x1920). A size with no fitting preset warns and falls back to 16:9.
 */
import type { MotionInstance } from '../../core/types';
import type { EaseName } from '../types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import type { Rect } from '../anim';
import { clamp, clamp01 } from '../anim';
import {
  drawPlate,
  drawText,
  fitText,
  measureText,
  FONT_MONO,
} from '../draw';
import {
  accentParam,
  booleanParam,
  colorParam,
  DEFAULT_ACCENT,
  DEFAULT_COLOR,
  resolveParams,
  selectParam,
  textParam,
} from '../values';
import { beginFrame, endFrame, motionFrame, stageProgress } from './helpers';
import { getSourceSize } from '../../core/render/geometry';
import { resolveWordAnchor } from '../../ai/wordAnchor';

export const SPLIT_SCREEN_TEMPLATE_ID = 'split-screen';

export type SplitScreenKind = 'slide' | 'doc' | 'screenshot';

export interface SplitScreenPreset {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly seamRatio: number;
  /** inset of the visual card from the frame edge, as fractions of width / half-frame */
  readonly cardInset: { readonly x: number; readonly top: number; readonly bottom: number };
  /**
   * Extra space the card keeps below its body so the seam pill does not cover
   * the last line of text. Subtracted from the card height.
   */
  readonly cardClearance: number;
  readonly cardPadding: number;
  /** caption pill */
  readonly captionHeight: number;
  readonly captionMaxWidth: number;
  /** how far below the seam the speaker dim starts, so it never touches the card */
  readonly speakerScrimInset: number;
  /** distance from the seam to the speaker's eye line */
  readonly eyeLead: number;
  /** source eye position assumed when the caller does not measure one */
  readonly defaultEyeY: number;
}

/**
 * The single source of truth for split-screen geometry.
 *
 * `eyeLead` is stored per preset in that preset's own output pixels: 150 at
 * the 1920x1080 design size. Card and pill geometry are not stored here: they
 * are solved from the frame in `splitScreenLayout`.
 */
export const SPLIT_SCREEN_PRESETS = {
  '16x9': {
    id: '16x9',
    width: 1920,
    height: 1080,
    seamRatio: 0.5,
    cardInset: { x: 0.05, top: 0.16, bottom: 0.16 },
    cardClearance: 0,
    cardPadding: 54,
    captionHeight: 58,
    captionMaxWidth: 1080,
    speakerScrimInset: 44,
    eyeLead: 150,
    defaultEyeY: 346,
  },
  '9x16': {
    id: '9x16',
    width: 1080,
    height: 1920,
    seamRatio: 0.5,
    cardInset: { x: 0.05, top: 0.16, bottom: 0.16 },
    cardClearance: 0,
    cardPadding: 54,
    captionHeight: 58,
    captionMaxWidth: 960,
    speakerScrimInset: 44,
    // the agreed vertical numbers: seam 960, eye line 1044.375. The eye lead is
    // the seam -> eye-line span, 84.375 at this height; the card and pill
    // geometry are solved from the frame above.
    eyeLead: 84.375,
    // the eyes sit 221.625 below the top of the frame, i.e. 1044.375 - 221.625
    // lands the eye line on 822.75. This places a 0.5625-scaled speaker frame
    // (608.6 px tall) wholly inside the window left below the seam.
    defaultEyeY: 221.625,
  },
} as const satisfies Record<string, SplitScreenPreset>;

export type SplitScreenPresetId = keyof typeof SPLIT_SCREEN_PRESETS;

/** How far a preset's aspect may be from the output aspect and still be chosen. */
export const SPLIT_SCREEN_ASPECT_TOLERANCE = 0.02;

function presetFits(size: MotionSize, id: SplitScreenPresetId): boolean {
  const width = Math.max(1, size.width || 0);
  const height = Math.max(1, size.height || 0);
  const preset = SPLIT_SCREEN_PRESETS[id];
  if (preset.height > preset.width !== height > width) return false;
  return Math.abs(width / height - preset.width / preset.height) <= SPLIT_SCREEN_ASPECT_TOLERANCE;
}

/**
 * Pick the preset for an output size: the closest aspect in the same
 * orientation (landscape vs portrait). A size that matches neither 16:9 nor
 * 9:16 logs one warning per size and falls back to 16:9; it never picks
 * silently.
 */
export function splitScreenPresetFor(size: MotionSize): SplitScreenPresetId {
  const width = Math.max(1, size.width || 0);
  const height = Math.max(1, size.height || 0);
  const ratio = width / height;
  const portrait = height > width;
  const ids = Object.keys(SPLIT_SCREEN_PRESETS) as SplitScreenPresetId[];
  let best: SplitScreenPresetId | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const id of ids) {
    const preset = SPLIT_SCREEN_PRESETS[id];
    if (preset.height > preset.width !== portrait) continue;
    const delta = Math.abs(ratio - preset.width / preset.height);
    // 4:3 (1.333) is 0.444 from 16:9: past the tolerance, so it warns
    if (delta <= SPLIT_SCREEN_ASPECT_TOLERANCE) {
      best = id;
      bestDelta = delta;
    }
  }
  if (best) return best;
  warnMissingPreset(width, height);
  return '16x9';
}

/** One warning per missing size, so a 60 fps preview does not flood the log. */
const warnedSizes = new Set<string>();

/** Sizes already reported as lacking a preset (exposed for tests). */
export function splitScreenWarnedSizes(): string[] {
  return [...warnedSizes];
}

/** Forget the once-per-size warnings (tests only). */
export function resetSplitScreenWarnings(): void {
  warnedSizes.clear();
}

function warnMissingPreset(width: number, height: number): void {
  const key = `${width}x${height}`;
  if (warnedSizes.has(key)) return;
  warnedSizes.add(key);
  console.warn(
    `[split-screen] no preset fits ${key} (aspect ${(width / height).toFixed(3)}); ` +
      'falling back to the 16:9 preset. Add one to SPLIT_SCREEN_PRESETS.',
  );
}

export interface SplitScreenLayout {
  presetId: SplitScreenPresetId;
  /** true when the size had no fitting preset and 16:9 was used as a fallback */
  fallback: boolean;
  /** design -> output scale (width / preset.width in landscape, height / preset.height in portrait) */
  scale: number;
  /** height / preset.height: the axis the eye lead is measured on */
  heightScale: number;
  width: number;
  height: number;
  seamY: number;
  /** opaque visual card, solved from the frame below the seam */
  card: Rect;
  /** the bottom window left clear for speaker footage */
  speaker: Rect;
  /** horizontally centred band on the seam that holds the caption pill */
  captionBand: Rect;
  /** y of the speaker's eye line in output pixels */
  eyeLineY: number;
  /** absolute y for the top of the speaker frame, given `eyeY` */
  speakerVideoTop: number;
  /** the eye line expressed 0..1 inside the speaker window */
  eyeLineRatio: number;
}

/**
 * Resolve the split geometry for an output size.
 *
 * The card is solved from the frame (`cardInset` fractions, measured down from
 * the seam) so it fills its own top half without a fixed size, and it always
 * ends above the seam.
 *
 * Eye line: `speakerVideoTop + eyeY === eyeLineY`, i.e. the reference
 * `video_top = eyeAnchor - eye_y` rule with `eyeAnchor = seam + eyeLead`. The
 * sign never flips: a measured eye position below the seam moves the speaker
 * frame down, not up.
 */
export function splitScreenLayout(
  size: MotionSize,
  options: { preset?: SplitScreenPresetId; eyeY?: number } = {},
): SplitScreenLayout {
  const width = Math.max(1, size.width || 0);
  const height = Math.max(1, size.height || 0);
  const fitted = options.preset ?? splitScreenPresetFor(size);
  const preset = SPLIT_SCREEN_PRESETS[fitted];
  const fallback = options.preset === undefined && !presetFits(size, fitted);
  // the preset decides the axis, not the output: a near-4:3 export that falls
  // back to 16:9 still scales like 16:9
  const portrait = preset.height > preset.width;
  // scale the design axis that the preset shares with the output shape: width
  // in landscape, height in portrait. Card and pill geometry use it.
  const scale = clamp(portrait ? height / preset.height : width / preset.width, 0.05, 8);
  const seamY = height * preset.seamRatio;
  const speechHeight = Math.max(1, height - seamY);
  // the eye line and the presumed eye position are both measured on the height
  // axis, so the lead stays proportional at any output size
  const heightScale = height / preset.height;
  const eyeY = options.eyeY ?? preset.defaultEyeY * heightScale;
  const eyeLineY = seamY + preset.eyeLead * heightScale;

  const cardX = preset.cardInset.x * width;
  const cardTop = preset.cardInset.top * seamY;
  const cardBottom = seamY - preset.cardInset.bottom * seamY - preset.cardClearance * scale;
  const cardHeight = Math.max(scale, cardBottom - cardTop);

  return {
    presetId: fitted,
    fallback,
    scale,
    heightScale,
    width,
    height,
    seamY,
    card: {
      x: cardX,
      y: cardTop,
      width: Math.max(1, width - cardX * 2),
      height: cardHeight,
    },
    speaker: { x: 0, y: seamY, width, height: speechHeight },
    captionBand: {
      x: cardX,
      y: seamY - (preset.captionHeight * scale) / 2,
      width: Math.max(1, width - cardX * 2),
      height: preset.captionHeight * scale,
    },
    eyeLineY,
    speakerVideoTop: eyeLineY - eyeY,
    eyeLineRatio: clamp01((eyeLineY - seamY) / speechHeight),
  };
}

// ---------------------------------------------------------------------------
// params
// ---------------------------------------------------------------------------

const PARAMS: MotionParam[] = [
  textParam('headline', 'Visual headline', 'Retention holds at 68%'),
  textParam('body', 'Visual body', 'Week 4 cohort · 1,240 users · +12 pts vs. control'),
  textParam('caption', 'Caption', 'the number that matters'),
  selectParam('kind', 'Visual kind', 'slide', ['slide', 'doc', 'screenshot']),
  textParam('visualAt', 'Visual cue (s or word#N)', 'word#1'),
  textParam('captionAt', 'Caption cue (s or word#N)', 'word#3'),
  booleanParam('scrim', 'Dim speaker window', true),
  booleanParam('guide', 'Show eye line', false),
  colorParam(),
  accentParam(),
];

/** Seconds for a cue that may be a number or a built-in `word#N` anchor. */
function cueTime(value: string, fallback: number): number {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) return Math.max(0, numeric);
  return fallback;
}

/** Comma-separated relative word times; empty when the builder gave none. */
function parseTimes(value: string): number[] {
  if (!value.trim()) return [];
  return value
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((part) => Number.isFinite(part) && part >= 0);
}

// ---------------------------------------------------------------------------
// drawing
// ---------------------------------------------------------------------------

function roundedPath(ctx: CanvasRenderingContext2D, rect: Rect, radius: number): void {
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

function fillRounded(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  radius: number,
  color: string,
  alpha = 1,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(alpha));
  roundedPath(ctx, rect, radius);
  ctx.fill();
  ctx.restore();
}

function drawDot(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, alpha: number): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(alpha));
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(0.5, r), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

interface CardStyle {
  paper: string;
  ink: string;
  /** text colour on the card */
  color: string;
  headline: string;
  body: string;
  scale: number;
}

/** Minimal transcript word shape; `LocalWhisperWord` satisfies it. */
export interface SplitScreenWord {
  start: number;
  word: string;
}

function drawSlideCard(
  ctx: CanvasRenderingContext2D,
  card: Rect,
  style: CardStyle,
  pad: number,
  types: ReturnType<typeof motionFrame>['types'],
): void {
  fillRounded(ctx, card, 14 * style.scale, style.paper, 1);
  // accent spine on the left edge
  drawPlate(ctx, { x: card.x, y: card.y, width: 10 * style.scale, height: card.height }, style.ink, 0.9);
  drawSlideText(ctx, card, style, pad, types);
}

/** The slide's type, drawn over whatever the card is (paper or footage). */
function drawSlideText(
  ctx: CanvasRenderingContext2D,
  card: Rect,
  style: CardStyle,
  pad: number,
  types: ReturnType<typeof motionFrame>['types'],
): void {
  const left = card.x + pad;
  const innerWidth = card.width - pad * 2;
  drawText(ctx, 'SLIDE 04', left, card.y + pad, {
    size: types.micro,
    weight: 500,
    family: FONT_MONO,
    color: style.ink,
    alpha: 0.5,
  });

  const headline = fitText(ctx, style.headline, {
    maxWidth: innerWidth,
    maxLines: 1,
    startSize: types.h2,
    minSize: types.lead,
    weight: 620,
  });
  drawText(ctx, headline.lines[0] ?? style.headline, left, card.y + pad + types.micro * 2.2, {
    size: headline.size,
    weight: 620,
    color: style.color,
    baseline: 'top',
    maxWidth: innerWidth,
  });

  const body = fitText(ctx, style.body, {
    maxWidth: innerWidth,
    maxLines: 2,
    startSize: types.small,
    minSize: types.micro,
    weight: 450,
  });
  let bodyY = card.y + card.height - pad - body.height;
  for (const line of body.lines) {
    drawText(ctx, line, left, bodyY, {
      size: body.size,
      weight: 450,
      color: style.color,
      baseline: 'top',
      alpha: 0.62,
      maxWidth: innerWidth,
    });
    bodyY += body.lineHeight;
  }

  const ruleY = card.y + card.height - pad - body.height - types.small * 0.9;
  drawPlate(ctx, { x: left, y: ruleY, width: innerWidth, height: Math.max(1, style.scale) }, style.ink, 0.18);
  drawText(ctx, '01 / 12', card.x + card.width - pad, card.y + pad, {
    size: types.micro,
    family: FONT_MONO,
    color: style.ink,
    align: 'right',
    alpha: 0.45,
  });
}

function drawDocCard(
  ctx: CanvasRenderingContext2D,
  card: Rect,
  style: CardStyle,
  pad: number,
  types: ReturnType<typeof motionFrame>['types'],
): void {
  // desk
  fillRounded(ctx, card, 14 * style.scale, style.ink, 0.94);
  // the page is ivory, so its text is the accent
  style.color = style.ink;
  const page: Rect = {
    x: card.x + pad * 0.5,
    y: card.y + pad * 0.5,
    width: card.width - pad,
    height: card.height - pad,
  };
  // flat offset sheet, then the page
  fillRounded(ctx, { ...page, x: page.x + 8 * style.scale, y: page.y + 8 * style.scale }, 4 * style.scale, style.paper, 0.18);
  fillRounded(ctx, page, 4 * style.scale, style.paper, 1);
  drawDocText(ctx, card, style, pad, types);
}

/** The brief's type, drawn over whatever the page is (paper or footage). */
function drawDocText(
  ctx: CanvasRenderingContext2D,
  card: Rect,
  style: CardStyle,
  pad: number,
  types: ReturnType<typeof motionFrame>['types'],
): void {
  const page: Rect = {
    x: card.x + pad * 0.5,
    y: card.y + pad * 0.5,
    width: card.width - pad,
    height: card.height - pad,
  };

  const left = page.x + pad * 0.7;
  const innerWidth = page.width - pad * 1.4;
  drawText(ctx, 'BRIEF · V3', left, page.y + pad * 0.55, {
    size: types.micro,
    family: FONT_MONO,
    color: style.color,
    alpha: 0.45,
  });
  drawText(ctx, 'product-notes.docx', page.x + page.width - pad * 0.7, page.y + pad * 0.55, {
    size: types.micro,
    family: FONT_MONO,
    color: style.color,
    align: 'right',
    alpha: 0.35,
  });

  const headline = fitText(ctx, style.headline, {
    maxWidth: innerWidth,
    maxLines: 2,
    startSize: types.title,
    minSize: types.lead,
    weight: 600,
    lineHeight: 1.06,
  });
  let y = page.y + pad * 0.55 + types.micro * 2.4;
  for (const line of headline.lines) {
    drawText(ctx, line, left, y, {
      size: headline.size,
      weight: 600,
      color: style.color,
      baseline: 'top',
      maxWidth: innerWidth,
    });
    y += headline.lineHeight;
  }

  drawPlate(ctx, { x: left, y: y + types.small * 0.6, width: innerWidth * 0.6, height: Math.max(1, style.scale) }, style.color, 0.2);

  const body = fitText(ctx, style.body, {
    maxWidth: innerWidth,
    maxLines: 3,
    startSize: types.small,
    minSize: types.micro,
    weight: 420,
  });
  y += types.small * 1.6;
  for (const line of body.lines) {
    drawText(ctx, line, left, y, {
      size: body.size,
      weight: 420,
      color: style.color,
      baseline: 'top',
      alpha: 0.6,
      maxWidth: innerWidth,
    });
    y += body.lineHeight;
  }
}

function drawScreenshotCard(
  ctx: CanvasRenderingContext2D,
  card: Rect,
  style: CardStyle,
  pad: number,
  types: ReturnType<typeof motionFrame>['types'],
): void {
  fillRounded(ctx, card, 14 * style.scale, style.ink, 1);
  // one colour per fake card, used as the fill for icons and text
  style.color = style.paper;

  const chromeHeight = Math.min(card.height * 0.16, 52 * style.scale);
  const chrome: Rect = { x: card.x, y: card.y, width: card.width, height: chromeHeight };
  drawPlate(ctx, chrome, style.paper, 0.08);
  drawScreenshotChrome(ctx, card, style, pad, types, chromeHeight);
  drawScreenshotText(ctx, card, style, pad, types, chromeHeight);
}

/** Window dots and address: the frame around the footage. */
function drawScreenshotChrome(
  ctx: CanvasRenderingContext2D,
  card: Rect,
  style: CardStyle,
  pad: number,
  types: ReturnType<typeof motionFrame>['types'],
  chromeHeight: number,
): void {
  const dotR = Math.max(2, 5 * style.scale);
  for (let index = 0; index < 3; index += 1) {
    drawDot(ctx, card.x + pad * 0.6 + index * dotR * 3.2, card.y + chromeHeight / 2, dotR, style.paper, 0.4);
  }
  // narrow portrait cards cannot hold the fake address next to the dots
  if (card.width > pad * 12) {
    drawText(ctx, 'mittimotion.app / analytics', card.x + pad * 0.6 + dotR * 12, card.y + chromeHeight / 2, {
      size: types.micro,
      family: FONT_MONO,
      color: style.paper,
      baseline: 'middle',
      alpha: 0.55,
    });
  }
}

/** Sidebar rows, headline, body and trend line over whatever fills the body. */
function drawScreenshotText(
  ctx: CanvasRenderingContext2D,
  card: Rect,
  style: CardStyle,
  pad: number,
  types: ReturnType<typeof motionFrame>['types'],
  chromeHeight: number,
): void {
  const contentTop = card.y + chromeHeight;
  const contentHeight = card.height - chromeHeight;
  const sidebarWidth = card.width * 0.2;
  drawPlate(ctx, { x: card.x, y: contentTop, width: sidebarWidth, height: contentHeight }, style.paper, 0.05);

  // sidebar rows
  for (let index = 0; index < 4; index += 1) {
    const rowY = contentTop + pad * 0.55 + index * types.small * 1.5;
    fillRounded(
      ctx,
      { x: card.x + pad * 0.45, y: rowY, width: sidebarWidth - pad * 0.9, height: types.micro * 0.7 },
      types.micro * 0.35,
      style.paper,
      index === 0 ? 0.45 : 0.18,
    );
  }

  const left = card.x + sidebarWidth + pad * 0.75;
  const innerWidth = card.width - sidebarWidth - pad * 1.75;
  const headline = fitText(ctx, style.headline, {
    maxWidth: innerWidth,
    maxLines: 1,
    startSize: types.title,
    minSize: types.lead,
    weight: 600,
  });
  drawText(ctx, headline.lines[0] ?? style.headline, left, contentTop + pad * 0.6, {
    size: headline.size,
    weight: 600,
    color: style.paper,
    baseline: 'top',
    maxWidth: innerWidth,
  });

  const body = fitText(ctx, style.body, {
    maxWidth: innerWidth,
    maxLines: 1,
    startSize: types.small,
    minSize: types.micro,
    weight: 420,
  });
  drawText(ctx, body.lines[0] ?? style.body, left, contentTop + pad * 0.6 + headline.size * 1.25, {
    size: body.size,
    weight: 420,
    color: style.paper,
    baseline: 'top',
    alpha: 0.55,
    maxWidth: innerWidth,
  });

  // a simple trend line, deterministic points
  const chart: Rect = {
    x: left,
    y: contentTop + contentHeight - pad * 0.9 - types.small,
    width: innerWidth,
    height: types.small,
  };
  const points = [0.1, 0.22, 0.3, 0.42, 0.55, 0.62, 0.78, 0.86, 0.94];
  ctx.save();
  ctx.strokeStyle = style.paper;
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * 0.5);
  ctx.lineWidth = Math.max(1, 2 * style.scale);
  ctx.beginPath();
  points.forEach((point, index) => {
    const x = chart.x + (chart.width * index) / (points.length - 1);
    const y = chart.y + chart.height * (1 - point);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();
}

function drawCaption(
  ctx: CanvasRenderingContext2D,
  frame: ReturnType<typeof motionFrame>,
  layout: SplitScreenLayout,
  caption: string,
  captionTimes: number[],
  cue: number,
  preset: SplitScreenPreset,
): void {
  const { types, style, time } = frame;
  const size = types.body;
  const tracking = types.micro * 0.12;
  const words = caption.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return;

  const pillHeight = Math.max(types.body * 1.7, preset.captionHeight * layout.scale);
  const padX = pillHeight * 0.62;
  const maxTextWidth = (preset.captionMaxWidth * layout.scale) - padX * 2;
  const font = { size, weight: 600, family: FONT_MONO };
  const space = measureText(ctx, ' ', font) + tracking;

  // drop words that do not fit, then measure the run
  const kept: string[] = [];
  let runWidth = 0;
  for (const word of words) {
    const width = measureText(ctx, word.toUpperCase(), font);
    const next = runWidth + (kept.length > 0 ? space : 0) + width;
    if (next > maxTextWidth && kept.length > 0) break;
    kept.push(word);
    runWidth = next;
  }
  const pillWidth = Math.min(maxTextWidth + padX * 2, runWidth + padX * 2);
  const pill: Rect = {
    x: layout.width / 2 - pillWidth / 2,
    y: layout.seamY - pillHeight / 2,
    width: pillWidth,
    height: pillHeight,
  };

  const enter = stageProgress(time, cue, 0.38);
  if (enter <= 0) return;
  ctx.save();
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * enter);
  ctx.translate(0, (1 - enter) * pillHeight * 0.5);

  fillRounded(ctx, pill, pillHeight / 2, style.accent, 0.96);

  // live dot, then the words, each brightening on its own word time
  const dotR = Math.max(1.5, 2.4 * layout.scale);
  drawDot(ctx, pill.x + padX * 0.72, pill.y + pillHeight / 2, dotR, style.color, 0.85);

  let cursor = pill.x + padX;
  kept.forEach((word, index) => {
    const at = captionTimes[index];
    const active = at === undefined ? 1 : clamp01((time - cue - at) / 0.12);
    const alpha = 0.42 + 0.58 * active;
    const text = word.toUpperCase();
    drawText(ctx, text, cursor, pill.y + pillHeight / 2 + size * 0.02, {
      ...font,
      color: style.color,
      baseline: 'middle',
      alpha,
      maxWidth: maxTextWidth,
    });
    cursor += measureText(ctx, text, font) + space;
  });

  ctx.restore();
}

/** True when `media` has pixels the context can actually draw. */
function hasPixels(media: CanvasImageSource | null | undefined, size: { width: number; height: number }): boolean {
  if (!media) return false;
  let width = 0;
  let height = 0;
  try {
    ({ width, height } = getSourceSize(media));
  } catch {
    return false;
  }
  return width > 0 && height > 0 && size.width > 0;
}

/**
 * Cover-fit `media` into `rect`: scale so the source covers the rect, then
 * centre-crop the overflow. The rect's aspect is kept; the source's own aspect is
 * what gets cropped, exactly like a background image set to `object-fit: cover`.
 * With `scale` and `origin` the result is in canvas pixels instead of template
 * units, for `drawImage` on an untransformed context.
 */
function coverRect(
  rect: Rect,
  media: CanvasImageSource,
  scale = 1,
  origin: { x: number; y: number } = { x: 0, y: 0 },
): Rect | null {
  const source = getSourceSize(media);
  const sw = source.width;
  const sh = source.height;
  if (!(sw > 0) || !(sh > 0) || !(rect.width > 0) || !(rect.height > 0)) return null;
  const fit = Math.max(rect.width / sw, rect.height / sh);
  const width = sw * fit;
  const height = sh * fit;
  return {
    x: (rect.x + (rect.width - width) / 2) * scale + origin.x,
    y: (rect.y + (rect.height - height) / 2) * scale + origin.y,
    width: width * scale,
    height: height * scale,
  };
}

/**
 * Output pixels per template unit: the canvas is the output scaled by the
 * backing-store ratio, so this is 1 for a preview canvas and the device ratio
 * for an export canvas that draws the motion over a larger bitmap.
 */
function deviceScale(ctx: CanvasRenderingContext2D, size: MotionSize): number {
  try {
    const width = ctx.canvas?.width ?? 0;
    const scale = width > 0 && size.width > 0 ? width / size.width : 1;
    if (Number.isFinite(scale) && scale > 0) return scale;
  } catch {
    // fall through to the identity assumption
  }
  return 1;
}

/**
 * Footage first, rounded to the card, with the scrim bars on top of it.
 */
function drawMediaCard(
  ctx: CanvasRenderingContext2D,
  card: Rect,
  style: CardStyle,
  media: CanvasImageSource,
  size: MotionSize,
): void {
  // 1. the card's ink plate, so a frame that cannot be drawn still leaves a
  //    readable card instead of a hole
  fillRounded(ctx, card, 14 * style.scale, style.ink, 1);
  // 2. the frame, cover-fitted and rounded to the card
  ctx.save();
  try {
    // templates draw in canvas-local coordinates on a centred context, but
    // `drawImage` places the frame in the canvas's own pixels. Keep only the
    // backing-store scale, at the canvas origin: the template's own translate is
    // the one that centres the card, so the clip and the frame share one space.
    const scale = deviceScale(ctx, size);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    // in canvas pixels the card sits at its own coordinates times the scale
    const deviceCard: Rect = {
      x: card.x * scale,
      y: card.y * scale,
      width: card.width * scale,
      height: card.height * scale,
    };
    roundedPath(ctx, deviceCard, 14 * style.scale * scale);
    ctx.clip();
    const covered = coverRect(deviceCard, media);
    if (covered) {
      ctx.drawImage(media, covered.x, covered.y, covered.width, covered.height);
    }
  } catch {
    // an undrawable frame keeps the plate from step 1
  } finally {
    ctx.restore();
  }
  // 3. type sits on its own ink band, so it stays legible on any frame while the
  //    footage keeps its brightness
  const band: Rect = {
    x: card.x,
    y: card.y + card.height * 0.52,
    width: card.width,
    height: card.height * 0.48,
  };
  ctx.save();
  try {
    roundedPath(ctx, card, 14 * style.scale);
    ctx.clip();
    const shade = ctx.createLinearGradient(0, band.y, 0, band.y + band.height);
    shade.addColorStop(0, 'rgba(26,23,21,0)');
    shade.addColorStop(1, 'rgba(26,23,21,0.92)');
    ctx.fillStyle = shade;
    ctx.fillRect(band.x, band.y, band.width, band.height);
  } catch {
    // no gradient support: fall back to a flat band
    fillRounded(ctx, band, 0, style.ink, 0.8);
  } finally {
    ctx.restore();
  }
}

function draw(
  ctx: CanvasRenderingContext2D,
  instance: MotionInstance,
  localTime: number,
  duration: number,
  size: MotionSize,
  media?: CanvasImageSource | null,
): void {
  // no size to cover-fit into, or a frame without pixels: draw the design card
  if (!hasPixels(media, size)) media = null;
  const frame = motionFrame(instance, localTime, duration, size);
  const p = resolveParams(instance, PARAMS);
  const layout = splitScreenLayout(size);
  const preset = SPLIT_SCREEN_PRESETS[layout.presetId];
  const scale = layout.scale;
  const kind = p.select('kind', ['slide', 'doc', 'screenshot'], 'slide') as SplitScreenKind;
  const scrim = p.bool('scrim', true);
  const guide = p.bool('guide', false);
  const visualAt = cueTime(p.text('visualAt'), 0);
  const captionAt = cueTime(p.text('captionAt'), 0.25);
  const captionTimes = parseTimes(p.text('__captionTimes'));

  beginFrame(ctx, frame);
  // templates draw in canvas-local top-left coordinates
  ctx.translate(-size.width / 2, -size.height / 2);

  const cardStyle: CardStyle = {
    paper: frame.style.color,
    ink: frame.style.accent,
    // the slide card is ivory, so its text is the accent; the dark card kinds
    // overwrite this with the paper colour below.
    color: frame.style.accent,
    headline: p.text('headline'),
    body: p.text('body'),
    scale,
  };
  const pad = preset.cardPadding * scale;

  // speaker window: dim only, the footage itself stays visible
  if (scrim) {
    // card rests clear of the seam; this scrim must not touch it
    drawPlate(
      ctx,
      { ...layout.speaker, y: layout.seamY + preset.speakerScrimInset * scale },
      frame.style.accent,
      0.12,
    );
    drawPlate(ctx, { x: 0, y: layout.seamY, width: layout.width, height: Math.max(1, scale) }, frame.style.color, 0.22);
  }

  if (guide) {
    drawPlate(ctx, { x: 0, y: layout.eyeLineY, width: layout.width, height: Math.max(1, scale) }, frame.style.color, 0.5);
    drawText(ctx, 'EYE LINE', 24 * scale, layout.eyeLineY - 10 * scale, {
      size: frame.types.micro,
      family: FONT_MONO,
      color: frame.style.color,
      alpha: 0.6,
    });
  }

  // visual card, revealed at its cue
  const cardEnter = stageProgress(localTime, visualAt, 0.46);
  if (cardEnter > 0) {
    ctx.save();
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * cardEnter);
    ctx.translate(0, (1 - cardEnter) * 26 * scale);
    if (media) {
      // real footage: cover-fit into the same card rect, then the card's own
      // text layer on top. Without `media` the designed card below is unchanged.
      if (kind === 'doc') {
        cardStyle.color = cardStyle.ink;
        const page = {
          x: layout.card.x + pad * 0.5,
          y: layout.card.y + pad * 0.5,
          width: layout.card.width - pad,
          height: layout.card.height - pad,
        };
        drawMediaCard(ctx, layout.card, cardStyle, media, size);
        fillRounded(ctx, page, 4 * scale, cardStyle.ink, 0.86);
        drawDocText(ctx, layout.card, cardStyle, pad, frame.types);
      } else if (kind === 'screenshot') {
        cardStyle.color = cardStyle.paper;
        drawMediaCard(ctx, layout.card, cardStyle, media, size);
        drawScreenshotChrome(
          ctx,
          layout.card,
          cardStyle,
          pad,
          frame.types,
          Math.min(layout.card.height * 0.16, 52 * scale),
        );
        drawScreenshotText(
          ctx,
          layout.card,
          cardStyle,
          pad,
          frame.types,
          Math.min(layout.card.height * 0.16, 52 * scale),
        );
      } else {
        drawMediaCard(ctx, layout.card, cardStyle, media, size);
        drawSlideText(ctx, layout.card, cardStyle, pad, frame.types);
      }
    } else if (kind === 'slide') drawSlideCard(ctx, layout.card, cardStyle, pad, frame.types);
    else if (kind === 'doc') drawDocCard(ctx, layout.card, cardStyle, pad, frame.types);
    else drawScreenshotCard(ctx, layout.card, cardStyle, pad, frame.types);
    ctx.restore();
  }

  drawCaption(ctx, frame, layout, p.text('caption'), captionTimes, captionAt, preset);

  endFrame(ctx);
}

export const splitScreen: MotionTemplate = {
  id: SPLIT_SCREEN_TEMPLATE_ID,
  name: 'Split Screen',
  category: 'overlay',
  description:
    'Split screen: a slide, document or app-screenshot card on the top half, the speaker left clear below, and an ink caption pill on the seam. Presets for 16:9 and 9:16. Cues accept seconds or word anchors (word#2).',
  defaultDuration: 6,
  minDuration: 1.2,
  maxDuration: 60,
  params: PARAMS,
  draw,
};

// ---------------------------------------------------------------------------
// builder: resolve word anchors into concrete cue times
// ---------------------------------------------------------------------------

export interface SplitScreenBuildOptions {
  headline?: string;
  body?: string;
  caption?: string;
  kind?: SplitScreenKind;
  /** transcript words used to resolve `word#N` and to time caption words */
  words?: readonly SplitScreenWord[];
  /** seconds or `word#N` / `word+0.25` / `word#N+0.25` */
  visualAt?: string | number;
  captionAt?: string | number;
  scrim?: boolean;
  guide?: boolean;
  color?: string;
  accent?: string;
  in?: EaseName;
  out?: EaseName;
}

function anchorSeconds(value: string | number | undefined, words: readonly SplitScreenWord[], fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, value) : fallback;
  const resolved = resolveWordAnchor(value, words);
  return resolved === null ? fallback : resolved;
}

function normaliseWord(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9']/g, '');
}

/**
 * Per-word highlight offsets (relative to the caption cue). Caption words are
 * matched sequentially against the transcript from the cue onwards; unmatched
 * words fall back to an even 0.2 s stagger so the reveal never stalls.
 */
export function captionWordTimes(
  caption: string,
  words: readonly SplitScreenWord[],
  cue: number,
): number[] {
  const captionWords = caption.trim().split(/\s+/).filter(Boolean);
  if (captionWords.length === 0) return [];
  let cursor = words.findIndex((word) => word.start >= cue - 0.001);
  if (cursor < 0) cursor = words.length;
  return captionWords.map((word, index) => {
    const target = normaliseWord(word);
    for (let scan = cursor; scan < words.length; scan += 1) {
      if (normaliseWord(words[scan].word) === target) {
        cursor = scan + 1;
        return Math.max(0, Number((words[scan].start - cue).toFixed(6)));
      }
    }
    return Number((index * 0.2).toFixed(6));
  });
}

/**
 * Build a split-screen instance with word-anchored cue times.
 *
 *   const instance = buildSplitScreenInstance({
 *     headline: 'Retention holds at 68%',
 *     caption: 'the number that matters',
 *     words,                 // LocalWhisperWord[] from the transcript
 *     visualAt: 'word#2',    // card opens on the 2nd word
 *     captionAt: 'number',   // pill lands on the word "number"
 *   });
 */
export function buildSplitScreenInstance(options: SplitScreenBuildOptions = {}): MotionInstance {
  const words = options.words ?? [];
  const caption = options.caption ?? 'the number that matters';
  const visualAt = anchorSeconds(options.visualAt ?? 'word#1', words, 0);
  const captionAt = anchorSeconds(options.captionAt ?? 'word#3', words, 0.25);
  const times = captionWordTimes(caption, words, captionAt);

  const params: Record<string, string | number | boolean> = {
    headline: options.headline ?? 'Retention holds at 68%',
    body: options.body ?? 'Week 4 cohort · 1,240 users · +12 pts vs. control',
    caption,
    kind: options.kind ?? 'slide',
    visualAt,
    captionAt,
    scrim: options.scrim ?? true,
    guide: options.guide ?? false,
    color: options.color ?? DEFAULT_COLOR,
    accent: options.accent ?? DEFAULT_ACCENT,
    __captionTimes: times.join(','),
  };

  return {
    templateId: SPLIT_SCREEN_TEMPLATE_ID,
    params,
    in: options.in ?? 'easeOut',
    out: options.out ?? 'easeIn',
  };
}
