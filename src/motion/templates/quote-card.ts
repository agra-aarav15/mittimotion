/**
 * quote-card — pull quote with a typographic quote mark, a vertical rule, and
 * attribution. The quote reveals word by word; the mark and rule land first.
 * Centre column by default, on a max-width measure that keeps lines editorial.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp01, textReveal } from '../anim';
import {
  drawRule,
  drawRuleReveal,
  drawText,
  drawTrackedText,
  fitText,
  FONT_MONO,
  measureText,
  wrapText,
} from '../draw';
import {
  accentParam,
  alignParam,
  colorParam,
  positionParam,
  resolveParams,
  textParam,
} from '../values';
import {
  beginFrame,
  drawEyebrow,
  endFrame,
  motionFrame,
  stageProgress,
} from './helpers';

const PARAMS: MotionParam[] = [
  textParam(
    'text',
    'Quote',
    'The cut is the only place where the film is actually written.',
  ),
  textParam('subtext', 'Attribution', 'AARAV — EDITOR'),
  textParam('eyebrow', 'Eyebrow', 'FROM THE INTERVIEW'),
  colorParam(),
  accentParam(),
  alignParam('center'),
  positionParam('center', ['top', 'center', 'bottom']),
];

function drawWordReveal(
  ctx: CanvasRenderingContext2D,
  text: string,
  options: {
    x: number;
    top: number;
    maxWidth: number;
    size: number;
    lineHeight: number;
    align: 'left' | 'center' | 'right';
    color: string;
    progress: number;
  },
): number {
  const lines = wrapText(ctx, text, {
    maxWidth: options.maxWidth,
    font: { size: options.size, weight: 470 },
    lineHeight: options.lineHeight,
  });
  if (lines.lines.length === 0) return 0;
  const tokens = textReveal(text, options.progress, { mode: 'words', overlap: 0.62 });
  const spaceWidth = measureText(ctx, ' ', { size: options.size, weight: 470 });
  let tokenIndex = 0;
  let cursorY = options.top;
  for (const line of lines.lines) {
    const words = line.split(/\s+/).filter(Boolean);
    const widths = words.map((word) => measureText(ctx, word, { size: options.size, weight: 470 }));
    const lineWidth = widths.reduce((total, width) => total + width, 0) + spaceWidth * Math.max(0, words.length - 1);
    let cursorX =
      options.align === 'left'
        ? options.x
        : options.align === 'right'
          ? options.x - lineWidth
          : options.x - lineWidth / 2;
    for (let index = 0; index < words.length; index += 1) {
      const token = tokens[tokenIndex];
      tokenIndex += 1;
      const tokenProgress = token ? clamp01(token.progress) : 1;
      if (tokenProgress > 0) {
        drawText(ctx, words[index], cursorX, cursorY + (1 - tokenProgress) * options.size * 0.34, {
          size: options.size,
          weight: 470,
          color: options.color,
          align: 'left',
          baseline: 'top',
          alpha: clamp01(tokenProgress * 1.12),
        });
      }
      cursorX += widths[index] + spaceWidth;
    }
    cursorY += lines.lineHeight;
  }
  return cursorY - options.top;
}

function draw(
  ctx: CanvasRenderingContext2D,
  instance: MotionInstance,
  localTime: number,
  duration: number,
  size: MotionSize,
): void {
  const frame = motionFrame(instance, localTime, duration, size);
  const p = resolveParams(instance, PARAMS);
  const { types, safe, style, scale } = frame;
  const text = p.text('text');
  const subtext = p.text('subtext');
  const eyebrow = p.text('eyebrow');
  const align = p.select('align', ['left', 'center', 'right'], 'center') as
    | 'left'
    | 'center'
    | 'right';
  const position = p.select('position', ['top', 'center', 'bottom'], 'center');
  const landscape = size.width > size.height;

  const textMaxWidth = (landscape ? safe.width * 0.66 : safe.width) * 0.96;
  const textLayout = fitText(ctx, text, {
    maxWidth: textMaxWidth,
    maxLines: landscape ? 3 : 5,
    startSize: types.h2,
    minSize: types.body,
    weight: 470,
    lineHeight: 1.18,
  });
  const textHeight = textLayout.lines.length > 0 ? textLayout.height : types.h2;
  const markSize = types.h2 * 1.7;
  const markHeight = markSize * 0.46;
  const eyebrowHeight = eyebrow ? types.micro * 2 : 0;
  const attributionHeight = subtext ? types.small * 2.6 : 0;
  const blockHeight = eyebrowHeight + markHeight + textHeight + attributionHeight;
  const blockTop =
    position === 'top'
      ? safe.y
      : position === 'bottom'
        ? safe.y + safe.height - blockHeight
        : safe.y + Math.max(0, (safe.height - blockHeight) / 2);
  const blockX =
    align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width : safe.x + safe.width / 2;
  const measureWidth = textLayout.width > 0 ? textLayout.width : textMaxWidth;
  const blockLeft =
    align === 'left' ? blockX : align === 'right' ? blockX - measureWidth : blockX - measureWidth / 2;
  const eyebrowY = blockTop + types.micro;
  const markTop = blockTop + eyebrowHeight;
  const quoteTop = markTop + markHeight;
  const attributionY = quoteTop + textHeight + types.small * 0.85;

  beginFrame(ctx, frame, { y: 20 * scale, scaleFrom: 0.012 });

  if (eyebrow) {
    drawEyebrow(
      ctx,
      eyebrow,
      align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width : safe.x + safe.width / 2,
      eyebrowY,
      frame,
      { align, alpha: 0.62 * stageProgress(localTime, 0.02, 0.3) },
    );
  }

  // vertical pull-quote rule
  const ruleProgress = stageProgress(localTime, 0.06, 0.44);
  const ruleX = Math.max(safe.x - types.small * 0.2, blockLeft - types.small * 0.9);
  if (ruleX >= safe.x) {
    drawRule(
      ctx,
      ruleX,
      markTop + markHeight * 0.2,
      ruleX,
      markTop + markHeight * 0.2 + (textHeight + attributionHeight * 0.5) * ruleProgress,
      { color: style.color, width: Math.max(1, types.hairline * 1.2), alpha: 0.42 },
    );
  }

  // typographic quote mark
  const markProgress = stageProgress(localTime, 0.04, 0.3, 'spring');
  if (markProgress > 0) {
    drawText(ctx, '“', blockLeft - types.small * 0.12, markTop + markSize * 0.62, {
      size: markSize,
      weight: 620,
      color: style.color,
      align: 'left',
      alpha: Math.min(1, markProgress) * 0.9,
    });
  }

  // quote copy, revealed word by word
  drawWordReveal(ctx, text, {
    x: blockX,
    top: quoteTop,
    maxWidth: textMaxWidth,
    size: textLayout.size,
    lineHeight: textLayout.lineHeight,
    align,
    color: style.color,
    progress: stageProgress(localTime, 0.12, Math.max(0.5, frame.life.enterDuration)),
  });

  // attribution: short rule then tracked caps
  if (subtext) {
    const attrRuleWidth = Math.min(
      Math.max(types.body * 3, measureWidth * 0.42),
      safe.width * 0.42,
    );
    drawRuleReveal(
      ctx,
      align === 'left' ? blockX : align === 'right' ? blockX - attrRuleWidth : blockX - attrRuleWidth / 2,
      attributionY,
      attrRuleWidth,
      stageProgress(localTime, 0.34, 0.36),
      {
        color: style.color,
        width: Math.max(1, types.hairline),
        alpha: 0.62,
        from: align === 'right' ? 'right' : 'left',
      },
    );
    drawTrackedText(
      ctx,
      subtext,
      align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width : safe.x + safe.width / 2,
      attributionY + types.small * 1.4,
      {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        align,
        alpha: 0.62 * stageProgress(localTime, 0.4, 0.32),
        tracking: types.micro * 0.16,
        uppercase: true,
      },
    );
  }

  endFrame(ctx);
}

export const quoteCard: MotionTemplate = {
  id: 'quote-card',
  name: 'Quote Card',
  category: 'title',
  description:
    'Pull quote with a typographic mark, vertical rule and tracked attribution. The quote reveals word by word. Best over a darkened or slow shot.',
  defaultDuration: 4.5,
  minDuration: 1.8,
  maxDuration: 15,
  params: PARAMS,
  draw,
};
