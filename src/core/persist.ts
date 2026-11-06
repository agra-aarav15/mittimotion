/**
 * Project persistence.
 *
 * Desktop (Electron): pick a path and write the project JSON through the
 * platform bridge. Web: autosave to localStorage and offer a manual download.
 * Projects are plain JSON (schema-validated on load), so nothing is locked to
 * this app.
 */
import type { Project } from './types';
import { safeParseProject } from './schema';
import { platform } from '../platform';

const AUTOSAVE_KEY = 'mittimotion:autosave:v1';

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

/** Best-effort autosave (web). Desktop uses the native file. */
export function autosaveLocal(project: Project): void {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
  } catch {
    // Storage full or blocked — autosave is optional, never fatal.
  }
}

export function loadAutosave(): Project | null {
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    if (!text) return null;
    return parseProjectText(text).project;
  } catch {
    return null;
  }
}
