/**
 * end-card — closing editorial card: eyebrow between two rules, big closing
 * line, a full-measure rule and a three-column mono meta row. Corner brackets
 * assemble the frame. Reads as a designed sign-off, not a default "thanks".
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import {
  drawCornerBrackets,
  drawRevealParagraph,
  drawRuleReveal,
  drawText,
  drawTrackedText,
  fitText,
  FONT_MONO,
  truncateText,
  type TextLayout,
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
  endFrame,
  motionFrame,
  stageProgress,
} from './helpers';

const PARAMS: MotionParam[] = [
  textParam('text', 'Closing line', 'THANKS FOR WATCHING'),
  textParam('subtext', 'Subtext', 'Full project files in the description'),
  textParam('eyebrow', 'Eyebrow', 'MITTI MOTION'),
  textParam('handle', 'Handle / URL', '@aarav.runs'),
  colorParam(),
  accentParam(),
  alignParam('center'),
  positionParam('center', ['center', 'bottom']),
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
  const text = p.text('text');
  const subtext = p.text('subtext');
  const eyebrow = p.text('eyebrow');
  const handle = p.text('handle');
  const align = p.select('align', ['left', 'center', 'right'], 'center') as
    | 'left'
    | 'center'
    | 'right';
  const position = p.select('position', ['center', 'bottom'], 'center');
  const landscape = size.width > size.height;
  const centreX =
    align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width : safe.x + safe.width / 2;

  const maxWidth = safe.width * (landscape ? 0.7 : 0.94);
  const emptyTitle: TextLayout = {
    lines: [],
    lineHeight: types.h1 * 1.06,
    width: 0,
    height: 0,
    size: types.h1,
  };
  const titleLayout = text.trim()
    ? fitText(ctx, text, {
        maxWidth,
        maxLines: landscape ? 2 : 3,
        startSize: types.h1,
        minSize: types.title,
        weight: 520,
        lineHeight: 1.06,
      })
    : emptyTitle;
  const titleHeight = titleLayout.height;
  const eyebrowHeight = eyebrow ? types.micro * 2.3 : 0;
  const ruleGap = types.small * 1.8;
  const metaHeight = types.micro * 2.4;
  const subHeight = subtext ? types.small * 2.2 : 0;
  const blockHeight = eyebrowHeight + titleHeight + ruleGap + subHeight + metaHeight;
  const blockTop =
    position === 'bottom'
      ? safe.y + safe.height - blockHeight
      : safe.y + Math.max(0, (safe.height - blockHeight) / 2);

  const eyebrowY = blockTop + types.micro;
  const titleTop = blockTop + eyebrowHeight;
  const subTop = titleTop + titleHeight + types.small * 0.55;
  const ruleY = subTop + subHeight + types.small * 0.55;
  const metaY = ruleY + types.micro * 1.7;

  beginFrame(ctx, frame, { y: 18 * scale, scaleFrom: 0.014 });

  // eyebrow, flanked by rules that grow outward from the label
  const eyebrowProgress = stageProgress(localTime, 0.04, 0.36);
  if (eyebrow) {
    const eyebrowWidth = drawTrackedText(ctx, eyebrow, centreX, eyebrowY, {
      size: types.micro,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      align: 'center',
      alpha: 0.66 * eyebrowProgress,
      tracking: types.micro * 0.2,
      uppercase: true,
    });
    const ruleLength = Math.max(0, Math.min((safe.width - eyebrowWidth) / 2 - types.small, safe.width * 0.3));
    drawRuleReveal(
      ctx,
      safe.x,
      eyebrowY - types.micro * 0.28,
      ruleLength,
      eyebrowProgress,
      { color: style.color, width: Math.max(1, types.hairline * 0.84), alpha: 0.34, from: 'left' },
    );
    drawRuleReveal(
      ctx,
      safe.x + safe.width - ruleLength,
      eyebrowY - types.micro * 0.28,
      ruleLength,
      eyebrowProgress,
      { color: style.color, width: Math.max(1, types.hairline * 0.84), alpha: 0.34, from: 'right' },
    );
  }

  // closing line rises
  drawRevealParagraph(ctx, text, centreX, titleTop, {
    maxWidth,
    font: { size: titleLayout.size > 0 ? titleLayout.size : types.h1, weight: 520 },
    color: style.color,
    align,
    lineHeight: titleLayout.lineHeight,
    progress: stageProgress(localTime, 0.12, Math.max(0.45, frame.life.enterDuration)),
    reveal: 'rise',
    alpha: 0.98,
  });

  if (subtext) {
    drawTrackedText(
      ctx,
      truncateText(ctx, subtext, safe.width * 0.86, { size: types.small, weight: 450 }),
      align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width : safe.x + safe.width / 2,
      subTop + types.small,
      {
        size: types.small,
        weight: 450,
        color: style.color,
        align,
        alpha: 0.6 * stageProgress(localTime, 0.3, 0.36),
        tracking: 0,
      },
    );
  }

  // full measure rule
  drawRuleReveal(
    ctx,
    safe.x,
    ruleY,
    safe.width,
    stageProgress(localTime, 0.26, 0.42),
    {
      color: style.color,
      width: Math.max(1, types.hairline),
      alpha: 0.7,
      from: 'center',
    },
  );

  // three-column mono meta row
  const metaProgress = stageProgress(localTime, 0.36, 0.38);
  if (metaProgress > 0) {
    drawText(
      ctx,
      truncateText(ctx, handle, safe.width * 0.32, {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
      }),
      safe.x,
      metaY,
      {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        align: 'left',
        alpha: 0.62 * metaProgress,
      },
    );
    drawText(ctx, 'EPISODE 04', centreX, metaY, {
      size: types.micro,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      align: 'center',
      alpha: 0.5 * metaProgress,
    });
    drawText(ctx, 'MITTI / V2', safe.x + safe.width, metaY, {
      size: types.micro,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      align: 'right',
      alpha: 0.5 * metaProgress,
    });
  }

  // bracket frame
  drawCornerBrackets(ctx, safe, {
    color: style.color,
    length: types.h2 * 0.62,
    width: Math.max(1, types.hairline * 1.2),
    progress: stageProgress(localTime, 0.02, 0.66),
    alpha: 0.46,
  });

  endFrame(ctx);
}

export const endCard: MotionTemplate = {
  id: 'end-card',
  name: 'End Card',
  category: 'end-card',
  description:
    'Closing sign-off: eyebrow between rules, big closing line, full-measure rule, three-column mono meta row and an assembling bracket frame.',
  defaultDuration: 5,
  minDuration: 1.8,
  maxDuration: 20,
  params: PARAMS,
  draw,
};
