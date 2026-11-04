/**
 * stat-counter — data card: big counted numeral with prefix/suffix, a label
 * eyebrow, a hairline scale and a film-tick rule. The number counts up once
 * during the entrance and then holds; the scale ticks stagger on.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp, counter, formatNumber } from '../anim';
import {
  clipRect,
  drawRuleReveal,
  drawText,
  drawTicks,
  drawVerticalText,
  FONT_MONO,
  fitText,
  isPortrait,
  measureText,
  setFont,
  truncateText,
} from '../draw';
import {
  accentParam,
  alignParam,
  colorParam,
  numberParam,
  positionParam,
  resolveParams,
  textParam,
} from '../values';
import {
  beginFrame,
  drawEyebrow,
  drawMetaCopy,
  endFrame,
  motionFrame,
  stageProgress,
} from './helpers';

const PARAMS: MotionParam[] = [
  numberParam('value', 'Value', 128, 0, 1000000, 1),
  textParam('prefix', 'Prefix', ''),
  textParam('suffix', 'Suffix', '%'),
  textParam('label', 'Label', 'FASTER CUTS'),
  textParam('subtext', 'Subtext', 'versus manual editing'),
  numberParam('decimals', 'Decimals', 0, 0, 2, 1),
  colorParam(),
  accentParam(),
  alignParam('left'),
  positionParam('center', ['top', 'center', 'bottom']),
];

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
  const align = p.select('align', ['left', 'center', 'right'], 'left') as
    | 'left'
    | 'center'
    | 'right';
  const position = p.select('position', ['top', 'center', 'bottom'], 'center');
  const value = p.number('value', 128);
  const decimals = clamp(Math.round(p.number('decimals', 0)), 0, 2);
  const prefix = p.text('prefix');
  const suffix = p.text('suffix');
  const label = p.text('label');
  const subtext = p.text('subtext');
  const landscape = size.width > size.height;

  const countProgress = stageProgress(localTime, 0.1, Math.max(0.5, frame.life.enterDuration * 1.1));
  const currentValue = counter(countProgress, { to: value, decimals, ease: 'easeOut' });
  const valueText = formatNumber(currentValue, { decimals });

  const maxValueWidth = safe.width * (landscape ? 0.66 : 0.9);
  const prefixSizeBase = types.h2 * 0.86;
  const suffixSizeBase = types.h2 * 0.86;
  let valueSize = types.display * 1.32;
  const gap = types.small * 0.18;
  const prefixW = (): number => (prefix ? measureText(ctx, prefix, { size: prefixSizeBase, weight: 500 }) + gap : 0);
  const suffixW = (): number => (suffix ? measureText(ctx, suffix, { size: suffixSizeBase, weight: 500 }) + gap : 0);
  let valueW = measureText(ctx, valueText, { size: valueSize, weight: 560 });
  let guard = 0;
  while (valueW + prefixW() + suffixW() > maxValueWidth && valueSize > types.body && guard < 60) {
    valueSize *= 0.94;
    valueW = measureText(ctx, valueText, { size: valueSize, weight: 560 });
    guard += 1;
  }
  const totalWidth = Math.min(
    maxValueWidth,
    prefixW() + valueW + suffixW(),
  );
  const valueBlockX =
    align === 'left'
      ? safe.x
      : align === 'right'
        ? safe.x + safe.width - totalWidth
        : safe.x + (safe.width - totalWidth) / 2;

  const labelHeight = label ? types.micro * 1.85 : 0;
  const numeralHeight = valueSize * 1.06;
  const ruleGap = types.small * 0.5;
  const ticksHeight = types.micro * 1.25;
  const subHeight = subtext ? types.small * 1.9 : 0;
  const blockHeight = labelHeight + numeralHeight + ruleGap + ticksHeight + subHeight;
  const blockTop =
    position === 'top'
      ? safe.y
      : position === 'bottom'
        ? safe.y + safe.height - blockHeight
        : safe.y + Math.max(0, (safe.height - blockHeight) / 2);

  const ruleY = blockTop + labelHeight + numeralHeight + ruleGap * 0.4;
  const ruleWidth = Math.min(safe.width, Math.max(totalWidth * 1.04, types.body * 8));
  const ruleX =
    align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width - ruleWidth : safe.x + (safe.width - ruleWidth) / 2;
  const numeralY = blockTop + labelHeight;

  beginFrame(ctx, frame, { y: 14 * scale });

  if (isPortrait(size)) {
    drawVerticalText(ctx, 'DATA / 01', safe.x + safe.width - types.micro * 0.9, safe.y + safe.height, {
      size: types.micro * 0.82,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      alpha: 0.32,
      tracking: types.micro * 0.14,
      uppercase: true,
    });
  }

  if (label) {
    drawEyebrow(
      ctx,
      truncateText(ctx, label, safe.width * 0.8, { size: types.micro, family: FONT_MONO, weight: 500 }),
      align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width : safe.x + safe.width / 2,
      blockTop + types.micro,
      frame,
      { align, alpha: 0.72 * stageProgress(localTime, 0.02, 0.32) },
    );
  }

  // numeral + prefix/suffix (the numeral wipes up as it counts)
  const numeralProgress = stageProgress(localTime, 0.1, 0.42);
  const numeralX = valueBlockX + (prefix ? prefixW() : 0);
  setFont(ctx, { size: valueSize, weight: 560 });
  if (numeralProgress > 0) {
    clipRect(
      ctx,
      {
        x: numeralX - valueSize * 0.04,
        y: numeralY - valueSize * 0.05,
        width: valueW + valueSize * 0.08,
        height: numeralHeight * Math.min(1, numeralProgress * 1.2),
      },
      () => {
        drawText(ctx, valueText, numeralX, numeralY, {
          size: valueSize,
          weight: 560,
          color: style.color,
          align: 'left',
          baseline: 'top',
          alpha: 0.98,
        });
      },
    );
  }
  const affixAlpha = stageProgress(localTime, 0.2, 0.34);
  if (prefix) {
    drawText(ctx, prefix, valueBlockX, numeralY + numeralHeight * 0.34, {
      size: prefixSizeBase,
      weight: 500,
      color: style.color,
      align: 'left',
      baseline: 'top',
      alpha: 0.62 * affixAlpha,
    });
  }
  if (suffix) {
    drawText(ctx, suffix, numeralX + valueW + gap, numeralY + numeralHeight * 0.34, {
      size: suffixSizeBase,
      weight: 500,
      color: style.color,
      align: 'left',
      baseline: 'top',
      alpha: 0.62 * affixAlpha,
    });
  }

  drawRuleReveal(ctx, ruleX, ruleY, ruleWidth, stageProgress(localTime, 0.24, 0.38), {
    color: style.color,
    width: Math.max(1, types.hairline),
    alpha: 0.8,
    from: align === 'left' ? 'left' : align === 'right' ? 'right' : 'center',
  });

  // tick scale under the rule
  const ticksProgress = stageProgress(localTime, 0.3, 0.42);
  const ticksRect = {
    x: ruleX,
    y: ruleY + types.small * 0.34,
    width: ruleWidth,
    height: ticksHeight,
  };
  if (ticksProgress > 0) {
    clipRect(ctx, { ...ticksRect, width: ticksRect.width * ticksProgress }, () => {
      drawTicks(ctx, ticksRect, {
        count: landscape ? 32 : 20,
        color: style.color,
        alpha: 0.5,
        maxLength: ticksHeight,
        minLength: ticksHeight * 0.28,
        tallEvery: 4,
        seed: 7,
      });
    });
  }

  if (subtext) {
    drawMetaCopy(ctx, subtext, valueBlockX, ruleY + ticksHeight + types.small * 1.35, frame, {
      align: align === 'left' ? 'left' : align === 'right' ? 'right' : 'center',
      size: types.small,
      alpha: 0.62 * stageProgress(localTime, 0.44, 0.34),
    });
  }

  endFrame(ctx);
}

export const statCounter: MotionTemplate = {
  id: 'stat-counter',
  name: 'Stat Counter',
  category: 'data',
  description:
    'Big counted numeral with prefix/suffix, label eyebrow, hairline scale rule and staggered film ticks. Use for numbers, percentages, totals.',
  defaultDuration: 3.2,
  minDuration: 1,
  maxDuration: 12,
  params: PARAMS,
  draw,
};
