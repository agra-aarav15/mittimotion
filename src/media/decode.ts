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
import { clipsAtTime } from '../core/project';
import { SEEK_EVENT, type SeekBarrier, type SeekDispatch } from '../core/render/seekBarrier';
import type { ReadinessGate, ReadinessKind } from '../core/render/readiness';
import type { MediaFrameSource } from './types';
import { inputForSource, sourceForAsset, type MediaSourceInput } from './source';

export type FrameSourceMode = 'preview' | 'export';

export interface MediaFrameSourceOptions {
  mode?: FrameSourceMode;
  /** Decoded-frame cache per media in export mode (bounded memory). */
  cacheSize?: number;
  /** Preview seek threshold in seconds before we re-seek the video element. */
  previewSeekThreshold?: number;
  /**
   * Frame-accurate seek barrier. When supplied, preview mode listens for
   * `mm-seek` and seeks the right video elements synchronously inside the
   * dispatch, holding the seek open until the element has actually landed on the
   * frame (plus a re-dispatch when a video element only appears later).
   */
  barrier?: SeekBarrier;
  /**
   * Asset readiness gate. When supplied, preview mode holds an entry while a
   * video element or image is not drawable yet, so the monitor can repaint from
   * real pixels the moment the last asset lands instead of polling.
   */
  readiness?: ReadinessGate;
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
  assetId: string;
  video: HTMLVideoElement;
  seeking: boolean;
  lastSourceTime: number;
  /** Open barrier hold for this asset; the seek waits on it until the frame lands. */
  seekHold: { target: number; resolve: () => void } | null;
  /** Gate entry held while the element cannot be drawn yet. */
  readinessRelease: (() => void) | null;
}

interface PreviewImageState {
  kind: 'image';
  assetId: string;
  image: HTMLImageElement;
  /** Gate entry held while the image has not decoded. */
  readinessRelease: (() => void) | null;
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
  private readonly barrier: SeekBarrier | null;
  private readonly readiness: ReadinessGate | null;
  private project: Project | null = null;
  private readonly assets = new Map<string, MediaAsset>();
  private readonly exportStates = new Map<string, ExportState>();
  private readonly previewStates = new Map<string, PreviewState>();
  private disposed = false;

  constructor(options: MediaFrameSourceOptions = {}) {
    this.mode = options.mode ?? 'preview';
    this.cacheSize = Math.max(2, options.cacheSize ?? 6);
    this.previewSeekThreshold = Math.max(1 / 120, options.previewSeekThreshold ?? 0.2);
    this.barrier = options.barrier ?? null;
    this.readiness = options.readiness ?? null;
    // The listener is an arrow property so removeEventListener can drop exactly
    // this instance on dispose; nothing else about the source changes when a
    // barrier is absent (tests and export pass none).
    if (this.barrier) this.barrier.addEventListener(SEEK_EVENT, this.handleSeek);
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
    // Register the decode at its source: the exporter awaits the gate before it
    // captures, so a frame can never be read while this decode is in flight.
    return this.trackReadiness('video-frame', `${asset.id}:${key}`, promise);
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
    return state.kind === 'image'
      ? this.trackReadiness('image-decode', asset.id, state.bitmap)
      : null;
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
    if (this.barrier) this.barrier.removeEventListener(SEEK_EVENT, this.handleSeek);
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
      // A disposed source must not leave the host's gate or seek held open.
      this.disarmReadiness(state);
      if (state.kind === 'video') {
        this.releaseSeekHold(state);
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

  /**
   * Preview half of the seek barrier: map the timeline target through every
   * video clip visible at that time and seek its element. Called synchronously
   * inside the `mm-seek` dispatch so each hold is registered before the barrier
   * can decide the seek is over.
   */
  private readonly handleSeek = (dispatch: SeekDispatch): void => {
    if (this.disposed || this.mode !== 'preview' || !this.project) return;
    const seen = new Set<string>();
    for (const clip of clipsAtTime(this.project, dispatch.time)) {
      if (clip.kind !== 'video' || !clip.mediaId || seen.has(clip.mediaId)) continue;
      seen.add(clip.mediaId);
      const asset = this.assets.get(clip.mediaId);
      if (!asset) continue;
      const state = this.previewState(asset);
      if (!state || state.kind !== 'video') continue;
      this.seekPreviewVideo(state, sourceTimeForTimeline(clip, dispatch.time));
    }
  };

  /** Seek one preview element to a source time, holding the seek until it lands. */
  private seekPreviewVideo(state: PreviewVideoState, target: number): void {
    if (!this.barrier) return;
    const video = state.video;
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : target;
    const clamped = clamp(target, 0, duration);

    if (video.readyState < 1) {
      // Metadata is not in yet, so `currentTime` would be ignored. Hold the seek
      // open anyway; the loadedmetadata handler issues the real seek.
      this.armSeekHold(state, clamped);
      return;
    }
    if (Math.abs(video.currentTime - clamped) > this.previewSeekThreshold) {
      this.armSeekHold(state, clamped);
      this.previewSeek(state, clamped);
      return;
    }
    // Already at the requested time: an overlapping request has landed.
    this.releaseSeekHold(state);
  }

  /** Register the seek hold synchronously; must run inside the mm-seek dispatch. */
  private armSeekHold(state: PreviewVideoState, target: number): void {
    const barrier = this.barrier;
    if (!barrier) return;
    if (state.seekHold) {
      // A newer target arrived while the element was still landing. The hold is
      // named per asset, so it stays a single entry and now waits for the latest
      // target instead of releasing on the superseded frame.
      state.seekHold.target = target;
      return;
    }
    const done = new Promise<void>((resolve) => {
      state.seekHold = { target, resolve };
    });
    barrier.waitUntil({ name: `video-frame:${state.assetId}`, done });
  }

  private releaseSeekHold(state: PreviewVideoState): void {
    const hold = state.seekHold;
    if (!hold) return;
    state.seekHold = null;
    hold.resolve();
  }

  /** Release the hold once the element is actually showing the held target. */
  private settleSeekHoldIfLanded(state: PreviewVideoState): void {
    const hold = state.seekHold;
    if (!hold) return;
    if (Math.abs(state.video.currentTime - hold.target) > this.previewSeekThreshold) return;
    this.releaseSeekHold(state);
  }

  private armReadiness(state: PreviewState, kind: ReadinessKind, id: string): void {
    const gate = this.readiness;
    if (!gate || state.readinessRelease) return;
    state.readinessRelease = gate.begin(kind, id);
  }

  private disarmReadiness(state: PreviewState): void {
    const release = state.readinessRelease;
    if (!release) return;
    state.readinessRelease = null;
    release();
  }

  /**
   * Register async asset work with the host's readiness gate when one is wired.
   * Pass-through otherwise, so a source created without a gate (tests, headless
   * harness) behaves exactly as before.
   */
  private trackReadiness<T>(kind: ReadinessKind, id: string, work: Promise<T>): Promise<T> {
    return this.readiness ? this.readiness.track(kind, id, work) : work;
  }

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
      if (state.image.naturalWidth > 0) {
        this.disarmReadiness(state);
        return state.image;
      }
      // Not decoded yet: hold the monitor's readiness gate so it repaints from
      // real pixels when the image lands, instead of capturing the slate.
      this.armReadiness(state, 'image-decode', asset.id);
      return null;
    }

    const video = state.video;
    if (video.readyState < 2) {
      this.armReadiness(state, 'video-frame', asset.id);
      return null;
    }
    this.disarmReadiness(state);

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
        const state: PreviewImageState = {
          kind: 'image',
          assetId: asset.id,
          image,
          readinessRelease: null,
        };
        // Decode readiness is event-driven: the monitor repaints when the gate
        // goes idle, so there is no polling loop to add here.
        image.addEventListener('load', () => {
          const current = this.previewStates.get(asset.id);
          if (current?.kind === 'image') this.disarmReadiness(current);
        });
        image.addEventListener('error', () => {
          const current = this.previewStates.get(asset.id);
          if (current?.kind === 'image') this.disarmReadiness(current);
        });
        image.src = url;
        this.previewStates.set(asset.id, state);
        return state;
      }

      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.crossOrigin = 'anonymous';
      const state: PreviewVideoState = {
        kind: 'video',
        assetId: asset.id,
        video,
        seeking: false,
        lastSourceTime: -1,
        seekHold: null,
        readinessRelease: null,
      };
      video.addEventListener('seeked', () => {
        const current = this.previewStates.get(asset.id);
        if (current?.kind !== 'video') return;
        current.seeking = false;
        this.settleSeekHoldIfLanded(current);
        this.disarmReadiness(current);
      });
      video.addEventListener('loadeddata', () => {
        const current = this.previewStates.get(asset.id);
        if (current?.kind === 'video') this.disarmReadiness(current);
      });
      video.addEventListener('loadedmetadata', () => {
        const current = this.previewStates.get(asset.id);
        if (current?.kind !== 'video') return;
        current.seeking = false;
        // A hold armed while the element had no metadata can be honoured now.
        const hold = current.seekHold;
        if (hold) {
          if (Math.abs(current.video.currentTime - hold.target) <= this.previewSeekThreshold) {
            this.releaseSeekHold(current);
          } else {
            this.previewSeek(current, hold.target);
          }
        }
        // This element was created after its seek was dispatched. Re-fire the
        // current seek so the late source is not skipped by the barrier.
        void this.barrier?.sourceInjected(asset.id);
      });
      video.addEventListener('error', () => {
        const current = this.previewStates.get(asset.id);
        if (current?.kind !== 'video') return;
        current.seeking = false;
        // A source that cannot load must not hold the frame: the compositor
        // draws the missing-media slate instead.
        this.releaseSeekHold(current);
        this.disarmReadiness(current);
      });
      video.src = url;
      video.load();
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
