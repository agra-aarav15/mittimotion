/**
 * kinetic-title — editorial title card: tracked eyebrow, oversized display
 * type with alternating filled/outlined lines, a rule and a film-tick foot.
 *
 * Studio motion: the hero headline springs in with a small overshoot while the
 * eyebrow, rule, subtext and foot stagger 75 ms apart. When the compositor
 * supplies the underlying footage it becomes a full-bleed subject that lands
 * with the title; without footage a 3-layer parallax backdrop keeps depth.
 * Every scene ends with a short accelerating exit.
 */
import type { MotionInstance } from '../../core/types';
import type { MotionParam, MotionSize, MotionTemplate } from '../types';
import type { Rect } from '../anim';
import { clamp, clamp01, ease } from '../anim';
import {
  clipRect,
  drawRule,
  drawRuleReveal,
  drawText,
  drawTicks,
  drawVerticalText,
  fitText,
  FONT_MONO,
  isPortrait,
  setFont,
  type TextLayout,
} from '../draw';
import {
  alignParam,
  colorParam,
  accentParam,
  positionParam,
  resolveParams,
  textParam,
} from '../values';
import {
  beginFrame,
  drawEyebrow,
  drawMetaCopy,
  endFrame,
  motionFrame,
} from './helpers';
import {
  childEnter,
  drawCoverMedia,
  drawDepthBackdrop,
  drawRoundedShadow,
  drawVignette,
  entranceOffset,
  exitAccelerate,
  exitDurationFor,
  MOTION,
  panelEnter,
  roundRectPath,
  springEnter,
  withColorAlpha,
} from '../craft';
import { getSourceSize } from '../../core/render/geometry';

const PARAMS: MotionParam[] = [
  textParam('text', 'Headline', 'CUT ON THE BEAT'),
  textParam('subtext', 'Subtext', 'A film by Aarav'),
  textParam('eyebrow', 'Eyebrow', 'EPISODE 04 / SIDE A'),
  colorParam(),
  accentParam(),
  alignParam('left'),
  positionParam('center', ['top', 'center', 'bottom']),
];

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    size: number;
    weight: number;
    color: string;
    align: 'left' | 'center' | 'right';
    lineWidth: number;
    alpha: number;
  },
): void {
  if (!text) return;
  ctx.save();
  setFont(ctx, { size: options.size, weight: options.weight });
  ctx.strokeStyle = options.color;
  ctx.lineWidth = options.lineWidth;
  ctx.globalAlpha = Math.max(0, Math.min(1, (ctx.globalAlpha ?? 1) * options.alpha));
  ctx.textAlign = options.align;
  ctx.textBaseline = 'top';
  ctx.strokeText(text, x, y);
  ctx.restore();
}

/** Cover-fit the subject footage into the full frame with a spring zoom-in. */
function drawSubject(
  ctx: CanvasRenderingContext2D,
  media: CanvasImageSource,
  size: MotionSize,
  enter: number,
): void {
  let sourceWidth = 1920;
  let sourceHeight = 1080;
  try {
    const source = getSourceSize(media);
    if (source.width > 0 && source.height > 0) {
      sourceWidth = source.width;
      sourceHeight = source.height;
    }
  } catch {
    // keep the default 16:9 source box
  }
  const scaleToCover = Math.max(size.width / sourceWidth, size.height / sourceHeight);
  // spring value overshoots slightly above 1, so the subject settles into place
  const zoom = 1.12 - 0.12 * enter;
  const width = sourceWidth * scaleToCover * zoom;
  const height = sourceHeight * scaleToCover * zoom;
  const drift = (1 - clamp(enter, 0, 1.2)) * size.width * 0.035;
  ctx.drawImage(media, size.width / 2 - width / 2 + drift, size.height / 2 - height / 2, width, height);
}

function draw(
  ctx: CanvasRenderingContext2D,
  instance: MotionInstance,
  localTime: number,
  duration: number,
  size: MotionSize,
  media?: CanvasImageSource | null,
): void {
  const frame = motionFrame(instance, localTime, duration, size);
  const p = resolveParams(instance, PARAMS);
  const { types, safe, style, scale } = frame;
  const align = p.select('align', ['left', 'center', 'right'], 'left') as
    | 'left'
    | 'center'
    | 'right';
  const position = p.select('position', ['top', 'center', 'bottom'], 'center');
  const text = p.text('text');
  const subtext = p.text('subtext');
  const eyebrow = p.text('eyebrow');
  const landscape = size.width > size.height;

  const maxWidth = landscape ? safe.width * 0.76 : safe.width;
  const headline: TextLayout = fitText(ctx, text, {
    maxWidth,
    maxLines: landscape ? 2 : 3,
    startSize: types.display,
    minSize: types.title * 0.72,
    weight: 520,
    lineHeight: 1.02,
  });
  const lineHeight = headline.lineHeight;
  const headlineHeight = headline.lines.length > 0 ? headline.height : types.display * 1.02;
  const eyebrowHeight = eyebrow ? types.micro * 1.9 : 0;
  const ruleSpace = types.small * 2.1;
  const subHeight = subtext ? types.body * 1.5 : 0;
  const footHeight = types.micro * 1.5;
  const blockHeight = eyebrowHeight + headlineHeight + ruleSpace + subHeight + footHeight;

  const blockTop =
    position === 'top'
      ? safe.y
      : position === 'bottom'
        ? safe.y + safe.height - blockHeight
        : safe.y + Math.max(0, (safe.height - blockHeight) / 2);

  const x = align === 'left' ? safe.x : align === 'right' ? safe.x + safe.width : safe.x + safe.width / 2;
  const ruleWidth = Math.min(maxWidth, safe.width);
  const ruleX =
    align === 'left' ? x : align === 'right' ? x - ruleWidth : x - ruleWidth / 2;
  const ruleY = blockTop + eyebrowHeight + headlineHeight + types.small * 0.55;

  beginFrame(ctx, frame, {});
  // templates draw in top-left canvas coordinates
  ctx.translate(-size.width / 2, -size.height / 2);

  const progress = duration > 0 ? ease('easeInOut', clamp01(localTime / duration)) : 0;
  // The exit is sized from the panel entrance it answers, not an arbitrary 0.42.
  const exit = exitAccelerate(localTime, duration, exitDurationFor(MOTION.panel.duration));
  const seconds = Math.max(0, localTime);
  const titleFloat = Math.sin(seconds * 1.4 + 0.4) * size.height * 0.004;
  const titleBreath = 1 + 0.005 * Math.sin(seconds * 1.15);

  // ---- depth layers: backdrop / mid card / foreground subject -------------
  // Full-bleed subject is a big surface: it lands, it does not bounce.
  const subjectEnter = panelEnter(localTime, 0);
  const subjectProgress = clamp01(subjectEnter);

  // layer 1 (back): gradient + drifting glow + perspective grid, plus vignette
  drawDepthBackdrop(ctx, size, {
    progress: 0.08 + 0.84 * progress,
    accent: style.accent,
    intensity: 1,
  });
  drawVignette(ctx, size, { strength: 0.44 });

  // layer 2 (mid): accent card drifting opposite to the backdrop
  const midShiftX = -(progress - 0.5) * size.width * 0.05;
  const midShiftY = Math.sin(seconds * 0.9 + 0.8) * size.height * 0.012;
  const ghost = media
    ? {
        x: size.width * (landscape ? 0.07 : 0.05) + midShiftX,
        y:
          size.height * (landscape ? 0.13 : position === 'top' ? 0.34 : 0.18) +
          midShiftY,
        width: size.width * (landscape ? 0.86 : 0.9),
        height: size.height * (landscape ? 0.74 : 0.5),
      }
    : {
        x: size.width * 0.14 + midShiftX,
        y: size.height * 0.18 + midShiftY,
        width: size.width * 0.72,
        height: size.height * 0.6,
      };
  ctx.save();
  try {
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = withColorAlpha(style.accent, 0.16);
    roundRectPath(ctx, ghost, 30 * scale);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    roundRectPath(
      ctx,
      {
        x: ghost.x + 22 * scale,
        y: ghost.y + 16 * scale,
        width: ghost.width - 44 * scale,
        height: ghost.height - 32 * scale,
      },
      24 * scale,
    );
    ctx.fill();
  } finally {
    ctx.restore();
  }

  // layer 3 (foreground): footage card with soft shadow, breathing and counter-drift
  const breathe = 1 + 0.012 * Math.sin(seconds * 1.7);
  const floatY = Math.sin(seconds * 1.25) * size.height * 0.006;
  if (media) {
    const cardW = size.width * (landscape ? 0.82 : 0.88);
    const cardH = size.height * (landscape ? 0.72 : 0.5);
    const cardCx = size.width / 2 - (progress - 0.5) * size.width * 0.03;
    const cardCy =
      size.height * (landscape ? 0.5 : position === 'top' ? 0.57 : 0.42) + floatY;
    const cardPop = (0.9 + 0.1 * subjectEnter) * breathe;
    const cardRect = { x: -cardW / 2, y: -cardH / 2, width: cardW, height: cardH };
    ctx.save();
    try {
      ctx.translate(cardCx, cardCy);
      ctx.scale(cardPop, cardPop);
      drawRoundedShadow(ctx, cardRect, 26 * scale, {
        spread: 22 * scale,
        offsetY: 16 * scale,
        alpha: 0.46,
        layers: 3,
      });
      ctx.fillStyle = '#161310';
      roundRectPath(ctx, cardRect, 26 * scale);
      ctx.fill();
      drawCoverMedia(
        ctx,
        media,
        {
          x: cardRect.x + 2 * scale,
          y: cardRect.y + 2 * scale,
          width: cardRect.width - 4 * scale,
          height: cardRect.height - 4 * scale,
        },
        24 * scale,
        {
          zoom: 1.05 + 0.03 * subjectProgress,
          offsetX: -(progress - 0.5) * cardW * 0.025,
        },
      );
      ctx.save();
      try {
        roundRectPath(ctx, cardRect, 26 * scale);
        ctx.clip();
        ctx.fillStyle = 'rgba(8,7,6,0.22)';
        ctx.fillRect(
          cardRect.x,
          cardRect.y + cardRect.height * 0.55,
          cardRect.width,
          cardRect.height * 0.45,
        );
      } finally {
        ctx.restore();
      }
      ctx.strokeStyle = 'rgba(243,237,228,0.16)';
      ctx.lineWidth = Math.max(1, scale);
      roundRectPath(ctx, cardRect, 26 * scale);
      ctx.stroke();
    } finally {
      ctx.restore();
    }
  }

  // darkened rounded scrim behind the type block so type separates from depth
  ctx.save();
  try {
    const pad = types.small * 1.1;
    const scrimX = align === 'left' ? safe.x - pad : align === 'right' ? safe.x + safe.width - ruleWidth - pad : safe.x + (safe.width - ruleWidth) / 2 - pad;
    const scrimW = Math.min(size.width - Math.max(0, scrimX) - pad, ruleWidth + pad * 2);
    ctx.globalAlpha = 0.72;
    drawRoundedShadow(
      ctx,
      {
        x: Math.max(pad * 0.4, scrimX),
        y: blockTop - pad + titleFloat,
        width: Math.max(1, scrimW),
        height: blockHeight + pad * 2 - footHeight * 0.6,
      },
      18 * scale,
      { spread: 16 * scale, offsetY: 10 * scale, alpha: 0.3, layers: 2 },
    );
    ctx.fillStyle = 'rgba(8,7,6,0.62)';
    roundRectPath(
      ctx,
      {
        x: Math.max(pad * 0.4, scrimX),
        y: blockTop - pad + titleFloat,
        width: Math.max(1, scrimW),
        height: blockHeight + pad * 2 - footHeight * 0.6,
      },
      18 * scale,
    );
    ctx.fill();
  } finally {
    ctx.restore();
  }

  // ---- type block ---------------------------------------------------------
  ctx.save();
  try {
    // continuous foreground float: the type block keeps breathing after landing
    ctx.translate(0, titleFloat);
    if (Math.abs(titleBreath - 1) > 0.0001) {
      const cx = size.width / 2;
      const cy = size.height / 2;
      ctx.translate(cx, cy);
      ctx.scale(titleBreath, titleBreath);
      ctx.translate(-cx, -cy);
    }
    // deliberate exit: the whole block lifts and shrinks away, accelerating
    if (exit > 0) {
      const cx = size.width / 2;
      const cy = size.height - safe.y;
      ctx.translate(cx, cy);
      ctx.scale(1 - exit * 0.04, 1 - exit * 0.04);
      ctx.translate(-cx, -cy + exit * 26 * scale);
    }
    ctx.globalAlpha = clamp01((ctx.globalAlpha ?? 1) * (1 - exit));

    // One rhythm for the whole block: 70 ms standard stagger, hero type keeps
    // its small spring, everything supporting decelerates with no bounce.
    const children = 5;
    const step = MOTION.stagger.standard * 1000;
    const eyebrowEase = clamp01(childEnter(localTime, 0, children, { stepMs: step }));
    // Hero: the raw spring is NOT clamped to 0..1 — the overshoot is the
    // follow-through that makes the headline land instead of stopping dead.
    const headlineProgress = childEnter(localTime, 1, children, {
      stepMs: step,
      duration: MOTION.hero.duration,
      hero: true,
    });
    const subProgress = clamp01(childEnter(localTime, 2, children, { stepMs: step }));
    const ruleProgress = clamp01(
      childEnter(localTime, 3, children, { stepMs: step, duration: MOTION.micro.duration }),
    );
    const footProgress = clamp01(
      childEnter(localTime, 4, children, { stepMs: step, duration: MOTION.micro.duration }),
    );

    // vertical folio on portrait frames only — the margins are too tight on 16:9
    if (isPortrait(size)) {
      drawVerticalText(ctx, 'MITTI MOTION / TITLES', safe.x + safe.width - types.micro * 0.9, safe.y + safe.height, {
        size: types.micro * 0.86,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        alpha: 0.34 * eyebrowEase,
        tracking: types.micro * 0.14,
        uppercase: true,
      });
    }

    // eyebrow + a rule that grows out of it
    if (eyebrow) {
      const eyebrowWidth = drawEyebrow(
        ctx,
        eyebrow,
        x,
        blockTop + types.micro + (1 - eyebrowEase) * types.micro * 0.7,
        frame,
        { alpha: 0.78 * eyebrowEase, align },
      );
      const ruleStart =
        align === 'left' ? x + eyebrowWidth + types.small * 0.8 : align === 'right' ? x - eyebrowWidth - types.small * 0.8 : x + eyebrowWidth / 2 + types.small * 0.8;
      const ruleEnd = align === 'right' ? safe.x : safe.x + safe.width;
      if (align !== 'center' && Math.abs(ruleEnd - ruleStart) > 1) {
        drawRuleReveal(
          ctx,
          Math.min(ruleStart, ruleEnd),
          blockTop + types.micro * 0.72,
          Math.abs(ruleEnd - ruleStart),
          eyebrowEase,
          { color: style.color, width: Math.max(1, types.hairline * 0.7), alpha: 0.32, from: 'left' },
        );
      }
    }

    // headline: lines spring in with stagger, alternate filled / outlined
    let cursorY = blockTop + eyebrowHeight;
    const lineCount = Math.max(1, headline.lines.length);
    const drawHeadline = (): void => {
      let y = cursorY;
      for (let index = 0; index < lineCount; index += 1) {
        const line = headline.lines[index];
        const lineDelay = 0.05 + (index * (MOTION.stagger.standard * 1000)) / 1000;
        const lineProgress = clamp01(springEnter(localTime, lineDelay, MOTION.hero.duration));
        const lineRect: Rect = {
          x: ruleX,
          y: y - lineHeight * 0.1,
          width: Math.max(ruleWidth, 1),
          height: lineHeight * 1.16,
        };
        if (line && lineProgress > 0) {
          // The line rises into place and the wipe rides the same eased value,
          // with a short anticipation dip first so the rise has an inside.
          const lineRaw = clamp01((localTime - lineDelay) / MOTION.hero.duration);
          const rise = entranceOffset(lineRaw, lineProgress, lineHeight * 0.32);
          const drawY = y + rise;
          clipRect(ctx, { ...lineRect, width: Math.max(1, lineRect.width * clamp01(lineProgress * 1.35)) }, () => {
            if (index % 2 === 1) {
              drawOutlinedText(ctx, line, x, drawY, {
                size: headline.size,
                weight: 520,
                color: style.color,
                align,
                lineWidth: Math.max(1, types.hairline * 1.5),
                alpha: 0.94,
              });
            } else {
              drawText(ctx, line, x, drawY, {
                size: headline.size,
                weight: 520,
                color: style.color,
                align,
                baseline: 'top',
                alpha: 0.98,
              });
            }
          });
        }
        y += lineHeight;
      }
    };
    drawHeadline();

    // rule + subtext + foot stagger after the hero
    drawRuleReveal(ctx, ruleX, ruleY + (1 - ruleProgress) * types.small * 0.5, ruleWidth, ruleProgress, {
      color: style.color,
      width: Math.max(1, types.hairline),
      alpha: 0.86,
      from: align === 'right' ? 'right' : align === 'left' ? 'left' : 'center',
    });
    if (subtext) {
      drawMetaCopy(ctx, subtext, x, ruleY + types.body * 0.92 + (1 - subProgress) * types.small * 0.6, frame, {
        size: types.small,
        align,
        alpha: 0.78 * subProgress,
      });
    }
    if (footProgress > 0) {
      const footY = safe.y + safe.height - types.micro * 0.4;
      const footRect = {
        x: align === 'right' ? safe.x + safe.width * 0.35 : safe.x,
        y: footY - types.micro,
        width: safe.width * 0.65,
        height: types.micro,
      };
      clipRect(ctx, { ...footRect, width: footRect.width * footProgress }, () => {
        drawTicks(ctx, footRect, {
          count: landscape ? 46 : 28,
          color: style.color,
          alpha: 0.34,
          maxLength: types.micro * 0.9,
          minLength: types.micro * 0.3,
          tallEvery: 5,
          seed: 3,
        });
      });
      drawText(
        ctx,
        `${String(Math.max(1, lineCount)).padStart(2, '0')} / ${String(
          Math.max(1, Math.ceil(text.split(/\s+/).filter(Boolean).length / 3)),
        ).padStart(2, '0')}`,
        align === 'right' ? safe.x : safe.x + safe.width,
        footY - types.micro * 1.95,
        {
          size: types.micro * 0.85,
          weight: 500,
          family: FONT_MONO,
          color: style.color,
          align: align === 'right' ? 'left' : 'right',
          alpha: 0.5 * footProgress,
        },
      );
    }
    drawRule(ctx, safe.x, safe.y + safe.height, safe.x + safe.width * footProgress, safe.y + safe.height, {
      color: style.color,
      width: Math.max(1, types.hairline * 0.8),
      alpha: 0.3,
    });
  } finally {
    ctx.restore();
  }

  endFrame(ctx);
  // keep `headlineHeight` and `subHeight` part of the layout contract
  void headlineHeight;
  void subHeight;
}

export const kineticTitle: MotionTemplate = {
  id: 'kinetic-title',
  name: 'Kinetic Title',
  category: 'title',
  description:
    'Editorial headline card with tracked eyebrow, alternating filled/outlined display lines, rule and film-tick foot. Hero lines spring in, children stagger 75 ms apart, and the underlying footage becomes the depth subject.',
  defaultDuration: 3.6,
  minDuration: 1.2,
  maxDuration: 12,
  params: PARAMS,
  draw,
};
