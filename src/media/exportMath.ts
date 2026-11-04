/**
 * Pure export math shared by the exporter, tests and UI estimates.
 *
 * No DOM, no mediabunny imports: this module must be unit-testable in plain Node
 * and importable from anywhere (including the verifier's headless scripts).
 */

import type { ExportPreset } from './types';

/** Clamp helper kept local so this module has no dependencies at all. */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Timeline duration of a project: the end of the last clip.
 * Returns 0 for an empty project.
 */
export function timelineDuration(clips: ReadonlyArray<{ start: number; duration: number }>): number {
  let end = 0;
  for (const clip of clips) {
    const clipEnd = clip.start + Math.max(0, clip.duration);
    if (Number.isFinite(clipEnd) && clipEnd > end) end = clipEnd;
  }
  return end;
}

/**
 * Number of output frames for a duration at a frame rate.
 * A 10.0 s / 30 fps project is 300 frames; half-open interval [0, frames).
 */
export function frameCountFor(duration: number, fps: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return Math.round(duration * fps);
}

/** Presentation time in seconds of frame `index` at `fps`. */
export function timeForFrame(index: number, fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return index / fps;
}

/** Frame index whose presentation time is closest to `time` (clamped to `[0, frames)`). */
export function frameForTime(time: number, fps: number, frames: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return clamp(Math.floor(time * fps + 1e-9), 0, Math.max(0, frames - 1));
}

/** Duration actually covered by `frames` output frames at `fps`. */
export function encodedDurationFor(frames: number, fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return frames / fps;
}

/**
 * Estimated video bitrate in bits per second for a preset.
 * `bitrateKbps === 0` means "auto": pick a resolution-aware default that
 * roughly matches what a good H.264 encode needs at 30 fps.
 */
export function videoBitrateForPreset(preset: ExportPreset): number {
  const kbps = preset.bitrateKbps > 0 ? preset.bitrateKbps : autoBitrateKbps(preset.width, preset.height);
  return Math.round(kbps * 1000);
}

/** Resolution-aware auto bitrate (kbps), conservative and player-safe. */
export function autoBitrateKbps(width: number, height: number): number {
  const pixels = Math.max(1, Math.round(width) * Math.round(height));
  // ~0.08 bits per pixel per frame at 30 fps, clamped to a sane band.
  const kbps = (pixels * 0.08 * 30) / 1000;
  return clamp(Math.round(kbps), 2_000, 60_000);
}

/** Rough encoded size estimate in bytes (video + audio + container overhead). */
export function estimateBytes(opts: {
  duration: number;
  videoBitrate: number;
  audioBitrate?: number;
  containerOverhead?: number;
}): number {
  const audio = opts.audioBitrate ?? 0;
  const overhead = opts.containerOverhead ?? 0.02;
  return Math.round((opts.duration * (opts.videoBitrate + audio)) / 8 * (1 + overhead));
}

export interface PresetIssue {
  field: 'width' | 'height' | 'fps' | 'bitrateKbps' | 'format' | 'id' | 'label';
  message: string;
}

const REQUIRED_PRESET_FIELDS: ReadonlyArray<keyof ExportPreset> = ['id', 'label', 'width', 'height', 'fps', 'bitrateKbps', 'format'];

/**
 * Validates an export preset against what the export pipeline can actually encode.
 * Returns an empty array when the preset is usable. Deliberately strict: H.264
 * needs even dimensions, and zero/NaN anything is a user-visible failure otherwise.
 */
export function validatePreset(preset: Partial<ExportPreset>): PresetIssue[] {
  const issues: PresetIssue[] = [];
  for (const field of REQUIRED_PRESET_FIELDS) {
    if (preset[field] === undefined || preset[field] === null) {
      issues.push({ field: field as PresetIssue['field'], message: `${field} is required` });
    }
  }
  if (issues.length > 0) return issues;

  const { width = 0, height = 0, fps = 0, bitrateKbps = 0, format } = preset;

  if (!Number.isInteger(width) || width < 64) {
    issues.push({ field: 'width', message: 'width must be an integer >= 64' });
  } else if (width % 2 !== 0) {
    issues.push({ field: 'width', message: 'width must be even for H.264 (yuv420p)' });
  }
  if (!Number.isInteger(height) || height < 64) {
    issues.push({ field: 'height', message: 'height must be an integer >= 64' });
  } else if (height % 2 !== 0) {
    issues.push({ field: 'height', message: 'height must be even for H.264 (yuv420p)' });
  }
  if (!Number.isFinite(fps) || fps <= 0 || fps > 120) {
    issues.push({ field: 'fps', message: 'fps must be within (0, 120]' });
  }
  if (!Number.isFinite(bitrateKbps) || bitrateKbps < 0) {
    issues.push({ field: 'bitrateKbps', message: 'bitrateKbps must be >= 0 (0 = auto)' });
  }
  if (format !== 'mp4' && format !== 'webm') {
    issues.push({ field: 'format', message: "format must be 'mp4' or 'webm'" });
  }
  return issues;
}

/** Highest-resolution "vertical 4K" style presets are desktop-only in the UI. */
export function isDesktopOnlyPreset(preset: Pick<ExportPreset, 'width' | 'height'>): boolean {
  return preset.width * preset.height > 1920 * 1080 * 2;
}

/** Suggested output file extension (without dot) for a format. */
export function extensionFor(format: ExportPreset['format']): string {
  return format === 'webm' ? 'webm' : 'mp4';
}

/** MIME type for a finished export. */
export function mimeFor(format: ExportPreset['format']): string {
  return format === 'webm' ? 'video/webm' : 'video/mp4';
}

/**
 * Formats a user-facing progress label. Pure so it can be unit tested and
 * reused by the UI without importing the exporter.
 */
export function progressLabel(stage: string, progress: number): string {
  const pct = Math.round(clamp(progress, 0, 1) * 100);
  switch (stage) {
    case 'prepare':
      return `Preparing \u00b7 ${pct}%`;
    case 'audio':
      return `Mixing audio \u00b7 ${pct}%`;
    case 'video':
      return `Encoding video \u00b7 ${pct}%`;
    case 'mux':
      return `Muxing \u00b7 ${pct}%`;
    case 'saving':
      return `Saving \u00b7 ${pct}%`;
    case 'done':
      return 'Done';
    case 'cancelled':
      return 'Cancelled';
    case 'error':
      return 'Failed';
    default:
      return `${pct}%`;
  }
}
