/**
 * Import pipeline: platform-picked files -> MediaAsset records.
 *
 * Probe (mediabunny) -> thumbnail frame (data URL) -> waveform peaks (~2000) ->
 * MediaAsset. Session URLs are object URLs on web/dev; desktop keeps the absolute
 * path and Android keeps the app-storage key, both resolved later by the bridge.
 */
import { CanvasSink } from 'mediabunny';
import type { MediaAsset, MediaKind } from '../core/types';
import type { ImportedFile, MediaImporter } from './types';
import { inputForSource, sourceForImportedFile, type MediaSourceInput } from './source';
import { saveMediaBlob } from './blobStore';
import { probeSource } from './probe';
import { computeWaveform } from './audio/waveform';

/** Default timeline duration given to a still image. */
export const DEFAULT_IMAGE_DURATION = 5;
const THUMBNAIL_WIDTH = 320;
const DEFAULT_PEAK_BUCKETS = 2000;
/** Guard against importing hour-long files into a waveform pass on low-end machines. */
const MAX_PEAK_SECONDS = 60 * 30;

export interface ImportOptions {
  signal?: AbortSignal;
  thumbnailWidth?: number;
  peakBuckets?: number;
  /** Where in the file to grab the thumbnail, seconds (default: 1s, or mid-file for short media). */
  thumbnailTime?: number;
  /** Skip waveform decoding (fast import / mobile data saving). */
  skipWaveform?: boolean;
  idFactory?: (prefix: string) => string;
  now?: () => number;
}

/** One file's import outcome; `error` is set when the file could not be read. */
export interface ImportOutcome {
  file: ImportedFile;
  asset?: MediaAsset;
  error?: string;
}

function newId(prefix: string): string {
  const cryptoObject = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (typeof cryptoObject?.randomUUID === 'function') return `${prefix}_${cryptoObject.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function guessKind(file: ImportedFile): MediaKind | null {
  const mime = (file.mime || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name)) return 'image';
  if (mime.startsWith('audio/') || /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus)$/i.test(name)) return 'audio';
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(name)) return 'video';
  return null;
}

function sessionUrlFor(file: ImportedFile): string | undefined {
  if (!file.file) return undefined;
  return URL.createObjectURL(file.file);
}

function thumbnailTimeFor(duration: number, requested?: number): number {
  if (requested !== undefined) return Math.max(0, Math.min(requested, Math.max(0, duration - 0.05)));
  if (!(duration > 0)) return 0;
  return Math.min(1, duration / 2);
}

/**
 * Browser mode: keep the imported bytes in IndexedDB under the asset id so a
 * page reload can mint a fresh object URL. Only session blob handles are saved;
 * desktop paths and Android app keys are already durable. Best-effort.
 */
async function persistSessionBytes(asset: MediaAsset, source: MediaSourceInput): Promise<void> {
  const handle = asset.url ?? asset.path;
  if (typeof handle !== 'string' || !handle.startsWith('blob:')) return;
  try {
    const blob = 'file' in source ? source.file : await fetch(source.url).then((response) => response.blob());
    if (blob.size > 0) await saveMediaBlob(asset.id, blob);
  } catch {
    // Persistence is optional: the session blob URL still works until reload.
  }
}

function canvasToDataUrl(canvas: HTMLCanvasElement): string | undefined {
  try {
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}

/** One decoded video frame as a small JPEG data URL. */
async function videoThumbnail(source: MediaSourceInput, duration: number, width: number): Promise<string | undefined> {
  const input = inputForSource(source);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return undefined;
    const sink = new CanvasSink(track, { width, fit: 'cover' });
    const wrapped = await sink.getCanvas(thumbnailTimeFor(duration));
    if (!wrapped) return undefined;
    const height = Math.max(1, Math.round((width * wrapped.canvas.height) / Math.max(1, wrapped.canvas.width)));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(wrapped.canvas, 0, 0, width, height);
    return canvasToDataUrl(canvas);
  } catch {
    return undefined;
  } finally {
    input.dispose();
  }
}

/** Image files become both thumbnail and dimensions. */
async function imageDetails(
  file: ImportedFile,
  source: MediaSourceInput,
  width: number,
): Promise<{ thumbnail?: string; width?: number; height?: number }> {
  try {
    const blob = 'file' in source ? source.file : await fetch(source.url).then((response) => response.blob());
    const bitmap = await createImageBitmap(blob);
    const naturalWidth = bitmap.width;
    const naturalHeight = bitmap.height;
    const targetWidth = Math.min(width, naturalWidth);
    const targetHeight = Math.max(1, Math.round((targetWidth * naturalHeight) / Math.max(1, naturalWidth)));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    let thumbnail: string | undefined;
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
      thumbnail = canvasToDataUrl(canvas);
    }
    bitmap.close();
    return { thumbnail, width: naturalWidth, height: naturalHeight };
  } catch {
    // Fall through to probe-based dimensions (undefined) rather than failing the import.
    void file;
    return {};
  }
}

/**
 * Import one file into a MediaAsset.
 * Throws with a readable message when the file cannot be probed at all.
 */
export async function importOneFile(file: ImportedFile, options: ImportOptions = {}): Promise<MediaAsset> {
  const id = options.idFactory ? options.idFactory('media') : newId('media');
  const now = options.now ? options.now() : Date.now();
  if (options.signal?.aborted) throw new DOMException('Import aborted', 'AbortError');

  const source = sourceForImportedFile(file);
  const kindHint = guessKind(file);
  const asset: MediaAsset = {
    id,
    kind: kindHint ?? 'video',
    name: file.name.replace(/\.[^.]+$/, ''),
    fileName: file.name,
    duration: kindHint === 'image' ? DEFAULT_IMAGE_DURATION : 0,
    importedAt: now,
  };
  if (file.path) asset.path = file.path;
  if (file.assetKey) asset.assetKey = file.assetKey;
  const url = sessionUrlFor(file);
  if (url) asset.url = url;

  if (kindHint === 'image') {
    const details = await imageDetails(file, source, options.thumbnailWidth ?? THUMBNAIL_WIDTH);
    asset.width = details.width;
    asset.height = details.height;
    asset.thumbnailDataUrl = details.thumbnail;
    asset.hasAudio = false;
    await persistSessionBytes(asset, source);
    return asset;
  }

  const probe = await probeSource(source);
  asset.duration = probe.duration;
  asset.width = probe.width;
  asset.height = probe.height;
  asset.fps = probe.fps;
  asset.videoCodec = probe.videoCodec;
  asset.audioCodec = probe.audioCodec;
  asset.hasAudio = probe.hasAudio;
  asset.sampleRate = probe.sampleRate;
  asset.channels = probe.channels;
  asset.kind = kindHint === 'audio' || (!probe.videoCodec && probe.hasAudio) ? 'audio' : 'video';
  if (asset.kind === 'audio') {
    asset.width = undefined;
    asset.height = undefined;
  }

  if (options.signal?.aborted) throw new DOMException('Import aborted', 'AbortError');

  if (asset.kind === 'video' && (asset.width ?? 0) > 0) {
    asset.thumbnailDataUrl = await videoThumbnail(source, probe.duration, options.thumbnailWidth ?? THUMBNAIL_WIDTH);
  }

  if (probe.hasAudio && !options.skipWaveform) {
    try {
      const waveform = await computeWaveform(source, {
        buckets: options.peakBuckets ?? DEFAULT_PEAK_BUCKETS,
        maxSeconds: Math.min(probe.duration, MAX_PEAK_SECONDS),
        signal: options.signal,
      });
      if (waveform) asset.peaks = waveform.peaks;
    } catch {
      // A missing waveform must not fail an otherwise good import.
    }
  }

  await persistSessionBytes(asset, source);
  return asset;
}

/**
 * Import several files. Per-file failures are collected instead of aborting the
 * batch; the contract method returns the assets that succeeded.
 */
export class MediabunnyImporter implements MediaImporter {
  private readonly options: ImportOptions;
  /** Per-file outcomes of the last {importFiles} call (for honest UI error messages). */
  lastOutcomes: ImportOutcome[] = [];

  constructor(options: ImportOptions = {}) {
    this.options = options;
  }

  async importFiles(files: ImportedFile[]): Promise<MediaAsset[]> {
    const outcomes: ImportOutcome[] = [];
    for (const file of files) {
      if (this.options.signal?.aborted) break;
      try {
        const asset = await importOneFile(file, this.options);
        outcomes.push({ file, asset });
      } catch (error) {
        outcomes.push({ file, error: error instanceof Error ? error.message : String(error) });
      }
    }
    this.lastOutcomes = outcomes;
    const assets = outcomes.flatMap((outcome) => (outcome.asset ? [outcome.asset] : []));
    if (assets.length === 0 && outcomes.length > 0) {
      const details = outcomes.map((outcome) => `${outcome.file.name}: ${outcome.error ?? 'unknown error'}`);
      throw new Error(`Could not import any of the selected files. ${details.join('; ')}`);
    }
    return assets;
  }
}

/** Convenience factory. */
export function createImporter(options: ImportOptions = {}): MediabunnyImporter {
  return new MediabunnyImporter(options);
}

/** Import a batch without an instance (small scripts / tests helpers). */
export async function importMediaFiles(files: ImportedFile[], options: ImportOptions = {}): Promise<MediaAsset[]> {
  return createImporter(options).importFiles(files);
}
