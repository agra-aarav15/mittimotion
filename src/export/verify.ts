/**
 * Post-export verification: probe the produced bytes with mediabunny and report what
 * the file actually contains. The UI uses this instead of claiming success blindly.
 */
import { probeBlob } from '../media/probe';
import type { ExportVerification } from '../media/types';

export interface VerifyExportOptions {
  /** Expected frame count from the export loop (probe only reports duration/fps). */
  expectedFrames?: number;
  signal?: AbortSignal;
}

/**
 * Probe a finished export blob. Returns `undefined` fields when the container
 * cannot be parsed (e.g. a truncated write) rather than throwing.
 */
export async function verifyExport(
  blob: Blob,
  options: VerifyExportOptions = {},
): Promise<ExportVerification | undefined> {
  if (!(blob instanceof Blob) || blob.size === 0) return undefined;
  if (options.signal?.aborted) return undefined;
  try {
    const probe = await probeBlob(blob);
    const frames =
      options.expectedFrames ??
      (probe.fps && probe.duration > 0 ? Math.round(probe.duration * probe.fps) : undefined);
    return {
      codec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      width: probe.width,
      height: probe.height,
      duration: probe.duration,
      hasAudio: probe.hasAudio,
      frames,
    };
  } catch {
    return undefined;
  }
}

/** Human summary for the export screen, e.g. "H.264 · AAC · 1080x1920 · 12.4s". */
export function describeVerification(verification: ExportVerification | undefined): string {
  if (!verification) return 'Not verified';
  const parts: string[] = [];
  if (verification.codec) parts.push(verification.codec);
  if (verification.audioCodec) parts.push(verification.audioCodec);
  if (verification.width && verification.height) parts.push(`${verification.width}\u00d7${verification.height}`);
  if (verification.duration !== undefined) parts.push(`${verification.duration.toFixed(2)} s`);
  if (verification.frames !== undefined) parts.push(`${verification.frames} frames`);
  return parts.length > 0 ? parts.join(' \u00b7 ') : 'Not verified';
}
