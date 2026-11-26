/**
 * 10 React-Bits-inspired deterministic Canvas-2D text primitives.
 *
 * All coordinates are stage-space (`0..stage.width`, `0..stage.height`), with
 * `(x, y)` defaulting to `(stage.cx, stage.cy)` and `align` defaulting to `'center'`.
 */
import type { MotionSceneTheme } from '../../core/types';
import { spring } from '../anim';
import { wrapText, type FontSpec } from '../draw';
import {
  FONT_MONO,
  FONT_UI,
  clamp,
  clamp01,
  lerp,
  rbCreateRng,
  rbDrawLabel,
  rbEaseOutCubic,
  rbFillRect,
  rbFillRoundRect,
  rbFontString,
  rbMeasure,
  rbNum,
  rbResolveTheme,
  rbStr,
  rbStrokeLine,
  rbStrokeRoundRect,
  rbText,
  rbUnit,
  withAlpha,
  type ReactBitsStage,
} from './common';

export interface RbBaseTextOptions {
  x?: number;
  y?: number;
  size?: number;
  color?: string;
  align?: 'left' | 'center' | 'right';
  weight?: number;
  family?: string;
  maxWidth?: number;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbBlurRevealOptions extends RbBaseTextOptions {
  progress?: number;
  mode?: 'word' | 'char';
  stagger?: number;
  direction?: 'up' | 'down';
  blurAmount?: number;
}

export interface RbSplitPopOptions extends RbBaseTextOptions {
  progress?: number;
  mode?: 'char' | 'word';
  stagger?: number;
  stiffness?: number;
  damping?: number;
  tiltDeg?: number;
}

export interface RbDecryptedTextOptions extends RbBaseTextOptions {
  progress?: number;
  seed?: number;
  charset?: string;
  revealMode?: 'sequential' | 'random';
  accentColor?: string;
}

export interface RbShinyTextOptions extends RbBaseTextOptions {
  progress?: number;
  time?: number;
  speed?: number;
  shineColor?: string;
  shineWidth?: number;
}

export interface RbGradientTextOptions extends RbBaseTextOptions {
  progress?: number;
  time?: number;
  colors?: string[];
  angle?: number;
}

export interface RbGlitchTextOptions extends RbBaseTextOptions {
  time?: number;
  progress?: number;
  intensity?: number;
  seed?: number;
  colorA?: string;
  colorB?: string;
}

export interface RbCurvedLoopOptions extends RbBaseTextOptions {
  progress?: number;
  time?: number;
  amplitude?: number;
  frequency?: number;
  speed?: number;
  radius?: number;
  curve?: 'wave' | 'arc';
}

export interface RbSplitFlapOptions extends RbBaseTextOptions {
  progress?: number;
  seed?: number;
  tileColor?: string;
  accentColor?: string;
  tracking?: number;
}

export interface RbRotatingTextOptions extends RbBaseTextOptions {
  words?: string[];
  progress?: number;
  time?: number;
  interval?: number;
  pillColor?: string;
}

export interface RbTrueFocusOptions extends RbBaseTextOptions {
  progress?: number;
  time?: number;
  focusColor?: string;
  dimAlpha?: number;
}

const DEFAULT_DECRYPT_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+/<>';
const SPLIT_FLAP_ALPHABET = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-:!?';

/** 1. BlurText: layered soft halo + drift resolving into crisp typography. */
export function drawBlurReveal(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbBlurRevealOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const content = rbText(value);
  if (!content) return;
  const size = Math.max(10, rbNum(options.size, stage.height * 0.08));
  const weight = rbNum(options.weight, 700);
  const family = rbStr(options.family, FONT_UI);
  const align = options.align ?? 'center';
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const maxWidth = rbNum(options.maxWidth, stage.width * 0.86);
  const progress = clamp01(rbNum(options.progress, 1));
  const spread = clamp(rbNum(options.stagger, 0.45), 0, 0.9);
  const color = rbStr(options.color, theme.textPrimary);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const mode = options.mode === 'char' ? 'char' : 'word';
  const dirSign = options.direction === 'down' ? -1 : 1;
  const blurSpread = clamp(rbNum(options.blurAmount, 12), 0, 32) * rbUnit(stage);

  const font: FontSpec = { size, weight, family };
  const layout = wrapText(ctx, content, { maxWidth, font, lineHeight: size * 1.14 });
  const tokens: Array<{ text: string; line: number }> = [];
  layout.lines.forEach((line, lineIndex) => {
    if (mode === 'char') {
      for (const ch of Array.from(line)) tokens.push({ text: ch, line: lineIndex });
    } else {
      for (const w of line.split(/\s+/).filter(Boolean)) tokens.push({ text: w, line: lineIndex });
    }
  });
  const count = Math.max(1, tokens.length);
  const blockH = layout.lines.length * layout.lineHeight;
  let cursorY = y - blockH / 2 + layout.lineHeight / 2;
  let idx = 0;

  for (let lineIdx = 0; lineIdx < layout.lines.length; lineIdx += 1) {
    const lineText = layout.lines[lineIdx];
    const lineW = rbMeasure(ctx, lineText, font);
    let cursorX = align === 'center' ? x - lineW / 2 : align === 'right' ? x - lineW : x;
    const lineTokens = tokens.filter((t) => t.line === lineIdx);
    for (const token of lineTokens) {
      const local = rbEaseOutCubic(clamp01((progress - (idx / count) * spread) / Math.max(0.1, 1 - spread)));
      if (local > 0.005) {
        const driftY = (1 - local) * size * 0.36 * dirSign;
        const blur = (1 - local) * blurSpread;
        if (blur > 0.5) {
          // Multi-tap soft dispersion halo (works identically on all 2D contexts)
          const haloAlpha = alpha * local * 0.16;
          for (let ring = 0; ring < 4; ring += 1) {
            const ang = (ring * Math.PI) / 2;
            rbDrawLabel(ctx, token.text, cursorX + Math.cos(ang) * blur, cursorY + driftY + Math.sin(ang) * blur, {
              size,
              weight,
              family,
              color,
              align: 'left',
              baseline: 'middle',
              alpha: haloAlpha,
            });
          }
        }
        rbDrawLabel(ctx, token.text, cursorX, cursorY + driftY, {
          size,
          weight,
          family,
          color,
          align: 'left',
          baseline: 'middle',
          alpha: alpha * clamp01(local * 1.15),
        });
      }
      cursorX += rbMeasure(ctx, token.text, font) + (mode === 'word' ? rbMeasure(ctx, ' ', font) : 0);
      idx += 1;
    }
    cursorY += layout.lineHeight;
  }
}

/** 2. SplitText: spring pop per character or word with overshoot scale & rotation. */
export function drawSplitPop(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbSplitPopOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const content = rbText(value);
  if (!content) return;
  const size = Math.max(10, rbNum(options.size, stage.height * 0.08));
  const weight = rbNum(options.weight, 700);
  const family = rbStr(options.family, FONT_UI);
  const align = options.align ?? 'center';
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const maxWidth = rbNum(options.maxWidth, stage.width * 0.86);
  const progress = clamp01(rbNum(options.progress, 1));
  const spread = clamp(rbNum(options.stagger, 0.52), 0, 0.9);
  const stiffness = clamp(rbNum(options.stiffness, 175), 20, 800);
  const damping = clamp(rbNum(options.damping, 13), 2, 100);
  const tiltDeg = rbNum(options.tiltDeg, 6);
  const color = rbStr(options.color, theme.textPrimary);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const mode = options.mode === 'word' ? 'word' : 'char';

  const font: FontSpec = { size, weight, family };
  const layout = wrapText(ctx, content, { maxWidth, font, lineHeight: size * 1.14 });
  const tokens: Array<{ text: string; line: number }> = [];
  layout.lines.forEach((line, lineIndex) => {
    if (mode === 'char') {
      for (const ch of Array.from(line)) tokens.push({ text: ch, line: lineIndex });
    } else {
      for (const w of line.split(/\s+/).filter(Boolean)) tokens.push({ text: w, line: lineIndex });
    }
  });
  const count = Math.max(1, tokens.length);
  const blockH = layout.lines.length * layout.lineHeight;
  let cursorY = y - blockH / 2 + layout.lineHeight / 2;
  let idx = 0;

  for (let lineIdx = 0; lineIdx < layout.lines.length; lineIdx += 1) {
    const lineW = rbMeasure(ctx, layout.lines[lineIdx], font);
    let cursorX = align === 'center' ? x - lineW / 2 : align === 'right' ? x - lineW : x;
    const lineTokens = tokens.filter((t) => t.line === lineIdx);
    for (const token of lineTokens) {
      const tw = rbMeasure(ctx, token.text, font);
      const localT = clamp01((progress - (idx / count) * spread) / Math.max(0.1, 1 - spread));
      if (localT > 0.005) {
        const sp = spring(localT, { stiffness, damping });
        const sc = clamp(0.45 + 0.55 * sp, 0.1, 1.45);
        const rise = (1 - sp) * size * 0.45;
        const rot = ((1 - sp) * tiltDeg * (idx % 2 === 0 ? -1 : 1) * Math.PI) / 180;
        const cx = cursorX + tw * 0.5;
        const cy = cursorY + rise;
        ctx.save();
        ctx.translate(cx, cy);
        if (Math.abs(rot) > 0.001) ctx.rotate(rot);
        ctx.scale(sc, sc);
        rbDrawLabel(ctx, token.text, 0, 0, {
          size,
          weight,
          family,
          color,
          align: 'center',
          baseline: 'middle',
          alpha: alpha * clamp01(localT * 2.4),
        });
        ctx.restore();
      }
      cursorX += tw + (mode === 'word' ? rbMeasure(ctx, ' ', font) : 0);
      idx += 1;
    }
    cursorY += layout.lineHeight;
  }
}

/** 3. DecryptedText: deterministic matrix/glyph scramble resolving into clean text. */
export function drawDecryptedText(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbDecryptedTextOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const content = rbText(value);
  if (!content) return;
  const size = Math.max(10, rbNum(options.size, stage.height * 0.06));
  const weight = rbNum(options.weight, 600);
  const family = rbStr(options.family, FONT_MONO);
  const align = options.align ?? 'center';
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const progress = clamp01(rbNum(options.progress, 1));
  const color = rbStr(options.color, theme.textPrimary);
  const accentColor = rbStr(options.accentColor, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const charset = rbStr(options.charset, DEFAULT_DECRYPT_CHARS);
  const seed = Math.floor(rbNum(options.seed, 17));
  const chars = Array.from(content);
  const stepTick = Math.floor(progress * 28);
  const rng = rbCreateRng(seed + stepTick * 131);

  const font: FontSpec = { size, weight, family };
  const totalW = rbMeasure(ctx, content, font);
  let cursorX = align === 'center' ? x - totalW / 2 : align === 'right' ? x - totalW : x;

  const thresholds = chars.map((_, i) => {
    if (options.revealMode === 'random') {
      const r = rbCreateRng(seed + i * 97)();
      return 0.1 + r * 0.8;
    }
    return chars.length <= 1 ? 0.5 : (i / (chars.length - 1)) * 0.85;
  });

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const cw = rbMeasure(ctx, ch, font);
    if (ch === ' ') {
      cursorX += cw;
      continue;
    }
    const resolved = progress >= 0.999 || progress >= thresholds[i];
    const glyph = resolved ? ch : charset[Math.floor(rng() * charset.length)] ?? ch;
    const isScrambling = !resolved && progress > thresholds[i] * 0.2;
    rbDrawLabel(ctx, glyph, cursorX + cw * 0.5, y, {
      size,
      weight,
      family,
      color: resolved ? color : accentColor,
      align: 'center',
      baseline: 'middle',
      alpha: resolved ? alpha : alpha * (isScrambling ? 0.9 : 0.45),
    });
    cursorX += cw;
  }
}

/** 4. ShinyText: text with an animated diagonal specular highlight sweep. */
export function drawShinyText(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbShinyTextOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const content = rbText(value);
  if (!content) return;
  const size = Math.max(10, rbNum(options.size, stage.height * 0.08));
  const weight = rbNum(options.weight, 700);
  const family = rbStr(options.family, FONT_UI);
  const align = options.align ?? 'center';
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const color = rbStr(options.color, theme.textMuted);
  const shineColor = rbStr(options.shineColor, theme.textPrimary);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const phase = ((rbNum(options.progress, rbNum(options.time, 0) * rbNum(options.speed, 0.6))) % 1 + 1) % 1;
  const shineWidth = clamp(rbNum(options.shineWidth, 0.24), 0.08, 0.7);

  const font: FontSpec = { size, weight, family };
  const totalW = rbMeasure(ctx, content, font);
  const startX = align === 'center' ? x - totalW / 2 : align === 'right' ? x - totalW : x;

  // Base pass
  if (typeof ctx.createLinearGradient === 'function') {
    const sweepCenter = lerp(-shineWidth, 1 + shineWidth, phase);
    const s0 = clamp01(sweepCenter - shineWidth);
    const s1 = clamp01(sweepCenter);
    const s2 = clamp01(sweepCenter + shineWidth);
    ctx.save();
    ctx.font = rbFontString(size, weight, family);
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = alpha;
    const grad = ctx.createLinearGradient(startX, y - size * 0.4, startX + Math.max(1, totalW), y + size * 0.4);
    grad.addColorStop(0, color);
    if (s0 > 0) grad.addColorStop(s0, color);
    grad.addColorStop(s1, shineColor);
    if (s2 < 1) grad.addColorStop(s2, color);
    grad.addColorStop(1, color);
    ctx.fillStyle = grad;
    ctx.fillText(content, x, y);
    ctx.restore();
    return;
  }

  rbDrawLabel(ctx, content, x, y, { size, weight, family, color: shineColor, align, baseline: 'middle', alpha });
}

/** 5. GradientText: animated multi-stop warm gradient fill across typography. */
export function drawGradientText(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbGradientTextOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const content = rbText(value);
  if (!content) return;
  const size = Math.max(10, rbNum(options.size, stage.height * 0.09));
  const weight = rbNum(options.weight, 800);
  const family = rbStr(options.family, FONT_UI);
  const align = options.align ?? 'center';
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const shift = ((rbNum(options.progress, rbNum(options.time, 0) * 0.4)) % 1 + 1) % 1;
  const palette =
    Array.isArray(options.colors) && options.colors.length >= 2
      ? options.colors.filter((c): c is string => typeof c === 'string' && c.length > 0)
      : [theme.textPrimary, theme.accentBright, theme.accent, theme.textPrimary];

  const font: FontSpec = { size, weight, family };
  const totalW = Math.max(10, rbMeasure(ctx, content, font));
  const left = align === 'center' ? x - totalW / 2 : align === 'right' ? x - totalW : x;

  ctx.save();
  ctx.font = rbFontString(size, weight, family);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = alpha;
  if (typeof ctx.createLinearGradient === 'function') {
    const span = totalW * 1.4;
    const offset = -span * 0.35 + shift * totalW * 0.5;
    const grad = ctx.createLinearGradient(left + offset, y, left + offset + span, y + size * 0.25);
    const n = palette.length - 1;
    palette.forEach((col, i) => {
      grad.addColorStop(clamp01(i / Math.max(1, n)), col);
    });
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = palette[1] ?? theme.accent;
  }
  ctx.fillText(content, x, y);
  ctx.restore();
}

/** 6. GlitchText: deterministic RGB chromatic split + jitter slices. */
export function drawGlitchText(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbGlitchTextOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const content = rbText(value);
  if (!content) return;
  const size = Math.max(10, rbNum(options.size, stage.height * 0.085));
  const weight = rbNum(options.weight, 800);
  const family = rbStr(options.family, FONT_UI);
  const align = options.align ?? 'center';
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const color = rbStr(options.color, theme.textPrimary);
  const colorA = rbStr(options.colorA, theme.accent);
  const colorB = rbStr(options.colorB, theme.accentBright);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const intensity = clamp(rbNum(options.intensity, 1), 0, 3);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 4);
  const tick = Math.floor(t * 14);
  const rng = rbCreateRng(Math.floor(rbNum(options.seed, 11)) + tick * 73);
  const pulse = rng() > 0.38 ? 1 : 0.25;
  const u = rbUnit(stage);
  const shiftX = (rng() * 2 - 1) * 14 * u * intensity * pulse;
  const shiftY = (rng() * 2 - 1) * 4 * u * intensity * pulse;

  rbDrawLabel(ctx, content, x - shiftX, y - shiftY, {
    size,
    weight,
    family,
    color: colorA,
    align,
    baseline: 'middle',
    alpha: alpha * 0.72,
  });
  rbDrawLabel(ctx, content, x + shiftX, y + shiftY, {
    size,
    weight,
    family,
    color: colorB,
    align,
    baseline: 'middle',
    alpha: alpha * 0.68,
  });
  rbDrawLabel(ctx, content, x, y, {
    size,
    weight,
    family,
    color,
    align,
    baseline: 'middle',
    alpha,
  });

  // Occasional scan slice accent bar
  if (pulse > 0.5) {
    const w = Math.max(40, rbMeasure(ctx, content, { size, weight, family }));
    const barY = y + (rng() - 0.5) * size * 0.7;
    rbFillRect(ctx, x - w * 0.5 + shiftX * 1.4, barY, w * (0.25 + rng() * 0.5), Math.max(2, 3 * u), colorA, alpha * 0.45);
  }
}

/** 7. CurvedLoop: continuous text flowing along an animated wave or arc path. */
export function drawCurvedLoop(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbCurvedLoopOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const content = rbText(value);
  if (!content) return;
  const size = Math.max(10, rbNum(options.size, stage.height * 0.048));
  const weight = rbNum(options.weight, 700);
  const family = rbStr(options.family, FONT_MONO);
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const color = rbStr(options.color, theme.textPrimary);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const phase = rbNum(options.progress, rbNum(options.time, 0) * rbNum(options.speed, 0.35));
  const curve = options.curve === 'arc' ? 'arc' : 'wave';
  const font: FontSpec = { size, weight, family };
  const spaced = `${content}   •   `;
  const chars = Array.from(spaced);

  if (curve === 'arc') {
    const radius = Math.max(size * 2, rbNum(options.radius, Math.min(stage.width, stage.height) * 0.28));
    const totalChars = chars.length * 2;
    const stepAngle = (Math.PI * 2) / Math.max(1, totalChars);
    const baseRot = phase * Math.PI * 2;
    for (let i = 0; i < totalChars; i += 1) {
      const ch = chars[i % chars.length];
      const ang = baseRot + i * stepAngle;
      const px = x + Math.cos(ang) * radius;
      const py = y + Math.sin(ang) * radius;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(ang + Math.PI / 2);
      rbDrawLabel(ctx, ch, 0, 0, { size, weight, family, color, align: 'center', baseline: 'middle', alpha });
      ctx.restore();
    }
    return;
  }

  const spanW = rbNum(options.maxWidth, stage.width * 0.88);
  const amp = rbNum(options.amplitude, size * 0.9);
  const freq = rbNum(options.frequency, 2.2);
  const charStep = size * 0.72;
  const count = Math.max(1, Math.floor(spanW / charStep));
  const scrollOffset = phase * chars.length;

  for (let i = 0; i < count; i += 1) {
    const t = i / Math.max(1, count - 1);
    const charIdx = ((Math.floor(i + scrollOffset) % chars.length) + chars.length) % chars.length;
    const ch = chars[charIdx];
    if (ch === ' ') continue;
    const frac = (i + scrollOffset) - Math.floor(i + scrollOffset);
    const px = x - spanW * 0.5 + (i - frac) * charStep;
    const waveArg = t * Math.PI * freq + phase * Math.PI * 2;
    const py = y + Math.sin(waveArg) * amp;
    const slope = Math.cos(waveArg) * amp * ((Math.PI * freq) / Math.max(1, spanW));
    const angle = Math.atan(slope);
    const edgeFade = Math.sin(Math.PI * clamp01((px - (x - spanW * 0.5)) / spanW));
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    rbDrawLabel(ctx, ch, 0, 0, {
      size,
      weight,
      family,
      color,
      align: 'center',
      baseline: 'middle',
      alpha: alpha * clamp01(edgeFade * 1.6),
    });
    ctx.restore();
  }
}

/** 8. SplitFlapText: mechanical airport-board tile flip characters. */
export function drawSplitFlapText(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbSplitFlapOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const content = rbText(value).toUpperCase();
  if (!content) return;
  const size = Math.max(12, rbNum(options.size, stage.height * 0.065));
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const progress = clamp01(rbNum(options.progress, 1));
  const color = rbStr(options.color, theme.textPrimary);
  const tileColor = rbStr(options.tileColor, theme.surface);
  const accentColor = rbStr(options.accentColor, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const u = rbUnit(stage);
  const tileW = size * 0.92;
  const tileH = size * 1.32;
  const gap = rbNum(options.tracking, size * 0.14);
  const chars = Array.from(content);
  const totalW = chars.length * tileW + Math.max(0, chars.length - 1) * gap;
  let cursorX = x - totalW / 2;
  const topY = y - tileH / 2;
  const rng = rbCreateRng(Math.floor(rbNum(options.seed, 29)));

  for (let i = 0; i < chars.length; i += 1) {
    const target = chars[i];
    const settleAt = chars.length <= 1 ? 0.65 : 0.25 + (i / (chars.length - 1)) * 0.65;
    const settled = progress >= 0.999 || progress >= settleAt;
    const flips = Math.floor(progress * 18 + rng() * 6);
    const displayChar = settled
      ? target
      : SPLIT_FLAP_ALPHABET[flips % SPLIT_FLAP_ALPHABET.length] ?? target;

    rbFillRoundRect(ctx, cursorX, topY, tileW, tileH, 6 * u, tileColor, alpha);
    rbStrokeRoundRect(ctx, cursorX, topY, tileW, tileH, 6 * u, settled ? theme.border : accentColor, Math.max(1, 1.5 * u), alpha);
    rbDrawLabel(ctx, displayChar, cursorX + tileW / 2, y, {
      size: size * 0.88,
      weight: 700,
      family: FONT_MONO,
      color: settled ? color : accentColor,
      align: 'center',
      baseline: 'middle',
      alpha,
    });
    // Mechanical split hinge line
    rbStrokeLine(ctx, cursorX + 2 * u, y, cursorX + tileW - 2 * u, y, theme.bgPrimary, Math.max(1, 2 * u), alpha * 0.85);
    cursorX += tileW + gap;
  }
}

/** 9. RotatingText: vertical slot transition cycling through `words[]`. */
export function drawRotatingText(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbRotatingTextOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const words = Array.isArray(options.words) && options.words.length > 0
    ? options.words.map((w) => rbText(w)).filter(Boolean)
    : ['CREATE', 'ANIMATE', 'EXPORT'];
  if (words.length === 0) return;

  const size = Math.max(12, rbNum(options.size, stage.height * 0.075));
  const weight = rbNum(options.weight, 700);
  const family = rbStr(options.family, FONT_UI);
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const color = rbStr(options.color, theme.bgPrimary);
  const pillColor = rbStr(options.pillColor, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 1));
  const p = clamp01(rbNum(options.progress, 0));
  const scaled = p * words.length;
  const idx = Math.min(words.length - 1, Math.floor(scaled));
  const nextIdx = Math.min(words.length - 1, idx + 1);
  const frac = scaled - idx;
  const transition = idx === nextIdx ? 0 : rbEaseOutCubic(clamp01((frac - 0.65) / 0.35));

  const currentWord = words[idx];
  const nextWord = words[nextIdx];
  const font: FontSpec = { size, weight, family };
  const wCurr = rbMeasure(ctx, currentWord, font);
  const wNext = rbMeasure(ctx, nextWord, font);
  const boxW = lerp(wCurr, wNext, transition) + size * 1.2;
  const boxH = size * 1.55;
  const u = rbUnit(stage);

  rbFillRoundRect(ctx, x - boxW / 2, y - boxH / 2, boxW, boxH, 16 * u, pillColor, alpha);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x - boxW / 2, y - boxH / 2, boxW, boxH);
  ctx.clip();
  const travel = size * 1.2;
  rbDrawLabel(ctx, currentWord, x, y - transition * travel, {
    size,
    weight,
    family,
    color,
    align: 'center',
    baseline: 'middle',
    alpha: alpha * (1 - transition),
  });
  if (transition > 0.01 && nextIdx !== idx) {
    rbDrawLabel(ctx, nextWord, x, y + (1 - transition) * travel, {
      size,
      weight,
      family,
      color,
      align: 'center',
      baseline: 'middle',
      alpha: alpha * transition,
    });
  }
  ctx.restore();
}

/** 10. TrueFocus: bracketed focus box stepping across words in a sentence. */
export function drawTrueFocusText(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  value: string,
  options: RbTrueFocusOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const words = rbText(value).split(/\s+/).filter(Boolean);
  if (words.length === 0) return;

  const size = Math.max(12, rbNum(options.size, stage.height * 0.075));
  const weight = rbNum(options.weight, 700);
  const family = rbStr(options.family, FONT_UI);
  const x = rbNum(options.x, stage.cx);
  const y = rbNum(options.y, stage.cy);
  const color = rbStr(options.color, theme.textPrimary);
  const focusColor = rbStr(options.focusColor, theme.accent);
  const dimAlpha = clamp01(rbNum(options.dimAlpha, 0.32));
  const alpha = clamp01(rbNum(options.alpha, 1));
  const p = clamp01(rbNum(options.progress, 0));
  const font: FontSpec = { size, weight, family };
  const spaceW = rbMeasure(ctx, ' ', font) * 1.4;
  const widths = words.map((w) => rbMeasure(ctx, w, font));
  const totalW = widths.reduce((sum, w) => sum + w, 0) + spaceW * Math.max(0, words.length - 1);

  const cursorPos = p * Math.max(1, words.length - 1);
  const activeIdx = Math.min(words.length - 1, Math.round(cursorPos));
  const idx0 = Math.min(words.length - 1, Math.floor(cursorPos));
  const idx1 = Math.min(words.length - 1, idx0 + 1);
  const frac = rbEaseOutCubic(cursorPos - idx0);

  const centers: number[] = [];
  let cx = x - totalW / 2;
  for (let i = 0; i < words.length; i += 1) {
    centers.push(cx + widths[i] / 2);
    rbDrawLabel(ctx, words[i], cx + widths[i] / 2, y, {
      size,
      weight,
      family,
      color,
      align: 'center',
      baseline: 'middle',
      alpha: alpha * (i === activeIdx ? 1 : dimAlpha),
    });
    cx += widths[i] + spaceW;
  }

  const boxCx = lerp(centers[idx0], centers[idx1], frac);
  const boxW = lerp(widths[idx0], widths[idx1], frac) + size * 0.5;
  const boxH = size * 1.35;
  const bx = boxCx - boxW / 2;
  const by = y - boxH / 2;
  const arm = size * 0.26;
  const lw = Math.max(2, 3.5 * rbUnit(stage));

  // Four corner focus brackets
  rbStrokeLine(ctx, bx, by + arm, bx, by, focusColor, lw, alpha);
  rbStrokeLine(ctx, bx, by, bx + arm, by, focusColor, lw, alpha);
  rbStrokeLine(ctx, bx + boxW - arm, by, bx + boxW, by, focusColor, lw, alpha);
  rbStrokeLine(ctx, bx + boxW, by, bx + boxW, by + arm, focusColor, lw, alpha);
  rbStrokeLine(ctx, bx, by + boxH - arm, bx, by + boxH, focusColor, lw, alpha);
  rbStrokeLine(ctx, bx, by + boxH, bx + arm, by + boxH, focusColor, lw, alpha);
  rbStrokeLine(ctx, bx + boxW - arm, by + boxH, bx + boxW, by + boxH, focusColor, lw, alpha);
  rbStrokeLine(ctx, bx + boxW, by + boxH - arm, bx + boxW, by + boxH, focusColor, lw, alpha);
}
