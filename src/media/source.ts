/**
 * Media source plumbing: turns a File / object URL / desktop path / Android asset key
 * into something mediabunny can read, without knowing which platform shell we run in.
 *
 * Platform access goes through the injected {@link MediaHandleResolver}. The app wires
 * this to `getPlatform()` (src/platform) at startup; tests and headless harnesses can
 * inject their own. Nothing here touches the DOM at import time.
 */
import { ALL_FORMATS, BlobSource, Input, UrlSource } from 'mediabunny';
import type { MediaAsset } from '../core/types';
import type { ImportedFile } from './types';

/** A readable media source: either an in-memory File/Blob or a URL. */
export type MediaSourceInput = { file: Blob } | { url: string };

/** How media handles (desktop paths, Android asset keys) become readable URLs. */
export interface MediaHandleResolver {
  /** Read-stream URL for `<video>`, `fetch()` and ranged reads. */
  mediaUrl(handle: string): string;
  /** Whole-file bytes (needed for small assets: images, waveform fallback). */
  readBytes(handle: string): Promise<ArrayBuffer>;
}

const URL_LIKE = /^(blob:|https?:|file:|data:|mitti-media:|capacitor-file:)/i;

let resolverOverride: MediaHandleResolver | null = null;

/** App bootstrap (Lead wiring) injects the platform-backed resolver once. */
export function setMediaHandleResolver(resolver: MediaHandleResolver | null): void {
  resolverOverride = resolver;
}

export function getMediaHandleResolver(): MediaHandleResolver | null {
  return resolverOverride;
}

/** True when a string is already a usable media URL rather than an OS path/key. */
export function looksLikeUrl(value: string): boolean {
  return URL_LIKE.test(value) && !/^[a-zA-Z]:[\\/]/.test(value);
}

/**
 * Resolve a handle to a URL, or throw an honest error explaining what is missing.
 * `handle` is an OS path on desktop or an app-storage key on Android.
 */
export function resolveHandleUrl(handle: string): string {
  if (looksLikeUrl(handle)) return handle;
  const resolver = resolverOverride;
  if (!resolver) {
    throw new Error(
      `No media handle resolver is wired: cannot read "${handle}" on this platform. ` +
        'The app must call setMediaHandleResolver() with the platform bridge.',
    );
  }
  return resolver.mediaUrl(handle);
}

/** Resolve bytes for a handle. */
export async function readHandleBytes(handle: string): Promise<ArrayBuffer> {
  if (looksLikeUrl(handle)) {
    const response = await fetch(handle);
    if (!response.ok) throw new Error(`Could not read media URL (HTTP ${response.status})`);
    return response.arrayBuffer();
  }
  const resolver = resolverOverride;
  if (!resolver) {
    throw new Error(
      `No media handle resolver is wired: cannot read "${handle}" on this platform.`,
    );
  }
  return resolver.readBytes(handle);
}

/** Source for a platform-picked file ({@link ImportedFile}). */
export function sourceForImportedFile(file: ImportedFile): MediaSourceInput {
  if (file.file) return { file: file.file };
  if (file.path) return { url: resolveHandleUrl(file.path) };
  if (file.assetKey) return { url: resolveHandleUrl(file.assetKey) };
  throw new Error(`Imported file "${file.name}" has no file, path or assetKey.`);
}

/** Source for a project MediaAsset. */
export function sourceForAsset(asset: MediaAsset): MediaSourceInput {
  if (asset.url) return { url: asset.url };
  if (asset.path) return { url: resolveHandleUrl(asset.path) };
  if (asset.assetKey) return { url: resolveHandleUrl(asset.assetKey) };
  throw new Error(`Media asset "${asset.name}" has no url, path or assetKey.`);
}

/** Best-effort cache key for a source (used by decode/audio caches). */
export function sourceKey(source: MediaSourceInput): string {
  if ('url' in source) return `url:${source.url}`;
  const blob = source.file as Blob & { name?: string };
  return `blob:${blob.name ?? 'anon'}:${blob.size}:${blob.type}`;
}

/** Create a mediabunny Input for a source. Caller owns `input.dispose()`. */
export function inputForSource(source: MediaSourceInput): Input {
  return new Input({
    source: 'file' in source ? new BlobSource(source.file) : new UrlSource(source.url),
    formats: ALL_FORMATS,
  });
}

/**
 * Read a File/Blob without caring whether it is a File or a plain Blob.
 * (Blob.arrayBuffer exists everywhere the app runs.)
 */
export async function readSourceBytes(source: MediaSourceInput): Promise<ArrayBuffer> {
  if ('file' in source) return source.file.arrayBuffer();
  return readHandleBytes(source.url);
}
