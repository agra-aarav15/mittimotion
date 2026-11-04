/**
 * Playback clock.
 *
 * Owns the transport time for the preview. Time only moves while playing and
 * comes from a monotonic clock (no Date.now jumps). The frame scheduler is
 * injectable so unit tests — and later the audio engine — can drive it
 * deterministically instead of relying on requestAnimationFrame.
 */
import type { PlaybackClock as PlaybackClockContract } from './renderer';
import { clamp, EPSILON } from './util';

export interface PlaybackClockOptions {
  /** current timeline length in seconds (0 = empty) */
  duration?: () => number;
  /** project frame rate, used by frame stepping */
  fps?: () => number;
  /** monotonic milliseconds source */
  now?: () => number;
  /** request one frame callback; returns a cancellation id */
  requestFrame?: (callback: (nowMs: number) => void) => number;
  cancelFrame?: (id: number) => void;
  /** fires on every time/playing change (including play/pause/seek) */
  onChange?: (time: number, playing: boolean) => void;
  /** restart at 0 when the end is reached instead of stopping */
  loop?: boolean;
}

type ClockListener = (time: number, playing: boolean) => void;

function defaultNow(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  if (perf && typeof perf.now === 'function') return perf.now();
  return Date.now();
}

interface FrameScheduler {
  request: (callback: (nowMs: number) => void) => number;
  cancel: (id: number) => void;
}

function defaultScheduler(): FrameScheduler {
  const g = globalThis as {
    requestAnimationFrame?: (cb: (nowMs: number) => void) => number;
    cancelAnimationFrame?: (id: number) => void;
    setTimeout?: (cb: () => void, ms: number) => number;
    clearTimeout?: (id: number) => void;
  };
  if (typeof g.requestAnimationFrame === 'function') {
    return {
      request: (callback) => g.requestAnimationFrame!(callback),
      cancel: (id) => g.cancelAnimationFrame?.(id),
    };
  }
  // Node / tests without rAF: still functional, just not display-synced.
  return {
    request: (callback) => g.setTimeout!(() => callback(defaultNow()), 16) as unknown as number,
    cancel: (id) => g.clearTimeout?.(id as unknown as number),
  };
}

export class PlaybackClockImpl implements PlaybackClockContract {
  private timeValue = 0;
  private playingValue = false;
  private anchorTime = 0;
  private anchorWall = 0;
  private frameId: number | null = null;
  private readonly listeners = new Set<ClockListener>();
  private disposed = false;

  private readonly duration: () => number;
  private readonly fps: () => number;
  private readonly now: () => number;
  private readonly scheduler: FrameScheduler;
  private readonly onChange?: (time: number, playing: boolean) => void;
  private readonly loop: boolean;

  constructor(options: PlaybackClockOptions = {}) {
    this.duration = options.duration ?? (() => Number.POSITIVE_INFINITY);
    this.fps = options.fps ?? (() => 30);
    this.now = options.now ?? defaultNow;
    this.onChange = options.onChange;
    this.loop = options.loop ?? false;
    const fallback = defaultScheduler();
    this.scheduler = {
      request: options.requestFrame ?? fallback.request,
      cancel: options.cancelFrame ?? fallback.cancel,
    };
  }

  /** Current timeline time: live while playing, stored value otherwise. */
  get time(): number {
    if (!this.playingValue) return this.timeValue;
    return this.clampTime(this.anchorTime + (this.now() - this.anchorWall) / 1000);
  }

  get playing(): boolean {
    return this.playingValue;
  }

  play(): void {
    if (this.disposed || this.playingValue) return;
    const duration = this.safeDuration();
    if (duration <= EPSILON) {
      this.timeValue = 0;
      this.emit();
      return;
    }
    // Pressing play at the end restarts from the top.
    if (this.timeValue >= duration - EPSILON) this.timeValue = 0;
    this.playingValue = true;
    this.anchorTime = this.timeValue;
    this.anchorWall = this.now();
    this.schedule();
    this.emit();
  }

  pause(): void {
    if (!this.playingValue) return;
    this.timeValue = this.time;
    this.playingValue = false;
    this.cancel();
    this.emit();
  }

  seek(time: number): void {
    if (this.disposed) return;
    this.timeValue = this.clampTime(time);
    if (this.playingValue) {
      this.anchorTime = this.timeValue;
      this.anchorWall = this.now();
    }
    this.emit();
  }

  /** Step by whole frames; positive = forward. */
  stepFrames(frames: number): void {
    if (!Number.isFinite(frames) || frames === 0) return;
    const fps = Math.max(1, this.fps());
    const currentFrame = Math.round(this.time * fps);
    this.seek((currentFrame + Math.trunc(frames)) / fps);
  }

  subscribe(listener: ClockListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancel();
    this.playingValue = false;
    this.listeners.clear();
  }

  private tick = (): void => {
    this.frameId = null;
    if (!this.playingValue || this.disposed) return;
    const duration = this.safeDuration();
    const elapsed = (this.now() - this.anchorWall) / 1000;
    const next = this.anchorTime + elapsed;
    if (duration > 0 && next >= duration - EPSILON) {
      if (this.loop) {
        this.timeValue = 0;
        this.anchorTime = 0;
        this.anchorWall = this.now();
        this.emit();
        this.schedule();
        return;
      }
      this.timeValue = duration;
      this.playingValue = false;
      this.emit();
      return;
    }
    this.timeValue = next;
    this.emit();
    this.schedule();
  };

  private schedule(): void {
    if (this.frameId !== null || this.disposed) return;
    this.frameId = this.scheduler.request(this.tick);
  }

  private cancel(): void {
    if (this.frameId === null) return;
    this.scheduler.cancel(this.frameId);
    this.frameId = null;
  }

  private emit(): void {
    const time = this.time;
    this.onChange?.(time, this.playingValue);
    for (const listener of [...this.listeners]) listener(time, this.playingValue);
  }

  private safeDuration(): number {
    const value = this.duration();
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  private clampTime(time: number): number {
    if (!Number.isFinite(time)) return 0;
    const duration = this.safeDuration();
    if (duration <= 0) return Math.max(0, time);
    return clamp(time, 0, duration);
  }
}

/** Convenience factory: the renderer contract type is all callers need. */
export function createPlaybackClock(options: PlaybackClockOptions = {}): PlaybackClockContract {
  return new PlaybackClockImpl(options);
}

/** Snap a time to the nearest frame boundary. */
export function snapToFrame(time: number, fps: number): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  if (!Number.isFinite(time)) return 0;
  return Math.round(time * safeFps) / safeFps;
}

/** Frame index at a time (useful for export loops). */
export function timeToFrame(time: number, fps: number): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  return Math.max(0, Math.round(time * safeFps));
}

/** Start time of a frame index. */
export function frameToTime(frame: number, fps: number): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  return Math.max(0, Math.round(frame)) / safeFps;
}
