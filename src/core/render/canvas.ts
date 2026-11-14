/**
 * Scratch-canvas and pixel helpers for the render engine.
 *
 * Everything the compositor does beyond a single `drawImage` — grading,
 * effects, masks, chroma key, per-clip blend modes — needs an offscreen layer.
 * Those layers are created through this module so:
 *
 *  - browser/export code gets real (GPU-backed) canvases via `<canvas>` /
 *    `OffscreenCanvas`, without the render engine ever touching the DOM
 *    directly in a test;
 *  - tests can inject their own factory (see `__tests__/pixelCanvas.ts`) and
 *    get real pixels back with no DOM and no extra dependency;
 *  - `getImageData`/`putImageData` are always optional: a context that cannot
 *    read pixels degrades to the filter-string path instead of throwing.
 *
 * No wall clock, no randomness here. Scratch canvases are pooled per render
 * context and released when the outermost frame finishes.
 */

/** The slice of the 2D API the render engine needs from an offscreen layer. */
export interface ScratchContext {
  canvas: {
    width: number;
    height: number;
    getContext?(id: '2d'): CanvasRenderingContext2D | null;
  };
  globalAlpha: number;
  globalCompositeOperation: string;
  filter: string;
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: ImageSmoothingQuality;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  lineCap: CanvasLineCap;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  translate(x: number, y: number): void;
  rotate(radians: number): void;
  scale(x: number, y: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(fillRule?: CanvasFillRule): void;
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): TextMetrics;
  drawImage(image: CanvasImageSource, dx: number, dy: number, dw?: number, dh?: number): void;
  drawImage(
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw?: number,
    dh?: number,
  ): void;
  getImageData?(sx: number, sy: number, sw: number, sh: number): ImageData;
  putImageData?(data: ImageData, dx: number, dy: number): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient;
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): CanvasGradient;
}

/** A context that can be drawn onto and drawn from. */
export interface ScratchCanvas {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  ctx: CanvasRenderingContext2D;
}

export interface ScratchFactory {
  create(width: number, height: number): ScratchCanvas | null;
}

export interface CanvasLike {
  width: number;
  height: number;
  getContext(id: string): unknown;
}

function defaultFactory(): ScratchFactory {
  return {
    create(width, height) {
      const scope = globalThis as {
        document?: { createElement(tag: string): unknown };
        OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas;
      };
      try {
        if (scope.document && typeof scope.document.createElement === 'function') {
          const canvas = scope.document.createElement('canvas') as unknown as CanvasLike;
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
          return ctx ? { canvas: canvas as HTMLCanvasElement, ctx } : null;
        }
        if (typeof scope.OffscreenCanvas === 'function') {
          const canvas = new scope.OffscreenCanvas(width, height);
          const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
          return ctx ? { canvas, ctx } : null;
        }
      } catch {
        return null;
      }
      return null;
    },
  };
}

let factory: ScratchFactory = defaultFactory();

/** Inject a scratch-canvas factory (test/export hosts). Pass null to reset. */
export function setScratchFactory(next: ScratchFactory | null): void {
  factory = next ?? defaultFactory();
}

/** Current factory, for hosts that want to wrap it. */
export function getScratchFactory(): ScratchFactory {
  return factory;
}

/** True when offscreen layers can be created at all (false in bare Node). */
export function supportsScratchLayers(): boolean {
  return factory.create(1, 1) !== null;
}

const pools = new WeakMap<ScratchContext, ScratchCanvas[]>();
const leaseDepth = new WeakMap<ScratchContext, number>();

function poolFor(host: ScratchContext): ScratchCanvas[] {
  let pool = pools.get(host);
  if (!pool) {
    pool = [];
    pools.set(host, pool);
  }
  return pool;
}

/**
 * Acquire an offscreen layer of exactly `width` x `height` (rounded, >= 1).
 * Release it with `releaseScratch`; released layers are reused.
 */
export function acquireScratch(
  host: ScratchContext,
  width: number,
  height: number,
): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: CanvasRenderingContext2D } | null {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const pool = poolFor(host);
  // Reuse the first correctly sized layer, drop the rest (the frame is over).
  let chosen: ScratchCanvas | null = null;
  for (let index = 0; index < pool.length; index += 1) {
    const candidate = pool[index];
    if (!chosen && candidate.canvas.width === w && candidate.canvas.height === h) {
      chosen = candidate;
      pool.splice(index, 1);
      break;
    }
  }
  if (!chosen) {
    const created = factory.create(w, h);
    if (!created) return null;
    chosen = created;
  }
  chosen.ctx.setTransform(1, 0, 0, 1, 0, 0);
  chosen.ctx.globalAlpha = 1;
  chosen.ctx.globalCompositeOperation = 'source-over';
  chosen.ctx.filter = 'none';
  chosen.ctx.clearRect(0, 0, w, h);
  return chosen;
}

/** Return a layer to the host's pool. */
export function releaseScratch(
  host: ScratchContext,
  layer: { canvas: HTMLCanvasElement | OffscreenCanvas } | null,
): void {
  if (!layer) return;
  poolFor(host).push(layer as ScratchCanvas);
}

/**
 * Run `body` with a scratch layer the same size as the host context, then
 * release it. Returns whatever `body` returns; null when no layer is available.
 */
export function withScratch<T>(
  host: ScratchContext,
  width: number,
  height: number,
  body: (layer: { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: CanvasRenderingContext2D }) => T,
): T | null {
  const layer = acquireScratch(host, width, height);
  if (!layer) return null;
  try {
    return body(layer);
  } finally {
    releaseScratch(host, layer);
  }
}

/**
 * Copy the host layer into a scratch layer through a `ctx.filter` string, then
 * blit it back. This is how blur / brightness style effects are applied without
 * a shader: one GPU-friendly filter pass.
 */
export function filteredBlit(
  ctx: ScratchContext,
  width: number,
  height: number,
  filter: string,
  options: { composite?: string; alpha?: number } = {},
): boolean {
  if (!filter || filter === 'none') return false;
  return (
    withScratch(ctx, width, height, (layer) => {
      const scratch = layer.ctx as unknown as ScratchContext;
      scratch.save();
      try {
        scratch.globalCompositeOperation = 'source-over';
        scratch.globalAlpha = 1;
        scratch.filter = filter;
        scratch.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, width, height);
      } catch {
        return false;
      } finally {
        scratch.restore();
      }
      ctx.save();
      try {
        ctx.globalCompositeOperation = options.composite ?? 'copy';
        ctx.globalAlpha = options.alpha ?? 1;
        ctx.filter = 'none';
        ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, width, height);
      } catch {
        return false;
      } finally {
        ctx.restore();
      }
      return true;
    }) ?? false
  );
}

/** Start an outermost frame; marks the point where the pool may be dropped. */
export function beginFrame(ctx: ScratchContext): void {
  leaseDepth.set(ctx, (leaseDepth.get(ctx) ?? 0) + 1);
}

/** End an outermost frame; drops every pooled layer when depth reaches zero. */
export function endFrame(ctx: ScratchContext): void {
  const depth = (leaseDepth.get(ctx) ?? 0) - 1;
  if (depth <= 0) {
    leaseDepth.set(ctx, 0);
    const pool = pools.get(ctx);
    if (pool) pool.length = 0;
    return;
  }
  leaseDepth.set(ctx, depth);
}

/** Readable pixel data, or null when the context cannot be read. */
export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Build an `ImageData` from a buffer.
 *
 * `new ImageData(...)` only accepts a buffer backed by a plain `ArrayBuffer`,
 * while a `Uint8ClampedArray` is typed over `ArrayBufferLike`. The cast is the
 * documented boundary. Environments without a global `ImageData` (bare Node)
 * get a structural stand-in, which is what the render engine actually reads.
 */
export function createImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): ImageData | null {
  try {
    return new ImageData(data as unknown as Uint8ClampedArray<ArrayBuffer>, width, height);
  } catch {
    if (!data || width <= 0 || height <= 0) return null;
    return { data, width, height, colorSpace: 'srgb' } as unknown as ImageData;
  }
}

/** Read RGBA pixels without throwing on read-only contexts. */
export function readPixels(ctx: ScratchContext, width: number, height: number): PixelBuffer | null {
  const w = Math.max(0, Math.round(width));
  const h = Math.max(0, Math.round(height));
  if (w === 0 || h === 0) return null;
  const reader = ctx.getImageData;
  if (typeof reader !== 'function') return null;
  try {
    const image = reader.call(ctx, 0, 0, w, h);
    const data = image?.data;
    if (!data || typeof data.length !== 'number') return null;
    return { data, width: w, height: h };
  } catch {
    return null;
  }
}

/** Write RGBA pixels back; false when the context cannot be written. */
export function writePixels(ctx: ScratchContext, buffer: PixelBuffer): boolean {
  const writer = ctx.putImageData;
  if (typeof writer !== 'function') return false;
  try {
    const image = createImageData(buffer.data, buffer.width, buffer.height);
    if (!image) return false;
    writer.call(ctx, image, 0, 0);
    return true;
  } catch {
    return false;
  }
}

/** Allocate an RGBA buffer (not backed by a context). */
export function createPixelBuffer(width: number, height: number): PixelBuffer {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
}

/** Clamp a channel value to a byte. */
export function toByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}
