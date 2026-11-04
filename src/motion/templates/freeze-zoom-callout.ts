/**
 * freeze-zoom-callout — freeze-frame treatment: crop marks assemble around the
 * safe frame, a zoom box brackets the target, a film tick column runs down the
 * edge, and the badge types on "FREEZE ×1.4" with a timecode readout.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp, hash01, typewriter } from '../anim';
import {
  drawCornerBrackets,
  drawCrosshair,
  drawRevealParagraph,
  drawRule,
  drawRuleReveal,
  drawText,
  drawTrackedText,
  fitText,
  FONT_MONO,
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
  textParam('text', 'Label', 'Freeze frame'),
  textParam('subtext', 'Subtext', 'Hold for 2 seconds'),
  textParam('timecode', 'Timecode', '00:04:12'),
  numberParam('zoom', 'Zoom (×)', 1.4, 1.1, 3, 0.1),
  numberParam('targetX', 'Target X (0–1)', 0.62, 0.05, 0.95, 0.01),
  numberParam('targetY', 'Target Y (0–1)', 0.46, 0.05, 0.95, 0.01),
  colorParam(),
  accentParam(),
  selectParam('position', 'Badge corner', 'bottom-left', [
    'bottom-left',
    'bottom-right',
    'top-left',
    'top-right',
  ]),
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
  const timecode = p.text('timecode');
  const zoom = clamp(p.number('zoom', 1.4), 1.1, 3);
  const anchor = p.select(
    'position',
    ['bottom-left', 'bottom-right', 'top-left', 'top-right'],
    'bottom-left',
  );
  const onLeft = anchor.endsWith('left');
  const atTop = anchor.startsWith('top');
  const landscape = size.width > size.height;
  const minDim = Math.min(size.width, size.height);

  const targetX = clamp(clamp(p.number('targetX', 0.62), 0.06, 0.94) * size.width, safe.x, safe.x + safe.width);
  const targetY = clamp(clamp(p.number('targetY', 0.46), 0.06, 0.94) * size.height, safe.y, safe.y + safe.height);

  const boxWidth = Math.min(minDim * 0.3, safe.width * 0.42);
  const boxHeight = boxWidth * 0.7;
  const boxX = clamp(targetX - boxWidth / 2, safe.x, safe.x + safe.width - boxWidth);
  const boxY = clamp(targetY - boxHeight / 2, safe.y, safe.y + safe.height - boxHeight);
  const boxCentre = { x: boxX + boxWidth / 2, y: boxY + boxHeight / 2 };

  const pad = types.body * 0.6;
  const labelMaxWidth = landscape ? safe.width * 0.38 : safe.width * 0.72;
  const textLayout = fitText(ctx, text, {
    maxWidth: Math.max(types.body * 3, labelMaxWidth - pad * 2),
    maxLines: 2,
    startSize: types.lead,
    minSize: types.small,
    weight: 520,
    lineHeight: 1.1,
  });
  const timecodeHeight = types.micro * 1.9;
  const subHeight = subtext ? types.micro * 1.9 : 0;
  const monoLineHeight = types.micro * 1.9;
  const badgeWidth = Math.min(
    safe.width,
    Math.max(types.body * 9, textLayout.width + pad * 2 + types.mono * 2.2),
  );
  const badgeHeight =
    pad * 0.75 + monoLineHeight + textLayout.height + subHeight + timecodeHeight + pad * 0.8;
  const badgeX = onLeft ? safe.x : safe.x + safe.width - badgeWidth;
  const badgeY = atTop ? safe.y : safe.y + safe.height - badgeHeight;
  const labelTop = badgeY + pad * 0.75 + monoLineHeight + types.micro * 0.2;

  beginFrame(ctx, frame, { scaleFrom: 0.015, y: 16 * scale });

  // crop marks around the whole safe frame
  const frameProgress = stageProgress(localTime, 0.0, 0.62);
  drawCornerBrackets(ctx, safe, {
    color: style.color,
    length: types.h2 * 0.5,
    width: Math.max(1, types.hairline * 1.1),
    progress: frameProgress,
    alpha: 0.5,
  });
  // centre edge ticks
  const edgeTickLength = types.small * 0.9 * Math.min(1, frameProgress * 1.6);
  const midX = safe.x + safe.width / 2;
  const midY = safe.y + safe.height / 2;
  drawRule(ctx, midX - edgeTickLength / 2, safe.y, midX + edgeTickLength / 2, safe.y, {
    color: style.color,
    width: Math.max(1, types.hairline * 0.8),
    alpha: 0.4,
  });
  drawRule(ctx, midX - edgeTickLength / 2, safe.y + safe.height, midX + edgeTickLength / 2, safe.y + safe.height, {
    color: style.color,
    width: Math.max(1, types.hairline * 0.8),
    alpha: 0.4,
  });
  drawRule(ctx, safe.x, midY - edgeTickLength / 2, safe.x, midY + edgeTickLength / 2, {
    color: style.color,
    width: Math.max(1, types.hairline * 0.8),
    alpha: 0.4,
  });
  drawRule(ctx, safe.x + safe.width, midY - edgeTickLength / 2, safe.x + safe.width, midY + edgeTickLength / 2, {
    color: style.color,
    width: Math.max(1, types.hairline * 0.8),
    alpha: 0.4,
  });

  // film tick column on the free edge
  const ticksProgress = stageProgress(localTime, 0.14, 0.42);
  const tickX = onLeft ? safe.x + safe.width : safe.x;
  for (let index = 0; index < 14; index += 1) {
    const y = safe.y + (safe.height * (index + 0.5)) / 14;
    const length = types.micro * (0.3 + 0.8 * hash01(index * 17 + 5));
    drawRule(
      ctx,
      onLeft ? tickX - length * ticksProgress : tickX + length * ticksProgress,
      y,
      tickX,
      y,
      { color: style.color, width: Math.max(1, types.hairline * 0.8), alpha: 0.3 * ticksProgress },
    );
  }

  // zoom box + crosshair
  const boxProgress = stageProgress(localTime, 0.12, 0.5);
  drawCornerBrackets(
    ctx,
    { x: boxX, y: boxY, width: boxWidth, height: boxHeight },
    {
      color: style.color,
      length: boxWidth * 0.16,
      width: Math.max(1.2, types.hairline * 1.5),
      progress: boxProgress,
      alpha: 0.95,
    },
  );
  const crosshairProgress = stageProgress(localTime, 0.26, 0.34);
  if (crosshairProgress > 0) {
    drawCrosshair(ctx, boxCentre.x, boxCentre.y, {
      color: style.color,
      width: Math.max(1, types.hairline * 1.2),
      alpha: 0.8 * crosshairProgress,
      size: types.small * 0.7,
      gap: types.micro * 0.55,
    });
  }

  // badge plate
  drawPlateWipe(
    ctx,
    { x: badgeX, y: badgeY, width: badgeWidth, height: badgeHeight },
    style.accent,
    stageProgress(localTime, 0.06, 0.4),
    atTop ? 'down' : 'up',
    0.93,
  );

  // typed freeze line
  const zoomLabel = `FREEZE ×${zoom.toFixed(1)}`;
  const typed = typewriter(zoomLabel, stageProgress(localTime, 0.24, 0.5), { cursor: false });
  drawTrackedText(ctx, typed.text, badgeX + pad, badgeY + pad * 0.72 + types.micro, {
    size: types.micro,
    weight: 500,
    family: FONT_MONO,
    color: style.color,
    alpha: 0.72,
    tracking: types.micro * 0.16,
    uppercase: true,
  });
  if (typed.cursorVisible) {
    drawRule(
      ctx,
      badgeX + pad + types.micro * 0.4 + typed.visibleChars * types.micro * 0.72,
      badgeY + pad * 0.72 + types.micro * 0.2,
      badgeX + pad + types.micro * 0.4 + typed.visibleChars * types.micro * 0.72,
      badgeY + pad * 0.72 + types.micro * 1.5,
      { color: style.color, width: Math.max(1, types.hairline), alpha: 0.6 },
    );
  }

  // label + subtext
  drawRevealParagraph(ctx, text, badgeX + pad, labelTop, {
    maxWidth: Math.max(types.body * 3, badgeWidth - pad * 2),
    font: { size: textLayout.size, weight: 520 },
    color: style.color,
    align: 'left',
    lineHeight: textLayout.lineHeight,
    progress: stageProgress(localTime, 0.3, 0.4),
    reveal: 'rise',
    alpha: 0.97,
  });
  if (subtext) {
    drawText(
      ctx,
      truncateText(ctx, subtext, badgeWidth - pad * 2, { size: types.micro, weight: 450 }),
      badgeX + pad,
      labelTop + textLayout.height + types.micro * 0.9,
      {
        size: types.micro * 0.96,
        weight: 450,
        color: style.color,
        alpha: 0.6 * stageProgress(localTime, 0.4, 0.34),
      },
    );
  }

  // timecode footer inside the badge
  const timecodeY = badgeY + badgeHeight - pad * 0.68;
  drawRuleReveal(
    ctx,
    badgeX + pad,
    timecodeY - types.micro * 1.05,
    badgeWidth - pad * 2,
    stageProgress(localTime, 0.42, 0.34),
    { color: style.color, width: Math.max(1, types.hairline * 0.8), alpha: 0.32, from: 'left' },
  );
  drawText(ctx, timecode || '00:00:00', badgeX + pad, timecodeY, {
    size: types.micro * 0.9,
    weight: 500,
    family: FONT_MONO,
    color: style.color,
    align: 'left',
    alpha: 0.56 * stageProgress(localTime, 0.46, 0.32),
  });
  drawText(ctx, `${Math.round(zoom * 100)}%`, badgeX + badgeWidth - pad, timecodeY, {
    size: types.micro * 0.9,
    weight: 500,
    family: FONT_MONO,
    color: style.color,
    align: 'right',
    alpha: 0.4 * stageProgress(localTime, 0.46, 0.32),
  });

  endFrame(ctx);
}

export const freezeZoomCallout: MotionTemplate = {
  id: 'freeze-zoom-callout',
  name: 'Freeze Zoom Callout',
  category: 'callout',
  description:
    'Freeze-frame treatment: crop marks and edge ticks around the frame, a bracketed zoom box over a normalised target, and a typed FREEZE badge with timecode readout. Four badge corners.',
  defaultDuration: 3.2,
  minDuration: 1.2,
  maxDuration: 12,
  params: PARAMS,
  draw,
};
