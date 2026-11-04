/**
 * kinetic-title — editorial title card: tracked eyebrow, oversized display
 * type with alternating filled/outlined lines, a rule and a film-tick foot.
 * Type wipes in line by line; the composition is deliberately left/centre/
 * right flexible so it works on 9:16, 16:9 and 1:1.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { maskReveal, stagger } from '../anim';
import {
  clipRect,
  drawRule,
  drawRuleReveal,
  drawText,
  drawTicks,
  drawVerticalText,
  fitText,
  FONT_MONO,
  isPortrait,
  setFont,
  type TextLayout,
} from '../draw';
import {
  alignParam,
  colorParam,
  accentParam,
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
  textParam('text', 'Headline', 'CUT ON THE BEAT'),
  textParam('subtext', 'Subtext', 'A film by Aarav'),
  textParam('eyebrow', 'Eyebrow', 'EPISODE 04 / SIDE A'),
  colorParam(),
  accentParam(),
  alignParam('left'),
  positionParam('center', ['top', 'center', 'bottom']),
];

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    size: number;
    weight: number;
    color: string;
    align: 'left' | 'center' | 'right';
    lineWidth: number;
    alpha: number;
  },
): void {
  if (!text) return;
  ctx.save();
  setFont(ctx, { size: options.size, weight: options.weight });
  ctx.strokeStyle = options.color;
  ctx.lineWidth = options.lineWidth;
  ctx.globalAlpha = Math.max(0, Math.min(1, (ctx.globalAlpha ?? 1) * options.alpha));
  ctx.textAlign = options.align;
  ctx.textBaseline = 'top';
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
  const align = p.select('align', ['left', 'center', 'right'], 'left') as
    | 'left'
    | 'center'
    | 'right';
  const position = p.select('position', ['top', 'center', 'bottom'], 'center');
  const text = p.text('text');
  const subtext = p.text('subtext');
  const eyebrow = p.text('eyebrow');
  const landscape = size.width > size.height;

  const maxWidth = landscape ? safe.width * 0.76 : safe.width;
  const headline: TextLayout = fitText(ctx, text, {
    maxWidth,
    maxLines: landscape ? 2 : 3,
    startSize: types.display,
    minSize: types.title * 0.72,
    weight: 520,
    lineHeight: 1.02,
  });
  const lineHeight = headline.lineHeight;
  const headlineHeight = headline.lines.length > 0 ? headline.height : types.display * 1.02;
  const eyebrowHeight = eyebrow ? types.micro * 1.9 : 0;
  const ruleSpace = types.small * 2.1;
  const subHeight = subtext ? types.body * 1.5 : 0;
  const footHeight = types.micro * 1.5;
  const blockHeight = eyebrowHeight + headlineHeight + ruleSpace + subHeight + footHeight;

  const blockTop =
    position === 'top'
      ? safe.y
      : position === 'bottom'
        ? safe.y + safe.height - blockHeight
        : safe.y + Math.max(0, (safe.height - blockHeight) / 2);

  const x = align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width : safe.x + safe.width / 2;
  const ruleWidth = Math.min(maxWidth, safe.width);
  const ruleX =
    align === 'left' ? x : align === 'right' ? x - ruleWidth : x - ruleWidth / 2;
  const ruleY = blockTop + eyebrowHeight + headlineHeight + types.small * 0.55;

  beginFrame(ctx, frame, { y: 16 * scale });

  // vertical folio on portrait frames only — the margins are too tight on 16:9
  if (isPortrait(size)) {
    drawVerticalText(ctx, 'MITTI MOTION / TITLES', safe.x + safe.width - types.micro * 0.9, safe.y + safe.height, {
      size: types.micro * 0.86,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      alpha: 0.34,
      tracking: types.micro * 0.14,
      uppercase: true,
    });
  }

  // eyebrow + a rule that grows out of it
  const eyebrowEase = stageProgress(localTime, 0.02, 0.34);
  if (eyebrow) {
    const eyebrowWidth = drawEyebrow(
      ctx,
      eyebrow,
      x,
      blockTop + types.micro,
      frame,
      { alpha: 0.72 * eyebrowEase, align },
    );
    const ruleStart =
      align === 'left' ? x + eyebrowWidth + types.small * 0.8 : align === 'right' ? x - eyebrowWidth - types.small * 0.8 : x + eyebrowWidth / 2 + types.small * 0.8;
    const ruleEnd = align === 'right' ? safe.x : safe.x + safe.width;
    if (align !== 'center' && Math.abs(ruleEnd - ruleStart) > 1) {
      drawRuleReveal(
        ctx,
        Math.min(ruleStart, ruleEnd),
        blockTop + types.micro * 0.72,
        Math.abs(ruleEnd - ruleStart),
        stageProgress(localTime, 0.1, 0.42),
        { color: style.color, width: Math.max(1, types.hairline * 0.7), alpha: 0.28, from: 'left' },
      );
    }
  }

  // headline: lines wipe in, alternate filled / outlined for typographic rhythm
  let cursorY = blockTop + eyebrowHeight;
  const headlineProgress = stageProgress(localTime, 0.16, Math.max(0.34, frame.life.enterDuration * 0.92));
  const lineCount = headline.lines.length;
  for (let index = 0; index < lineCount; index += 1) {
    const line = headline.lines[index];
    const lineProgress = stagger(index, Math.max(1, lineCount), headlineProgress, { spread: 0.42 });
    const lineRect = {
      x: ruleX,
      y: cursorY - lineHeight * 0.08,
      width: Math.max(ruleWidth, 1),
      height: lineHeight * 1.12,
    };
    if (line) {
      clipRect(ctx, maskReveal(lineProgress, lineRect, { direction: 'left' }), () => {
        const drawY = cursorY + (1 - lineProgress) * lineHeight * 0.16;
        if (index % 2 === 1) {
          drawOutlinedText(ctx, line, x, drawY, {
            size: headline.size,
            weight: 520,
            color: style.color,
            align,
            lineWidth: Math.max(1, types.hairline * 1.5),
            alpha: 0.92,
          });
        } else {
          drawText(ctx, line, x, drawY, {
            size: headline.size,
            weight: 520,
            color: style.color,
            align,
            baseline: 'top',
            alpha: 0.98,
          });
        }
      });
    }
    cursorY += lineHeight;
  }

  // rule + index + supporting copy
  const ruleProgress = stageProgress(localTime, 0.3, 0.4);
  drawRuleReveal(ctx, ruleX, ruleY, ruleWidth, ruleProgress, {
    color: style.color,
    width: Math.max(1, types.hairline),
    alpha: 0.82,
    from: align === 'right' ? 'right' : align === 'left' ? 'left' : 'center',
  });
  if (subtext) {
    drawMetaCopy(ctx, subtext, x, ruleY + types.body * 0.92, frame, {
      size: types.small,
      align,
      alpha: 0.66 * stageProgress(localTime, 0.42, 0.34),
    });
  }
  const footProgress = stageProgress(localTime, 0.5, 0.36);
  if (footProgress > 0) {
    const footY = safe.y + safe.height - types.micro * 0.4;
    const footRect = {
      x: align === 'right' ? safe.x + safe.width * 0.35 : safe.x,
      y: footY - types.micro,
      width: safe.width * 0.65,
      height: types.micro,
    };
    clipRect(ctx, { ...footRect, width: footRect.width * footProgress }, () => {
      drawTicks(ctx, footRect, {
        count: landscape ? 46 : 28,
        color: style.color,
        alpha: 0.3,
        maxLength: types.micro * 0.9,
        minLength: types.micro * 0.3,
        tallEvery: 5,
        seed: 3,
      });
    });
    drawText(
      ctx,
      `${String(Math.max(1, lineCount)).padStart(2, '0')} / ${String(
        Math.max(1, Math.ceil(text.split(/\s+/).filter(Boolean).length / 3)),
      ).padStart(2, '0')}`,
      align === 'right' ? safe.x : safe.x + safe.width,
      footY - types.micro * 1.95,
      {
        size: types.micro * 0.85,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        align: align === 'right' ? 'left' : 'right',
        alpha: 0.46 * footProgress,
      },
    );
  }
  drawRule(ctx, safe.x, safe.y + safe.height, safe.x + safe.width * footProgress, safe.y + safe.height, {
    color: style.color,
    width: Math.max(1, types.hairline * 0.8),
    alpha: 0.3,
  });

  endFrame(ctx);
}

export const kineticTitle: MotionTemplate = {
  id: 'kinetic-title',
  name: 'Kinetic Title',
  category: 'title',
  description:
    'Editorial headline card with tracked eyebrow, alternating filled/outlined display lines, rule and film-tick foot. Left, centre or right aligned; wipes in line by line.',
  defaultDuration: 3.6,
  minDuration: 1.2,
  maxDuration: 12,
  params: PARAMS,
  draw,
};
