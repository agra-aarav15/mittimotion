/**
 * Mode 3 engine as a first-class motion template.
 *
 * A component clip carries its own small SVG document (`componentHtml`, an
 * unfortunate field name kept for schema compatibility). It is painted by the
 * deterministic subset rasterizer in `src/motion/svgCanvas.ts`, so it reaches
 * preview, thumbnails and the MP4 export through the exact same
 * `MotionDrawer` -> compositor path as every other template.
 *
 * Coordinates: the compositor has already translated the origin to the CENTRE of
 * the frame. This template undoes that translate and applies one uniform scale
 * from the author's design space to the real frame, so an SVG authored at
 * 1920x1080 lands pixel-correct at every preview quality and at 4K.
 */
import { CUSTOM_COMPONENT_TEMPLATE_ID, type MotionInstance } from '../../core/types';
import { designSpaceForSize } from '../codeSdk/sdk';
import { renderSvgDocument } from '../svgCanvas';
import type { MotionSize, MotionTemplate } from '../types';

/** True when a clip actually carries a drawable component payload. */
export function hasComponentPayload(instance: MotionInstance | undefined): boolean {
  const payload = instance?.componentHtml;
  return Boolean(payload && typeof payload.html === 'string' && payload.html.trim().length > 0);
}

export const customComponentSvg: MotionTemplate = {
  id: CUSTOM_COMPONENT_TEMPLATE_ID,
  name: 'Programmatic Scene (SVG Component)',
  category: 'overlay',
  description:
    'Vector scene authored as SVG by the AI Reel Studio or the Code Studio: logos, badges, diagrams, data art and vector transitions that rasterise deterministically in preview and export. Always carries its own componentHtml payload.',
  defaultDuration: 6,
  minDuration: 0.5,
  maxDuration: 600,
  params: [],
  draw(
    ctx: CanvasRenderingContext2D,
    instance: MotionInstance,
    localTime: number,
    duration: number,
    size: MotionSize,
  ): void {
    const payload = instance.componentHtml;
    if (!payload || !payload.html.trim()) return;

    const frameWidth = Number.isFinite(size.width) && size.width > 0 ? size.width : 1;
    const frameHeight = Number.isFinite(size.height) && size.height > 0 ? size.height : 1;
    const total = Number.isFinite(duration) && duration > 0 ? duration : 1;
    const time = Number.isFinite(localTime) ? Math.min(total, Math.max(0, localTime)) : 0;

    const authored = {
      width:
        Number.isFinite(payload.width) && (payload.width as number) > 0
          ? (payload.width as number)
          : designSpaceForSize({ width: frameWidth, height: frameHeight }).width,
      height:
        Number.isFinite(payload.height) && (payload.height as number) > 0
          ? (payload.height as number)
          : designSpaceForSize({ width: frameWidth, height: frameHeight }).height,
    };
    const scale = Math.min(frameWidth / authored.width, frameHeight / authored.height);

    ctx.save();
    try {
      // Undo the compositor's centre translate, then work in author space.
      ctx.translate(-frameWidth / 2, -frameHeight / 2);
      // Letterbox the author's frame inside the output frame.
      ctx.translate((frameWidth - authored.width * scale) / 2, (frameHeight - authored.height * scale) / 2);
      if (scale !== 1) ctx.scale(scale, scale);

      renderSvgDocument(ctx, payload.css ? `${payload.html}\n${payload.css}` : payload.html, {
        width: authored.width,
        height: authored.height,
        time,
        progress: total > 0 ? time / total : 0,
        params: instance.params ?? {},
      });
    } finally {
      ctx.restore();
    }
  },
};