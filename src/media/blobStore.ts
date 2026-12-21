/**
 * Browser-mode media persistence (IndexedDB).
 *
 * In the browser build an imported file is referenced by a `blob:` object URL,
 * which only lives for the session. This module stores the file bytes in
 * IndexedDB under the media asset id, so after a page reload the bytes can be
 * turned back into a fresh object URL and the preview + export keep working.
 *
 * Desktop and Android builds reference real paths / app-storage keys, so they
 * never touch this store. Every call is best-effort and never throws: a browser
 * with IndexedDB blocked simply keeps the old session-only behaviour.
 */
import type { MediaAsset, Project } from '../core/types';

const DB_NAME = 'mittimotion-media';
const STORE_NAME = 'blobs';
const DB_VERSION = 1;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function isSessionBlobHandle(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('blob:');
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => {
        const db = request.result;
        // A newer tab upgrading the schema closes this connection; forget the
        // cached promise so the next call reopens.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** Store one imported file's bytes under its media asset id. Resolves false on any failure. */
export async function saveMediaBlob(id: string, blob: Blob): Promise<boolean> {
  const db = await openDb();
  if (!db || !id || blob.size === 0) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/** Read one stored file back. Resolves null when it was never stored or storage failed. */
export async function loadMediaBlob(id: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db || !id) return null;
  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).get(id);
      request.onsuccess = () => {
        const value: unknown = request.result;
        resolve(value instanceof Blob ? value : null);
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Remove one stored file (housekeeping; unused rows are harmless). */
export async function deleteMediaBlob(id: string): Promise<void> {
  const db = await openDb();
  if (!db || !id) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Give every session-blob media asset in `project` a live object URL again.
 *
 * Assets whose handle is a real path / URL / app key, or that have no stored
 * bytes, are returned untouched. Returns the original project object when
 * nothing changed, so callers can compare by identity.
 */
export async function hydrateProjectMedia(project: Project): Promise<Project> {
  if (!hasIndexedDb() || !Array.isArray(project.media) || project.media.length === 0) return project;
  let changed = false;
  const media: MediaAsset[] = await Promise.all(
    project.media.map(async (asset) => {
      const handle = isSessionBlobHandle(asset.url) ? asset.url : asset.path;
      if (!isSessionBlobHandle(handle)) return asset;
      const blob = await loadMediaBlob(asset.id);
      if (!blob) return asset;
      let fresh: string;
      try {
        fresh = URL.createObjectURL(blob);
      } catch {
        return asset;
      }
      changed = true;
      const next: MediaAsset = { ...asset };
      if (isSessionBlobHandle(next.url)) next.url = fresh;
      if (isSessionBlobHandle(next.path)) next.path = fresh;
      return next;
    }),
  );
  return changed ? { ...project, media } : project;
}
