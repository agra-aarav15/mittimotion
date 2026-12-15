/**
 * Shared test fixtures: project builders, a recording fake canvas context and
 * fake FrameSource / MotionDrawer implementations. Not a test file itself.
 */
import { expect } from 'vitest';
import type { FrameSize, FrameSource, MotionDrawer } from '../renderer';
import type { Clip, MediaAsset, Project } from '../types';
import { createClip, createDefaultProject } from '../project';
import { DEFAULT_TRACKS } from '../types';

export const TEST_MEDIA: MediaAsset = {
  id: 'media-video',
  kind: 'video',
  name: 'Fixture clip',
  fileName: 'fixture.mp4',
  duration: 12,
  width: 1920,
  height: 1080,
  fps: 30,
  hasAudio: true,
  importedAt: 1_700_000_000_000,
};

export const TEST_IMAGE: MediaAsset = {
  id: 'media-image',
  kind: 'image',
  name: 'Fixture still',
  fileName: 'still.png',
  duration: 0,
  width: 1080,
  height: 1080,
  importedAt: 1_700_000_000_000,
};

/** Standard 1080x1920 project with one 6s video clip on the video track. */
export function buildTestProject(): Project {
  const project = createDefaultProject('Test project');
  project.media = [{ ...TEST_MEDIA }];
  project.clips = [
    createClip({
      id: 'clip-base',
      trackId: 'video',
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 0,
      duration: 6,
    }),
  ];
  return project;
}

/** A project with tracks only (no clips) for insert-style tests. */
export function emptyTestProject(): Project {
  const project = createDefaultProject('Empty test project');
  project.media = [{ ...TEST_MEDIA }];
  project.clips = [];
  return project;
}

/** Add a clip directly (bypassing command guards) for renderer fixtures. */
export function withClip(project: Project, input: Parameters<typeof createClip>[0]): Project {
  return { ...project, clips: [...project.clips, createClip(input)] };
}

export const DEFAULT_FRAME: FrameSize = { width: 1080, height: 1920 };

// ---------------------------------------------------------------------------
// fake canvas
// ---------------------------------------------------------------------------

export interface OpState {
  globalAlpha: number;
  filter: string;
  fillStyle: unknown;
  strokeStyle: unknown;
  font: string;
}

export interface OpRecord {
  op: string;
  args: unknown[];
  state: OpState;
}

/**
 * Records every canvas call. `measureText` uses a deterministic 0.5em per
 * character metric so text layout is stable in tests.
 */
export class FakeCanvasContext {
  ops: OpRecord[] = [];

  globalAlpha = 1;
  filter = 'none';
  fillStyle: unknown = '#000000';
  strokeStyle: unknown = '#ffffff';
  lineWidth = 1;
  font = '10px sans-serif';
  textAlign = 'start';
  textBaseline = 'alphabetic';
  letterSpacing = '0px';
  shadowColor = 'rgba(0, 0, 0, 0)';
  shadowBlur = 0;
  shadowOffsetX = 0;
  shadowOffsetY = 0;

  private snapshot(): OpState {
    return {
      globalAlpha: this.globalAlpha,
      filter: this.filter,
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      font: this.font,
    };
  }

  private record(op: string, args: unknown[] = []): void {
    this.ops.push({ op, args, state: this.snapshot() });
  }

  save(): void {
    this.record('save');
  }
  restore(): void {
    this.record('restore');
  }
  setTransform(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0): void {
    this.record('setTransform', [a, b, c, d, e, f]);
  }
  translate(x: number, y: number): void {
    this.record('translate', [x, y]);
  }
  rotate(radians: number): void {
    this.record('rotate', [radians]);
  }
  scale(x: number, y: number): void {
    this.record('scale', [x, y]);
  }
  beginPath(): void {
    this.record('beginPath');
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.record('rect', [x, y, w, h]);
  }
  clip(): void {
    this.record('clip');
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.record('fillRect', [x, y, w, h]);
  }
  strokeRect(x: number, y: number, w: number, h: number): void {
    this.record('strokeRect', [x, y, w, h]);
  }
  moveTo(x: number, y: number): void {
    this.record('moveTo', [x, y]);
  }
  lineTo(x: number, y: number): void {
    this.record('lineTo', [x, y]);
  }
  stroke(): void {
    this.record('stroke');
  }
  drawImage(image: CanvasImageSource, x: number, y: number, w?: number, h?: number): void {
    this.record('drawImage', [image, x, y, w, h]);
  }
  fillText(text: string, x: number, y: number): void {
    this.record('fillText', [text, x, y]);
  }
  measureText(text: string): { width: number } {
    const sizeMatch = /(\d+(?:\.\d+)?)px/.exec(this.font);
    const size = sizeMatch ? Number.parseFloat(sizeMatch[1]) : 10;
    return { width: text.length * size * 0.5 };
  }

  asCtx(): CanvasRenderingContext2D {
    return this as unknown as CanvasRenderingContext2D;
  }

  opsOfType(op: string): OpRecord[] {
    return this.ops.filter((record) => record.op === op);
  }

  firstOpIndex(op: string): number {
    return this.ops.findIndex((record) => record.op === op);
  }
}

// ---------------------------------------------------------------------------
// fake frame source + motion drawer
// ---------------------------------------------------------------------------

export type FakeDrawable = CanvasImageSource & { width?: number; height?: number };

export const TEST_FRAME = { width: 1920, height: 1080 } as unknown as FakeDrawable;

export class RecordingFrameSource implements FrameSource {
  frame: CanvasImageSource | null;
  calls: Array<{ clipId: string; sourceTime: number }> = [];

  constructor(frame: CanvasImageSource | null = TEST_FRAME) {
    this.frame = frame;
  }

  getFrame(clip: Clip, sourceTime: number): CanvasImageSource | null {
    this.calls.push({ clipId: clip.id, sourceTime });
    return this.frame;
  }
}

/**
 * FrameSource that hands out a different frame per clip id, so pixel tests can
 * give A a red frame and B a blue one.
 */
export class FramesByClip implements FrameSource {
  calls: Array<{ clipId: string; sourceTime: number }> = [];
  readonly frames: Record<string, CanvasImageSource>;

  constructor(frames: Record<string, CanvasImageSource>, private readonly fallback: CanvasImageSource | null = null) {
    this.frames = frames;
  }

  getFrame(clip: Clip, sourceTime: number): CanvasImageSource | null {
    this.calls.push({ clipId: clip.id, sourceTime });
    return this.frames[clip.id] ?? this.fallback;
  }
}

export class RecordingMotionDrawer implements MotionDrawer {
  calls: Array<{ templateId: string; localTime: number; media?: CanvasImageSource | null }> = [];

  has(): boolean {
    return true;
  }

  draw(
    _ctx: CanvasRenderingContext2D,
    instance: { templateId: string },
    localTime: number,
    _size: FrameSize,
    _duration?: number,
    media?: CanvasImageSource | null,
  ): void {
    this.calls.push({ templateId: instance.templateId, localTime, media });
  }
}

// ---------------------------------------------------------------------------
// misc helpers
// ---------------------------------------------------------------------------

/** Track ids are fixed in DEFAULT_TRACKS, use them directly in fixtures. */
export const TRACK_IDS = {
  caption: DEFAULT_TRACKS.find((track) => track.kind === 'caption')!.id,
  overlay: DEFAULT_TRACKS.find((track) => track.kind === 'overlay')!.id,
  video: DEFAULT_TRACKS.find((track) => track.kind === 'video')!.id,
  audio: DEFAULT_TRACKS.find((track) => track.kind === 'audio')!.id,
};

export function expectClose(actual: number, expected: number, precision = 4): void {
  expect(Math.abs(actual - expected)).toBeLessThan(10 ** -precision);
}
