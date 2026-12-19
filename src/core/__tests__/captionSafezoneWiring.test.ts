import { describe, expect, it } from 'vitest';
import {
  CAPTION_SIDE_PADDING_PX,
  captionSafeArea,
} from '../../ai/captions/safezone';
import { captionSafePlatformForFrame, drawCaptionClip } from '../render/captions';
import { createClip, createDefaultProject } from '../project';
import { DEFAULT_CAPTION_STYLE } from '../types';
import type { FrameSize } from '../renderer';
import type { Clip, Project } from '../types';
import { FakeCanvasContext, expectClose } from './testUtils';

function projectFor(width: number, height: number): Project {
  const project = createDefaultProject('Caption safe zone');
  project.settings.width = width;
  project.settings.height = height;
  return project;
}

function captionClip(text = 'ship it fast', stylePatch = {}): Clip {
  return createClip({
    id: 'clip-cap',
    trackId: 'caption',
    kind: 'caption',
    start: 0,
    duration: 5,
    caption: {
      style: { ...DEFAULT_CAPTION_STYLE, ...stylePatch },
      cues: [{ start: 1, end: 2.5, text }],
    },
  });
}

function draw(
  project: Project,
  size: FrameSize,
  clip: Clip,
  time = 1.5,
): { rect: { x: number; y: number; width: number; height: number }; ctx: FakeCanvasContext } {
  const ctx = new FakeCanvasContext();
  const rects = drawCaptionClip(ctx.asCtx(), clip, time, project, size);
  expect(rects).toHaveLength(1);
  return { rect: rects[0], ctx };
}

const VERTICAL_9_16: FrameSize = { width: 1080, height: 1920 };
const LANDSCAPE_16_9: FrameSize = { width: 1920, height: 1080 };
const PORTRAIT_4_5: FrameSize = { width: 1080, height: 1350 };

describe('canvas to platform family', () => {
  it('maps vertical canvases onto the short-form families', () => {
    expect(captionSafePlatformForFrame(VERTICAL_9_16)).toBe('shorts');
    expect(captionSafePlatformForFrame(PORTRAIT_4_5)).toBe('reels');
    // 3:4 has no dedicated chrome table; it is still portrait short-form.
    expect(captionSafePlatformForFrame({ width: 1080, height: 1440 })).toBe('shorts');
  });

  it('leaves landscape and square canvases without platform chrome', () => {
    expect(captionSafePlatformForFrame(LANDSCAPE_16_9)).toBeNull();
    expect(captionSafePlatformForFrame({ width: 1080, height: 1080 })).toBeNull();
  });
});

describe('caption rects stay inside platform chrome', () => {
  it('keeps a 9:16 caption inside the Shorts safe area', () => {
    const project = projectFor(VERTICAL_9_16.width, VERTICAL_9_16.height);
    const { rect } = draw(project, VERTICAL_9_16, captionClip());
    const safe = captionSafeArea(VERTICAL_9_16, 'shorts');

    expect(safe).toEqual({ x: 0, y: 140, width: 940, height: 1400 });
    expect(rect.x).toBeGreaterThanOrEqual(safe.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual(safe.x + safe.width);
    expect(rect.y).toBeGreaterThanOrEqual(safe.y);
    expect(rect.y + rect.height).toBeLessThanOrEqual(safe.y + safe.height);

    // The band sits above the bottom chrome; the pre-safe-zone layout put this
    // block at y 1454, which is under the bottom UI.
    expect(rect.y).toBeLessThan(1454);
    // Centre on the frame, not on the asymmetric safe rect: the right action
    // rail makes the safe rect's centre ~70 px left of the canvas centre.
    expectClose(rect.x, VERTICAL_9_16.width / 2 - 422.4 / 2);
    expectClose(rect.x + rect.width / 2, VERTICAL_9_16.width / 2);
    expectClose(rect.width, 422.4);
    expectClose(rect.y, 1092.08);
  });

  it('keeps a 4:5 caption on the frame centre too', () => {
    const project = projectFor(PORTRAIT_4_5.width, PORTRAIT_4_5.height);
    const { rect } = draw(project, PORTRAIT_4_5, captionClip());
    expectClose(rect.x + rect.width / 2, PORTRAIT_4_5.width / 2);
  });

  it('keeps a 4:5 caption inside the Reels safe area', () => {
    const project = projectFor(PORTRAIT_4_5.width, PORTRAIT_4_5.height);
    const { rect } = draw(project, PORTRAIT_4_5, captionClip());
    const safe = captionSafeArea(PORTRAIT_4_5, 'reels');

    expect(safe).toEqual({ x: 0, y: 220, width: 950, height: 710 });
    expect(rect.x).toBeGreaterThanOrEqual(safe.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual(safe.x + safe.width);
    expect(rect.y).toBeGreaterThanOrEqual(safe.y);
    expect(rect.y + rect.height).toBeLessThanOrEqual(safe.y + safe.height);
    expect(rect.y).toBeLessThan(988);
  });

  it('wraps a long 9:16 line without reaching the right action rail', () => {
    const project = projectFor(VERTICAL_9_16.width, VERTICAL_9_16.height);
    const longest = 'we walk until the light goes and then we stop and watch it fade';
    const { rect } = draw(project, VERTICAL_9_16, captionClip(longest));
    const safe = captionSafeArea(VERTICAL_9_16, 'shorts');

    expect(rect.width).toBeLessThanOrEqual(safe.width - CAPTION_SIDE_PADDING_PX * 2);
    expect(rect.x + rect.width).toBeLessThanOrEqual(safe.x + safe.width);
    // A block this wide cannot sit on the frame centre without crossing the
    // right action rail, so it is frame-centred and then clamped to the safe
    // rect. Legibility wins over alignment in exactly this one case.
    const frameCentredLeft = VERTICAL_9_16.width / 2 - rect.width / 2;
    const clampedLeft = Math.min(frameCentredLeft, safe.x + safe.width - rect.width);
    expectClose(rect.x, clampedLeft);
    expect(rect.x).toBeLessThanOrEqual(frameCentredLeft);
  });

  it('keeps a top-positioned 9:16 caption below the top chrome', () => {
    const project = projectFor(VERTICAL_9_16.width, VERTICAL_9_16.height);
    const { rect } = draw(project, VERTICAL_9_16, captionClip('ship it fast', { positionY: 0.1 }));
    const safe = captionSafeArea(VERTICAL_9_16, 'shorts');
    expect(rect.y).toBeGreaterThanOrEqual(safe.y);
    expect(rect.y + rect.height).toBeLessThanOrEqual(safe.y + safe.height);
  });

  it('treats the safe band as a floor: a mid-height positionY still wins above it', () => {
    const project = projectFor(VERTICAL_9_16.width, VERTICAL_9_16.height);
    const defaultDraw = draw(project, VERTICAL_9_16, captionClip());
    const midHeight = draw(project, VERTICAL_9_16, captionClip('ship it fast', { positionY: 0.6 }));

    expect(midHeight.rect.y).toBeLessThan(defaultDraw.rect.y);
    const safe = captionSafeArea(VERTICAL_9_16, 'shorts');
    expect(midHeight.rect.y).toBeGreaterThanOrEqual(safe.y);

    // positionY 0.99 would fall under the bottom UI; the band holds it up.
    const low = draw(project, VERTICAL_9_16, captionClip('ship it fast', { positionY: 0.99 }));
    expectClose(low.rect.y, defaultDraw.rect.y);
    expect(low.rect.y + low.rect.height).toBeLessThanOrEqual(safe.y + safe.height);
  });
});

describe('16:9 output is untouched', () => {
  it('keeps the exact pre-safe-zone rect on a landscape canvas', () => {
    // Captured from drawCaptionClip before the safe-zone wiring; this guards the
    // promise that existing 16:9 projects render pixel-identically.
    const project = projectFor(LANDSCAPE_16_9.width, LANDSCAPE_16_9.height);
    const { rect } = draw(project, LANDSCAPE_16_9, captionClip());

    expectClose(rect.x, 748.8);
    expectClose(rect.y, 768.2239999999999);
    expectClose(rect.width, 422.4);
    expectClose(rect.height, 113.91999999999999);
  });

  it('keeps the classic frame-relative placement on a square canvas', () => {
    const size: FrameSize = { width: 1080, height: 1080 };
    const project = projectFor(size.width, size.height);
    const { rect } = draw(project, size, captionClip());
    // Same formula as before: margin 6%, anchor at positionY, centred on frame.
    const margin = size.height * 0.06;
    const blockHeight = rect.height;
    const anchor = margin + (size.height - margin * 2) * DEFAULT_CAPTION_STYLE.positionY;
    expectClose(rect.y, anchor - blockHeight);
    expectClose(rect.x, size.width / 2 - rect.width / 2);
  });
});