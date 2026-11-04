/**
 * chapter-marker — chapter divider: giant outlined chapter numeral, tracked
 * eyebrow with a rule, title and subtext, and a foot rule with film ticks.
 * Portrait uses a stacked composition; landscape splits type left / numeral
 * right like a magazine spread.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp, maskReveal } from '../anim';
import {
  clipRect,
  drawRule,
  drawRuleReveal,
  drawText,
  drawTicks,
  drawTrackedText,
  fitText,
  FONT_MONO,
  setFont,
  truncateText,
} from '../draw';
import {
  accentParam,
  colorParam,
  numberParam,
  positionParam,
  resolveParams,
  textParam,
} from '../values';
import {
  beginFrame,
  endFrame,
  motionFrame,
  stageProgress,
} from './helpers';

const PARAMS: MotionParam[] = [
  textParam('text', 'Chapter title', 'The rough cut'),
  textParam('subtext', 'Subtext', 'Part two of five'),
  textParam('eyebrow', 'Eyebrow', 'Chapter'),
  numberParam('number', 'Chapter number', 2, 1, 99, 1),
  colorParam(),
  accentParam(),
  positionParam('center', ['center', 'top', 'bottom']),
];

function drawStrokedNumeral(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  sizePx: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  setFont(ctx, { size: sizePx, weight: 600 });
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, sizePx * 0.016);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = Math.max(0, Math.min(1, (ctx.globalAlpha ?? 1) * alpha));
  ctx.strokeText(text, x, y);
  ctx.restore();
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
  const title = p.text('text');
  const subtext = p.text('subtext');
  const eyebrow = p.text('eyebrow');
  const chapter = clamp(Math.round(p.number('number', 2)), 1, 99);
  const numberText = String(chapter).padStart(2, '0');
  const position = p.select('position', ['center', 'top', 'bottom'], 'center');
  const landscape = size.width > size.height;

  const titleMaxWidth = landscape ? safe.width * 0.56 : safe.width * 0.92;
  const titleLayout = fitText(ctx, title, {
    maxWidth: titleMaxWidth,
    maxLines: 3,
    startSize: types.h1,
    minSize: types.title,
    weight: 520,
    lineHeight: 1.04,
  });
  const titleHeight = titleLayout.lines.length > 0 ? titleLayout.height : types.h1;
  const subHeight = subtext ? types.small * 2.2 : 0;
  const eyebrowHeight = types.micro * 2.4;
  const blockHeight = eyebrowHeight + titleHeight + subHeight + types.small * 2.4;
  const blockTop = landscape
    ? safe.y + Math.max(0, (safe.height - blockHeight) / 2)
    : position === 'top'
      ? safe.y
      : position === 'bottom'
        ? safe.y + safe.height - blockHeight
        : safe.y + safe.height * 0.34;

  const numeralSize = Math.min(
    safe.height * (landscape ? 0.78 : 0.52),
    types.display * 2.8,
  );
  const numeralMaxWidth = landscape ? safe.width * 0.42 : safe.width;
  const numeralFit = fitText(ctx, numberText, {
    maxWidth: numeralMaxWidth,
    maxLines: 1,
    startSize: numeralSize,
    minSize: types.h1,
    weight: 600,
    lineHeight: 1,
  });
  const numeralPx = numeralFit.size;
  const numeralY = landscape
    ? safe.y + safe.height / 2
    : safe.y + safe.height * 0.22;
  const numeralRight = safe.x + safe.width;

  const eyebrowY = blockTop;
  const titleTop = blockTop + eyebrowHeight;
  const subTop = titleTop + titleHeight + types.small * 0.5;
  const footY = safe.y + safe.height;

  beginFrame(ctx, frame, { y: 18 * scale });

  // giant outlined numeral, revealed by a mask sweep
  const numeralProgress = stageProgress(localTime, 0.05, Math.max(0.45, frame.life.enterDuration));
  if (numeralProgress > 0) {
    const numeralRect = {
      x: numeralRight - numeralMaxWidth,
      y: numeralY - numeralPx * 0.6,
      width: numeralMaxWidth,
      height: numeralPx * 1.2,
    };
    clipRect(ctx, maskReveal(numeralProgress, numeralRect, { direction: 'up' }), () => {
      drawStrokedNumeral(ctx, numberText, numeralRight, numeralY, numeralPx, style.color, 0.2);
      drawStrokedNumeral(ctx, numberText, numeralRight, numeralY, numeralPx, style.color, 0.06);
    });
    // a small type-colour bar under the numeral gives it a base line
    drawRule(
      ctx,
      numeralRight - numeralMaxWidth,
      numeralY + numeralPx * 0.58,
      numeralRight - numeralMaxWidth + numeralMaxWidth * Math.min(1, numeralProgress),
      numeralY + numeralPx * 0.58,
      { color: style.color, width: Math.max(1, types.hairline), alpha: 0.35 },
    );
  }

  // eyebrow: "CHAPTER" + rule to the right
  const eyebrowProgress = stageProgress(localTime, 0.02, 0.32);
  if (eyebrow) {
    const label = `${eyebrow.toUpperCase()} ${numberText} / ${String(
      Math.max(chapter, 7),
    ).padStart(2, '0')}`;
    const labelWidth = drawTrackedText(ctx, label, safe.x, eyebrowY + types.micro, {
      size: types.micro,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      alpha: 0.66 * eyebrowProgress,
      tracking: types.micro * 0.18,
      uppercase: true,
    });
    drawRuleReveal(
      ctx,
      safe.x + labelWidth + types.small * 0.7,
      eyebrowY + types.micro * 0.72,
      Math.max(1, safe.width - labelWidth - types.small * 0.7),
      stageProgress(localTime, 0.12, 0.38),
      { color: style.color, width: Math.max(1, types.hairline * 0.84), alpha: 0.32, from: 'left' },
    );
  }

  // title lines rise in
  let cursorY = titleTop;
  for (let index = 0; index < titleLayout.lines.length; index += 1) {
    const progress = stageProgress(localTime, 0.16 + index * 0.07, Math.max(0.34, frame.life.enterDuration));
    clipRect(
      ctx,
      {
        x: safe.x - 2,
        y: cursorY - titleLayout.lineHeight * 0.1,
        width: titleMaxWidth * Math.min(1, progress),
        height: titleLayout.lineHeight * 1.15,
      },
      () => {
        drawText(ctx, titleLayout.lines[index], safe.x + (1 - progress) * types.small, cursorY, {
          size: titleLayout.size,
          weight: 520,
          color: style.color,
          align: 'left',
          baseline: 'top',
          alpha: 0.98,
        });
      },
    );
    cursorY += titleLayout.lineHeight;
  }

  if (subtext) {
    drawTrackedText(
      ctx,
      truncateText(ctx, subtext, titleMaxWidth, {
        size: types.small,
        weight: 450,
      }),
      safe.x,
      subTop + types.small,
      {
        size: types.small,
        weight: 450,
        color: style.color,
        alpha: 0.62 * stageProgress(localTime, 0.34, 0.34),
        tracking: 0,
      },
    );
  }

  // footer rule + ticks + folio
  const footProgress = stageProgress(localTime, 0.24, 0.42);
  drawRuleReveal(ctx, safe.x, footY, safe.width, footProgress, {
    color: style.color,
    width: Math.max(1, types.hairline),
    alpha: 0.55,
    from: 'left',
  });
  const ticksRect = {
    x: safe.x,
    y: footY - types.micro * 1.2,
    width: safe.width,
    height: types.micro * 0.9,
  };
  clipRect(ctx, { ...ticksRect, width: ticksRect.width * footProgress }, () => {
    drawTicks(ctx, ticksRect, {
      count: landscape ? 44 : 26,
      color: style.color,
      alpha: 0.32,
      maxLength: types.micro * 0.9,
      minLength: types.micro * 0.25,
      tallEvery: 5,
      seed: 11,
    });
  });
  const folioRight = safe.x + safe.width;
  drawText(ctx, 'MITTI MOTION', safe.x, footY - types.micro * 2.2, {
    size: types.micro * 0.82,
    weight: 500,
    family: FONT_MONO,
    color: style.color,
    align: 'left',
    alpha: 0.42 * footProgress,
  });
  drawText(ctx, `${numberText}`, folioRight, footY - types.micro * 2.2, {
    size: types.micro * 0.82,
    weight: 500,
    family: FONT_MONO,
    color: style.color,
    align: 'right',
    alpha: 0.5 * footProgress,
  });

  endFrame(ctx);
}

export const chapterMarker: MotionTemplate = {
  id: 'chapter-marker',
  name: 'Chapter Marker',
  category: 'title',
  description:
    'Chapter divider with a giant outlined numeral, tracked chapter label, title/subtext and a foot tick rule. Landscape splits type left, numeral right; portrait stacks.',
  defaultDuration: 2.6,
  minDuration: 1,
  maxDuration: 10,
  params: PARAMS,
  draw,
};
