/**
 * cta-subscribe — editorial call-to-action: a solid paper button with ink type
 * and a drawn arrow, offset silhouette behind it, supporting line below. Not a
 * rounded web button: sharp corners, hairline offset, type set flush left.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import {
  drawArrow,
  drawPlate,
  drawRevealParagraph,
  drawRule,
  drawText,
  fitText,
  truncateText,
} from '../draw';
import {
  accentParam,
  alignParam,
  booleanParam,
  colorParam,
  positionParam,
  resolveParams,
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
  textParam('text', 'Button label', 'Subscribe'),
  textParam('subtext', 'Supporting line', 'New episodes every Friday'),
  colorParam(),
  accentParam(),
  booleanParam('arrow', 'Show arrow', true),
  alignParam('center'),
  positionParam('bottom', ['bottom', 'center', 'top']),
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
  const label = p.text('text');
  const subtext = p.text('subtext');
  const align = p.select('align', ['left', 'center', 'right'], 'center') as
    | 'left'
    | 'center'
    | 'right';
  const position = p.select('position', ['bottom', 'center', 'top'], 'bottom');
  const showArrow = p.bool('arrow', true);

  const padX = types.body * 1.05;
  const padY = types.body * 0.72;
  const arrowWidth = showArrow ? types.body * 2.1 : 0;
  const arrowGap = showArrow ? types.body * 0.55 : 0;
  const labelLayout = fitText(ctx, label, {
    maxWidth: Math.max(types.body * 4, safe.width * 0.72),
    maxLines: 1,
    startSize: types.title,
    minSize: types.body,
    weight: 560,
    lineHeight: 1.05,
  });
  const labelSize = labelLayout.lines.length > 0 ? labelLayout.size : types.title;
  const labelWidth = labelLayout.width;
  const buttonWidth = Math.min(
    safe.width,
    Math.max(types.body * 8, labelWidth + padX * 2 + arrowWidth + arrowGap),
  );
  const buttonHeight = Math.max(types.body * 2.7, labelSize * 1.5 + padY * 2);
  const buttonX =
    align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width - buttonWidth : safe.x + (safe.width - buttonWidth) / 2;
  const subtextReserve = subtext ? types.small * 2.5 : 0;
  const buttonY =
    position === 'bottom'
      ? safe.y + safe.height - buttonHeight - subtextReserve
      : position === 'top'
        ? safe.y
        : safe.y + (safe.height - buttonHeight) / 2;
  const buttonRect = { x: buttonX, y: buttonY, width: buttonWidth, height: buttonHeight };
  const labelX = buttonX + padX;
  const labelY = buttonY + (buttonHeight - labelSize * 1.05) / 2;
  const arrowStartX = buttonX + buttonWidth - padX - arrowWidth;
  const arrowY = buttonY + buttonHeight / 2;
  const subtextY = buttonY + buttonHeight + types.small * 1.35;

  beginFrame(ctx, frame, { x: 22 * scale });

  // offset silhouette outline behind the plate (hand-set, not a shadow blur)
  const plateProgress = stageProgress(localTime, 0.06, 0.36);
  const offset = Math.max(2, types.hairline * 2.4);
  if (plateProgress > 0) {
    const silhouette = {
      x: buttonRect.x + offset,
      y: buttonRect.y + offset,
      width: buttonRect.width,
      height: buttonRect.height,
    };
    const silhouetteProgress = plateProgress;
    drawRule(ctx, silhouette.x, silhouette.y, silhouette.x + silhouette.width * silhouetteProgress, silhouette.y, {
      color: style.color,
      width: Math.max(1, types.hairline),
      alpha: 0.6,
    });
    drawRule(
      ctx,
      silhouette.x + silhouette.width,
      silhouette.y,
      silhouette.x + silhouette.width,
      silhouette.y + silhouette.height * silhouetteProgress,
      { color: style.color, width: Math.max(1, types.hairline), alpha: 0.6 },
    );
    drawRule(
      ctx,
      silhouette.x + silhouette.width,
      silhouette.y + silhouette.height,
      silhouette.x + silhouette.width * (1 - silhouetteProgress),
      silhouette.y + silhouette.height,
      { color: style.color, width: Math.max(1, types.hairline), alpha: 0.4 },
    );
    drawRule(
      ctx,
      silhouette.x,
      silhouette.y + silhouette.height,
      silhouette.x,
      silhouette.y + silhouette.height * (1 - silhouetteProgress),
      { color: style.color, width: Math.max(1, types.hairline), alpha: 0.4 },
    );
  }

  // solid type-colour plate (inverted button: paper ground, ink label)
  drawPlateWipe(ctx, buttonRect, style.color, plateProgress, 'left', 0.97);

  // label
  const labelProgress = stageProgress(localTime, 0.16, 0.36);
  if (labelLayout.lines[0] && labelProgress > 0) {
    drawText(ctx, labelLayout.lines[0], labelX + (1 - labelProgress) * padX * 0.4, labelY, {
      size: labelSize,
      weight: 560,
      color: style.accent,
      align: 'left',
      baseline: 'top',
      alpha: 0.96 * labelProgress,
    });
  }

  // drawn arrow
  if (showArrow) {
    const arrowProgress = stageProgress(localTime, 0.26, 0.38);
    if (arrowProgress > 0) {
      drawArrow(
        ctx,
        [
          { x: arrowStartX, y: arrowY },
          { x: arrowStartX + arrowWidth - types.small * 0.3, y: arrowY },
        ],
        {
          color: style.accent,
          width: Math.max(1.5, types.hairline * 1.6),
          headSize: types.small * 0.8,
          progress: arrowProgress,
          alpha: 0.92,
        },
      );
    }
  }

  // supporting line under (or above) the button
  if (subtext) {
    drawRevealParagraph(
      ctx,
      truncateText(ctx, subtext, safe.width * 0.9, { size: types.small, weight: 450 }),
      align === 'left' ? buttonX : align === 'right' ? buttonX + buttonWidth : buttonX + buttonWidth / 2,
      subtextY,
      {
        maxWidth: safe.width * 0.9,
        font: { size: types.small, weight: 450 },
        color: style.color,
        align,
        lineHeight: types.small * 1.4,
        progress: stageProgress(localTime, 0.36, 0.34),
        reveal: 'rise',
        alpha: 0.66,
      },
    );
  }

  // index tick at the plate foot, hand-set editorial detail
  const tickProgress = stageProgress(localTime, 0.4, 0.3);
  if (tickProgress > 0) {
    const tickY = buttonRect.y + buttonRect.height + types.hairline * 3;
    drawRule(ctx, buttonRect.x, tickY, buttonRect.x + buttonRect.width * tickProgress, tickY, {
      color: style.color,
      width: Math.max(1, types.hairline),
      alpha: 0.3,
    });
    const plate = { x: buttonRect.x, y: buttonRect.y - types.micro * 1.8, width: types.micro * 1.1, height: types.micro * 1.1 };
    drawPlate(ctx, plate, style.color, 0.5 * tickProgress);
  }

  endFrame(ctx);
}

export const ctaSubscribe: MotionTemplate = {
  id: 'cta-subscribe',
  name: 'CTA Subscribe',
  category: 'overlay',
  description:
    'Editorial call-to-action: solid paper button with ink label, drawn arrow, offset hairline silhouette and supporting line. Sharp corners, bottom or centre.',
  defaultDuration: 3.4,
  minDuration: 1.2,
  maxDuration: 12,
  params: PARAMS,
  draw,
};
