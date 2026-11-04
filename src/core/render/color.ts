/**
 * Colour adjustment helpers.
 *
 * The only colour effect the compositor applies is the standard Canvas2D
 * filter chain; keeping the string construction here means preview and export
 * produce identical filters.
 */
import { resolveNumericProp } from '../keyframes';
import type { Clip } from '../types';
import { clamp } from '../util';

function filterValue(value: number): string {
  // Trim long float tails so the filter string is stable.
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded);
}

/**
 * Build a `ctx.filter` string for a clip at a clip-local time.
 * Returns 'none' when every channel is neutral (avoids needless filters).
 */
export function colorFilterFor(clip: Clip, localTime: number): string {
  const brightness = clamp(resolveNumericProp(clip, 'brightness', localTime, clip.color?.brightness ?? 1), 0, 3);
  const contrast = clamp(resolveNumericProp(clip, 'contrast', localTime, clip.color?.contrast ?? 1), 0, 3);
  const saturation = clamp(resolveNumericProp(clip, 'saturation', localTime, clip.color?.saturation ?? 1), 0, 3);
  const neutral =
    Math.abs(brightness - 1) < 1e-4 && Math.abs(contrast - 1) < 1e-4 && Math.abs(saturation - 1) < 1e-4;
  if (neutral) return 'none';
  return `brightness(${filterValue(brightness)}) contrast(${filterValue(contrast)}) saturate(${filterValue(
    saturation,
  )})`;
}

/** Fade multiplier for the clip's own fadeIn/fadeOut at a local time. */
export function fadeFactorFor(clip: Clip, localTime: number): number {
  let factor = 1;
  if (clip.fadeIn > 0) factor *= Math.min(1, Math.max(0, localTime / clip.fadeIn));
  if (clip.fadeOut > 0) {
    const remaining = clip.duration - localTime;
    factor *= Math.min(1, Math.max(0, remaining / clip.fadeOut));
  }
  return Math.min(1, Math.max(0, factor));
}
