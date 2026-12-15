/**
 * A tiny software 2D canvas for tests.
 *
 * Node has no DOM, so the render engine's offscreen-layer work (grades, effects,
 * masks, chroma key, cross-transition panels) cannot be exercised with a mock
 * context that only records calls. `PixelCanvas` implements the slice of the 2D
 * API the engine uses, with a real RGBA buffer, real compositing and real
 * transforms, so tests can assert on pixels and on pixel hashes.
 *
 * It is deliberately small and honest about its limits: sampling is
 * nearest/bilinear, blur is a box blur and text is a block (no glyphs). That is
 * enough to prove alpha math, blend modes, LUT passes and determinism.
 */
import { setScratchFactory, type ScratchContext } from '../render/canvas';

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function invert(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  return [
    m[3] * inv,
    -m[1] * inv,
    -m[2] * inv,
    m[0] * inv,
    (m[2] * m[5] - m[3] * m[4]) * inv,
    (m[1] * m[4] - m[0] * m[5]) * inv,
  ];
}

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, Rgba> = {
  black: { r: 0, g: 0, b: 0, a: 1 },
  white: { r: 255, g: 255, b: 255, a: 1 },
  red: { r: 255, g: 0, b: 0, a: 1 },
  green: { r: 0, g: 128, b: 0, a: 1 },
  blue: { r: 0, g: 0, b: 255, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
};

/** Parse a CSS-ish colour. Returns null for gradients (handled separately). */
export function parseCssColor(value: unknown): Rgba | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  const named = NAMED[text];
  if (named) return named;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (hex) {
    const digits = hex[1];
    if (digits.length === 3) {
      return {
        r: Number.parseInt(digits[0] + digits[0], 16),
        g: Number.parseInt(digits[1] + digits[1], 16),
        b: Number.parseInt(digits[2] + digits[2], 16),
        a: 1,
      };
    }
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16),
      a: 1,
    };
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(text);
  if (fn) {
    const parts = fn[1].split(',').map((part) => Number.parseFloat(part.trim()));
    return {
      r: parts[0] ?? 0,
      g: parts[1] ?? 0,
      b: parts[2] ?? 0,
      a: parts.length > 3 && Number.isFinite(parts[3]) ? parts[3] : 1,
    };
  }
  return null;
}

class PixelGradient {
  stops: Array<{ offset: number; color: Rgba }> = [];
  constructor(
    readonly kind: 'linear' | 'radial',
    readonly coords: number[],
  ) {}
  addColorStop(offset: number, color: string): void {
    const parsed = parseCssColor(color);
    if (!parsed) return;
    this.stops.push({ offset: Math.max(0, Math.min(1, offset)), color: parsed });
    this.stops.sort((a, b) => a.offset - b.offset);
  }
  colorAt(t: number): Rgba {
    if (this.stops.length === 0) return { r: 0, g: 0, b: 0, a: 0 };
    const clamped = Math.max(0, Math.min(1, t));
    if (clamped <= this.stops[0].offset) return this.stops[0].color;
    const last = this.stops[this.stops.length - 1];
    if (clamped >= last.offset) return last.color;
    for (let index = 0; index < this.stops.length - 1; index += 1) {
      const a = this.stops[index];
      const b = this.stops[index + 1];
      if (clamped <= b.offset) {
        const span = b.offset - a.offset;
        const mix = span <= 0 ? 0 : (clamped - a.offset) / span;
        return {
          r: a.color.r + (b.color.r - a.color.r) * mix,
          g: a.color.g + (b.color.g - a.color.g) * mix,
          b: a.color.b + (b.color.b - a.color.b) * mix,
          a: a.color.a + (b.color.a - a.color.a) * mix,
        };
      }
    }
    return last.color;
  }
}

interface DrawablePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function drawablePixels(image: unknown): DrawablePixels | null {
  if (!image || typeof image !== 'object') return null;
  const candidate = image as {
    width?: number;
    height?: number;
    pixelData?: Uint8ClampedArray;
    getContext?: (id: string) => unknown;
  };
  if (typeof candidate.width === 'number' && typeof candidate.height === 'number' && candidate.pixelData) {
    return { width: candidate.width, height: candidate.height, data: candidate.pixelData };
  }
  if (typeof candidate.getContext === 'function') {
    const ctx = candidate.getContext('2d') as { pixelData?: Uint8ClampedArray } | null;
    if (ctx?.pixelData && candidate.width && candidate.height) {
      return { width: candidate.width, height: candidate.height, data: ctx.pixelData };
    }
  }
  return null;
}

/** Blend one source pixel over one destination pixel. */
function compositePixel(
  dst: Uint8ClampedArray,
  index: number,
  sr: number,
  sg: number,
  sb: number,
  sa: number,
  mode: string,
): void {
  // Modes that can only shrink the destination still run for a fully
  // transparent source (destination-in with alpha 0 clears the pixel).
  if (sa <= 0) {
    if (mode === 'destination-in') dst[index + 3] = 0;
    else if (mode === 'destination-out') return;
    else if (mode !== 'copy') return;
  }
  const dr = dst[index];
  const dg = dst[index + 1];
  const db = dst[index + 2];
  const da = dst[index + 3] / 255;
  if (mode === 'copy') {
    dst[index] = sr;
    dst[index + 1] = sg;
    dst[index + 2] = sb;
    dst[index + 3] = Math.round(sa * 255);
    return;
  }
  if (mode === 'destination-in') {
    dst[index + 3] = Math.round(da * sa * 255);
    return;
  }
  if (mode === 'destination-out') {
    dst[index + 3] = Math.round(da * (1 - sa) * 255);
    return;
  }
  if (mode === 'lighter') {
    // Premultiplied source-over addition.
    dst[index] = sr * sa + dr;
    dst[index + 1] = sg * sa + dg;
    dst[index + 2] = sb * sa + db;
    dst[index + 3] = Math.round(Math.min(1, da + sa) * 255);
    return;
  }
  // The buffer stores straight (non-premultiplied) colours, so unpremultiply
  // the destination before using it as a blend backdrop. Without this a
  // half-transparent panel would bleed colour out of a transparent channel.
  const ur = da > 0 ? dr / da : 0;
  const ug = da > 0 ? dg / da : 0;
  const ub = da > 0 ? db / da : 0;
  let br = sr;
  let bg = sg;
  let bb = sb;
  switch (mode) {
    case 'multiply':
      br = (sr * ur) / 255;
      bg = (sg * ug) / 255;
      bb = (sb * ub) / 255;
      break;
    case 'screen':
      br = 255 - ((255 - sr) * (255 - ur)) / 255;
      bg = 255 - ((255 - sg) * (255 - ug)) / 255;
      bb = 255 - ((255 - sb) * (255 - ub)) / 255;
      break;
    case 'overlay':
      br = ur < 128 ? (2 * sr * ur) / 255 : 255 - (2 * (255 - sr) * (255 - ur)) / 255;
      bg = ug < 128 ? (2 * sg * ug) / 255 : 255 - (2 * (255 - sg) * (255 - ug)) / 255;
      bb = ub < 128 ? (2 * sb * ub) / 255 : 255 - (2 * (255 - sb) * (255 - ub)) / 255;
      break;
    case 'lighten':
      br = Math.max(sr, ur);
      bg = Math.max(sg, ug);
      bb = Math.max(sb, ub);
      break;
    case 'darken':
      br = Math.min(sr, ur);
      bg = Math.min(sg, ug);
      bb = Math.min(sb, ub);
      break;
    case 'color-dodge':
      br = ur >= 255 ? 255 : Math.min(255, (sr * 255) / (255 - ur));
      bg = ug >= 255 ? 255 : Math.min(255, (sg * 255) / (255 - ug));
      bb = ub >= 255 ? 255 : Math.min(255, (sb * 255) / (255 - ub));
      break;
    case 'difference':
      br = Math.abs(sr - ur);
      bg = Math.abs(sg - ug);
      bb = Math.abs(sb - ub);
      break;
    case 'exclusion':
      br = sr + ur - (2 * sr * ur) / 255;
      bg = sg + ug - (2 * sg * ug) / 255;
      bb = sb + ub - (2 * sb * ub) / 255;
      break;
    case 'soft-light':
    case 'hard-light': {
      const hard = (s: number, d: number): number =>
        s < 128 ? (2 * s * d) / 255 : 255 - (2 * (255 - s) * (255 - d)) / 255;
      br = hard(sr, ur);
      bg = hard(sg, ug);
      bb = hard(sb, ub);
      break;
    }
    default:
      break;
  }
  const outA = sa + da * (1 - sa);
  if (outA <= 0) {
    dst[index] = 0;
    dst[index + 1] = 0;
    dst[index + 2] = 0;
    dst[index + 3] = 0;
    return;
  }
  const wS = sa / outA;
  const wD = (da * (1 - sa)) / outA;
  dst[index] = br * wS + dr * wD;
  dst[index + 1] = bg * wS + dg * wD;
  dst[index + 2] = bb * wS + db * wD;
  dst[index + 3] = Math.round(outA * 255);
}

/** The recording pixel context. */
export class PixelCanvasContext {
  readonly canvas: {
    width: number;
    height: number;
    /** Decoded-frame aliases so the engine's getSourceSize() reads this frame. */
    videoWidth: number;
    videoHeight: number;
    /** Returning `this` (as a structural 2D context) keeps `ctx.canvas` drawable. */
    getContext(id: string): CanvasRenderingContext2D | null;
  };
  pixelData: Uint8ClampedArray;
  globalAlpha = 1;
  globalCompositeOperation = 'source-over';
  filter = 'none';
  imageSmoothingEnabled = true;
  imageSmoothingQuality: ImageSmoothingQuality = 'low';
  fillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  strokeStyle: string | CanvasGradient | CanvasPattern = '#ffffff';
  lineWidth = 1;
  // Real 2D contexts always expose these; the render engine's ScratchContext
  // type requires them, so the double must carry them too.
  lineJoin: CanvasLineJoin = 'miter';
  lineCap: CanvasLineCap = 'butt';
  font = '10px sans-serif';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';
  shadowColor = 'rgba(0,0,0,0)';
  shadowBlur = 0;
  shadowOffsetX = 0;
  shadowOffsetY = 0;

  private readonly host: { width: number; height: number; pixelData: Uint8ClampedArray };
  private stack: Array<{
    globalAlpha: number;
    globalCompositeOperation: string;
    filter: string;
    fillStyle: string | CanvasGradient | CanvasPattern;
    strokeStyle: string | CanvasGradient | CanvasPattern;
    lineJoin: CanvasLineJoin;
    lineCap: CanvasLineCap;
  }> = [];
  private matrix: Matrix = [...IDENTITY] as Matrix;
  private matrixStack: Matrix[] = [];
  private clipStack: Array<Array<{ rule: CanvasFillRule; subpaths: Array<Array<[number, number]>> }>> = [];
  private path: Array<[number, number]> = [];
  /** Subpaths since the last beginPath, needed to honour clip fill rules. */
  private subpaths: Array<Array<[number, number]>> = [[]];

  constructor(width: number, height: number) {
    const resolvedWidth = Math.max(1, Math.round(width));
    const resolvedHeight = Math.max(1, Math.round(height));
    this.canvas = {
      width: resolvedWidth,
      height: resolvedHeight,
      // Decoded-frame aliases so the engine's getSourceSize() reads this frame.
      videoWidth: resolvedWidth,
      videoHeight: resolvedHeight,
      // Returning `this` keeps `ctx.canvas` drawable, which is what the render
      // engine relies on when it blits a layer back onto its host.
      getContext: () => this as unknown as CanvasRenderingContext2D,
    };
    this.pixelData = new Uint8ClampedArray(resolvedWidth * resolvedHeight * 4);
    this.host = {
      width: resolvedWidth,
      height: resolvedHeight,
      pixelData: this.pixelData,
    };
  }

  // -- state ---------------------------------------------------------------

  save(): void {
    this.stack.push({
      globalAlpha: this.globalAlpha,
      globalCompositeOperation: this.globalCompositeOperation,
      filter: this.filter,
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineJoin: this.lineJoin,
      lineCap: this.lineCap,
    });
    this.matrixStack.push([...this.matrix] as Matrix);
    this.clipStack.push([]);
  }

  restore(): void {
    const state = this.stack.pop();
    if (state) {
      this.globalAlpha = state.globalAlpha;
      this.globalCompositeOperation = state.globalCompositeOperation;
      this.filter = state.filter;
      this.fillStyle = state.fillStyle;
      this.strokeStyle = state.strokeStyle;
      this.lineJoin = state.lineJoin;
      this.lineCap = state.lineCap;
    }
    const matrix = this.matrixStack.pop();
    if (matrix) this.matrix = matrix;
    this.clipStack.pop();
  }

  setTransform(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0): void {
    this.matrix = [a, b, c, d, e, f];
  }

  /** The current transform, like a real context's `getTransform()`. */
  getTransform(): { a: number; b: number; c: number; d: number; e: number; f: number } {
    const [a, b, c, d, e, f] = this.matrix;
    return { a, b, c, d, e, f };
  }

  translate(x: number, y: number): void {
    this.matrix = multiply(this.matrix, [1, 0, 0, 1, x, y]);
  }

  scale(x: number, y: number): void {
    this.matrix = multiply(this.matrix, [x, 0, 0, y, 0, 0]);
  }

  rotate(radians: number): void {
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    this.matrix = multiply(this.matrix, [cos, sin, -sin, cos, 0, 0]);
  }

  // -- paths ---------------------------------------------------------------

  beginPath(): void {
    this.path = [];
    this.subpaths = [[]];
  }

  closePath(): void {
    if (this.path.length > 1) {
      const first = this.path[0];
      const last = this.path[this.path.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) this.path.push([...first] as [number, number]);
    }
    const current = this.subpaths[this.subpaths.length - 1];
    if (current.length > 1) {
      const first = current[0];
      const last = current[current.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) current.push([...first] as [number, number]);
    }
  }

  moveTo(x: number, y: number): void {
    const point = this.toDevice(x, y);
    this.path.push(point);
    // A moveTo always starts a new subpath (Canvas2D semantics).
    if (this.subpaths[this.subpaths.length - 1].length > 0) this.subpaths.push([]);
    this.subpaths[this.subpaths.length - 1].push(point);
  }

  lineTo(x: number, y: number): void {
    const point = this.toDevice(x, y);
    this.path.push(point);
    const current = this.subpaths[this.subpaths.length - 1];
    current.push(point);
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }

  arc(x: number, y: number, radius: number, start: number, end: number): void {
    const steps = 24;
    for (let step = 0; step <= steps; step += 1) {
      const angle = start + ((end - start) * step) / steps;
      const px = x + Math.cos(angle) * radius;
      const py = y + Math.sin(angle) * radius;
      if (step === 0) this.moveTo(px, py);
      else this.lineTo(px, py);
    }
    this.closePath();
  }

  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
  ): void {
    const steps = 24;
    for (let step = 0; step <= steps; step += 1) {
      const angle = start + ((end - start) * step) / steps;
      const lx = Math.cos(angle) * rx;
      const ly = Math.sin(angle) * ry;
      const px = x + lx * Math.cos(rotation) - ly * Math.sin(rotation);
      const py = y + lx * Math.sin(rotation) + ly * Math.cos(rotation);
      if (step === 0) this.moveTo(px, py);
      else this.lineTo(px, py);
    }
    this.closePath();
  }

  arcTo(x1: number, y1: number, x2: number, y2: number): void {
    this.lineTo(x1, y1);
    this.lineTo(x2, y2);
  }

  clip(fillRule: CanvasFillRule = 'nonzero'): void {
    const scope = this.clipStack[this.clipStack.length - 1];
    if (!scope) return;
    // moveTo/lineTo already store device pixels, so the region is frozen where
    // the matrix put the path at the moment of the call, like a real canvas
    const subpaths = this.subpaths
      .filter((subpath) => subpath.length >= 3)
      .map((subpath) => subpath.map((point) => [...point] as [number, number]));
    if (subpaths.length === 0) return;
    // Each clip() call is a new region that intersects the existing clip.
    scope.push({ rule: fillRule, subpaths });
  }

  // -- fills ---------------------------------------------------------------

  fillRect(x: number, y: number, w: number, h: number): void {
    this.paintRect(x, y, w, h, this.fillStyle, this.filter);
    this.applyFilterPass();
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    this.paintRect(x, y, w, h, this.strokeStyle, this.filter);
    this.applyFilterPass();
  }

  fill(): void {
    this.fillPath(this.fillStyle);
    this.applyFilterPass();
  }

  stroke(): void {
    this.fillPath(this.strokeStyle);
    this.applyFilterPass();
  }

  fillText(text: string, x: number, y: number): void {
    if (!text) return;
    const size = /(\d+(?:\.\d+)?)px/.exec(this.font)?.[1];
    const fontSize = size ? Number.parseFloat(size) : 10;
    const width = text.length * fontSize * 0.5;
    const height = fontSize;
    this.paintRect(x - width / 2, y - height, width, height, this.fillStyle, this.filter);
    this.applyFilterPass();
  }

  measureText(text: string): TextMetrics {
    const size = /(\d+(?:\.\d+)?)px/.exec(this.font)?.[1];
    const fontSize = size ? Number.parseFloat(size) : 10;
    return { width: text.length * fontSize * 0.5 } as TextMetrics;
  }

  drawImage(image: CanvasImageSource, ...args: number[]): void {
    const source = drawablePixels(image);
    if (!source) return;
    if (args.length <= 2) {
      this.blit(source, 0, 0, source.width, source.height, args[0] ?? 0, args[1] ?? 0, source.width, source.height);
    } else if (args.length <= 4) {
      this.blit(source, 0, 0, source.width, source.height, args[0], args[1], args[2], args[3]);
    } else {
      // the 9-arg source rect is in source pixels, the destination is user space
      this.blit(source, args[0], args[1], args[2], args[3], args[4], args[5], args[6], args[7]);
    }
    this.applyFilterPass();
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient {
    return new PixelGradient('linear', [x0, y0, x1, y1]) as unknown as CanvasGradient;
  }

  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient {
    return new PixelGradient('radial', [x0, y0, r0, x1, y1, r1]) as unknown as CanvasGradient;
  }

  getImageData(sx = 0, sy = 0, sw = this.canvas.width, sh = this.canvas.height): ImageData {
    // A real context reads the backing store, which is in pixels: the current
    // transform does not move the read window.
    const data = new Uint8ClampedArray(Math.max(1, sw * sh * 4));
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const dx = sx + x;
        const dy = sy + y;
        if (dx < 0 || dy < 0 || dx >= this.canvas.width || dy >= this.canvas.height) continue;
        const from = (dy * this.canvas.width + dx) * 4;
        const to = (y * sw + x) * 4;
        data[to] = this.pixelData[from];
        data[to + 1] = this.pixelData[from + 1];
        data[to + 2] = this.pixelData[from + 2];
        data[to + 3] = this.pixelData[from + 3];
      }
    }
    return { data, width: sw, height: sh } as ImageData;
  }

  putImageData(image: ImageData, dx = 0, dy = 0): void {
    const source = image.data;
    for (let y = 0; y < image.height; y += 1) {
      for (let x = 0; x < image.width; x += 1) {
        const tx = dx + x;
        const ty = dy + y;
        if (tx < 0 || ty < 0 || tx >= this.canvas.width || ty >= this.canvas.height) continue;
        const from = (y * image.width + x) * 4;
        const to = (ty * this.canvas.width + tx) * 4;
        this.pixelData[to] = source[from];
        this.pixelData[to + 1] = source[from + 1];
        this.pixelData[to + 2] = source[from + 2];
        this.pixelData[to + 3] = source[from + 3];
      }
    }
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    const saved = this.globalCompositeOperation;
    const savedAlpha = this.globalAlpha;
    this.globalCompositeOperation = 'destination-out';
    this.globalAlpha = 1;
    this.paintRect(x, y, w, h, 'rgba(0,0,0,1)', 'none');
    this.globalCompositeOperation = saved;
    this.globalAlpha = savedAlpha;
  }

  // -- internals -----------------------------------------------------------

  /**
   * Canvas `filter: blur()` is a post-pass over what was just drawn. This is a
   * box blur on the RGBA buffer (visual only; exact Gaussian math is not the
   * point of these tests).
   */
  private applyFilterPass(): void {
    const match = /blur\(([\d.]+)px\)/.exec(this.filter);
    if (!match) return;
    const radius = Number.parseFloat(match[1]);
    if (!Number.isFinite(radius) || radius <= 0.2) return;
    this.boxBlur(Math.max(1, Math.round(radius)));
  }

  private boxBlur(radius: number): void {
    const width = this.canvas.width;
    const height = this.canvas.height;
    const source = new Uint8ClampedArray(this.pixelData);
    const horizontal = new Uint8ClampedArray(this.pixelData.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let count = 0;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const sx = Math.min(width - 1, Math.max(0, x + dx));
          const index = (y * width + sx) * 4;
          r += source[index];
          g += source[index + 1];
          b += source[index + 2];
          a += source[index + 3];
          count += 1;
        }
        const to = (y * width + x) * 4;
        horizontal[to] = r / count;
        horizontal[to + 1] = g / count;
        horizontal[to + 2] = b / count;
        horizontal[to + 3] = a / count;
      }
    }
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let count = 0;
        for (let dy = -radius; dy <= radius; dy += 1) {
          const sy = Math.min(height - 1, Math.max(0, y + dy));
          const index = (sy * width + x) * 4;
          r += horizontal[index];
          g += horizontal[index + 1];
          b += horizontal[index + 2];
          a += horizontal[index + 3];
          count += 1;
        }
        const to = (y * width + x) * 4;
        this.pixelData[to] = r / count;
        this.pixelData[to + 1] = g / count;
        this.pixelData[to + 2] = b / count;
        this.pixelData[to + 3] = a / count;
      }
    }
  }

  private toDevice(x: number, y: number): [number, number] {
    const [a, b, c, d, e, f] = this.matrix;
    return [a * x + c * y + e, b * x + d * y + f];
  }

  private toLocal(x: number, y: number): [number, number] | null {
    const inverse = invert(this.matrix);
    if (!inverse) return null;
    const [a, b, c, d, e, f] = inverse;
    return [a * x + c * y + e, b * x + d * y + f];
  }

  private insideClip(deviceX: number, deviceY: number): boolean {
    for (const scope of this.clipStack) {
      for (const region of scope) {
        if (region.subpaths.length === 0) continue;
        if (!pointInRegion(region.subpaths, deviceX, deviceY, region.rule)) return false;
      }
    }
    return true;
  }

  /** Paint an axis-aligned rect in local space with the current matrix. */
  private paintRect(x: number, y: number, w: number, h: number, style: unknown, filter: string): void {
    const gradient = style instanceof PixelGradient ? style : null;
    const color = gradient ? null : parseCssColor(style) ?? { r: 0, g: 0, b: 0, a: 1 };
    const corners = [
      this.toDevice(x, y),
      this.toDevice(x + w, y),
      this.toDevice(x + w, y + h),
      this.toDevice(x, y + h),
    ];
    const minX = Math.max(0, Math.floor(Math.min(...corners.map((point) => point[0]))));
    const maxX = Math.min(this.canvas.width - 1, Math.ceil(Math.max(...corners.map((point) => point[0]))));
    const minY = Math.max(0, Math.floor(Math.min(...corners.map((point) => point[1]))));
    const maxY = Math.min(this.canvas.height - 1, Math.ceil(Math.max(...corners.map((point) => point[1]))));
    for (let py = minY; py <= maxY; py += 1) {
      for (let px = minX; px <= maxX; px += 1) {
        const local = this.toLocal(px + 0.5, py + 0.5);
        if (!local) continue;
        if (local[0] < x || local[0] > x + w || local[1] < y || local[1] > y + h) continue;
        if (!this.insideClip(px + 0.5, py + 0.5)) continue;
        let rgba = color;
        if (gradient) rgba = this.gradientAt(gradient, local[0], local[1]);
        if (!rgba) continue;
        const filtered = applyPixelFilter(filter, rgba);
        const index = (py * this.canvas.width + px) * 4;
        compositePixel(
          this.pixelData,
          index,
          filtered.r,
          filtered.g,
          filtered.b,
          clamped01(filtered.a * this.globalAlpha),
          this.globalCompositeOperation,
        );
      }
    }
  }

  /** Fill the current path (used by mask building). */
  private fillPath(style: unknown): void {
    if (this.path.length < 3) return;
    // `fill()` honours a gradient fillStyle exactly like `fillRect()` does, so a
    // renderer that draws through a path keeps the same paint here.
    const gradient = style instanceof PixelGradient ? style : null;
    const color = gradient ? null : parseCssColor(style) ?? { r: 255, g: 255, b: 255, a: 1 };
    const minX = Math.max(0, Math.floor(Math.min(...this.path.map((point) => point[0]))));
    const maxX = Math.min(this.canvas.width - 1, Math.ceil(Math.max(...this.path.map((point) => point[0]))));
    const minY = Math.max(0, Math.floor(Math.min(...this.path.map((point) => point[1]))));
    const maxY = Math.min(this.canvas.height - 1, Math.ceil(Math.max(...this.path.map((point) => point[1]))));
    for (let py = minY; py <= maxY; py += 1) {
      for (let px = minX; px <= maxX; px += 1) {
        if (!pointInPolygon(this.path, px + 0.5, py + 0.5)) continue;
        if (!this.insideClip(px + 0.5, py + 0.5)) continue;
        const rgba = gradient ? this.gradientAt(gradient, px + 0.5, py + 0.5) : color;
        if (!rgba) continue;
        const index = (py * this.canvas.width + px) * 4;
        compositePixel(
          this.pixelData,
          index,
          rgba.r,
          rgba.g,
          rgba.b,
          clamped01(rgba.a * this.globalAlpha),
          this.globalCompositeOperation,
        );
      }
    }
  }

  private gradientAt(gradient: PixelGradient, x: number, y: number): Rgba | null {
    const [x0, y0, a, b] = gradient.coords;
    if (gradient.kind === 'linear') {
      const dx = a - x0;
      const dy = b - y0;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared <= 0) return gradient.colorAt(0);
      return gradient.colorAt(((x - x0) * dx + (y - y0) * dy) / lengthSquared);
    }
    const r0 = gradient.coords[2];
    const r1 = gradient.coords[5];
    const distance = Math.hypot(x - x0, y - y0);
    const span = r1 - r0;
    if (span <= 0) return gradient.colorAt(1);
    return gradient.colorAt((distance - r0) / span);
  }

  /** Draw a source image through the current transform. */
  private blit(
    source: DrawablePixels,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void {
    const scaleX = sw / dw;
    const scaleY = sh / dh;
    // device-space point -> source-image pixel: undo the transform, then map the
    // user-space destination rect back onto the source rect
    const destToSource: Matrix = [scaleX, 0, 0, scaleY, sx - dx * scaleX, sy - dy * scaleY];
    const inverse = invert(this.matrix);
    if (!inverse) return;
    const sourceFromDevice = multiply(destToSource, inverse);
    // Destination bounds in device space, clipped to the canvas.
    const corners = [
      this.toDevice(dx, dy),
      this.toDevice(dx + dw, dy),
      this.toDevice(dx + dw, dy + dh),
      this.toDevice(dx, dy + dh),
    ];
    const clamp = (value: number, max: number): number =>
      Math.min(max, Math.max(0, value));
    const minX = Math.floor(clamp(Math.min(...corners.map((point) => point[0])), this.canvas.width - 1));
    const maxX = Math.ceil(clamp(Math.max(...corners.map((point) => point[0])), this.canvas.width - 1));
    const minY = Math.floor(clamp(Math.min(...corners.map((point) => point[1])), this.canvas.height - 1));
    const maxY = Math.ceil(clamp(Math.max(...corners.map((point) => point[1])), this.canvas.height - 1));
    const filter = this.filter;
    for (let py = minY; py <= maxY; py += 1) {
      for (let px = minX; px <= maxX; px += 1) {
        if (!this.insideClip(px + 0.5, py + 0.5)) continue;
        const mx = sourceFromDevice[0] * (px + 0.5) + sourceFromDevice[2] * (py + 0.5) + sourceFromDevice[4];
        const my = sourceFromDevice[1] * (px + 0.5) + sourceFromDevice[3] * (py + 0.5) + sourceFromDevice[5];
        if (mx < sx || my < sy || mx >= sx + sw || my >= sy + sh) continue;
        const localX = Math.floor(mx - sx);
        const localY = Math.floor(my - sy);
        const sourceIndex = (localY * source.width + localX) * 4;
        let rgba: Rgba = {
          r: source.data[sourceIndex],
          g: source.data[sourceIndex + 1],
          b: source.data[sourceIndex + 2],
          a: source.data[sourceIndex + 3] / 255,
        };
        if (filter && filter !== 'none') rgba = applyPixelFilter(filter, rgba);
        if (debugThis(this) && this.globalCompositeOperation === 'destination-in' && px === 0 && py === 0) {
          // eslint-disable-next-line no-console
          console.log('pixel0', { rgba, mode: this.globalCompositeOperation, alpha: this.globalAlpha, localX, localY, sourceIndex });
        }
        const index = (py * this.canvas.width + px) * 4;
        compositePixel(
          this.pixelData,
          index,
          rgba.r,
          rgba.g,
          rgba.b,
          clamped01(rgba.a * this.globalAlpha),
          this.globalCompositeOperation,
        );
      }
    }
    if ((this as unknown as { debug?: boolean }).debug && this.globalCompositeOperation === 'destination-in') {
      // eslint-disable-next-line no-console
      console.log('blit di', {
        sx, sy, sw, sh, dx, dy, dw, dh,
        minX, minY, maxX, maxY,
        srcAlpha00: source.data[3],
        outAlpha00: this.pixelData[3],
      });
    }
  }

  /** Expose the backing buffer so other contexts can draw this canvas. */
  get hostCanvas(): {
    width: number;
    height: number;
    videoWidth: number;
    videoHeight: number;
    pixelData: Uint8ClampedArray;
    getContext(id: string): unknown;
  } {
    return {
      width: this.canvas.width,
      height: this.canvas.height,
      // Decoded-frame dimension aliases, so the engine's getSourceSize() works.
      videoWidth: this.canvas.width,
      videoHeight: this.canvas.height,
      pixelData: this.pixelData,
      getContext: () => this,
    };
  }
}

function clamped01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function debugThis(ctx: PixelCanvasContext): boolean {
  return (ctx as unknown as { debug?: boolean }).debug === true;
}

function pointInPolygon(polygon: number[][], x: number, y: number): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const xi = polygon[index][0];
    const yi = polygon[index][1];
    const xj = polygon[previous][0];
    const yj = polygon[previous][1];
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Inside a clip region, honouring `evenodd` / `nonzero` across its subpaths. */
function pointInRegion(
  subpaths: number[][][],
  x: number,
  y: number,
  rule: CanvasFillRule,
): boolean {
  if (rule === 'evenodd') {
    let crossings = 0;
    for (const subpath of subpaths) {
      if (pointInPolygon(subpath, x, y)) crossings += 1;
    }
    return crossings % 2 === 1;
  }
  let winding = 0;
  for (const subpath of subpaths) {
    for (let index = 0, previous = subpath.length - 1; index < subpath.length; previous = index, index += 1) {
      const xi = subpath[index][0];
      const yi = subpath[index][1];
      const xj = subpath[previous][0];
      const yj = subpath[previous][1];
      if (yi <= y) {
        if (yj > y && (xj - xi) * (y - yi) - (x - xi) * (yj - yi) > 0) winding += 1;
      } else if (yj <= y && (xj - xi) * (y - yi) - (x - xi) * (yj - yi) < 0) {
        winding -= 1;
      }
    }
  }
  return winding !== 0;
}

/** Apply the canvas `filter` string to one pixel (subset: brightness/contrast/saturate/blur/grayscale/sepia). */
export function applyPixelFilter(filter: string, pixel: Rgba): Rgba {
  if (!filter || filter === 'none') return pixel;
  let { r, g, b, a } = pixel;
  const brightness = /brightness\(([\d.]+)\)/.exec(filter);
  if (brightness) {
    const factor = Number.parseFloat(brightness[1]);
    r *= factor;
    g *= factor;
    b *= factor;
  }
  const contrast = /contrast\(([\d.]+)\)/.exec(filter);
  if (contrast) {
    const factor = Number.parseFloat(contrast[1]);
    r = 127.5 + (r - 127.5) * factor;
    g = 127.5 + (g - 127.5) * factor;
    b = 127.5 + (b - 127.5) * factor;
  }
  const saturate = /saturate\(([\d.]+)\)/.exec(filter);
  if (saturate) {
    const factor = Number.parseFloat(saturate[1]);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = luma + (r - luma) * factor;
    g = luma + (g - luma) * factor;
    b = luma + (b - luma) * factor;
  }
  if (/grayscale\(1\)/.test(filter)) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = luma;
    g = luma;
    b = luma;
  }
  const sepia = /sepia\(([\d.]+)\)/.exec(filter);
  if (sepia) {
    const amount = Number.parseFloat(sepia[1]);
    const sr = 0.393 * r + 0.769 * g + 0.189 * b;
    const sg = 0.349 * r + 0.686 * g + 0.168 * b;
    const sb = 0.272 * r + 0.534 * g + 0.131 * b;
    r = r + (sr - r) * amount;
    g = g + (sg - g) * amount;
    b = b + (sb - b) * amount;
  }
  const blur = /blur\(([\d.]+)px\)/.exec(filter);
  if (blur) {
    // Blur is a canvas-wide op; a per-pixel filter cannot express it faithfully.
    // Tests that need blur assertions check the operation log instead.
    void Number.parseFloat(blur[1]);
  }
  return {
    r: Math.max(0, Math.min(255, r)),
    g: Math.max(0, Math.min(255, g)),
    b: Math.max(0, Math.min(255, b)),
    a,
  };
}

// ---------------------------------------------------------------------------
// helpers for tests
// ---------------------------------------------------------------------------

export interface PixelRgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Read one pixel. */
export function pixelAt(ctx: PixelCanvasContext, x: number, y: number): PixelRgba {
  const index = (Math.round(y) * ctx.canvas.width + Math.round(x)) * 4;
  return {
    r: ctx.pixelData[index],
    g: ctx.pixelData[index + 1],
    b: ctx.pixelData[index + 2],
    a: ctx.pixelData[index + 3],
  };
}

/** Fill the whole buffer with one CSS colour. */
export function fillSolid(ctx: PixelCanvasContext, color: string): void {
  const saved = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'copy';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalCompositeOperation = saved;
}

/** FNV-1a hash of the pixel buffer, for determinism assertions. */
export function hashPixels(ctx: PixelCanvasContext): string {
  let hash = 0x811c9dc5;
  const data = ctx.pixelData;
  for (let index = 0; index < data.length; index += 1) {
    hash ^= data[index];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Mean absolute channel difference between two same-sized buffers. */
export function pixelDifference(a: PixelCanvasContext, b: PixelCanvasContext): number {
  const length = Math.min(a.pixelData.length, b.pixelData.length);
  let total = 0;
  for (let index = 0; index < length; index += 1) {
    total += Math.abs(a.pixelData[index] - b.pixelData[index]);
  }
  return length === 0 ? 0 : total / length;
}

/** Count pixels whose alpha is below a threshold. */
export function countTransparent(ctx: PixelCanvasContext, threshold = 128): number {
  let count = 0;
  for (let index = 3; index < ctx.pixelData.length; index += 4) {
    if (ctx.pixelData[index] < threshold) count += 1;
  }
  return count;
}

/** A drawable frame for tests: solid colour or two-tone halves. */
export class TestFrame {
  readonly canvas: {
    width: number;
    height: number;
    videoWidth: number;
    videoHeight: number;
    getContext(id: string): unknown;
  };
  private readonly ctx: PixelCanvasContext;

  constructor(width: number, height: number, colors: string[]) {
    this.ctx = new PixelCanvasContext(width, height);
    const sliceWidth = width / colors.length;
    colors.forEach((color, index) => {
      this.ctx.fillStyle = color;
      this.ctx.fillRect(index * sliceWidth, 0, sliceWidth, height);
    });
    this.canvas = {
      width,
      height,
      videoWidth: width,
      videoHeight: height,
      getContext: () => this.ctx,
    };
  }

  get context(): PixelCanvasContext {
    return this.ctx;
  }

  // -------------------------------------------------------------------------
  // Decoded-frame surface
  //
  // The render engine reads its frames through `getSourceSize()` and
  // `drawImage()`, both of which expect a real `CanvasImageSource`. The
  // production `FrameSource` contract keeps that type, so the double exposes
  // the same members a decoded frame has (dimensions, pixels, a `getContext`)
  // and satisfies the minimal `ImageBitmap` shape for `CanvasImageSource`.
  // -------------------------------------------------------------------------

  get width(): number {
    return this.canvas.width;
  }

  get height(): number {
    return this.canvas.height;
  }

  get videoWidth(): number {
    return this.canvas.width;
  }

  get videoHeight(): number {
    return this.canvas.height;
  }

  /** The frame's RGBA pixels (readable by the engine's test canvas). */
  get pixelData(): Uint8ClampedArray {
    return this.ctx.pixelData;
  }

  getContext(_id: string): unknown {
    return this.ctx;
  }

  /** `ImageBitmap.close()` shape; the double owns its buffer, so this is a no-op. */
  close(): void {
    // nothing to release
  }
}

/**
 * Install `PixelCanvas` as the render engine's offscreen-layer factory.
 * Returns a teardown that restores the default factory.
 */
export function installPixelScratchFactory(): () => void {
  setScratchFactory({
    create(width: number, height: number) {
      const context = new PixelCanvasContext(width, height);
      return {
        canvas: context.hostCanvas as unknown as HTMLCanvasElement,
        ctx: context as unknown as CanvasRenderingContext2D,
      };
    },
  });
  return () => setScratchFactory(null);
}
