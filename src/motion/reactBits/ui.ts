/**
 * 7 React-Bits-inspired deterministic Canvas-2D UI primitives.
 *
 * Box-based primitives (`spotlightCard`, `tiltedCard`, `glassSurface`,
 * `magicBento`, `dock`, `marquee`, `stepper`) use `(x, y)` as the TOP-LEFT of
 * their bounding box, matching `mm.ui.*` conventions.
 */
import type { MotionSceneTheme } from '../../core/types';
import {
  FONT_MONO,
  FONT_UI,
  clamp,
  clamp01,
  lerp,
  rbDrawLabel,
  rbEaseOutCubic,
  rbFillCircle,
  rbFillRoundRect,
  rbMeasure,
  rbNum,
  rbResolveTheme,
  rbRoundRectPath,
  rbStr,
  rbStrokeLine,
  rbStrokeRoundRect,
  rbText,
  rbUnit,
  withAlpha,
  type ReactBitsStage,
} from './common';

export interface RbSpotlightCardOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  kicker?: string;
  headline?: string;
  subtitle?: string;
  spotlightColor?: string;
  spotX?: number;
  spotY?: number;
  progress?: number;
  time?: number;
  alpha?: number;
  radius?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbTiltedCardOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  kicker?: string;
  headline?: string;
  subtitle?: string;
  badge?: string;
  tiltX?: number;
  tiltY?: number;
  progress?: number;
  time?: number;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbGlassSurfaceOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  radius?: number;
  tint?: string;
  borderColor?: string;
  sheenProgress?: number;
  title?: string;
  subtitle?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbMagicBentoCell {
  kicker?: string;
  metric?: string;
  headline?: string;
  subtitle?: string;
}

export interface RbMagicBentoOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cells?: RbMagicBentoCell[];
  columns?: number;
  gap?: number;
  progress?: number;
  time?: number;
  spotlightColor?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbDockOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  items?: string[];
  activeIndex?: number;
  progress?: number;
  time?: number;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbMarqueeOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  items?: string[];
  progress?: number;
  time?: number;
  speed?: number;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbStepperOptions {
  x?: number;
  y?: number;
  width?: number;
  steps?: string[];
  progress?: number;
  activeStep?: number;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

/** 1. SpotlightCard: dark obsidian card with moving radial spotlight + lit border. */
export function drawSpotlightCard(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbSpotlightCardOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const w = Math.max(40, rbNum(options.width, stage.width * 0.44));
  const h = Math.max(40, rbNum(options.height, stage.height * 0.34));
  const x = rbNum(options.x, stage.cx - w / 2);
  const y = rbNum(options.y, stage.cy - h / 2);
  const r = rbNum(options.radius, 22 * u);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const phase = rbNum(options.progress, rbNum(options.time, 0) * 0.4);
  const spotColor = rbStr(options.spotlightColor, theme.accent);

  const sx = rbNum(options.spotX, x + w * (0.5 + 0.34 * Math.cos(phase * Math.PI * 2)));
  const sy = rbNum(options.spotY, y + h * (0.5 + 0.28 * Math.sin(phase * Math.PI * 2)));

  // Base surface
  rbFillRoundRect(ctx, x, y, w, h, r, theme.surface, alpha);

  // Clipped radial spotlight glow
  ctx.save();
  rbRoundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  const rad = Math.max(w, h) * 0.65;
  if (typeof ctx.createRadialGradient === 'function') {
    const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, rad);
    grad.addColorStop(0, withAlpha(spotColor, 0.28 * alpha));
    grad.addColorStop(0.55, withAlpha(spotColor, 0.08 * alpha));
    grad.addColorStop(1, withAlpha(spotColor, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  } else {
    rbFillCircle(ctx, sx, sy, rad * 0.5, spotColor, 0.14 * alpha);
  }
  ctx.restore();

  // Hairline + spotlight-tinted border
  rbStrokeRoundRect(ctx, x, y, w, h, r, theme.border, Math.max(1, 1.5 * u), alpha);
  rbStrokeRoundRect(ctx, x, y, w, h, r, spotColor, Math.max(1, 1.5 * u), alpha * 0.35);

  const pad = w * 0.08;
  const kicker = rbStr(options.kicker, '');
  if (kicker) {
    rbDrawLabel(ctx, kicker.toUpperCase(), x + pad, y + pad, {
      size: Math.max(10, 18 * u),
      weight: 600,
      family: FONT_MONO,
      color: spotColor,
      align: 'left',
      baseline: 'middle',
      alpha,
      maxWidth: w - pad * 2,
    });
  }
  const headline = rbStr(options.headline, '');
  if (headline) {
    rbDrawLabel(ctx, headline, x + pad, y + h * 0.48, {
      size: Math.max(14, h * 0.2),
      weight: 700,
      family: FONT_UI,
      color: theme.textPrimary,
      align: 'left',
      baseline: 'middle',
      alpha,
      maxWidth: w - pad * 2,
    });
  }
  const subtitle = rbStr(options.subtitle, '');
  if (subtitle) {
    rbDrawLabel(ctx, subtitle, x + pad, y + h * 0.72, {
      size: Math.max(10, h * 0.095),
      weight: 400,
      family: FONT_UI,
      color: theme.textMuted,
      align: 'left',
      baseline: 'middle',
      alpha,
      maxWidth: w - pad * 2,
    });
  }
}

/** 2. TiltedCard: pseudo-3D perspective tilt card with dynamic specular bevel. */
export function drawTiltedCard(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbTiltedCardOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const w = Math.max(40, rbNum(options.width, stage.width * 0.38));
  const h = Math.max(40, rbNum(options.height, stage.height * 0.42));
  const x = rbNum(options.x, stage.cx - w / 2);
  const y = rbNum(options.y, stage.cy - h / 2);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const t = rbNum(options.progress, rbNum(options.time, 0) * 0.4);
  const tiltX = clamp(rbNum(options.tiltX, Math.sin(t * Math.PI * 2) * 10), -24, 24);
  const tiltY = clamp(rbNum(options.tiltY, Math.cos(t * Math.PI * 2) * 8), -24, 24);

  const cx = x + w / 2;
  const cy = y + h / 2;
  const skewX = (tiltY * Math.PI) / 180 * 0.22;
  const skewY = (tiltX * Math.PI) / 180 * 0.16;
  const scaleX = clamp(1 - Math.abs(tiltY) * 0.005, 0.85, 1);
  const scaleY = clamp(1 - Math.abs(tiltX) * 0.005, 0.85, 1);

  // Soft depth shadow shifted opposite tilt
  rbFillRoundRect(
    ctx,
    x - tiltY * 1.1 * u,
    y + 14 * u - tiltX * 0.8 * u,
    w,
    h,
    24 * u,
    '#000000',
    alpha * 0.35,
  );

  ctx.save();
  ctx.translate(cx, cy);
  ctx.transform(scaleX, skewY, skewX, scaleY, 0, 0);
  ctx.translate(-cx, -cy);

  rbFillRoundRect(ctx, x, y, w, h, 24 * u, theme.surface, alpha);
  // Top specular bevel edge
  rbStrokeRoundRect(ctx, x, y, w, h, 24 * u, theme.border, Math.max(1, 2 * u), alpha);
  rbStrokeLine(ctx, x + 28 * u, y + 2 * u, x + w - 28 * u, y + 2 * u, theme.accentBright, Math.max(1, 2 * u), alpha * 0.45);

  const pad = w * 0.09;
  const kicker = rbStr(options.kicker, '');
  if (kicker) {
    rbDrawLabel(ctx, kicker.toUpperCase(), x + pad, y + pad * 1.1, {
      size: Math.max(10, 18 * u),
      weight: 600,
      family: FONT_MONO,
      color: theme.accent,
      align: 'left',
      baseline: 'middle',
      alpha,
      maxWidth: w - pad * 2,
    });
  }
  const headline = rbStr(options.headline, '');
  if (headline) {
    rbDrawLabel(ctx, headline, x + pad, y + h * 0.5, {
      size: Math.max(14, h * 0.18),
      weight: 700,
      family: FONT_UI,
      color: theme.textPrimary,
      align: 'left',
      baseline: 'middle',
      alpha,
      maxWidth: w - pad * 2,
    });
  }
  const subtitle = rbStr(options.subtitle, '');
  if (subtitle) {
    rbDrawLabel(ctx, subtitle, x + pad, y + h * 0.74, {
      size: Math.max(10, h * 0.085),
      weight: 400,
      family: FONT_UI,
      color: theme.textMuted,
      align: 'left',
      baseline: 'middle',
      alpha,
      maxWidth: w - pad * 2,
    });
  }
  const badge = rbStr(options.badge, '');
  if (badge) {
    const bw = Math.max(60 * u, badge.length * 14 * u);
    const bh = 28 * u;
    rbFillRoundRect(ctx, x + w - pad - bw, y + pad * 0.7, bw, bh, bh / 2, theme.accent, alpha);
    rbDrawLabel(ctx, badge, x + w - pad - bw / 2, y + pad * 0.7 + bh / 2, {
      size: 13 * u,
      weight: 700,
      family: FONT_MONO,
      color: theme.bgPrimary,
      align: 'center',
      baseline: 'middle',
      alpha,
    });
  }

  ctx.restore();
}

/** 3. GlassSurface: frosted translucent glass card with diagonal specular sheen. */
export function drawGlassSurface(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbGlassSurfaceOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const w = Math.max(32, rbNum(options.width, stage.width * 0.42));
  const h = Math.max(32, rbNum(options.height, stage.height * 0.24));
  const x = rbNum(options.x, stage.cx - w / 2);
  const y = rbNum(options.y, stage.cy - h / 2);
  const r = rbNum(options.radius, 22 * u);
  const alpha = clamp01(rbNum(options.alpha, 0.92));
  const tint = rbStr(options.tint, theme.textPrimary);
  const borderCol = rbStr(options.borderColor, theme.textPrimary);
  const sheenP = clamp01(rbNum(options.sheenProgress, 0.35));

  ctx.save();
  if (typeof ctx.createLinearGradient === 'function') {
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, withAlpha(tint, 0.14 * alpha));
    grad.addColorStop(0.5, withAlpha(theme.surface, 0.62 * alpha));
    grad.addColorStop(1, withAlpha(theme.bgSecondary, 0.72 * alpha));
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = withAlpha(theme.surface, 0.65 * alpha);
  }
  rbRoundRectPath(ctx, x, y, w, h, r);
  ctx.fill();

  // Diagonal specular sheen ribbon inside glass bounds
  ctx.save();
  rbRoundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  const sx = lerp(x - w * 0.4, x + w * 1.1, sheenP);
  ctx.fillStyle = withAlpha(tint, 0.08 * alpha);
  ctx.beginPath();
  ctx.moveTo(sx, y);
  ctx.lineTo(sx + w * 0.18, y);
  ctx.lineTo(sx - w * 0.06, y + h);
  ctx.lineTo(sx - w * 0.24, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.restore();

  rbStrokeRoundRect(ctx, x, y, w, h, r, borderCol, Math.max(1, 1.4 * u), alpha * 0.26);
  // Brighter top lip
  rbStrokeLine(ctx, x + r, y + 1, x + w - r, y + 1, borderCol, Math.max(1, 1.4 * u), alpha * 0.42);

  const title = rbStr(options.title, '');
  if (title) {
    rbDrawLabel(ctx, title, x + w / 2, y + h * (options.subtitle ? 0.42 : 0.5), {
      size: Math.max(12, h * 0.24),
      weight: 700,
      family: FONT_UI,
      color: theme.textPrimary,
      align: 'center',
      baseline: 'middle',
      alpha,
      maxWidth: w * 0.84,
    });
  }
  const subtitle = rbStr(options.subtitle, '');
  if (subtitle) {
    rbDrawLabel(ctx, subtitle, x + w / 2, y + h * 0.68, {
      size: Math.max(10, h * 0.13),
      weight: 400,
      family: FONT_MONO,
      color: theme.textMuted,
      align: 'center',
      baseline: 'middle',
      alpha,
      maxWidth: w * 0.84,
    });
  }
}

/** 4. MagicBento: bento grid with shared roving spotlight sweeping across cells. */
export function drawMagicBento(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbMagicBentoOptions = {},
): void {
  const cells = Array.isArray(options.cells) ? options.cells : [];
  if (cells.length === 0) return;
  const u = rbUnit(stage);
  const x = rbNum(options.x, stage.safe * 2);
  const y = rbNum(options.y, stage.cy - stage.height * 0.22);
  const width = Math.max(40, rbNum(options.width, stage.width - stage.safe * 4));
  const height = Math.max(40, rbNum(options.height, stage.height * 0.44));
  const columns = clamp(Math.floor(rbNum(options.columns, cells.length === 4 ? 2 : Math.min(3, cells.length))), 1, 4);
  const gap = Math.max(0, rbNum(options.gap, 22 * u));
  const rows = Math.ceil(cells.length / columns);
  const cellW = (width - gap * (columns - 1)) / columns;
  const cellH = (height - gap * (rows - 1)) / rows;
  const phase = rbNum(options.progress, rbNum(options.time, 0) * 0.35);
  const spotX = x + width * (0.5 + 0.42 * Math.cos(phase * Math.PI * 2));
  const spotY = y + height * (0.5 + 0.36 * Math.sin(phase * Math.PI * 2));

  cells.forEach((cell, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    drawSpotlightCard(ctx, stage, {
      theme: options.theme,
      x: x + col * (cellW + gap),
      y: y + row * (cellH + gap),
      width: cellW,
      height: cellH,
      kicker: cell.kicker,
      headline: cell.metric ?? cell.headline,
      subtitle: cell.subtitle,
      spotX,
      spotY,
      spotlightColor: options.spotlightColor,
      alpha: options.alpha,
    });
  });
}

/** 5. Dock: magnified horizontal dock bar with neighbor falloff. */
export function drawDock(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbDockOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const items = Array.isArray(options.items) && options.items.length > 0
    ? options.items.map((v) => rbText(v)).filter(Boolean)
    : ['CUT', 'FX', 'LUT', 'MOTION', 'EXPORT'];
  const w = Math.max(120, rbNum(options.width, stage.width * 0.52));
  const h = Math.max(40, rbNum(options.height, 84 * u));
  const x = rbNum(options.x, stage.cx - w / 2);
  const y = rbNum(options.y, stage.height - h - stage.safe * 1.5);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const p = clamp01(rbNum(options.progress, 0));
  const focus = rbNum(options.activeIndex, p * Math.max(0, items.length - 1));

  rbFillRoundRect(ctx, x, y, w, h, h / 2, theme.surface, alpha * 0.92);
  rbStrokeRoundRect(ctx, x, y, w, h, h / 2, theme.border, Math.max(1, 1.5 * u), alpha);

  const slotW = w / items.length;
  items.forEach((label, i) => {
    const dist = Math.abs(i - focus);
    const boost = Math.exp(-(dist * dist) / 1.1);
    const pillR = h * (0.3 + 0.14 * boost);
    const cx = x + (i + 0.5) * slotW;
    const cy = y + h * 0.5 - boost * h * 0.16;
    rbFillCircle(ctx, cx, cy, pillR, boost > 0.55 ? theme.accent : theme.bgSecondary, alpha);
    rbStrokeRoundRect(ctx, cx - pillR, cy - pillR, pillR * 2, pillR * 2, pillR, theme.border, Math.max(1, u), alpha);
    rbDrawLabel(ctx, label.slice(0, 4).toUpperCase(), cx, cy, {
      size: Math.max(9, pillR * 0.48),
      weight: 700,
      family: FONT_MONO,
      color: boost > 0.55 ? theme.bgPrimary : theme.textPrimary,
      align: 'center',
      baseline: 'middle',
      alpha,
    });
  });
}

/** 6. Marquee: continuous horizontal scrolling pill/tag ticker. */
export function drawMarquee(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbMarqueeOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const items = Array.isArray(options.items) && options.items.length > 0
    ? options.items.map((v) => rbText(v)).filter(Boolean)
    : ['FRAME ACCURATE', '60 FPS', 'WEBGL2 SHADERS', '3D LUTS', 'LOCAL FIRST'];
  const w = Math.max(100, rbNum(options.width, stage.width * 0.86));
  const h = Math.max(32, rbNum(options.height, 58 * u));
  const x = rbNum(options.x, stage.cx - w / 2);
  const y = rbNum(options.y, stage.cy - h / 2);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const phase = rbNum(options.progress, rbNum(options.time, 0) * rbNum(options.speed, 0.25));

  const gap = 18 * u;
  const pillWidths = items.map((item) => Math.max(90 * u, rbMeasure(ctx, item, { size: h * 0.4, weight: 600, family: FONT_MONO }) + 44 * u));
  const loopW = pillWidths.reduce((s, pw) => s + pw + gap, 0);
  const shift = ((phase * loopW) % loopW + loopW) % loopW;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  for (let rep = -1; rep <= 2; rep += 1) {
    let cursor = x + rep * loopW - shift;
    for (let i = 0; i < items.length; i += 1) {
      const pw = pillWidths[i];
      if (cursor + pw >= x && cursor <= x + w) {
        rbFillRoundRect(ctx, cursor, y + 2 * u, pw, h - 4 * u, (h - 4 * u) / 2, theme.surface, alpha);
        rbStrokeRoundRect(ctx, cursor, y + 2 * u, pw, h - 4 * u, (h - 4 * u) / 2, theme.border, Math.max(1, u), alpha);
        rbDrawLabel(ctx, items[i], cursor + pw / 2, y + h / 2, {
          size: h * 0.36,
          weight: 600,
          family: FONT_MONO,
          color: i % 2 === 0 ? theme.textPrimary : theme.accentBright,
          align: 'center',
          baseline: 'middle',
          alpha,
        });
      }
      cursor += pw + gap;
    }
  }
  ctx.restore();
}

/** 7. Stepper: multi-step progress rail with animated connector and active node. */
export function drawStepper(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbStepperOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const steps = Array.isArray(options.steps) && options.steps.length >= 2
    ? options.steps.map((s) => rbText(s)).filter(Boolean)
    : ['Plan', 'Build', 'Verify', 'Export'];
  const w = Math.max(120, rbNum(options.width, stage.width * 0.68));
  const x = rbNum(options.x, stage.cx - w / 2);
  const y = rbNum(options.y, stage.cy);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const p = clamp01(rbNum(options.progress, 0.5));
  const activeFloat = rbNum(options.activeStep, p * (steps.length - 1));
  const fillRatio = clamp01(activeFloat / Math.max(1, steps.length - 1));
  const r = 20 * u;

  rbStrokeLine(ctx, x + r, y, x + w - r, y, theme.border, Math.max(2, 4 * u), alpha);
  rbStrokeLine(ctx, x + r, y, x + r + (w - r * 2) * fillRatio, y, theme.accent, Math.max(2, 4 * u), alpha);

  steps.forEach((label, i) => {
    const sx = x + r + ((w - r * 2) * i) / Math.max(1, steps.length - 1);
    const done = i <= activeFloat + 0.01;
    const current = Math.abs(i - activeFloat) < 0.5;
    const nodeR = current ? r * 1.2 : r;
    rbFillCircle(ctx, sx, y, nodeR, done ? theme.accent : theme.surface, alpha);
    rbStrokeRoundRect(
      ctx,
      sx - nodeR,
      y - nodeR,
      nodeR * 2,
      nodeR * 2,
      nodeR,
      done ? theme.accentBright : theme.border,
      Math.max(1.5, 2 * u),
      alpha,
    );
    rbDrawLabel(ctx, String(i + 1), sx, y, {
      size: nodeR * 0.85,
      weight: 700,
      family: FONT_MONO,
      color: done ? theme.bgPrimary : theme.textMuted,
      align: 'center',
      baseline: 'middle',
      alpha,
    });
    rbDrawLabel(ctx, label, sx, y + r * 2.1, {
      size: 18 * u,
      weight: current ? 700 : 500,
      family: FONT_UI,
      color: current ? theme.textPrimary : theme.textMuted,
      align: 'center',
      baseline: 'middle',
      alpha: rbEaseOutCubic(alpha),
    });
  });
}
