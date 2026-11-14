/**
 * Export preset -> encoder configuration resolution.
 *
 * Pure module: no mediabunny and no DOM imports, so every preset can be validated
 * in plain Node (and in tests) before an encoder is created. The resolver is the
 * single source of truth for:
 *   - which container/codec pairs this pipeline can actually produce,
 *   - the concrete dimensions/frame rate/bitrates handed to mediabunny,
 *   - the honest file extension/MIME for video and audio-only outputs.
 *
 * Unsupported combinations throw {@link ExportUnsupportedError}; malformed presets
 * throw {@link ExportConfigurationError}. Neither ever falls back silently.
 */
import type {
  ExportAudioCodec,
  ExportContainer,
  ExportPreset,
  ExportVideoCodec,
  ExportVideoFps,
} from '../media/types';
import { EXPORT_FPS_VALUES } from '../media/types';
import { extensionFor, mimeFor, videoBitrateForPreset } from '../media/exportMath';
import { ExportConfigurationError, ExportUnsupportedError } from './errors';

/** Audio bitrate used when a preset does not name one. */
export const DEFAULT_AUDIO_BITRATE_KBPS = 128;

/**
 * Codec/container support table for the mediabunny muxers used by the exporter.
 * Kept explicit (instead of asking the muxer at runtime) so resolution stays pure
 * and preset mistakes fail before a single frame is rendered.
 */
const CONTAINER_SUPPORT: Record<
  ExportContainer,
  { video: readonly ExportVideoCodec[]; audio: readonly ExportAudioCodec[] }
> = {
  mp4: { video: ['avc', 'av1'], audio: ['aac', 'opus'] },
  webm: { video: ['vp9', 'av1'], audio: ['opus'] },
};

const VIDEO_CODEC_LABELS: Record<ExportVideoCodec, string> = {
  avc: 'H.264',
  vp9: 'VP9',
  av1: 'AV1',
};

const AUDIO_CODEC_LABELS: Record<ExportAudioCodec, string> = {
  aac: 'AAC',
  opus: 'Opus',
};

/** Human label for a video codec, e.g. "H.264". */
export function videoCodecLabel(codec: ExportVideoCodec): string {
  // `?? String(codec)` keeps runtime junk from producing "undefined video" messages.
  return VIDEO_CODEC_LABELS[codec] ?? String(codec);
}

/** Human label for an audio codec, e.g. "AAC". */
export function audioCodecLabel(codec: ExportAudioCodec): string {
  return AUDIO_CODEC_LABELS[codec] ?? String(codec);
}

/** True when the preset intentionally writes no video track. */
export function presetIsAudioOnly(preset: Pick<ExportPreset, 'videoCodec'>): boolean {
  return preset.videoCodec === null;
}

export interface ResolvedVideoConfig {
  codec: ExportVideoCodec;
  width: number;
  height: number;
  fps: ExportVideoFps;
  /** Bits per second handed to the encoder. */
  bitrateBps: number;
}

export interface ResolvedAudioConfig {
  codec: ExportAudioCodec;
  /** Bits per second handed to the encoder. */
  bitrateBps: number;
}

export interface ResolvedPresetConfig {
  container: ExportContainer;
  /** `null` for audio-only presets: no video track is added to the muxer. */
  video: ResolvedVideoConfig | null;
  /** `null` when the preset writes no audio track. */
  audio: ResolvedAudioConfig | null;
  /** Convenience flag: the output is an audio container with no video track. */
  audioOnly: boolean;
}

function isAllowedVideoFps(fps: number): fps is ExportVideoFps {
  return (EXPORT_FPS_VALUES as readonly number[]).includes(fps);
}

function invalidPreset(message: string): ExportConfigurationError {
  return new ExportConfigurationError('invalid-preset', message);
}

/**
 * Resolve a preset into the exact configuration the exporter will hand to
 * mediabunny. Throws a typed error for any combination this pipeline cannot
 * honestly produce.
 */
export function resolvePresetConfig(preset: ExportPreset): ResolvedPresetConfig {
  // `format` is the deprecated alias; accept it so a legacy call site still resolves.
  const rawContainer: unknown = preset.container ?? preset.format;
  if (rawContainer !== 'mp4' && rawContainer !== 'webm') {
    throw new ExportUnsupportedError(
      'container',
      `The export container "${String(rawContainer)}" cannot be produced by this pipeline; use "mp4" or "webm".`,
      { container: String(rawContainer) },
    );
  }
  const container: ExportContainer = rawContainer;
  const support = CONTAINER_SUPPORT[container];

  const videoCodec = preset.videoCodec ?? null;
  const audioCodec = preset.audioCodec ?? null;

  // --- audio track (validated for video and audio-only presets) -------------
  let audio: ResolvedAudioConfig | null = null;
  if (audioCodec !== null) {
    if (!support.audio.includes(audioCodec)) {
      throw new ExportUnsupportedError(
        'audio-codec',
        `${audioCodecLabel(audioCodec)} audio cannot be muxed into ${container.toUpperCase()} by this pipeline. ` +
          `Supported audio: ${support.audio.map((codec) => audioCodecLabel(codec)).join(', ')}.`,
        { container, audioCodec },
      );
    }
    const requestedAudioKbps = preset.audioBitrateKbps;
    if (
      requestedAudioKbps !== undefined &&
      (!Number.isFinite(requestedAudioKbps) || requestedAudioKbps <= 0)
    ) {
      throw invalidPreset(
        `Preset "${preset.id}" has an invalid audio bitrate (${String(requestedAudioKbps)} kbps).`,
      );
    }
    audio = {
      codec: audioCodec,
      bitrateBps: Math.round((requestedAudioKbps ?? DEFAULT_AUDIO_BITRATE_KBPS) * 1000),
    };
  }

  // --- audio-only: no video track, so no video geometry may be declared -----
  if (videoCodec === null) {
    if (audio === null) {
      throw invalidPreset(`Preset "${preset.id}" has neither a video nor an audio codec.`);
    }
    if (preset.width !== 0 || preset.height !== 0 || preset.fps !== 0 || preset.bitrateKbps !== 0) {
      throw invalidPreset(
        `Audio-only preset "${preset.id}" must declare width 0, height 0, fps 0 and video bitrate 0.`,
      );
    }
    return { container, video: null, audio, audioOnly: true };
  }

  // --- video track -----------------------------------------------------------
  if (!support.video.includes(videoCodec)) {
    throw new ExportUnsupportedError(
      'video-codec',
      `${videoCodecLabel(videoCodec)} video cannot be muxed into ${container.toUpperCase()} by this pipeline. ` +
        `Supported video: ${support.video.map((codec) => videoCodecLabel(codec)).join(', ')}.`,
      { container, videoCodec },
    );
  }

  const { width, height, fps } = preset;
  if (!Number.isInteger(width) || width < 64) {
    throw invalidPreset(`Preset "${preset.id}" width must be an integer >= 64.`);
  }
  if (width % 2 !== 0) {
    throw invalidPreset(`Preset "${preset.id}" width must be even for yuv420p encoding.`);
  }
  if (!Number.isInteger(height) || height < 64) {
    throw invalidPreset(`Preset "${preset.id}" height must be an integer >= 64.`);
  }
  if (height % 2 !== 0) {
    throw invalidPreset(`Preset "${preset.id}" height must be even for yuv420p encoding.`);
  }
  if (!isAllowedVideoFps(fps)) {
    throw invalidPreset(
      `Preset "${preset.id}" frame rate ${fps} is not supported; use one of ${EXPORT_FPS_VALUES.join(', ')} fps.`,
    );
  }
  if (!Number.isFinite(preset.bitrateKbps) || preset.bitrateKbps < 0) {
    throw invalidPreset(`Preset "${preset.id}" video bitrate must be >= 0 kbps (0 = auto).`);
  }

  return {
    container,
    video: {
      codec: videoCodec,
      width,
      height,
      fps: fps as ExportVideoFps,
      bitrateBps: videoBitrateForPreset(preset),
    },
    audio,
    audioOnly: false,
  };
}

/**
 * File extension (without dot) for a preset's finished file.
 * Audio-only MP4 becomes `.m4a`; audio-only WebM stays `.webm` because the bytes
 * are a real WebM container (Opus audio), not an Ogg stream.
 */
export function presetExtension(preset: Pick<ExportPreset, 'container' | 'videoCodec'>): string {
  if (preset.videoCodec === null) {
    return preset.container === 'mp4' ? 'm4a' : 'webm';
  }
  return extensionFor(preset.container);
}

/** Blob/MIME type for a preset's finished file. */
export function presetMime(preset: Pick<ExportPreset, 'container' | 'videoCodec'>): string {
  if (preset.videoCodec === null) {
    return preset.container === 'mp4' ? 'audio/mp4' : 'audio/webm';
  }
  return mimeFor(preset.container);
}