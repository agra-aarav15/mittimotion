/**
 * Renderer contract. The compositor is a pure function of (project, time).
 * Preview and export call the same code path so what you see is what you get.
 */
import type { Clip, MotionInstance, Project } from './types';

export interface FrameSize {
  width: number;
  height: number;
}

/** Supplies decoded source frames to the compositor. */
export interface FrameSource {
  /**
   * Return a drawable for the clip's current source time.
   * Return null when the frame is not ready yet (the compositor draws black
   * or the previous frame).
   */
  getFrame(clip: Clip, sourceTime: number, target: FrameSize): CanvasImageSource | null;
  /** Optional: preload/decode ahead of the playhead. */
  prefetch?(clip: Clip, sourceTime: number): void;
}

/** Injected motion-graphics renderer (implemented by src/motion). */
export interface MotionWord {
  start: number;
  word: string;
}

export interface MotionDrawer {
  draw(
    ctx: CanvasRenderingContext2D,
    instance: MotionInstance,
    localTime: number,
    size: FrameSize,
    /** owning clip duration, so templates can time their in/out animation */
    duration?: number,
    /** decoded source frame a template may draw (split-screen card); optional */
    media?: CanvasImageSource | null,
    /** transcript word timings for word-anchored template cues; optional */
    words?: readonly MotionWord[],
  ): void;
  has(templateId: string): boolean;
}

export interface RenderInput {
  project: Project;
  /** timeline time in seconds */
  time: number;
  size: FrameSize;
  source: FrameSource;
  motion: MotionDrawer;
  /** show title-safe / action-safe guides */
  showGuides?: boolean;
}

export interface FrameRenderer {
  render(ctx: CanvasRenderingContext2D, input: RenderInput): void;
  /** clips visible at a timeline time, sorted bottom-to-top */
  activeClips(project: Project, time: number): Clip[];
}

export interface PlaybackClock {
  readonly time: number;
  readonly playing: boolean;
  play(): void;
  pause(): void;
  seek(time: number): void;
  /** move by whole frames at the project fps (negative = backwards) */
  stepFrames(frames: number): void;
  subscribe(listener: (time: number, playing: boolean) => void): () => void;
  dispose(): void;
}

export interface AudioMixSource {
  /** gain for a clip at timeline time (handles fades and keyframes) */
  gainForClip(clip: Clip, time: number): number;
}
