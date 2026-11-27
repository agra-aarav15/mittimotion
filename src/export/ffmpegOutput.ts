/**
 * FFmpeg render option: the pure half of "should the FFmpeg pass be offered, and
 * where does its file go?".
 *
 * Everything here is a pure function of its arguments — no DOM, no spawning, no
 * filesystem — so the three-state capability rules and the temp-file policy can
 * be asserted in plain Node. The Electron bridge in electron/main.mjs mirrors
 * {@link tempSiblingPath} for the same target; keep the two in step.
 *
 * The cancelled-export policy lives here too: every FFmpeg job writes to a
 * `.mittimotion-part-<id>` file *beside* the destination and only a successful
 * run renames it onto the destination. A cancelled or failed job therefore
 * leaves the user's folder exactly as it was.
 */
import type {
  MediaToolFeature,
  MediaToolState,
  MediaToolsProbe,
} from '../platform/types';
import type { Project } from '../core/types';
import type { ExportPreset } from '../media/types';
import type { CaptionCue } from '../core/types';
import { formatSrt } from '../core/render/captions';
import {
  LOUDNESS_PRESETS,
  selectVideoEncoder,
  type EncoderChoice,
  type LoudnessPresetId,
} from './ffmpegJobs';
import { presetExtension, presetIsAudioOnly } from './presetConfig';

// ---------------------------------------------------------------------------
// Option resolution (available / missing / unknown)
// ---------------------------------------------------------------------------

export type FfmpegRenderDisabledReason =
  | 'no-desktop-bridge'
  | 'container-mismatch'
  | 'binary-missing'
  | 'binary-unverified'
  | 'no-video-encoder'
  | 'hardware-unverified'
  | 'loudnorm-missing'
  | 'loudnorm-unverified'
  | 'subtitles-missing'
  | 'subtitles-unverified'
  | 'no-subtitles';

export interface FfmpegRenderRequest {
  /** Video in the FFmpeg pass: the user picked "FFmpeg" over the built-in encoder. */
  enabled: boolean;
  /** loudnorm preset id, or null for "leave the mix alone". */
  loudness: LoudnessPresetId | null;
  /** Burn the project's caption track into the picture. */
  burnSubtitles: boolean;
}

export interface FfmpegRenderOption {
  /** The request the job builders should use; `null` when the option is off. */
  request: FfmpegRenderRequest | null;
  /** Encoder the capability record proved; drives the UI label. */
  encoder: EncoderChoice;
  /** One honest line when the option cannot run; empty when it can. */
  disabledReason: string;
  disabledCode: FfmpegRenderDisabledReason | null;
}

export interface ResolveFfmpegOptionInput {
  /** `platform.mediaTools`, or undefined on a shell with no bridge. */
  mediaTools?: { canUseMediaTools: boolean } | null;
  /** Capability record; `null` means "not probed", which is `unknown`, never `missing`. */
  probe: MediaToolsProbe | null;
  /** The chosen preset: decides the container the pass can honestly produce. */
  preset: Pick<ExportPreset, 'container' | 'videoCodec'>;
  request: FfmpegRenderRequest;
  /** False for audio-only presets: no video/subtitle filters are offered there. */
  hasVideo: boolean;
  /** True when the project has at least one usable caption cue. */
  hasSubtitles: boolean;
}

const STATE_WORDS: Record<MediaToolState, string> = {
  available: 'available',
  missing: 'missing',
  unknown: 'not confirmed',
};

function featureState(probe: MediaToolsProbe | null, feature: MediaToolFeature): MediaToolState {
  return probe?.features?.[feature] ?? 'unknown';
}

function featureMembers(probe: MediaToolsProbe | null, feature: MediaToolFeature): string[] | undefined {
  return probe?.featureMembers?.[feature];
}

/** True when at least one concrete name proved the grouped feature. */
function familyProven(probe: MediaToolsProbe | null, feature: MediaToolFeature): boolean {
  if (featureState(probe, feature) !== 'available') return false;
  const members = featureMembers(probe, feature);
  return Array.isArray(members) && members.length > 0;
}

/** Turn an unresolved toggle into a sentence that does not overstate the probe. */
function toggleReason(label: string, state: MediaToolState, nextStep: string): string {
  if (state === 'missing') {
    return `${label} is missing from this FFmpeg build. Install a full build, then run the probe in Settings.`;
  }
  return `${label} support is ${STATE_WORDS.unknown} in this FFmpeg build. Run the probe in Settings. ${nextStep}`;
}

/**
 * Decide whether the FFmpeg pass can run, pick its encoder, and explain a refusal.
 *
 * `unknown` is deliberately treated as "cannot promise": an export the tooling
 * cannot verify would fail after minutes of rendering. The reason string says
 * which state was seen, so the UI never claims FFmpeg is absent when it merely
 * failed to answer.
 */
export function resolveFfmpegRenderOption(input: ResolveFfmpegOptionInput): FfmpegRenderOption {
  const request: FfmpegRenderRequest = {
    enabled: input.request.enabled,
    loudness: input.request.loudness,
    burnSubtitles: input.hasVideo ? input.request.burnSubtitles : false,
  };
  const disabled = (code: FfmpegRenderDisabledReason, disabledReason: string): FfmpegRenderOption => ({
    request: null,
    // Audio-only presets carry no video encoder; the choice is only used as a label.
    encoder: selectVideoEncoder(input.probe, input.hasVideo ? { codec: 'h264' } : { mode: 'software' }),
    disabledReason,
    disabledCode: code,
  });

  if (!input.mediaTools?.canUseMediaTools) {
    return disabled(
      'no-desktop-bridge',
      'The FFmpeg pass needs the desktop build; this shell cannot run local binaries.',
    );
  }

  // The pass rewrites the master into an MP4-family container. A WebM preset would
  // need a codec pair this build has not probed, so the built-in encoder stays the
  // only honest choice there instead of a half-promised conversion.
  const container = presetExtension(input.preset);
  if (container !== 'mp4' && container !== 'm4a') {
    return disabled(
      'container-mismatch',
      'The FFmpeg pass finishes MP4 and M4A exports. Pick one of those presets, or render with the built-in encoder.',
    );
  }

  const probe = input.probe;
  const ffmpegState = probe?.ffmpeg?.state ?? 'unknown';
  if (ffmpegState === 'missing') {
    return disabled(
      'binary-missing',
      probe?.hint?.trim() || 'FFmpeg was not found. Install it and add its bin folder to PATH, then run the probe in Settings.',
    );
  }
  if (ffmpegState !== 'available') {
    return disabled(
      'binary-unverified',
      probe?.ffmpeg?.note?.trim() ||
        'FFmpeg was found, but it did not answer the version check. Run the probe in Settings.',
    );
  }

  // An encoder is chosen from the capability record: proven hardware first, and
  // libx264 otherwise. Audio-only presets never touch a video encoder, so they
  // skip this gate entirely.
  const encoder = selectVideoEncoder(probe, input.hasVideo ? { codec: 'h264' } : { mode: 'software' });
  if (input.hasVideo) {
    const hardwareProven =
      familyProven(probe, 'nvenc') ||
      familyProven(probe, 'qsv') ||
      familyProven(probe, 'videotoolbox');
    const anyEncoderProven = familyProven(probe, 'libx264') || hardwareProven;
    const anyEncoderMissing =
      featureState(probe, 'libx264') === 'missing' && !hardwareProven;
    if (anyEncoderMissing) {
      return disabled(
        'no-video-encoder',
        'This FFmpeg build has no usable H.264 encoder. Install a full FFmpeg build and run the probe again.',
      );
    }
    if (!anyEncoderProven) {
      return disabled(
        'hardware-unverified',
        'Encoder support is not confirmed in this FFmpeg build. Run the probe in Settings, or use the built-in encoder.',
      );
    }
  }

  if (request.loudness) {
    const state = featureState(probe, 'loudnorm');
    if (state !== 'available') {
      return disabled(
        state === 'missing' ? 'loudnorm-missing' : 'loudnorm-unverified',
        toggleReason('loudnorm', state, 'Or turn the normalisation toggle off.'),
      );
    }
  }

  if (request.burnSubtitles) {
    if (!input.hasSubtitles) {
      return disabled(
        'no-subtitles',
        'This project has no caption cues yet. Add captions, or turn the subtitle burn-in off.',
      );
    }
    const state = featureState(probe, 'subtitles');
    if (state !== 'available') {
      return disabled(
        state === 'missing' ? 'subtitles-missing' : 'subtitles-unverified',
        toggleReason('subtitle rendering (libass)', state, 'Or turn the subtitle burn-in off.'),
      );
    }
  }

  return { request, encoder, disabledReason: '', disabledCode: null };
}

// ---------------------------------------------------------------------------
// Output paths
// ---------------------------------------------------------------------------

/**
 * The three filesystem steps the export flow needs beyond `saveExport`.
 *
 * Desktop-only and duck-typed (`getExportOutputOps`) because src/platform/types.ts
 * is the frozen Lead-owned contract: web and Android simply do not have it, and
 * the FFmpeg option is inert there anyway.
 */
export interface ExportOutputOps {
  /** Native save dialog + authorization of the session temp sibling beside it. */
  chooseOutputPath(defaultName: string, token: string): Promise<{ path: string; tempPath: string } | null>;
  /** Rename the finished temp file onto the destination. */
  commitOutput(path: string, tempPath: string, token: string): Promise<void>;
  /** Delete a temp file after a cancel/failure. `false` means it was not there. */
  discardOutput(tempPath: string): Promise<boolean>;
  /** Raw bytes to an authorized app path (the intermediate render and the SRT). */
  writeBytes(path: string, bytes: ArrayBuffer): Promise<boolean>;
  /** UTF-8 text to an authorized app path (the burn-in SRT). */
  writeText(path: string, text: string): Promise<boolean>;
}

/** Narrow a platform bridge to the desktop export ops without widening the contract. */
export function getExportOutputOps(bridge: unknown): ExportOutputOps | null {
  const candidate = bridge as Partial<ExportOutputOps> | null | undefined;
  if (!candidate) return null;
  for (const method of ['chooseOutputPath', 'commitOutput', 'discardOutput', 'writeBytes', 'writeText'] as const) {
    if (typeof candidate[method] !== 'function') return null;
  }
  return candidate as ExportOutputOps;
}

/** Container the FFmpeg pass actually writes, derived from the preset. */
export function ffmpegContainerFor(
  preset: Pick<ExportPreset, 'container' | 'videoCodec'>,
): 'mp4' | 'webm' {
  return presetIsAudioOnly(preset) ? 'mp4' : preset.container;
}

export interface OutputTarget {
  /** Absolute path the user's finished file will occupy. */
  path: string;
  /** File name derived from the target path. */
  fileName: string;
  /** Base name without extension, for the media bin. */
  stem: string;
  /** Final extension without the dot. */
  extension: string;
  /** Where the FFmpeg pass writes; renamed onto `path` only on success. */
  tempPath: string;
  /** Where the built-in renderer writes its intermediate file. */
  stagingPath: string;
}

function splitName(filePath: string): { stem: string; extension: string; directory: string; separator: string } {
  const separator = filePath.includes('\\') ? '\\' : '/';
  const lastSeparator = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  const directory = lastSeparator >= 0 ? filePath.slice(0, lastSeparator) : '';
  const name = lastSeparator >= 0 ? filePath.slice(lastSeparator + 1) : filePath;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { stem: name, extension: '', directory, separator };
  return { stem: name.slice(0, dot), extension: name.slice(dot + 1), directory, separator };
}

/**
 * The temp file the FFmpeg pass writes, always a sibling of the destination so
 * the success path is a same-volume rename rather than a copy.
 *
 * The extension stays REAL (`out.mittimotion-part-abc123.mp4`): Chromium derives
 * a blob MIME type from the URL path, and a `.part` tail would make the finished
 * H.264 file unreadable to `<video>` if it ever needs to be handed back.
 */
export function tempSiblingPath(targetPath: string, token: string): string {
  const { stem, extension, directory, separator } = splitName(targetPath);
  const safeToken = String(token ?? '').replace(/[^a-zA-Z0-9_-]/g, '') || 'job';
  const suffixed = extension ? `${stem}.mittimotion-part-${safeToken}.${extension}` : `${stem}.mittimotion-part-${safeToken}`;
  return directory ? `${directory}${separator}${suffixed}` : suffixed;
}

/** True for a path this module would have produced. Used by tests and cleanup guards. */
export function isTempSiblingPath(filePath: string): boolean {
  const name = filePath.slice(Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1);
  return /\.mittimotion-part-[a-zA-Z0-9_-]+(\.[a-zA-Z0-9]+)?$/.test(name);
}

/** The staging slot for the built-in render, kept in the same directory as the target. */
export function stagingPathFor(targetPath: string, token: string): string {
  const { stem, directory, separator } = splitName(targetPath);
  const safeToken = String(token ?? '').replace(/[^a-zA-Z0-9_-]/g, '') || 'job';
  const name = `${stem}.mittimotion-stage-${safeToken}.mp4`;
  return directory ? `${directory}${separator}${name}` : name;
}

/** Split a chosen destination into everything the render flow needs. */
export function outputTarget(targetPath: string, token: string): OutputTarget {
  const trimmed = String(targetPath ?? '').trim();
  if (!trimmed) throw new Error('Choose an output file before rendering.');
  if (trimmed.includes('\0')) throw new Error('That output path cannot be used.');
  const { stem, extension } = splitName(trimmed);
  return {
    path: trimmed,
    fileName: trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1),
    stem: stem || 'export',
    extension: extension.toLowerCase(),
    tempPath: tempSiblingPath(trimmed, token),
    stagingPath: stagingPathFor(trimmed, token),
  };
}

/** Suggested default file name, with the preset's real extension. */
export function ffmpegSuggestedName(outputName: string, preset: Pick<ExportPreset, 'container' | 'videoCodec'>): string {
  const base = String(outputName ?? '').trim() || 'mittimotion-export';
  const name = base.slice(base.lastIndexOf('/') + 1).slice(base.lastIndexOf('\\') + 1);
  const stripped = name.replace(/\.[a-z0-9]{2,4}$/i, '');
  return `${stripped}.${presetExtension(preset)}`;
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

export interface FfmpegProgressLike {
  percent: number | null;
  speed: number | null;
  fps: number | null;
}

/** One mono line for the status card: percent, speed and fps when FFmpeg reports them. */
export function formatFfmpegProgress(progress: FfmpegProgressLike | null | undefined): string {
  if (!progress) return '';
  const parts: string[] = [];
  if (typeof progress.percent === 'number' && Number.isFinite(progress.percent)) {
    parts.push(`${progress.percent.toFixed(1)}%`);
  }
  if (typeof progress.speed === 'number' && Number.isFinite(progress.speed) && progress.speed > 0) {
    parts.push(`${progress.speed.toFixed(2)}\u00d7`);
  }
  if (typeof progress.fps === 'number' && Number.isFinite(progress.fps) && progress.fps > 0) {
    parts.push(`${Math.round(progress.fps)} fps`);
  }
  return parts.join(' \u00b7 ');
}

// ---------------------------------------------------------------------------
// Subtitles
// ---------------------------------------------------------------------------

/**
 * Every caption cue in the project, sorted and de-duplicated by start time.
 *
 * Cue times are absolute timeline seconds, which is exactly what the burn-in
 * filter expects, so the SRT can be written without re-timing anything.
 */
export function collectCaptionCues(project: Project): CaptionCue[] {
  const cues: CaptionCue[] = [];
  const seen = new Set<string>();
  for (const clip of project.clips) {
    const clipCues = clip.caption?.cues;
    if (!clipCues || clipCues.length === 0) continue;
    for (const cue of clipCues) {
      if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start) continue;
      if (!cue.text || cue.text.trim().length === 0) continue;
      const key = `${cue.start}\u0000${cue.end}\u0000${cue.text.trim()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cues.push(cue);
    }
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** SubRip text for the project, or an empty string when there is nothing to burn. */
export function srtForProject(project: Project): string {
  return formatSrt(collectCaptionCues(project));
}

/** Loudness choices offered next to the FFmpeg switch. */
export function loudnessChoices(): Array<{ id: LoudnessPresetId; label: string; detail: string }> {
  return [
    { id: 'social', label: 'Social', detail: `I ${LOUDNESS_PRESETS.social.i} LUFS` },
    { id: 'podcast', label: 'Podcast', detail: `I ${LOUDNESS_PRESETS.podcast.i} LUFS` },
    { id: 'ebu', label: 'Broadcast', detail: `I ${LOUDNESS_PRESETS.ebu.i} LUFS` },
  ];
}
