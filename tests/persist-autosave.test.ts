/**
 * Contract tests for crash-safe persistence (docs/WORK-DEEPSEEK.md Task 3/7).
 *
 * Both storage tiers are faked in memory:
 *  - `globalThis.localStorage` is a Map-backed Storage whose `setItem` can be
 *    made to throw a quota error for the full payload only;
 *  - the platform bridge's `autosaveDir` + `writeTextFile` / `readTextFile`.
 * Nothing here touches the real disk or a browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  autosaveLocal,
  autosaveProject,
  loadAutosave,
  loadLatestAutosave,
  parseProjectText,
} from '@/core/persist';
import { resetPlatform, setPlatformOverride, type AppPlatform } from '@/platform';
import { createClip, createDefaultProject } from '@/core/project';
import type { MediaAsset, Project } from '@/core/types';

const AUTOSAVE_KEY = 'mittimotion:autosave:v1';
const AUTOSAVE_DIR = 'C:\\fake\\autosave';
const AUTOSAVE_FILE = `${AUTOSAVE_DIR}\\autosave.mitti.json`;

interface FakeBridge {
  files: Map<string, string>;
  writes: Array<{ path: string; text: string }>;
}

/** Installs a Map-backed localStorage; `failOn` decides which writes throw quota. */
function installLocalStorage(failOn?: (value: string) => boolean): void {
  const map = new Map<string, string>();
  const storage = {
    get length(): number {
      return map.size;
    },
    clear(): void {
      map.clear();
    },
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number): string | null {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    setItem(key: string, value: string): void {
      if (failOn?.(value)) {
        const error = new Error('Quota exceeded for the full autosave payload');
        error.name = 'QuotaExceededError';
        throw error;
      }
      map.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage as unknown as Storage,
    configurable: true,
    writable: true,
  });
}

/** Installs a fake bridge. `undefined` leaves `autosaveDir` absent entirely. */
function installBridge(autosaveDir: string | null | undefined): FakeBridge {
  const files = new Map<string, string>();
  const writes: Array<{ path: string; text: string }> = [];
  const methods = {
    writeTextFile: async (path: string, text: string): Promise<void> => {
      writes.push({ path, text });
      files.set(path, text);
    },
    readTextFile: async (path: string): Promise<string> => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
      return value;
    },
  };
  const bridge = (autosaveDir === undefined ? methods : { ...methods, autosaveDir }) as unknown as AppPlatform;
  setPlatformOverride(bridge);
  return { files, writes };
}

function makeAsset(id: string, withThumbnail: boolean): MediaAsset {
  return {
    id,
    kind: 'video',
    name: `Asset ${id}`,
    fileName: `${id}.mp4`,
    duration: 4,
    importedAt: 1_700_000_000_000,
    peaks: [0.25, 0.75],
    ...(withThumbnail ? { thumbnailDataUrl: 'data:image/png;base64,VEhVTUI=' } : {}),
  };
}

/** Saved project with two media assets and two clips, valid for safeParseProject. */
function makeProject(id: string, updatedAt: number, withThumbnails = false): Project {
  const project = { ...createDefaultProject('Autosave'), id, updatedAt };
  project.media = [makeAsset('media-a', withThumbnails), makeAsset('media-b', withThumbnails)];
  project.clips = [
    createClip({ id: 'clip-a', trackId: 'video', kind: 'video', mediaId: 'media-a', start: 0, duration: 2 }),
    createClip({ id: 'clip-b', trackId: 'video', kind: 'video', mediaId: 'media-b', start: 2, duration: 2 }),
  ];
  return project;
}

function storedProject(): Project {
  const text = localStorage.getItem(AUTOSAVE_KEY);
  expect(text).not.toBeNull();
  return JSON.parse(text!) as Project;
}

beforeEach(() => {
  installLocalStorage();
});

afterEach(() => {
  resetPlatform();
  Reflect.deleteProperty(globalThis, 'localStorage');
});

describe('parseProjectText', () => {
  it('accepts a valid project and rejects invalid JSON', () => {
    const project = makeProject('parse-ok', 1);
    expect(parseProjectText(JSON.stringify(project)).project?.id).toBe('parse-ok');
    expect(parseProjectText('not json').project).toBeNull();
  });
});

describe('autosaveLocal', () => {
  it('writes localStorage and fires the desktop file write', async () => {
    const bridge = installBridge(AUTOSAVE_DIR);
    const project = makeProject('local-1', 10);

    autosaveLocal(project);

    expect(storedProject().id).toBe('local-1');
    await vi.waitFor(() => {
      expect(bridge.writes).toHaveLength(1);
    });
    expect(bridge.writes[0].path).toBe(AUTOSAVE_FILE);
    expect(JSON.parse(bridge.writes[0].text)).toEqual(project);
  });

  it('still writes localStorage when no autosaveDir exists', () => {
    installBridge(null);
    autosaveLocal(makeProject('local-web', 11));
    expect(storedProject().id).toBe('local-web');
  });
});

describe('autosaveProject', () => {
  it('awaits the desktop file write and updates localStorage', async () => {
    const bridge = installBridge(AUTOSAVE_DIR);
    const project = makeProject('await-1', 12);

    await autosaveProject(project);

    expect(bridge.writes).toHaveLength(1);
    expect(bridge.writes[0].path).toBe(AUTOSAVE_FILE);
    expect(JSON.parse(bridge.files.get(AUTOSAVE_FILE) ?? 'null')).toEqual(project);
    expect(storedProject().id).toBe('await-1');
  });
});

describe('loadLatestAutosave', () => {
  it('returns the desktop copy when it is strictly newer', async () => {
    const bridge = installBridge(AUTOSAVE_DIR);
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(makeProject('from-local', 100)));
    bridge.files.set(AUTOSAVE_FILE, JSON.stringify(makeProject('from-desktop', 200)));

    const latest = await loadLatestAutosave();
    expect(latest?.id).toBe('from-desktop');
  });

  it('returns the localStorage copy when it is newer', async () => {
    const bridge = installBridge(AUTOSAVE_DIR);
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(makeProject('from-local', 300)));
    bridge.files.set(AUTOSAVE_FILE, JSON.stringify(makeProject('from-desktop', 200)));

    const latest = await loadLatestAutosave();
    expect(latest?.id).toBe('from-local');
  });

  it('prefers localStorage when both copies are equally old', async () => {
    const bridge = installBridge(AUTOSAVE_DIR);
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(makeProject('from-local', 200)));
    bridge.files.set(AUTOSAVE_FILE, JSON.stringify(makeProject('from-desktop', 200)));

    const latest = await loadLatestAutosave();
    expect(latest?.id).toBe('from-local');
  });

  it('falls back to loadAutosave when autosaveDir is null or absent', async () => {
    installBridge(null);
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(makeProject('web-fallback', 50)));
    expect((await loadLatestAutosave())?.id).toBe('web-fallback');

    installBridge(undefined);
    expect((await loadLatestAutosave())?.id).toBe('web-fallback');
  });

  it('falls back to loadAutosave when the desktop file is missing or invalid', async () => {
    const bridge = installBridge(AUTOSAVE_DIR);
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(makeProject('local-fallback', 50)));

    // Missing file: readTextFile rejects.
    expect((await loadLatestAutosave())?.id).toBe('local-fallback');

    // Unparsable / schema-invalid file: parseProjectText yields null.
    bridge.files.set(AUTOSAVE_FILE, 'not json at all');
    expect((await loadLatestAutosave())?.id).toBe('local-fallback');
    bridge.files.set(AUTOSAVE_FILE, JSON.stringify({ schemaVersion: 2, id: 'incomplete' }));
    expect((await loadLatestAutosave())?.id).toBe('local-fallback');
  });

  it('uses the desktop copy on desktop when localStorage is empty', async () => {
    const bridge = installBridge(AUTOSAVE_DIR);
    bridge.files.set(AUTOSAVE_FILE, JSON.stringify(makeProject('desktop-only', 5)));
    expect((await loadLatestAutosave())?.id).toBe('desktop-only');
  });
});

describe('QuotaExceededError fallback', () => {
  it('stores a compact copy that keeps every clip and media id but strips thumbnails', () => {
    installLocalStorage((value) => value.includes('thumbnailDataUrl'));
    installBridge(AUTOSAVE_DIR);
    const project = makeProject('quota-1', 20, true);

    autosaveLocal(project);

    const stored = storedProject();
    expect(stored.clips.map((clip) => clip.id)).toEqual(['clip-a', 'clip-b']);
    expect(stored.media.map((asset) => asset.id)).toEqual(['media-a', 'media-b']);
    expect(stored.media.map((asset) => asset.duration)).toEqual([4, 4]);
    expect(stored.media[0].peaks).toEqual([0.25, 0.75]);
    for (const asset of stored.media) {
      expect(asset.thumbnailDataUrl).toBeUndefined();
    }

    // The compact copy is still a valid project, so loadAutosave keeps working.
    const loaded = loadAutosave();
    expect(loaded?.id).toBe('quota-1');
    expect(loaded?.clips).toHaveLength(2);
    for (const asset of loaded?.media ?? []) {
      expect(asset.thumbnailDataUrl).toBeUndefined();
    }
  });

  it('keeps the full payload in the desktop file while localStorage is compacted', async () => {
    installLocalStorage((value) => value.includes('thumbnailDataUrl'));
    const bridge = installBridge(AUTOSAVE_DIR);
    const project = makeProject('quota-2', 21, true);

    await autosaveProject(project);

    const desktopText = bridge.files.get(AUTOSAVE_FILE);
    expect(desktopText).toContain('thumbnailDataUrl');
    expect(storedProject().media[0].thumbnailDataUrl).toBeUndefined();
  });

  it('swallows non-quota storage errors without a compact retry', () => {
    installLocalStorage(() => true); // every write throws a plain Error
    installBridge(null);
    expect(() => autosaveLocal(makeProject('quota-3', 22, true))).not.toThrow();
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBeNull();
    expect(loadAutosave()).toBeNull();
  });
});
