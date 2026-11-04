/**
 * logo-bug — corner monogram: outlined square mark draws itself on, ink plate
 * wipes, monogram settles with a spring, tracked name fades in beside it.
 * Deliberately quiet so it can sit over a long section of footage.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp, pathDraw } from '../anim';
import {
  drawRule,
  drawRuleReveal,
  drawText,
  drawTrackedText,
  fitText,
  FONT_MONO,
  setFont,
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
  textParam('text', 'Monogram', 'M'),
  textParam('subtext', 'Name', 'MittiMotion'),
  colorParam(),
  accentParam(),
  selectParam('position', 'Corner', 'top-right', [
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
  ]),
  numberParam('size', 'Mark size (% of short side)', 3.4, 2.2, 6, 0.1),
];

function strokePolyline(
  ctx: CanvasRenderingContext2D,
  points: { x: number; y: number }[],
  color: string,
  width: number,
  alpha: number,
): void {
  if (points.length < 2) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.globalAlpha = Math.max(0, Math.min(1, (ctx.globalAlpha ?? 1) * alpha));
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x, points[index].y);
  }
  ctx.stroke();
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
  const { types, safe, style } = frame;
  const monogram = p.text('text');
  const name = p.text('subtext');
  const anchor = p.select(
    'position',
    ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
    'top-right',
  );
  const onLeft = anchor.endsWith('left');
  const atTop = anchor.startsWith('top');
  const minDim = Math.min(size.width, size.height);
  const markSize = Math.max(
    types.micro * 1.6,
    (minDim * clamp(p.number('size', 3.4), 2.2, 6)) / 100,
  );
  const gap = types.small * 0.55;
  const nameSize = types.micro * 0.92;
  setFont(ctx, { size: nameSize, weight: 500, family: FONT_MONO });
  const measuredName = name ? ctx.measureText(name.toUpperCase()).width + Math.max(0, Array.from(name).length - 1) * nameSize * 0.14 : 0;
  const totalWidth = markSize + (name ? gap + measuredName : 0);
  const outlinePad = types.hairline * 2.2;
  const blockX = (onLeft ? safe.x : safe.x + safe.width - totalWidth) + (onLeft ? outlinePad : -outlinePad);
  const blockY = (atTop ? safe.y : safe.y + safe.height - markSize) + (atTop ? outlinePad : -outlinePad);
  const markX = onLeft ? blockX : blockX + totalWidth - markSize;
  const textX = onLeft ? markX + markSize + gap : markX - gap;
  const textAlign: 'left' | 'right' = onLeft ? 'left' : 'right';

  beginFrame(ctx, frame, { scaleFrom: 0.02, x: onLeft ? -8 : 8 });

  // outline square draws itself on
  const outlineProgress = stageProgress(localTime, 0.02, 0.46);
  if (outlineProgress > 0) {
    const square = [
      { x: markX - outlinePad, y: blockY + markSize + outlinePad },
      { x: markX - outlinePad, y: blockY - outlinePad },
      { x: markX + markSize + outlinePad, y: blockY - outlinePad },
      { x: markX + markSize + outlinePad, y: blockY + markSize + outlinePad },
      { x: markX - outlinePad, y: blockY + markSize + outlinePad },
    ];
    strokePolyline(
      ctx,
      pathDraw(square, outlineProgress).points,
      style.color,
      Math.max(1, types.hairline),
      0.5,
    );
  }

  // ink plate + monogram
  const plateInset = markSize * 0.12;
  const plateRect = {
    x: markX + plateInset,
    y: blockY + plateInset,
    width: markSize - plateInset * 2,
    height: markSize - plateInset * 2,
  };
  drawPlateWipe(ctx, plateRect, style.accent, stageProgress(localTime, 0.1, 0.36), 'down', 0.94);
  const monogramProgress = stageProgress(localTime, 0.22, 0.4, 'spring');
  if (monogramProgress > 0 && monogram) {
    const monogramLayout = fitText(ctx, monogram.toUpperCase(), {
      maxWidth: plateRect.width * 0.82,
      maxLines: 1,
      startSize: plateRect.width * 0.54,
      minSize: plateRect.width * 0.18,
      weight: 620,
      lineHeight: 1,
    });
    drawText(
      ctx,
      monogramLayout.lines[0] ?? '',
      plateRect.x + plateRect.width / 2,
      plateRect.y + plateRect.height / 2 + monogramLayout.size * 0.03,
      {
        size: monogramLayout.size,
        weight: 620,
        color: style.color,
        align: 'center',
        baseline: 'middle',
        alpha: Math.min(1, monogramProgress) * 0.97,
      },
    );
  }

  // name + small rule
  if (name) {
    const nameProgress = stageProgress(localTime, 0.24, 0.4);
    const stackDirection = atTop ? 1 : -1;
    drawTrackedText(
      ctx,
      name,
      textX,
      blockY + markSize / 2,
      {
        size: nameSize,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        align: textAlign,
        baseline: 'middle',
        alpha: 0.66 * nameProgress,
        tracking: nameSize * 0.14,
        uppercase: true,
      },
    );
    drawRuleReveal(
      ctx,
      onLeft ? textX : textX - measuredName,
      blockY + markSize / 2 + nameSize * 1.25 * stackDirection,
      measuredName,
      stageProgress(localTime, 0.34, 0.36),
      {
        color: style.color,
        width: Math.max(1, types.hairline * 0.8),
        alpha: 0.34,
        from: onLeft ? 'left' : 'right',
      },
    );
    // tiny index tick below the rule
    drawText(ctx, 'BUG / 01', onLeft ? textX : textX, blockY + markSize / 2 + nameSize * 2.35 * stackDirection, {
      size: types.micro * 0.72,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      align: textAlign,
      alpha: 0.28 * nameProgress,
    });
  }

  // a quiet corner crop tick to anchor the bug in the frame
  const tickProgress = stageProgress(localTime, 0.3, 0.36);
  if (tickProgress > 0) {
    const cornerX = onLeft ? safe.x : safe.x + safe.width;
    const cornerY = atTop ? blockY - types.hairline * 2 : blockY + markSize + types.hairline * 2;
    drawRule(
      ctx,
      onLeft ? cornerX : cornerX - types.small * tickProgress,
      cornerY,
      onLeft ? cornerX + types.small * tickProgress : cornerX,
      cornerY,
      { color: style.color, width: Math.max(1, types.hairline), alpha: 0.26 },
    );
  }

  endFrame(ctx);
}

export const logoBug: MotionTemplate = {
  id: 'logo-bug',
  name: 'Logo Bug',
  category: 'overlay',
  description:
    'Corner monogram bug: outlined square draws on, ink plate wipes, monogram springs in, tracked name and hairline settle beside it. Four corner anchors.',
  defaultDuration: 5,
  minDuration: 1.4,
  maxDuration: 30,
  params: PARAMS,
  draw,
};
