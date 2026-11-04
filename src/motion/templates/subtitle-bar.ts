/**
 * subtitle-bar — caption plate with speaker tag and a mono "CC" mark. Bottom,
 * centre or top; the plate wipes up from the edge and the caption lines rise in.
 * Dark ink plate + paper type keeps captions readable over any footage.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp } from '../anim';
import {
  drawPlate,
  drawRevealParagraph,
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
  textParam('text', 'Caption', 'We shot the whole thing in one afternoon.'),
  textParam('speaker', 'Speaker', 'Maya'),
  colorParam(),
  accentParam(),
  booleanParam('plate', 'Ink plate', true),
  booleanParam('uppercase', 'Uppercase', false),
  numberParam('width', 'Plate width (% of safe width)', 84, 50, 100, 1),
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
  const text = p.text('text');
  const speaker = p.text('speaker');
  const usePlate = p.bool('plate', true);
  const uppercase = p.bool('uppercase', false);
  const position = p.select('position', ['bottom', 'center', 'top'], 'bottom');
  const landscape = size.width > size.height;

  const plateWidth = Math.min(
    safe.width,
    Math.max(types.body * 8, (safe.width * clamp(p.number('width', 84), 50, 100)) / 100),
  );
  const pad = Math.max(types.micro, types.body * 0.72);
  const textMaxWidth = Math.max(1, plateWidth - pad * 2);
  const textLayout = fitText(ctx, text, {
    maxWidth: textMaxWidth,
    maxLines: landscape ? 2 : 3,
    startSize: types.lead,
    minSize: types.small,
    weight: 480,
    lineHeight: 1.16,
  });
  const textHeight = textLayout.lines.length > 0 ? textLayout.height : types.lead * 1.16;
  const speakerHeight = speaker ? types.micro * 1.8 : 0;
  const plateHeight = pad * 0.66 + speakerHeight + textHeight + pad * 0.78;
  const plateX = safe.x + (safe.width - plateWidth) / 2;
  const plateY =
    position === 'bottom'
      ? safe.y + safe.height - plateHeight
      : position === 'top'
        ? safe.y
        : safe.y + (safe.height - plateHeight) / 2;
  const plateRect = { x: plateX, y: plateY, width: plateWidth, height: plateHeight };
  const textTop = plateY + pad * 0.66 + speakerHeight;

  beginFrame(ctx, frame, {
    y: (position === 'bottom' ? 26 : position === 'top' ? -26 : 12) * scale,
  });

  // speaker tag row sits outside the plate, on the side with more free space
  const metaAbove = position !== 'top';
  const metaY = metaAbove ? plateY - types.micro * 1.15 : plateY + plateHeight + types.micro * 1.45;
  const speakerAlpha = stageProgress(localTime, 0.02, 0.3);
  if (speaker) {
    const speakerText = truncateText(ctx, speaker, plateWidth * 0.6, {
      size: types.micro,
      weight: 500,
      family: FONT_MONO,
    });
    const speakerWidth = drawTrackedText(ctx, speakerText, plateX, metaY, {
      size: types.micro,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      alpha: 0.7 * speakerAlpha,
      tracking: types.micro * 0.18,
      uppercase: true,
    });
    drawRuleReveal(
      ctx,
      plateX + speakerWidth + types.small * 0.7,
      metaY - types.micro * 0.28,
      Math.max(1, plateWidth - speakerWidth - types.small * 0.7 - types.mono * 1.6),
      stageProgress(localTime, 0.08, 0.36),
      { color: style.color, width: Math.max(1, types.hairline * 0.8), alpha: 0.3, from: 'left' },
    );
  }
  drawText(ctx, 'CC', plateX + plateWidth, metaY, {
    size: types.micro * 0.86,
    weight: 600,
    family: FONT_MONO,
    color: style.color,
    align: 'right',
    alpha: 0.5 * speakerAlpha,
  });

  // plate: solid ink behind the caption
  if (usePlate) {
    drawPlateWipe(
      ctx,
      plateRect,
      style.accent,
      stageProgress(localTime, 0.04, 0.34),
      position === 'bottom' ? 'up' : 'down',
      0.92,
    );
  }

  // caption copy
  drawRevealParagraph(ctx, text, plateX + plateWidth / 2, textTop, {
    maxWidth: textMaxWidth,
    font: { size: textLayout.size, weight: 480 },
    color: style.color,
    align: 'center',
    lineHeight: textLayout.lineHeight,
    progress: stageProgress(localTime, 0.12, 0.42),
    reveal: 'rise',
    uppercase,
    alpha: usePlate ? 0.97 : 1,
  });

  // thin type-colour rule under the plate, inset from both ends
  if (!usePlate) {
    drawPlate(
      ctx,
      {
        x: plateX,
        y: plateY + plateHeight,
        width: plateWidth * stageProgress(localTime, 0.2, 0.4),
        height: Math.max(1, types.hairline),
      },
      style.color,
      0.7,
    );
  }

  endFrame(ctx);
}

export const subtitleBar: MotionTemplate = {
  id: 'subtitle-bar',
  name: 'Subtitle Bar',
  category: 'caption',
  description:
    'Caption plate with a speaker tag, tracked hairline and CC mark. Centred copy on an ink plate; bottom, centre or top, width adjustable, optional uppercase.',
  defaultDuration: 2.8,
  minDuration: 0.8,
  maxDuration: 20,
  params: PARAMS,
  draw,
};
