/**
 * Waveform peak maths. Pure: no DOM, no WebAudio — unit tested.
 *
 * A "peak" bucket is the maximum absolute sample value inside that slice of time,
 * normalised to 0..1. The UI draws these as a symmetric envelope.
 */

/** Minimal structural type so this module works with AudioBuffer without DOM types. */
export interface AudioBufferLike {
  numberOfChannels: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

/**
 * Peak buckets from decoded channel data.
 *
 * @param channels - per-channel PCM samples (all the same length)
 * @param buckets - desired bucket count (clamped to a sane range)
 */
export function computePeaksFromChannelData(channels: Float32Array[], buckets: number): number[] {
  if (channels.length === 0) return [];
  const count = Math.max(1, Math.min(100_000, Math.floor(buckets)));
  const sampleCount = Math.min(...channels.map((channel) => channel.length));
  if (sampleCount === 0) return new Array<number>(count).fill(0);

  const peaks = new Array<number>(count).fill(0);
  const samplesPerBucket = sampleCount / count;
  for (let bucket = 0; bucket < count; bucket += 1) {
    const start = Math.floor(bucket * samplesPerBucket);
    const end = Math.min(sampleCount, Math.max(start + 1, Math.floor((bucket + 1) * samplesPerBucket)));
    let peak = 0;
    for (const channel of channels) {
      for (let i = start; i < end; i += 1) {
        const value = channel[i]!;
        const magnitude = value < 0 ? -value : value;
        if (magnitude > peak) peak = magnitude;
      }
    }
    peaks[bucket] = peak;
  }
  return normalisePeaks(peaks);
}

/**
 * Scale peaks so the loudest bucket is 1. Silence stays silent (all zeroes).
 * Also clamps to 0..1 and removes NaN/Infinity.
 */
export function normalisePeaks(peaks: number[]): number[] {
  let max = 0;
  for (const peak of peaks) {
    const magnitude = Number.isFinite(peak) ? Math.abs(peak) : 0;
    if (magnitude > max) max = magnitude;
  }
  if (max <= 0) return peaks.map(() => 0);
  return peaks.map((peak) => {
    const magnitude = Number.isFinite(peak) ? Math.abs(peak) / max : 0;
    return magnitude > 1 ? 1 : magnitude;
  });
}

/** Peak buckets for a decoded AudioBuffer, normalised to 0..1. */
export function peaksFromAudioBuffer(buffer: AudioBufferLike, buckets = 2000): number[] {
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    channels.push(buffer.getChannelData(channel));
  }
  return computePeaksFromChannelData(channels, buckets);
}

/**
 * Number of samples per peak bucket for a given duration/bucket count.
 * Exposed for the UI filmstrip and for tests (rounded so buckets line up with pixels).
 */
export function samplesPerBucket(sampleRate: number, duration: number, buckets: number): number {
  if (sampleRate <= 0 || duration <= 0 || buckets <= 0) return 0;
  return (sampleRate * duration) / buckets;
}
