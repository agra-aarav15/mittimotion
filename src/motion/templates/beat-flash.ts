/**
 * beat-flash — rhythmic cut accent. A full-frame paper flash hits on the beat;
 * outlined display type rides the flash, twin ink bars snap in and a mono
 * footer counts the beats. Everything is derived from bpm + local time, so the
 * rhythm is identical in preview and export.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp, pulse, shake } from '../anim';
import { drawPlate, drawTicks, drawText, fitText, setFont, truncateText } from '../draw';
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
  endFrame,
  motionFrame,
} from './helpers';

const PARAMS: MotionParam[] = [
  textParam('text', 'Flash text', 'CUT'),
  colorParam(),
  accentParam(),
  numberParam('bpm', 'BPM', 120, 60, 200, 1),
  numberParam('decay', 'Flash decay', 7, 2, 14, 0.5),
  booleanParam('shake', 'Shake on beat', true),
  positionParam('center', ['center', 'top', 'bottom']),
];

function drawStroked(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  sizePx: number,
  weight: number,
  color: string,
  lineWidth: number,
  align: 'left' | 'center' | 'right',
  alpha: number,
): void {
  if (!text || alpha <= 0) return;
  ctx.save();
  setFont(ctx, { size: sizePx, weight });
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.globalAlpha = Math.max(0, Math.min(1, (ctx.globalAlpha ?? 1) * alpha));
  ctx.textAlign = align;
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
  const text = p.text('text');
  const bpm = clamp(p.number('bpm', 120), 60, 200);
  const decay = clamp(p.number('decay', 7), 2, 14);
  const withShake = p.bool('shake', true);
  const position = p.select('position', ['center', 'top', 'bottom'], 'center');

  const beat = pulse(localTime, { bpm, decay });
  const beatIndex = Math.floor((localTime * bpm) / 60) + 1;
  const beatCount = Math.max(1, Math.ceil((duration * bpm) / 60));
  const landscape = size.width > size.height;

  const layout = fitText(ctx, text, {
    maxWidth: safe.width * (landscape ? 0.7 : 0.9),
    maxLines: 1,
    startSize: types.h1,
    minSize: types.title,
    weight: 620,
    lineHeight: 1.02,
  });
  const textWidth = layout.width;
  const textHeight = layout.lines.length > 0 ? layout.height : types.h1;
  const textTop =
    position === 'top'
      ? safe.y + types.h1 * 0.2
      : position === 'bottom'
        ? safe.y + safe.height - textHeight - types.h1 * 0.2
        : safe.y + (safe.height - textHeight) / 2;
  const centreX = safe.x + safe.width / 2;

  beginFrame(ctx, frame);

  const shakeOffset = withShake ? shake(localTime, { amplitude: types.body * 0.4 * beat, frequency: 26, seed: 3 }) : { x: 0, y: 0 };
  ctx.save();
  ctx.translate(shakeOffset.x * scale, shakeOffset.y * scale);

  // full-frame paper flash
  if (beat > 0.01) {
    drawPlate(
      ctx,
      { x: 0, y: 0, width: size.width, height: size.height },
      style.color,
      0.9 * beat,
    );
  }

  // display type: paper fill away from the beat, ink stroke on the flash
  const fillAlpha = (1 - beat * 0.92) * 0.96;
  drawText(ctx, layout.lines[0] ?? '', centreX, textTop, {
    size: layout.size > 0 ? layout.size : types.h1,
    weight: 620,
    color: style.color,
    align: 'center',
    baseline: 'top',
    alpha: fillAlpha,
  });
  drawStroked(
    ctx,
    layout.lines[0] ?? '',
    centreX,
    textTop,
    layout.size > 0 ? layout.size : types.h1,
    620,
    style.accent,
    Math.max(1.5, types.hairline * 1.7),
    'center',
    beat * 0.95,
  );

  // twin ink bars snap in on the beat
  const barWidth = Math.min(safe.width, Math.max(textWidth * 1.06, types.body * 8)) * Math.min(1, beat * 1.15);
  const barHeight = Math.max(2, types.hairline * 2.6);
  const gap = types.small * 0.8;
  const topBarY = textTop - gap;
  const bottomBarY = textTop + textHeight + gap;
  if (barWidth > 0.5) {
    drawPlate(ctx, { x: centreX - barWidth / 2, y: topBarY, width: barWidth, height: barHeight }, style.accent, 0.92);
    drawPlate(ctx, { x: centreX - barWidth / 2, y: bottomBarY, width: barWidth, height: barHeight }, style.accent, 0.92);
  }

  // side ticks: one tick lights per beat
  const tickProgress = Math.min(1, beat * 1.4);
  if (tickProgress > 0) {
    const tickY = bottomBarY + types.small * 1.1;
    drawTicks(
      ctx,
      {
        x: centreX - Math.min(textWidth * 1.06, safe.width) / 2,
        y: tickY,
        width: Math.min(textWidth * 1.06, safe.width),
        height: types.micro * 0.8,
      },
      {
        count: Math.min(beatCount, 12),
        color: style.accent,
        alpha: 0.7 * tickProgress,
        maxLength: types.micro * 0.8,
        minLength: types.micro * 0.2,
        tallEvery: 4,
        seed: 5,
      },
    );
  }

  // mono footer: bpm / beat index / flash label
  const footY = safe.y + safe.height;
  const footerProgress = Math.min(1, beat * 1.2);
  drawText(ctx, `${bpm} BPM`, safe.x, footY - types.micro * 0.6, {
    size: types.micro * 0.85,
    weight: 500,
    family: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace",
    color: style.accent,
    align: 'left',
    alpha: 0.62 * footerProgress,
  });
  drawText(ctx, `BEAT ${String(beatIndex).padStart(2, '0')} / ${String(beatCount).padStart(2, '0')}`, safe.x + safe.width, footY - types.micro * 0.6, {
    size: types.micro * 0.85,
    weight: 500,
    family: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace",
    color: style.accent,
    align: 'right',
    alpha: 0.62 * footerProgress,
  });
  drawText(ctx, truncateText(ctx, 'FLASH FRAME', safe.width * 0.4, { size: types.micro * 0.8, weight: 500 }), centreX, safe.y + types.micro * 1.2, {
    size: types.micro * 0.8,
    weight: 500,
    family: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace",
    color: style.accent,
    align: 'center',
    alpha: 0.5 * footerProgress,
  });

  ctx.restore();
  endFrame(ctx);
}

export const beatFlash: MotionTemplate = {
  id: 'beat-flash',
  name: 'Beat Flash',
  category: 'transition',
  description:
    'Rhythmic cut accent: full-frame paper flash on every beat, outlined display type, twin ink bars and a mono BPM/beat footer. Set BPM to the track.',
  defaultDuration: 2,
  minDuration: 0.6,
  maxDuration: 8,
  params: PARAMS,
  draw,
};
