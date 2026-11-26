/**
 * Timeline visual data helpers.
 *
 * Pure, deterministic, zero-DOM functions that turn real project data
 * (`MediaAsset.peaks`, `Clip.keyframes`) into the small normalized arrays the
 * timeline UI draws from:
 *
 * - `sliceClipPeaks` resamples an asset's waveform peaks down to the exact
 *   source window a clip plays, so an audio waveform lines up with the clip's
 *   `in` handle, `duration` and `speed`.
 * - `computeClipKeyframeFractions` maps every keyframe's clip-local time to a
 *   `0..1` position inside the clip so the timeline can draw real keyframe
 *   markers instead of hardcoded dots.
 * - `generateVideoFilmstrip` extracts real video frames along a `MediaAsset`
 *   using `<video>` + `<canvas>` seek (with `asset.thumbnailDataUrl` fallback)
 *   and caches them in an LRU map keyed by `mediaId`.
 * - `sliceFilmstripFrames` maps a clip's `[in, in + duration * speed)` source
 *   window onto cached asset frames.
 *
 * Pure helpers stay safe in Node tests; DOM access inside
 * `generateVideoFilmstrip` is guarded by `typeof document !== 'undefined'`.
 */
import type { Clip, Keyframe, MediaAsset } from './types';

const MAX_FILMSTRIP_CACHE = 48;
const URL_SCHEME_RE = /^(blob:|https?:|file:|data:|mitti-media:|capacitor-file:)/i;

interface FilmstripCacheEntry {
  srcKey: string;
  frames: string[];
}

const filmstripCache = new Map<string, FilmstripCacheEntry>();
const filmstripInFlight = new Map<string, Promise<string[]>>();

/** Clamp into the normalized `0..1` range; non-finite values become `0`. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** A peak sample that is missing or non-finite contributes no amplitude. */
function peakAt(peaks: number[], index: number): number {
  if (index < 0 || index >= peaks.length) return 0;
  const value = peaks[index];
  return Number.isFinite(value) ? value : 0;
}

/**
 * Resample normalized peak amplitudes to the slice of source media a clip
 * actually plays.
 *
 * The source window is `[in, in + duration * speed)` clamped to the asset
 * duration, then resampled into `Math.max(4, Math.min(256, Math.round(targetBars)))`
 * buckets: max-pooling when a bucket covers at least one sample (downsampling),
 * linear interpolation at the bucket centre when it covers less (upsampling).
 * Every returned value is clamped to `[0, 1]`.
 *
 * Returns `undefined` when there is nothing meaningful to draw: no asset, no
 * peaks, a non-positive asset duration, a non-positive clip duration, or an
 * empty source window.
 */
export function sliceClipPeaks(
  clip: Pick<Clip, 'in' | 'duration' | 'speed'>,
  asset: Pick<MediaAsset, 'duration' | 'peaks'> | undefined,
  targetBars = 48,
): number[] | undefined {
  if (!asset?.peaks || asset.peaks.length === 0 || !(asset.duration > 0) || !(clip.duration > 0)) {
    return undefined;
  }

  const peaks = asset.peaks;
  const n = peaks.length;

  const inSec = Math.max(0, clip.in ?? 0);
  const speed = clip.speed > 0 ? clip.speed : 1;
  const spanSec = clip.duration * speed;
  const endSec = Math.min(asset.duration, inSec + spanSec);
  if (!(endSec > inSec)) return undefined;

  const bars = Math.max(4, Math.min(256, Math.round(targetBars)));
  const f0 = clamp01(inSec / asset.duration);
  const f1 = clamp01(endSec / asset.duration);

  const out: number[] = [];
  for (let b = 0; b < bars; b += 1) {
    const t0 = f0 + ((f1 - f0) * b) / bars;
    const t1 = f0 + ((f1 - f0) * (b + 1)) / bars;
    const s0 = t0 * n;
    const s1 = t1 * n;

    let value: number;
    if (s1 - s0 >= 1) {
      // Max-pool: one sample bucket may cover many source peaks.
      const first = Math.floor(s0);
      const last = Math.min(n - 1, Math.max(Math.floor(s0), Math.ceil(s1) - 1));
      let max = 0;
      for (let i = first; i <= last; i += 1) {
        const peak = peakAt(peaks, i);
        if (peak > max) max = peak;
      }
      value = max;
    } else {
      // Upsample: interpolate between the two peaks around the bucket centre.
      const centre = (s0 + s1) / 2;
      const lower = Math.floor(centre);
      const upper = Math.ceil(centre);
      const a = peakAt(peaks, lower);
      const c = peakAt(peaks, upper);
      const frac = centre - lower;
      value = a + (c - a) * frac;
    }

    out.push(clamp01(value));
  }

  return out;
}

/**
 * Collect every keyframe time across all animated properties as a normalized
 * `0..1` position within the clip, deduplicated and sorted ascending.
 *
 * Keyframes are clip-local (`Keyframe.t` is seconds from the clip start), so a
 * value is kept only when it is finite and already inside `[0, 1]` after
 * division. Values within `0.005` of the previously kept value collapse into
 * one marker. Returns `[]` when the clip has no positive duration or no
 * keyframes.
 */
export function computeClipKeyframeFractions(clip: Pick<Clip, 'duration' | 'keyframes'>): number[] {
  if (!(clip.duration > 0)) return [];

  const tracks: (Keyframe[] | undefined)[] = Object.values(clip.keyframes ?? {});
  const fractions: number[] = [];

  for (const track of tracks) {
    if (!track) continue;
    for (const keyframe of track) {
      const t = keyframe?.t;
      if (!Number.isFinite(t)) continue;
      const fraction = t / clip.duration;
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
      fractions.push(fraction);
    }
  }

  fractions.sort((a, b) => a - b);

  const deduped: number[] = [];
  for (const fraction of fractions) {
    const last = deduped[deduped.length - 1];
    if (last !== undefined && Math.abs(fraction - last) < 0.005) continue;
    deduped.push(fraction);
  }

  return deduped;
}

// ---------------------------------------------------------------------------
// Video filmstrip generator + LRU cache
// ---------------------------------------------------------------------------

function lruGetFilmstrip(mediaId: string): FilmstripCacheEntry | undefined {
  const entry = filmstripCache.get(mediaId);
  if (!entry) return undefined;
  // Refresh recency
  filmstripCache.delete(mediaId);
  filmstripCache.set(mediaId, entry);
  return entry;
}

function lruSetFilmstrip(mediaId: string, entry: FilmstripCacheEntry, maxEntries = MAX_FILMSTRIP_CACHE): void {
  if (filmstripCache.has(mediaId)) filmstripCache.delete(mediaId);
  filmstripCache.set(mediaId, entry);
  while (filmstripCache.size > Math.max(1, maxEntries)) {
    const oldest = filmstripCache.keys().next().value;
    if (oldest === undefined) break;
    filmstripCache.delete(oldest);
  }
}

/** Read cached video filmstrip frames for `mediaId`, if present. */
export function getCachedVideoFilmstrip(mediaId: string): string[] | undefined {
  return lruGetFilmstrip(mediaId)?.frames;
}

/** Seed or replace the filmstrip LRU entry (useful in tests and importers). */
export function setCachedVideoFilmstrip(
  mediaId: string,
  frames: string[],
  srcKey = '',
  maxEntries = MAX_FILMSTRIP_CACHE,
): void {
  if (!mediaId || frames.length === 0) return;
  lruSetFilmstrip(mediaId, { srcKey, frames: [...frames] }, maxEntries);
}

/** Clear all cached video filmstrips. */
export function clearVideoFilmstripCache(): void {
  filmstripCache.clear();
  filmstripInFlight.clear();
}

/**
 * Sample `targetFrames` frames from an asset's full-duration filmstrip `frames`
 * corresponding to the clip's `[in, in + duration * speed)` source span.
 */
export function sliceFilmstripFrames(
  frames: string[],
  clip: Pick<Clip, 'in' | 'duration' | 'speed'>,
  assetDuration: number,
  targetFrames: number,
): string[] {
  if (!Array.isArray(frames) || frames.length === 0) return [];
  const count = Math.max(1, Math.min(48, Math.round(targetFrames)));
  const n = frames.length;
  if (!(assetDuration > 0) || !(clip.duration > 0)) {
    return Array.from({ length: count }, (_, i) => frames[Math.min(n - 1, Math.floor((i * n) / count))]);
  }
  const inSec = Math.max(0, clip.in ?? 0);
  const speed = clip.speed > 0 ? clip.speed : 1;
  const endSec = Math.min(assetDuration, inSec + clip.duration * speed);
  const f0 = clamp01(inSec / assetDuration);
  const f1 = Math.max(f0, clamp01(endSec / assetDuration));

  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const u = count === 1 ? (f0 + f1) / 2 : f0 + ((f1 - f0) * (i + 0.5)) / count;
    const idx = Math.min(n - 1, Math.max(0, Math.floor(u * n)));
    out.push(frames[idx]!);
  }
  return out;
}

export interface VideoFilmstripOptions {
  /** Number of evenly-spaced frames across the asset duration (default 12). */
  frameCount?: number;
  /** Target thumbnail width in px (default 80). */
  thumbWidth?: number;
  /** Target thumbnail height in px (default 45). */
  thumbHeight?: number;
  /** Optional pre-resolved playable URL (overrides asset.url). */
  srcUrl?: string;
  signal?: AbortSignal;
}

function directAssetUrl(
  asset: Pick<MediaAsset, 'url' | 'path' | 'assetKey'>,
  srcUrl?: string,
): string | undefined {
  if (srcUrl && URL_SCHEME_RE.test(srcUrl)) return srcUrl;
  if (asset.url && URL_SCHEME_RE.test(asset.url)) return asset.url;
  if (asset.path && URL_SCHEME_RE.test(asset.path) && !/^[a-zA-Z]:[\\/]/.test(asset.path)) return asset.path;
  if (asset.assetKey && URL_SCHEME_RE.test(asset.assetKey)) return asset.assetKey;
  return undefined;
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  eventName: 'loadedmetadata' | 'loadeddata' | 'seeked',
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener(eventName, onOk);
      video.removeEventListener('error', onErr);
      signal?.removeEventListener('abort', onAbort);
      resolve(ok);
    };
    const onOk = () => done(true);
    const onErr = () => done(false);
    const onAbort = () => done(false);
    const timer = setTimeout(() => done(false), timeoutMs);
    video.addEventListener(eventName, onOk, { once: true });
    video.addEventListener('error', onErr, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function extractVideoFrames(
  url: string,
  durationHint: number,
  frameCount: number,
  thumbWidth: number,
  thumbHeight: number,
  signal?: AbortSignal,
): Promise<string[]> {
  if (typeof document === 'undefined') return [];
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = url;

  try {
    const loaded =
      video.readyState >= 1
        ? true
        : await waitForVideoEvent(video, 'loadedmetadata', 5000, signal);
    if (!loaded || signal?.aborted) return [];

    const totalDur =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Math.max(0, durationHint);
    const vw = video.videoWidth || thumbWidth;
    const vh = video.videoHeight || thumbHeight;
    const width = Math.max(24, Math.round(thumbWidth));
    const height = Math.max(18, Math.round((width * vh) / Math.max(1, vw)));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const frames: string[] = [];
    for (let i = 0; i < frameCount; i += 1) {
      if (signal?.aborted) break;
      const targetTime =
        totalDur > 0.05
          ? Math.max(0, Math.min(totalDur - 0.04, ((i + 0.5) / frameCount) * totalDur))
          : 0;
      const seekPromise = waitForVideoEvent(video, 'seeked', 1500, signal);
      try {
        video.currentTime = targetTime;
      } catch {
        break;
      }
      const seekOk = await seekPromise;
      if (!seekOk || signal?.aborted) continue;
      try {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(video, 0, 0, width, height);
        const urlData = canvas.toDataURL('image/jpeg', 0.62);
        if (urlData && urlData.startsWith('data:image/')) {
          frames.push(urlData);
        }
      } catch {
        // Canvas tainted or unreadable: stop attempting further frames.
        break;
      }
    }
    return frames;
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore cleanup errors in headless DOMs.
    }
  }
}

/**
 * Generate (or return LRU-cached) thumbnail frames along a video `MediaAsset`.
 * Uses `<video>` + `<canvas>` seek when a playable URL is available in the DOM,
 * falling back to `[asset.thumbnailDataUrl]` when decoding isn't possible.
 */
export async function generateVideoFilmstrip(
  asset: Pick<MediaAsset, 'id' | 'url' | 'path' | 'assetKey' | 'duration' | 'thumbnailDataUrl'>,
  options: VideoFilmstripOptions = {},
): Promise<string[]> {
  const frameCount = Math.max(1, Math.min(24, Math.round(options.frameCount ?? 12)));
  const thumbWidth = options.thumbWidth ?? 80;
  const thumbHeight = options.thumbHeight ?? 45;
  const url = directAssetUrl(asset, options.srcUrl);
  const srcKey = url ?? asset.thumbnailDataUrl ?? '';

  const cached = lruGetFilmstrip(asset.id);
  if (cached && cached.srcKey === srcKey && cached.frames.length >= Math.min(frameCount, 2)) {
    return cached.frames;
  }

  const fallback = asset.thumbnailDataUrl ? [asset.thumbnailDataUrl] : [];
  if (!url || typeof document === 'undefined') {
    if (fallback.length > 0 && srcKey) lruSetFilmstrip(asset.id, { srcKey, frames: fallback });
    return fallback;
  }

  const flightKey = `${asset.id}:${srcKey}:${frameCount}`;
  const existing = filmstripInFlight.get(flightKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      const extracted = await extractVideoFrames(
        url,
        asset.duration,
        frameCount,
        thumbWidth,
        thumbHeight,
        options.signal,
      );
      const result = extracted.length > 0 ? extracted : fallback;
      if (result.length > 0) lruSetFilmstrip(asset.id, { srcKey, frames: result });
      return result;
    } finally {
      filmstripInFlight.delete(flightKey);
    }
  })();

  filmstripInFlight.set(flightKey, task);
  return task;
}

