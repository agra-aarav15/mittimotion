/**
 * Shared preview helpers for the catalog browsers.
 *
 * Every preview is drawn for real: titles use the catalog's own font metrics,
 * effects and looks call the renderer's own grade/effect functions on a small
 * scratch layer. There is no fake thumbnail asset anywhere in here.
 *
 * Siblings: `catalogTitleArt.ts` (title plates) and `catalogShapes.tsx`
 * (element and layout diagrams).
 */
import { useEffect, useRef } from 'react';
import type { EffectInstance } from '@/core/types';
import { applyEffects } from '@/core/render/effects';
import { findEffect } from '@/core/catalog/effects';
import { applyGrade } from '@/core/render/grade';
import { clamp } from '@/core/util';

/** Logical preview size. 16:9 at the same ratio the output frame uses. */
export const PREVIEW_W = 160;
export const PREVIEW_H = 90;

/** Reference output width the pixel-based effect parameters are authored for. */
const REFERENCE_FRAME_W = 1920;

/** Backing-store multiplier so previews stay crisp on a dense display. */
const RESOLUTION = 2;

export type PreviewDrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

/** Device pixel ratio, clamped: previews are small, 2x is plenty. */
export function previewPixelRatio(): number {
  if (typeof window === 'undefined') return RESOLUTION;
  const ratio = window.devicePixelRatio || 1;
  return clamp(ratio, 1, RESOLUTION);
}

/**
 * Renders `draw` into a canvas at a fixed 16:9 backing store. The draw function
 * receives pixel-space width/height, so callers never touch devicePixelRatio.
 */
export function usePreviewCanvas(draw: PreviewDrawFn, deps: readonly unknown[]) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ratio = previewPixelRatio();
    canvas.width = Math.round(PREVIEW_W * ratio);
    canvas.height = Math.round(PREVIEW_H * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    try {
      draw(ctx, canvas.width, canvas.height);
    } catch {
      // A preview must never take the panel down; a blank plate stays honest
      // when the pixel path is unavailable (no 2D context, no pixel access).
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/** Role labels for catalog family ids (`lower-third` -> `Lower third`). */
export function familyLabel(family: string): string {
  const spaced = family.replace(/-/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function matchesQuery(haystacks: Array<string | undefined>, query: string): boolean {
  if (!query) return true;
  const lower = query.toLowerCase();
  for (const hay of haystacks) {
    if (hay && hay.toLowerCase().includes(lower)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// shared preview scenes
// ---------------------------------------------------------------------------

/** A neutral 16:9 scene: sky, ground and a soft sun. */
export function drawSceneBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
  sky.addColorStop(0, '#16212c');
  sky.addColorStop(1, '#31435a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const ground = ctx.createLinearGradient(0, h * 0.62, 0, h);
  ground.addColorStop(0, '#2b2a26');
  ground.addColorStop(1, '#15151a');
  ctx.fillStyle = ground;
  ctx.fillRect(0, h * 0.62, w, h * 0.38);
}

/** A skin-tone subject and a swatch, so colour changes read as colour changes. */
export function drawSkin(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const glow = ctx.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, h * 0.72);
  glow.addColorStop(0, 'rgba(242, 196, 150, 0.5)');
  glow.addColorStop(1, 'rgba(242, 196, 150, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#d9a273';
  ctx.beginPath();
  ctx.arc(w * 0.46, h * 0.52, h * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#b47a4e';
  ctx.beginPath();
  ctx.arc(w * 0.6, h * 0.66, h * 0.16, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f2f0ea';
  ctx.fillRect(w * 0.76, h * 0.16, w * 0.1, h * 0.12);
  ctx.fillStyle = '#e07a4f';
  ctx.fillRect(w * 0.76, h * 0.34, w * 0.1, h * 0.12);
}

export function drawPreviewScene(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  drawSceneBackdrop(ctx, w, h);
  drawSkin(ctx, w, h);
}

// ---------------------------------------------------------------------------
// effect previews
// ---------------------------------------------------------------------------

/** Params measured in pixels: they must follow the preview, not the output. */
const PIXEL_PARAMS = new Set(['radius', 'size', 'block', 'dotSize', 'spacing', 'offset', 'strength']);

/** Rescale the catalog's pixel-based params from output space to preview space. */
function scaledParams(
  effect: { defaultAmount: number; params: Array<{ key: string; min: number; max: number; default: number }> },
): Record<string, number> {
  const scale = PREVIEW_W / REFERENCE_FRAME_W;
  const params: Record<string, number> = {};
  for (const param of effect.params) {
    params[param.key] = PIXEL_PARAMS.has(param.key)
      ? clamp(param.default * scale, param.min, param.max)
      : param.default;
  }
  return params;
}

/**
 * Draws the shared scene, then applies the catalog effect through the
 * renderer's own `applyEffects`. When the effect stack cannot run (no pixel
 * access on this canvas) the un-effected scene is what remains, which is still
 * an honest preview of the source frame.
 */
export function drawEffectPreview(ctx: CanvasRenderingContext2D, w: number, h: number, effectId: string): void {
  drawPreviewScene(ctx, w, h);
  const instance: EffectInstance = {
    id: `preview-${effectId}`,
    effectId: effectId as EffectInstance['effectId'],
    enabled: true,
    amount: 0.7,
  };
  try {
    const library = findEffect(effectId);
    instance.amount = library?.defaultAmount ?? 0.7;
    instance.params = library ? scaledParams(library) : undefined;
    applyEffects(ctx as never, w, h, [instance], 0.4, { seedKey: `catalog-preview-${effectId}` });
  } catch {
    // The scene above stays as the fallback plate for this tile.
  }
}

// ---------------------------------------------------------------------------
// look previews
// ---------------------------------------------------------------------------

/** Applies a look's grade to the shared scene through the renderer's `applyGrade`. */
export function drawLookPreview(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  grade: Parameters<typeof applyGrade>[3],
): void {
  drawPreviewScene(ctx, w, h);
  try {
    applyGrade(ctx as never, w, h, grade, { seedKey: 'catalog-look-preview', timeSec: 0.4 });
  } catch {
    // Scene without the grade; the tile still shows the plate the grade acts on.
  }
}
