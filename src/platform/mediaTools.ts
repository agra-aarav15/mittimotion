/**
 * Inert media-tools capability for shells that cannot spawn binaries.
 *
 * Web and Capacitor import this so `platform.mediaTools` is always present but
 * reports `canUseMediaTools: false`. Every method resolves a calm, explicit
 * result instead of throwing at import time, which keeps those builds free of
 * FFmpeg/yt-dlp code paths and lets the UI explain why the surface is off.
 */
import type {
  MediaToolBinary,
  MediaToolId,
  MediaToolProgress,
  MediaToolRunRequest,
  MediaToolRunResult,
  MediaToolsCapability,
  MediaToolsProbe,
} from './types';
import { MEDIA_TOOLS_UNAVAILABLE_REASON } from './types';

const TOOL_IDS: readonly MediaToolId[] = ['ffmpeg', 'ffprobe', 'yt-dlp'];

function missingBinary(id: MediaToolId): MediaToolBinary {
  return { id, state: 'missing', path: null, origin: null, version: null };
}

/** A probe that says nothing about encoders: every feature stays `unknown`. */
export function unavailableMediaToolsProbe(reason = MEDIA_TOOLS_UNAVAILABLE_REASON): MediaToolsProbe {
  return {
    checkedAt: Date.now(),
    ffmpeg: missingBinary('ffmpeg'),
    ffprobe: missingBinary('ffprobe'),
    ytDlp: missingBinary('yt-dlp'),
    features: {
      libx264: 'unknown',
      libx265: 'unknown',
      libsvtav1: 'unknown',
      nvenc: 'unknown',
      qsv: 'unknown',
      videotoolbox: 'unknown',
      subtitles: 'unknown',
      loudnorm: 'unknown',
      xfade: 'unknown',
      zscale: 'unknown',
    },
    featureMembers: {},
    hint: reason,
  };
}

function unsupportedResult(reason: string): MediaToolRunResult {
  return {
    ok: false,
    code: null,
    stdout: '',
    stderr: reason,
    timedOut: false,
    cancelled: false,
    durationMs: 0,
  };
}

/**
 * Build the unavailable capability. `status`/`probe` resolve (never throw) and
 * `run` resolves the same honest failure the CLI bridge uses, so callers can
 * render the reason without a try/catch around every call.
 */
export function createUnavailableMediaTools(reason = MEDIA_TOOLS_UNAVAILABLE_REASON): MediaToolsCapability {
  return {
    canUseMediaTools: false,
    reason,
    status: async () => unavailableMediaToolsProbe(reason),
    probe: async () => unavailableMediaToolsProbe(reason),
    run: async (_request: MediaToolRunRequest, _onProgress?: (progress: MediaToolProgress) => void) =>
      unsupportedResult(reason),
    cancel: async () => false,
    onProgress: () => () => undefined,
  };
}

/** True for the three tool ids the media bridge understands. */
export function isMediaToolId(value: unknown): value is MediaToolId {
  return typeof value === 'string' && (TOOL_IDS as readonly string[]).includes(value);
}