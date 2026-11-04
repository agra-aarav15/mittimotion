/**
 * progress-bar — editorial timeline/progress strip: label + counted percentage,
 * hairline track with paper fill, segment ticks, chapter labels and a playhead
 * marker. Bottom or top anchored; chapter list is comma separated.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp } from '../anim';
import {
  drawPlate,
  drawRule,
  drawText,
  drawTicks,
  drawTrackedText,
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
  endFrame,
  motionFrame,
  stageProgress,
} from './helpers';

const PARAMS: MotionParam[] = [
  textParam('chapters', 'Chapters (comma separated)', 'Intro, Act I, Act II, End'),
  textParam('label', 'Label', 'PROGRESS'),
  numberParam('value', 'Progress (0–1)', 0.42, 0, 1, 0.01),
  booleanParam('showPercent', 'Show percentage', true),
  colorParam(),
  accentParam(),
  selectParam('position', 'Position', 'bottom', ['bottom', 'top']),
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
  const { types, safe, style } = frame;
  const value = clamp(p.number('value', 0.42), 0, 1);
  const label = p.text('label');
  const showPercent = p.bool('showPercent', true);
  const position = p.select('position', ['bottom', 'top'], 'bottom');
  const chapters = p
    .text('chapters')
    .split(',')
    .map((chapter) => chapter.trim())
    .filter(Boolean)
    .slice(0, 8);

  const labelHeight = types.micro * 1.75;
  const trackGap = types.small * 1.1;
  const trackHeight = Math.max(2, types.hairline * 2.2);
  const ticksGap = types.small * 0.55;
  const ticksHeight = types.micro * 0.85;
  const chapterHeight = chapters.length > 0 ? types.micro * 1.8 : 0;
  const bandHeight = labelHeight + trackGap + trackHeight + ticksGap + ticksHeight + chapterHeight;
  const bandTop =
    position === 'bottom' ? safe.y + safe.height - bandHeight : safe.y;
  const labelY = bandTop;
  const trackY = bandTop + labelHeight + trackGap;
  const ticksY = trackY + trackHeight + ticksGap;
  const chapterY = ticksY + ticksHeight + types.micro * 0.5;

  const animatedValue = value * stageProgress(localTime, 0.1, Math.max(0.45, frame.life.enterDuration));
  const segmentCount = Math.max(chapters.length, 4);

  beginFrame(ctx, frame, { y: (position === 'bottom' ? 18 : -18) * frame.scale });

  // label row
  const labelProgress = stageProgress(localTime, 0.02, 0.3);
  if (label) {
    drawTrackedText(ctx, label, safe.x, labelY + types.micro, {
      size: types.micro,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      alpha: 0.64 * labelProgress,
      tracking: types.micro * 0.2,
      uppercase: true,
    });
  }
  if (showPercent) {
    drawText(ctx, `${Math.round(animatedValue * 100)}%`, safe.x + safe.width, labelY + types.micro, {
      size: types.micro * 1.05,
      weight: 500,
      family: FONT_MONO,
      color: style.color,
      align: 'right',
      alpha: 0.82 * labelProgress,
    });
  }
  drawText(ctx, `${String(Math.round(value * 100)).padStart(3, '0')} / 100`, safe.x + safe.width - types.mono * 4.2, labelY + types.micro, {
    size: types.micro * 0.8,
    weight: 500,
    family: FONT_MONO,
    color: style.color,
    align: 'right',
    alpha: 0.34 * labelProgress,
  });

  // track + fill + playhead
  drawRule(ctx, safe.x, trackY, safe.x + safe.width, trackY, {
    color: style.color,
    width: Math.max(1, types.hairline),
    alpha: 0.3,
  });
  const fillWidth = safe.width * animatedValue;
  if (fillWidth > 0) {
    drawRule(ctx, safe.x, trackY, safe.x + fillWidth, trackY, {
      color: style.color,
      width: trackHeight,
      alpha: 0.95,
    });
  }
  // segment ticks below the track
  const ticksProgress = stageProgress(localTime, 0.16, 0.4);
  const ticksRect = {
    x: safe.x,
    y: ticksY,
    width: safe.width,
    height: ticksHeight,
  };
  if (ticksProgress > 0) {
    const revealed = Math.max(1, Math.round(segmentCount + 1));
    drawTicks(ctx, ticksRect, {
      count: revealed,
      color: style.color,
      alpha: 0.42 * ticksProgress,
      maxLength: ticksHeight,
      minLength: ticksHeight * 0.4,
      tallEvery: 4,
      gap: safe.width / segmentCount,
      width: Math.max(1, types.hairline),
    });
  }

  // playhead marker
  const markerProgress = stageProgress(localTime, 0.2, 0.34, 'spring');
  if (markerProgress > 0 && animatedValue > 0.001) {
    const markerX = safe.x + fillWidth;
    drawRule(ctx, markerX, trackY - types.micro * 1.1 * Math.min(1, markerProgress), markerX, trackY + types.micro * 0.7, {
      color: style.color,
      width: Math.max(1, types.hairline * 1.2),
      alpha: 0.9,
    });
    drawPlate(
      ctx,
      {
        x: markerX - types.micro * 0.32,
        y: trackY - types.micro * 1.5,
        width: types.micro * 0.64,
        height: types.micro * 0.5 * Math.min(1, markerProgress),
      },
      style.color,
      0.94,
    );
  }

  // chapter labels
  if (chapters.length > 0) {
    const segmentWidth = safe.width / chapters.length;
    const currentChapter = Math.min(chapters.length - 1, Math.floor(animatedValue * chapters.length));
    chapters.forEach((chapter, index) => {
      const chapterProgress = stageProgress(localTime, 0.28 + index * 0.05, 0.34);
      if (chapterProgress <= 0) return;
      const centreX = safe.x + segmentWidth * (index + 0.5);
      drawTrackedText(
        ctx,
        truncateText(ctx, chapter, segmentWidth * 0.82, {
          size: types.micro * 0.86,
          weight: 500,
          family: FONT_MONO,
        }),
        centreX,
        chapterY + types.micro,
        {
          size: types.micro * 0.86,
          weight: 500,
          family: FONT_MONO,
          color: style.color,
          align: 'center',
          alpha: (index === currentChapter ? 0.9 : 0.4) * chapterProgress,
          tracking: types.micro * 0.1,
          uppercase: true,
        },
      );
      if (index === currentChapter) {
        drawRule(
          ctx,
          centreX - types.micro * 0.55,
          chapterY - types.micro * 0.2,
          centreX + types.micro * 0.55,
          chapterY - types.micro * 0.2,
          { color: style.color, width: Math.max(1, types.hairline), alpha: 0.7 * chapterProgress },
        );
      }
    });
  }

  endFrame(ctx);
}

export const progressBar: MotionTemplate = {
  id: 'progress-bar',
  name: 'Progress Bar',
  category: 'data',
  description:
    'Editorial progress strip: tracked label, counted percentage, hairline track with paper fill, segment ticks, chapter labels and a spring playhead marker. Bottom or top.',
  defaultDuration: 5,
  minDuration: 1.4,
  maxDuration: 20,
  params: PARAMS,
  draw,
};
