/**
 * Extension -> MIME mapping shared by the platform bridges (no DOM/Node deps).
 */
import type { Filter } from './types';

export const MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  json: 'application/json',
  txt: 'text/plain',
};

export function mimeForName(name: string, fallback = 'application/octet-stream'): string {
  const dot = name.lastIndexOf('.');
  if (dot === -1) return fallback;
  return MIME_BY_EXT[name.slice(dot + 1).toLowerCase()] ?? fallback;
}

/** Maps dialog filters onto Android SAF MIME types; undefined means "any file". */
export function filtersToMimeTypes(filters?: Filter[]): string[] | undefined {
  if (!filters?.length) return undefined;
  const types = filters.flatMap((filter) =>
    filter.extensions.map((ext) => mimeForName(`file.${ext.replace(/^\./, '')}`)),
  );
  return [...new Set(types.filter((mime) => mime !== 'application/octet-stream'))];
}
