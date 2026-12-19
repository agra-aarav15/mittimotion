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
import { clamp, clamp01, ease, smoothstep } from '../anim';
import {
  clipRect,
  drawRuleReveal,
  drawText,
  drawTicks,
  drawVerticalText,
  fitText,
  FONT_MONO,
  isPortrait,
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
  // The rule hangs off the *last line's cap bottom*, not off the text box.
  // `headline.height` is lines x lineHeight and the glyphs are drawn at
  // baseline 'top', so the final line's caps end well above the box bottom.
  // Parking the rule on the box left a ~60px void under the headline and
  // pushed the subtext down into the rule.
  const capBottomInset = lineHeight - headline.size * 0.72;
  const headlineCapBottom = blockTop + eyebrowHeight + headlineHeight - capBottomInset;
  const ruleY = headlineCapBottom + types.small * 0.78;
  // Subtext keeps its own measure below the rule rather than being positioned
  // as a multiple of the rule's y: the two rows must never share pixels.
  const subBaselineY = ruleY + types.small * 1.55;

  beginFrame(ctx, frame, {});
  // templates draw in top-left canvas coordinates
  ctx.translate(-size.width / 2, -size.height / 2);

  const progress = duration > 0 ? ease('easeInOut', clamp01(localTime / duration)) : 0;
  // The exit is sized from the panel entrance it answers, not an arbitrary 0.42.
  const exit = exitAccelerate(localTime, duration, exitDurationFor(MOTION.panel.duration));
  const seconds = Math.max(0, localTime);
  // Idle drift resolves. A card that breathes forever looks unsteady; a card
  // that settles shows the motion was designed and then decided to stop.
  const settle = 1 - smoothstep(clamp01((seconds - 0.5) / 1.8));
  const titleFloat = Math.sin(seconds * 1.4 + 0.4) * size.height * 0.004 * settle;
  const titleBreath = 1 + 0.005 * Math.sin(seconds * 1.15) * settle;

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
  const midShiftY = Math.sin(seconds * 0.9 + 0.8) * size.height * 0.012 * settle;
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
  const breathe = 1 + 0.012 * Math.sin(seconds * 1.7) * settle;
  const floatY = Math.sin(seconds * 1.25) * size.height * 0.006 * settle;
  if (media) {
    const cardW = size.width * (landscape ? 0.82 : 0.88);
    // Portrait used to run a half-height card nudged above centre (`0.42`).
    // On a 1080x1920 frame that ended the footage around y=1590 and left a
    // ~250 px band of empty backdrop between the card and the tick row, so the
    // card looked placed rather than composed. The card now matches the
    // landscape framing — 0.72 tall on the frame's midline — which leaves the
    // same margin top and bottom and lets the type block sit inside the image.
    const cardH = size.height * 0.72;
    const cardCx = size.width / 2 - (progress - 0.5) * size.width * 0.03;
    const cardCy = size.height * 0.5 + floatY;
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

  // Soft elliptical scrim behind the type block. A rounded rectangle here
  // reads as a floating card with a hard cut where it meets the frame; a
  // radial falloff has no visible edge anywhere, so the type separates from
  // the depth layers without announcing a shape.
  ctx.save();
  try {
    const measureHeight = blockHeight - footHeight;
    const centreX = ruleX + ruleWidth / 2;
    const centreY = blockTop + titleFloat + measureHeight / 2;
    // The scrim has to hold up under the *subtext*, which runs the full
    // measure to the right of the headline's first line. At 0.62 x ruleWidth
    // the falloff reached zero before the end of that line, so the support
    // copy landed on bare saturated footage and grey-on-yellow disappeared.
    // Stretching the ellipse and holding 0.5 out to three quarters keeps the
    // headline's core dark while giving the last word of the subtext a floor.
    const radiusX = Math.max(1, ruleWidth * 0.82 + types.small * 1.6);
    const radiusY = Math.max(1, measureHeight * 0.72 + types.small);
    ctx.translate(centreX, centreY);
    ctx.scale(1, radiusY / radiusX);
    const scrim = ctx.createRadialGradient(0, 0, 0, 0, 0, radiusX);
    scrim.addColorStop(0, 'rgba(8,7,6,0.8)');
    scrim.addColorStop(0.6, 'rgba(8,7,6,0.66)');
    scrim.addColorStop(0.86, 'rgba(8,7,6,0.34)');
    scrim.addColorStop(1, 'rgba(8,7,6,0)');
    ctx.fillStyle = scrim;
    const overW = size.width * 1.6;
    const overH = size.height * 1.6;
    ctx.fillRect(-overW / 2, -overH / 2, overW, overH);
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

    // Vertical folio, portrait only, and only when the type sits on the depth
    // backdrop. The portrait card is 0.88 wide — flush with the safe area — so
    // it covers every pixel the rotated folio used to occupy; the mark then
    // rendered as 0.26-alpha glyphs smeared across the footage's lower-right
    // corner, which reads as a rendering fault, not as a logo. Without footage
    // it stays: it is a watermark on the backdrop, where it belongs.
    if (isPortrait(size) && !media) {
      const folioY = safe.y + safe.height - types.micro * 2.6;
      drawVerticalText(ctx, 'TITLES / MITTI MOTION', safe.x + safe.width - types.micro * 0.9, folioY, {
        size: types.micro * 0.8,
        weight: 500,
        family: FONT_MONO,
        color: style.color,
        alpha: 0.26 * eyebrowEase,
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
      // The eyebrow rule measures the *type block*, not the safe area: running
      // it to the frame edge leaves a stray hairline floating past the copy.
      const ruleEnd =
        align === 'left' ? ruleX + ruleWidth : align === 'right' ? ruleX : ruleX + ruleWidth;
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
            // One weight for every line. Alternating outline/solid only reads
            // as intent when the split is authored; on an auto-wrapped headline
            // it just looks like the second line lost its fill.
            drawText(ctx, line, x, drawY, {
              size: headline.size,
              weight: 520,
              color: style.color,
              align,
              baseline: 'top',
              alpha: 0.98,
            });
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
      // Support copy sits on top of whatever the footage happens to be doing,
      // so it needs its own separation: a short soft shadow underneath and a
      // half-weight step up from 450 to 520. On a yellow bar the old 450 at
      // 0.78 vanished no matter how the scrim was tuned.
      ctx.save();
      try {
        ctx.shadowColor = 'rgba(8,7,6,0.62)';
        ctx.shadowBlur = 14 * scale;
        ctx.shadowOffsetY = 1 * scale;
        drawMetaCopy(ctx, subtext, x, subBaselineY + (1 - subProgress) * types.small * 0.6, frame, {
          size: types.small,
          weight: 520,
          align,
          alpha: 0.9 * subProgress,
        });
      } finally {
        ctx.restore();
      }
    }
    if (footProgress > 0) {
      // The tick row and the folio sit on one baseline block, and the tick
      // row is the only rule down here. The old code also stroked a separate
      // full-width hairline on the safe-area bottom, which put two hairlines
      // a few pixels apart at different widths — the classic "why does this
      // look slightly wrong" pair. One line, one weight.
      const footY = safe.y + safe.height;
      const tickBaseline = footY - types.micro * 0.1;
      const footRect = {
        x: align === 'right' ? safe.x + safe.width * 0.35 : safe.x,
        y: tickBaseline - types.micro,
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
      // Folio sits above the tick row so the ticks stay the lowest mark.
      // The figure is the line count, not the word count: "01 / 01" on a
      // one-line title says nothing and "01 / 02" for a four-word title is
      // invented metadata. One line reads "01", two lines "02" — a folio that
      // is always true and always legible.
      const folio = String(Math.max(1, lineCount)).padStart(2, '0');
      drawText(
        ctx,
        folio,
        align === 'right' ? safe.x : safe.x + safe.width,
        footY - types.micro * 2.1,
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
  } finally {
    ctx.restore();
  }

  endFrame(ctx);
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
