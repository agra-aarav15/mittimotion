/**
 * Shared media picking for the UI.
 *
 * Maps platform-picked files to ImportedFile records (sandbox keys on Android,
 * OS paths / object URLs elsewhere), imports them with the real media engine,
 * and reports per-file outcomes so the UI can show honest partial success
 * instead of an all-or-nothing lie.
 */
import { platform, type PickedFile } from '@/platform';
import { importOneFile } from '@/media/import';
import type { ImportedFile } from '@/media/types';
import type { MediaAsset } from '@/core/types';

const MEDIA_FILTER = [
  {
    name: 'Media',
    extensions: [
      'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi',
      'wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg',
      'png', 'jpg', 'jpeg', 'webp',
    ],
  },
];

export function pickedToImportedFile(file: PickedFile): ImportedFile {
  return {
    name: file.name,
    size: file.size,
    mime: file.mime,
    ...(file.local ? { assetKey: file.handle } : { path: file.handle }),
  };
}

export interface PickImportResult {
  imported: MediaAsset[];
  failed: Array<{ name: string; message: string }>;
  cancelled: boolean;
}

/** Open the picker and import everything chosen. Never throws. */
export async function pickAndImportMedia(): Promise<PickImportResult> {
  let picked: PickedFile[];
  try {
    picked = await platform.pickMediaFiles(MEDIA_FILTER);
  } catch (error) {
    return {
      imported: [],
      failed: [],
      cancelled: error instanceof Error && error.name === 'AbortError',
    };
  }
  if (picked.length === 0) return { imported: [], failed: [], cancelled: true };

  const files = picked.map(pickedToImportedFile);
  const outcomes = await Promise.all(
    files.map(async (file) => {
      try {
        return { file, asset: await importOneFile(file), message: undefined as string | undefined };
      } catch (error) {
        return { file, asset: undefined, message: error instanceof Error ? error.message : String(error) };
      }
    }),
  );

  return {
    imported: outcomes.filter((o) => o.asset).map((o) => o.asset!),
    failed: outcomes.filter((o) => o.message).map((o) => ({ name: o.file.name, message: o.message! })),
    cancelled: false,
  };
}

/** Import files dropped from the OS (drag-and-drop from Windows Explorer / Finder / Web). */
export async function importRawFiles(rawFiles: File[]): Promise<PickImportResult> {
  if (rawFiles.length === 0) return { imported: [], failed: [], cancelled: true };
  const files: ImportedFile[] = rawFiles.map((file) => ({
    name: file.name,
    size: file.size,
    mime: file.type || 'application/octet-stream',
    file,
    path: (file as File & { path?: string }).path,
  }));
  const outcomes = await Promise.all(
    files.map(async (file) => {
      try {
        return { file, asset: await importOneFile(file), message: undefined as string | undefined };
      } catch (error) {
        return { file, asset: undefined, message: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
  return {
    imported: outcomes.filter((o) => o.asset).map((o) => o.asset!),
    failed: outcomes.filter((o) => o.message).map((o) => ({ name: o.file.name, message: o.message! })),
    cancelled: false,
  };
}
