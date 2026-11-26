/**
 * 10 React-Bits-inspired deterministic Canvas-2D background primitives.
 *
 * All fill/draw within `0..stage.width` x `0..stage.height` using deterministic
 * trigonometry and `rbCreateRng`. Default palette respects MittiMotion's warm
 * obsidian / ivory / terracotta art direction.
 */
import type { MotionSceneTheme } from '../../core/types';
import {
  clamp,
  clamp01,
  lerp,
  rbCreateRng,
  rbFillCircle,
  rbFillRect,
  rbNum,
  rbResolveTheme,
  rbStr,
  rbStrokeLine,
  rbUnit,
  withAlpha,
  type ReactBitsStage,
} from './common';

export interface RbAuroraOptions {
  time?: number;
  progress?: number;
  speed?: number;
  amplitude?: number;
  blend?: number;
  colors?: string[];
  baseColor?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbSilkOptions {
  time?: number;
  progress?: number;
  speed?: number;
  layers?: number;
  color?: string;
  secondaryColor?: string;
  baseColor?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbBeamsOptions {
  time?: number;
  progress?: number;
  count?: number;
  angle?: number;
  color?: string;
  baseColor?: string;
  alpha?: number;
  speed?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbDotGridOptions {
  time?: number;
  progress?: number;
  spacing?: number;
  dotRadius?: number;
  color?: string;
  activeColor?: string;
  originX?: number;
  originY?: number;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbWavesOptions {
  time?: number;
  progress?: number;
  lines?: number;
  amplitude?: number;
  frequency?: number;
  color?: string;
  baseColor?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbGridDistortionOptions {
  time?: number;
  progress?: number;
  spacing?: number;
  strength?: number;
  color?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbCrtWarpOptions {
  time?: number;
  progress?: number;
  scanlineSpacing?: number;
  curvature?: number;
  rollSpeed?: number;
  color?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbIridescenceOptions {
  time?: number;
  progress?: number;
  speed?: number;
  colors?: string[];
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbLightningOptions {
  time?: number;
  progress?: number;
  seed?: number;
  branches?: number;
  color?: string;
  alpha?: number;
  x?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbStarfieldOptions {
  time?: number;
  progress?: number;
  count?: number;
  speed?: number;
  seed?: number;
  color?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

/** 1. Aurora: multi-stop flowing organic auroral ribbons over deep backdrop. */
export function drawAuroraBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbAuroraOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 6) * rbNum(options.speed, 1);
  const alpha = clamp01(rbNum(options.alpha, 0.85));
  const amp = clamp(rbNum(options.amplitude, 1), 0.2, 2.5);
  const base = rbStr(options.baseColor, theme.bgPrimary);
  const colors =
    Array.isArray(options.colors) && options.colors.length >= 2
      ? options.colors.filter((c): c is string => typeof c === 'string' && c.length > 0)
      : [theme.accent, theme.accentBright, '#d97736'];

  rbFillRect(ctx, 0, 0, stage.width, stage.height, base, 1);

  // Soft radial atmospheric blooms + flowing ribbon polygons
  const bandCount = Math.min(4, Math.max(2, colors.length));
  const steps = 18;
  for (let b = 0; b < bandCount; b += 1) {
    const col = colors[b % colors.length];
    const baseY = stage.height * (0.24 + b * 0.16);
    const thick = stage.height * (0.16 + 0.04 * Math.sin(t * 0.6 + b));

    ctx.save();
    if (typeof ctx.createLinearGradient === 'function') {
      const grad = ctx.createLinearGradient(0, baseY - thick, stage.width, baseY + thick);
      grad.addColorStop(0, withAlpha(col, 0));
      grad.addColorStop(0.25, withAlpha(col, 0.24 * alpha));
      grad.addColorStop(0.55, withAlpha(col, 0.34 * alpha));
      grad.addColorStop(0.85, withAlpha(col, 0.18 * alpha));
      grad.addColorStop(1, withAlpha(col, 0));
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = withAlpha(col, 0.24 * alpha);
    }

    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const x = u * stage.width;
      const wave =
        Math.sin(u * Math.PI * 2.2 + t * 0.8 + b * 1.4) * stage.height * 0.09 * amp +
        Math.cos(u * Math.PI * 3.7 - t * 0.55 + b) * stage.height * 0.04 * amp;
      const y = baseY + wave - thick * 0.5;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = steps; i >= 0; i -= 1) {
      const u = i / steps;
      const x = u * stage.width;
      const wave =
        Math.sin(u * Math.PI * 2.2 + t * 0.8 + b * 1.4 + 0.5) * stage.height * 0.09 * amp +
        Math.cos(u * Math.PI * 3.1 - t * 0.4 + b) * stage.height * 0.04 * amp;
      const y = baseY + wave + thick * 0.5;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

/** 2. Silk: layered flowing satin wave curtains with specular crests. */
export function drawSilkBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbSilkOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 5) * rbNum(options.speed, 1);
  const layers = clamp(Math.floor(rbNum(options.layers, 6)), 2, 12);
  const alpha = clamp01(rbNum(options.alpha, 0.75));
  const base = rbStr(options.baseColor, theme.bgPrimary);
  const color = rbStr(options.color, theme.surface);
  const highlight = rbStr(options.secondaryColor, theme.accent);

  rbFillRect(ctx, 0, 0, stage.width, stage.height, base, 1);

  const steps = 20;
  for (let l = 0; l < layers; l += 1) {
    const frac = l / Math.max(1, layers - 1);
    const yCenter = stage.height * (0.18 + frac * 0.7);
    const waveAmp = stage.height * (0.055 + frac * 0.03);
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const px = u * stage.width;
      const py =
        yCenter +
        Math.sin(u * Math.PI * 2.5 + t * 0.7 + l * 0.9) * waveAmp +
        Math.cos(u * Math.PI * 1.3 - t * 0.45 + l * 1.3) * waveAmp * 0.45;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.lineTo(stage.width, stage.height);
    ctx.lineTo(0, stage.height);
    ctx.closePath();

    if (typeof ctx.createLinearGradient === 'function') {
      const grad = ctx.createLinearGradient(0, yCenter - waveAmp, 0, stage.height);
      grad.addColorStop(0, withAlpha(l % 2 === 0 ? highlight : color, (0.14 + frac * 0.14) * alpha));
      grad.addColorStop(0.35, withAlpha(color, 0.45 * alpha));
      grad.addColorStop(1, withAlpha(base, 0.85));
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = withAlpha(color, 0.3 * alpha);
    }
    ctx.fill();

    // Specular silk crest line
    ctx.strokeStyle = withAlpha(highlight, (0.15 + 0.12 * Math.sin(t + l)) * alpha);
    ctx.lineWidth = Math.max(1, 1.8 * rbUnit(stage));
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const px = u * stage.width;
      const py =
        yCenter +
        Math.sin(u * Math.PI * 2.5 + t * 0.7 + l * 0.9) * waveAmp +
        Math.cos(u * Math.PI * 1.3 - t * 0.45 + l * 1.3) * waveAmp * 0.45;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }
}

/** 3. Beams: volumetric angled light beams sweeping across the frame. */
export function drawBeamsBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbBeamsOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 6) * rbNum(options.speed, 1);
  const count = clamp(Math.floor(rbNum(options.count, 5)), 1, 12);
  const angleDeg = rbNum(options.angle, 26);
  const base = rbStr(options.baseColor, theme.bgPrimary);
  const color = rbStr(options.color, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 0.32));

  rbFillRect(ctx, 0, 0, stage.width, stage.height, base, 1);

  const tan = Math.tan((angleDeg * Math.PI) / 180);
  const sweepSpan = stage.width * 1.4;
  for (let i = 0; i < count; i += 1) {
    const frac = i / Math.max(1, count);
    const drift = Math.sin(t * 0.55 + i * 1.7) * stage.width * 0.08;
    const topX = -stage.width * 0.2 + frac * sweepSpan + drift;
    const beamW = stage.width * (0.06 + (i % 3) * 0.035);
    const bottomShift = stage.height * tan;
    const beamAlpha = alpha * (0.55 + 0.45 * Math.sin(t * 0.9 + i * 2.1));

    ctx.save();
    if (typeof ctx.createLinearGradient === 'function') {
      const grad = ctx.createLinearGradient(topX, 0, topX + bottomShift, stage.height);
      grad.addColorStop(0, withAlpha(color, beamAlpha));
      grad.addColorStop(0.55, withAlpha(color, beamAlpha * 0.35));
      grad.addColorStop(1, withAlpha(color, 0));
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = withAlpha(color, beamAlpha * 0.5);
    }
    ctx.beginPath();
    ctx.moveTo(topX, 0);
    ctx.lineTo(topX + beamW, 0);
    ctx.lineTo(topX + beamW * 1.7 + bottomShift, stage.height);
    ctx.lineTo(topX - beamW * 0.3 + bottomShift, stage.height);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

/** 4. DotGrid: radial ripple dot grid pulsing in radius and accent colour. */
export function drawDotGridBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbDotGridOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const spacing = Math.max(12, rbNum(options.spacing, 56 * u));
  const baseRadius = Math.max(0.8, rbNum(options.dotRadius, 2.2 * u));
  const color = rbStr(options.color, theme.border);
  const activeColor = rbStr(options.activeColor, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 0.75));
  const t = rbNum(options.time, rbNum(options.progress, 0) * 5);
  const ox = rbNum(options.originX, stage.cx + Math.cos(t * 0.6) * stage.width * 0.16);
  const oy = rbNum(options.originY, stage.cy + Math.sin(t * 0.5) * stage.height * 0.14);
  const maxDist = Math.hypot(stage.width, stage.height) * 0.6;

  for (let x = spacing * 0.5; x < stage.width; x += spacing) {
    for (let y = spacing * 0.5; y < stage.height; y += spacing) {
      const dist = Math.hypot(x - ox, y - oy);
      const wave = 0.5 + 0.5 * Math.sin(dist / Math.max(20, 90 * u) - t * 3.2);
      const prox = clamp01(1 - dist / Math.max(1, maxDist));
      const energy = clamp01(wave * 0.65 + prox * 0.35);
      const r = baseRadius * (1 + energy * 1.5);
      rbFillCircle(ctx, x, y, r, energy > 0.72 ? activeColor : color, alpha * (0.35 + energy * 0.65));
    }
  }
}

/** 5. Waves: topographic contour sine waves across the stage. */
export function drawWavesBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbWavesOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const lines = clamp(Math.floor(rbNum(options.lines, 14)), 3, 40);
  const amp = rbNum(options.amplitude, stage.height * 0.045);
  const freq = rbNum(options.frequency, 2.4);
  const color = rbStr(options.color, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 0.38));
  const t = rbNum(options.time, rbNum(options.progress, 0) * 6);
  const lw = Math.max(0.75, 1.6 * rbUnit(stage));
  const steps = 28;

  for (let l = 0; l < lines; l += 1) {
    const frac = l / Math.max(1, lines - 1);
    const baseY = lerp(stage.height * 0.14, stage.height * 0.88, frac);
    const lineAlpha = alpha * (0.25 + 0.75 * Math.sin(Math.PI * frac));
    ctx.save();
    ctx.strokeStyle = withAlpha(l % 3 === 0 ? theme.accentBright : color, lineAlpha);
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const px = u * stage.width;
      const py =
        baseY +
        Math.sin(u * Math.PI * freq + t * 0.9 + l * 0.45) * amp +
        Math.cos(u * Math.PI * (freq * 0.5) - t * 0.5 + l * 0.8) * amp * 0.4;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }
}

/** 6. GridDistortion: perspective/ripple-warped grid curving around a moving focus. */
export function drawGridDistortionBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbGridDistortionOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const spacing = Math.max(20, rbNum(options.spacing, 84 * u));
  const strength = rbNum(options.strength, 42 * u);
  const color = rbStr(options.color, theme.border);
  const alpha = clamp01(rbNum(options.alpha, 0.55));
  const t = rbNum(options.time, rbNum(options.progress, 0) * 5);
  const fx = stage.cx + Math.sin(t * 0.8) * stage.width * 0.22;
  const fy = stage.cy + Math.cos(t * 0.65) * stage.height * 0.18;
  const lw = Math.max(0.75, 1.3 * u);

  const warp = (x: number, y: number): [number, number] => {
    const dx = x - fx;
    const dy = y - fy;
    const dist = Math.max(24, Math.hypot(dx, dy));
    const push = strength * Math.exp(-dist / (220 * u));
    return [x + (dx / dist) * push, y + (dy / dist) * push];
  };

  ctx.save();
  ctx.strokeStyle = withAlpha(color, alpha);
  ctx.lineWidth = lw;

  const cols = Math.ceil(stage.width / spacing) + 1;
  const rows = Math.ceil(stage.height / spacing) + 1;

  for (let c = 0; c <= cols; c += 1) {
    const x = c * spacing;
    ctx.beginPath();
    for (let r = 0; r <= rows; r += 1) {
      const [wx, wy] = warp(x, r * spacing);
      if (r === 0) ctx.moveTo(wx, wy);
      else ctx.lineTo(wx, wy);
    }
    ctx.stroke();
  }
  for (let r = 0; r <= rows; r += 1) {
    const y = r * spacing;
    ctx.beginPath();
    for (let c = 0; c <= cols; c += 1) {
      const [wx, wy] = warp(c * spacing, y);
      if (c === 0) ctx.moveTo(wx, wy);
      else ctx.lineTo(wx, wy);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** 7. CrtWarp: curved phosphor scanlines + rolling sync bar + edge vignette. */
export function drawCrtWarpBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbCrtWarpOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const u = rbUnit(stage);
  const spacing = Math.max(4, rbNum(options.scanlineSpacing, 12 * u));
  const curve = clamp(rbNum(options.curvature, 0.16), 0, 0.6);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 4);
  const rollSpeed = rbNum(options.rollSpeed, 0.25);
  const color = rbStr(options.color, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 0.28));

  ctx.save();
  ctx.strokeStyle = withAlpha(theme.textMuted, alpha * 0.45);
  ctx.lineWidth = Math.max(0.75, 1.2 * u);
  const steps = 16;
  for (let y = 0; y < stage.height; y += spacing) {
    const ny = (y / stage.height) * 2 - 1;
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const nx = (i / steps) * 2 - 1;
      const bow = ny * (1 - curve * (1 - nx * nx));
      const px = (nx * 0.5 + 0.5) * stage.width;
      const py = (bow * 0.5 + 0.5) * stage.height;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Rolling phosphor sync band
  const syncY = (((t * rollSpeed) % 1) + 1) % 1 * stage.height;
  rbFillRect(ctx, 0, syncY - 14 * u, stage.width, 28 * u, color, alpha * 0.35);
}

/** 8. Iridescence: warm metallic interference waves in obsidian/terracotta/ivory. */
export function drawIridescenceBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbIridescenceOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 6) * rbNum(options.speed, 1);
  const alpha = clamp01(rbNum(options.alpha, 0.72));
  const colors =
    Array.isArray(options.colors) && options.colors.length >= 2
      ? options.colors.filter((c): c is string => typeof c === 'string' && c.length > 0)
      : [theme.bgSecondary, theme.accent, theme.accentBright, theme.surface];

  rbFillRect(ctx, 0, 0, stage.width, stage.height, theme.bgPrimary, 1);

  const ribbons = 5;
  for (let r = 0; r < ribbons; r += 1) {
    const cx = stage.cx + Math.cos(t * 0.5 + r * 1.3) * stage.width * 0.28;
    const cy = stage.cy + Math.sin(t * 0.4 + r * 1.7) * stage.height * 0.24;
    const rad = Math.max(stage.width, stage.height) * (0.28 + 0.08 * r);
    const col = colors[r % colors.length];
    ctx.save();
    if (typeof ctx.createRadialGradient === 'function') {
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grad.addColorStop(0, withAlpha(col, 0.32 * alpha));
      grad.addColorStop(0.55, withAlpha(col, 0.12 * alpha));
      grad.addColorStop(1, withAlpha(col, 0));
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = withAlpha(col, 0.16 * alpha);
    }
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/** 9. Lightning: deterministic branching energy arc. */
export function drawLightningBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbLightningOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 4);
  const tick = Math.floor(t * 10);
  const rng = rbCreateRng(Math.floor(rbNum(options.seed, 42)) + tick * 97);
  const color = rbStr(options.color, theme.accentBright);
  const alpha = clamp01(rbNum(options.alpha, 0.85));
  const u = rbUnit(stage);
  const branches = clamp(Math.floor(rbNum(options.branches, 3)), 1, 8);
  const startX = rbNum(options.x, stage.cx + (rng() - 0.5) * stage.width * 0.35);

  const drawBolt = (x0: number, y0: number, y1: number, segs: number, spread: number, lw: number, a: number): void => {
    let cx = x0;
    let cy = y0;
    const dy = (y1 - y0) / segs;
    for (let s = 0; s < segs; s += 1) {
      const nx = cx + (rng() - 0.5) * spread;
      const ny = cy + dy;
      rbStrokeLine(ctx, cx, cy, nx, ny, color, lw, a);
      cx = nx;
      cy = ny;
    }
  };

  drawBolt(startX, 0, stage.height, 14, 70 * u, 3.5 * u, alpha);
  for (let b = 0; b < branches; b += 1) {
    const bx = startX + (rng() - 0.5) * 90 * u;
    const by = stage.height * (0.2 + b * 0.2);
    drawBolt(bx, by, Math.min(stage.height, by + stage.height * 0.35), 7, 55 * u, 1.8 * u, alpha * 0.65);
  }
}

/** 10. Starfield: deterministic 3D radial parallax star/bokeh warp field. */
export function drawStarfieldBg(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbStarfieldOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const count = clamp(Math.floor(rbNum(options.count, 85)), 5, 300);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 5) * rbNum(options.speed, 0.35);
  const rng = rbCreateRng(Math.floor(rbNum(options.seed, 101)));
  const color = rbStr(options.color, theme.textPrimary);
  const alpha = clamp01(rbNum(options.alpha, 0.8));
  const u = rbUnit(stage);

  for (let i = 0; i < count; i += 1) {
    const angle = rng() * Math.PI * 2;
    const spread = 0.15 + rng() * 0.85;
    const z0 = rng();
    const z = (((z0 - t) % 1) + 1) % 1;
    const depth = Math.max(0.05, z);
    const radius = (spread / depth) * Math.min(stage.width, stage.height) * 0.38;
    const px = stage.cx + Math.cos(angle) * radius;
    const py = stage.cy + Math.sin(angle) * radius;
    if (px < -10 || px > stage.width + 10 || py < -10 || py > stage.height + 10) continue;
    const size = clamp((1 - depth) * 3.8 * u, 0.8, 5 * u);
    rbFillCircle(ctx, px, py, size, i % 5 === 0 ? theme.accentBright : color, alpha * (1 - depth * 0.75));
  }
}
