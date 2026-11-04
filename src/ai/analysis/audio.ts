/**
 * Offline audio analysis: loudness, silence and beat onsets.
 *
 * Pure PCM math (unit-testable in Node) plus a thin OfflineAudioContext
 * decoder for browser/Electron. This is an honest energy-based beat estimate:
 * it finds amplitude onsets, not a full spectral tempo analysis, and the UI
 * should label beat snapping as approximate.
 */
import type { AudioAnalysis } from '../types';
import { AiError } from '../errors';

export interface PcmAnalysisOptions {
  /** energy frame hop in seconds (default 0.01) */
  hopSeconds?: number;
  /** energy frame window seconds (default 0.05) */
  windowSeconds?: number;
  /** absolute RMS floor for silence (default 0.004) */
  silenceThreshold?: number;
  /** silence runs shorter than this are ignored (default 0.5s) */
  minSilenceSeconds?: number;
  /** minimum spacing between detected onsets (default 0.18s) */
  minBeatGapSeconds?: number;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function mixToMono(channels: Float32Array[], length: number): Float32Array {
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(length);
  for (const channel of channels) {
    const limit = Math.min(length, channel.length);
    for (let index = 0; index < limit; index += 1) mono[index] += channel[index];
  }
  for (let index = 0; index < length; index += 1) mono[index] /= channels.length;
  return mono;
}

/**
 * Analyse mono/stereo PCM:
 *  - `loudness`: RMS per second, normalised to 0..1 against the file's loudest second
 *  - `silence`: runs below the threshold (relative to the file's peak, with an absolute floor)
 *  - `beats`: onset times from energy-frame differences
 */
export function analyzePcmChannels(
  channels: Float32Array[],
  sampleRate: number,
  options: PcmAnalysisOptions = {},
): AudioAnalysis {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new AiError('invalid', 'Audio analysis needs a positive sample rate.');
  }
  if (channels.length === 0 || channels[0].length === 0) {
    return { beats: [], loudness: [], silence: [] };
  }

  const hopSeconds = options.hopSeconds ?? 0.01;
  const windowSeconds = options.windowSeconds ?? 0.05;
  const minSilenceSeconds = options.minSilenceSeconds ?? 0.5;
  const minBeatGapSeconds = options.minBeatGapSeconds ?? 0.18;

  const length = Math.min(...channels.map((channel) => channel.length));
  const mono = mixToMono(channels, length);
  const hop = Math.max(1, Math.round(hopSeconds * sampleRate));
  const windowSize = Math.max(hop, Math.round(windowSeconds * sampleRate));
  const frameCount = Math.max(1, Math.floor((length - windowSize) / hop) + 1);

  // short-time RMS envelope
  const rms = new Float32Array(frameCount);
  let peak = 0;
  for (let frame = 0; frame < frameCount; frame += 1) {
    const from = frame * hop;
    const to = Math.min(length, from + windowSize);
    let sum = 0;
    for (let index = from; index < to; index += 1) sum += mono[index] * mono[index];
    const value = Math.sqrt(sum / Math.max(1, to - from));
    rms[frame] = value;
    if (value > peak) peak = value;
  }

  // ---- loudness per second -------------------------------------------------
  const seconds = Math.max(1, Math.ceil(length / sampleRate));
  const loudness = new Array<number>(seconds).fill(0);
  const counts = new Array<number>(seconds).fill(0);
  for (let frame = 0; frame < frameCount; frame += 1) {
    const second = Math.min(seconds - 1, Math.floor((frame * hop) / sampleRate));
    loudness[second] += rms[frame];
    counts[second] += 1;
  }
  for (let second = 0; second < seconds; second += 1) {
    loudness[second] = counts[second] > 0 ? loudness[second] / counts[second] : 0;
  }
  const loudPeak = loudness.reduce((max, value) => Math.max(max, value), 0);
  if (loudPeak > 1e-6) {
    for (let second = 0; second < seconds; second += 1) {
      loudness[second] = Math.max(0, Math.min(1, loudness[second] / loudPeak));
    }
  }

  // ---- silence -------------------------------------------------------------
  const absoluteFloor = options.silenceThreshold ?? 0.004;
  const threshold = Math.max(absoluteFloor, peak * 0.035);
  const silence: { start: number; end: number }[] = [];
  let runStart: number | null = null;
  for (let frame = 0; frame < frameCount; frame += 1) {
    const time = (frame * hop) / sampleRate;
    const quiet = rms[frame] <= threshold;
    if (quiet && runStart === null) runStart = time;
    if (!quiet && runStart !== null) {
      const end = time;
      if (end - runStart >= minSilenceSeconds) silence.push({ start: round3(runStart), end: round3(end) });
      runStart = null;
    }
  }
  if (runStart !== null) {
    const end = length / sampleRate;
    if (end - runStart >= minSilenceSeconds) silence.push({ start: round3(runStart), end: round3(end) });
  }

  // ---- beat onsets ---------------------------------------------------------
  const beats: number[] = [];
  if (frameCount > 2 && peak > 1e-4) {
    const diff = new Float32Array(frameCount);
    for (let frame = 1; frame < frameCount; frame += 1) {
      diff[frame] = Math.max(0, rms[frame] - rms[frame - 1]);
    }
    // Adaptive threshold: mean + half a standard deviation of positive flux.
    let sum = 0;
    for (const value of diff) sum += value;
    const mean = sum / diff.length;
    let variance = 0;
    for (const value of diff) variance += (value - mean) ** 2;
    const std = Math.sqrt(variance / diff.length);
    const onsetThreshold = Math.max(mean + std * 0.5, peak * 0.02);

    let lastBeat = -Infinity;
    for (let frame = 1; frame < frameCount - 1; frame += 1) {
      const value = diff[frame];
      if (value < onsetThreshold) continue;
      if (value < diff[frame - 1] || value < diff[frame + 1]) continue; // local maximum
      const time = (frame * hop) / sampleRate;
      if (time - lastBeat < minBeatGapSeconds) continue;
      beats.push(round3(time));
      lastBeat = time;
    }
  }

  return { beats, loudness: loudness.map((value) => round3(value)), silence };
}

/** Analyse a decoded AudioBuffer (preview/export audio pipeline). */
export function analyzeAudioBuffer(buffer: AudioBuffer, options: PcmAnalysisOptions = {}): AudioAnalysis {
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    channels.push(buffer.getChannelData(channel));
  }
  return analyzePcmChannels(channels, buffer.sampleRate, options);
}

/**
 * Decode compressed audio bytes and analyse them using an OfflineAudioContext.
 * Requires a browser/Electron environment (no Node WebAudio).
 */
export async function decodeAndAnalyzeAudio(
  data: ArrayBuffer,
  options: PcmAnalysisOptions = {},
  context?: OfflineAudioContext,
): Promise<AudioAnalysis> {
  const OfflineCtor: typeof OfflineAudioContext | undefined = context
    ? (context.constructor as typeof OfflineAudioContext)
    : typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : undefined;
  if (!OfflineCtor) {
    throw new AiError('unsupported', 'Audio decoding needs a browser or the desktop app (OfflineAudioContext is unavailable here).');
  }
  const audioContext = context ?? new OfflineCtor(1, 1, 48_000);
  let buffer: AudioBuffer;
  try {
    buffer = await audioContext.decodeAudioData(data.slice(0));
  } catch {
    throw new AiError('invalid', 'Could not decode this audio file for analysis.');
  }
  return analyzeAudioBuffer(buffer, options);
}
