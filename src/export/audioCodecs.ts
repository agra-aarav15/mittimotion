/**
 * Audio codec availability for export.
 *
 * Mediabunny can encode AAC in two ways:
 *  1. the browser's native WebCodecs AudioEncoder (Chrome 156+ here), or
 *  2. the `@mediabunny/aac-encoder` extension (libavcodec WASM) registered as a
 *     fallback when the platform has no native AAC encoder.
 *
 * We register the extension lazily and only when native AAC is missing, exactly as
 * the extension docs recommend. The exporter then prefers AAC, falls back to
 * Opus-in-MP4 (honest label), and finally to WebM/Opus.
 */
import { canEncodeAudio, QUALITY_MEDIUM, Quality } from 'mediabunny';
import type { AudioCodec } from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';

let aacRegistrationAttempted = false;

export interface AudioCodecChoice {
  codec: AudioCodec;
  /** true when AAC came from the WASM extension rather than native WebCodecs */
  usedExtension: boolean;
  /** for honest UI labels when AAC is impossible */
  note?: string;
}

const AUDIO_QUALITY = new Quality({ bitrate: 128_000 });

async function nativeAacSupported(sampleRate: number, channels: number): Promise<boolean> {
  try {
    return await canEncodeAudio('aac', {
      numberOfChannels: channels,
      sampleRate,
      quality: AUDIO_QUALITY,
    });
  } catch {
    return false;
  }
}

/**
 * Ensure an AAC encoder is available. Returns true when AAC encoding works
 * (native or extension).
 */
export async function ensureAacEncoder(sampleRate = 48_000, channels = 2): Promise<boolean> {
  if (await nativeAacSupported(sampleRate, channels)) return true;
  if (!aacRegistrationAttempted) {
    aacRegistrationAttempted = true;
    try {
      registerAacEncoder();
    } catch {
      return false;
    }
  }
  return nativeAacSupported(sampleRate, channels);
}

/**
 * Pick the best audio codec for a container. Never returns a codec the runtime
 * cannot encode — callers must handle `null` (video-only export).
 *
 * `preferred` pins one codec (used by audio-only presets, e.g. `.m4a` needs AAC):
 * when it is provided the function returns that codec or `null`, never a
 * different codec as a silent substitute.
 */
export async function pickExportAudioCodec(
  format: 'mp4' | 'webm',
  sampleRate = 48_000,
  channels = 2,
  preferred?: 'aac' | 'opus',
): Promise<AudioCodecChoice | null> {
  if (format === 'webm') {
    if (preferred !== undefined && preferred !== 'opus') return null;
    if (await canEncodeAudio('opus', { numberOfChannels: channels, sampleRate, quality: AUDIO_QUALITY })) {
      return { codec: 'opus', usedExtension: false };
    }
    return null;
  }

  if (preferred === 'opus') {
    if (await canEncodeAudio('opus', { numberOfChannels: channels, sampleRate, quality: AUDIO_QUALITY })) {
      return { codec: 'opus', usedExtension: false };
    }
    return null;
  }

  if (await ensureAacEncoder(sampleRate, channels)) {
    return { codec: 'aac', usedExtension: !(await nativeAacSupported(sampleRate, channels)) };
  }
  // A caller that pinned AAC (audio-only .m4a) must not receive Opus instead.
  if (preferred === 'aac') return null;
  if (await canEncodeAudio('opus', { numberOfChannels: channels, sampleRate, quality: AUDIO_QUALITY })) {
    return {
      codec: 'opus',
      usedExtension: false,
      note: 'AAC encoder unavailable on this platform; MP4 uses Opus audio (honest fallback, some players may not play it).',
    };
  }
  return null;
}

/** Re-exported for callers that only need the quality constant. */
export const EXPORT_AUDIO_QUALITY = AUDIO_QUALITY;
export { QUALITY_MEDIUM };
