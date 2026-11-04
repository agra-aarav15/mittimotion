/**
 * cursor-highlight — reticle focus on a point: dashed inner ring, corner
 * brackets, crosshair and a label plate, plus an optional mono coordinate
 * readout. The outer ring breathes on a slow deterministic pulse.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp, pulse } from '../anim';
import {
  drawCornerBrackets,
  drawCrosshair,
  drawRevealParagraph,
  drawRing,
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
  booleanParam,
  colorParam,
  numberParam,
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
  textParam('text', 'Label', 'Zoom in here'),
  textParam('subtext', 'Subtext', 'Hold 3 frames'),
  numberParam('targetX', 'Target X (0–1)', 0.62, 0.05, 0.95, 0.01),
  numberParam('targetY', 'Target Y (0–1)', 0.5, 0.05, 0.95, 0.01),
  numberParam('radius', 'Highlight radius (% of short side)', 12, 6, 30, 1),
  numberParam('pulseBpm', 'Pulse (bpm)', 84, 40, 160, 1),
  colorParam(),
  accentParam(),
  booleanParam('coords', 'Show coordinates', true),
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
  const showCoords = p.bool('coords', true);
  const minDim = Math.min(size.width, size.height);
  const radius = clamp((minDim * clamp(p.number('radius', 12), 6, 30)) / 100, types.body, minDim * 0.3);
  const pulseBpm = p.number('pulseBpm', 84);
  const pulseValue = pulse(localTime, { bpm: pulseBpm, decay: 4.5 });

  const targetXRaw = clamp(p.number('targetX', 0.62), 0.05, 0.95);
  const targetYRaw = clamp(p.number('targetY', 0.5), 0.05, 0.95);
  const targetX = clamp(targetXRaw * size.width, radius * 1.3, size.width - radius * 1.3);
  const targetY = clamp(targetYRaw * size.height, radius * 1.3, size.height - radius * 1.3);

  const ringRadius = radius * (1 + 0.018 * pulseValue);
  const pad = types.body * 0.58;
  const textLayout = fitText(ctx, text, {
    maxWidth: Math.max(types.body * 3, safe.width * 0.4 - pad * 2),
    maxLines: 2,
    startSize: types.lead,
    minSize: types.small,
    weight: 520,
    lineHeight: 1.1,
  });
  const plateWidth = Math.min(
    safe.width * 0.54,
    Math.max(types.body * 6, textLayout.width + pad * 2),
  );
  const plateHeight = pad * 0.8 + textLayout.height + (subtext ? types.micro * 1.7 : 0) + pad * 0.85;

  // label plate: top-right of the ring, flipping side if it would leave the safe area
  let plateX = targetX + ringRadius * 1.05;
  let plateY = targetY - ringRadius * 1.2 - plateHeight * 0.5;
  if (plateX + plateWidth > safe.x + safe.width) plateX = targetX - ringRadius * 1.05 - plateWidth;
  plateX = clamp(plateX, safe.x, safe.x + safe.width - plateWidth);
  plateY = clamp(plateY, safe.y, safe.y + safe.height - plateHeight);

  beginFrame(ctx, frame, { scaleFrom: 0.02 });

  // outer ring sweeps in, inner dashed ring settles
  const ringProgress = stageProgress(localTime, 0.0, 0.42);
  if (ringProgress > 0) {
    drawRing(ctx, targetX, targetY, ringRadius, {
      color: style.color,
      width: Math.max(1.2, types.hairline * 1.6),
      alpha: 0.92,
      startAngle: -Math.PI / 2,
      endAngle: -Math.PI / 2 + Math.PI * 2 * ringProgress,
    });
    drawRing(ctx, targetX, targetY, radius * 0.7, {
      color: style.color,
      width: Math.max(1, types.hairline * 0.8),
      alpha: 0.34 * stageProgress(localTime, 0.12, 0.34),
      dash: [types.micro * 0.4, types.micro * 0.55],
      startAngle: Math.PI / 4,
    });
  }

  // corner brackets around the focus box
  drawCornerBrackets(
    ctx,
    {
      x: targetX - radius * 0.9,
      y: targetY - radius * 0.9,
      width: radius * 1.8,
      height: radius * 1.8,
    },
    {
      color: style.color,
      length: radius * 0.34,
      width: Math.max(1.2, types.hairline * 1.2),
      progress: stageProgress(localTime, 0.08, 0.5),
      alpha: 0.85,
    },
  );

  // crosshair
  const crosshairProgress = stageProgress(localTime, 0.16, 0.3);
  if (crosshairProgress > 0) {
    drawCrosshair(ctx, targetX, targetY, {
      color: style.color,
      width: Math.max(1.2, types.hairline * 1.2),
      alpha: 0.9 * crosshairProgress,
      size: radius * 0.42,
      gap: radius * 0.14,
    });
  }

  // a short leader rule from the ring to the label plate
  const leaderProgress = stageProgress(localTime, 0.14, 0.34);
  if (leaderProgress > 0) {
    const fromX = plateX > targetX ? targetX + ringRadius : targetX - ringRadius;
    const toX = plateX > targetX ? plateX : plateX + plateWidth;
    drawRuleReveal(ctx, Math.min(fromX, toX), plateY + plateHeight * 0.5, Math.abs(toX - fromX), leaderProgress, {
      color: style.color,
      width: Math.max(1, types.hairline * 0.8),
      alpha: 0.4,
      from: plateX > targetX ? 'right' : 'left',
    });
  }

  // label
  drawPlateWipe(
    ctx,
    { x: plateX, y: plateY, width: plateWidth, height: plateHeight },
    style.accent,
    stageProgress(localTime, 0.12, 0.36),
    'up',
    0.92,
  );
  drawRevealParagraph(ctx, text, plateX + pad, plateY + pad * 0.8, {
    maxWidth: Math.max(types.body * 3, plateWidth - pad * 2),
    font: { size: textLayout.size, weight: 520 },
    color: style.color,
    align: 'left',
    lineHeight: textLayout.lineHeight,
    progress: stageProgress(localTime, 0.2, 0.38),
    reveal: 'rise',
    alpha: 0.97,
  });
  if (subtext) {
    drawTrackedText(
      ctx,
      truncateText(ctx, subtext, plateWidth - pad * 2, {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
      }),
      plateX + pad,
      plateY + pad * 0.8 + textLayout.height + types.micro * 1.25,
      {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        alpha: 0.6 * stageProgress(localTime, 0.3, 0.32),
        tracking: types.micro * 0.14,
        uppercase: true,
      },
    );
  }

  // coordinate readout: a technical footer detail
  if (showCoords) {
    const coordsProgress = stageProgress(localTime, 0.36, 0.34);
    if (coordsProgress > 0) {
      const coords = `X ${targetXRaw.toFixed(3)}  Y ${targetYRaw.toFixed(3)}`;
      const readoutY = safe.y + safe.height - types.micro * 0.2;
      const readoutWidth = Math.min(safe.width, types.body * 11);
      drawRuleReveal(
        ctx,
        safe.x + safe.width - readoutWidth,
        safe.y + safe.height - types.micro * 1.4,
        readoutWidth,
        coordsProgress,
        { color: style.color, width: Math.max(1, types.hairline), alpha: 0.4, from: 'right' },
      );
      drawText(ctx, coords, safe.x + safe.width, readoutY, {
        size: types.micro * 0.82,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        align: 'right',
        alpha: 0.54 * coordsProgress,
      });
      drawText(ctx, 'FOCUS / 01', safe.x, readoutY, {
        size: types.micro * 0.82,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        align: 'left',
        alpha: 0.42 * coordsProgress,
      });
    }
  }

  endFrame(ctx);
}

export const cursorHighlight: MotionTemplate = {
  id: 'cursor-highlight',
  name: 'Cursor Highlight',
  category: 'callout',
  description:
    'Reticle focus on a normalised point: swept ring, dashed inner ring, corner brackets, crosshair, label plate and mono coordinate readout. Slow deterministic pulse.',
  defaultDuration: 3.2,
  minDuration: 1.2,
  maxDuration: 12,
  params: PARAMS,
  draw,
};
