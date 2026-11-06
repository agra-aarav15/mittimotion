/**
 * Deterministic Canvas2D compositor.
 *
 * `render(ctx, input)` is a pure function of the project and time: same input
 * means same pixels. It reads nothing from the DOM except the frames supplied
 * by the injected FrameSource, so preview (video elements) and export
 * (WebCodecs frames) share exactly this code path.
 *
 * Layer order is the timeline row order, bottom-to-top: video, overlay,
 * text/shape/motion, captions. Audio clips are not drawn.
 */
import { clipsAtTime, DEFAULT_TEXT_STYLE, trackById } from '../project';
import { resolveNumericProp } from '../keyframes';
import { clipTransitionEffect } from '../transitions';
import type { FrameRenderer, FrameSize, RenderInput } from '../renderer';
import type { Clip, Project } from '../types';
import { clamp, clamp01 } from '../util';
import { captionBounds, drawCaptionClip } from './captions';
import { colorFilterFor, fadeFactorFor } from './color';
import {
  clipGeometry,
  frameRect,
  geometryBounds,
  getSourceSize,
  projectScale,
  type Rect,
} from './geometry';
import { drawSafeZones } from './guides';
import { drawTextClip } from './text';

const TRANSPARENT_THRESHOLD = 0.001;

function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export class CanvasFrameRenderer implements FrameRenderer {
  /** Clips visible at a time, bottom-to-top (contract method). */
  activeClips(project: Project, time: number): Clip[] {
    return clipsAtTime(project, time);
  }

  render(ctx: CanvasRenderingContext2D, input: RenderInput): void {
    const { project, time, size } = input;
    const width = size.width;
    const height = size.height;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    if (!Number.isFinite(time)) return;

    ctx.fillStyle = project.settings.background || '#000000';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.filter = 'none';

      for (const clip of this.activeClips(project, time)) {
        const track = trackById(project, clip.trackId);
        if (!track || track.hidden) continue;
        if (clip.kind === 'audio') continue;
        this.drawClip(ctx, clip, input);
      }

      if (input.showGuides) drawSafeZones(ctx, size);
    } finally {
      ctx.restore();
    }
  }

  /** Draw one clip with its fades, transitions, colour and opacity. */
  private drawClip(ctx: CanvasRenderingContext2D, clip: Clip, input: RenderInput): void {
    const { project, size, time } = input;
    const localTime = clamp(time - clip.start, 0, clip.duration);
    const effect = clipTransitionEffect(clip, time, size);
    const fade = fadeFactorFor(clip, localTime);
    const opacity =
      clamp01(resolveNumericProp(clip, 'opacity', localTime, clip.opacity)) * fade * effect.alpha;

    if (opacity <= TRANSPARENT_THRESHOLD && effect.matteAlpha <= TRANSPARENT_THRESHOLD) return;

    ctx.save();
    try {
      if (effect.rect) {
        ctx.beginPath();
        ctx.rect(effect.rect.x, effect.rect.y, effect.rect.width, effect.rect.height);
        ctx.clip();
      }
      // Transition slide/zoom happens around the frame centre for every kind.
      if (effect.scale !== 1 || effect.offsetX !== 0 || effect.offsetY !== 0) {
        const centreX = size.width / 2;
        const centreY = size.height / 2;
        ctx.translate(centreX + effect.offsetX, centreY + effect.offsetY);
        ctx.scale(effect.scale, effect.scale);
        ctx.translate(-centreX, -centreY);
      }
      ctx.globalAlpha = clamp01(opacity);

      let bounds: Rect | null = null;
      switch (clip.kind) {
        case 'video':
        case 'image':
          bounds = this.drawMediaClip(ctx, clip, input, localTime);
          break;
        case 'text':
          bounds = drawTextClip(ctx, clip, localTime, project, size);
          break;
        case 'caption':
          bounds = captionBounds(drawCaptionClip(ctx, clip, time, project, size));
          break;
        case 'motion':
          bounds = this.drawMotionClip(ctx, clip, input, localTime);
          break;
        case 'shape':
          bounds = this.drawShapeClip(ctx, clip, project, size);
          break;
        case 'audio':
          break;
      }

      // 'dip' transitions paint the project background over the clip itself.
      if (effect.matteAlpha > TRANSPARENT_THRESHOLD) {
        const matte = bounds ?? frameRect(size);
        ctx.filter = 'none';
        ctx.globalAlpha = clamp01(effect.matteAlpha);
        ctx.fillStyle = project.settings.background || '#000000';
        ctx.fillRect(matte.x, matte.y, matte.width, matte.height);
      }
    } finally {
      ctx.restore();
    }
  }

  /** Cover-fit a decoded frame into the frame, with transform + colour filter. */
  private drawMediaClip(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    input: RenderInput,
    localTime: number,
  ): Rect | null {
    const source = input.source;
    const sourceTime = clip.in + localTime * clip.speed;
    const frame = source.getFrame(clip, sourceTime, input.size);
    if (!frame) return null;

    const sourceSize = getSourceSize(frame);
    const geometry = clipGeometry(
      clip,
      sourceSize.width > 0 && sourceSize.height > 0 ? sourceSize : null,
      input.project,
      input.size,
    );

    ctx.save();
    try {
      const filter = colorFilterFor(clip, localTime);
      if (filter !== 'none') ctx.filter = filter;
      ctx.translate(geometry.centreX, geometry.centreY);
      if (geometry.rotation !== 0) ctx.rotate(degreesToRadians(geometry.rotation));
      ctx.drawImage(frame, -geometry.width / 2, -geometry.height / 2, geometry.width, geometry.height);
    } finally {
      ctx.restore();
    }
    return geometryBounds(geometry);
  }

  /** Shape clips: the contract has no shape geometry yet, so draw a marked block. */
  private drawShapeClip(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    project: Project,
    size: FrameSize,
  ): Rect {
    const scale = projectScale(project, size);
    const width = Math.max(1, size.width * 0.4) * Math.abs(clip.transform.scale);
    const height = Math.max(1, size.height * 0.22) * Math.abs(clip.transform.scale);
    const centreX = size.width / 2 + clip.transform.x * scale;
    const centreY = size.height / 2 + clip.transform.y * scale;

    ctx.save();
    try {
      ctx.translate(centreX, centreY);
      if (clip.transform.rotation !== 0) ctx.rotate(degreesToRadians(clip.transform.rotation));
      ctx.fillStyle = clip.text?.background ?? '#f2f0ea';
      ctx.fillRect(-width / 2, -height / 2, width, height);
      ctx.strokeStyle = clip.text?.color ?? 'rgba(8, 8, 8, 0.9)';
      ctx.lineWidth = Math.max(1, size.width / 1080);
      ctx.strokeRect(-width / 2, -height / 2, width, height);
    } finally {
      ctx.restore();
    }
    return { x: centreX - width / 2, y: centreY - height / 2, width, height };
  }

  /** Motion clips draw through the injected MotionDrawer (src/motion). */
  private drawMotionClip(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    input: RenderInput,
    localTime: number,
  ): Rect | null {
    const instance = clip.motion;
    if (!instance) return null;
    if (!input.motion.has(instance.templateId)) return null;
    const scale = projectScale(input.project, input.size);
    ctx.save();
    try {
      ctx.translate(
        input.size.width / 2 + clip.transform.x * scale,
        input.size.height / 2 + clip.transform.y * scale,
      );
      if (clip.transform.rotation !== 0) ctx.rotate(degreesToRadians(clip.transform.rotation));
      if (clip.transform.scale !== 1) ctx.scale(clip.transform.scale, clip.transform.scale);
      input.motion.draw(ctx, instance, localTime, input.size, clip.duration);
    } finally {
      ctx.restore();
    }
    return frameRect(input.size);
  }
}

export function createFrameRenderer(): FrameRenderer {
  return new CanvasFrameRenderer();
}

/** Shared stateless renderer: safe for React components to call directly. */
export const defaultFrameRenderer: FrameRenderer = createFrameRenderer();

/** Convenience: render one frame with the shared renderer. */
export function renderFrame(ctx: CanvasRenderingContext2D, input: RenderInput): void {
  defaultFrameRenderer.render(ctx, input);
}

/** Re-exported so UI code can draw the same guides over a paused canvas. */
export { drawSafeZones } from './guides';
export { getSourceSize, projectScale } from './geometry';
export { drawTextClip } from './text';
export { drawCaptionClip } from './captions';

/** Text defaults are useful to the inspector when creating a text clip. */
export { DEFAULT_TEXT_STYLE };

/** Utility kept for callers that need to union visual bounds. */
export { unionRect as unionVisualBounds };
