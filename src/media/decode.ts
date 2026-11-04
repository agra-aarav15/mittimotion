/**
 * Frame supply for the compositor.
 *
 * Preview mode: one muted HTMLVideoElement per media, drifted into place by seeking.
 * Export mode: mediabunny demux + WebCodecs decode (through CanvasSink) with a small
 * bounded ImageBitmap cache so the synchronous compositor can draw exact frames.
 *
 * The exporter pre-decodes with `getFrameAsync()` before calling `render()`, which is
 * why the compositor contract can stay synchronous and deterministic.
 */
import { CanvasSink, Input } from 'mediabunny';
import type { Clip, MediaAsset, Project } from '../core/types';
import type { FrameSize } from '../core/renderer';
import type { MediaFrameSource } from './types';
import { inputForSource, sourceForAsset, type MediaSourceInput } from './source';

export type FrameSourceMode = 'preview' | 'export';

export interface MediaFrameSourceOptions {
  mode?: FrameSourceMode;
  /** Decoded-frame cache per media in export mode (bounded memory). */
  cacheSize?: number;
  /** Preview seek threshold in seconds before we re-seek the video element. */
  previewSeekThreshold?: number;
}

const MICRO = 1_000_000;

interface ExportVideoState {
  kind: 'video';
  input: Input;
  sink: CanvasSink;
  cache: Map<number, ImageBitmap>;
  order: number[];
  pending: Map<number, Promise<ImageBitmap | null>>;
}

interface ExportImageState {
  kind: 'image';
  bitmap: Promise<ImageBitmap | null>;
  resolved: ImageBitmap | null;
}

type ExportState = ExportVideoState | ExportImageState;

interface PreviewVideoState {
  kind: 'video';
  video: HTMLVideoElement;
  seeking: boolean;
  lastSourceTime: number;
}

interface PreviewImageState {
  kind: 'image';
  image: HTMLImageElement;
}

type PreviewState = PreviewVideoState | PreviewImageState;

/** Source-media time for a clip at a timeline time (matches the compositor's formula). */
export function sourceTimeForTimeline(clip: Clip, timelineTime: number): number {
  const local = Math.min(Math.max(timelineTime - clip.start, 0), clip.duration);
  return clip.in + local * clip.speed;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function loadImageBitmap(asset: MediaAsset): Promise<ImageBitmap | null> {
  return (async () => {
    try {
      const source = sourceForAsset(asset);
      const blob = 'file' in source ? source.file : await fetch(source.url).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.blob();
      });
      return await createImageBitmap(blob);
    } catch {
      return null;
    }
  })();
}

/** Frame source with the extra async hooks the exporter relies on. */
export interface ExportFrameSource extends MediaFrameSource {
  /** Resolve the exact decoded frame for a clip at a source time. */
  getFrameAsync(clip: Clip, sourceTime: number, target: FrameSize): Promise<CanvasImageSource | null>;
  /** Resolve an image asset (image clips) for export. */
  imageForAsset?(asset: MediaAsset): Promise<CanvasImageSource | null>;
}

/** {@link MediaFrameSource} implementation. */
export class MediabunnyFrameSource implements ExportFrameSource {
  private readonly mode: FrameSourceMode;
  private readonly cacheSize: number;
  private readonly previewSeekThreshold: number;
  private project: Project | null = null;
  private readonly assets = new Map<string, MediaAsset>();
  private readonly exportStates = new Map<string, ExportState>();
  private readonly previewStates = new Map<string, PreviewState>();
  private disposed = false;

  constructor(options: MediaFrameSourceOptions = {}) {
    this.mode = options.mode ?? 'preview';
    this.cacheSize = Math.max(2, options.cacheSize ?? 6);
    this.previewSeekThreshold = Math.max(1 / 120, options.previewSeekThreshold ?? 0.2);
  }

  async prepare(project: Project): Promise<void> {
    this.project = project;
    this.assets.clear();
    for (const asset of project.media) this.assets.set(asset.id, asset);
  }

  /** Synchronous compositor path. Export mode only returns already-decoded frames. */
  getFrame(clip: Clip, sourceTime: number, _target: FrameSize): CanvasImageSource | null {
    if (this.disposed) return null;
    const asset = this.assetForClip(clip);
    if (!asset) return null;

    if (this.mode === 'export') {
      const state = this.exportStates.get(asset.id);
      if (!state) return null;
      if (state.kind === 'image') return state.resolved;
      const frame = state.cache.get(this.frameKey(sourceTime));
      return frame ?? null;
    }
    return this.previewFrame(asset, sourceTime);
  }

  /**
   * Export path: await the exact decoded frame. Preview path: resolves to the video
   * element once metadata is available (seeking may still be in flight).
   */
  async getFrameAsync(clip: Clip, sourceTime: number, _target: FrameSize): Promise<CanvasImageSource | null> {
    if (this.disposed) return null;
    const asset = this.assetForClip(clip);
    if (!asset) return null;

    const image = await this.imageForAsset(asset);
    if (image) return image;
    if (this.mode !== 'export') return this.previewFrame(asset, sourceTime);

    const state = await this.exportVideoState(asset);
    if (!state) return null;
    const key = this.frameKey(sourceTime);
    const cached = state.cache.get(key);
    if (cached) return cached;
    const inFlight = state.pending.get(key);
    if (inFlight) return inFlight;

    const promise = (async (): Promise<ImageBitmap | null> => {
      try {
        const wrapped = await state.sink.getCanvas(clamp(sourceTime, 0, Math.max(0, (await this.assetDuration(asset)) - 1e-4)));
        if (!wrapped) return null;
        const bitmap = await createImageBitmap(wrapped.canvas);
        this.putFrame(state, key, bitmap);
        return bitmap;
      } catch {
        return null;
      } finally {
        state.pending.delete(key);
      }
    })();
    state.pending.set(key, promise);
    return promise;
  }

  /** Async image resolve for image clips (export renders these every frame). */
  async imageForAsset(asset: MediaAsset): Promise<CanvasImageSource | null> {
    if (this.mode !== 'export') return null;
    if (asset.kind !== 'image') return null;
    let state = this.exportStates.get(asset.id);
    if (!state || state.kind !== 'image') {
      const bitmap = loadImageBitmap(asset).then((resolved) => {
        const current = this.exportStates.get(asset.id);
        if (current?.kind === 'image') current.resolved = resolved;
        return resolved;
      });
      state = { kind: 'image', bitmap, resolved: null };
      this.exportStates.set(asset.id, state);
    }
    return state.kind === 'image' ? state.bitmap : null;
  }

  /** Export helper: decode a timeline time for a clip into the cache. */
  async warmFrame(clip: Clip, timelineTime: number): Promise<void> {
    if (this.mode !== 'export') return;
    await this.getFrameAsync(clip, sourceTimeForTimeline(clip, timelineTime), { width: 0, height: 0 });
  }

  /** Contract `warm`: timeline time; prefetches around the playhead. */
  warm(clip: Clip, atTime: number): void {
    if (this.disposed) return;
    const asset = this.assetForClip(clip);
    if (!asset) return;
    if (this.mode === 'export') {
      const sourceTime = sourceTimeForTimeline(clip, atTime);
      void this.getFrameAsync(clip, sourceTime, { width: 0, height: 0 }).catch(() => undefined);
      return;
    }
    const state = this.previewState(asset);
    if (!state || state.kind !== 'video' || state.seeking) return;
    const target = sourceTimeForTimeline(clip, atTime);
    if (Math.abs(state.video.currentTime - target) > this.previewSeekThreshold) {
      this.previewSeek(state, target);
    }
  }

  /** Contract `prefetch`: source time. */
  prefetch(clip: Clip, sourceTime: number): void {
    if (this.disposed || this.mode !== 'export') return;
    void this.getFrameAsync(clip, sourceTime, { width: 0, height: 0 }).catch(() => undefined);
  }

  dispose(): void {
    this.disposed = true;
    for (const state of this.exportStates.values()) {
      if (state.kind === 'video') {
        for (const bitmap of state.cache.values()) bitmap.close();
        state.cache.clear();
        state.order = [];
        state.input.dispose();
      } else {
        void state.bitmap.then((bitmap) => bitmap?.close()).catch(() => undefined);
      }
    }
    this.exportStates.clear();
    for (const state of this.previewStates.values()) {
      if (state.kind === 'video') {
        state.video.pause();
        state.video.removeAttribute('src');
        state.video.load();
      } else {
        state.image.removeAttribute('src');
      }
    }
    this.previewStates.clear();
    this.assets.clear();
    this.project = null;
  }

  // -------------------------------------------------------------------------
  // internals
  // -------------------------------------------------------------------------

  private frameKey(sourceTime: number): number {
    return Math.round(clamp(Number.isFinite(sourceTime) ? sourceTime : 0, 0, 86_400) * MICRO);
  }

  private assetForClip(clip: Clip): MediaAsset | null {
    if (!clip.mediaId) return null;
    return this.assets.get(clip.mediaId) ?? null;
  }

  private async assetDuration(asset: MediaAsset): Promise<number> {
    return Number.isFinite(asset.duration) && asset.duration > 0 ? asset.duration : 3600;
  }

  private putFrame(state: ExportVideoState, key: number, bitmap: ImageBitmap): void {
    if (state.cache.has(key)) {
      bitmap.close();
      return;
    }
    state.cache.set(key, bitmap);
    state.order.push(key);
    while (state.order.length > this.cacheSize) {
      const evicted = state.order.shift();
      if (evicted === undefined) break;
      const stale = state.cache.get(evicted);
      if (stale) {
        state.cache.delete(evicted);
        stale.close();
      }
    }
  }

  private async exportVideoState(asset: MediaAsset): Promise<ExportVideoState | null> {
    const existing = this.exportStates.get(asset.id);
    if (existing) return existing.kind === 'video' ? existing : null;
    try {
      const input = inputForSource(sourceForAsset(asset));
      const track = await input.getPrimaryVideoTrack();
      if (!track) {
        input.dispose();
        return null;
      }
      const sink = new CanvasSink(track, {
        poolSize: 2,
        decoderOptions: { hardwareAcceleration: 'no-preference' },
      });
      const state: ExportVideoState = {
        kind: 'video',
        input,
        sink,
        cache: new Map(),
        order: [],
        pending: new Map(),
      };
      this.exportStates.set(asset.id, state);
      return state;
    } catch {
      return null;
    }
  }

  private previewFrame(asset: MediaAsset, sourceTime: number): CanvasImageSource | null {
    const state = this.previewState(asset);
    if (!state) return null;

    if (state.kind === 'image') {
      return state.image.naturalWidth > 0 ? state.image : null;
    }

    const video = state.video;
    if (video.readyState < 2) return null;

    const drift = video.currentTime - sourceTime;
    if (Math.abs(drift) > this.previewSeekThreshold && !state.seeking) {
      this.previewSeek(state, sourceTime);
    } else if (Math.abs(drift) <= this.previewSeekThreshold) {
      // Playhead is moving forward: keep the muted element running so preview is smooth.
      const advancing = sourceTime > state.lastSourceTime + 1e-3;
      if (advancing && video.paused) void video.play().catch(() => undefined);
    }
    state.lastSourceTime = sourceTime;
    return video;
  }

  private previewSeek(state: PreviewVideoState, target: number): void {
    state.seeking = true;
    const video = state.video;
    try {
      video.currentTime = clamp(target, 0, Number.isFinite(video.duration) ? video.duration : target);
    } catch {
      state.seeking = false;
    }
  }

  private previewState(asset: MediaAsset): PreviewState | null {
    const existing = this.previewStates.get(asset.id);
    if (existing) return existing;
    try {
      const source: MediaSourceInput = sourceForAsset(asset);
      const url = 'file' in source ? URL.createObjectURL(source.file) : source.url;

      if (asset.kind === 'image') {
        const image = document.createElement('img');
        image.crossOrigin = 'anonymous';
        image.src = url;
        const state: PreviewImageState = { kind: 'image', image };
        this.previewStates.set(asset.id, state);
        return state;
      }

      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.crossOrigin = 'anonymous';
      video.src = url;
      video.addEventListener('seeked', () => {
        const current = this.previewStates.get(asset.id);
        if (current?.kind === 'video') current.seeking = false;
      });
      video.addEventListener('loadedmetadata', () => {
        const current = this.previewStates.get(asset.id);
        if (current?.kind === 'video') current.seeking = false;
      });
      video.addEventListener('error', () => {
        const current = this.previewStates.get(asset.id);
        if (current?.kind === 'video') current.seeking = false;
      });
      video.load();
      const state: PreviewVideoState = { kind: 'video', video, seeking: false, lastSourceTime: -1 };
      this.previewStates.set(asset.id, state);
      return state;
    } catch {
      return null;
    }
  }
}

/** Default frame source: preview in the editor, export during rendering. */
export function createFrameSource(options: MediaFrameSourceOptions = {}): MediabunnyFrameSource {
  return new MediabunnyFrameSource(options);
}
