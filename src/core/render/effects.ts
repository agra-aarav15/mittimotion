/**
 * Clip effect stack.
 *
 * `applyEffects` runs every `EffectId` in the contract, in order, on the clip's
 * own layer. Each effect honours `amount` (0..1, 0 is a no-op) and refines it
 * with `params`.
 *
 * Determinism: animated effects (vhs tracking, glitch, flicker, film-burn,
 * light-leak) are driven by the `timeSec` argument, and any randomness comes
 * from a seeded PRNG derived from the effect id + frame time — never
 * `Math.random` or `Date.now`. Resolution-independent: every radius, cell and
 * offset scales with the layer size, so a 0.5x preview matches a 1.0x export.
 *
 * Filters and gradient passes stay on the canvas (GPU-friendly); only the three
 * effects that are genuinely per-pixel (halftone, scanlines, duotone) touch
 * `getImageData`, and they degrade to a canvas approximation when the context
 * cannot read pixels.
 */
import type { EffectId, EffectInstance } from '../types';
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
  type ScratchContext,
} from './canvas';
import { applyVignette, hashSeed, resolveLayerSize } from './grade';
import { runWebGlEffectOnContext } from './webgl';

export interface EffectContext {
  /** logical width in draw coordinates */
  width: number;
  /** logical height in draw coordinates */
  height: number;
  /** real pixel width of the layer (defaults to width) */
  layerWidth: number;
  layerHeight: number;
  amount: number;
  params: Record<string, number | string | boolean>;
  timeSec: number;
  /** deterministic seed for this effect instance */
  seed: number;
  /** the effect's own id, for seeds and debugging */
  effectId: EffectId;
}

export interface ApplyEffectsOptions {
  /** 1 (default) = full resolution; 0.5 = preview quality */
  scale?: number;
  /** stable key (usually the clip id) mixed into effect seeds */
  seedKey?: string;
  layerWidth?: number;
  layerHeight?: number;
}

function paramNumber(
  params: Record<string, number | string | boolean>,
  key: string,
  fallback: number,
): number {
  const value = params[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function paramString(
  params: Record<string, number | string | boolean>,
  key: string,
  fallback: string,
): string {
  const value = params[key];
  return typeof value === 'string' ? value : fallback;
}

/** Uniformly distributed deterministic values in [0,1). */
export function createSeededRandom(seed: number): () => number {
  let state = (seed | 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic seed for one effect instance at one frame time. */
export function effectSeed(effectId: string, effectIndex: number, timeSec: number, seedKey = ''): number {
  return hashSeed(`${seedKey}:${effectId}:${effectIndex}:${Math.round(timeSec * 1000)}`);
}

function copyThrough(
  ctx: ScratchContext,
  width: number,
  height: number,
  filter: string,
  composite: string,
  alpha: number,
): void {
  filteredBlit(ctx, width, height, filter, { composite, alpha });
}

// ---------------------------------------------------------------------------
// individual effects
// ---------------------------------------------------------------------------

function effectBlur(ctx: ScratchContext, options: EffectContext): void {
  const radius = Math.max(0, paramNumber(options.params, 'radius', options.amount * Math.max(2, options.layerWidth * 0.01)));
  if (radius <= 0.01) return;
  copyThrough(ctx, options.layerWidth, options.layerHeight, `blur(${radius.toFixed(3)}px)`, 'copy', 1);
}

function effectSharpen(ctx: ScratchContext, options: EffectContext): void {
  const strength = clamp01(paramNumber(options.params, 'strength', options.amount));
  if (strength <= 0) return;
  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (!pixels) {
    // No pixel access: approximate with a gentle contrast lift.
    copyThrough(ctx, options.layerWidth, options.layerHeight, `contrast(${(1 + strength * 0.25).toFixed(3)})`, 'copy', 1);
    return;
  }
  const { data, width, height } = pixels;
  const source = new Uint8ClampedArray(data);
  const centre = 1 + 4 * strength;
  const edge = -strength;
  for (let y = 0; y < height; y += 1) {
    const up = (y > 0 ? y - 1 : 0) * width;
    const down = (y < height - 1 ? y + 1 : height - 1) * width;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const left = x > 0 ? x - 1 : 0;
      const right = x < width - 1 ? x + 1 : width - 1;
      const index = (row + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const value =
          centre * source[index + channel] +
          edge *
            (source[(up + x) * 4 + channel] +
              source[(down + x) * 4 + channel] +
              source[(row + left) * 4 + channel] +
              source[(row + right) * 4 + channel]);
        data[index + channel] = toByte(value);
      }
    }
  }
  writePixels(ctx, pixels);
}

/** Glow: additive halo from a blurred, brightened copy. */
function effectGlow(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const radius = Math.max(1, paramNumber(options.params, 'radius', options.layerWidth * 0.02));
  const alpha = clamp01(paramNumber(options.params, 'intensity', amount * 0.7));
  withScratch(ctx, options.layerWidth, options.layerHeight, (layer) => {
    const scratch = layer.ctx as unknown as ScratchContext;
    scratch.save();
    try {
      scratch.clearRect(0, 0, options.layerWidth, options.layerHeight);
      scratch.filter = `blur(${radius.toFixed(2)}px) brightness(1.45) saturate(1.1)`;
      scratch.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
    } catch {
      // ignore
    } finally {
      scratch.restore();
    }
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha;
      ctx.filter = 'none';
      ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
    } catch {
      // ignore
    } finally {
      ctx.restore();
    }
  });
}

/** Bloom: bright-pass then blur then additive composite. */
function effectBloom(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const threshold = clamp01(paramNumber(options.params, 'threshold', 0.55));
  const radius = Math.max(1, paramNumber(options.params, 'radius', options.layerWidth * 0.03));
  const alpha = clamp01(paramNumber(options.params, 'intensity', amount * 0.6));
  withScratch(ctx, options.layerWidth, options.layerHeight, (layer) => {
    const scratch = layer.ctx as unknown as ScratchContext;
    // Bright pass: keep highlights, push them up.
    const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
    if (pixels) {
      const data = pixels.data;
      for (let index = 0; index < data.length; index += 4) {
        const luma = (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]) / 255;
        const weight = clamp01((luma - threshold) / Math.max(0.05, 1 - threshold));
        data[index] = toByte(data[index] * weight);
        data[index + 1] = toByte(data[index + 1] * weight);
        data[index + 2] = toByte(data[index + 2] * weight);
      }
      writePixels(ctx, pixels);
    }
    scratch.save();
    try {
      scratch.clearRect(0, 0, options.layerWidth, options.layerHeight);
      scratch.filter = `blur(${radius.toFixed(2)}px)`;
      scratch.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
    } catch {
      // ignore
    } finally {
      scratch.restore();
    }
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha;
      ctx.filter = 'none';
      ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
    } catch {
      // ignore
    } finally {
      ctx.restore();
    }
  });
}

function effectGrain(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const animated = options.params.animated === true;
  const cell = Math.max(1, paramNumber(options.params, 'size', Math.max(options.layerWidth, options.layerHeight) / 720));
  const width = Math.max(2, Math.ceil(options.layerWidth / cell));
  const height = Math.max(2, Math.ceil(options.layerHeight / cell));
  const noise = createPixelBuffer(width, height);
  const random = createSeededRandom(animated ? options.seed : options.seed & 0xffff0000);
  const data = noise.data;
  for (let index = 0; index < data.length; index += 4) {
    const value = toByte(random() * 255);
    data[index] = value;
    data[index + 1] = value;
    data[index + 2] = value;
    data[index + 3] = 255;
  }
  // Scale a tiny noise buffer up to the layer through a pooled scratch layer.
  withScratch(ctx, options.layerWidth, options.layerHeight, (layer) => {
    const scratch = layer.ctx as unknown as ScratchContext;
    const noiseLayer = acquireScratch(scratch, width, height);
    scratch.save();
    try {
      scratch.clearRect(0, 0, options.layerWidth, options.layerHeight);
      scratch.imageSmoothingEnabled = false;
      let painted = false;
      if (noiseLayer) {
        try {
          const image = createImageData(noise.data, noise.width, noise.height);
          if (image) {
            noiseLayer.ctx.putImageData(image, 0, 0);
            painted = true;
          }
        } catch {
          painted = false;
        }
      }
      if (painted && noiseLayer) {
        scratch.drawImage(
          noiseLayer.canvas as unknown as CanvasImageSource,
          0,
          0,
          options.layerWidth,
          options.layerHeight,
        );
      } else {
        scratch.fillStyle = 'rgba(140,140,140,1)';
        scratch.fillRect(0, 0, options.layerWidth, options.layerHeight);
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
      ctx.globalAlpha = clamp01(amount * 0.65);
      ctx.filter = 'none';
      ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
    } catch {
      // ignore
    } finally {
      ctx.restore();
    }
  });
}

/**
 * VHS: animated tracking jitter, chroma smear and a slight softening.
 *
 * The tracking pass is pixel-accurate (one RGBA pass) so the frame always shows
 * the artefact; `timeSec` drives both the band positions and the direction, so
 * consecutive frames differ and nothing reads a wall clock.
 */
function effectVhs(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const random = createSeededRandom(options.seed);
  const bands = Math.max(1, Math.round(paramNumber(options.params, 'bands', 3)));
  const tracking = clamp01(paramNumber(options.params, 'tracking', 0.6));
  const scale = options.layerWidth / 1080;
  const smear = Math.max(1, Math.round(6 * Math.max(0.5, scale) * amount));
  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (pixels) {
    const { data, width, height } = pixels;
    const source = new Uint8ClampedArray(data);
    const sample = (x: number, y: number, channel: number): number => {
      const sx = clamp(x, 0, width - 1);
      const sy = clamp(y, 0, height - 1);
      return source[(sy * width + sx) * 4 + channel];
    };
    // Tracking bands are placed from the seed, then a sinusoidal wobble makes
    // them drift with time.
    const bandStarts: Array<{ y: number; h: number; shift: number }> = [];
    for (let band = 0; band < bands; band += 1) {
      const y = Math.floor(random() * height);
      const h = Math.max(1, Math.round((4 + random() * 20) * Math.max(0.5, scale)));
      const shift = Math.round((random() * 2 - 1) * 30 * amount * tracking + Math.sin(options.timeSec * 3 + band) * 8 * amount);
      bandStarts.push({ y, h, shift });
    }
    for (let y = 0; y < height; y += 1) {
      const band = bandStarts.find((candidate) => y >= candidate.y && y < candidate.y + candidate.h);
      const rowShift = band ? band.shift : 0;
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        data[index] = sample(x - rowShift - smear, y, 0);
        data[index + 1] = sample(x - Math.round(rowShift / 2), y, 1);
        data[index + 2] = sample(x - rowShift + smear, y, 2);
      }
    }
    writePixels(ctx, pixels);
  }
  copyThrough(
    ctx,
    options.layerWidth,
    options.layerHeight,
    `blur(${Math.max(0.4, 1.2 * amount).toFixed(2)}px) saturate(${(1 - 0.15 * amount).toFixed(3)})`,
    'copy',
    1,
  );
}

/**
 * Chroma split: offset the red and blue channels in opposite directions.
 *
 * Done as one RGBA pass rather than two additive blits, because an additive
 * blit of a shifted copy plus its mirror image cancels itself out on a flat
 * frame — and a genuine RGB channel split is what the effect is supposed to be.
 */
function effectChromaSplit(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const scale = options.layerWidth / 1080;
  const offset = Math.max(1, Math.round(paramNumber(options.params, 'offset', 6 * scale * amount) * amount + 1));
  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (!pixels) {
    copyThrough(ctx, options.layerWidth, options.layerHeight, `saturate(${(1 + amount).toFixed(3)})`, 'copy', 1);
    return;
  }
  const { data, width, height } = pixels;
  const source = new Uint8ClampedArray(data);
  const sample = (x: number, y: number, channel: number): number => {
    const sx = clamp(x, 0, width - 1);
    const sy = clamp(y, 0, height - 1);
    return source[(sy * width + sx) * 4 + channel];
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      data[index] = sample(x - offset, y, 0);
      data[index + 1] = source[index + 1];
      data[index + 2] = sample(x + offset, y, 2);
    }
  }
  writePixels(ctx, pixels);
}

/** Light leak: warm edge gradient whose side and strength animate with time. */
function effectLightLeak(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const phase = clamp01((Math.sin(options.timeSec * 0.9 + (options.seed % 7)) + 1) / 2);
  const colour = paramString(options.params, 'color', '#ff9a3c');
  const fromLeft = phase > 0.5;
  const x0 = fromLeft ? 0 : options.layerWidth;
  const x1 = fromLeft ? options.layerWidth * 0.8 : options.layerWidth * 0.2;
  let gradient: CanvasGradient;
  try {
    gradient = ctx.createLinearGradient(x0, 0, x1, options.layerHeight * 0.6);
  } catch {
    return;
  }
  gradient.addColorStop(0, withAlpha(colour, amount * 0.75));
  gradient.addColorStop(0.5, withAlpha(colour, amount * 0.28));
  gradient.addColorStop(1, withAlpha(colour, 0));
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, options.layerWidth, options.layerHeight);
  } finally {
    ctx.restore();
  }
}

/** Deterministic glitch: band displacement + chroma split + brightness pops. */
function effectGlitch(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const slices = Math.max(1, Math.round(paramNumber(options.params, 'slices', 5)));
  const random = createSeededRandom(options.seed);
  const scale = options.layerWidth / 1080;
  withScratch(ctx, options.layerWidth, options.layerHeight, (layer) => {
    const scratch = layer.ctx as unknown as ScratchContext;
    ctx.save();
    try {
      scratch.save();
      try {
        scratch.clearRect(0, 0, options.layerWidth, options.layerHeight);
        scratch.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
      } finally {
        scratch.restore();
      }
      ctx.clearRect(0, 0, options.layerWidth, options.layerHeight);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
      for (let slice = 0; slice < slices; slice += 1) {
        const bandY = random() * options.layerHeight;
        const bandHeight = Math.max(2, (4 + random() * 30) * scale);
        const offset = (random() * 2 - 1) * 60 * scale * amount;
        ctx.globalAlpha = 0.85;
        ctx.drawImage(
          layer.canvas as unknown as CanvasImageSource,
          0,
          bandY,
          options.layerWidth,
          bandHeight,
          offset,
          bandY,
          options.layerWidth,
          bandHeight,
        );
      }
      // Chroma fringe.
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.3 * amount;
      ctx.drawImage(
        layer.canvas as unknown as CanvasImageSource,
        -4 * scale * amount,
        0,
        options.layerWidth,
        options.layerHeight,
      );
      ctx.filter = `brightness(${(1 + 0.25 * amount * (random() - 0.5)).toFixed(3)})`;
      ctx.drawImage(
        layer.canvas as unknown as CanvasImageSource,
        4 * scale * amount,
        0,
        options.layerWidth,
        options.layerHeight,
      );
    } catch {
      // ignore
    } finally {
      ctx.restore();
    }
  });
}

/** Mirror: reflect one half over the other (left/right/top/bottom). */
function effectMirror(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const mode = paramString(options.params, 'mode', 'left');
  const w = options.layerWidth;
  const h = options.layerHeight;
  withScratch(ctx, w, h, (layer) => {
    const scratch = layer.ctx as unknown as ScratchContext;
    scratch.save();
    try {
      scratch.clearRect(0, 0, w, h);
      scratch.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, w, h);
    } catch {
      // ignore
    } finally {
      scratch.restore();
    }
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.clearRect(0, 0, w, h);
      switch (mode) {
        case 'right':
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, w / 2, 0, w / 2, h, 0, 0, w / 2, h);
          ctx.scale(-1, 1);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, -w, 0, w / 2, h, 0, 0, w / 2, h);
          break;
        case 'top':
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w, h / 2, 0, 0, w, h / 2);
          ctx.scale(1, -1);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, -h, w, h / 2, 0, 0, w, h / 2);
          break;
        case 'bottom':
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, h / 2, w, h / 2, 0, 0, w, h / 2);
          ctx.scale(1, -1);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w, h / 2, 0, 0, w, h / 2);
          break;
        case 'quad':
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w / 2, h / 2, 0, 0, w / 2, h / 2);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w / 2, h / 2, w / 2, 0, w / 2, h / 2);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w / 2, h / 2, 0, h / 2, w / 2, h / 2);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w / 2, h / 2, w / 2, h / 2, w / 2, h / 2);
          break;
        default:
          // left
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w / 2, h, w / 2, 0, w / 2, h);
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w / 2, h, 0, 0, w / 2, h);
          break;
      }
      if (amount < 1) {
        // Blend the mirrored result back over the original.
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = amount;
        ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, w, h);
        ctx.globalAlpha = 1;
      }
    } catch {
      // ignore
    } finally {
      ctx.restore();
    }
  });
}

/** Pixelate: size-aware block size, nearest-neighbour upscale. */
function effectPixelate(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const maxSize = paramNumber(options.params, 'size', 48);
  const block = Math.max(2, Math.round(maxSize * amount * Math.max(1, options.layerWidth / 1080) * (1 + options.layerWidth / 4000)));
  const smallWidth = Math.max(1, Math.round(options.layerWidth / block));
  const smallHeight = Math.max(1, Math.round(options.layerHeight / block));
  withScratch(ctx, smallWidth, smallHeight, (small) => {
    const smallCtx = small.ctx as unknown as ScratchContext;
    smallCtx.save();
    try {
      smallCtx.imageSmoothingEnabled = true;
      smallCtx.clearRect(0, 0, smallWidth, smallHeight);
      smallCtx.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, smallWidth, smallHeight);
    } catch {
      // ignore
    } finally {
      smallCtx.restore();
    }
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'copy';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, options.layerWidth, options.layerHeight);
      ctx.drawImage(small.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
    } catch {
      // ignore
    } finally {
      ctx.restore();
      releaseScratch(ctx, small);
    }
  });
}

/** Halftone: dot grid whose dot radius follows local luminance. */
function effectHalftone(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (!pixels) {
    copyThrough(ctx, options.layerWidth, options.layerHeight, `contrast(${(1 + amount).toFixed(2)}) grayscale(1)`, 'copy', 1);
    return;
  }
  const cell = Math.max(2, paramNumber(options.params, 'size', 8 * (options.layerWidth / 1080)));
  const angle = (paramNumber(options.params, 'angle', 15) * Math.PI) / 180;
  const { data, width, height } = pixels;
  const cellsX = Math.ceil(width / cell) + 2;
  const cellsY = Math.ceil(height / cell) + 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(0,0,0,0)';
    ctx.clearRect(0, 0, width, height);
    for (let gy = 0; gy < cellsY; gy += 1) {
      for (let gx = 0; gx < cellsX; gx += 1) {
        const cx = (gx - 1) * cell + cell / 2;
        const cy = (gy - 1) * cell + cell / 2;
        const px = Math.round(cx * cos - cy * sin);
        const py = Math.round(cx * sin + cy * cos);
        const sampleX = clamp(px, 0, width - 1);
        const sampleY = clamp(py, 0, height - 1);
        const index = (sampleY * width + sampleX) * 4;
        const r = data[index];
        const g = data[index + 1];
        const b = data[index + 2];
        const a = data[index + 3] / 255;
        const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const radius = (cell / 2) * Math.sqrt(clamp01(1 - luma)) * amount;
        if (radius < 0.5) continue;
        ctx.save();
        try {
          ctx.beginPath();
          ctxFillCircle(ctx, cx, cy, radius);
          ctx.fillStyle = `rgba(${r},${g},${b},${a.toFixed(3)})`;
          ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
        } finally {
          ctx.restore();
        }
      }
    }
  } finally {
    ctx.restore();
  }
}

/** scanlines: alternating dark rows, scrolling with time. */
function effectScanlines(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const spacing = Math.max(2, paramNumber(options.params, 'spacing', 4 * (options.layerWidth / 1080)));
  const speed = paramNumber(options.params, 'speed', 0);
  const offset = speed === 0 ? 0 : (options.timeSec * speed * 60) % spacing;
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = clamp01(amount * 0.45);
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    for (let y = -spacing + offset; y < options.layerHeight; y += spacing) {
      ctx.fillRect(0, y, options.layerWidth, Math.max(1, spacing * 0.45));
    }
  } finally {
    ctx.restore();
  }
}

/** Duotone: map luminance onto a two-colour ramp. */
function effectDuotone(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const dark = parseColor(paramString(options.params, 'dark', '#0b1020'), [11, 16, 32]);
  const light = parseColor(paramString(options.params, 'light', '#ffd9a0'), [255, 217, 160]);
  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (!pixels) {
    copyThrough(ctx, options.layerWidth, options.layerHeight, 'grayscale(1) sepia(0.4)', 'copy', 1);
    return;
  }
  const { data } = pixels;
  const mix = clamp01(amount);
  for (let index = 0; index < data.length; index += 4) {
    const luma = (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]) / 255;
    const t = clamp01(luma);
    const r = dark[0] + (light[0] - dark[0]) * t;
    const g = dark[1] + (light[1] - dark[1]) * t;
    const b = dark[2] + (light[2] - dark[2]) * t;
    data[index] = toByte(data[index] + (r - data[index]) * mix);
    data[index + 1] = toByte(data[index + 1] + (g - data[index + 1]) * mix);
    data[index + 2] = toByte(data[index + 2] + (b - data[index + 2]) * mix);
  }
  writePixels(ctx, pixels);
}

/** Vignette effect (separate from the grade's own vignette). */
function effectVignette(ctx: ScratchContext, options: EffectContext): void {
  applyVignette(ctx, options.layerWidth, options.layerHeight, options.amount);
}

/** Zoom blur: additive scaled copies toward the frame centre. */
function effectZoomBlur(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const steps = Math.max(2, Math.round(paramNumber(options.params, 'steps', 6)));
  const strength = clamp01(paramNumber(options.params, 'strength', amount)) * 0.35;
  const cx = options.layerWidth / 2;
  const cy = options.layerHeight / 2;
  withScratch(ctx, options.layerWidth, options.layerHeight, (layer) => {
    const scratch = layer.ctx as unknown as ScratchContext;
    scratch.save();
    try {
      scratch.clearRect(0, 0, options.layerWidth, options.layerHeight);
      scratch.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
    } catch {
      // ignore
    } finally {
      scratch.restore();
    }
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 / steps;
      ctx.filter = 'none';
      ctx.clearRect(0, 0, options.layerWidth, options.layerHeight);
      for (let step = 0; step < steps; step += 1) {
        const scale = 1 + (strength * step) / steps;
        ctx.save();
        try {
          ctx.translate(cx, cy);
          ctx.scale(scale, scale);
          ctx.translate(-cx, -cy);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, options.layerWidth, options.layerHeight);
        } finally {
          ctx.restore();
        }
      }
    } catch {
      // ignore
    } finally {
      ctx.restore();
    }
  });
}

/** film-burn: animated ember hole + orange scorch + noise, driven by time. */
function effectFilmBurn(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const loop = Math.max(0.2, paramNumber(options.params, 'loop', 3));
  const phase = (options.timeSec % loop) / loop;
  const radius = Math.hypot(options.layerWidth, options.layerHeight) * 0.5 * (0.2 + phase * 0.8) * amount;
  const cx = options.layerWidth * (0.5 + 0.2 * Math.sin(options.timeSec * 1.3 + (options.seed % 5)));
  const cy = options.layerHeight * (0.5 + 0.2 * Math.cos(options.timeSec * 1.1 + (options.seed % 3)));
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = clamp01(amount);
    ctx.filter = 'none';
    const gradient = ctx.createRadialGradient(cx, cy, Math.max(0, radius * 0.35), cx, cy, Math.max(1, radius));
    gradient.addColorStop(0, 'rgba(255,244,214,1)');
    gradient.addColorStop(0.45, 'rgba(255,136,32,0.85)');
    gradient.addColorStop(0.8, 'rgba(120,32,8,0.45)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, options.layerWidth, options.layerHeight);
  } finally {
    ctx.restore();
  }
}

/** flicker: deterministic exposure wobble (no wall clock). */
function effectFlicker(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const speed = paramNumber(options.params, 'speed', paramNumber(options.params, 'rate', 12));
  const depth = clamp01(paramNumber(options.params, 'depth', amount));
  const wobble =
    Math.sin(options.timeSec * speed) * 0.6 + Math.sin(options.timeSec * speed * 2.7 + 1.3) * 0.4;
  const brightness = clamp(1 + wobble * depth * 0.35, 0.2, 2);
  copyThrough(ctx, options.layerWidth, options.layerHeight, `brightness(${brightness.toFixed(4)})`, 'copy', 1);
}

/**
 * Cinema halation: red-orange emulsion scatter around high-contrast bright edges.
 */
function effectHalation(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const threshold = clamp01(paramNumber(options.params, 'threshold', 0.72));
  const spread = Math.max(1, Math.round(paramNumber(options.params, 'spread', 14) * Math.max(0.15, options.layerWidth / 1080) * (0.5 + amount * 0.5)));
  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (!pixels) {
    copyThrough(ctx, options.layerWidth, options.layerHeight, `brightness(${(1 + amount * 0.15).toFixed(3)}) saturate(${(1 + amount * 0.2).toFixed(3)})`, 'copy', 1);
    return;
  }
  const { data, width, height } = pixels;
  const count = width * height;
  const glowR = new Float32Array(count);
  const glowG = new Float32Array(count);
  const glowB = new Float32Array(count);
  const denom = Math.max(0.05, 1 - threshold);

  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    const luma = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
    const hi = clamp01((luma - threshold) / denom);
    if (hi > 0) {
      glowR[i] = hi * 255;
      glowG[i] = hi * 82;
      glowB[i] = hi * 20;
    }
  }

  // Separable 1D box blur (horizontal then vertical) for fast, deterministic spread.
  const tmpR = new Float32Array(count);
  const tmpG = new Float32Array(count);
  const tmpB = new Float32Array(count);
  const rad = Math.max(1, Math.min(24, spread));

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let n = 0;
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(width - 1, x + rad);
      for (let sx = x0; sx <= x1; sx += 1) {
        const idx = row + sx;
        sr += glowR[idx];
        sg += glowG[idx];
        sb += glowB[idx];
        n += 1;
      }
      tmpR[row + x] = sr / n;
      tmpG[row + x] = sg / n;
      tmpB[row + x] = sb / n;
    }
  }

  const strength = clamp01(amount) * 1.45;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let n = 0;
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(height - 1, y + rad);
      for (let sy = y0; sy <= y1; sy += 1) {
        const idx = sy * width + x;
        sr += tmpR[idx];
        sg += tmpG[idx];
        sb += tmpB[idx];
        n += 1;
      }
      const hr = clamp01((sr / n) * strength / 255);
      const hg = clamp01((sg / n) * strength / 255);
      const hb = clamp01((sb / n) * strength / 255);
      const p = (y * width + x) * 4;
      // Screen blend so highlights bloom warmly without clipping harshly
      const br = data[p] / 255;
      const bg = data[p + 1] / 255;
      const bb = data[p + 2] / 255;
      data[p] = toByte((1 - (1 - br) * (1 - hr)) * 255);
      data[p + 1] = toByte((1 - (1 - bg) * (1 - hg)) * 255);
      data[p + 2] = toByte((1 - (1 - bb) * (1 - hb)) * 255);
    }
  }
  writePixels(ctx, pixels);
}

/**
 * Kaleidoscope: radial N-segment mirror prism symmetry around the frame centre.
 */
function effectKaleidoscope(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const segments = clamp(Math.round(paramNumber(options.params, 'segments', 6)), 3, 12);
  const rotation = (paramNumber(options.params, 'angle', 0) * Math.PI) / 180;
  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (!pixels) {
    effectMirror(ctx, { ...options, params: { mode: 'quad' } });
    return;
  }
  const { data, width, height } = pixels;
  const source = new Uint8ClampedArray(data);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const sector = (Math.PI * 2) / segments;
  const halfSector = sector * 0.5;
  const mix = clamp01(amount);

  for (let y = 0; y < height; y += 1) {
    const dy = y - cy;
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const r = Math.hypot(dx, dy);
      let theta = Math.atan2(dy, dx) + rotation;
      theta = ((theta % sector) + sector) % sector;
      if (theta > halfSector) theta = sector - theta;
      const sx = clamp(Math.round(cx + Math.cos(theta) * r), 0, width - 1);
      const sy = clamp(Math.round(cy + Math.sin(theta) * r), 0, height - 1);
      const srcIdx = (sy * width + sx) * 4;
      const dstIdx = (y * width + x) * 4;
      data[dstIdx] = toByte(source[dstIdx] + (source[srcIdx] - source[dstIdx]) * mix);
      data[dstIdx + 1] = toByte(source[dstIdx + 1] + (source[srcIdx + 1] - source[dstIdx + 1]) * mix);
      data[dstIdx + 2] = toByte(source[dstIdx + 2] + (source[srcIdx + 2] - source[dstIdx + 2]) * mix);
    }
  }
  writePixels(ctx, pixels);
}

/**
 * Fisheye lens: barrel or pincushion radial distortion with clamped sampling.
 */
function effectFisheye(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const curvature = clamp(paramNumber(options.params, 'curvature', 0.5), -1, 1) * clamp01(amount);
  if (Math.abs(curvature) < 1e-4) return;
  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (!pixels) return;
  const { data, width, height } = pixels;
  const source = new Uint8ClampedArray(data);
  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;
  const invRx = cx > 0 ? 1 / cx : 1;
  const invRy = cy > 0 ? 1 / cy : 1;

  for (let y = 0; y < height; y += 1) {
    const ny = (y - cy) * invRy;
    for (let x = 0; x < width; x += 1) {
      const nx = (x - cx) * invRx;
      const r = Math.hypot(nx, ny);
      let sx = x;
      let sy = y;
      if (r > 1e-5) {
        const mappedR = curvature >= 0
          ? Math.pow(Math.min(1.4142, r), 1 + curvature * 0.85)
          : Math.pow(Math.min(1.4142, r), 1 / (1 - curvature * 0.85));
        const scale = mappedR / r;
        sx = clamp(Math.round(cx + nx * scale * cx), 0, width - 1);
        sy = clamp(Math.round(cy + ny * scale * cy), 0, height - 1);
      }
      const srcIdx = (sy * width + sx) * 4;
      const dstIdx = (y * width + x) * 4;
      data[dstIdx] = source[srcIdx];
      data[dstIdx + 1] = source[srcIdx + 1];
      data[dstIdx + 2] = source[srcIdx + 2];
      data[dstIdx + 3] = source[srcIdx + 3];
    }
  }
  writePixels(ctx, pixels);
}

/**
 * Directional shutter motion blur along an arbitrary angle.
 */
function effectDirectionalBlur(ctx: ScratchContext, options: EffectContext): void {
  const amount = options.amount;
  if (amount <= 0) return;
  const baseDistance = Math.max(0, paramNumber(options.params, 'distance', 14));
  const dist = Math.max(1, baseDistance * Math.max(0.25, options.layerWidth / 1080) * clamp01(amount));
  const angle = (paramNumber(options.params, 'angle', 0) * Math.PI) / 180;
  const dx = Math.cos(angle) * dist;
  const dy = Math.sin(angle) * dist;

  const pixels = readPixels(ctx, options.layerWidth, options.layerHeight);
  if (!pixels) {
    copyThrough(ctx, options.layerWidth, options.layerHeight, `blur(${Math.max(0.5, dist * 0.25).toFixed(2)}px)`, 'copy', 1);
    return;
  }
  const { data, width, height } = pixels;
  const source = new Uint8ClampedArray(data);
  const taps = 9;
  const invTaps = 1 / taps;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let i = 0; i < taps; i += 1) {
        const offset = i / (taps - 1) - 0.5;
        const sx = clamp(Math.round(x + dx * offset), 0, width - 1);
        const sy = clamp(Math.round(y + dy * offset), 0, height - 1);
        const sIdx = (sy * width + sx) * 4;
        sr += source[sIdx];
        sg += source[sIdx + 1];
        sb += source[sIdx + 2];
        sa += source[sIdx + 3];
      }
      const dstIdx = (y * width + x) * 4;
      data[dstIdx] = toByte(sr * invTaps);
      data[dstIdx + 1] = toByte(sg * invTaps);
      data[dstIdx + 2] = toByte(sb * invTaps);
      data[dstIdx + 3] = toByte(sa * invTaps);
    }
  }
  writePixels(ctx, pixels);
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Minimal circle path: `arc` is not in the ScratchContext surface. */
function ctxFillCircle(ctx: ScratchContext, x: number, y: number, r: number): void {
  const circle = ctx as unknown as { arc?: (x: number, y: number, r: number, a: number, b: number) => void };
  if (typeof circle.arc === 'function') {
    circle.arc.call(ctx, x, y, r, 0, Math.PI * 2);
    return;
  }
  ctx.rect(x - r, y - r, r * 2, r * 2);
}

function withAlpha(color: string, alpha: number): string {
  const [r, g, b] = parseColor(color, [255, 255, 255]);
  return `rgba(${r},${g},${b},${clamp01(alpha).toFixed(4)})`;
}

/** Parse #rgb / #rrggbb / rgb() into 0..255 channels. */
export function parseColor(color: string, fallback: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const text = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (hex) {
    const value = hex[1];
    if (value.length === 3) {
      return [
        Number.parseInt(value[0] + value[0], 16),
        Number.parseInt(value[1] + value[1], 16),
        Number.parseInt(value[2] + value[2], 16),
      ];
    }
    return [
      Number.parseInt(value.slice(0, 2), 16),
      Number.parseInt(value.slice(2, 4), 16),
      Number.parseInt(value.slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(text);
  if (rgb) {
    return [
      clamp(Number.parseFloat(rgb[1]), 0, 255),
      clamp(Number.parseFloat(rgb[2]), 0, 255),
      clamp(Number.parseFloat(rgb[3]), 0, 255),
    ];
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// public entry point
// ---------------------------------------------------------------------------

/**
 * Apply an effect stack to the layer behind `ctx`.
 *
 * @param ctx     the clip's own layer
 * @param w       logical frame width in draw coordinates
 * @param h       logical frame height in draw coordinates
 * @param effects effect instances, applied in array order
 * @param timeSec clip-local time (drives every animated effect)
 */
export function applyEffects(
  ctx: ScratchContext,
  w: number,
  h: number,
  effects: EffectInstance[] | null | undefined,
  timeSec: number,
  options: ApplyEffectsOptions = {},
): void {
  if (!effects || effects.length === 0) return;
  if (!Number.isFinite(timeSec)) timeSec = 0;
  const size = resolveLayerSize(ctx, w, h, options);
  for (let index = 0; index < effects.length; index += 1) {
    const effect = effects[index];
    if (!effect || effect.enabled === false) continue;
    const amount = clamp01(Number.isFinite(effect.amount) ? effect.amount : 0);
    if (amount <= 0) continue;
    const context: EffectContext = {
      width: w,
      height: h,
      layerWidth: size.width,
      layerHeight: size.height,
      amount,
      params: effect.params ?? {},
      timeSec,
      seed: effectSeed(effect.effectId, index, timeSec, options.seedKey),
      effectId: effect.effectId,
    };
    applyOneEffect(ctx, effect.effectId, context);
  }
}

/** Dispatch one effect. Exported so tests can exercise a single id. */
export function applyOneEffect(ctx: ScratchContext, effectId: EffectId, options: EffectContext): void {
  if (
    runWebGlEffectOnContext(ctx, options.layerWidth, options.layerHeight, effectId, {
      amount: options.amount,
      params: options.params,
      timeSec: options.timeSec,
      seed: options.seed,
    })
  ) {
    return;
  }

  switch (effectId) {
    case 'blur':
      effectBlur(ctx, options);
      break;
    case 'sharpen':
      effectSharpen(ctx, options);
      break;
    case 'glow':
      effectGlow(ctx, options);
      break;
    case 'bloom':
      effectBloom(ctx, options);
      break;
    case 'halation':
      effectHalation(ctx, options);
      break;
    case 'grain':
      effectGrain(ctx, options);
      break;
    case 'vhs':
      effectVhs(ctx, options);
      break;
    case 'chroma-split':
      effectChromaSplit(ctx, options);
      break;
    case 'light-leak':
      effectLightLeak(ctx, options);
      break;
    case 'glitch':
      effectGlitch(ctx, options);
      break;
    case 'mirror':
      effectMirror(ctx, options);
      break;
    case 'kaleidoscope':
      effectKaleidoscope(ctx, options);
      break;
    case 'fisheye':
      effectFisheye(ctx, options);
      break;
    case 'directional-blur':
      effectDirectionalBlur(ctx, options);
      break;
    case 'pixelate':
      effectPixelate(ctx, options);
      break;
    case 'halftone':
      effectHalftone(ctx, options);
      break;
    case 'scanlines':
      effectScanlines(ctx, options);
      break;
    case 'duotone':
      effectDuotone(ctx, options);
      break;
    case 'vignette':
      effectVignette(ctx, options);
      break;
    case 'zoom-blur':
      effectZoomBlur(ctx, options);
      break;
    case 'film-burn':
      effectFilmBurn(ctx, options);
      break;
    case 'flicker':
      effectFlicker(ctx, options);
      break;
    default:
      break;
  }
}

/** Every EffectId the engine implements (used by tests and the inspector). */
export const SUPPORTED_EFFECT_IDS: EffectId[] = [
  'blur',
  'sharpen',
  'glow',
  'bloom',
  'halation',
  'grain',
  'vhs',
  'chroma-split',
  'light-leak',
  'glitch',
  'mirror',
  'kaleidoscope',
  'fisheye',
  'directional-blur',
  'pixelate',
  'halftone',
  'scanlines',
  'duotone',
  'vignette',
  'zoom-blur',
  'film-burn',
  'flicker',
];
