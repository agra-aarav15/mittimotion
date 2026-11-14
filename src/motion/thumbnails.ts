/**
 * Motion template thumbnails for the Motion studio UI.
 *
 * Rendering needs a 2D canvas. The templates themselves stay pure — this
 * module only creates a canvas (or an injected factory for tests/offscreen
 * use), draws one representative frame and returns a PNG data URL.
 *
 * Typical UI use:
 *   const dataUrl = renderThumbnailDataUrl('lower-third');
 *   // or, to fill a library grid once:
 *   const all = renderAllThumbnails();
 */
import type { MotionInstance } from '../core/types';
import type { EaseName, MotionTemplate, MotionSize } from './types';
import { clamp } from './anim';
import { getMotionTemplate, motionRegistry, type MotionTemplateRegistry } from './registry';
import { validateMotionInstance } from './validate';
import { paramDefaults, DEFAULT_EASE_IN, DEFAULT_EASE_OUT } from './values';

/** Default thumbnail size (16:9, matches the studio gallery). */
export const THUMBNAIL_SIZE: MotionSize = { width: 320, height: 180 };

/** Default studio background (design token --bg, the warm studio base). */
export const THUMBNAIL_BACKGROUND = '#12100e';

export interface ThumbnailOptions {
  width?: number;
  height?: number;
  /** seconds; defaults to the middle of the clip */
  time?: number;
  duration?: number;
  /** param overrides merged over the template defaults */
  params?: Record<string, string | number | boolean>;
  in?: EaseName;
  out?: EaseName;
  /** null disables the background fill */
  background?: string | null;
  canvasFactory?: ThumbnailCanvasFactory;
}

export interface ThumbnailSpec {
  template: MotionTemplate;
  instance: MotionInstance;
  width: number;
  height: number;
  duration: number;
  time: number;
  background: string | null;
}

/** Minimal canvas surface used by the thumbnail renderer. */
export interface ThumbnailCanvas {
  ctx: CanvasRenderingContext2D;
  toDataURL: (type?: string) => string;
}

export type ThumbnailCanvasFactory = (width: number, height: number) => ThumbnailCanvas;

type RegistryLike = Pick<MotionTemplateRegistry, 'list' | 'get' | 'has'>;

function defaultCanvasFactory(width: number, height: number): ThumbnailCanvas {
  if (typeof document === 'undefined') {
    throw new Error(
      'Motion thumbnails need a browser canvas: document is not available in this environment. ' +
        'Pass options.canvasFactory with an OffscreenCanvas-backed factory.',
    );
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context is unavailable; cannot render motion thumbnails.');
  return {
    ctx,
    toDataURL: (type = 'image/png') => canvas.toDataURL(type),
  };
}

/**
 * Resolve the representative frame for a template: template defaults plus any
 * overrides, validated (so thumbnails never draw garbage), sampled at the
 * middle of the clip. Throws for unknown template ids — a missing thumbnail is
 * a programming error, not a silent blank tile.
 */
export function getThumbnailSpec(
  templateId: string,
  options: ThumbnailOptions = {},
  registry: RegistryLike = motionRegistry,
): ThumbnailSpec {
  const template = registry.get(templateId);
  if (!template) {
    throw new Error(
      `Unknown motion template "${templateId}"; cannot render a thumbnail. Use motionRegistry.list() for valid ids.`,
    );
  }
  const width = Math.max(16, Math.round(options.width ?? THUMBNAIL_SIZE.width));
  const height = Math.max(16, Math.round(options.height ?? THUMBNAIL_SIZE.height));
  const duration = clamp(
    Number.isFinite(options.duration) ? (options.duration as number) : template.defaultDuration,
    template.minDuration,
    template.maxDuration,
  );
  const base: MotionInstance = {
    templateId: template.id,
    params: paramDefaults(template.params),
    in: options.in ?? DEFAULT_EASE_IN,
    out: options.out ?? DEFAULT_EASE_OUT,
  };
  const merged: MotionInstance = {
    ...base,
    params: { ...base.params, ...(options.params ?? {}) },
    in: options.in ?? base.in,
    out: options.out ?? base.out,
  };
  const repaired = validateMotionInstance(merged, { registry }).instance;
  const time = clamp(
    Number.isFinite(options.time) ? (options.time as number) : duration * 0.5,
    0,
    duration,
  );
  return {
    template,
    instance: repaired,
    width,
    height,
    duration,
    time,
    background: options.background === undefined ? THUMBNAIL_BACKGROUND : options.background,
  };
}

function paintThumbnail(ctx: CanvasRenderingContext2D, spec: ThumbnailSpec): void {
  ctx.save();
  ctx.setTransform?.(1, 0, 0, 1, 0, 0);
  ctx.clearRect?.(0, 0, spec.width, spec.height);
  if (spec.background) {
    ctx.fillStyle = spec.background;
    ctx.fillRect(0, 0, spec.width, spec.height);
  }
  spec.template.draw(ctx, spec.instance, spec.time, spec.duration, {
    width: spec.width,
    height: spec.height,
  });
  ctx.restore();
}

/**
 * Draw a thumbnail into an existing context. Returns the spec that was drawn so
 * the caller can label it (template name/category) in a grid.
 */
export function drawThumbnail(
  ctx: CanvasRenderingContext2D,
  templateId: string,
  options: ThumbnailOptions = {},
): ThumbnailSpec {
  const spec = getThumbnailSpec(templateId, options);
  paintThumbnail(ctx, spec);
  return spec;
}

/** Render one template thumbnail as a PNG data URL. Browser-only unless a factory is passed. */
export function renderThumbnailDataUrl(
  templateId: string,
  options: ThumbnailOptions = {},
): string {
  const spec = getThumbnailSpec(templateId, options);
  const factory = options.canvasFactory ?? defaultCanvasFactory;
  const canvas = factory(spec.width, spec.height);
  paintThumbnail(canvas.ctx, spec);
  return canvas.toDataURL('image/png');
}

/** Render every registered template thumbnail, keyed by template id. */
export function renderAllThumbnails(
  options: ThumbnailOptions = {},
  registry: RegistryLike = motionRegistry,
): Record<string, string> {
  const thumbnails: Record<string, string> = {};
  for (const template of registry.list()) {
    thumbnails[template.id] = renderThumbnailDataUrl(template.id, options);
  }
  return thumbnails;
}

/** Convenience: template name/category for gallery tile labels. */
export function getThumbnailLabel(templateId: string): { name: string; category: string } | undefined {
  const template = getMotionTemplate(templateId);
  return template ? { name: template.name, category: template.category } : undefined;
}
