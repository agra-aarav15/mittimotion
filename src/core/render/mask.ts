/**
 * Geometry masks and chroma keying.
 *
 * Both run on the clip's own layer, after the source frame is drawn and before
 * the grade, so a graded clip is graded inside the mask and a keyed clip keeps
 * its edge treatment.
 *
 * `applyMask` uses `destination-in` with a feathered shape path: the compositor
 * can apply it to any layer (canvas or test buffer) and the layer's alpha
 * survives exactly where the mask is opaque.
 *
 * `applyChromaKey` is a single RGBA pass: tolerance/softness build the alpha,
 * spill suppression pulls the key colour out of the remaining edges and choke
 * shrinks the matte. All deterministic, all resolution independent.
 */
import type { ChromaKey, Mask } from '../types';
import { clamp01 } from '../util';
import { acquireScratch, readPixels, releaseScratch, toByte, writePixels, type ScratchContext } from './canvas';
import { parseColor } from './effects';
import { resolveLayerSize } from './grade';

/** Mask geometry in layer pixels. */
export interface MaskGeometry {
  centreX: number;
  centreY: number;
  width: number;
  height: number;
  /** degrees */
  rotation: number;
  featherPx: number;
  roundness: number;
  angle: number;
}

/** Resolve normalised mask values against a layer size. */
export function maskGeometry(mask: Mask, width: number, height: number): MaskGeometry {
  const scale = Math.max(1, Math.min(width, height));
  return {
    centreX: mask.x * width,
    centreY: mask.y * height,
    width: Math.max(1, mask.w * width),
    height: Math.max(1, mask.h * height),
    rotation: Number.isFinite(mask.rotation) ? mask.rotation : 0,
    featherPx: clamp01(mask.feather) * scale * 0.25,
    roundness: clamp01(mask.roundness),
    angle: Number.isFinite(mask.angle) ? mask.angle : 0,
  };
}

function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function starPath(ctx: ScratchContext, cx: number, cy: number, outer: number, inner: number): void {
  const spikes = 5;
  for (let index = 0; index < spikes * 2; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = (Math.PI / spikes) * index - Math.PI / 2;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo?.(x, y);
    else ctx.lineTo?.(x, y);
  }
  closePath(ctx);
}

function closePath(ctx: ScratchContext): void {
  const closable = ctx as unknown as { closePath?: () => void };
  closable.closePath?.();
}

/** Build the mask shape path (no fill/clip). */
export function maskShapePath(ctx: ScratchContext, geometry: MaskGeometry, shape: Mask['shape']): void {
  const { centreX, centreY, width, height } = geometry;
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  switch (shape) {
    case 'ellipse': {
      const elliptical = ctx as unknown as {
        ellipse?: (x: number, y: number, rx: number, ry: number, rotation: number, a: number, b: number) => void;
      };
      if (typeof elliptical.ellipse === 'function') {
        elliptical.ellipse.call(ctx, 0, 0, halfWidth, halfHeight, 0, 0, Math.PI * 2);
      } else {
        ctx.rect(-halfWidth, -halfHeight, width, height);
      }
      break;
    }
    case 'triangle':
      ctx.moveTo?.(0, -halfHeight);
      ctx.lineTo?.(halfWidth, halfHeight);
      ctx.lineTo?.(-halfWidth, halfHeight);
      closePath(ctx);
      break;
    case 'star':
      starPath(ctx, 0, 0, Math.max(halfWidth, halfHeight), Math.max(halfWidth, halfHeight) * 0.45);
      break;
    case 'linear': {
      // A linear mask is a half-plane: the boundary passes through the mask
      // centre perpendicular to `angle`, and the normal (dirX, dirY) side is
      // the visible side.
      const radians = degreesToRadians(geometry.angle);
      const dirX = Math.cos(radians);
      const dirY = Math.sin(radians);
      const reach = Math.hypot(width, height) * 2;
      // Boundary endpoints, extended past the frame in both directions.
      const ax = centreX - dirY * reach;
      const ay = centreY + dirX * reach;
      const bx = centreX + dirY * reach;
      const by = centreY - dirX * reach;
      // Third and fourth corners pushed along the normal.
      ctx.moveTo?.(ax, ay);
      ctx.lineTo?.(bx, by);
      ctx.lineTo?.(bx + dirX * reach, by + dirY * reach);
      ctx.lineTo?.(ax + dirX * reach, ay + dirY * reach);
      closePath(ctx);
      break;
    }
    case 'rect':
    default: {
      const radius = Math.min(halfWidth, halfHeight) * geometry.roundness;
      if (radius > 0.5) {
        const r = Math.min(radius, Math.min(halfWidth, halfHeight));
        // Rounded rect via arcs.
        const arced = ctx as unknown as {
          arcTo?: (x1: number, y1: number, x2: number, y2: number, r: number) => void;
          arc?: (x: number, y: number, r: number, a: number, b: number) => void;
        };
        if (typeof arced.arc === 'function') {
          ctx.moveTo?.(-halfWidth + r, -halfHeight);
          ctx.lineTo?.(halfWidth - r, -halfHeight);
          arced.arc.call(ctx, halfWidth - r, -halfHeight + r, r, -Math.PI / 2, 0);
          ctx.lineTo?.(halfWidth, halfHeight - r);
          arced.arc.call(ctx, halfWidth - r, halfHeight - r, r, 0, Math.PI / 2);
          ctx.lineTo?.(-halfWidth + r, halfHeight);
          arced.arc.call(ctx, -halfWidth + r, halfHeight - r, r, Math.PI / 2, Math.PI);
          ctx.lineTo?.(-halfWidth, -halfHeight + r);
          arced.arc.call(ctx, -halfWidth + r, -halfHeight + r, r, Math.PI, Math.PI * 1.5);
          closePath(ctx);
        } else {
          ctx.rect(-halfWidth, -halfHeight, width, height);
        }
      } else {
        ctx.rect(-halfWidth, -halfHeight, width, height);
      }
      break;
    }
  }
}

export interface ApplyMaskOptions {
  layerWidth?: number;
  layerHeight?: number;
}

/**
 * Punch a feathered geometry mask into the layer's alpha.
 *
 * @param ctx host layer (the clip's own canvas)
 * @param w   logical frame width in draw coordinates
 * @param h   logical frame height in draw coordinates
 */
export function applyMask(
  ctx: ScratchContext,
  w: number,
  h: number,
  mask: Mask | null | undefined,
  options: ApplyMaskOptions = {},
): void {
  if (!mask) return;
  const size = resolveLayerSize(ctx, w, h, options);
  const geometry = maskGeometry(mask, size.width, size.height);
  const shape = mask.shape ?? 'rect';
  const paint = (target: ScratchContext): void => {
    target.fillStyle = '#fff';
    target.beginPath();
    if (shape === 'linear') {
      // Half-plane: the path is built in output space so there is no transform.
      maskShapePath(target, geometry, shape);
    } else {
      target.save();
      try {
        target.translate(geometry.centreX, geometry.centreY);
        if (geometry.rotation !== 0) target.rotate(degreesToRadians(geometry.rotation));
        maskShapePath(target, geometry, shape);
      } finally {
        target.restore();
      }
    }
    target.fill();
  };

  // Invert keeps everything *outside* the shape: subtract the shape instead of
  // intersecting with it.
  drawMaskLayer(ctx, size.width, size.height, geometry, paint, mask.invert ? 'destination-out' : 'destination-in');
}

function drawMaskLayer(
  ctx: ScratchContext,
  width: number,
  height: number,
  geometry: MaskGeometry,
  paint: (maskCtx: ScratchContext) => void,
  composite: 'destination-in' | 'destination-out',
): void {
  const owned = acquireScratch(ctx, width, height);
  if (!owned) {
    // No offscreen layer: hard-edged clip through a path on the host itself.
    ctx.save();
    try {
      ctx.globalCompositeOperation = composite;
      paint(ctx);
    } finally {
      ctx.restore();
    }
    return;
  }
  try {
    const maskCtx = owned.ctx as unknown as ScratchContext;
    maskCtx.setTransform(1, 0, 0, 1, 0, 0);
    maskCtx.globalAlpha = 1;
    maskCtx.globalCompositeOperation = 'source-over';
    maskCtx.clearRect(0, 0, width, height);
    if (geometry.featherPx > 0.5) maskCtx.filter = `blur(${geometry.featherPx.toFixed(2)}px)`;
    paint(maskCtx);
    maskCtx.filter = 'none';
    ctx.save();
    try {
      ctx.globalCompositeOperation = composite;
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.drawImage(owned.canvas as unknown as CanvasImageSource, 0, 0, width, height);
    } finally {
      ctx.restore();
    }
  } finally {
    releaseScratch(ctx, owned);
  }
}

// ---------------------------------------------------------------------------
// chroma key
// ---------------------------------------------------------------------------

/** Resolve the key colour for a chroma key setting. */
export function chromaKeyColor(chroma: ChromaKey): { r: number; g: number; b: number; axis: 'g' | 'b' | 'custom' } {
  if (chroma.color === 'green') return { r: 40, g: 160, b: 40, axis: 'g' };
  if (chroma.color === 'blue') return { r: 30, g: 60, b: 160, axis: 'b' };
  const [r, g, b] = parseColor(chroma.custom || '#00b140', [0, 177, 64]);
  // Dominant-channel axis (SVG keys on "key - max(other)"); ties are neutral.
  let axis: 'g' | 'b' | 'custom' = 'custom';
  if (g > r && g > b) axis = 'g';
  else if (b > r && b > g) axis = 'b';
  return { r, g, b, axis };
}

export interface ChromaKeyResult {
  /** pixels whose alpha dropped below 0.5 */
  keyedPixels: number;
  /** pixels whose key channel was reduced by spill suppression */
  despilledPixels: number;
}

/**
 * Distance from the key colour for one pixel: 0 at the key colour, growing to 1
 * as the pixel leaves the key range.
 *
 * Two independent measures are blended:
 *  - how much of the key direction the pixel carries, clamped to the key's own
 *    brightness (so bright and dull keys bucket together), and
 *  - how far the key channel dominates the other two (so skin, which projects
 *    strongly onto green but is really red-dominant, stays far away).
 *
 * Exported so the keyer's maths can be unit-tested directly.
 */
export function chromaKeyDistance(
  r: number,
  g: number,
  b: number,
  key: { r: number; g: number; b: number; axis: 'g' | 'b' | 'custom' },
): number {
  const keyLengthSquared = Math.max(1, key.r * key.r + key.g * key.g + key.b * key.b);
  const projection = clamp01((r * key.r + g * key.g + b * key.b) / keyLengthSquared);
  // "Greenness" relative to the other channels, normalised by the key's own
  // greenness: 1 means the pixel is as key-dominant as the key colour, 0 means
  // the other channels win. This is what keeps skin (red-dominant, but with a
  // strong green component) far away from a green key.
  let pixelGreenness = 0;
  let keyGreenness = 1;
  if (key.axis === 'g') {
    pixelGreenness = g - (r + b) / 2;
    keyGreenness = key.g - (key.r + key.b) / 2;
  } else if (key.axis === 'b') {
    pixelGreenness = b - (r + g) / 2;
    keyGreenness = key.b - (key.r + key.g) / 2;
  } else {
    pixelGreenness = (Math.max(r, g, b) - Math.min(r, g, b)) * clamp01(projection);
    keyGreenness = Math.max(1, Math.max(key.r, key.g, key.b) - Math.min(key.r, key.g, key.b));
  }
  const dominance = keyGreenness <= 0 ? 1 : pixelGreenness / keyGreenness;
  const distance = 0.4 * (1 - projection) + 0.6 * (1 - clamp01(dominance));
  return clamp01(distance);
}

/**
 * Remove a chroma key colour from the layer.
 *
 * `tolerance` sets where the matte starts, `softness` how wide the falloff is,
 * `spill` how aggressively the key colour is pulled out of surviving edges and
 * `choke` how far the matte is eroded.
 */
export function applyChromaKey(
  ctx: ScratchContext,
  w: number,
  h: number,
  chroma: ChromaKey | null | undefined,
  options: ApplyMaskOptions = {},
): ChromaKeyResult {
  const result: ChromaKeyResult = { keyedPixels: 0, despilledPixels: 0 };
  if (!chroma || chroma.enabled === false) return result;
  const size = resolveLayerSize(ctx, w, h, options);
  const pixels = readPixels(ctx, size.width, size.height);
  if (!pixels) return result;

  const key = chromaKeyColor(chroma);
  const tolerance = clamp01(chroma.tolerance);
  const softness = clamp01(chroma.softness);
  const spill = clamp01(chroma.spill);
  const choke = clamp01(chroma.choke);
  const { data, width, height } = pixels;

  const hardThreshold = choke > 0 ? Math.max(0.06, 0.55 - choke * 0.45) : 0.12;
  const softWindow = Math.max(0.05, choke > 0 ? 0.06 : softness * 0.6);

  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] === 0) continue;
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    const distance = chromaKeyDistance(r, g, b, key);
    const start = tolerance * 1.2 + 0.02;
    const alpha = smoothstep(start, start + softWindow + softness * 0.9, distance);
    const next = toByte(alpha * 255);
    if (next < 128) result.keyedPixels += 1;
    data[index + 3] = Math.min(data[index + 3], next);

    if (spill > 0) {
      const keyChannel =
        key.axis === 'g' ? g : key.axis === 'b' ? b : Math.max(r, g, b) === r ? r : Math.max(r, g, b) === g ? g : b;
      const other = key.axis === 'g' ? Math.max(r, b) : key.axis === 'b' ? Math.max(r, g) : Math.min(r, g, b);
      if (keyChannel > other) {
        const reduced = keyChannel - (keyChannel - other) * spill;
        if (key.axis === 'g') data[index + 1] = toByte(reduced);
        else if (key.axis === 'b') data[index + 2] = toByte(reduced);
        else if (keyChannel === r) data[index] = toByte(reduced);
        else if (keyChannel === g) data[index + 1] = toByte(reduced);
        else data[index + 2] = toByte(reduced);
        result.despilledPixels += 1;
      }
    }
  }

  if (choke > 0.001) {
    erodeMatte(data, width, height, choke, hardThreshold);
  }
  writePixels(ctx, pixels);
  return result;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value >= edge1 ? 1 : 0;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Erode (or dilate) the alpha channel by one pixel according to `choke`. */
function erodeMatte(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  choke: number,
  hardThreshold: number,
): void {
  const source = new Uint8ClampedArray(data.length / 4);
  for (let index = 0, alphaIndex = 3; index < data.length; index += 4, alphaIndex += 1) {
    source[alphaIndex] = data[index + 3];
  }
  const neighbours = 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let min = 255;
      for (let dy = -neighbours; dy <= neighbours; dy += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + dy));
        for (let dx = -neighbours; dx <= neighbours; dx += 1) {
          const sx = Math.min(width - 1, Math.max(0, x + dx));
          const value = source[sy * width + sx];
          if (value < min) min = value;
        }
      }
      const index = (y * width + x) * 4 + 3;
      const eroded = Math.min(data[index], min);
      // Blend between the original and the eroded matte; `choke` 1 is a full
      // one-pixel erode, smaller values are a partial choke.
      const value = data[index] + (eroded - data[index]) * choke;
      data[index] = hardThreshold > 0 && value < 255 * 0.5 ? toByte(value * (1 - choke * 0.5)) : toByte(value);
    }
  }
}
