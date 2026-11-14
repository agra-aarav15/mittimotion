/**
 * Contract tests for electron/path-allowlist.mjs (docs/WORK-DEEPSEEK.md Task 2/7).
 *
 * The module is plain ESM with no `electron` import, so it runs unmodified in
 * Node. Predicates are injected everywhere a filesystem probe would be needed:
 * these tests never read or write the real disk.
 */
import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';

interface PathRegistry {
  readonly allowedPaths: Set<string>;
  readonly allowedRoots: Set<string>;
  allowFilePath(p: unknown): boolean;
  allowRoot(p: unknown): boolean;
  isPathAllowed(target: unknown): boolean;
  forgetPath(p: unknown): boolean;
}

interface AuthorizedProjectMedia {
  paths: string[];
  projectDir?: string;
}

interface PathAllowlist {
  MEDIA_EXTENSIONS: string[];
  normalizePath(p: unknown): string | null;
  isMediaFilePath(p: unknown): boolean;
  createPathRegistry(): PathRegistry;
  allowFilePath(p: unknown): boolean;
  allowRoot(p: unknown): boolean;
  isPathAllowed(target: unknown): boolean;
  forgetPath(p: unknown): boolean;
  authorizeProjectMedia(
    jsonText: unknown,
    isFile: (p: string) => boolean,
    isMediaFile?: (p: string) => boolean,
    projectPath?: unknown,
  ): AuthorizedProjectMedia;
}

const allowlist = (await import('../electron/path-allowlist.mjs')) as unknown as PathAllowlist;

const WIN = process.platform === 'win32';
const userDataDir = path.join(os.tmpdir(), 'mitti-userdata');
const autosaveDir = path.join(userDataDir, 'autosave');
const pickedMedia = path.join(os.tmpdir(), 'mitti-picked', 'clip.mp4');

/** A registry with the app-owned roots the real main process seeds. */
function registryWithRoots(): PathRegistry {
  const registry = allowlist.createPathRegistry();
  registry.allowRoot(userDataDir);
  registry.allowRoot(autosaveDir);
  return registry;
}

describe('normalizePath', () => {
  it('returns null for unusable input instead of throwing', () => {
    expect(allowlist.normalizePath('')).toBeNull();
    expect(allowlist.normalizePath(null)).toBeNull();
    expect(allowlist.normalizePath(undefined)).toBeNull();
    expect(allowlist.normalizePath(42)).toBeNull();
    expect(allowlist.normalizePath({})).toBeNull();
    expect(allowlist.normalizePath('evil\0name.mp4')).toBeNull();
  });

  it('resolves and case-normalizes on Windows', () => {
    const raw = path.join(userDataDir, 'Sub', 'clip.mp4');
    const normalized = allowlist.normalizePath(raw);
    expect(normalized).not.toBeNull();
    expect(normalized).toBe(WIN ? raw.toLowerCase() : raw);
  });

  it('resolves traversal segments out of the path', () => {
    const escaped = `${userDataDir}${path.sep}..${path.sep}secret.txt`;
    expect(allowlist.normalizePath(escaped)).toBe(
      WIN ? path.resolve(escaped).toLowerCase() : path.resolve(escaped),
    );
  });
});

describe('isMediaFilePath', () => {
  it('accepts known media extensions regardless of case or query string', () => {
    expect(allowlist.isMediaFilePath('clip.mp4')).toBe(true);
    expect(allowlist.isMediaFilePath('CLIP.MOV')).toBe(true);
    expect(allowlist.isMediaFilePath('song.m4a')).toBe(true);
    expect(allowlist.isMediaFilePath('still.webp?cache=1')).toBe(true);
  });

  it('rejects non-media, extension-less and empty names', () => {
    expect(allowlist.isMediaFilePath('project.mitti.json')).toBe(false);
    expect(allowlist.isMediaFilePath('notes.txt')).toBe(false);
    expect(allowlist.isMediaFilePath('clip')).toBe(false);
    expect(allowlist.isMediaFilePath('')).toBe(false);
    expect(allowlist.isMediaFilePath(null)).toBe(false);
  });

  it('lists 16 media extensions', () => {
    expect(allowlist.MEDIA_EXTENSIONS).toContain('mp4');
    expect(allowlist.MEDIA_EXTENSIONS).toContain('webp');
    expect(allowlist.MEDIA_EXTENSIONS).toHaveLength(16);
  });
});

describe('createPathRegistry().isPathAllowed', () => {
  it('accepts exact roots and files inside an allowed root', () => {
    const registry = registryWithRoots();
    expect(registry.isPathAllowed(userDataDir)).toBe(true);
    expect(registry.isPathAllowed(autosaveDir)).toBe(true);
    expect(registry.isPathAllowed(path.join(userDataDir, 'settings.json'))).toBe(true);
    expect(registry.isPathAllowed(path.join(autosaveDir, 'autosave.mitti.json'))).toBe(true);
    expect(registry.isPathAllowed(path.join(userDataDir, 'nested', 'deep', 'clip.mp4'))).toBe(true);
  });

  it('accepts a path registered by a dialog and rejects it before registration', () => {
    const registry = registryWithRoots();
    expect(registry.isPathAllowed(pickedMedia)).toBe(false);
    expect(registry.allowFilePath(pickedMedia)).toBe(true);
    expect(registry.isPathAllowed(pickedMedia)).toBe(true);
    expect(registry.allowedPaths.size).toBe(1);
  });

  it('rejects system paths outside every root', () => {
    const registry = registryWithRoots();
    expect(registry.isPathAllowed('/etc/passwd')).toBe(false);
    expect(registry.isPathAllowed('C:\\Windows\\win.ini')).toBe(false);
    expect(registry.isPathAllowed('/etc/passwd\0')).toBe(false);
  });

  it('rejects traversal that escapes an allowed root', () => {
    const registry = registryWithRoots();
    expect(registry.isPathAllowed(`${userDataDir}${path.sep}..${path.sep}secret.txt`)).toBe(false);
    expect(registry.isPathAllowed(`${autosaveDir}${path.sep}..${path.sep}..${path.sep}secret.txt`)).toBe(false);
    // A path that merely *starts with* the root's characters is not inside it.
    expect(registry.isPathAllowed(`${userDataDir}-evil${path.sep}clip.mp4`)).toBe(false);
  });

  it('rejects non-absolute names, empty values, null bytes and non-strings', () => {
    const registry = registryWithRoots();
    expect(registry.isPathAllowed('clip.mp4')).toBe(false);
    expect(registry.isPathAllowed('relative/path/clip.mp4')).toBe(false);
    expect(registry.isPathAllowed('')).toBe(false);
    expect(registry.isPathAllowed(`${userDataDir}${path.sep}evil\0.mp4`)).toBe(false);
    expect(registry.isPathAllowed(null)).toBe(false);
    expect(registry.isPathAllowed(42)).toBe(false);
  });

  it('rejects UNC shares unless explicitly registered', () => {
    const registry = registryWithRoots();
    expect(registry.isPathAllowed('\\\\server\\share\\clip.mp4')).toBe(false);
    expect(registry.isPathAllowed('//server/share/clip.mp4')).toBe(false);
    if (WIN) {
      // A dialog pick is the only way a UNC share becomes trusted.
      expect(registry.allowFilePath('\\\\server\\share\\clip.mp4')).toBe(true);
      expect(registry.isPathAllowed('\\\\server\\share\\clip.mp4')).toBe(true);
    }
  });

  it('isolates registries from each other', () => {
    const first = createRegistry();
    first.allowFilePath(pickedMedia);
    const second = allowlist.createPathRegistry();
    expect(first.isPathAllowed(pickedMedia)).toBe(true);
    expect(second.isPathAllowed(pickedMedia)).toBe(false);
  });

  it('forgetPath removes a previously authorized path', () => {
    const registry = createRegistry();
    registry.allowFilePath(pickedMedia);
    expect(registry.forgetPath(pickedMedia)).toBe(true);
    expect(registry.isPathAllowed(pickedMedia)).toBe(false);
  });
});

function createRegistry(): PathRegistry {
  return allowlist.createPathRegistry();
}

describe('authorizeProjectMedia', () => {
  const existing = new Set([
    path.join(userDataDir, 'media', 'clip.mp4'),
    path.join(userDataDir, 'media', 'voice.wav'),
    path.join(userDataDir, 'media', 'notes.txt'),
  ]);
  const isFile = (candidate: string): boolean => existing.has(candidate);

  function projectJson(media: unknown): string {
    return JSON.stringify({ schemaVersion: 2, id: 'p1', name: 'Saved project', media });
  }

  it('returns only existing media-extension paths referenced by the payload', () => {
    const clip = path.join(userDataDir, 'media', 'clip.mp4');
    const voice = path.join(userDataDir, 'media', 'voice.wav');
    const notes = path.join(userDataDir, 'media', 'notes.txt');
    const json = projectJson([
      { id: 'm1', path: clip },
      { id: 'm2', platformHandle: voice },
      { id: 'm3', path: path.join(userDataDir, 'media', 'missing.mp4') },
      { id: 'm4', path: notes },
      { id: 'm5', path: clip },
    ]);
    expect(allowlist.authorizeProjectMedia(json, isFile)).toEqual({ paths: [clip, voice] });
  });

  it('honours an injected isMediaFile predicate instead of the extension check', () => {
    const clip = path.join(userDataDir, 'media', 'clip.mp4');
    const notes = path.join(userDataDir, 'media', 'notes.txt');
    const json = projectJson([{ path: clip }, { path: notes }]);
    // Pretend only .txt files are media: the extension check must be bypassed.
    expect(allowlist.authorizeProjectMedia(json, isFile, (p) => p.endsWith('.txt'))).toEqual({
      paths: [notes],
    });
  });

  it('returns no paths for invalid JSON, non-objects or a missing media array', () => {
    expect(allowlist.authorizeProjectMedia('not json', isFile)).toEqual({ paths: [] });
    expect(allowlist.authorizeProjectMedia('', isFile)).toEqual({ paths: [] });
    expect(allowlist.authorizeProjectMedia(JSON.stringify([]), isFile)).toEqual({ paths: [] });
    expect(allowlist.authorizeProjectMedia(JSON.stringify({ media: 'nope' }), isFile)).toEqual({ paths: [] });
    expect(allowlist.authorizeProjectMedia(JSON.stringify({ schemaVersion: 2 }), isFile)).toEqual({ paths: [] });
  });

  it('skips malformed entries, null bytes and files that do not exist', () => {
    const clip = path.join(userDataDir, 'media', 'clip.mp4');
    const json = projectJson([
      null,
      'clip.mp4',
      { id: 'no-path' },
      { path: '' },
      { path: `${clip}\0` },
      { path: path.join(userDataDir, 'media', 'gone.mp4') },
      { path: clip },
    ]);
    expect(allowlist.authorizeProjectMedia(json, isFile)).toEqual({ paths: [clip] });
  });

  it('never authorizes arbitrary non-media system files', () => {
    const systemFile = WIN ? 'C:\\Windows\\win.ini' : '/etc/passwd';
    const works = (candidate: string): boolean => candidate === systemFile;
    const json = projectJson([{ path: systemFile }, { path: `${systemFile}.mp4` }]);
    // Even though both "exist" per the fake predicate, .ini/.passwd are not media.
    expect(allowlist.authorizeProjectMedia(json, works)).toEqual({ paths: [] });
  });

  it('reports the project directory when a project path is supplied', () => {
    const clip = path.join(userDataDir, 'media', 'clip.mp4');
    const projectPath = path.join(userDataDir, 'projects', 'holiday.mitti.json');
    const result = allowlist.authorizeProjectMedia(projectJson([{ path: clip }]), isFile, undefined, projectPath);
    expect(result.paths).toEqual([clip]);
    expect(result.projectDir).toBe(allowlist.normalizePath(path.join(userDataDir, 'projects')));
  });

  it('omits the project directory for absent, empty or unusable project paths', () => {
    const clip = path.join(userDataDir, 'media', 'clip.mp4');
    const json = projectJson([{ path: clip }]);
    expect(allowlist.authorizeProjectMedia(json, isFile).projectDir).toBeUndefined();
    expect(allowlist.authorizeProjectMedia(json, isFile, undefined, '').projectDir).toBeUndefined();
    expect(allowlist.authorizeProjectMedia(json, isFile, undefined, 'p\0.mitti.json').projectDir).toBeUndefined();
  });

  it('reports the project directory even when the payload itself is invalid', () => {
    const projectPath = path.join(userDataDir, 'projects', 'broken.mitti.json');
    const result = allowlist.authorizeProjectMedia('not json', isFile, undefined, projectPath);
    expect(result.paths).toEqual([]);
    expect(result.projectDir).toBe(allowlist.normalizePath(path.join(userDataDir, 'projects')));
  });
});
