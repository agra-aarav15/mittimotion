/**
 * Path allowlist for the Electron main process.
 *
 * This module is deliberately PURE JavaScript with no `electron` import, so it can be
 * unit-tested in plain Node (`node --test` / vitest) without an Electron runtime.
 *
 * Threat model: the renderer can ask the main process to stream ANY absolute path
 * (`mitti-media://file/?p=...`) or read/write ANY path over `fs:*` IPC. Without an
 * allowlist a compromised renderer could read `C:\Users\...\Cookies` or `/etc/passwd`.
 * Here we only trust paths the user explicitly picked in a native dialog, plus a small
 * set of app-owned roots (userData / autosave dir).
 *
 * Allowed media extensions mirror the renderer's MEDIA_EXTENSIONS list.
 */
import path from 'node:path';

/** Extensions (without a leading dot, lower-case) the media protocol may stream. */
export const MEDIA_EXTENSIONS = [
  'mp4',
  'm4v',
  'mov',
  'webm',
  'mkv',
  'mp3',
  'm4a',
  'aac',
  'wav',
  'ogg',
  'flac',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
];

/**
 * Normalizes a path with `path.resolve()` and lower-cases it on Windows so that
 * comparisons are case-insensitive there.
 *
 * @param {unknown} p
 * @returns {string | null} the normalized path, or null when `p` is not a usable string
 *   (non-string, empty, or containing a NUL byte).
 */
export function normalizePath(p) {
  if (typeof p !== 'string' || p.length === 0) return null;
  if (p.includes('\0')) return null;
  let resolved;
  try {
    resolved = path.resolve(p);
  } catch {
    return null;
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * True when `p` looks like a media file by extension.
 *
 * @param {unknown} p
 * @returns {boolean}
 */
export function isMediaFilePath(p) {
  if (typeof p !== 'string' || p.length === 0) return false;
  const clean = p.split(/[?#]/, 1)[0];
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return false;
  return MEDIA_EXTENSIONS.includes(clean.slice(dot + 1).toLowerCase());
}

/**
 * True for UNC / device paths (`\\server\share`, `//server/share`, `\\?\C:\...`).
 * These are never authorized implicitly through a root; only an explicit dialog pick.
 *
 * @param {string} p
 * @returns {boolean}
 */
function isUncPath(p) {
  return /^[\\/]{2}[^\\/]/.test(p);
}

/**
 * Creates an isolated authorization registry. Each registry owns its own sets so tests
 * (and the smoke suite) never leak authorization into another instance.
 *
 * @returns {{
 *   allowedPaths: Set<string>,
 *   allowedRoots: Set<string>,
 *   allowFilePath: (p: unknown) => boolean,
 *   allowRoot: (p: unknown) => boolean,
 *   isPathAllowed: (target: unknown) => boolean,
 *   forgetPath: (p: unknown) => boolean,
 * }}
 */
export function createPathRegistry() {
  /** @type {Set<string>} */
  const allowedPaths = new Set();
  /** @type {Set<string>} */
  const allowedRoots = new Set();

  /** Registers one exact file path the user authorized (e.g. a dialog pick). */
  function allowFilePath(p) {
    const normalized = normalizePath(p);
    if (!normalized) return false;
    allowedPaths.add(normalized);
    return true;
  }

  /** Registers a directory whose whole subtree is trusted (userData / autosave dir). */
  function allowRoot(p) {
    const normalized = normalizePath(p);
    if (!normalized) return false;
    allowedRoots.add(normalized);
    return true;
  }

  /** Drops a previously authorized path or root (used by tests / cleanup). */
  function forgetPath(p) {
    const normalized = normalizePath(p);
    if (!normalized) return false;
    const removedPath = allowedPaths.delete(normalized);
    const removedRoot = allowedRoots.delete(normalized);
    return removedPath || removedRoot;
  }

  /**
   * @param {unknown} target
   * @returns {boolean} true only when the target is an absolute local path that is either
   *   an explicitly authorized file, exactly a trusted root, or inside a trusted root.
   *   UNC shares are trusted only when explicitly registered.
   */
  function isPathAllowed(target) {
    if (typeof target !== 'string' || target.length === 0) return false;
    if (target.includes('\0')) return false;
    if (!path.isAbsolute(target)) return false;
    const normalized = normalizePath(target);
    if (!normalized) return false;
    if (allowedPaths.has(normalized)) return true;
    if (isUncPath(target)) return false;
    for (const root of allowedRoots) {
      if (normalized === root) return true;
      if (normalized.startsWith(root + path.sep)) return true;
    }
    return false;
  }

  return { allowedPaths, allowedRoots, allowFilePath, allowRoot, isPathAllowed, forgetPath };
}

/**
 * Process-wide default registry used by the module-level convenience helpers.
 * `electron/main.mjs` creates its own instance for clarity.
 */
const defaultRegistry = createPathRegistry();

/** @type {(p: unknown) => boolean} */
export const allowFilePath = defaultRegistry.allowFilePath;
/** @type {(p: unknown) => boolean} */
export const allowRoot = defaultRegistry.allowRoot;
/** @type {(target: unknown) => boolean} */
export const isPathAllowed = defaultRegistry.isPathAllowed;
/** @type {(p: unknown) => boolean} */
export const forgetPath = defaultRegistry.forgetPath;

/**
 * Best-effort authorization of a saved project's media files.
 *
 * Parses `jsonText` (never throws). When the parsed value is an object with a
 * `media` array, every `path` (or legacy `platformHandle`) that is an EXISTING regular
 * file with a known media extension is returned. Non-media, missing, duplicate and
 * malformed entries are never authorized.
 *
 * Predicates are synchronous; this keeps the helper pure and trivially unit-testable.
 * `main.mjs` supplies `statSync(...).isFile()`.
 *
 * @param {unknown} jsonText
 * @param {(p: string) => boolean} isFile
 * @param {(p: string) => boolean} [isMediaFile]
 * @param {unknown} [projectPath] when a non-empty string, `projectDir` (its resolved
 *   parent directory) is reported so the caller can authorize sibling media assets.
 * @returns {{ paths: string[], projectDir?: string }}
 */
export function authorizeProjectMedia(jsonText, isFile, isMediaFile = isMediaFilePath, projectPath) {
  /** @type {{ paths: string[], projectDir?: string }} */
  const result = { paths: [] };
  if (typeof projectPath === 'string' && projectPath.length > 0 && !projectPath.includes('\0')) {
    const resolved = normalizePath(projectPath);
    if (resolved) result.projectDir = path.dirname(resolved);
  }
  if (typeof jsonText !== 'string' || jsonText.length === 0) return result;
  if (typeof isFile !== 'function' || typeof isMediaFile !== 'function') return result;

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return result;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return result;
  const media = /** @type {{ media?: unknown }} */ (parsed).media;
  if (!Array.isArray(media)) return result;

  const seen = new Set();
  for (const entry of media) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate =
      typeof entry.path === 'string'
        ? entry.path
        : typeof entry.platformHandle === 'string'
          ? entry.platformHandle
          : null;
    if (!candidate || candidate.length === 0 || candidate.includes('\0')) continue;
    if (!isMediaFile(candidate)) continue;
    let exists = false;
    try {
      exists = isFile(candidate) === true;
    } catch {
      exists = false;
    }
    if (!exists) continue;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    result.paths.push(candidate);
  }
  return result;
}
