/**
 * Editor store: one Zustand store for the project, selection, timeline UI and
 * transport. Every project mutation is one undoable transaction (snapshot
 * history with a 200-step default, so >= 100 steps is guaranteed).
 *
 * The Lead's integration contract lives at the bottom of this file:
 *   - `useEditorStore`                  the hook
 *   - named action functions             applyEditPlan, addMedia, addClip, trimClip,
 *                                        splitClip, moveClip, deleteClip, duplicateClip,
 *                                        setClipProps, setTransition, addTrack, undo, redo,
 *                                        setProjectSettings
 *   - named getters                      getProject, getSelection, getPlayback
 *   - typed selectors + hook wrappers    for React screens
 *
 * Autosave hooks are provided here but the actual disk write belongs to
 * src/app + src/platform; pass `subscribeAutosave({ onSave })`.
 */
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  addMediaToProject,
  applyEditOp,
  applyTransaction,
  duplicateClipInProject,
  removeMediaFromProject,
  removeTrackCascade,
  renameProjectInProject,
  updateTrackInProject,
  type ApplyResult,
} from './commands';
import {
  clipById,
  clipsAtTime,
  clipsOnTrack,
  createClip,
  createDefaultProject,
  projectDuration,
  serializeProject,
  trackById,
  defaultTrackIdForKind,
  findFreeStart,
  mediaById,
  newId,
  mediaDuration,
  touchProject,
  type NewClipInput,
} from './project';
import { PlaybackClockImpl } from './playback';
import { parseEditPlan, safeParseProject } from './schema';
import type { PlaybackClock } from './renderer';
import type {
  AddClipOp,
  Clip,
  EditOp,
  EditPlan,
  MediaAsset,
  Project,
  ProjectSettings,
  Track,
  TrackKind,
  Transition,
} from './types';
import {
  clamp,
  clampClipDuration,
  deepClone,
  deepEqual,
  EPSILON,
  MIN_CLIP_DURATION,
  roundTime,
} from './util';

// ---------------------------------------------------------------------------
// public state types
// ---------------------------------------------------------------------------

export type ScreenId =
  | 'home'
  | 'import'
  | 'editor'
  | 'plan'
  | 'motion'
  | 'captions'
  | 'export'
  | 'settings'
  | 'onboarding';

export interface Selection {
  clipIds: string[];
  trackId: string | null;
}

export interface UiState {
  /** timeline zoom: pixels per second */
  zoom: number;
  /** horizontal timeline scroll in px */
  scroll: number;
  activeScreen: ScreenId;
}

export interface PlaybackState {
  time: number;
  playing: boolean;
}

export interface HistoryEntry {
  id: string;
  label: string;
  at: number;
  before: Project;
  after: Project;
}

export interface HistoryState {
  entries: HistoryEntry[];
  /** index of the last applied entry; -1 = at the beginning */
  index: number;
  limit: number;
}

export interface HistorySummary {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  /** number of undoable steps currently held */
  depth: number;
}

export interface ApplyPlanResult {
  ok: boolean;
  issues: string[];
  warnings: string[];
  planWarnings: string[];
  changed: boolean;
  createdClipIds: string[];
}

export interface LoadResult {
  ok: boolean;
  issues: string[];
}

export interface OpBatchResult {
  changed: boolean;
  warnings: string[];
  createdClipIds: string[];
  createdTrackIds: string[];
}

export type SelectionMode = 'replace' | 'add' | 'toggle';

export const DEFAULT_HISTORY_LIMIT = 200;
export const MIN_ZOOM = 4;
export const MAX_ZOOM = 800;
export const DEFAULT_ZOOM = 80;

// ---------------------------------------------------------------------------
// state + actions
// ---------------------------------------------------------------------------

export interface EditorState {
  project: Project;
  selection: Selection;
  ui: UiState;
  playback: PlaybackState;
  history: HistoryState;
  dirty: boolean;
  lastSavedAt: number | null;
  /** warnings from the most recent command/plan, for honest toasts */
  lastWarnings: string[];

  // project lifecycle
  reset(project?: Project): void;
  newProject(name?: string): void;
  loadProject(project: unknown): LoadResult;
  loadJSON(text: string): LoadResult;
  fromJSON(text: string): LoadResult;
  toJSON(): string;
  setProjectName(name: string): void;

  // media bin
  addMedia(assets: MediaAsset | MediaAsset[]): void;
  removeMedia(mediaId: string): boolean;

  // clips
  addClip(op: AddClipOp): string | null;
  insertClip(input: NewClipInput): string | null;
  addMediaClip(mediaId: string, at?: number, trackId?: string): string | null;
  trimClip(clipId: string, edge: 'start' | 'end', time: number): boolean;
  splitClip(clipId: string, at: number): string | null;
  moveClip(clipId: string, start: number, trackId?: string): boolean;
  deleteClip(clipId: string): boolean;
  deleteClips(clipIds: string[]): number;
  deleteSelection(): number;
  duplicateClip(clipId: string): string | null;
  setClipProps(clipId: string, props: Partial<Clip>): boolean;
  setTransition(clipId: string, edge: 'in' | 'out', transition: Transition | null): boolean;
  setAudio(clipId: string, patch: { volume?: number; muted?: boolean }): boolean;

  // tracks + settings
  addTrack(kind: TrackKind, name?: string): string | null;
  removeTrack(trackId: string): boolean;
  setTrackState(trackId: string, patch: Partial<Pick<Track, 'name' | 'muted' | 'hidden' | 'locked' | 'height'>>): boolean;
  setProjectSettings(settings: Partial<ProjectSettings>): boolean;

  // plans + raw ops
  applyEditPlan(plan: EditPlan | unknown): ApplyPlanResult;
  applyOps(label: string, ops: EditOp[]): OpBatchResult;

  // undo / redo
  undo(): boolean;
  redo(): boolean;
  clearHistory(): void;
  setHistoryLimit(limit: number): void;

  // selection
  setSelection(selection: Partial<Selection>): void;
  selectClip(clipId: string, mode?: SelectionMode): void;
  toggleSelection(clipId: string): void;
  clearSelection(): void;
  selectTrack(trackId: string | null): void;

  // timeline ui
  setZoom(zoom: number): void;
  setScroll(scroll: number): void;
  setActiveScreen(screen: ScreenId): void;

  // transport
  play(): void;
  pause(): void;
  togglePlay(): void;
  seek(time: number): void;
  stepFrame(direction: number): void;

  // save state
  markSaved(at?: number): void;
  setDirty(dirty: boolean): void;
  clearWarnings(): void;
}

const INITIAL_PROJECT = createDefaultProject('Untitled');

const INITIAL_STATE = {
  project: INITIAL_PROJECT,
  selection: { clipIds: [], trackId: null } as Selection,
  ui: { zoom: DEFAULT_ZOOM, scroll: 0, activeScreen: 'home' } as UiState,
  playback: { time: 0, playing: false } as PlaybackState,
  history: { entries: [], index: -1, limit: DEFAULT_HISTORY_LIMIT } as HistoryState,
  dirty: false,
  lastSavedAt: null as number | null,
  lastWarnings: [] as string[],
};

// ---------------------------------------------------------------------------
// module-scope clock wiring
// ---------------------------------------------------------------------------

let ownedClock: PlaybackClockImpl | null = null;
let injectedClock: PlaybackClock | null = null;

function createDefaultClock(): PlaybackClockImpl {
  return new PlaybackClockImpl({
    duration: () => projectDuration(useEditorStore.getState().project),
    fps: () => useEditorStore.getState().project.settings.fps,
    onChange: (time, playing) => {
      useEditorStore.setState((state) => ({ playback: { time, playing } }));
    },
  });
}

/** The clock the transport actions drive. Also used by the audio engine. */
export function getPlaybackClock(): PlaybackClock {
  if (injectedClock) return injectedClock;
  if (!ownedClock) ownedClock = createDefaultClock();
  return ownedClock;
}

/** Inject a clock (tests / audio engine). Pass null to go back to the default. */
export function setPlaybackClock(clock: PlaybackClock | null): void {
  if (ownedClock) {
    ownedClock.dispose();
    ownedClock = null;
  }
  injectedClock = clock;
}

export function disposePlaybackClock(): void {
  if (ownedClock) {
    ownedClock.dispose();
    ownedClock = null;
  }
  if (injectedClock) {
    injectedClock.dispose();
    injectedClock = null;
  }
}

function clampPlayback(playback: PlaybackState, project: Project): PlaybackState {
  const duration = projectDuration(project);
  if (playback.time <= duration + EPSILON) return playback;
  return { time: roundTime(duration), playing: playback.playing };
}

function pruneSelection(project: Project, selection: Selection): Selection {
  const clipIds = selection.clipIds.filter((clipId) => Boolean(clipById(project, clipId)));
  const trackId = selection.trackId && trackById(project, selection.trackId) ? selection.trackId : null;
  if (clipIds.length === selection.clipIds.length && trackId === selection.trackId) return selection;
  return { clipIds, trackId };
}

/** Push one history entry and set the project. Returns the stamped project. */
function pushHistory(
  state: EditorState,
  label: string,
  next: Project,
): { patch: Partial<EditorState>; project: Project } | null {
  if (deepEqual(state.project, next)) return null;
  const now = Date.now();
  const before = state.project;
  const after = touchProject(next, now);
  const kept = state.history.entries.slice(0, state.history.index + 1);
  const entries = [...kept, { id: newId('undo'), label, at: now, before, after }];
  while (entries.length > state.history.limit) entries.shift();
  const project = after;
  return {
    project,
    patch: {
      project,
      history: { ...state.history, entries, index: entries.length - 1 },
      selection: pruneSelection(project, state.selection),
      playback: clampPlayback(state.playback, project),
      dirty: true,
      lastWarnings: [],
    },
  };
}

function settleFromProject(project: Project): Partial<EditorState> {
  return {
    project,
    selection: { clipIds: [], trackId: null },
    playback: { time: 0, playing: false },
    history: { entries: [], index: -1, limit: DEFAULT_HISTORY_LIMIT },
    dirty: false,
  };
}

// ---------------------------------------------------------------------------
// store
// ---------------------------------------------------------------------------

export const useEditorStore = create<EditorState>()((set, get) => {
  function safeSeekClock(time: number): void {
    const clock = injectedClock ?? ownedClock;
    if (!clock) return;
    clock.seek(time);
  }

  function ensureClockInSync(): void {
    const clock = injectedClock ?? ownedClock;
    if (!clock) return;
    const duration = projectDuration(get().project);
    if (clock.time > duration + EPSILON) clock.seek(duration);
  }

  /** Commit a whole project change as one undoable transaction. */
  function commit(next: Project, label: string): boolean {
    const state = get();
    const result = pushHistory(state, label, next);
    if (!result) return false;
    set(result.patch);
    ensureClockInSync();
    return true;
  }

  /** Apply EditOps as one transaction, then commit if anything changed. */
  function runOps(label: string, ops: EditOp[]): OpBatchResult {
    const state = get();
    const outcome = applyTransaction(state.project, ops);
    if (outcome.changed) {
      const result = pushHistory(state, label, outcome.project);
      if (result) set(result.patch);
      ensureClockInSync();
    }
    set({ lastWarnings: outcome.warnings });
    return {
      changed: outcome.changed,
      warnings: outcome.warnings,
      createdClipIds: outcome.createdClipIds,
      createdTrackIds: outcome.createdTrackIds,
    };
  }

  function labelForOp(op: EditOp): string {
    switch (op.op) {
      case 'add_clip':
        return `Add ${op.kind} clip`;
      case 'update_clip':
        return 'Edit clip';
      case 'remove_clip':
        return 'Delete clip';
      case 'move_clip':
        return 'Move clip';
      case 'split_clip':
        return 'Split clip';
      case 'set_transition':
        return 'Set transition';
      case 'add_motion':
        return 'Add motion';
      case 'add_captions':
        return 'Add captions';
      case 'set_audio':
        return 'Set audio';
      case 'apply_style':
        return 'Apply style';
      case 'add_track':
        return 'Add track';
      case 'set_project_settings':
        return 'Project settings';
    }
  }

  return {
    ...INITIAL_STATE,

    // ---- lifecycle --------------------------------------------------------
    reset(project) {
      const next = project ? deepClone(project) : createDefaultProject('Untitled');
      set({
        ...settleFromProject({ ...next, updatedAt: Date.now() }),
        lastWarnings: [],
        lastSavedAt: null,
      });
      safeSeekClock(0);
    },

    newProject(name = 'Untitled') {
      set({
        ...settleFromProject({ ...createDefaultProject(name), updatedAt: Date.now() }),
        lastWarnings: [],
        lastSavedAt: null,
      });
      safeSeekClock(0);
    },

    loadProject(input) {
      const parsed = safeParseProject(input);
      if (!parsed.ok) {
        set({ lastWarnings: parsed.issues });
        return { ok: false, issues: parsed.issues };
      }
      const project = { ...parsed.project, updatedAt: Date.now() };
      set({
        ...settleFromProject(project),
        lastWarnings: [],
        lastSavedAt: null,
      });
      safeSeekClock(0);
      return { ok: true, issues: [] };
    },

    loadJSON(text) {
      try {
        const value: unknown = JSON.parse(text);
        return get().loadProject(value);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, issues: [`not valid JSON: ${message}`] };
      }
    },

    fromJSON(text) {
      return get().loadJSON(text);
    },

    toJSON() {
      return serializeProject(get().project);
    },

    setProjectName(name) {
      commit(renameProjectInProject(get().project, name), 'Rename project');
    },

    // ---- media ------------------------------------------------------------
    addMedia(assets) {
      const list = Array.isArray(assets) ? assets : [assets];
      const next = addMediaToProject(get().project, list);
      if (next === get().project) return;
      commit(next, list.length === 1 ? `Import ${list[0]?.name ?? 'media'}` : `Import ${list.length} files`);
    },

    removeMedia(mediaId) {
      const { project, removedClipIds } = removeMediaFromProject(get().project, mediaId);
      if (removedClipIds.length === 0 && project.media.length === get().project.media.length) return false;
      const changed = commit(project, 'Remove media');
      if (changed) {
        set((state) => ({
          selection: {
            clipIds: state.selection.clipIds.filter((clipId) => Boolean(clipById(project, clipId))),
            trackId: state.selection.trackId,
          },
        }));
      }
      return changed;
    },

    // ---- clips ------------------------------------------------------------
    addClip(op) {
      const result = runOps(labelForOp(op), [op]);
      return result.changed ? (result.createdClipIds[0] ?? null) : null;
    },

    insertClip(input) {
      const state = get();
      const track = trackById(state.project, input.trackId);
      if (!track || track.locked) {
        set({ lastWarnings: ['cannot insert a clip on a missing or locked track'] });
        return null;
      }
      let clip = createClip(input);
      const start = findFreeStart(state.project, input.trackId, clip.start, clip.duration);
      if (Math.abs(start - clip.start) > EPSILON) clip = { ...clip, start };
      const next = { ...state.project, clips: [...state.project.clips, clip] };
      const changed = commit(next, `Insert ${clip.kind} clip`);
      if (!changed) return null;
      set({ selection: { clipIds: [clip.id], trackId: clip.trackId } });
      return clip.id;
    },

    addMediaClip(mediaId, at = 0, trackId) {
      const state = get();
      const media = mediaById(state.project, mediaId);
      if (!media) {
        set({ lastWarnings: [`media "${mediaId}" not found`] });
        return null;
      }
      const kind = media.kind === 'image' ? 'image' : media.kind === 'audio' ? 'audio' : 'video';
      const resolvedTrack = trackId ?? defaultTrackIdForKind(state.project, kind);
      if (!resolvedTrack) {
        set({ lastWarnings: [`no track can hold a ${kind} clip`] });
        return null;
      }
      const duration =
        media.kind === 'image' ? 5 : Math.max(MIN_CLIP_DURATION, media.duration);
      const op: AddClipOp = {
        op: 'add_clip',
        trackId: resolvedTrack,
        kind,
        mediaId,
        start: Math.max(0, at),
        duration,
        in: 0,
      };
      return get().addClip(op);
    },

    trimClip(clipId, edge, time) {
      const clip = clipById(get().project, clipId);
      if (!clip) return false;
      if (edge !== 'start' && edge !== 'end') return false;
      if (!Number.isFinite(time)) return false;
      const minStart = Math.max(0, roundTime(clip.start - clip.in / clip.speed));
      if (edge === 'start') {
        const start = clamp(roundTime(time), minStart, clip.start + clip.duration - MIN_CLIP_DURATION);
        const delta = start - clip.start;
        const duration = roundTime(clip.duration - delta);
        const inPoint = roundTime(Math.max(0, clip.in + delta * clip.speed));
        return get().setClipProps(clipId, { start, duration, in: inPoint });
      }
      const end = clamp(roundTime(time), clip.start + MIN_CLIP_DURATION, clip.start + clip.duration + 1e6);
      const duration = clampClipDuration(end - clip.start);
      return get().setClipProps(clipId, { duration });
    },

    splitClip(clipId, at) {
      const result = runOps('Split clip', [{ op: 'split_clip', clipId, at }]);
      return result.changed ? (result.createdClipIds[0] ?? null) : null;
    },

    moveClip(clipId, start, trackId) {
      const result = runOps('Move clip', [{ op: 'move_clip', clipId, start, trackId }]);
      return result.changed;
    },

    deleteClip(clipId) {
      const result = runOps('Delete clip', [{ op: 'remove_clip', clipId }]);
      return result.changed;
    },

    deleteClips(clipIds) {
      const state = get();
      const ids = [...new Set(clipIds)].filter((clipId) => Boolean(clipById(state.project, clipId)));
      if (ids.length === 0) return 0;
      const before = state.project.clips.length;
      const result = runOps(ids.length === 1 ? 'Delete clip' : `Delete ${ids.length} clips`, ids.map((clipId) => ({
        op: 'remove_clip' as const,
        clipId,
      })));
      return result.changed ? before - get().project.clips.length : 0;
    },

    deleteSelection() {
      const selection = get().selection;
      return get().deleteClips(selection.clipIds);
    },

    duplicateClip(clipId) {
      const state = get();
      const result = duplicateClipInProject(state.project, clipId);
      if (!result) {
        set({ lastWarnings: [`cannot duplicate clip "${clipId}"`] });
        return null;
      }
      const changed = commit(result.project, 'Duplicate clip');
      if (!changed) return null;
      set({ selection: { clipIds: [result.clip.id], trackId: result.clip.trackId } });
      return result.clip.id;
    },

    setClipProps(clipId, props) {
      const result = runOps('Edit clip', [{ op: 'update_clip', clipId, props }]);
      return result.changed;
    },

    setTransition(clipId, edge, transition) {
      const result = runOps('Set transition', [{ op: 'set_transition', clipId, edge, transition }]);
      return result.changed;
    },

    setAudio(clipId, patch) {
      const result = runOps('Set audio', [
        { op: 'set_audio', clipId, volume: patch.volume, muted: patch.muted },
      ]);
      return result.changed;
    },

    // ---- tracks + settings ------------------------------------------------
    addTrack(kind, name) {
      const result = runOps('Add track', [{ op: 'add_track', kind, name }]);
      return result.changed ? (result.createdTrackIds[0] ?? null) : null;
    },

    removeTrack(trackId) {
      if (!trackById(get().project, trackId)) return false;
      return commit(removeTrackCascade(get().project, trackId), 'Remove track');
    },

    setTrackState(trackId, patch) {
      if (!trackById(get().project, trackId)) return false;
      return commit(updateTrackInProject(get().project, trackId, patch), 'Update track');
    },

    setProjectSettings(settings) {
      const result = runOps('Project settings', [{ op: 'set_project_settings', settings }]);
      return result.changed;
    },

    // ---- AI plans + raw op batches ---------------------------------------
    applyEditPlan(plan) {
      const parsed = parseEditPlan(plan);
      if (!parsed.ok) {
        set({ lastWarnings: parsed.issues });
        return {
          ok: false,
          issues: parsed.issues,
          warnings: [],
          planWarnings: [],
          changed: false,
          createdClipIds: [],
        };
      }
      const outcome = runOps(`AI: ${parsed.plan.summary || 'edit plan'}`, parsed.plan.ops);
      return {
        ok: true,
        issues: [],
        warnings: outcome.warnings,
        planWarnings: parsed.plan.warnings ?? [],
        changed: outcome.changed,
        createdClipIds: outcome.createdClipIds,
      };
    },

    applyOps(label, ops) {
      return runOps(label, ops);
    },

    // ---- undo / redo ------------------------------------------------------
    undo() {
      const { history } = get();
      if (history.index < 0) return false;
      const entry = history.entries[history.index];
      if (!entry) return false;
      const project = { ...entry.before, updatedAt: Date.now() };
      set((state) => ({
        project,
        history: { ...state.history, index: state.history.index - 1 },
        selection: pruneSelection(project, state.selection),
        playback: clampPlayback(state.playback, project),
        dirty: true,
        lastWarnings: [],
      }));
      ensureClockInSync();
      return true;
    },

    redo() {
      const { history } = get();
      const entry = history.entries[history.index + 1];
      if (!entry) return false;
      const project = { ...entry.after, updatedAt: Date.now() };
      set((state) => ({
        project,
        history: { ...state.history, index: state.history.index + 1 },
        selection: pruneSelection(project, state.selection),
        playback: clampPlayback(state.playback, project),
        dirty: true,
        lastWarnings: [],
      }));
      ensureClockInSync();
      return true;
    },

    clearHistory() {
      set((state) => ({ history: { ...state.history, entries: [], index: -1 } }));
    },

    setHistoryLimit(limit) {
      const safeLimit = Math.round(clamp(limit, 1, 1000));
      set((state) => {
        const entries = state.history.entries.slice(-safeLimit);
        return {
          history: {
            entries,
            index: Math.min(state.history.index, entries.length - 1),
            limit: safeLimit,
          },
        };
      });
    },

    // ---- selection --------------------------------------------------------
    setSelection(selection) {
      const project = get().project;
      const clipIds = (selection.clipIds ?? get().selection.clipIds)
        .filter((clipId) => Boolean(clipById(project, clipId)))
        .slice(0, 500);
      let trackId = selection.trackId !== undefined ? selection.trackId : get().selection.trackId;
      if (trackId && !trackById(project, trackId)) trackId = null;
      if (clipIds.length === 1) trackId = clipById(project, clipIds[0])?.trackId ?? trackId;
      set({ selection: { clipIds, trackId } });
    },

    selectClip(clipId, mode = 'replace') {
      const state = get();
      const clip = clipById(state.project, clipId);
      if (!clip) return;
      const current = state.selection.clipIds;
      let clipIds: string[];
      if (mode === 'toggle') {
        clipIds = current.includes(clipId) ? current.filter((id) => id !== clipId) : [...current, clipId];
      } else if (mode === 'add') {
        clipIds = current.includes(clipId) ? current : [...current, clipId];
      } else {
        clipIds = [clipId];
      }
      set({ selection: { clipIds, trackId: clip.trackId } });
    },

    toggleSelection(clipId) {
      get().selectClip(clipId, 'toggle');
    },

    clearSelection() {
      set({ selection: { clipIds: [], trackId: null } });
    },

    selectTrack(trackId) {
      const valid = trackId && trackById(get().project, trackId) ? trackId : null;
      set({ selection: { clipIds: [], trackId: valid } });
    },

    // ---- timeline ui ------------------------------------------------------
    setZoom(zoom) {
      if (!Number.isFinite(zoom)) return;
      set((state) => ({ ui: { ...state.ui, zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM) } }));
    },

    setScroll(scroll) {
      if (!Number.isFinite(scroll)) return;
      set((state) => ({ ui: { ...state.ui, scroll: Math.max(0, scroll) } }));
    },

    setActiveScreen(screen) {
      set((state) => ({ ui: { ...state.ui, activeScreen: screen } }));
    },

    // ---- transport --------------------------------------------------------
    play() {
      getPlaybackClock().play();
    },

    pause() {
      const clock = injectedClock ?? ownedClock;
      clock?.pause();
      if (!clock) set((state) => ({ playback: { ...state.playback, playing: false } }));
    },

    togglePlay() {
      const clock = getPlaybackClock();
      if (clock.playing) clock.pause();
      else clock.play();
    },

    seek(time) {
      if (!Number.isFinite(time)) return;
      getPlaybackClock().seek(Math.max(0, time));
    },

    stepFrame(direction) {
      const clock = injectedClock ?? ownedClock;
      if (clock) {
        clock.stepFrames(Math.trunc(direction) || 1);
        return;
      }
      const fps = get().project.settings.fps;
      const frames = Math.round(get().playback.time * fps) + (Math.trunc(direction) || 1);
      set((state) => ({
        playback: { ...state.playback, time: Math.max(0, frames / fps), playing: false },
      }));
    },

    // ---- save state -------------------------------------------------------
    markSaved(at = Date.now()) {
      set({ dirty: false, lastSavedAt: at });
    },

    setDirty(dirty) {
      set({ dirty: Boolean(dirty) });
    },

    clearWarnings() {
      set({ lastWarnings: [] });
    },
  };
});

// ---------------------------------------------------------------------------
// typed selectors (plain functions, usable anywhere)
// ---------------------------------------------------------------------------

export const selectProject = (state: EditorState): Project => state.project;
export const selectSelection = (state: EditorState): Selection => state.selection;
export const selectPlayback = (state: EditorState): PlaybackState => state.playback;
export const selectUi = (state: EditorState): UiState => state.ui;
export const selectHistory = (state: EditorState): HistoryState => state.history;
export const selectLastWarnings = (state: EditorState): string[] => state.lastWarnings;
export const selectDirty = (state: EditorState): boolean => state.dirty;

export const selectProjectDuration = (state: EditorState): number => projectDuration(state.project);
export const selectMediaDuration = (state: EditorState): number => mediaDuration(state.project);
export const selectCanUndo = (state: EditorState): boolean => state.history.index >= 0;
export const selectCanRedo = (state: EditorState): boolean => state.history.index < state.history.entries.length - 1;

export const selectHistorySummary = (state: EditorState): HistorySummary => {
  const entry = state.history.entries[state.history.index];
  const redoEntry = state.history.entries[state.history.index + 1];
  return {
    canUndo: state.history.index >= 0,
    canRedo: state.history.index < state.history.entries.length - 1,
    undoLabel: entry?.label ?? null,
    redoLabel: redoEntry?.label ?? null,
    depth: state.history.index + 1,
  };
};

export const selectClipById =
  (clipId: string) =>
  (state: EditorState): Clip | undefined =>
    clipById(state.project, clipId);

export const selectTrackById =
  (trackId: string) =>
  (state: EditorState): Track | undefined =>
    trackById(state.project, trackId);

export const selectSelectedClips = (state: EditorState): Clip[] =>
  state.selection.clipIds
    .map((clipId) => clipById(state.project, clipId))
    .filter((clip): clip is Clip => Boolean(clip));

export const selectClipsOnTrack =
  (trackId: string) =>
  (state: EditorState): Clip[] =>
    clipsOnTrack(state.project, trackId);

export const selectActiveClips = (state: EditorState): Clip[] =>
  clipsAtTime(state.project, state.playback.time);

export const selectTrackClips = (state: EditorState): Record<string, Clip[]> => {
  const result: Record<string, Clip[]> = {};
  for (const track of state.project.tracks) result[track.id] = clipsOnTrack(state.project, track.id);
  return result;
};

// ---------------------------------------------------------------------------
// React hook wrappers (stable references where possible)
// ---------------------------------------------------------------------------

export function useProject(): Project {
  return useEditorStore(selectProject);
}

export function useSelection(): Selection {
  return useEditorStore(selectSelection);
}

export function usePlaybackState(): PlaybackState {
  return useEditorStore(selectPlayback);
}

export function useUiState(): UiState {
  return useEditorStore(selectUi);
}

export function useHistorySummary(): HistorySummary {
  return useEditorStore(useShallow(selectHistorySummary));
}

export function useSelectedClips(): Clip[] {
  return useEditorStore(useShallow(selectSelectedClips));
}

export function useProjectDuration(): number {
  return useEditorStore(selectProjectDuration);
}

export function useActiveClips(): Clip[] {
  return useEditorStore(useShallow(selectActiveClips));
}

export function useClip(clipId: string): Clip | undefined {
  return useEditorStore((state) => clipById(state.project, clipId));
}

// ---------------------------------------------------------------------------
// stable named action API (Lead integration contract)
// ---------------------------------------------------------------------------

export function getProject(): Project {
  return useEditorStore.getState().project;
}

export function getSelection(): Selection {
  return useEditorStore.getState().selection;
}

export function getPlayback(): PlaybackState {
  return useEditorStore.getState().playback;
}

export function applyEditPlan(plan: EditPlan | unknown): ApplyPlanResult {
  return useEditorStore.getState().applyEditPlan(plan);
}

export function addMedia(assets: MediaAsset | MediaAsset[]): void {
  useEditorStore.getState().addMedia(assets);
}

export function addClip(op: AddClipOp): string | null {
  return useEditorStore.getState().addClip(op);
}

export function trimClip(clipId: string, edge: 'start' | 'end', time: number): boolean {
  return useEditorStore.getState().trimClip(clipId, edge, time);
}

export function splitClip(clipId: string, at: number): string | null {
  return useEditorStore.getState().splitClip(clipId, at);
}

export function moveClip(clipId: string, start: number, trackId?: string): boolean {
  return useEditorStore.getState().moveClip(clipId, start, trackId);
}

export function deleteClip(clipId: string): boolean {
  return useEditorStore.getState().deleteClip(clipId);
}

export function duplicateClip(clipId: string): string | null {
  return useEditorStore.getState().duplicateClip(clipId);
}

export function setClipProps(clipId: string, props: Partial<Clip>): boolean {
  return useEditorStore.getState().setClipProps(clipId, props);
}

export function setTransition(
  clipId: string,
  edge: 'in' | 'out',
  transition: Transition | null,
): boolean {
  return useEditorStore.getState().setTransition(clipId, edge, transition);
}

export function addTrack(kind: TrackKind, name?: string): string | null {
  return useEditorStore.getState().addTrack(kind, name);
}

export function removeTrack(trackId: string): boolean {
  return useEditorStore.getState().removeTrack(trackId);
}

export function setProjectSettings(settings: Partial<ProjectSettings>): boolean {
  return useEditorStore.getState().setProjectSettings(settings);
}

export function undo(): boolean {
  return useEditorStore.getState().undo();
}

export function redo(): boolean {
  return useEditorStore.getState().redo();
}

export function toJSON(): string {
  return useEditorStore.getState().toJSON();
}

export function fromJSON(text: string): LoadResult {
  return useEditorStore.getState().fromJSON(text);
}

export function selectClip(clipId: string, mode: SelectionMode = 'replace'): void {
  useEditorStore.getState().selectClip(clipId, mode);
}

export function seek(time: number): void {
  useEditorStore.getState().seek(time);
}

export function play(): void {
  useEditorStore.getState().play();
}

export function pause(): void {
  useEditorStore.getState().pause();
}

// ---------------------------------------------------------------------------
// autosave hooks
// ---------------------------------------------------------------------------

export interface AutosaveOptions {
  /** debounce window; default 1200ms */
  debounceMs?: number;
  /** write the project somewhere (app/platform owns the real save) */
  onSave: (project: Project, json: string) => void | Promise<void>;
}

export interface AutosaveHandle {
  /** stop listening to the store (does not flush) */
  dispose(): void;
  /** save immediately when dirty; resolves after the handler finished */
  flush(): Promise<void>;
}

/**
 * Subscribe to project changes and call `onSave` after the user stops editing.
 * Disk writes live in src/app + src/platform; this only schedules them.
 */
export function subscribeAutosave(options: AutosaveOptions): AutosaveHandle {
  const debounceMs = Math.max(0, options.debounceMs ?? 1200);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let inFlight: Promise<void> | null = null;

  const flush = async (): Promise<void> => {
    if (disposed) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (inFlight) return inFlight;
    const state = useEditorStore.getState();
    if (!state.dirty) return;
    const project = state.project;
    const json = serializeProject(project);
    inFlight = (async () => {
      try {
        await options.onSave(project, json);
        // Only clear the dirty flag when no newer edit arrived while saving.
        if (useEditorStore.getState().project === project) {
          useEditorStore.getState().markSaved(Date.now());
        }
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };

  const schedule = (): void => {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, debounceMs);
  };

  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.project !== previous.project) schedule();
  });

  return {
    dispose() {
      disposed = true;
      unsubscribe();
      if (timer) clearTimeout(timer);
      timer = null;
    },
    flush,
  };
}

// ---------------------------------------------------------------------------
// test / app helpers
// ---------------------------------------------------------------------------

/** Reset the store to a fresh project (tests, "close project" flows). */
export function resetStore(project?: Project): void {
  useEditorStore.getState().reset(project);
}

/** Apply one op outside the store and return its result (used by tests). */
export function previewEditOp(project: Project, op: EditOp): ApplyResult {
  return applyEditOp(project, op);
}
