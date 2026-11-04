/**
 * mediabunny-based media probe.
 *
 * Reads duration, dimensions, rotation, frame rate, codecs and audio layout
 * without decoding the whole file (mediabunny reads only metadata / last packet).
 * Works on `File` (web/dev), on URLs (`blob:`, `mitti-media://`, `http(s):`)
 * and therefore on desktop paths through the platform bridge.
 */
import type { MediaProbe, ProbeResult } from './types';
import {
  inputForSource,
  looksLikeUrl,
  resolveHandleUrl,
  type MediaHandleResolver,
  type MediaSourceInput,
} from './source';

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Probe a readable source. Never decodes video frames; audio codec info comes from
 * track metadata only.
 */
export async function probeSource(source: MediaSourceInput): Promise<ProbeResult> {
  const input = inputForSource(source);
  try {
    const duration = await input.computeDuration();
    const videoTrack = await input.getPrimaryVideoTrack();
    const audioTrack = await input.getPrimaryAudioTrack();

    let width: number | undefined;
    let height: number | undefined;
    let fps: number | undefined;
    let rotation: number | undefined;
    let videoCodec: string | undefined;
    if (videoTrack) {
      width = await videoTrack.getDisplayWidth();
      height = await videoTrack.getDisplayHeight();
      rotation = await videoTrack.getRotation();
      videoCodec = (await videoTrack.getCodecParameterString()) ?? (await videoTrack.getCodec()) ?? undefined;
      try {
        const metrics = await videoTrack.computeFrameRateMetrics();
        if (Number.isFinite(metrics.bestGuessFrameRate) && metrics.bestGuessFrameRate > 0) {
          fps = round(metrics.bestGuessFrameRate, 3);
        }
      } catch {
        // Frame-rate metrics are a nicety; duration/dimensions still matter.
      }
    }

    let audioCodec: string | undefined;
    let sampleRate: number | undefined;
    let channels: number | undefined;
    if (audioTrack) {
      audioCodec = (await audioTrack.getCodecParameterString()) ?? (await audioTrack.getCodec()) ?? undefined;
      sampleRate = await audioTrack.getSampleRate();
      channels = await audioTrack.getNumberOfChannels();
    }

    return {
      duration: Number.isFinite(duration) && duration > 0 ? round(duration, 4) : 0,
      width,
      height,
      fps,
      rotation,
      videoCodec,
      audioCodec,
      hasAudio: audioTrack !== null,
      sampleRate,
      channels,
    };
  } finally {
    input.dispose();
  }
}

/** Probe an in-memory file (web/dev File, or a Blob from a finished export). */
export async function probeBlob(file: Blob): Promise<ProbeResult> {
  return probeSource({ file });
}

/** Probe a URL or an OS handle. Handles are resolved through the platform bridge. */
export async function probeUrlOrHandle(urlOrHandle: string, resolver?: MediaHandleResolver | null): Promise<ProbeResult> {
  if (looksLikeUrl(urlOrHandle)) return probeSource({ url: urlOrHandle });
  const previous = resolver ?? null;
  if (previous) {
    // Temporarily prefer the explicitly injected resolver (harnesses/tests).
    const url = previous.mediaUrl(urlOrHandle);
    return probeSource({ url });
  }
  return probeSource({ url: resolveHandleUrl(urlOrHandle) });
}

/** {@link MediaProbe} contract implementation. */
export class MediabunnyProbe implements MediaProbe {
  private readonly resolver: MediaHandleResolver | null;

  constructor(resolver: MediaHandleResolver | null = null) {
    this.resolver = resolver;
  }

  probeFile(file: File): Promise<ProbeResult> {
    return probeBlob(file);
  }

  probePath(path: string): Promise<ProbeResult> {
    return probeUrlOrHandle(path, this.resolver);
  }
}

/** Default probe (uses the app-wide resolver injected via setMediaHandleResolver). */
export function createProbe(resolver: MediaHandleResolver | null = null): MediabunnyProbe {
  return new MediabunnyProbe(resolver);
}
