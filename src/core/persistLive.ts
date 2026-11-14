/**
 * Synchronous persistence for the *live* project.
 *
 * Autosave is debounced (800 ms), which is right while the user keeps editing but
 * wrong the instant the workspace is torn down: importing footage and clicking
 * "Back to projects" inside that window left the library holding the empty
 * pre-import snapshot, so the Recent card read "Empty" / "0 clips" and reopening
 * the project lost the clip. These helpers write immediately instead.
 */
import { getProject, saveProjectToLibrary } from '@/core/library';
import { autosaveLocal } from '@/core/persist';
import { useEditorStore } from '@/core/store';

/** The slice of a project the predicate needs; structural so tests can pass plain objects. */
export interface PersistableProject {
  id: string;
  clips: unknown[];
  media: unknown[];
}

/**
 * Should the live project reach the autosave slot and the library?
 *
 * Yes when it holds real work (clips or media), when it has unsaved edits, or
 * when it is already a library entry (its name and timestamps should stay
 * current). A clean, empty project the library has never seen is deliberately
 * left alone, so a first launch cannot create a phantom "Untitled" entry.
 */
export function shouldPersistLiveProject(
  project: PersistableProject,
  dirty: boolean,
  inLibrary: boolean,
): boolean {
  return project.clips.length > 0 || project.media.length > 0 || dirty || inLibrary;
}

/** True when the library already holds this project id. Never throws. */
function isInLibrary(id: string): boolean {
  try {
    return getProject(id) !== null;
  } catch {
    return false;
  }
}

/**
 * Persist the live project right now: autosave plus library write.
 *
 * Returns true when it wrote. Never throws — persistence is a safety net, not a
 * user-facing failure, so a blocked or quota-full store just reports "no write".
 */
export function persistLiveProject(): boolean {
  try {
    const state = useEditorStore.getState();
    const current = state.project;
    if (!current) return false;
    if (!shouldPersistLiveProject(current, Boolean(state.dirty), isInLibrary(current.id))) return false;
    autosaveLocal(current);
    saveProjectToLibrary(current);
    return true;
  } catch {
    return false;
  }
}
