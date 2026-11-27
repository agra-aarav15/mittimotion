/**
 * Preview-vs-export pixel parity for one motion clip (stretch acceptance).
 *
 * The compositor is shared, so "parity" here is really about the capture
 * ordering around it: the preview path waits on the seek barrier's holds and the
 * export path waits on the readiness gate before the synchronous compositor
 * reads the frame source. Both captures are compared to each other and to a
 * deliberately early capture (the stale frame the old code could take), so a
 * regression in the wiring changes pixels, not just control flow.
 */
import { describe, expect, it } from 'vitest';
import {
  CUSTOM_SCRIPT_TEMPLATE_ID,
  DEFAULT_CLIP,
  type Clip,
  type MotionInstance,
  type Project,
} from '@/core/types';
import { createDefaultProject } from '@/core/project';
import { renderFrame } from '@/core/render/compositor';
import type { FrameSize, FrameSource } from '@/core/renderer';
import { motionDrawer } from '@/motion/drawer';
import { PROGRAMMATIC_PRESETS } from '@/motion/presets/programmaticPresets';
import { TEST_MEDIA, TRACK_IDS } from '@/core/__tests__/testUtils';
import {
  PixelCanvasContext,
  TestFrame,
  countTransparent,
  hashPixels,
  installPixelScratchFactory,
  pixelDifference,
} from '@/core/__tests__/pixelCanvas';
import { SEEK_EVENT, createSeekBarrier } from '../seekBarrier';
import { createReadinessGate } from '../readiness';

const SIZE: FrameSize = { width: 192, height: 108 };
const TIME = 0.4;

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Frame source double whose decoded frame only exists once `markReady()` runs. */
class DeferredFrameSource implements FrameSource {
  private ready = false;
  constructor(private readonly frame: TestFrame) {}

  markReady(): void {
    this.ready = true;
  }

  getFrame(): CanvasImageSource | null {
    return this.ready ? (this.frame as unknown as CanvasImageSource) : null;
  }
}

function projectWithMotionAndVideo(): Project {
  const preset = PROGRAMMATIC_PRESETS[0];
  const partial = preset.build();
  const instance: MotionInstance = {
    templateId: partial.templateId ?? CUSTOM_SCRIPT_TEMPLATE_ID,
    params: partial.params ?? {},
    in: partial.in ?? 'easeOut',
    out: partial.out ?? 'easeIn',
    ...(partial.scriptModule ? { scriptModule: partial.scriptModule } : {}),
    ...(partial.sceneSpec ? { sceneSpec: partial.sceneSpec } : {}),
  };
  const project = createDefaultProject('Parity');
  project.media = [{ ...TEST_MEDIA }];
  const videoClip: Clip = {
    ...DEFAULT_CLIP,
    id: 'clip-parity-video',
    // Inset above the motion clip so both sources contribute pixels: the motion
    // presets paint a full-bleed background, which would hide a frame beneath.
    trackId: TRACK_IDS.overlay,
    kind: 'video',
    mediaId: TEST_MEDIA.id,
    start: 0,
    duration: 6,
    transform: { x: 24, y: -6, scale: 0.42, rotation: 0 },
  };
  const motionClip: Clip = {
    ...DEFAULT_CLIP,
    id: 'clip-parity-motion',
    trackId: TRACK_IDS.video,
    kind: 'motion',
    motion: instance,
    start: 0,
    duration: preset.durationSec,
  };
  project.clips = [videoClip, motionClip];
  return project;
}

function render(project: Project, source: FrameSource): PixelCanvasContext {
  const ctx = new PixelCanvasContext(SIZE.width, SIZE.height);
  renderFrame(ctx as unknown as CanvasRenderingContext2D, {
    project,
    time: TIME,
    size: SIZE,
    source,
    motion: motionDrawer,
    showGuides: false,
  });
  return ctx;
}

/** Preview path: the seek barrier holds the frame until the decoded source lands. */
async function capturePreview(project: Project, source: DeferredFrameSource): Promise<PixelCanvasContext> {
  const barrier = createSeekBarrier({ deterministic: true });
  const frameLanded = deferred();
  barrier.addEventListener(SEEK_EVENT, () => {
    barrier.waitUntil({ name: `video-frame:${TEST_MEDIA.id}`, done: frameLanded.promise });
  });

  const seek = barrier.requestSeek(TIME);
  // The monitor paints immediately, while the source is still empty. That frame
  // is the slate; the repaint after the seek completes is the captured one.
  render(project, source);

  source.markReady();
  frameLanded.resolve();
  await seek;
  barrier.dispose();
  return render(project, source);
}

/** Export path: the readiness gate is awaited before the synchronous capture. */
async function captureExport(project: Project, source: DeferredFrameSource): Promise<PixelCanvasContext> {
  const gate = createReadinessGate();
  const decode = deferred();
  gate.track('video-frame', TEST_MEDIA.id, decode.promise);

  let captured: PixelCanvasContext | null = null;
  const capture = gate.whenReady().then(() => {
    captured = render(project, source);
  });

  source.markReady();
  decode.resolve();
  await capture;
  if (!captured) throw new Error('export capture never ran');
  return captured;
}

describe('preview and export captures agree on pixels', () => {
  it('renders the same motion-clip frame through the seek barrier and the readiness gate', async () => {
    const teardown = installPixelScratchFactory();
    try {
      const project = projectWithMotionAndVideo();
      const frame = new TestFrame(1920, 1080, ['#2b6cb0', '#c05621']);

      const preview = await capturePreview(project, new DeferredFrameSource(frame));
      const exported = await captureExport(project, new DeferredFrameSource(frame));

      // Tolerance-based parity: same compositor, same ready source, so this is
      // mean absolute channel difference well under one level per channel.
      expect(pixelDifference(preview, exported)).toBeLessThanOrEqual(0.5);
      expect(hashPixels(preview)).toBe(hashPixels(exported));

      // The wait is load-bearing: a capture taken before the source lands (the
      // old bug) is visibly different from the ready frame.
      const stale = render(project, new DeferredFrameSource(frame));
      expect(pixelDifference(stale, preview)).toBeGreaterThan(1);
      expect(countTransparent(preview)).toBeLessThan(SIZE.width * SIZE.height);
    } finally {
      teardown();
    }
  }, 120_000);
});