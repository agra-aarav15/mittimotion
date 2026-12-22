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
  setMarkersInProject,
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
import { normaliseClip } from './commands';
import {
  collectBlobHandles,
  revokeMediaBlobUrls,
  type BlobHandleCarrier,
} from './blobLifecycle';
import { PlaybackClockImpl } from './playback';
import { parseEditPlan, safeParseProject } from './schema';
import type { PlaybackClock } from './renderer';
import type {
  AddClipOp,
  BlendMode,
  ChromaKey,
  Clip,
  EditOp,
  EditPlan,
  Grade,
  Mask,
  MediaAsset,
  Project,
  ProjectSettings,
  SpeedPoint,
  SpeedRamp,
  Track,
  TrackAudio,
  TrackKind,
  Transition,
} from './types';
import { DEFAULT_TRACK_AUDIO } from './types';
import { clamp as clampNumber } from './util';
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
  /**
   * Revoke every tracked `blob:` handle the current project no longer
   * references. Call when history has been dropped and old handles can never
   * come back through undo/redo.
   *
   * @returns the number of handles revoked.
   */
  revokeUnusedBlobUrls(): number;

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
  /**
   * Split every clip under the playhead in one undo step: the selected clips
   * when they span the playhead, otherwise the topmost unlocked clip across the
   * track stack. Selects the new right-hand clips.
   *
   * @returns the new right-hand clip ids, `[]` when nothing is splittable.
   */
  splitAtPlayhead(): string[];
  /**
   * Delete the selection and pull every later clip on the same track left by
   * the removed duration — one undo step.
   *
   * @returns the number of clips removed.
   */
  rippleDeleteSelection(): number;
  /** Ripple-delete one clip regardless of the current selection. */
  rippleDeleteClip(clipId: string): boolean;
  duplicateClip(clipId: string): string | null;
  setClipProps(clipId: string, props: Partial<Clip>): boolean;
  setTransition(clipId: string, edge: 'in' | 'out', transition: Transition | null): boolean;
  setAudio(clipId: string, patch: { volume?: number; muted?: boolean }): boolean;
  /** merge a partial colour grade onto the clip; null resets to neutral (one undo step per call) */
  setClipGrade(clipId: string, patch: Partial<Grade> | null): boolean;
  /** replace (or clear, with null) the clip's geometry mask */
  setClipMask(clipId: string, mask: Mask | null): boolean;
  /** replace (or clear, with null) the clip's chroma key */
  setClipChroma(clipId: string, chroma: ChromaKey | null): boolean;
  /** set the clip's blend mode against the layers below it */
  setClipBlend(clipId: string, blend: BlendMode): boolean;
  /** replace (or clear, with null) the clip's speed ramp */
  setClipSpeedRamp(clipId: string, points: SpeedPoint[] | null): boolean;

  // tracks + settings
  addTrack(kind: TrackKind, name?: string): string | null;
  removeTrack(trackId: string): boolean;
  setTrackState(trackId: string, patch: Partial<Pick<Track, 'name' | 'muted' | 'hidden' | 'locked' | 'height'>>): boolean;
  /** merge a patch onto the track mixer settings (volume, pan, duck, EQ, denoise) */
  updateTrackAudio(trackId: string, patch: Partial<TrackAudio>): boolean;
  /** Write timeline markers (beats, chapters). 'append' keeps what is there. */
  setMarkers(markers: Project['markers'], mode?: 'append' | 'replace'): boolean;
  setProjectSettings(settings: Partial<ProjectSettings>): boolean;

  // plans + raw ops
  applyEditPlan(plan: EditPlan | unknown): ApplyPlanResult;
  applyOps(label: string, ops: EditOp[]): OpBatchResult;

  // undo / redo
  undo(): boolean;
  redo(): boolean;
  /** Version history restore: jump the project to the state after entry `index` (-1 = before the first entry). */
  restoreTo(index: number): boolean;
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
// blob object-URL lifecycle
//
// `removeMedia` is undoable, so losing a handle from the media bin must NOT
// revoke it immediately — the same project may restore it via undo/redo. The
// store therefore only *remembers* handles while a project lives, and revokes
// them when a genuinely different project replaces it (or when the caller
// explicitly asks for orphans to be swept with `revokeUnusedBlobUrls()`).
// ---------------------------------------------------------------------------

const knownBlobHandles = new Set<string>();

function rememberBlobHandles(media: Iterable<BlobHandleCarrier | null | undefined>): void {
  for (const handle of collectBlobHandles(media)) knownBlobHandles.add(handle);
}

function forgetBlobHandles(handles: Iterable<string>): void {
  for (const handle of handles) knownBlobHandles.delete(handle);
}

/**
 * Adopt the incoming project's handles, then revoke the previous project's
 * handles that the incoming media does not reference. Never called from
 * `removeMedia`, `undo` or `redo`, which must stay reversible.
 *
 * @returns the number of handles revoked.
 */
function adoptBlobHandles(
  previous: Iterable<BlobHandleCarrier | null | undefined>,
  incoming: Iterable<BlobHandleCarrier | null | undefined>,
): number {
  rememberBlobHandles(incoming);
  const incomingHandles = collectBlobHandles(incoming);
  const stale = [...collectBlobHandles(previous)].filter((handle) => !incomingHandles.has(handle));
  if (stale.length === 0) return 0;
  const revoked = revokeMediaBlobUrls(stale.map((url) => ({ url })));
  forgetBlobHandles(stale);
  return revoked;
}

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

// ---------------------------------------------------------------------------
// NLE helpers: split-at-playhead + ripple delete
//
// Both are pure planners over an immutable project; the store actions below
// feed the resulting op lists through the single `applyOps` command path so
// schema.ts needs no new op kinds and every edit is one undo step.
// ---------------------------------------------------------------------------

/** True when `time` sits far enough from both clip edges to split cleanly. */
function isSplittableAt(clip: Clip, time: number): boolean {
  return (
    Number.isFinite(time) &&
    clip.start + MIN_CLIP_DURATION <= time &&
    time <= clip.start + clip.duration - MIN_CLIP_DURATION
  );
}

/**
 * The clips `splitAtPlayhead` should cut, in priority order: the selected clips
 * on unlocked tracks that span the playhead, else the topmost unlocked clip in
 * the track stack (track order is top-to-bottom on screen). Locked tracks are
 * always skipped, and the fallback only runs when the selection yields nothing.
 */
function splittableClipsFor(project: Project, selectedIds: string[], time: number): Clip[] {
  const selected = [...new Set(selectedIds)]
    .map((clipId) => clipById(project, clipId))
    .filter((clip): clip is Clip => Boolean(clip))
    .filter((clip) => !trackById(project, clip.trackId)?.locked && isSplittableAt(clip, time));
  if (selected.length > 0) return selected;

  for (const track of project.tracks) {
    if (track.locked) continue;
    const clip = project.clips.find((item) => item.trackId === track.id && isSplittableAt(item, time));
    if (clip) return [clip];
  }
  return [];
}

interface RipplePlan {
  ops: EditOp[];
  removed: number;
}

/**
 * Plan a ripple delete: remove every target clip on an unlocked track, then
 * pull each surviving clip on the same track left by the cumulative duration of
 * the removed clips that end at or before it. Remove ops come first (so a move
 * can never collide with a clip that is about to disappear) and moves are
 * emitted in ascending source-start order, which is what keeps `move_clip` on
 * the same track from ever fighting another survivor for a slot.
 */
function planRippleDelete(project: Project, clipIds: string[]): RipplePlan {
  const targets = [...new Set(clipIds)]
    .map((clipId) => clipById(project, clipId))
    .filter((clip): clip is Clip => Boolean(clip))
    .filter((clip) => !trackById(project, clip.trackId)?.locked);
  if (targets.length === 0) return { ops: [], removed: 0 };

  const byTrack = new Map<string, Clip[]>();
  for (const clip of targets) {
    const list = byTrack.get(clip.trackId);
    if (list) list.push(clip);
    else byTrack.set(clip.trackId, [clip]);
  }

  const ops: EditOp[] = targets.map((clip) => ({ op: 'remove_clip', clipId: clip.id }));
  const moves: Array<{ clipId: string; from: number; start: number }> = [];
  for (const [trackId, deleted] of byTrack) {
    const removedSpans = deleted.map((clip) => ({ end: clip.start + clip.duration, duration: clip.duration }));
    const removedIds = new Set(deleted.map((clip) => clip.id));
    for (const clip of clipsOnTrack(project, trackId)) {
      if (removedIds.has(clip.id)) continue;
      const shift = removedSpans.reduce(
        (total, span) => (clip.start >= span.end - EPSILON ? total + span.duration : total),
        0,
      );
      if (shift <= EPSILON) continue;
      const start = Math.max(0, roundTime(clip.start - shift));
      if (Math.abs(start - clip.start) <= EPSILON) continue;
      moves.push({ clipId: clip.id, from: clip.start, start });
    }
  }
  moves.sort((a, b) => a.from - b.from || (a.clipId < b.clipId ? -1 : a.clipId > b.clipId ? 1 : 0));
  for (const move of moves) ops.push({ op: 'move_clip', clipId: move.clipId, start: move.start });
  return { ops, removed: targets.length };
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
// clip field helpers for the Inspector actions
//
// `update_clip` intentionally guards only the classic fields; grade, mask,
// chroma, blend and the speed ramp are written by the store actions below.
// Each helper returns null when the edit is a no-op so no empty undo step is
// pushed into the history.
// ---------------------------------------------------------------------------

const BLEND_MODES: BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'lighten',
  'darken',
  'color-dodge',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'add',
];

const GRADE_LIMITS = {
  exposure: [-1, 1],
  contrast: [0.25, 2],
  saturation: [0, 2],
  vibrance: [0, 2],
  temperature: [-1, 1],
  tint: [-1, 1],
  highlights: [-1, 1],
  shadows: [-1, 1],
  whites: [-1, 1],
  blacks: [-1, 1],
  hue: [-180, 180],
  vignette: [0, 1],
  grain: [0, 1],
  fade: [0, 1],
  sharpen: [0, 1],
} as const satisfies Record<string, readonly [number, number]>;

type GradeNumericKey = keyof typeof GRADE_LIMITS;

function roundTo(value: number, digits = 4): number {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clampTripleValue(triple: Partial<{ r: number; g: number; b: number }> | undefined, base: { r: number; g: number; b: number }) {
  const merged = { ...base, ...(triple ?? {}) };
  return {
    r: roundTo(clampNumber(Number.isFinite(merged.r) ? merged.r : base.r, 0, 2)),
    g: roundTo(clampNumber(Number.isFinite(merged.g) ? merged.g : base.g, 0, 2)),
    b: roundTo(clampNumber(Number.isFinite(merged.b) ? merged.b : base.b, 0, 2)),
  };
}

/** Merge a partial grade onto the clip's stored grade, clamping every field. */
function mergeGradePartial(
  current: Partial<Grade> | undefined,
  patch: Partial<Grade>,
): Partial<Grade> | undefined {
  const store: Partial<Grade> = { ...(current ?? {}) };
  for (const [key, value] of Object.entries(patch) as Array<[keyof Grade, Grade[keyof Grade]]>) {
    if (value === undefined) continue;
    if (key === 'lift' || key === 'gamma' || key === 'gain') {
      store[key] = clampTripleValue(value as Partial<{ r: number; g: number; b: number }>, store[key] ?? { r: 1, g: 1, b: 1 });
      continue;
    }
    if (key === 'look') {
      if (typeof value === 'string' && value.length > 0) store.look = value;
      else delete store.look;
      continue;
    }
    const limits = GRADE_LIMITS[key as GradeNumericKey];
    if (!limits || typeof value !== 'number') continue;
    (store as Record<string, unknown>)[key] = roundTo(clampNumber(value, limits[0], limits[1]));
  }
  return Object.keys(store).length > 0 ? store : undefined;
}

function normaliseMaskValue(mask: Mask): Mask {
  const shapes: Mask['shape'][] = ['rect', 'ellipse', 'triangle', 'linear', 'star'];
  return {
    shape: shapes.includes(mask.shape) ? mask.shape : 'rect',
    x: roundTo(clampNumber(mask.x, 0, 1)),
    y: roundTo(clampNumber(mask.y, 0, 1)),
    w: roundTo(clampNumber(Number.isFinite(mask.w) ? mask.w : 0.5, 0.01, 1)),
    h: roundTo(clampNumber(Number.isFinite(mask.h) ? mask.h : 0.5, 0.01, 1)),
    feather: roundTo(clampNumber(mask.feather, 0, 1)),
    roundness: roundTo(clampNumber(mask.roundness, 0, 1)),
    rotation: roundTo(clampNumber(Number.isFinite(mask.rotation) ? mask.rotation : 0, -360, 360), 3),
    angle: roundTo(clampNumber(Number.isFinite(mask.angle) ? mask.angle : 0, -360, 360), 3),
    invert: Boolean(mask.invert),
  };
}

function normaliseChromaValue(chroma: ChromaKey): ChromaKey {
  const color = chroma.color === 'blue' || chroma.color === 'custom' ? chroma.color : 'green';
  return {
    enabled: Boolean(chroma.enabled),
    color,
    custom: typeof chroma.custom === 'string' && chroma.custom.trim() ? chroma.custom : '#3ac14a',
    tolerance: roundTo(clampNumber(chroma.tolerance, 0, 1)),
    softness: roundTo(clampNumber(chroma.softness, 0, 1)),
    spill: roundTo(clampNumber(chroma.spill, 0, 1)),
    choke: roundTo(clampNumber(chroma.choke, 0, 1)),
  };
}

/** Sort, clamp and de-duplicate ramp points; times stay inside the clip. */
function normaliseRampPointsValue(points: SpeedPoint[], duration: number): SpeedPoint[] {
  const span = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const byTime = new Map<number, SpeedPoint>();
  for (const point of points) {
    if (!point || !Number.isFinite(point.t) || !Number.isFinite(point.v)) continue;
    const t = roundTo(clampNumber(point.t, 0, span), 3);
    byTime.set(t, { t, v: roundTo(clampNumber(point.v, 0.1, 10), 3), ease: point.ease ?? 'linear' });
  }
  const out: SpeedPoint[] = [];
  for (const point of [...byTime.values()].sort((a, b) => a.t - b.t)) {
    const previous = out[out.length - 1];
    if (previous && point.t - previous.t < 0.05) {
      out[out.length - 1] = point;
      continue;
    }
    out.push(point);
  }
  return out;
}

/** Clamp a track mixer patch onto the track's stored settings. */
function mergeTrackAudioValue(current: Partial<TrackAudio> | undefined, patch: Partial<TrackAudio>): TrackAudio {
  const merged = { ...DEFAULT_TRACK_AUDIO, ...(current ?? {}), ...patch };
  return {
    volume: roundTo(clampNumber(merged.volume, 0, 2)),
    pan: roundTo(clampNumber(merged.pan, -1, 1)),
    duck: Boolean(merged.duck),
    duckAmount: roundTo(clampNumber(merged.duckAmount, 0, 1)),
    duckRelease: roundTo(clampNumber(merged.duckRelease, 0, 5)),
    eqLow: roundTo(clampNumber(merged.eqLow, -1, 1)),
    eqMid: roundTo(clampNumber(merged.eqMid, -1, 1)),
    eqHigh: roundTo(clampNumber(merged.eqHigh, -1, 1)),
    denoise: roundTo(clampNumber(merged.denoise, 0, 1)),
  };
}

/** A resolved view of what the track stores today, for change detection. */
function resolveTrackAudioFor(current: Partial<TrackAudio> | undefined): TrackAudio {
  return { ...DEFAULT_TRACK_AUDIO, ...(current ?? {}) };
}

/**
 * Structural equality with `null` and "absent" kept distinct.
 *
 * `deepEqual` canonises through JSON, which drops both, so clearing a mask
 * (`{ mask: null }`) would look identical to leaving it alone (`{}`) and the
 * clear would silently do nothing. This walk keeps the two apart and is only
 * used for the Inspector's clip-field patches.
 */
function equalClipForPatch(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, index) => equalClipForPatch(item, b[index]));
  }
  const left = Object.entries(a as Record<string, unknown>).filter(([, value]) => value !== undefined);
  const right = Object.entries(b as Record<string, unknown>).filter(([, value]) => value !== undefined);
  if (left.length !== right.length) return false;
  return left.every(([key, value]) => equalClipForPatch(value, (b as Record<string, unknown>)[key]));
}

/**
 * Build the next project for one clip-field edit. Returns null when the clip
 * does not exist or the edit changes nothing.
 */
function applyClipPatch(
  state: EditorState,
  clipId: string,
  patch: (clip: Clip) => Clip,
): Project | null {
  const clip = clipById(state.project, clipId);
  if (!clip) return null;
  const updated = normaliseClip(patch(clip));
  if (equalClipForPatch(updated, clip)) return null;
  return {
    ...state.project,
    clips: state.project.clips.map((item) => (item.id === clipId ? updated : item)),
  };
}

/**
 * Human undo/redo label for an EditOp. Every op in core/types.ts is covered so
 * the history never shows a bare operation name.
 */
export function labelForOp(op: EditOp): string {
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
    case 'apply_grade':
      return 'Apply colour grade';
    case 'add_effect':
      return `Add ${op.effectId} effect`;
    case 'remove_effect':
      return `Remove ${op.effectId} effect`;
    case 'set_mask':
      return op.mask ? 'Set mask' : 'Clear mask';
    case 'set_chroma':
      return op.chroma ? 'Set chroma key' : 'Clear chroma key';
    case 'set_blend':
      return `Blend mode: ${op.blend}`;
    case 'set_speed_ramp':
      return op.points && op.points.length > 0 ? 'Set speed ramp' : 'Clear speed ramp';
    case 'add_title':
      return 'Add title';
    case 'add_shape':
      return 'Add shape';
    case 'split_screen':
      return 'Split screen';
    case 'set_track_audio':
      return 'Track mixer';
    case 'apply_vibe':
      return 'Apply vibe';
    default:
      return 'Edit';
  }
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

  /**
   * Commit a change the caller has already proved is real.
   *
   * `pushHistory` decides "did anything change?" with a JSON comparison, which
   * cannot tell `{ mask: null }` from `{}`. The Inspector's clear actions need
   * that distinction, so they use this entry point after comparing the clip
   * themselves.
   */
  function commitForce(next: Project, label: string): boolean {
    const state = get();
    const now = Date.now();
    const after = touchProject(next, now);
    const kept = state.history.entries.slice(0, state.history.index + 1);
    const entries = [...kept, { id: newId('undo'), label, at: now, before: state.project, after }];
    while (entries.length > state.history.limit) entries.shift();
    set({
      project: after,
      history: { ...state.history, entries, index: entries.length - 1 },
      selection: pruneSelection(after, state.selection),
      playback: clampPlayback(state.playback, after),
      dirty: true,
      lastWarnings: [],
    });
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

  /** Ripple-delete `ids` as one atomic step; returns how many clips were removed. */
  function rippleDelete(ids: string[]): number {
    const plan = planRippleDelete(get().project, ids);
    if (plan.removed === 0) return 0;
    const result = runOps('Ripple delete', plan.ops);
    if (!result.changed) return 0;
    get().clearSelection();
    return plan.removed;
  }

  return {
    ...INITIAL_STATE,

    // ---- lifecycle --------------------------------------------------------
    reset(project) {
      const previousMedia = get().project.media;
      const next = project ? deepClone(project) : createDefaultProject('Untitled');
      const settled = { ...next, updatedAt: Date.now() };
      adoptBlobHandles(previousMedia, settled.media);
      set({
        ...settleFromProject(settled),
        lastWarnings: [],
        lastSavedAt: null,
      });
      safeSeekClock(0);
    },

    newProject(name = 'Untitled') {
      const previousMedia = get().project.media;
      const next = { ...createDefaultProject(name), updatedAt: Date.now() };
      adoptBlobHandles(previousMedia, next.media);
      set({
        ...settleFromProject(next),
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
      const current = get().project;
      const project = { ...parsed.project, updatedAt: Date.now() };
      // A same-id reload (autosave restore, "refresh") keeps its handles alive;
      // only a genuinely different project releases the previous project's
      // blob URLs, and only those the incoming media does not reference.
      if (project.id !== current.id) adoptBlobHandles(current.media, project.media);
      else rememberBlobHandles(project.media);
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

    setMarkers(markers, mode = 'append') {
      const project = get().project;
      const incoming = markers.filter((marker) => Number.isFinite(marker.time));
      if (incoming.length === 0) return false;
      const next = setMarkersInProject(
        project,
        mode === 'replace' ? incoming : [...project.markers, ...incoming],
      );
      return commit(next, mode === 'replace' ? 'Replace markers' : 'Add markers');
    },

    // ---- media ------------------------------------------------------------
    addMedia(assets) {
      const list = Array.isArray(assets) ? assets : [assets];
      const next = addMediaToProject(get().project, list);
      if (next === get().project) return;
      // Remember session handles so a later orphan sweep can release them even
      // after `removeMedia` (which stays undoable and never revokes).
      rememberBlobHandles(list);
      commit(next, list.length === 1 ? `Import ${list[0]?.name ?? 'media'}` : `Import ${list.length} files`);
    },

    removeMedia(mediaId) {
      // NOTE: deliberately no revoke here — removeMedia is one undo step and
      // undo/redo must be able to bring the asset (and its blob URL) back.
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

    revokeUnusedBlobUrls() {
      const used = collectBlobHandles(get().project.media);
      const orphans = [...knownBlobHandles].filter((handle) => !used.has(handle));
      if (orphans.length === 0) return 0;
      const revoked = revokeMediaBlobUrls(orphans.map((url) => ({ url })));
      forgetBlobHandles(orphans);
      return revoked;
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

    splitAtPlayhead() {
      const state = get();
      const time = state.playback.time;
      const targets = splittableClipsFor(state.project, state.selection.clipIds, time);
      if (targets.length === 0) return [];
      const result = runOps(
        'Split at playhead',
        targets.map((clip) => ({ op: 'split_clip' as const, clipId: clip.id, at: time })),
      );
      if (!result.changed || result.createdClipIds.length === 0) return [];
      const created = result.createdClipIds;
      const first = clipById(get().project, created[0]);
      set({ selection: { clipIds: [...created], trackId: first?.trackId ?? null } });
      return created;
    },

    rippleDeleteSelection() {
      return rippleDelete(get().selection.clipIds);
    },

    rippleDeleteClip(clipId) {
      return rippleDelete([clipId]) > 0;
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

    // ---- clip colour / mask / key / blend / ramp --------------------------
    // These fields are not part of update_clip's guard list, so the Inspector
    // writes them through these small, individually-labelled transactions
    // instead of smuggling them through setClipProps.

    setClipGrade(clipId, patch) {
      const clip = clipById(get().project, clipId);
      if (!clip) return false;
      const next = applyClipPatch(get(), clipId, (current) => ({
        ...current,
        grade: patch === null ? undefined : mergeGradePartial(current.grade, patch),
      }));
      return next
        ? commitForce(next, patch === null ? 'Reset colour grade' : 'Colour grade')
        : false;
    },

    setClipMask(clipId, mask) {
      const clip = clipById(get().project, clipId);
      if (!clip) return false;
      const next = applyClipPatch(get(), clipId, (current) => ({
        ...current,
        mask: mask ? normaliseMaskValue(mask) : null,
      }));
      return next ? commitForce(next, mask ? 'Set mask' : 'Clear mask') : false;
    },

    setClipChroma(clipId, chroma) {
      const clip = clipById(get().project, clipId);
      if (!clip) return false;
      const next = applyClipPatch(get(), clipId, (current) => ({
        ...current,
        chroma: chroma ? normaliseChromaValue(chroma) : null,
      }));
      return next ? commitForce(next, chroma ? 'Chroma key' : 'Clear chroma key') : false;
    },

    setClipBlend(clipId, blend) {
      const clip = clipById(get().project, clipId);
      if (!clip) return false;
      if (!BLEND_MODES.includes(blend)) {
        set({ lastWarnings: [`"${String(blend)}" is not a blend mode`] });
        return false;
      }
      const next = applyClipPatch(get(), clipId, (current) => ({
        ...current,
        blend: blend === 'normal' ? undefined : blend,
      }));
      return next ? commitForce(next, `Blend: ${blend}`) : false;
    },

    setClipSpeedRamp(clipId, points) {
      const clip = clipById(get().project, clipId);
      if (!clip) return false;
      const duration = clip.duration;
      const ramp: SpeedRamp | null = points && points.length >= 2
        ? { points: normaliseRampPointsValue(points, duration) }
        : null;
      const next = applyClipPatch(get(), clipId, (current) => ({
        ...current,
        speedRamp: ramp && ramp.points.length >= 2 ? ramp : null,
      }));
      return next ? commitForce(next, ramp ? 'Set speed ramp' : 'Clear speed ramp') : false;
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

    updateTrackAudio(trackId, patch) {
      const track = trackById(get().project, trackId);
      if (!track) return false;
      const merged = mergeTrackAudioValue(track.audio, patch);
      if (deepEqual(merged, resolveTrackAudioFor(track.audio))) return false;
      const next: Project = {
        ...get().project,
        tracks: get().project.tracks.map((item) =>
          item.id === trackId ? { ...item, audio: { ...merged } } : item,
        ),
      };
      return commit(next, 'Track mixer');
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

    restoreTo(index) {
      const { history } = get();
      if (history.entries.length === 0) return false;
      const target = Math.max(-1, Math.min(Math.round(index), history.entries.length - 1));
      if (target === history.index) return false;
      const snapshot = target < 0 ? history.entries[0]?.before : history.entries[target]?.after;
      if (!snapshot) return false;
      const project = { ...snapshot, updatedAt: Date.now() };
      set((state) => ({
        project,
        history: { ...state.history, index: target },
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

/** Split every clip under the playhead in one undo step (selected clips first). */
export function splitAtPlayhead(): string[] {
  return useEditorStore.getState().splitAtPlayhead();
}

/** Ripple-delete the current selection as one undo step. */
export function rippleDeleteSelection(): number {
  return useEditorStore.getState().rippleDeleteSelection();
}

/** Ripple-delete one clip as one undo step. */
export function rippleDeleteClip(clipId: string): boolean {
  return useEditorStore.getState().rippleDeleteClip(clipId);
}

export function duplicateClip(clipId: string): string | null {
  return useEditorStore.getState().duplicateClip(clipId);
}

export function setClipProps(clipId: string, props: Partial<Clip>): boolean {
  return useEditorStore.getState().setClipProps(clipId, props);
}

export function setClipGrade(clipId: string, patch: Partial<Grade> | null): boolean {
  return useEditorStore.getState().setClipGrade(clipId, patch);
}

export function setClipMask(clipId: string, mask: Mask | null): boolean {
  return useEditorStore.getState().setClipMask(clipId, mask);
}

export function setClipChroma(clipId: string, chroma: ChromaKey | null): boolean {
  return useEditorStore.getState().setClipChroma(clipId, chroma);
}

export function setClipBlend(clipId: string, blend: BlendMode): boolean {
  return useEditorStore.getState().setClipBlend(clipId, blend);
}

export function setClipSpeedRamp(clipId: string, points: SpeedPoint[] | null): boolean {
  return useEditorStore.getState().setClipSpeedRamp(clipId, points);
}

export function updateTrackAudio(trackId: string, patch: Partial<TrackAudio>): boolean {
  return useEditorStore.getState().updateTrackAudio(trackId, patch);
}

/** Write timeline markers from outside React (panels, scripts, AI plans). */
export function setMarkers(
  markers: Project['markers'],
  mode: 'append' | 'replace' = 'append',
): boolean {
  return useEditorStore.getState().setMarkers(markers, mode);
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

/**
 * Release every tracked `blob:` handle the current project does not reference.
 * Safe to call after clearing history, when nothing can restore them.
 *
 * @returns the number of handles revoked.
 */
export function revokeUnusedBlobUrls(): number {
  return useEditorStore.getState().revokeUnusedBlobUrls();
}

/** Apply one op outside the store and return its result (used by tests). */
export function previewEditOp(project: Project, op: EditOp): ApplyResult {
  return applyEditOp(project, op);
}
