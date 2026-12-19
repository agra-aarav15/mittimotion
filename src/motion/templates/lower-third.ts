/**
 * lower-third — the workhorse name/role bar. Ink plate with a type-colour
 * spine, tracked eyebrow, a name fitted to the plate and a mono index mark.
 * Anchored bottom (default) or top; plate width is a percentage of the safe
 * width so it holds up on 9:16, 16:9 and 1:1.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import { clamp, clamp01 } from '../anim';
import {
  clipRect,
  drawIndexMark,
  drawPlate,
  drawRule,
  drawText,
  drawTrackedText,
  FONT_MONO,
  fitText,
  truncateText,
} from '../draw';
import {
  accentParam,
  alignParam,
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
  drawPlateWipe,
} from './helpers';
import {
  childEnter,
  exitAccelerate,
  exitDurationFor,
  MOTION,
  panelEnter,
} from '../craft';

const PARAMS: MotionParam[] = [
  textParam('text', 'Name', 'Maya Fernandes'),
  textParam('subtext', 'Role', 'Director of Photography'),
  textParam('eyebrow', 'Eyebrow', 'On set'),
  colorParam(),
  accentParam(),
  booleanParam('plate', 'Ink plate', true),
  alignParam('left'),
  positionParam('bottom', ['bottom', 'top']),
  numberParam('width', 'Plate width (% of safe width)', 62, 30, 100, 1),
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
  const align = p.select('align', ['left', 'center', 'right'], 'left') as
    | 'left'
    | 'center'
    | 'right';
  const position = p.select('position', ['bottom', 'top'], 'bottom');
  const text = p.text('text');
  const subtext = p.text('subtext');
  const eyebrow = p.text('eyebrow');
  const usePlate = p.bool('plate', true);

  const plateWidth = Math.min(
    safe.width,
    Math.max(types.body * 5, (safe.width * clamp(p.number('width', 62), 30, 100)) / 100),
  );
  const pad = Math.max(types.micro, types.body * 0.78);
  const spineWidth = Math.max(2, types.hairline * 2.6);
  const indexSize = Math.max(types.mono * 1.1, types.micro * 1.4);
  const textMaxWidth = Math.max(1, plateWidth - pad * 2 - spineWidth - indexSize - pad * 0.55);

  const nameLayout = fitText(ctx, text, {
    maxWidth: textMaxWidth,
    maxLines: 1,
    startSize: types.h2,
    minSize: types.small,
    weight: 520,
    lineHeight: 1.05,
  });
  const nameSize = nameLayout.lines.length > 0 ? nameLayout.size : types.h2;
  const eyebrowHeight = eyebrow ? types.micro * 1.75 : 0;
  const roleSize = types.small;
  const roleHeight = subtext ? roleSize * 1.55 : 0;
  const padTop = pad * 0.82;
  const padBottom = pad * 0.86;
  const plateHeight = padTop + eyebrowHeight + nameSize * 1.12 + roleHeight + padBottom;

  const plateX =
    align === 'left'
      ? safe.x
      : align === 'right'
        ? safe.x + safe.width - plateWidth
        : safe.x + (safe.width - plateWidth) / 2;
  const plateY =
    position === 'bottom' ? safe.y + safe.height - plateHeight : safe.y;
  const plateRect = { x: plateX, y: plateY, width: plateWidth, height: plateHeight };
  const textX = plateX + spineWidth + pad;
  const nameTop = plateY + padTop + eyebrowHeight;

  beginFrame(ctx, frame, {});
  ctx.translate(-size.width / 2, -size.height / 2);

  // Entrance rhythm is shared with every other template: the plate lands (big
  // surface, no bounce), the name follows as the hero spring, the role and
  // index marks snap in on the micro curve.
  const exit = exitAccelerate(localTime, duration, exitDurationFor(MOTION.panel.duration));
  const master = panelEnter(localTime, 0);
  const children = 5;
  const step = MOTION.stagger.standard * 1000;
  const plateSpring = panelEnter(localTime, 0);
  const plateProgress = clamp01(childEnter(localTime, 0, children, { stepMs: step }));
  const eyebrowProgress = clamp01(childEnter(localTime, 1, children, { stepMs: step }));
  const nameProgress = clamp01(
    childEnter(localTime, 2, children, {
      stepMs: step,
      duration: MOTION.hero.duration,
      hero: true,
    }),
  );
  const roleProgress = clamp01(childEnter(localTime, 3, children, { stepMs: step }));
  const indexProgress = clamp01(
    childEnter(localTime, 4, children, { stepMs: step, duration: MOTION.micro.duration }),
  );

  ctx.save();
  try {
    // hero spring settles from below with a slight overshoot; exit accelerates away.
    // After landing the plate keeps a slow float so the frame is never fully still.
    const seconds = Math.max(0, localTime);
    const ambientX = Math.sin(seconds * 1.25 + 0.3) * 3 * scale;
    const ambientY = Math.sin(seconds * 1.6) * 4 * scale;
    const ambientScale = 1 + 0.004 * Math.sin(seconds * 1.35);
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * clamp01(master * 1.3) * (1 - exit));
    const dx = (1 - clamp01(master)) * 18 * scale + ambientX;
    const dy = (1 - clamp01(master)) * 26 * scale + exit * 22 * scale + ambientY;
    const pop = (0.94 + 0.06 * plateSpring) * ambientScale;
    const transformed = Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01 || Math.abs(pop - 1) > 0.0005;
    if (transformed) {
      ctx.translate(dx, dy);
      if (Math.abs(pop - 1) > 0.0005) {
        const anchorX = plateX;
        const anchorY = plateY + plateHeight;
        ctx.translate(anchorX, anchorY);
        ctx.scale(pop, pop);
        ctx.translate(-anchorX, -anchorY);
      }
    }

    // A near-opaque accent slab competes with the speaker it sits over. The
    // plate keeps its accent identity but is scrim-weighted, so the footage
    // still reads through and the name carries the contrast.
    if (usePlate) {
      drawPlateWipe(ctx, plateRect, style.accent, plateProgress, 'left', 0.82);
    } else {
      // No plate: keep an editorial hairline so the type still has a ground.
      drawRule(ctx, plateX, plateY, plateX + plateWidth * plateProgress, plateY, {
        color: style.color,
        width: Math.max(1, types.hairline),
        alpha: 0.72,
      });
    }

    // type-colour spine grows after the plate lands
    const spineY = plateY + padTop * 0.9;
    const spineHeight = (plateHeight - padTop * 0.9 - padBottom * 0.9) * clamp01(plateSpring * 0.88);
    if (spineHeight > 0) {
      drawPlate(ctx, { x: plateX, y: spineY, width: spineWidth, height: spineHeight }, style.color, 0.92);
    }

    const contentAlpha = usePlate ? 1 : 1;
    if (eyebrow) {
      const eyebrowText = truncateText(ctx, eyebrow, textMaxWidth, {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
      });
      drawTrackedText(ctx, eyebrowText, textX, plateY + padTop + types.micro * 0.86 + (1 - eyebrowProgress) * types.micro * 0.5, {
        size: types.micro,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        alpha: (usePlate ? 0.68 : 0.8) * eyebrowProgress,
        tracking: types.micro * 0.16,
        uppercase: true,
      });
    }

    const nameLine = nameLayout.lines[0];
    if (nameLine && nameProgress > 0) {
      clipRect(
        ctx,
        {
          x: textX,
          y: nameTop - nameSize * 0.12,
          width: Math.max(1, textMaxWidth * nameProgress),
          height: nameSize * 1.24,
        },
        () => {
          drawText(ctx, nameLine, textX + (1 - nameProgress) * pad * 0.5, nameTop, {
            size: nameSize,
            weight: 520,
            color: style.color,
            baseline: 'top',
            alpha: 0.98 * contentAlpha,
          });
        },
      );
    }

    if (subtext) {
      const role = truncateText(ctx, subtext, textMaxWidth, { size: roleSize, weight: 450 });
      drawText(ctx, role, textX, nameTop + nameSize * 1.18 + (1 - roleProgress) * roleSize * 0.4, {
        size: roleSize,
        weight: 450,
        color: style.color,
        baseline: 'top',
        alpha: 0.62 * roleProgress,
      });
    }

    if (indexProgress > 0) {
      drawIndexMark(
        ctx,
        plateX + plateWidth - pad * 0.62,
        // The index sits on the eyebrow line, not the vertical centre: centred
        // it lands beside the name and both look mis-registered.
        plateY + padTop * 0.82,
        '01',
        {
          size: indexSize,
          color: usePlate ? style.accent : style.color,
          accent: usePlate ? style.color : style.accent,
          alpha: indexProgress,
          align: 'right',
        },
      );
    }
  } finally {
    ctx.restore();
  }

  endFrame(ctx);
}

export const lowerThird: MotionTemplate = {
  id: 'lower-third',
  name: 'Lower Third',
  category: 'lower-third',
  description:
    'Broadcast-style name bar: ink plate with a type-colour spine, tracked eyebrow, fitted name and mono index mark. Anchors bottom or top, plate width adjustable.',
  defaultDuration: 4,
  minDuration: 1.4,
  maxDuration: 15,
  params: PARAMS,
  draw,
};
