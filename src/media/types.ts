/**
 * Media engine contract: probe, decode, audio, export.
 * Owned by media-export (src/media, src/export).
 */
import type { FrameSize, FrameSource } from '../core/renderer';
import type { Clip, MediaAsset, Project } from '../core/types';

export interface ProbeResult {
  duration: number;
  width?: number;
  height?: number;
  fps?: number;
  rotation?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio: boolean;
  sampleRate?: number;
  channels?: number;
}

/** Reads metadata without decoding the whole file. */
export interface MediaProbe {
  probeFile(file: File): Promise<ProbeResult>;
  probePath(path: string): Promise<ProbeResult>;
}

/** Builds MediaAsset records from platform-picked files. */
export interface MediaImporter {
  importFiles(files: ImportedFile[]): Promise<MediaAsset[]>;
}

export interface ImportedFile {
  name: string;
  size: number;
  mime: string;
  /** desktop absolute path */
  path?: string;
  /** web/dev File object */
  file?: File;
  /** android app-storage key */
  assetKey?: string;
}

/** Frame provider used by the compositor: preview uses video elements, export uses WebCodecs. */
export interface MediaFrameSource extends FrameSource {
  prepare(project: Project): Promise<void>;
  /** warm the cache around a time, called by the preview loop */
  warm(clip: Clip, atTime: number): void;
  dispose(): void;
}

export interface WaveformData {
  peaks: number[];
  duration: number;
  sampleRate: number;
}

export interface AudioEngine {
  /** rebuild the mix graph after a project change */
  sync(project: Project): Promise<void>;
  play(fromTime: number): void;
  pause(): void;
  seek(time: number): void;
  /** render the whole mix to interleaved PCM for export */
  renderMix(project: Project, opts: { sampleRate: number; duration: number; signal?: AbortSignal }): Promise<Float32Array[]>;
  /** live stereo peak & RMS meter levels during preview playback */
  getMeterLevels?(): { l: number; r: number; peakL: number; peakR: number; clipped: boolean };
  dispose(): void;
}

export type ExportFormat = 'mp4' | 'webm';

/** Output container. `container` is the canonical preset field; `ExportFormat` is the same union. */
export type ExportContainer = ExportFormat;

/** UI grouping for the preset list. */
export type ExportPresetTarget = 'platform' | 'quality' | 'audio' | 'web';

/** Video codecs the mediabunny + WebCodecs path can encode and mux in this app. */
export type ExportVideoCodec = 'avc' | 'vp9' | 'av1';

/** Audio codecs the mediabunny + WebCodecs path can encode and mux in this app. */
export type ExportAudioCodec = 'aac' | 'opus';

/** Frame rates the export pipeline accepts for video presets. */
export const EXPORT_FPS_VALUES = [23.976, 24, 25, 30, 50, 60] as const;

/** One allowed output frame rate. */
export type ExportVideoFps = (typeof EXPORT_FPS_VALUES)[number];

/** Output frame rate; `0` marks an audio-only preset that writes no video track. */
export type ExportFps = ExportVideoFps | 0;

export interface ExportPreset {
  id: string;
  label: string;
  /** Output container the finished file is written into. */
  container: ExportContainer;
  /**
   * @deprecated Same value as {@link ExportPreset.container}; kept because existing
   * consumers (ExportScreen, exportMath) read `format`. New code should use `container`.
   */
  format: ExportFormat;
  /** Video codec to encode, or `null` for an audio-only preset (no video track). */
  videoCodec: ExportVideoCodec | null;
  /** Audio codec to encode, or `null` to write no audio track. */
  audioCodec: ExportAudioCodec | null;
  /** Output width in pixels; `0` for audio-only presets. */
  width: number;
  height: number;
  /** Output frame rate; `0` for audio-only presets. */
  fps: ExportFps;
  /** Target video bitrate in kbps; 0 = auto (and 0 for audio-only presets). */
  bitrateKbps: number;
  /** Target audio bitrate in kbps; 128 when omitted. */
  audioBitrateKbps?: number;
  /** Grouping used by the export UI: platform delivery, quality tier, audio-only, web. */
  target: ExportPresetTarget;
}

export type ExportStage = 'prepare' | 'audio' | 'video' | 'mux' | 'saving' | 'done' | 'cancelled' | 'error';

export interface ExportProgress {
  stage: ExportStage;
  /** 0..1 */
  progress: number;
  message?: string;
  /** frames rendered / total frames */
  framesDone?: number;
  framesTotal?: number;
  error?: string;
}

export interface ExportRequest {
  project: Project;
  preset: ExportPreset;
  /** suggested file name without extension */
  outputName: string;
  onProgress?: (p: ExportProgress) => void;
  signal?: AbortSignal;
}

export interface ExportVerification {
  codec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  duration?: number;
  hasAudio: boolean;
  frames?: number;
}

export interface ExportResult {
  blob?: Blob;
  filePath?: string;
  fileName: string;
  mime: string;
  bytes: number;
  duration: number;
  verification?: ExportVerification;
}

export interface Exporter {
  exportProject(req: ExportRequest): Promise<ExportResult>;
}

type ExportPresetDefinition = Omit<ExportPreset, 'format'>;

/** Build a preset, deriving the deprecated `format` alias from `container`. */
function definePreset(definition: ExportPresetDefinition): ExportPreset {
  return { ...definition, format: definition.container };
}

/**
 * Filmora-class export presets.
 *
 * Every preset is self-consistent: container/codec pairs are encodable by the
 * mediabunny + WebCodecs pipeline, video bitrates scale with pixels × frame rate,
 * and audio-only presets declare `videoCodec: null` plus zero video geometry.
 * The first six ids are stable (scripts/UI reference the first two positions).
 */
export const EXPORT_PRESETS: ExportPreset[] = [
  // --- stable legacy ids -----------------------------------------------------
  definePreset({
    id: 'vertical-1080',
    label: 'Vertical 1080p (Shorts / Reels / TikTok)',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1080,
    height: 1920,
    fps: 30,
    bitrateKbps: 12_000,
    audioBitrateKbps: 128,
    target: 'platform',
  }),
  definePreset({
    id: 'vertical-720',
    label: 'Vertical 720p',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 720,
    height: 1280,
    fps: 30,
    bitrateKbps: 6_000,
    audioBitrateKbps: 128,
    target: 'platform',
  }),
  definePreset({
    id: 'landscape-1080',
    label: 'Landscape 1080p (16:9)',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1920,
    height: 1080,
    fps: 30,
    bitrateKbps: 16_000,
    audioBitrateKbps: 128,
    target: 'platform',
  }),
  definePreset({
    id: 'square-1080',
    label: 'Square 1080p',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1080,
    height: 1080,
    fps: 30,
    bitrateKbps: 10_000,
    audioBitrateKbps: 128,
    target: 'platform',
  }),
  definePreset({
    id: 'portrait-1080',
    label: 'Portrait 4:5 1080p',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1080,
    height: 1350,
    fps: 30,
    bitrateKbps: 10_000,
    audioBitrateKbps: 128,
    target: 'platform',
  }),
  definePreset({
    id: 'vertical-4k',
    label: 'Vertical 4K (desktop only)',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 2160,
    height: 3840,
    fps: 30,
    bitrateKbps: 40_000,
    audioBitrateKbps: 192,
    target: 'platform',
  }),

  // --- platform delivery -----------------------------------------------------
  definePreset({
    id: 'youtube-1080p',
    label: 'YouTube 1080p 60 fps',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1920,
    height: 1080,
    fps: 60,
    bitrateKbps: 18_000,
    audioBitrateKbps: 192,
    target: 'platform',
  }),
  definePreset({
    id: 'youtube-4k',
    label: 'YouTube 4K 60 fps',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 3840,
    height: 2160,
    fps: 60,
    bitrateKbps: 60_000,
    audioBitrateKbps: 192,
    target: 'platform',
  }),
  definePreset({
    id: 'instagram-square',
    label: 'Instagram square 1080p',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1080,
    height: 1080,
    fps: 30,
    bitrateKbps: 8_000,
    audioBitrateKbps: 128,
    target: 'platform',
  }),
  definePreset({
    id: 'x-720',
    label: 'X (Twitter) 720p',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1280,
    height: 720,
    fps: 30,
    bitrateKbps: 6_500,
    audioBitrateKbps: 128,
    target: 'platform',
  }),
  definePreset({
    id: 'linkedin-square',
    label: 'LinkedIn square 1080p',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1080,
    height: 1080,
    fps: 30,
    bitrateKbps: 10_000,
    audioBitrateKbps: 128,
    target: 'platform',
  }),
  definePreset({
    id: 'facebook-1080',
    label: 'Facebook 1080p',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1920,
    height: 1080,
    fps: 30,
    bitrateKbps: 12_000,
    audioBitrateKbps: 128,
    target: 'platform',
  }),

  // --- quality tiers ---------------------------------------------------------
  definePreset({
    id: 'master-4k',
    label: 'Master 4K (high bitrate)',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 3840,
    height: 2160,
    fps: 60,
    bitrateKbps: 80_000,
    audioBitrateKbps: 320,
    target: 'quality',
  }),
  definePreset({
    id: 'master-1080p',
    label: 'Master 1080p 60 fps',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1920,
    height: 1080,
    fps: 60,
    bitrateKbps: 30_000,
    audioBitrateKbps: 320,
    target: 'quality',
  }),
  definePreset({
    id: 'lightweight-720',
    label: 'Lightweight 720p',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1280,
    height: 720,
    fps: 30,
    bitrateKbps: 4_000,
    audioBitrateKbps: 96,
    target: 'quality',
  }),
  definePreset({
    id: 'film-1080p',
    label: 'Film 1080p (23.976 fps)',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1920,
    height: 1080,
    fps: 23.976,
    bitrateKbps: 10_000,
    audioBitrateKbps: 192,
    target: 'quality',
  }),
  definePreset({
    id: 'pal-1080p',
    label: 'PAL 1080p (25 fps)',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1920,
    height: 1080,
    fps: 25,
    bitrateKbps: 12_000,
    audioBitrateKbps: 192,
    target: 'quality',
  }),
  definePreset({
    id: 'sports-1080p',
    label: 'Sports 1080p (50 fps)',
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1920,
    height: 1080,
    fps: 50,
    bitrateKbps: 20_000,
    audioBitrateKbps: 192,
    target: 'quality',
  }),

  // --- web delivery ----------------------------------------------------------
  definePreset({
    id: 'webm-vp9',
    label: 'WebM VP9 1080p',
    container: 'webm',
    videoCodec: 'vp9',
    audioCodec: 'opus',
    width: 1920,
    height: 1080,
    fps: 30,
    bitrateKbps: 9_000,
    audioBitrateKbps: 128,
    target: 'web',
  }),
  definePreset({
    id: 'webm-vp9-4k',
    label: 'WebM VP9 4K',
    container: 'webm',
    videoCodec: 'vp9',
    audioCodec: 'opus',
    width: 3840,
    height: 2160,
    fps: 30,
    bitrateKbps: 25_000,
    audioBitrateKbps: 128,
    target: 'web',
  }),
  definePreset({
    id: 'webm-av1',
    label: 'WebM AV1 1080p',
    container: 'webm',
    videoCodec: 'av1',
    audioCodec: 'opus',
    width: 1920,
    height: 1080,
    fps: 30,
    bitrateKbps: 6_000,
    audioBitrateKbps: 128,
    target: 'web',
  }),

  // --- audio only (no video track) ------------------------------------------
  definePreset({
    id: 'audio-m4a',
    label: 'Audio only — M4A (AAC 256 kbps)',
    container: 'mp4',
    videoCodec: null,
    audioCodec: 'aac',
    width: 0,
    height: 0,
    fps: 0,
    bitrateKbps: 0,
    audioBitrateKbps: 256,
    target: 'audio',
  }),
  definePreset({
    id: 'audio-opus',
    label: 'Audio only — Opus (WebM 160 kbps)',
    container: 'webm',
    videoCodec: null,
    audioCodec: 'opus',
    width: 0,
    height: 0,
    fps: 0,
    bitrateKbps: 0,
    audioBitrateKbps: 160,
    target: 'audio',
  }),
];

export type { FrameSize };
