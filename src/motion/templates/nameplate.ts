/**
 * nameplate — corner identity plate: bracketed ink square with a monogram,
 * name and role set beside it (inward, toward the frame centre). Compact enough
 * for interview footage, dressed enough for a title sequence.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp } from '../anim';
import {
  drawCornerBrackets,
  drawRevealParagraph,
  drawRuleReveal,
  drawText,
  drawTrackedText,
  FONT_MONO,
  fitText,
  setFont,
  truncateText,
} from '../draw';
import {
  accentParam,
  colorParam,
  numberParam,
  resolveParams,
  selectParam,
  textParam,
} from '../values';
import {
  beginFrame,
  drawPlateWipe,
  endFrame,
  motionFrame,
  stageProgress,
} from './helpers';

const PARAMS: MotionParam[] = [
  textParam('text', 'Name', 'Maya Fernandes'),
  textParam('subtext', 'Role', 'Director of Photography'),
  textParam('eyebrow', 'Eyebrow', 'On set'),
  colorParam(),
  accentParam(),
  selectParam('position', 'Corner', 'top-left', [
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
  ]),
  numberParam('size', 'Card size (% of short side)', 18, 10, 30, 1),
];

function initialsFrom(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '—';
  const letters = words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '')
    .join('');
  return letters.toUpperCase() || '—';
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
  const anchor = p.select(
    'position',
    ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
    'top-left',
  );
  const onLeft = anchor.endsWith('left');
  const atTop = anchor.startsWith('top');
  const cardSize = Math.min(
    Math.min(safe.width, safe.height),
    Math.max(types.body * 2, (Math.min(size.width, size.height) * clamp(p.number('size', 18), 10, 30)) / 100),
  );
  const gap = types.small * 0.95;
  const bracketPad = types.small * 0.38;
  const cardX = onLeft ? safe.x + bracketPad : safe.x + safe.width - cardSize - bracketPad;
  const cardY = atTop ? safe.y + bracketPad : safe.y + safe.height - cardSize - bracketPad;
  const cardRect = { x: cardX, y: cardY, width: cardSize, height: cardSize };
  const textAlign: 'left' | 'right' = onLeft ? 'left' : 'right';
  const textX = onLeft ? cardX + cardSize + gap : cardX - gap;
  const textMaxWidth = Math.max(
    types.body * 3,
    safe.width - cardSize - gap,
  );

  const nameLayout = fitText(ctx, text, {
    maxWidth: textMaxWidth,
    maxLines: 2,
    startSize: types.title,
    minSize: types.small * 0.86,
    weight: 520,
    lineHeight: 1.06,
  });
  const roleFontSize = types.micro;
  const eyebrowHeight = eyebrow ? roleFontSize * 1.7 : 0;
  const ruleSpace = roleFontSize * 1.7;
  const roleHeight = subtext ? roleFontSize * 1.8 : 0;
  const blockHeight = eyebrowHeight + nameLayout.height + ruleSpace + roleHeight;
  const centredTop = cardY + cardSize / 2 - blockHeight / 2;
  const blockTop = clamp(centredTop, safe.y, safe.y + safe.height - blockHeight);
  const nameTop = blockTop + eyebrowHeight;
  const ruleY = nameTop + nameLayout.height + roleFontSize * 0.8;

  beginFrame(ctx, frame, { scaleFrom: 0.025, y: atTop ? 14 * scale : -14 * scale });

  // bracketed frame around the card
  drawCornerBrackets(
    ctx,
    {
      x: cardRect.x - bracketPad,
      y: cardRect.y - bracketPad,
      width: cardRect.width + bracketPad * 2,
      height: cardRect.height + bracketPad * 2,
    },
    {
      color: style.color,
      length: cardSize * 0.2,
      width: Math.max(1, types.hairline * 1.4),
      progress: stageProgress(localTime, 0, 0.44),
      alpha: 0.86,
    },
  );

  // card plate + monogram reveal
  const plateInset = cardSize * 0.055;
  const plateRect = {
    x: cardRect.x + plateInset,
    y: cardRect.y + plateInset,
    width: cardRect.width - plateInset * 2,
    height: cardRect.height - plateInset * 2,
  };
  drawPlateWipe(ctx, plateRect, style.accent, stageProgress(localTime, 0.06, 0.4), 'up', 0.94);

  const monogram = initialsFrom(text);
  const monogramLayout = fitText(ctx, monogram, {
    maxWidth: plateRect.width * 0.8,
    maxLines: 1,
    startSize: plateRect.width * 0.54,
    minSize: plateRect.width * 0.2,
    weight: 620,
    lineHeight: 1,
  });
  const monogramProgress = stageProgress(localTime, 0.18, 0.42, 'spring');
  if (monogramProgress > 0 && monogramLayout.lines[0]) {
    drawText(
      ctx,
      monogramLayout.lines[0],
      plateRect.x + plateRect.width / 2,
      plateRect.y + plateRect.height / 2 + monogramLayout.size * 0.03,
      {
        size: monogramLayout.size,
        weight: 620,
        color: style.color,
        align: 'center',
        baseline: 'middle',
        alpha: Math.min(1, monogramProgress) * 0.96,
      },
    );
  }
  // small mono index at the bottom of the card
  if (monogramProgress > 0.5) {
    setFont(ctx, { size: roleFontSize * 0.82, weight: 500, family: FONT_MONO });
    drawText(ctx, '01 / B', plateRect.x + roleFontSize * 0.5, plateRect.y + plateRect.height - roleFontSize * 0.8, {
      size: roleFontSize * 0.82,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      alpha: 0.52,
      baseline: 'alphabetic',
    });
  }

  // text side: eyebrow, name, rule, role
  if (eyebrow) {
    drawTrackedText(
      ctx,
      truncateText(ctx, eyebrow, textMaxWidth, {
        size: roleFontSize,
        weight: 500,
        family: FONT_MONO,
      }),
      textX,
      blockTop + roleFontSize * 0.9,
      {
        size: roleFontSize,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        alpha: 0.66 * stageProgress(localTime, 0.16, 0.3),
        align: textAlign,
        tracking: roleFontSize * 0.16,
        uppercase: true,
      },
    );
  }

  drawRevealParagraph(ctx, text, textX, nameTop, {
    maxWidth: textMaxWidth,
    font: { size: nameLayout.size, weight: 520 },
    color: style.color,
    align: textAlign,
    progress: stageProgress(localTime, 0.16, 0.44),
    reveal: 'rise',
    lineHeight: nameLayout.lineHeight,
    alpha: 0.98,
  });

  drawRuleReveal(
    ctx,
    textAlign === 'left' ? textX : textX - textMaxWidth,
    ruleY,
    textMaxWidth,
    stageProgress(localTime, 0.3, 0.36),
    {
      color: style.color,
      width: Math.max(1, types.hairline),
      alpha: 0.7,
      from: textAlign === 'left' ? 'left' : 'right',
    },
  );

  if (subtext) {
    const role = truncateText(ctx, subtext, textMaxWidth, {
      size: roleFontSize,
      weight: 500,
      family: FONT_MONO,
    });
    drawTrackedText(ctx, role, textX, ruleY + roleFontSize * 1.7, {
      size: roleFontSize,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      alpha: 0.62 * stageProgress(localTime, 0.36, 0.32),
      align: textAlign,
      tracking: roleFontSize * 0.13,
      uppercase: true,
    });
  }

  endFrame(ctx);
}

export const nameplate: MotionTemplate = {
  id: 'nameplate',
  name: 'Nameplate',
  category: 'lower-third',
  description:
    'Corner identity plate: bracketed ink square with an auto monogram beside a fitted name, rule and tracked role. Four corner anchors, card size adjustable.',
  defaultDuration: 4.5,
  minDuration: 1.4,
  maxDuration: 15,
  params: PARAMS,
  draw,
};
