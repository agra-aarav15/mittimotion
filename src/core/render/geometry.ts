/**
 * Output-space geometry for the compositor and hit testing.
 *
 * The project settings define the authoring resolution (e.g. 1080x1920).
 * Preview and export can render at any size with the same aspect; transform
 * offsets and font sizes are scaled by `projectScale` so preview and export
 * match. Source frames are cover-fitted into the output frame.
 */
import type { FrameSize } from '../renderer';
import type { Clip, Project } from '../types';
import { mediaById } from '../project';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ClipGeometry {
  centreX: number;
  centreY: number;
  width: number;
  height: number;
  /** degrees */
  rotation: number;
}

/** Scale factor between authoring resolution and a render resolution. */
export function projectScale(project: Project, size: FrameSize): number {
  const settingsWidth = project.settings.width;
  if (!Number.isFinite(settingsWidth) || settingsWidth <= 0) return 1;
  const width = Number.isFinite(size.width) && size.width > 0 ? size.width : settingsWidth;
  return width / settingsWidth;
}

/** Size of a drawable source frame, without touching the DOM. */
export function getSourceSize(source: CanvasImageSource): FrameSize {
  const candidate = source as unknown as {
    videoWidth?: number;
    videoHeight?: number;
    naturalWidth?: number;
    naturalHeight?: number;
    displayWidth?: number;
    displayHeight?: number;
    width?: number;
    height?: number;
  };
  const width =
    candidate.videoWidth ?? candidate.naturalWidth ?? candidate.displayWidth ?? candidate.width ?? 0;
  const height =
    candidate.videoHeight ?? candidate.naturalHeight ?? candidate.displayHeight ?? candidate.height ?? 0;
  return {
    width: Number.isFinite(width) ? Number(width) : 0,
    height: Number.isFinite(height) ? Number(height) : 0,
  };
}

/** Media dimensions for a clip, when the asset metadata is known. */
export function mediaSizeForClip(project: Project, clip: Clip): FrameSize | undefined {
  if (!clip.mediaId) return undefined;
  const media = mediaById(project, clip.mediaId);
  if (!media) return undefined;
  const width = media.width ?? 0;
  const height = media.height ?? 0;
  if (width <= 0 || height <= 0) return undefined;
  return { width, height };
}

/** Cover-fit scale: fill the output frame, crop the overflow. */
export function coverScale(sourceWidth: number, sourceHeight: number, outWidth: number, outHeight: number): number {
  if (sourceWidth <= 0 || sourceHeight <= 0 || outWidth <= 0 || outHeight <= 0) return 1;
  return Math.max(outWidth / sourceWidth, outHeight / sourceHeight);
}

/**
 * Where a clip's content sits in the output frame.
 *
 * Media clips use their real source dimensions (cover fit); clips without
 * pixels (text, captions, shapes, motion) use the output frame itself as the
 * content box; their draw code applies its own layout.
 */
export function clipGeometry(
  clip: Clip,
  sourceSize: FrameSize | null,
  project: Project,
  size: FrameSize,
): ClipGeometry {
  const scale = projectScale(project, size);
  const centreX = size.width / 2 + clip.transform.x * scale;
  const centreY = size.height / 2 + clip.transform.y * scale;
  const hasSource =
    sourceSize !== null && sourceSize.width > 0 && sourceSize.height > 0 && clip.kind !== 'text' && clip.kind !== 'caption';
  if (hasSource && sourceSize) {
    const fit = coverScale(sourceSize.width, sourceSize.height, size.width, size.height);
    const contentScale = fit * clip.transform.scale;
    return {
      centreX,
      centreY,
      width: sourceSize.width * contentScale,
      height: sourceSize.height * contentScale,
      rotation: clip.transform.rotation,
    };
  }
  return {
    centreX,
    centreY,
    width: size.width * clip.transform.scale,
    height: size.height * clip.transform.scale,
    rotation: clip.transform.rotation,
  };
}

/** Is a point (output space) inside a transformed clip geometry? */
export function pointInClipGeometry(geometry: ClipGeometry, x: number, y: number): boolean {
  const radians = (geometry.rotation * Math.PI) / 180;
  const dx = x - geometry.centreX;
  const dy = y - geometry.centreY;
  // Rotate the point back into the clip's own axis-aligned space.
  const localX = dx * Math.cos(-radians) - dy * Math.sin(-radians);
  const localY = dx * Math.sin(-radians) + dy * Math.cos(-radians);
  return Math.abs(localX) <= geometry.width / 2 && Math.abs(localY) <= geometry.height / 2;
}

/** Axis-aligned bounds of a rotated geometry (used for mattes, not clipping). */
export function geometryBounds(geometry: ClipGeometry): Rect {
  const radians = (geometry.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const width = geometry.width * cos + geometry.height * sin;
  const height = geometry.width * sin + geometry.height * cos;
  return {
    x: geometry.centreX - width / 2,
    y: geometry.centreY - height / 2,
    width,
    height,
  };
}

/** Full-frame rect. */
export function frameRect(size: FrameSize): Rect {
  return { x: 0, y: 0, width: Math.max(0, size.width), height: Math.max(0, size.height) };
}

/** Intersect two rects; returns null when they do not overlap. */
export function intersectRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return { x, y, width: 0, height: 0 };
  return { x, y, width: right - x, height: bottom - y };
}
