/**
 * Real-time Video Scopes Analyzer (Histogram, Luma Waveform, RGB Parade).
 *
 * Pure pixel-buffer math: works identically in browser UI canvases (offscreen
 * downscaled frame readback) and headless Node/Vitest tests.
 */
import { clamp } from '../util';

export interface VideoScopesOptions {
  /** Number of horizontal columns for waveform & RGB parade (default 64). */
  columns?: number;
  /** Number of vertical intensity buckets for waveform & RGB parade (default 64). */
  buckets?: number;
  /** Pixel stride for subsampling large frames (default auto-computed). */
  stride?: number;
}

export interface VideoScopesData {
  width: number;
  height: number;
  sampleCount: number;
  columns: number;
  buckets: number;
  /** 256 bins normalized 0..1 relative to peak channel bin. */
  histogramR: Float32Array;
  histogramG: Float32Array;
  histogramB: Float32Array;
  /** 256 bins normalized 0..1 relative to peak luma bin. */
  histogramLuma: Float32Array;
  /**
   * Luma waveform density map of length `columns * buckets`, indexed as
   * `col * buckets + bucket` where `bucket = 0` is black (0) and
   * `bucket = buckets - 1` is peak white (255). Normalized 0..1 per column/global.
   */
  lumaWaveform: Float32Array;
  /** RGB parade density maps, each `columns * buckets`, indexed as `col * buckets + bucket`. */
  rgbParade: {
    r: Float32Array;
    g: Float32Array;
    b: Float32Array;
  };
  stats: {
    meanLuma: number;
    minLuma: number;
    maxLuma: number;
    clippedLowPct: number;
    clippedHighPct: number;
  };
}

/**
 * Compute RGB + Luma histograms, Luma waveform, and RGB parade from an RGBA
 * `Uint8ClampedArray` pixel buffer.
 */
export function computeVideoScopes(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: VideoScopesOptions = {},
): VideoScopesData {
  const w = Math.max(0, Math.floor(Number.isFinite(width) ? width : 0));
  const h = Math.max(0, Math.floor(Number.isFinite(height) ? height : 0));
  const columns = clamp(Math.floor(options.columns ?? 64), 4, 512);
  const buckets = clamp(Math.floor(options.buckets ?? 64), 4, 256);

  const histogramR = new Float32Array(256);
  const histogramG = new Float32Array(256);
  const histogramB = new Float32Array(256);
  const histogramLuma = new Float32Array(256);

  const wfSize = columns * buckets;
  const lumaWaveform = new Float32Array(wfSize);
  const paradeR = new Float32Array(wfSize);
  const paradeG = new Float32Array(wfSize);
  const paradeB = new Float32Array(wfSize);

  const totalPixels = w * h;
  if (w === 0 || h === 0 || !rgba || rgba.length < totalPixels * 4) {
    return {
      width: w,
      height: h,
      sampleCount: 0,
      columns,
      buckets,
      histogramR,
      histogramG,
      histogramB,
      histogramLuma,
      lumaWaveform,
      rgbParade: { r: paradeR, g: paradeG, b: paradeB },
      stats: {
        meanLuma: 0,
        minLuma: 0,
        maxLuma: 0,
        clippedLowPct: 0,
        clippedHighPct: 0,
      },
    };
  }

  // Target <= ~65,536 sampled pixels by default so scopes stay 60fps even on 4K frames.
  const autoStride = totalPixels > 65_536 ? Math.max(1, Math.floor(Math.sqrt(totalPixels / 65_536))) : 1;
  const stride = clamp(Math.floor(options.stride ?? autoStride), 1, 32);

  let sampleCount = 0;
  let lumaSum = 0;
  let minLuma = 255;
  let maxLuma = 0;
  let clippedLow = 0;
  let clippedHigh = 0;

  const bucketScale = (buckets - 1) / 255;
  const colScale = columns / w;

  for (let y = 0; y < h; y += stride) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x += stride) {
      const idx = (rowOffset + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      const lumaFloat = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const luma = clamp(Math.round(lumaFloat), 0, 255);

      histogramR[r] += 1;
      histogramG[g] += 1;
      histogramB[b] += 1;
      histogramLuma[luma] += 1;

      const col = Math.min(columns - 1, Math.floor(x * colScale));
      const base = col * buckets;
      lumaWaveform[base + Math.round(luma * bucketScale)] += 1;
      paradeR[base + Math.round(r * bucketScale)] += 1;
      paradeG[base + Math.round(g * bucketScale)] += 1;
      paradeB[base + Math.round(b * bucketScale)] += 1;

      sampleCount += 1;
      lumaSum += lumaFloat;
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
      if (luma <= 2) clippedLow += 1;
      if (luma >= 253) clippedHigh += 1;
    }
  }

  // Normalize RGB histograms against the shared RGB peak (preserves colour balance).
  let maxRgb = 1;
  let maxLumaBin = 1;
  for (let i = 0; i < 256; i += 1) {
    if (histogramR[i] > maxRgb) maxRgb = histogramR[i];
    if (histogramG[i] > maxRgb) maxRgb = histogramG[i];
    if (histogramB[i] > maxRgb) maxRgb = histogramB[i];
    if (histogramLuma[i] > maxLumaBin) maxLumaBin = histogramLuma[i];
  }
  const invRgb = 1 / maxRgb;
  const invLuma = 1 / maxLumaBin;
  for (let i = 0; i < 256; i += 1) {
    histogramR[i] *= invRgb;
    histogramG[i] *= invRgb;
    histogramB[i] *= invRgb;
    histogramLuma[i] *= invLuma;
  }

  // Normalize waveform & parade per-column peak softened by global density so
  // bright traces read clearly like DaVinci Resolve scopes.
  const samplesPerCol = Math.max(1, sampleCount / columns);
  const wfNorm = Math.max(1, samplesPerCol * 0.28);
  let maxWf = 0;
  let maxPr = 0;
  let maxPg = 0;
  let maxPb = 0;
  for (let i = 0; i < wfSize; i += 1) {
    if (lumaWaveform[i] > maxWf) maxWf = lumaWaveform[i];
    if (paradeR[i] > maxPr) maxPr = paradeR[i];
    if (paradeG[i] > maxPg) maxPg = paradeG[i];
    if (paradeB[i] > maxPb) maxPb = paradeB[i];
  }
  const denomWf = Math.max(1, Math.min(maxWf, wfNorm));
  const denomPr = Math.max(1, Math.min(maxPr, wfNorm));
  const denomPg = Math.max(1, Math.min(maxPg, wfNorm));
  const denomPb = Math.max(1, Math.min(maxPb, wfNorm));

  for (let i = 0; i < wfSize; i += 1) {
    lumaWaveform[i] = Math.min(1, lumaWaveform[i] / denomWf);
    paradeR[i] = Math.min(1, paradeR[i] / denomPr);
    paradeG[i] = Math.min(1, paradeG[i] / denomPg);
    paradeB[i] = Math.min(1, paradeB[i] / denomPb);
  }

  return {
    width: w,
    height: h,
    sampleCount,
    columns,
    buckets,
    histogramR,
    histogramG,
    histogramB,
    histogramLuma,
    lumaWaveform,
    rgbParade: {
      r: paradeR,
      g: paradeG,
      b: paradeB,
    },
    stats: {
      meanLuma: sampleCount > 0 ? lumaSum / sampleCount / 255 : 0,
      minLuma: sampleCount > 0 ? minLuma / 255 : 0,
      maxLuma: sampleCount > 0 ? maxLuma / 255 : 0,
      clippedLowPct: sampleCount > 0 ? (clippedLow / sampleCount) * 100 : 0,
      clippedHighPct: sampleCount > 0 ? (clippedHigh / sampleCount) * 100 : 0,
    },
  };
}
