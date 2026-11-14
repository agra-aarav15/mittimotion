/**
 * Project persistence.
 *
 * Desktop (Electron): pick a path and write the project JSON through the
 * platform bridge. Web: autosave to localStorage and offer a manual download.
 * Projects are plain JSON (schema-validated on load), so nothing is locked to
 * this app.
 */
import type { MediaAsset, Project } from './types';
import { safeParseProject } from './schema';
import { platform } from '../platform';

/**
 * localStorage key for the web/desktop fallback autosave (unchanged since v1).
 * Exported so tests and diagnostics reference the exact key.
 */
export const AUTOSAVE_KEY = 'mittimotion:autosave:v1';
/** Crash-safe desktop autosave file written inside `platform.autosaveDir`. */
export const AUTOSAVE_FILE_NAME = 'autosave.mitti.json';

export interface SaveResult {
  ok: boolean;
  path?: string;
  message?: string;
}

/** Save to a user-chosen file (desktop) or trigger a download (web). */
export async function saveProjectAs(project: Project): Promise<SaveResult> {
  const text = JSON.stringify(project, null, 2);
  const fileName = `${project.name.replace(/[^\w.-]+/g, '_') || 'mittimotion'}.mitti.json`;
  try {
    const path = await platform.pickSavePath(fileName);
    if (!path) return { ok: false, message: 'Save cancelled.' };
    await platform.writeTextFile(path, text);
    return { ok: true, path };
  } catch {
    // Web fallback: download through a temporary anchor.
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    return { ok: true, path: fileName };
  }
}

/** Open a project file from disk. */
export async function openProjectFile(): Promise<{ project: Project | null; message?: string }> {
  try {
    const path = await platform.pickOpenPath([{ name: 'MittiMotion project', extensions: ['json'] }]);
    if (!path) return { project: null, message: 'Open cancelled.' };
    const text = await platform.readTextFile(path);
    return parseProjectText(text);
  } catch {
    return { project: null, message: 'Could not read that file.' };
  }
}

export function parseProjectText(text: string): { project: Project | null; message?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { project: null, message: 'That file is not valid JSON.' };
  }
  const parsed = safeParseProject(raw);
  if (!parsed.ok) return { project: null, message: parsed.issues.join('; ') };
  return { project: parsed.project };
}

// ---------------------------------------------------------------------------
// Autosave: localStorage (web/mobile + desktop fallback) and, on desktop, a
// crash-safe JSON file inside `platform.autosaveDir`.
// ---------------------------------------------------------------------------

/** True for the browser storage-quota errors we can recover from by shrinking. */
function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: unknown; code?: unknown; message?: unknown };
  if (candidate.name === 'QuotaExceededError') return true;
  if (candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (candidate.code === 22 || candidate.code === 1014) return true;
  return typeof candidate.message === 'string' && candidate.message.includes('NS_ERROR_DOM_QUOTA_REACHED');
}

/**
 * Compact copy used as the last-resort localStorage write: drops heavy inline
 * thumbnails only. Clips, tracks, media ids, waveforms and durations all survive,
 * so the edit timeline is never lost to a storage quota.
 */
function compactProject(project: Project): Project {
  return {
    ...project,
    media: project.media.map((asset): MediaAsset => {
      if (!asset.thumbnailDataUrl) return asset;
      const { thumbnailDataUrl: _dropped, ...rest } = asset;
      return rest;
    }),
  };
}

/** Writes the autosave to localStorage, shrinking on quota errors. Never throws. */
function writeLocalAutosave(project: Project): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
    return;
  } catch (error) {
    if (!isQuotaExceededError(error)) return;
  }
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(compactProject(project)));
  } catch {
    // Storage still full or blocked — autosave is optional, never fatal.
  }
}

/** Absolute-ish path of the desktop autosave file, or null when unavailable. */
function autosaveFilePath(): string | null {
  let dir: string | null | undefined;
  try {
    dir = platform.autosaveDir;
  } catch {
    return null;
  }
  if (typeof dir !== 'string' || dir.length === 0) return null;
  const sep = dir.includes('\\') ? '\\' : '/';
  const base = dir.endsWith(sep) ? dir.slice(0, -1) : dir;
  return `${base}${sep}${AUTOSAVE_FILE_NAME}`;
}

/**
 * Serializes desktop autosave writes: a module-level promise chain guarantees two
 * concurrent autosaves can never interleave (and therefore never corrupt the file).
 * Failures are swallowed — autosave must never surface as an app error.
 */
let autosaveWriteChain: Promise<void> = Promise.resolve();
function enqueueAutosaveFileWrite(filePath: string, text: string): Promise<void> {
  const next = autosaveWriteChain
    .then(() => platform.writeTextFile(filePath, text))
    .catch(() => undefined);
  autosaveWriteChain = next;
  return next;
}

/**
 * Best-effort synchronous autosave. Always writes localStorage first (with the
 * quota fallback), then fires the desktop file write without awaiting it.
 */
export function autosaveLocal(project: Project): void {
  writeLocalAutosave(project);
  const filePath = autosaveFilePath();
  if (!filePath) return;
  void enqueueAutosaveFileWrite(filePath, JSON.stringify(project)).catch(() => undefined);
}

/**
 * Awaits persistence. Desktop builds also write `${autosaveDir}/autosave.mitti.json`
 * (serialized) in addition to localStorage, so a crash cannot lose the timeline.
 */
export async function autosaveProject(project: Project): Promise<void> {
  writeLocalAutosave(project);
  const filePath = autosaveFilePath();
  if (!filePath) return;
  await enqueueAutosaveFileWrite(filePath, JSON.stringify(project));
}

/** Synchronous localStorage autosave read (web/mobile/desktop fallback). */
export function loadAutosave(): Project | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    if (!text) return null;
    return parseProjectText(text).project;
  } catch {
    return null;
  }
}

/**
 * Reads the newest valid autosave: the desktop `autosaveDir` file when present and
 * strictly newer than localStorage, otherwise the localStorage copy. Falls back
 * cleanly on web/mobile, or when the file is missing, unreadable or invalid.
 */
export async function loadLatestAutosave(): Promise<Project | null> {
  const local = loadAutosave();
  const filePath = autosaveFilePath();
  if (!filePath) return local;

  let desktop: Project | null = null;
  try {
    const text = await platform.readTextFile(filePath);
    desktop = parseProjectText(text).project;
  } catch {
    desktop = null;
  }
  if (!desktop) return local;
  if (!local) return desktop;
  return desktop.updatedAt > local.updatedAt ? desktop : local;
}
