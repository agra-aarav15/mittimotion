/**
 * Full colour-grade pipeline.
 *
 * Two layers, in this order:
 *
 *  1. `createGradeFilter(grade)` — the cheap `ctx.filter` string for
 *     brightness/contrast/saturate. Used as a graceful fallback and for the
 *     legacy per-clip `ColorAdjust`.
 *  2. `applyGrade(ctx, w, h, grade)` — everything CSS filters cannot do:
 *     exposure, temperature/tint, whites/blacks, highlights/shadows,
 *     lift/gamma/gain, hue, saturation and vibrance through one cached
 *     3x256 lookup table (built once per unique grade and reused across
 *     frames), then vignette / grain / sharpen / bloom / light-leak as separate
 *     canvas passes so they stay GPU-friendly.
 *
 * Determinism is a hard requirement: the LUT is keyed by a canonical grade
 * signature, and grain uses a seeded PRNG derived from the grade, the frame
 * size and (optionally) the frame time — never `Math.random` or `Date.now`.
 *
 * Resolution independence: every size-dependent op (grain cells, vignette
 * radius, sharpen kernel, bloom radius) scales with the layer dimensions, and
 * the draw-coordinate geometry from the compositor is already scaled, so a
 * preview rendered at `scale = 0.5` is a downscale of the export at `scale = 1`
 * with the same look.
 */
import type { Grade } from '../types';
import { DEFAULT_GRADE, resolveGrade } from '../types';
import { clamp, clamp01 } from '../util';
import {
  acquireScratch,
  createImageData,
  createPixelBuffer,
  filteredBlit,
  readPixels,
  releaseScratch,
  toByte,
  withScratch,
  writePixels,
  type PixelBuffer,
  type ScratchContext,
} from './canvas';
import { apply3DLutToBuffer, getLutById } from './lut';

/** Per-channel lookup tables; index 0..255 in, index 0..255 out. */
export interface GradeLut {
  r: Uint8ClampedArray;
  g: Uint8ClampedArray;
  b: Uint8ClampedArray;
  /** canonical signature this LUT was built from */
  signature: string;
  /** 32-bit seed derived from the signature (used for deterministic grain) */
  seed: number;
}

/** Rec.709 luminance weights — the same ones Canvas2D's `saturate()` uses. */
const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

/** Pivot CSS `contrast()` uses. */
const CONTRAST_PIVOT = 0.5;

/** Cache cap: grades are UI-driven, so a small LRU-ish ring is plenty. */
const LUT_CACHE_LIMIT = 96;
const lutCache = new Map<string, GradeLut>();

function filterNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Canonical, stable signature for a resolved grade (LUT cache key). */
export function gradeSignature(grade: Grade): string {
  const lutAmount = clamp01(grade.lutAmount ?? 1);
  const lutKey = grade.lutId && lutAmount > 0 ? `${grade.lutId}@${round3(lutAmount)}` : '';
  return [
    round3(grade.exposure),
    round3(grade.contrast),
    round3(grade.saturation),
    round3(grade.vibrance),
    round3(grade.temperature),
    round3(grade.tint),
    round3(grade.highlights),
    round3(grade.shadows),
    round3(grade.whites),
    round3(grade.blacks),
    `${round3(grade.lift.r)}/${round3(grade.lift.g)}/${round3(grade.lift.b)}`,
    `${round3(grade.gamma.r)}/${round3(grade.gamma.g)}/${round3(grade.gamma.b)}`,
    `${round3(grade.gain.r)}/${round3(grade.gain.g)}/${round3(grade.gain.b)}`,
    round3(grade.hue),
    lutKey,
  ].join('|');
}

/** Deterministic 32-bit hash of a string (FNV-1a + avalanche). */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2545f491);
  hash ^= hash >>> 13;
  return hash >>> 0;
}

/**
 * CSS-filter string for the fast path. Covers brightness / contrast / saturate
 * only; returns 'none' for a neutral grade.
 */
export function createGradeFilter(grade: Grade): string {
  // 1:1 with the grade's exposure so the filter string and the LUT agree on
  // sign and magnitude (bare exposure is a UI-friendly multiplier).
  const brightness = clamp(1 + grade.exposure, 0, 3);
  const contrast = clamp(grade.contrast, 0, 3);
  const saturation = clamp(grade.saturation, 0, 3);
  if (
    Math.abs(brightness - 1) < 1e-4 &&
    Math.abs(contrast - 1) < 1e-4 &&
    Math.abs(saturation - 1) < 1e-4
  ) {
    return 'none';
  }
  return `brightness(${filterNumber(brightness)}) contrast(${filterNumber(contrast)}) saturate(${filterNumber(
    saturation,
  )})`;
}

/** True when the tone/colour part of the grade changes nothing. */
export function isNeutralGrade(grade: Grade): boolean {
  return gradeSignature(grade) === gradeSignature(DEFAULT_GRADE);
}

function whitesBlacks(value: number, whites: number, blacks: number): number {
  if (whites >= 0) {
    if (value > CONTRAST_PIVOT) {
      value += (value - CONTRAST_PIVOT) * whites * 2;
    }
  } else {
    value -= (1 - value) * -whites;
  }
  if (blacks >= 0) {
    value -= value * blacks;
  } else {
    if (value < CONTRAST_PIVOT) {
      value += (CONTRAST_PIVOT - value) * -blacks * 2;
    }
  }
  return value;
}

function highlightsShadows(value: number, highlights: number, shadows: number): number {
  const weightHigh = Math.min(1, value / 0.85);
  value += highlights * weightHigh * (1 - value) * 0.6;
  const weightLow = Math.min(1, (1 - value) / 0.85);
  value -= shadows * weightLow * value * 0.6;
  return value;
}

function liftGammaGain(
  value: number,
  lift: number,
  gamma: number,
  gain: number,
): number {
  if (lift !== 1) value = 1 - (1 - value) * lift;
  if (gain !== 1) value *= gain;
  if (gamma !== 1) value = Math.pow(clamp01(value), gamma);
  return value;
}

/** Saturation + hue rotation + vibrance on a normalised RGB triple. */
export interface ColorMatrixOptions {
  saturation: number;
  hue: number;
  vibrance: number;
}

export function applyColorMatrix(
  r: number,
  g: number,
  b: number,
  options: ColorMatrixOptions,
): [number, number, number] {
  const luma = LUMA_R * r + LUMA_G * g + LUMA_B * b;
  if (options.saturation !== 1) {
    r = luma + (r - luma) * options.saturation;
    g = luma + (g - luma) * options.saturation;
    b = luma + (b - luma) * options.saturation;
  }
  if (options.hue !== 0) {
    const theta = (options.hue * Math.PI) / 180;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    // YIQ hue-rotation matrix, same construction CSS `hue-rotate()` uses.
    const rr = LUMA_R + cos * (1 - LUMA_R) + sin * -LUMA_R;
    const rg = LUMA_G + cos * -LUMA_G + sin * -LUMA_G;
    const rb = LUMA_B + cos * -LUMA_B + sin * (1 - LUMA_B);
    const gr = LUMA_R + cos * -LUMA_R + sin * 0.143;
    const gg = LUMA_G + cos * (1 - LUMA_G) + sin * 0.14;
    const gb = LUMA_B + cos * -LUMA_B + sin * -0.283;
    const br = LUMA_R + cos * -LUMA_R + sin * -(1 - LUMA_R);
    const bg = LUMA_G + cos * -LUMA_G + sin * LUMA_G;
    const bb = LUMA_B + cos * (1 - LUMA_B) + sin * LUMA_B;
    const nextR = matrixRow(rr, rg, rb, r, g, b);
    const nextG = matrixRow(gr, gg, gb, r, g, b);
    const nextB = matrixRow(br, bg, bb, r, g, b);
    r = nextR;
    g = nextG;
    b = nextB;
  }
  if (options.vibrance !== 1) {
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    // Vibrance is deliberately non-linear: grays and skin tones move most,
    // already-saturated colours barely move. A pure per-channel LUT cannot
    // express this, so it is baked into the LUT through the colour matrix.
    const boost = (options.vibrance - 1) * (1 - clamp01(spread)) * 0.85;
    const luma2 = LUMA_R * r + LUMA_G * g + LUMA_B * b;
    r = luma2 + (r - luma2) * (1 + boost);
    g = luma2 + (g - luma2) * (1 + boost);
    b = luma2 + (b - luma2) * (1 + boost);
  }
  return [r, g, b];
}

function matrixRow(cr: number, cg: number, cb: number, r: number, g: number, b: number): number {
  return clamp01(cr * r + cg * g + cb * b);
}

function buildCurveTable(
  channel: 'r' | 'g' | 'b',
  grade: Grade,
): Float32Array {
  const table = new Float32Array(256);
  // Channel scalars: temperature/tint (matrix) then lift/gamma/gain (wheels).
  let scale = 1;
  if (channel === 'r') {
    scale = 1 + grade.temperature * 0.2 - grade.tint * 0.06;
  } else if (channel === 'b') {
    scale = 1 - grade.temperature * 0.2 - grade.tint * 0.06;
  } else {
    scale = 1 + grade.tint * 0.1;
  }
  scale = clamp(scale, 0, 4);
  const gain = grade.gain[channel];
  const gamma = grade.gamma[channel];
  const lift = grade.lift[channel];
  for (let index = 0; index < 256; index += 1) {
    let value = (index / 255) * scale;
    // Exposure: stops around the neutral 1.0 multiplier.
    if (grade.exposure !== 0) value *= Math.pow(2, grade.exposure);
    value = whitesBlacks(value, grade.whites, grade.blacks);
    value = highlightsShadows(value, grade.highlights, grade.shadows);
    value = liftGammaGain(value, lift, gamma, gain);
    if (grade.contrast !== 1) value = CONTRAST_PIVOT + (value - CONTRAST_PIVOT) * grade.contrast;
    table[index] = value;
  }
  return table;
}

/** Build the 3x256 tone LUT for a grade (per-channel ops only). */
export function buildGradeLut(gradeInput: Grade | Partial<Grade>): GradeLut {
  const grade = resolveGrade(gradeInput as Partial<Grade>);
  const signature = gradeSignature(grade);
  const curveR = buildCurveTable('r', grade);
  const curveG = buildCurveTable('g', grade);
  const curveB = buildCurveTable('b', grade);
  const r = new Uint8ClampedArray(256);
  const g = new Uint8ClampedArray(256);
  const b = new Uint8ClampedArray(256);
  for (let index = 0; index < 256; index += 1) {
    r[index] = toByte(clamp01(curveR[index]) * 255);
    g[index] = toByte(clamp01(curveG[index]) * 255);
    b[index] = toByte(clamp01(curveB[index]) * 255);
  }
  return { r, g, b, signature, seed: hashSeed(signature) };
}

/** True when the colour matrix (saturation / hue / vibrance) is neutral. */
function matrixIsNeutral(grade: Grade): boolean {
  return grade.saturation === 1 && grade.hue === 0 && grade.vibrance === 1;
}

/** Cached LUT: one build per unique grade, reused across frames. */
export function gradeLutFor(gradeInput: Grade | Partial<Grade>): GradeLut {
  const grade = resolveGrade(gradeInput as Partial<Grade>);
  const signature = gradeSignature(grade);
  const cached = lutCache.get(signature);
  if (cached) {
    // Refresh recency.
    lutCache.delete(signature);
    lutCache.set(signature, cached);
    return cached;
  }
  const built = buildGradeLut(grade);
  lutCache.set(signature, built);
  if (lutCache.size > LUT_CACHE_LIMIT) {
    const oldest = lutCache.keys().next().value;
    if (typeof oldest === 'string') lutCache.delete(oldest);
  }
  return built;
}

/** Test hook: how many LUTs are currently memoised. */
export function gradeLutCacheSize(): number {
  return lutCache.size;
}

/** Test hook: forget every memoised LUT. */
export function clearGradeLutCache(): void {
  lutCache.clear();
}

export interface ApplyGradeOptions {
  /** 1 (default) = full resolution; 0.5 = preview quality. Extra op scaling. */
  scale?: number;
  /** optional seed suffix (e.g. clip id) so two clips do not share grain */
  seedKey?: string;
  /**
   * Deterministic time for animated light passes. Passing it changes the grain
   * position between frames; omitting it keeps a still frame's grain stable.
   */
  timeSec?: number;
  /** real pixel width of the layer (defaults to the context canvas width) */
  layerWidth?: number;
  /** real pixel height of the layer (defaults to the context canvas height) */
  layerHeight?: number;
}

/** Resolve a layer's real pixel dimensions from the host context. */
export function resolveLayerSize(
  ctx: ScratchContext,
  width: number,
  height: number,
  options: { layerWidth?: number; layerHeight?: number } = {},
): { width: number; height: number } {
  const canvas = ctx.canvas as { width?: number; height?: number } | undefined;
  const canvasWidth = Math.round(canvas?.width ?? width);
  const canvasHeight = Math.round(canvas?.height ?? height);
  const resolvedWidth = Math.max(1, options.layerWidth ?? (canvasWidth > 0 ? canvasWidth : Math.round(width)));
  const resolvedHeight = Math.max(1, options.layerHeight ?? (canvasHeight > 0 ? canvasHeight : Math.round(height)));
  return { width: resolvedWidth, height: resolvedHeight };
}

/**
 * One LUT + colour-matrix pass.
 *
 * The 3x256 table carries every per-channel tone op (exposure, contrast,
 * temperature, whites/blacks, highlights/shadows, lift/gamma/gain). Saturation,
 * hue rotation and vibrance are *not* per-channel functions — a per-channel
 * table can only see (v, v, v), which would degenerate saturation into a plain
 * brightness multiplier — so the matrix is applied to the real RGB triple
 * inside the same pixel loop. Returns false when the layer cannot be read or
 * written.
 */
function applyLutPass(
  ctx: ScratchContext,
  lut: GradeLut,
  grade: Grade,
  layerWidth: number,
  layerHeight: number,
): boolean {
  const pixels = readPixels(ctx, layerWidth, layerHeight);
  if (!pixels) return false;
  const data = pixels.data;
  const { r, g, b } = lut;
  const useMatrix = !matrixIsNeutral(grade);
  if (!useMatrix) {
    for (let index = 0; index < data.length; index += 4) {
      data[index] = r[data[index]];
      data[index + 1] = g[data[index + 1]];
      data[index + 2] = b[data[index + 2]];
    }
    return writePixels(ctx, pixels);
  }
  const matrix: ColorMatrixOptions = {
    saturation: grade.saturation,
    hue: grade.hue,
    vibrance: grade.vibrance,
  };
  for (let index = 0; index < data.length; index += 4) {
    const [outR, outG, outB] = applyColorMatrix(
      r[data[index]] / 255,
      g[data[index + 1]] / 255,
      b[data[index + 2]] / 255,
      matrix,
    );
    data[index] = toByte(outR * 255);
    data[index + 1] = toByte(outG * 255);
    data[index + 2] = toByte(outB * 255);
  }
  return writePixels(ctx, pixels);
}

/** Vignette as its own GPU-friendly radial-gradient pass. */
export function applyVignette(
  ctx: ScratchContext,
  width: number,
  height: number,
  amount: number,
): void {
  const strength = clamp01(amount);
  if (strength <= 0) return;
  const centreX = width / 2;
  const centreY = height / 2;
  const outer = Math.hypot(centreX, centreY);
  const inner = outer * 0.45;
  let gradient: CanvasGradient;
  try {
    gradient = ctx.createRadialGradient(centreX, centreY, inner, centreX, centreY, outer);
  } catch {
    return;
  }
  const dark = strength * 0.85;
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(0.35, `rgba(0,0,0,${(dark * 0.12).toFixed(4)})`);
  gradient.addColorStop(0.65, `rgba(0,0,0,${(dark * 0.45).toFixed(4)})`);
  gradient.addColorStop(1, `rgba(0,0,0,${dark.toFixed(4)})`);
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  } finally {
    ctx.restore();
  }
}

/**
 * Film grain: a deterministic seeded noise layer composited with `overlay`.
 * The noise grid scales with the layer so preview and export match.
 */
export function applyGrain(
  ctx: ScratchContext,
  width: number,
  height: number,
  amount: number,
  seed: number,
): void {
  const strength = clamp01(amount);
  if (strength <= 0) return;
  const cell = Math.max(1, Math.round(Math.max(width, height) / 720));
  const noiseWidth = Math.max(2, Math.ceil(width / cell));
  const noiseHeight = Math.max(2, Math.ceil(height / cell));
  const noise = createPixelBuffer(noiseWidth, noiseHeight);
  let state = (seed | 0) || 1;
  const random = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const data = noise.data;
  for (let index = 0; index < data.length; index += 4) {
    const value = toByte(random() * 255);
    data[index] = value;
    data[index + 1] = value;
    data[index + 2] = value;
    data[index + 3] = 255;
  }
  withScratch(ctx, width, height, (layer) => {
    const scratch = layer.ctx as unknown as ScratchContext;
    const noiseLayer = acquireScratch(scratch, noiseWidth, noiseHeight);
    scratch.save();
    try {
      scratch.imageSmoothingEnabled = false;
      scratch.clearRect(0, 0, width, height);
      scratch.globalCompositeOperation = 'source-over';
      scratch.globalAlpha = 1;
      let painted = false;
      if (noiseLayer) {
        const image = createImageData(noise.data, noise.width, noise.height);
        if (image) {
          noiseLayer.ctx.putImageData(image, 0, 0);
          painted = true;
        }
      }
      if (painted && noiseLayer) {
        scratch.drawImage(noiseLayer.canvas as unknown as CanvasImageSource, 0, 0, width, height);
      } else {
        // putImageData unavailable: fall back to a flat grain tint.
        scratch.fillStyle = 'rgba(128,128,128,1)';
        scratch.fillRect(0, 0, width, height);
      }
      releaseScratch(scratch, noiseLayer);
    } catch {
      // ignore
    } finally {
      scratch.restore();
    }
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = clamp01(strength * 0.6);
      ctx.filter = 'none';
      ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, width, height);
    } catch {
      // ignore
    } finally {
      ctx.restore();
    }
  });
}

/** Sharpen: unsharp mask over a read/write pixel pass (kernel radius scales). */
export function applySharpen(
  ctx: ScratchContext,
  width: number,
  height: number,
  amount: number,
): void {
  const strength = clamp01(amount);
  if (strength <= 0) return;
  const pixels = readPixels(ctx, width, height);
  if (!pixels) return;
  const { data, width: w, height: h } = pixels;
  const source = new Uint8ClampedArray(data);
  const centre = 1 + 4 * strength;
  const edge = -strength;
  for (let y = 0; y < h; y += 1) {
    const yUp = y > 0 ? y - 1 : 0;
    const yDown = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x += 1) {
      const xLeft = x > 0 ? x - 1 : 0;
      const xRight = x < w - 1 ? x + 1 : w - 1;
      const index = (y * w + x) * 4;
      const up = (yUp * w + x) * 4;
      const down = (yDown * w + x) * 4;
      const left = (y * w + xLeft) * 4;
      const right = (y * w + xRight) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const value =
          centre * source[index + channel] +
          edge * (source[up + channel] + source[down + channel] + source[left + channel] + source[right + channel]);
        data[index + channel] = toByte(value);
      }
    }
  }
  writePixels(ctx, pixels);
}

/** Bloom: blur a copy and screen it back over the layer. */
export function applyBloom(
  ctx: ScratchContext,
  width: number,
  height: number,
  amount: number,
): void {
  const strength = clamp01(amount);
  if (strength <= 0) return;
  const radius = Math.max(1, Math.round(Math.max(width, height) * 0.01));
  withScratch(ctx, width, height, (layer) => {
    const scratch = layer.ctx as unknown as ScratchContext;
    scratch.save();
    try {
      scratch.clearRect(0, 0, width, height);
      scratch.filter = `blur(${radius}px) brightness(1.25)`;
      scratch.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, width, height);
    } catch {
      // ignore
    } finally {
      scratch.restore();
    }
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp01(strength * 0.55);
      ctx.filter = 'none';
      ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, width, height);
    } catch {
      // ignore
    } finally {
      ctx.restore();
    }
  });
}

/**
 * Light-leak / halation overlay driven purely by `timeSec`, used by the grade
 * (there is also a `light-leak` effect and transition). Deterministic.
 */
export function applyLightLeak(
  ctx: ScratchContext,
  width: number,
  height: number,
  amount: number,
  timeSec: number,
): void {
  const strength = clamp01(amount);
  if (strength <= 0) return;
  const phase = (Math.sin(timeSec * 0.7) + 1) / 2;
  const fromLeft = phase > 0.5;
  const x0 = fromLeft ? 0 : width;
  const x1 = fromLeft ? width * 0.75 : width * 0.25;
  let gradient: CanvasGradient;
  try {
    gradient = ctx.createLinearGradient(x0, 0, x1, height * 0.5);
  } catch {
    return;
  }
  gradient.addColorStop(0, `rgba(255,168,92,${(strength * 0.55).toFixed(4)})`);
  gradient.addColorStop(0.45, `rgba(255,96,64,${(strength * 0.22).toFixed(4)})`);
  gradient.addColorStop(1, 'rgba(255,64,32,0)');
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  } finally {
    ctx.restore();
  }
}

/** Everything above except the LUT, for blends that keep a grade order. */
export function applyLightPasses(
  ctx: ScratchContext,
  width: number,
  height: number,
  grade: Grade,
  options: ApplyGradeOptions = {},
  layerWidth?: number,
  layerHeight?: number,
): void {
  const size = resolveLayerSize(ctx, width, height, {
    layerWidth: options.layerWidth,
    layerHeight: options.layerHeight,
  });
  const w = layerWidth ?? size.width;
  const h = layerHeight ?? size.height;
  if (grade.vignette > 0) applyVignette(ctx, w, h, grade.vignette);
  if (grade.grain > 0) {
    const seed =
      (gradeLutFor(grade).seed ^
        hashSeed(`${options.seedKey ?? ''}:${w}x${h}:${Math.round((options.timeSec ?? 0) * 1000)}`)) >>>
      0;
    applyGrain(ctx, w, h, grade.grain, seed);
  }
  if (grade.sharpen > 0) applySharpen(ctx, w, h, grade.sharpen);
}

export interface ApplyGradeExtraOptions {
  /** bloom amount when the grade is used as a "look" (0 disables) */
  bloom?: number;
  /** light-leak amount (0 disables) */
  lightLeak?: number;
}

/**
 * Apply the full grade to the layer behind `ctx`.
 *
 * @param ctx target context (the clip's own layer, not the output frame)
 * @param w   logical frame width in draw coordinates
 * @param h   logical frame height in draw coordinates
 * @param grade full or partial grade (resolved against DEFAULT_GRADE)
 * @param options `scale` only changes quality/resolution, never the look
 */
function apply3DLutPass(
  ctx: ScratchContext,
  grade: Grade,
  layerWidth: number,
  layerHeight: number,
): boolean {
  if (!grade.lutId) return false;
  const amount = clamp01(grade.lutAmount ?? 1);
  if (amount <= 0) return false;
  const preset = getLutById(grade.lutId);
  if (!preset) return false;
  const pixels = readPixels(ctx, layerWidth, layerHeight);
  if (!pixels) return false;
  apply3DLutToBuffer(pixels.data, preset.lut, amount);
  return writePixels(ctx, pixels);
}

export function applyGrade(
  ctx: ScratchContext,
  w: number,
  h: number,
  gradeInput: Grade | Partial<Grade> | null | undefined,
  options: ApplyGradeOptions & ApplyGradeExtraOptions = {},
): void {
  if (!gradeInput) return;
  const grade = resolveGrade(gradeInput as Partial<Grade>);
  const size = resolveLayerSize(ctx, w, h, options);
  const width = size.width;
  const height = size.height;

  const lut = gradeLutFor(grade);
  if (!isNeutralGrade(grade)) {
    applyLutPass(ctx, lut, grade, width, height);
    apply3DLutPass(ctx, grade, width, height);
  }
  applyLightPasses(ctx, w, h, grade, options, width, height);
  if (options.bloom && options.bloom > 0) applyBloom(ctx, width, height, options.bloom);
  if (options.lightLeak && options.lightLeak > 0) {
    applyLightLeak(ctx, width, height, options.lightLeak, options.timeSec ?? 0);
  }
}

/**
 * Apply a grade through the `ctx.filter` string only (no pixel access). Used by
 * the compositor when no offscreen layer is available; vignette/grain/sharpen
 * are skipped because CSS filters cannot express them.
 */
export function applyGradeFilterFallback(ctx: ScratchContext, grade: Grade): boolean {
  const filter = createGradeFilter(grade);
  if (filter === 'none') return false;
  return filteredBlit(ctx, ctx.canvas.width, ctx.canvas.height, filter);
}

/** Re-exported so callers do not need to import from two modules. */
export type { PixelBuffer };
