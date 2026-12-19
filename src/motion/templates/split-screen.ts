/**
 * split-screen — meeting/interview layout overlay with 16:9 and 9:16 presets.
 *
 * Top half: an opaque "visual" card (slide, doc page or app screenshot) with a
 * small window chrome, sized from the frame so it fills the top half.
 * Bottom half: left clear for the speaker footage already placed by
 * MittiMotion's stacked-pair clip layout. On the seam: an ink caption pill whose
 * words brighten one by one.
 *
 * The speaker eye line is solved by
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
import { clamp, clamp01, smoothstep } from '../anim';
import {
  drawPlate,
  drawText,
  fitText,
  measureText,
  truncateText,
  FONT_MONO,
  FONT_UI,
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
import { beginFrame, endFrame, motionFrame } from './helpers';
import {
  childEnter,
  drawCoverMedia,
  exitAccelerate,
  exitDurationFor,
  MOTION,
  panelEnter,
  springEnter,
} from '../craft';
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

/**
 * The brand warm accent, at full strength.
 *
 * `style.accent` defaults to `DEFAULT_ACCENT` (#1a1715) for every template, so
 * anywhere this template wants *the* accent it has to name it rather than
 * inherit it. Shared with the seam caption bar.
 */
const WARM = '#ff6a1a';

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

/** Seconds for a cue that may be a number or a word anchor. */
function cueTime(value: string, fallback: number, words: readonly SplitScreenWord[]): number {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  const resolved = resolveWordAnchor(trimmed, words);
  return resolved === null ? fallback : Math.max(0, resolved);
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
  /** seconds since the card landed, for staggered child entrances */
  elapsed?: number;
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
  // thin ink edge under the card reads as depth without a per-frame blur
  drawPlate(ctx, { x: card.x, y: card.y + card.height - 2 * style.scale, width: card.width, height: 2 * style.scale }, style.ink, 0.18);
  // subtle top-light sheen over the paper
  ctx.save();
  try {
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * 0.08);
    const sheen = ctx.createLinearGradient(0, card.y, 0, card.y + card.height);
    sheen.addColorStop(0, '#ffffff');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, '#000000');
    ctx.fillStyle = sheen;
    roundRectCompat(ctx, card, 14 * style.scale);
    ctx.fill();
  } finally {
    ctx.restore();
  }
  // accent spine on the left edge
  drawPlate(ctx, { x: card.x, y: card.y, width: 10 * style.scale, height: card.height }, style.ink, 0.9);
  drawSlideText(ctx, card, style, pad, types);
}

function roundRectCompat(ctx: CanvasRenderingContext2D, rect: Rect, radius: number): void {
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
  const elapsed = style.elapsed ?? 1;
  const children = 5;
  const step = MOTION.stagger.standard * 1000;
  const kickerIn = clamp01(childEnter(elapsed, 0, children, { stepMs: step }));
  const headlineIn = clamp01(
    childEnter(elapsed, 1, children, {
      stepMs: step,
      duration: MOTION.hero.duration,
      hero: true,
    }),
  );
  const bodyIn = clamp01(childEnter(elapsed, 2, children, { stepMs: step }));
  const ruleIn = clamp01(
    childEnter(elapsed, 3, children, { stepMs: step, duration: MOTION.micro.duration }),
  );
  const indexIn = clamp01(
    childEnter(elapsed, 4, children, { stepMs: step, duration: MOTION.micro.duration }),
  );
  drawText(ctx, 'SLIDE 04', left, card.y + pad + (1 - kickerIn) * types.micro * 0.6, {
    size: types.micro,
    weight: 500,
    family: FONT_MONO,
    color: style.ink,
    alpha: 0.5 * kickerIn,
  });

  const headline = fitText(ctx, style.headline, {
    maxWidth: innerWidth,
    maxLines: 1,
    startSize: types.h2,
    minSize: types.lead,
    weight: 620,
  });
  drawText(ctx, headline.lines[0] ?? style.headline, left, card.y + pad + types.micro * 2.2 + (1 - headlineIn) * types.small, {
    size: headline.size,
    weight: 620,
    color: style.color,
    baseline: 'top',
    alpha: headlineIn,
    maxWidth: innerWidth,
  });

  const body = fitText(ctx, style.body, {
    maxWidth: innerWidth,
    maxLines: 2,
    startSize: types.small,
    minSize: types.micro,
    weight: 450,
  });
  let bodyY = card.y + card.height - pad - body.height + (1 - bodyIn) * types.small * 0.6;
  for (const line of body.lines) {
    drawText(ctx, line, left, bodyY, {
      size: body.size,
      weight: 450,
      color: style.color,
      baseline: 'top',
      alpha: 0.62 * bodyIn,
      maxWidth: innerWidth,
    });
    bodyY += body.lineHeight;
  }

  const ruleY = card.y + card.height - pad - body.height - types.small * 0.9;
  drawPlate(
    ctx,
    { x: left, y: ruleY, width: innerWidth * ruleIn, height: Math.max(1, style.scale) },
    style.ink,
    0.18,
  );
  drawText(ctx, '01 / 12', card.x + card.width - pad, card.y + pad + (1 - indexIn) * types.micro * 0.5, {
    size: types.micro,
    family: FONT_MONO,
    color: style.ink,
    align: 'right',
    alpha: 0.45 * indexIn,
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

  const enter = (() => {
    // The pill is a large surface: it lands without a bounce.
    const raw = panelEnter(time, cue);
    // On a cue at the clip start the pill is already part of the first frame;
    // the spring only settles its small upward slide instead of hiding it.
    return cue <= 0.0001 ? 0.8 + 0.2 * raw : raw;
  })();
  if (enter <= 0) return;
  const exit = exitAccelerate(time, frame.duration, exitDurationFor(MOTION.panel.duration));
  ctx.save();
  ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(enter * 1.25) * (1 - exit));
  const pillDy = (1 - clamp01(enter)) * pillHeight * 0.55 + exit * pillHeight * 0.35;
  if (Math.abs(pillDy) > 0.01) ctx.translate(0, pillDy);

  // The seam caption is the one place the warm accent is allowed to be a
  // surface rather than a hairline. A charcoal slab here reads as a UI toast;
  // the accent bar reads as branded broadcast furniture. Ink text on it, not
  // ivory: ivory on #ff6a1a is ~2.5:1 and smears at export compression.
  fillRounded(ctx, pill, pillHeight / 2, WARM, 0.97);

  // No bullet. The marker sat at padX * 0.72 while the run started at padX,
  // so it collided with the first glyph and pushed the optical centre left.

  const elapsed = time - cue;
  let activeIndex = -1;
  kept.forEach((_word, index) => {
    const at = captionTimes[index];
    if (at !== undefined && elapsed >= at) activeIndex = index;
  });

  let cursor = pill.x + padX;
  const baselineY = pill.y + pillHeight / 2 + size * 0.02;
  kept.forEach((word, index) => {
    const at = captionTimes[index];
    const local = at === undefined ? elapsed : elapsed - at;
    const revealed = at === undefined ? true : local >= 0;
    const active = revealed && (index === activeIndex || (activeIndex < 0 && index === 0));
    const text = word.toUpperCase();
    const width = measureText(ctx, text, font);
    const alpha = active ? 1 : revealed ? 0.66 : 0.34;
    drawText(ctx, text, cursor, baselineY, {
      ...font,
      color: '#1a1715',
      baseline: 'middle',
      alpha,
      maxWidth: maxTextWidth,
    });
    cursor += width + space;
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
  words: readonly SplitScreenWord[] = [],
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
  const visualAt = cueTime(p.text('visualAt'), 0, words);
  const captionAt = cueTime(p.text('captionAt'), 0.25, words);
  const storedTimes = parseTimes(p.text('__captionTimes'));
  const captionTimes = storedTimes.length > 0 ? storedTimes : captionWordTimes(p.text('caption'), words, captionAt);
  const startsOnFrame = visualAt <= 0.0001;
  const incomingAlpha = ctx.globalAlpha ?? 1;

  beginFrame(ctx, frame);
  // A clip that opens on its visual is fully composed on frame 0; the ```in```
  // envelope would otherwise fade the whole template from alpha 0.
  if (startsOnFrame) {
    ctx.globalAlpha = clamp01(incomingAlpha * (1 - clamp01(frame.life.exit)));
  }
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
    elapsed: Math.max(0, localTime - visualAt),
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
    // The seam rule lives inside the card's measure, not across the whole
    // frame. Run edge to edge over the footage it stops being a seam and
    // becomes a stray bright hairline on top of the picture; stopping it at
    // the card edges also lets the accent caption bar sit *on* the rule
    // instead of being crossed by it.
    drawPlate(
      ctx,
      {
        x: layout.card.x,
        y: layout.seamY,
        width: Math.max(1, layout.card.width),
        height: Math.max(1, scale),
      },
      WARM,
      0.34,
    );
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

  // studio stage: two real rounded panels below a headline negative-space band
  const cardEnter = panelEnter(localTime, visualAt);
  // A clip that opens on its visual is fully composed at t=0: both panels and
  // the headline are in place, while a small settle gives the first frame
  // motion instead of holding an empty dark frame.
  const cardProgress = startsOnFrame ? 0.7 + 0.3 * cardEnter : cardEnter;
  if (startsOnFrame || cardEnter > 0) {
    const cardExit = exitAccelerate(localTime, duration, exitDurationFor(MOTION.panel.duration));
    const card = layout.card;
    const cardCx = card.x + card.width / 2;
    const cardCy = card.y + card.height / 2;
    const seconds = Math.max(0, localTime);
    // Drift settles instead of running forever: a card that never stops
    // breathing reads as a loop artefact rather than a designed hold.
    const settle = 1 - smoothstep(clamp01((seconds - 0.5) / 1.8));
    const breathe = 1 + 0.006 * Math.sin(seconds * 1.65) * settle;
    const floatY = Math.sin(seconds * 1.25 + 0.5) * card.height * 0.006 * settle;
    ctx.save();
    const cardAlpha = startsOnFrame ? 1 : clamp01(cardEnter * 1.3);
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * cardAlpha * (1 - cardExit));
    const cardDy = (1 - clamp01(cardProgress)) * 30 * scale - cardExit * 22 * scale + floatY;
    const cardScale = (0.93 + 0.07 * cardProgress) * breathe;
    ctx.translate(0, cardDy);
    if (Math.abs(cardScale - 1) > 0.0005) {
      ctx.translate(cardCx, cardCy);
      ctx.scale(cardScale, cardScale);
      ctx.translate(-cardCx, -cardCy);
    }

    const radius = 18 * scale;
    const ink = cardStyle.ink;
    const paper = cardStyle.paper;
    const warm = WARM;

    // stage plate: dark rounded card that holds both text and panels
    ctx.save();
    try {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 46 * scale;
      ctx.shadowOffsetY = 18 * scale;
      fillRounded(ctx, card, radius, ink, 1);
    } finally {
      ctx.restore();
    }
    ctx.save();
    try {
      roundedPath(ctx, card, radius);
      ctx.clip();

      // Lift the slab off the stage. `ink` is #1a1715 and the stage is
      // #0c0b0a — a ~3% luminance step, so the card had no edge and the
      // composition read as one dark field with a dead band in it. A low
      // white wash plus two stacked shadows (contact + ambient) gives the
      // card a real surface without turning it into a light box.
      const lift = ctx.createLinearGradient(0, card.y, 0, card.y + card.height);
      lift.addColorStop(0, 'rgba(255,255,255,0.055)');
      lift.addColorStop(0.45, 'rgba(255,255,255,0.02)');
      lift.addColorStop(1, 'rgba(0,0,0,0.16)');
      ctx.fillStyle = lift;
      ctx.fillRect(card.x, card.y, card.width, card.height);

      // Headline band, sized from the card. The type is then fitted to the space
      // that is actually left: the old code set the headline at h2 *inside* a
      // fixed 22% band, so on a short card the headline's descenders ran under
      // the top edge of the panels and got sliced off. Fitting to the band
      // keeps the composition and guarantees the type clears the panels.
      const bandH = card.height * 0.22;
      const bandPadX = card.width * 0.045;
      const bandLeft = card.x + bandPadX;
      const bandMaxW = card.width - bandPadX * 2;
      const labelSize = frame.types.micro;
      const bandLead = bandH * 0.13;
      const labelTop = card.y + bandLead;
      const headTop = labelTop + labelSize * 1.7;
      const headRoom = Math.max(labelSize, card.y + bandH - headTop - bandH * 0.1);
      const head = fitText(ctx, cardStyle.headline, {
        maxWidth: bandMaxW * 0.78,
        maxLines: 1,
        startSize: Math.min(frame.types.h2, headRoom / 1.26),
        minSize: Math.min(frame.types.micro, headRoom / 1.26),
        weight: 620,
        lineHeight: 1.26,
      });

      // slow warm sheen across the band
      const sheenX = card.x - card.width * 0.3 + ((seconds * 0.22) % 1.6) * card.width;
      const sheen = ctx.createLinearGradient(sheenX, 0, sheenX + card.width * 0.35, 0);
      sheen.addColorStop(0, 'rgba(255,106,26,0)');
      sheen.addColorStop(0.5, 'rgba(255,106,26,0.16)');
      sheen.addColorStop(1, 'rgba(255,106,26,0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(card.x, card.y, card.width, bandH);
      drawPlate(
        ctx,
        {
          x: card.x + card.width * 0.04,
          y: card.y + bandH,
          width: card.width * 0.92,
          height: Math.max(1, scale),
        },
        paper,
        0.14,
      );

      drawText(ctx, 'SPLIT VIEW / 01', bandLeft, labelTop, {
        size: labelSize,
        weight: 600,
        family: FONT_MONO,
        color: warm,
        alpha: 0.92,
      });
      drawText(ctx, head.lines[0] ?? cardStyle.headline, bandLeft, headTop, {
        size: head.size,
        weight: 620,
        color: paper,
        baseline: 'top',
        alpha: 0.98,
        maxWidth: bandMaxW,
      });
      // The supporting line lives here and only here. It used to be painted a
      // second time inside the left panel, which read as a duplication bug.
      //
      // One line, honestly truncated. `fitText` was asked for a single line but
      // could not shrink past 85% of the label size, so it returned two and
      // this code painted `lines[0]` — then `drawText`'s maxWidth squeezed the
      // surviving word flat against the right edge. A measured ellipsis is
      // what the frame actually needs: same size, same weight, real ending.
      if (card.width > 380 * scale) {
        const metaSize = labelSize;
        const metaFont = { size: metaSize, weight: 500, family: FONT_UI };
        // Reserve the eyebrow's own measure, not a fixed fraction: the label
        // and the meta share one baseline row, so the split is what is left
        // after the label, never a guess that can starve the meta.
        const labelWidth = measureText(ctx, 'SPLIT VIEW / 01', {
          size: metaSize,
          weight: 600,
          family: FONT_MONO,
        });
        const metaMaxW = Math.max(1, bandMaxW - labelWidth - labelSize * 2.2);
        const meta = truncateText(ctx, cardStyle.body, metaMaxW, metaFont);
        drawText(ctx, meta, card.x + card.width - bandPadX, labelTop, {
          size: metaSize,
          weight: 500,
          color: paper,
          align: 'right',
          baseline: 'top',
          alpha: 0.62,
        });
      }

      // two real panels with rounded corner masks and a clean seam
      const gap = card.width * 0.022;
      const panelTop = card.y + bandH + card.height * 0.015;
      const panelBottom = card.y + card.height - card.height * 0.03;
      const panelH = Math.max(1, panelBottom - panelTop);
      const leftPanel: Rect = {
        x: card.x + card.width * 0.06,
        y: panelTop,
        width: card.width * 0.7,
        height: panelH,
      };
      const rightPanel: Rect = {
        x: leftPanel.x + leftPanel.width + gap,
        y: panelTop,
        width: Math.max(1, card.x + card.width * 0.94 - (leftPanel.x + leftPanel.width + gap)),
        height: panelH,
      };
      const panelRadius = 12 * scale;
      // The two panels are the dramatic pair: 120 ms apart, left then right,
      // so one lands before the other starts (1/3 rule) instead of both sliding.
      const panelProgress = clamp01(
        childEnter(localTime, 0, 2, { stepMs: MOTION.stagger.dramatic * 1000 }),
      );
      const rightPanelProgress = clamp01(
        childEnter(localTime, 1, 2, { stepMs: MOTION.stagger.dramatic * 1000 }),
      );
      const panelIn = startsOnFrame ? 0.72 + 0.28 * panelProgress : panelProgress;
      const rightPanelIn = startsOnFrame ? 0.72 + 0.28 * rightPanelProgress : rightPanelProgress;
      // panel 1: wide frame — travels on its own eased value
        ctx.save();
        try {
          ctx.translate((1 - panelIn) * card.width * 0.03, 0);
          ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(panelIn * 1.6));
          roundedPath(ctx, leftPanel, panelRadius);
          ctx.clip();
          if (media) {
            drawCoverMedia(ctx, media, leftPanel, panelRadius, {
              zoom: 1.06 + 0.02 * Math.sin(seconds * 1.3),
              offsetX: Math.sin(seconds * 0.7) * 10 * scale,
            });
            // Panel 1 carries the crop alone: the band already states the body copy,
            // and repeating it here reads as a rendering fault. Only a soft base
            // gradient remains to settle the panel onto the card.
            const baseFade = ctx.createLinearGradient(
              0,
              leftPanel.y + leftPanel.height * 0.62,
              0,
              leftPanel.y + leftPanel.height,
            );
            baseFade.addColorStop(0, 'rgba(8,7,6,0)');
            baseFade.addColorStop(1, 'rgba(8,7,6,0.42)');
            ctx.fillStyle = baseFade;
            ctx.fillRect(leftPanel.x, leftPanel.y + leftPanel.height * 0.62, leftPanel.width, leftPanel.height * 0.38);
          } else {
            fillRounded(ctx, leftPanel, panelRadius, paper, 1);
            for (let row = 0; row < 5; row += 1) {
              drawPlate(
                ctx,
                {
                  x: leftPanel.x + 26 * scale,
                  y: leftPanel.y + (40 + row * 28) * scale,
                  width: leftPanel.width * (row === 0 ? 0.4 : 0.62),
                  height: 10 * scale,
                },
                ink,
                row === 0 ? 0.7 : 0.18,
              );
            }
          }
        } finally {
          ctx.restore();
        }
        ctx.save();
        try {
          ctx.strokeStyle = 'rgba(242,240,234,0.22)';
          ctx.lineWidth = Math.max(1, scale);
          roundedPath(ctx, leftPanel, panelRadius);
          ctx.stroke();
        } finally {
          ctx.restore();
        }

        // panel 2: narrow second frame — lands after panel 1, counter-drifting crop
        ctx.save();
        try {
          ctx.translate((1 - rightPanelIn) * card.width * 0.03, 0);
          ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(rightPanelIn * 1.6));
          roundedPath(ctx, rightPanel, panelRadius);
          ctx.clip();
          if (media) {
            drawCoverMedia(ctx, media, rightPanel, panelRadius, {
              zoom: 1.7 + 0.03 * Math.sin(seconds * 1.7 + 1),
              offsetX: Math.sin(seconds * 0.8) * 10 * scale,
            });
            // A 20% full-panel tint flattens the crop to orange. Keep the accent as
            // an edge-of-frame lift so the crop reads as footage, not as a swatch.
            const panelTint = ctx.createLinearGradient(
              rightPanel.x,
              rightPanel.y,
              rightPanel.x + rightPanel.width,
              rightPanel.y + rightPanel.height,
            );
            panelTint.addColorStop(0, 'rgba(255,106,26,0.26)');
            panelTint.addColorStop(0.55, 'rgba(255,106,26,0.08)');
            panelTint.addColorStop(1, 'rgba(8,7,6,0.28)');
            ctx.fillStyle = panelTint;
            ctx.fillRect(rightPanel.x, rightPanel.y, rightPanel.width, rightPanel.height);
            ctx.fillStyle = 'rgba(8,7,6,0.44)';
            ctx.fillRect(rightPanel.x, rightPanel.y + rightPanel.height * 0.85, rightPanel.width, rightPanel.height * 0.15);
            drawText(ctx, '02', rightPanel.x + rightPanel.width - 14 * scale, rightPanel.y + rightPanel.height - 20 * scale, {
              size: frame.types.micro,
              weight: 600,
              family: FONT_MONO,
              color: paper,
              align: 'right',
              alpha: 0.9,
            });
          } else {
            fillRounded(ctx, rightPanel, panelRadius, paper, 1);
            drawPlate(
              ctx,
              {
                x: rightPanel.x + 14 * scale,
                y: rightPanel.y + 22 * scale,
                width: Math.max(1, rightPanel.width - 28 * scale),
                height: 8 * scale,
              },
              ink,
              0.6,
            );
          }
        } finally {
          ctx.restore();
        }
        ctx.save();
        try {
          ctx.strokeStyle = 'rgba(242,240,234,0.22)';
          ctx.lineWidth = Math.max(1, scale);
          roundedPath(ctx, rightPanel, panelRadius);
          ctx.stroke();
        } finally {
          ctx.restore();
        }

        // clean seam: thin warm hairline between the two panels
        drawPlate(
          ctx,
          {
            x: leftPanel.x + leftPanel.width + gap * 0.45,
            y: panelTop + panelH * 0.14,
            width: Math.max(1, scale),
            height: panelH * 0.72,
          },
          warm,
          0.75,
        );
    } finally {
      ctx.restore();
    }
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
