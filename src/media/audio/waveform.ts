/**
 * Audio decode + waveform peaks.
 *
 * Decoding goes through mediabunny's AudioBufferSink (WebCodecs AudioDecoder under the
 * hood) rather than `decodeAudioData`: it streams with ranged reads, so desktop files on
 * the `mitti-media://` protocol and Android content are not read into memory twice, and
 * it gives us exact sample rate/channel layout.
 */
import { AudioBufferSink } from 'mediabunny';
import type { MediaAsset } from '../../core/types';
import type { WaveformData } from '../types';
import { inputForSource, sourceForAsset, type MediaSourceInput } from '../source';
import { peaksFromAudioBuffer } from './peaks';

/** Decoded audio ready for WebAudio playback and offline mixing. */
export interface DecodedAudio {
  buffer: AudioBuffer;
  sampleRate: number;
  channels: number;
  duration: number;
}

export interface DecodeAudioOptions {
  /** Only decode the first N seconds (waveforms/analysis don't always need the tail). */
  maxSeconds?: number;
  signal?: AbortSignal;
  /** Cap channels held in memory; mixes are stereo. */
  maxChannels?: number;
}

function abortError(): Error {
  const error = new Error('Audio decode aborted');
  error.name = 'AbortError';
  return error;
}

/**
 * Decode an audio track into one AudioBuffer.
 * Returns null when the source has no audio track.
 */
export async function decodeSourceAudio(
  source: MediaSourceInput,
  options: DecodeAudioOptions = {},
): Promise<DecodedAudio | null> {
  if (options.signal?.aborted) throw abortError();
  const input = inputForSource(source);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return null;

    const sampleRate = await track.getSampleRate();
    const trackChannels = await track.getNumberOfChannels();
    const channels = Math.max(1, Math.min(options.maxChannels ?? 2, trackChannels));
    const trackDuration = await track.computeDuration();
    const wanted = options.maxSeconds ?? trackDuration;
    const duration = Math.max(0, Math.min(wanted, trackDuration));
    if (duration <= 0) return null;

    const length = Math.max(1, Math.ceil(duration * sampleRate));
    // AudioBuffer's constructor works without an AudioContext (Chrome/Electron/Capacitor).
    const buffer = new AudioBuffer({ length, numberOfChannels: channels, sampleRate });

    const sink = new AudioBufferSink(track);
    let written = 0;
    for await (const wrapped of sink.buffers(0, duration)) {
      if (options.signal?.aborted) throw abortError();
      const start = Math.max(0, Math.round(wrapped.timestamp * sampleRate));
      if (start >= length) break;
      const count = Math.min(wrapped.buffer.length, length - start);
      if (count <= 0) continue;
      for (let channel = 0; channel < channels; channel += 1) {
        const from = wrapped.buffer.getChannelData(Math.min(channel, wrapped.buffer.numberOfChannels - 1));
        buffer.getChannelData(channel).set(from.subarray(0, count), start);
      }
      written = Math.max(written, start + count);
    }

    if (written === 0) return null;
    return { buffer, sampleRate, channels, duration: length / sampleRate };
  } finally {
    input.dispose();
  }
}

/** Decode a project media asset. Returns null for assets without audio. */
export async function decodeAssetAudio(
  asset: MediaAsset,
  options: DecodeAudioOptions = {},
): Promise<DecodedAudio | null> {
  return decodeSourceAudio(sourceForAsset(asset), options);
}

export interface WaveformOptions extends DecodeAudioOptions {
  /** Bucket count; the contract's MediaAsset.peaks expects ~2000. */
  buckets?: number;
}

/**
 * Peaks (~2000 buckets by default) for a media source. Returns null when silent
 * or when the source has no audio track.
 */
export async function computeWaveform(
  source: MediaSourceInput,
  options: WaveformOptions = {},
): Promise<WaveformData | null> {
  const decoded = await decodeSourceAudio(source, options);
  if (!decoded) return null;
  const peaks = peaksFromAudioBuffer(decoded.buffer, options.buckets ?? 2000);
  return { peaks, duration: decoded.duration, sampleRate: decoded.sampleRate };
}

/** Waveform for a project media asset (used by import and by the timeline). */
export async function computeAssetWaveform(
  asset: MediaAsset,
  options: WaveformOptions = {},
): Promise<WaveformData | null> {
  return computeWaveform(sourceForAsset(asset), options);
}
