/**
 * callout-arrow — label plate, elbow arrow and reticle pointing at a spot in
 * the frame. The ring draws on, then the arrow path-draws, then the label
 * reveals. Target is normalised 0..1 so the same instance works at any size.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp } from '../anim';
import {
  drawArrow,
  drawCrosshair,
  drawPlate,
  drawRevealParagraph,
  drawRing,
  drawRule,
  drawText,
  drawTrackedText,
  fitText,
  FONT_MONO,
  truncateText,
} from '../draw';
import {
  accentParam,
  booleanParam,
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
  textParam('text', 'Label', 'This cut'),
  textParam('subtext', 'Subtext', '0.4s earlier'),
  numberParam('targetX', 'Target X (0–1)', 0.62, 0.05, 0.95, 0.01),
  numberParam('targetY', 'Target Y (0–1)', 0.42, 0.05, 0.95, 0.01),
  colorParam(),
  accentParam(),
  booleanParam('plate', 'Ink plate', true),
  selectParam('side', 'Label side', 'left', ['left', 'right']),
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
  const side = p.select('side', ['left', 'right'], 'left');
  const usePlate = p.bool('plate', true);
  const landscape = size.width > size.height;

  const ringRadius = types.body * 1.05;
  const targetX = clamp(clamp(p.number('targetX', 0.62), 0.06, 0.94) * size.width, ringRadius * 1.15, size.width - ringRadius * 1.15);
  const targetY = clamp(clamp(p.number('targetY', 0.42), 0.06, 0.94) * size.height, ringRadius * 1.15, size.height - ringRadius * 1.15);

  const pad = types.body * 0.62;
  const labelMaxWidth = (landscape ? safe.width * 0.34 : safe.width * 0.6) - pad * 2;
  const textLayout = fitText(ctx, text, {
    maxWidth: Math.max(types.body * 3, labelMaxWidth),
    maxLines: 2,
    startSize: types.title,
    minSize: types.small,
    weight: 520,
    lineHeight: 1.08,
  });
  const plateWidth = Math.min(
    safe.width,
    Math.max(types.body * 6, textLayout.width + pad * 2 + types.micro * 1.4),
  );
  const plateHeight =
    pad * 0.85 + textLayout.height + (subtext ? types.micro * 1.7 : 0) + pad * 0.9;
  const plateX = side === 'left' ? safe.x : safe.x + safe.width - plateWidth;
  const plateY = safe.y + safe.height - plateHeight;
  const labelTop = plateY + pad * 0.85;

  beginFrame(ctx, frame, { y: 20 * scale });

  // reticle: ring sweep, then crosshair ticks
  const ringProgress = stageProgress(localTime, 0.02, 0.4);
  if (ringProgress > 0) {
    drawRing(ctx, targetX, targetY, ringRadius, {
      color: style.color,
      width: Math.max(1.2, types.hairline * 1.4),
      alpha: 0.92,
      startAngle: -Math.PI / 2,
      endAngle: -Math.PI / 2 + Math.PI * 2 * ringProgress,
    });
    drawRing(ctx, targetX, targetY, ringRadius * 0.62, {
      color: style.color,
      width: Math.max(1, types.hairline * 0.8),
      alpha: 0.4 * ringProgress,
      dash: [types.micro * 0.45, types.micro * 0.45],
    });
  }
  const crosshairProgress = stageProgress(localTime, 0.16, 0.34);
  if (crosshairProgress > 0) {
    drawCrosshair(ctx, targetX, targetY, {
      color: style.color,
      width: Math.max(1.2, types.hairline * 1.2),
      alpha: 0.9 * crosshairProgress,
      size: types.body * 0.85,
      gap: ringRadius * 0.36,
    });
  }

  // elbow arrow from the label plate to the reticle
  const arrowProgress = stageProgress(localTime, 0.2, Math.max(0.4, frame.life.enterDuration));
  if (arrowProgress > 0) {
    const arrowStartX =
      side === 'left' ? plateX + plateWidth + types.small * 0.65 : plateX - types.small * 0.65;
    const arrowStartY = plateY + pad * 1.05;
    const bendX = targetX;
    const gap = ringRadius + types.small * 0.9;
    const endY = targetY + (targetY < arrowStartY ? gap : -gap);
    drawArrow(
      ctx,
      [
        { x: arrowStartX, y: arrowStartY },
        { x: bendX, y: arrowStartY },
        { x: bendX, y: endY },
      ],
      {
        color: style.color,
        width: Math.max(1.2, types.hairline * 1.2),
        headSize: types.small * 0.75,
        progress: arrowProgress,
        alpha: 0.9,
      },
    );
  }

  // label plate + copy
  const plateProgress = stageProgress(localTime, 0.04, 0.4);
  if (usePlate) {
    drawPlateWipe(ctx, { x: plateX, y: plateY, width: plateWidth, height: plateHeight }, style.accent, plateProgress, 'up', 0.92);
  } else {
    drawRule(ctx, plateX, plateY, plateX + plateWidth * plateProgress, plateY, {
      color: style.color,
      width: Math.max(1, types.hairline),
      alpha: 0.7,
    });
  }
  drawRevealParagraph(ctx, text, plateX + plateWidth / 2, labelTop, {
    maxWidth: Math.max(types.body * 3, plateWidth - pad * 2),
    font: { size: textLayout.size, weight: 520 },
    color: style.color,
    align: 'center',
    lineHeight: textLayout.lineHeight,
    progress: stageProgress(localTime, 0.16, 0.4),
    reveal: 'rise',
    alpha: usePlate ? 0.97 : 1,
  });
  if (subtext) {
    drawTrackedText(
      ctx,
      truncateText(ctx, subtext, plateWidth - pad * 2, {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
      }),
      plateX + plateWidth / 2,
      labelTop + textLayout.height + types.micro * 1.3,
      {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        align: 'center',
        alpha: (usePlate ? 0.62 : 0.78) * stageProgress(localTime, 0.3, 0.34),
        tracking: types.micro * 0.14,
        uppercase: true,
      },
    );
  }

  // a small mono index on the plate edge for the technical editorial feel
  drawText(ctx, '01', side === 'left' ? plateX + plateWidth - pad * 0.4 : plateX + pad * 0.4, plateY + plateHeight - pad * 0.42, {
    size: types.micro * 0.78,
    weight: 500,
    family: FONT_MONO,
    color: style.color,
    align: side === 'left' ? 'right' : 'left',
    alpha: 0.4 * plateProgress,
  });
  drawPlate(ctx, { x: plateX, y: plateY, width: types.micro * 0.28, height: plateHeight * plateProgress }, style.color, 0.7);

  endFrame(ctx);
}

export const calloutArrow: MotionTemplate = {
  id: 'callout-arrow',
  name: 'Callout Arrow',
  category: 'callout',
  description:
    'Label plate with elbow arrow and reticle pointing at a normalised target. Ring and crosshair draw on, arrow path-draws, label reveals. Left or right label.',
  defaultDuration: 3.6,
  minDuration: 1.4,
  maxDuration: 12,
  params: PARAMS,
  draw,
};
