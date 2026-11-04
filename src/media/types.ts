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
  dispose(): void;
}

export type ExportFormat = 'mp4' | 'webm';

export interface ExportPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  fps: number;
  /** target video bitrate in kbps; 0 = auto */
  bitrateKbps: number;
  format: ExportFormat;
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

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'vertical-1080', label: 'Vertical 1080p (Reels / TikTok / Shorts)', width: 1080, height: 1920, fps: 30, bitrateKbps: 12000, format: 'mp4' },
  { id: 'vertical-720', label: 'Vertical 720p', width: 720, height: 1280, fps: 30, bitrateKbps: 6000, format: 'mp4' },
  { id: 'landscape-1080', label: 'Landscape 1080p (YouTube)', width: 1920, height: 1080, fps: 30, bitrateKbps: 16000, format: 'mp4' },
  { id: 'square-1080', label: 'Square 1080p', width: 1080, height: 1080, fps: 30, bitrateKbps: 10000, format: 'mp4' },
  { id: 'portrait-1080', label: 'Portrait 4:5 1080p', width: 1080, height: 1350, fps: 30, bitrateKbps: 10000, format: 'mp4' },
  { id: 'vertical-4k', label: 'Vertical 4K (desktop only)', width: 2160, height: 3840, fps: 30, bitrateKbps: 40000, format: 'mp4' },
];

export type { FrameSize };
