import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import type { IconProps } from '@/ui/icons';
import {
  IconButton,
  Slider,
  Tooltip,
  useToast,
} from '@/ui/primitives';
import { Filmstrip } from '@/ui/primitives';
import {
  IconArrowLeft,
  IconClose,
  IconCursor,
  IconDuplicate,
  IconLock,
  IconMotion,
  IconMagnet,
  IconPlus,
  IconScissors,
  IconSplit,
  IconText,
  IconTransition,
  IconAudio,
  IconFilm,
  IconCaptions,
  IconKeyframe,
  IconTrash,
  IconVolume,
  IconVolumeOff,
  IconUnlock,
  IconZoomIn,
  IconZoomOut,
} from '@/ui/icons';
import {
  type UiClip,
  type UiMarker,
  type UiTrack,
} from '@/ui/mock';
import { importRawFiles } from '@/ui/media/pickAndImport';
import {
  addMedia,
  addTrack as addTrackStore,
  duplicateClip as duplicateClipStore,
  rippleDeleteSelection,
  useEditorStore,
} from '@/core/store';
import {
  clipById,
  clipsOnTrack,
  defaultTrackIdForKind,
  mediaById,
  newId,
  trackById,
} from '@/core/project';
import {
  computeClipKeyframeFractions,
  generateVideoFilmstrip,
  getCachedVideoFilmstrip,
  sliceClipPeaks,
  sliceFilmstripFrames,
} from '@/core/timelineVisuals';
import { findTransition, TRANSITIONS } from '@/core/catalog/transitions';
import type { Clip, EditOp, MediaAsset, Project, Transition, TransitionType } from '@/core/types';
import { clamp as clampNum, deepClone, EPSILON, MIN_CLIP_DURATION, roundTime } from '@/core/util';
import { resolveHandleUrl } from '@/media/source';
import './editor.css';
/* Loaded after editor.css on purpose: the precision-timeline rules here win the
   cascade without touching the shared editor stylesheet. */
import './timeline.css';

/** No markers until the project really has some: never invent timeline data. */
const EMPTY_MARKERS: UiMarker[] = [];

const TRANSITION_MIME = 'application/mitti-transition-type';
const TRANSITION_DURATION_MIME = 'application/mitti-transition-duration';
const MAX_JUNCTION_GAP_SEC = 0.06;

const QUICK_TRANSITIONS: Array<{ id: TransitionType; label: string; duration: number }> = [
  { id: 'dissolve', label: 'Dissolve', duration: 0.5 },
  { id: 'fade', label: 'Fade', duration: 0.45 },
  { id: 'dip', label: 'Dip', duration: 0.5 },
  { id: 'wipe-left', label: 'Wipe Left', duration: 0.45 },
  { id: 'wipe-right', label: 'Wipe Right', duration: 0.45 },
  { id: 'slide-up', label: 'Slide Up', duration: 0.4 },
  { id: 'zoom-punch', label: 'Zoom Punch', duration: 0.35 },
  { id: 'glitch', label: 'Glitch', duration: 0.35 },
  { id: 'blur-dissolve', label: 'Blur Dissolve', duration: 0.5 },
  { id: 'spin', label: 'Spin', duration: 0.5 },
];

/** Compact lane height for the 104 px Studio Bay strip: two rows fit before it scrolls. */
const LANE_H_MAX = 26;
const laneHeight = (track: { height: number }) => Math.max(22, Math.min(track.height, LANE_H_MAX));

export interface TimelineProps {
  tracks: UiTrack[];
  clips: UiClip[];
  durationSec: number;
  fps: number;
  playhead: number;
  selectedClipId?: string;
  zoom: number;
  /**
   * Changing this re-fits the timeline zoom to the viewport — pass the project
   * id so loading another project frames its whole edit.
   */
  autoFitKey?: string;
  markers?: UiMarker[];
  beatMarkers?: number[];
  onSeek: (timeSec: number) => void;
  onSelectClip: (clipId: string) => void;
  onZoomChange: (pxPerSecond: number) => void;
  /** commit a clip move (one undo step) */
  onMoveClip?: (clipId: string, startSec: number, trackId?: string) => void;
  /** commit an edge trim (one undo step) */
  onTrimClip?: (clipId: string, edge: 'start' | 'end', timeSec: number) => void;
  /** split a clip at a timeline time */
  onSplitClip?: (clipId: string, atSec: number) => void;
  /** add a track */
  onAddTrack?: () => void;
  /** commit a track flag change */
  onTrackFlag?: (trackId: string, key: 'muted' | 'hidden' | 'locked', value: boolean) => void;
  onAddMediaClip?: (mediaId: string, atSec: number, trackId?: string) => void;
  /** optional controlled ripple-edit toggle */
  ripple?: boolean;
  onRippleChange?: (ripple: boolean) => void;
}

interface TrackFlags {
  muted: boolean;
  hidden: boolean;
  locked: boolean;
}

const MIN_CLIP_SEC = 0.1;

/** Module-scoped clipboard for Ctrl/Cmd+C & Ctrl/Cmd+V across renders. */
let clipClipboard: Clip[] = [];

export function getClipClipboard(): Clip[] {
  return clipClipboard;
}

export function setClipClipboard(clips: Clip[]): void {
  clipClipboard = deepClone(clips);
}

export interface AdjacentClipPair {
  trackId: string;
  left: UiClip;
  right: UiClip;
  cutSec: number;
}

/** Find touching clip pairs on a track (`gap <= maxGapSec`) for transition junctions. */
export function findAdjacentClipPairs(
  trackClips: UiClip[],
  trackId: string,
  maxGapSec = MAX_JUNCTION_GAP_SEC,
): AdjacentClipPair[] {
  const sorted = [...trackClips].sort((a, b) => a.startSec - b.startSec || (a.id < b.id ? -1 : 1));
  const pairs: AdjacentClipPair[] = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const left = sorted[i]!;
    const right = sorted[i + 1]!;
    const leftEnd = left.startSec + left.durationSec;
    const gap = right.startSec - leftEnd;
    if (gap >= -EPSILON && gap <= maxGapSec) {
      pairs.push({
        trackId,
        left,
        right,
        cutSec: (leftEnd + right.startSec) / 2,
      });
    }
  }
  return pairs;
}

/** Plan an atomic ripple-trim op list for `applyOps('Ripple trim', ops)`. */
export function planRippleTrim(
  project: Project,
  clipId: string,
  edge: 'start' | 'end',
  time: number,
): EditOp[] {
  const clip = clipById(project, clipId);
  if (!clip || !Number.isFinite(time)) return [];
  const track = trackById(project, clip.trackId);
  if (!track || track.locked) return [];

  const speed = clip.speed > 0 ? clip.speed : 1;
  const asset = clip.mediaId ? mediaById(project, clip.mediaId) : undefined;
  const maxByMedia =
    asset && (clip.kind === 'video' || clip.kind === 'audio') && asset.duration > 0
      ? Math.max(MIN_CLIP_DURATION, (asset.duration - clip.in) / speed)
      : Number.POSITIVE_INFINITY;

  const oldEnd = clip.start + clip.duration;
  const downstream = clipsOnTrack(project, clip.trackId).filter(
    (other) => other.id !== clip.id && other.start >= oldEnd - EPSILON,
  );

  if (edge === 'end') {
    const rawDur = Math.max(MIN_CLIP_DURATION, roundTime(time) - clip.start);
    const nextDur = roundTime(Math.min(rawDur, maxByMedia));
    const delta = roundTime(nextDur - clip.duration);
    if (Math.abs(delta) <= EPSILON) return [];

    const ops: EditOp[] = [];
    if (delta > 0) {
      // Extending right: push downstream right in descending order first.
      const desc = [...downstream].sort((a, b) => b.start - a.start);
      for (const other of desc) {
        ops.push({ op: 'move_clip', clipId: other.id, start: roundTime(other.start + delta) });
      }
      ops.push({ op: 'update_clip', clipId: clip.id, props: { duration: nextDur } });
    } else {
      // Shortening: trim clip first, then pull downstream left in ascending order.
      ops.push({ op: 'update_clip', clipId: clip.id, props: { duration: nextDur } });
      const asc = [...downstream].sort((a, b) => a.start - b.start);
      for (const other of asc) {
        ops.push({ op: 'move_clip', clipId: other.id, start: Math.max(0, roundTime(other.start + delta)) });
      }
    }
    return ops;
  }

  // edge === 'start': trim head (in + duration) while keeping clip.start anchored, shifting downstream
  const minStart = Math.max(0, roundTime(clip.start - clip.in / speed));
  const clampedStart = clampNum(roundTime(time), minStart, oldEnd - MIN_CLIP_DURATION);
  const delta = roundTime(clampedStart - clip.start);
  if (Math.abs(delta) <= EPSILON) return [];

  const nextDur = roundTime(Math.min(maxByMedia, Math.max(MIN_CLIP_DURATION, clip.duration - delta)));
  const nextIn = roundTime(Math.max(0, clip.in + delta * speed));
  const shift = roundTime(nextDur - clip.duration);
  if (Math.abs(shift) <= EPSILON && Math.abs(nextIn - clip.in) <= EPSILON) return [];

  const ops: EditOp[] = [];
  if (shift > 0) {
    const desc = [...downstream].sort((a, b) => b.start - a.start);
    for (const other of desc) {
      ops.push({ op: 'move_clip', clipId: other.id, start: roundTime(other.start + shift) });
    }
    ops.push({ op: 'update_clip', clipId: clip.id, props: { duration: nextDur, in: nextIn } });
  } else {
    ops.push({ op: 'update_clip', clipId: clip.id, props: { duration: nextDur, in: nextIn } });
    const asc = [...downstream].sort((a, b) => a.start - b.start);
    for (const other of asc) {
      ops.push({ op: 'move_clip', clipId: other.id, start: Math.max(0, roundTime(other.start + shift)) });
    }
  }
  return ops;
}

/** Plan atomic paste ops placing copied clips relative to `playhead`. */
export function planPasteClips(
  project: Project,
  copied: Clip[],
  playhead: number,
  idFactory: (prefix: string) => string = newId,
): EditOp[] {
  if (copied.length === 0) return [];
  const valid = copied.filter((clip) => {
    if (clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'audio') {
      return Boolean(clip.mediaId && mediaById(project, clip.mediaId));
    }
    return true;
  });
  if (valid.length === 0) return [];

  const earliest = Math.min(...valid.map((c) => c.start));
  const anchor = Math.max(0, Number.isFinite(playhead) ? playhead : 0);
  const ops: EditOp[] = [];

  for (const src of [...valid].sort((a, b) => a.start - b.start)) {
    const existingTrack = trackById(project, src.trackId);
    const resolvedTrackId =
      existingTrack && !existingTrack.locked
        ? existingTrack.id
        : defaultTrackIdForKind(project, src.kind);
    if (!resolvedTrackId) continue;

    const targetStart = Math.max(0, roundTime(anchor + (src.start - earliest)));
    const freshId = idFactory('clip');

    ops.push({
      op: 'add_clip',
      id: freshId,
      trackId: resolvedTrackId,
      kind: src.kind,
      mediaId: src.mediaId,
      start: targetStart,
      duration: src.duration,
      in: src.in,
      speed: src.speed,
      text: src.text ? deepClone(src.text) : undefined,
      motion: src.motion ? deepClone(src.motion) : undefined,
      transitionIn: src.transitionIn ? deepClone(src.transitionIn) : null,
      label: src.label,
    });

    ops.push({
      op: 'update_clip',
      clipId: freshId,
      props: {
        transform: deepClone(src.transform),
        opacity: src.opacity,
        volume: src.volume,
        muted: src.muted,
        fadeIn: src.fadeIn,
        fadeOut: src.fadeOut,
        ...(src.color ? { color: deepClone(src.color) } : {}),
        ...(src.grade ? { grade: deepClone(src.grade) } : {}),
        ...(src.effects ? { effects: deepClone(src.effects) } : {}),
        ...(src.mask !== undefined ? { mask: deepClone(src.mask) } : {}),
        ...(src.chroma !== undefined ? { chroma: deepClone(src.chroma) } : {}),
        ...(src.blend ? { blend: src.blend } : {}),
        ...(src.speedRamp !== undefined ? { speedRamp: deepClone(src.speedRamp) } : {}),
        ...(src.shape ? { shape: deepClone(src.shape) } : {}),
        ...(src.caption ? { caption: deepClone(src.caption) } : {}),
        ...(src.keyframes ? { keyframes: deepClone(src.keyframes) } : {}),
        ...(src.transitionOut !== undefined ? { transitionOut: deepClone(src.transitionOut) } : {}),
      },
    });
  }

  return ops;
}

/**
 * Clamp a desired start to the gap the clip currently sits in, so a drag stops
 * at the neighbouring edge instead of jumping to the next free slot. Real NLE
 * behaviour: you cannot shove a clip through its neighbours by dragging.
 */
function clampToGap(desired: number, duration: number, others: Array<[number, number]>, currentStart: number): number {
  const sorted = [...others].sort((a, b) => a[0] - b[0]);
  const gaps: Array<[number, number]> = [];
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start - cursor >= duration) gaps.push([cursor, start]);
    cursor = Math.max(cursor, end);
  }
  gaps.push([cursor, Number.POSITIVE_INFINITY]);

  const home = gaps.find(([gStart, gEnd]) => currentStart >= gStart - 1e-6 && currentStart <= gEnd - duration + 1e-6)
    ?? gaps.reduce((best, g) => (Math.abs((g[0] + g[1]) / 2 - currentStart) < Math.abs((best[0] + best[1]) / 2 - currentStart) ? g : best), gaps[0]);

  const maxStart = Number.isFinite(home[1]) ? home[1] - duration : home[0];
  return Math.round(Math.max(home[0], Math.min(desired, maxStart)) * 1000) / 1000;
}

function trackGlyph(kind: UiTrack['kind']): ComponentType<IconProps> {
  if (kind === 'audio') return IconAudio;
  if (kind === 'caption') return IconCaptions;
  if (kind === 'text') return IconText;
  if (kind === 'overlay') return IconMotion;
  return IconFilm;
}

function rulerLabel(second: number, precise = false): string {
  const m = Math.floor(second / 60);
  const s = second - m * 60;
  // Sub-second majors (only when zoomed right in) need the decimal or every
  // label would read the same.
  if (precise) return `${m}:${s.toFixed(1).padStart(4, '0')}`;
  return `${m}:${String(Math.round(s)).padStart(2, '0')}`;
}

/** Zoom bounds in px per second. */
const MIN_ZOOM = 8;
const MAX_ZOOM = 240;
/** Smallest major-tick spacing whose labels stay at least this far apart. */
const TARGET_LABEL_PX = 70;
const TICK_INTERVALS = [0.5, 1, 2, 5, 10, 30, 60];
/** Minor ticks per major label. */
const MINORS_PER_MAJOR = 5;
/** Hard ceiling on ruler ticks so a long project cannot flood the DOM. */
const MAX_TICKS = 4000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Floating readout shown while a clip is dragged or trimmed. */
interface DragInfo {
  left: number;
  width: number;
  label: string;
  /** content-x of the snap target when magnetic snap engaged, else null */
  snapAt: number | null;
}

interface TransitionPopoverState {
  leftClipId: string;
  rightClipId: string;
  xPx: number;
  yPx: number;
  type: TransitionType;
  duration: number;
}

/** `00:04.12` — mm:ss.centiseconds, the move/scrub readout. */
function formatPillTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
}

/** `03.2` — the trim readout, seconds with one decimal. */
function formatPillDuration(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return `Duration: ${safe.toFixed(1).padStart(4, '0')}s`;
}

/** True while focus sits in a text field, so tool keys cannot hijack typing. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable;
}

/** Pick the smallest interval that keeps major labels 70–140px apart. */
function chooseMajorInterval(zoom: number): number {
  for (const interval of TICK_INTERVALS) {
    if (interval * zoom >= TARGET_LABEL_PX) return interval;
  }
  return TICK_INTERVALS[TICK_INTERVALS.length - 1];
}

function isValidTransitionType(value: string): value is TransitionType {
  return TRANSITIONS.some((t) => t.id === value);
}

function resolveMediaUrlSafe(asset: MediaAsset): string | undefined {
  if (asset.url) return asset.url;
  const handle = asset.path ?? asset.assetKey;
  if (!handle) return undefined;
  try {
    return resolveHandleUrl(handle);
  } catch {
    return undefined;
  }
}

/** Bottom zone: toolbar, ruler, track heads, clips, playhead, zoom. */
export function Timeline({
  tracks,
  clips,
  durationSec,
  fps,
  playhead,
  selectedClipId,
  zoom,
  autoFitKey,
  markers = EMPTY_MARKERS,
  beatMarkers,
  onSeek,
  onSelectClip,
  onZoomChange,
  onMoveClip,
  onTrimClip,
  onSplitClip,
  onAddTrack,
  onTrackFlag,
  onAddMediaClip,
  ripple: controlledRipple,
  onRippleChange,
}: TimelineProps) {
  const { toast } = useToast();
  const storeProject = useEditorStore((s) => s.project);
  const [tool, setTool] = useState<'select' | 'razor'>('select');
  const [snap, setSnap] = useState(true);
  const [internalRipple, setInternalRipple] = useState(false);
  const ripple = controlledRipple !== undefined ? controlledRipple : internalRipple;
  const setRipple = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const value = typeof next === 'function' ? next(ripple) : next;
      if (onRippleChange) onRippleChange(value);
      else setInternalRipple(value);
    },
    [onRippleChange, ripple],
  );

  const [dragInfo, setDragInfo] = useState<DragInfo | null>(null);
  const [filmstripsByMedia, setFilmstripsByMedia] = useState<Record<string, string[]>>({});
  const [dragOverJunctionKey, setDragOverJunctionKey] = useState<string | null>(null);
  const [transitionPopover, setTransitionPopover] = useState<TransitionPopoverState | null>(null);

  // Measured scroll viewport: the ruler and lanes always span it, and auto-fit
  // settles the whole edit inside it (Fit uses viewport-80 over the duration).
  const scrollRef = useRef<HTMLDivElement>(null);
  const rulerScrollRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  /** Cursor-anchored zoom: the time under the pointer to restore after re-zoom. */
  const zoomAnchorRef = useRef<{ time: number; offsetX: number } | null>(null);

  const totalHeight = tracks.reduce((sum, track) => sum + laneHeight(track), 0);
  // Never let the track surface stop short of the viewport, or ticks and lanes
  // visibly end mid-screen on short edits.
  const laneWidthPx = Math.max(viewportWidth, Math.ceil(Math.max(durationSec + 5, 15) * zoom));

  // Build maps for real clip & asset lookups without requiring new TimelineProps.
  const realClipMap = useMemo(
    () => new Map(storeProject.clips.map((c) => [c.id, c])),
    [storeProject.clips],
  );
  const realMediaMap = useMemo(
    () => new Map(storeProject.media.map((m) => [m.id, m])),
    [storeProject.media],
  );

  // Extract & LRU-cache real video filmstrip frames for video clips on timeline.
  useEffect(() => {
    const controller = new AbortController();
    const seen = new Set<string>();

    for (const uiClip of clips) {
      if (uiClip.kind !== 'video') continue;
      const realClip = realClipMap.get(uiClip.id);
      if (!realClip?.mediaId || seen.has(realClip.mediaId)) continue;
      seen.add(realClip.mediaId);

      const asset = realMediaMap.get(realClip.mediaId);
      if (!asset) continue;

      const cached = getCachedVideoFilmstrip(asset.id);
      if (cached && cached.length > 0) {
        setFilmstripsByMedia((prev) => (prev[asset.id] === cached ? prev : { ...prev, [asset.id]: cached }));
        continue;
      }

      const srcUrl = resolveMediaUrlSafe(asset);
      void generateVideoFilmstrip(asset, {
        frameCount: 12,
        thumbWidth: 80,
        srcUrl,
        signal: controller.signal,
      }).then((frames) => {
        if (controller.signal.aborted || frames.length === 0) return;
        setFilmstripsByMedia((prev) => ({ ...prev, [asset.id]: frames }));
      });
    }

    return () => controller.abort();
  }, [clips, realClipMap, realMediaMap]);

  const fitZoom = useCallback(() => {
    // Read the live element width so the Fit button is exact even before the
    // ResizeObserver state has settled.
    const viewport = scrollRef.current?.clientWidth ?? viewportWidth;
    const target = clamp(
      Math.round((viewport - 80) / Math.max(5, durationSec)),
      MIN_ZOOM,
      MAX_ZOOM,
    );
    onZoomChange(target);
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  }, [durationSec, onZoomChange, viewportWidth]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const measure = () => setViewportWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Wheel ergonomics. The listener is native + non-passive so Ctrl/Meta+wheel
  // can be prevented from zooming the browser page.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = el.getBoundingClientRect();
        const offsetX = event.clientX - rect.left;
        const timeAtCursor = Math.max(0, (offsetX + el.scrollLeft) / zoom);
        const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        const next = clamp(zoom * factor, MIN_ZOOM, MAX_ZOOM);
        if (Math.abs(next - zoom) < 1e-4) return;
        zoomAnchorRef.current = { time: timeAtCursor, offsetX };
        onZoomChange(next);
        return;
      }
      const horizontal = event.shiftKey
        ? (event.deltaX !== 0 ? event.deltaX : event.deltaY)
        : event.deltaX;
      if (horizontal === 0) return;
      event.preventDefault();
      el.scrollLeft += horizontal;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, onZoomChange]);

  // Keep the time that sat under the cursor pinned after the zoom re-render.
  useEffect(() => {
    const el = scrollRef.current;
    const anchor = zoomAnchorRef.current;
    if (!el || !anchor) return;
    zoomAnchorRef.current = null;
    el.scrollLeft = Math.max(0, anchor.time * zoom - anchor.offsetX);
  }, [zoom]);

  // Tool keys + Ripple (R) + Copy/Paste (Ctrl/Cmd+C, Ctrl/Cmd+V).
  // Capture phase lets Ripple Delete intercept Delete/Backspace cleanly when Ripple is ON.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      // Copy selected clips
      if (mod && !event.shiftKey && !event.altKey && key === 'c') {
        const state = useEditorStore.getState();
        const ids = state.selection.clipIds.length > 0
          ? state.selection.clipIds
          : selectedClipId
            ? [selectedClipId]
            : [];
        const picked = state.project.clips.filter((c) => ids.includes(c.id));
        if (picked.length === 0) return;
        event.preventDefault();
        setClipClipboard(picked);
        toast({
          message: `Copied ${picked.length} clip${picked.length === 1 ? '' : 's'}`,
          tone: 'default',
        });
        return;
      }

      // Paste clips at playhead
      if (mod && !event.shiftKey && !event.altKey && key === 'v') {
        const copied = getClipClipboard();
        if (copied.length === 0) return;
        event.preventDefault();
        const state = useEditorStore.getState();
        const ops = planPasteClips(state.project, copied, state.playback.time);
        if (ops.length === 0) return;
        const result = state.applyOps('Paste clips', ops);
        if (result.changed && result.createdClipIds.length > 0) {
          state.setSelection({ clipIds: result.createdClipIds });
          toast({
            message: `Pasted ${result.createdClipIds.length} clip${result.createdClipIds.length === 1 ? '' : 's'} at playhead`,
            tone: 'success',
          });
        }
        return;
      }

      // Ripple-aware Delete/Backspace when Ripple Edit mode is ON
      if (ripple && !mod && !event.shiftKey && (event.key === 'Delete' || event.key === 'Backspace')) {
        const state = useEditorStore.getState();
        if (state.selection.clipIds.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          state.rippleDeleteSelection();
          return;
        }
      }

      if (mod || event.altKey) return;
      if (key === 'v') setTool('select');
      else if (key === 'c') setTool((current) => (current === 'razor' ? 'select' : 'razor'));
      else if (key === 'n') setSnap((value) => !value);
      else if (key === 'r') setRipple((value) => !value);
      else if (event.key === 'Escape' && transitionPopover) setTransitionPopover(null);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [ripple, selectedClipId, setRipple, toast, transitionPopover]);

  // Auto-fit on first measurement and whenever the project identity changes.
  // Later viewport resizes keep the user's chosen zoom.
  const fittedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (viewportWidth <= 0) return;
    const key = autoFitKey ?? '__initial__';
    if (fittedKeyRef.current === key) return;
    fittedKeyRef.current = key;
    fitZoom();
  }, [viewportWidth, autoFitKey, fitZoom]);

  const majorInterval = chooseMajorInterval(zoom);
  const minorInterval = majorInterval / MINORS_PER_MAJOR;
  const preciseLabels = majorInterval < 1;

  // Snap targets: playhead, every clip edge, every beat.
  const snapPoints = useMemo(() => {
    const points: number[] = [0, playhead];
    for (const clip of clips) {
      points.push(clip.startSec, clip.startSec + clip.durationSec);
    }
    if (beatMarkers) points.push(...beatMarkers);
    return points;
  }, [clips, playhead, beatMarkers]);

  // A clip spans the playhead far enough from both edges to actually split.
  const canSplit = clips.some(
    (clip) =>
      playhead >= clip.startSec + MIN_CLIP_DURATION &&
      playhead <= clip.startSec + clip.durationSec - MIN_CLIP_DURATION,
  );
  const hasSelection = Boolean(selectedClipId);

  const applyBoundaryTransition = useCallback(
    (leftClipId: string | null, rightClipId: string, transition: Transition | null) => {
      const ops: EditOp[] = [];
      if (leftClipId) {
        ops.push({ op: 'set_transition', clipId: leftClipId, edge: 'out', transition: null });
      }
      ops.push({ op: 'set_transition', clipId: rightClipId, edge: 'in', transition });
      const res = useEditorStore.getState().applyOps('Set transition', ops);
      if (res.changed) {
        toast({
          message: transition
            ? `Applied ${transition.type} (${transition.duration.toFixed(2)}s)`
            : 'Removed transition (cut)',
          tone: 'success',
        });
      } else if (res.warnings.length > 0) {
        toast({ message: res.warnings[0], tone: 'default' });
      }
    },
    [toast],
  );

  const handleDeleteAction = useCallback(() => {
    if (ripple) {
      rippleDeleteSelection();
    } else {
      useEditorStore.getState().deleteSelection();
    }
  }, [ripple]);

  const handleTrimCommit = useCallback(
    (clipId: string, edge: 'start' | 'end', timeSec: number) => {
      if (ripple) {
        const state = useEditorStore.getState();
        if (clipById(state.project, clipId)) {
          const ops = planRippleTrim(state.project, clipId, edge, timeSec);
          if (ops.length > 0) {
            state.applyOps('Ripple trim', ops);
            return;
          }
        }
      }
      onTrimClip?.(clipId, edge, timeSec);
    },
    [onTrimClip, ripple],
  );

  function timeFromClientX(clientX: number, rect: DOMRect | { left: number }): number {
    const time = Math.min(durationSec, Math.max(0, (clientX - rect.left) / zoom));
    return Math.round(time * fps) / fps;
  }

  function seekFromEvent(event: React.PointerEvent<HTMLDivElement>) {
    setTransitionPopover(null);
    const rect = event.currentTarget.getBoundingClientRect();
    onSeek(timeFromClientX(event.clientX, rect));
    // Empty-lane click retargets the playhead — and drops the clip selection
    // unless Shift/Ctrl is held (additive intent).
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey) {
      useEditorStore.getState().clearSelection();
    }
  }

  function acceptsLaneDrag(event: React.DragEvent<HTMLDivElement>): boolean {
    return (
      event.dataTransfer.types.includes('application/mitti-media-id') ||
      event.dataTransfer.types.includes(TRANSITION_MIME) ||
      event.dataTransfer.types.includes('Files')
    );
  }

  /** Import native OS files and lay them end-to-end from the drop timestamp. */
  async function dropNativeFiles(files: File[], at: number, trackId: string): Promise<void> {
    const result = await importRawFiles(files);
    if (result.imported.length === 0) {
      if (result.failed.length > 0) toast(`Could not import ${result.failed.length} file(s).`);
      return;
    }
    addMedia(result.imported);
    let cursor = at;
    for (const asset of result.imported) {
      const clipId = useEditorStore.getState().addMediaClip(asset.id, cursor, trackId);
      if (!clipId) continue;
      const clip = useEditorStore.getState().project.clips.find((item) => item.id === clipId);
      if (clip) cursor = clip.start + clip.duration;
    }
    if (result.failed.length > 0) toast(`Imported ${result.imported.length} · ${result.failed.length} failed.`);
  }

  function dropTransitionOnLane(
    event: React.DragEvent<HTMLDivElement>,
    trackId: string,
    trackClips: UiClip[],
  ): boolean {
    const rawType = event.dataTransfer.getData(TRANSITION_MIME);
    if (!rawType || !isValidTransitionType(rawType)) return false;
    event.preventDefault();
    setDragOverJunctionKey(null);

    const rawDur = Number(event.dataTransfer.getData(TRANSITION_DURATION_MIME));
    const defDur = findTransition(rawType)?.duration ?? 0.45;
    const dur = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : defDur;
    const payload: Transition | null = rawType === 'cut' ? null : { type: rawType, duration: dur };

    const dropTime = timeFromClientX(event.clientX, event.currentTarget.getBoundingClientRect());
    const pairs = findAdjacentClipPairs(trackClips, trackId);
    const hitToleranceSec = 28 / zoom;
    const nearestPair = pairs.find((pair) => Math.abs(pair.cutSec - dropTime) <= hitToleranceSec);
    if (nearestPair) {
      applyBoundaryTransition(nearestPair.left.id, nearestPair.right.id, payload);
      return true;
    }

    // Fallback: if dropped over a clip, apply to its closer edge (`in` or `out`)
    const targetClip = trackClips.find(
      (c) => dropTime >= c.startSec && dropTime <= c.startSec + c.durationSec,
    );
    if (targetClip) {
      const edge: 'in' | 'out' =
        dropTime - targetClip.startSec <= targetClip.durationSec / 2 ? 'in' : 'out';
      useEditorStore.getState().setTransition(targetClip.id, edge, payload);
      toast({
        message: payload
          ? `Applied ${payload.type} (${edge.toUpperCase()} · ${payload.duration.toFixed(2)}s)`
          : `Removed ${edge} transition`,
        tone: 'success',
      });
      return true;
    }
    return false;
  }

  function dropFromEvent(event: React.DragEvent<HTMLDivElement>, trackId: string, trackClips: UiClip[]) {
    if (event.dataTransfer.types.includes(TRANSITION_MIME)) {
      if (dropTransitionOnLane(event, trackId, trackClips)) return;
    }
    const at = timeFromClientX(event.clientX, event.currentTarget.getBoundingClientRect());
    const mediaId = event.dataTransfer.getData('application/mitti-media-id');
    if (mediaId) {
      event.preventDefault();
      onAddMediaClip?.(mediaId, at, trackId);
      return;
    }
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      event.preventDefault();
      void dropNativeFiles(files, at, trackId);
    }
  }

  // Track cumulative top offset so transition popovers position cleanly inside .edtl__content
  let runningTrackTop = 0;

  return (
    <section className="edtl" aria-label="Timeline">
      <div className="edtl__toolbar">
        <div className="edtl__tools" role="group" aria-label="Timeline tools">
          <Tooltip label="Select tool (V) — drag clips to move, drag edges to trim" side="top">
            <IconButton
              label="Select tool"
              size="sm"
              active={tool === 'select'}
              icon={<IconCursor size={15} />}
              onClick={() => setTool('select')}
            />
          </Tooltip>
          <Tooltip label="Razor tool (C) — click a clip to split it" side="top">
            <IconButton
              label="Razor tool"
              size="sm"
              active={tool === 'razor'}
              icon={<IconScissors size={15} />}
              onClick={() => setTool((t) => (t === 'razor' ? 'select' : 'razor'))}
            />
          </Tooltip>
          <span className="edtl__toolsep" aria-hidden="true" />
          <Tooltip label="Split at playhead (S)" side="top">
            <IconButton
              label="Split at playhead"
              size="sm"
              disabled={!canSplit}
              icon={<IconScissors size={15} />}
              onClick={() => useEditorStore.getState().splitAtPlayhead()}
            />
          </Tooltip>
          <Tooltip label={ripple ? 'Ripple Delete selection (Del)' : 'Delete selection (Del)'} side="top">
            <IconButton
              label="Delete selection"
              size="sm"
              disabled={!hasSelection}
              icon={<IconTrash size={15} />}
              onClick={handleDeleteAction}
            />
          </Tooltip>
          <Tooltip label="Ripple delete — pull later clips left (Shift+Del)" side="top">
            <IconButton
              label="Ripple delete selection"
              size="sm"
              disabled={!hasSelection}
              icon={<IconArrowLeft size={15} />}
              onClick={() => rippleDeleteSelection()}
            />
          </Tooltip>
          <Tooltip label="Duplicate clip (Ctrl+D)" side="top">
            <IconButton
              label="Duplicate clip"
              size="sm"
              disabled={!hasSelection}
              icon={<IconDuplicate size={15} />}
              onClick={() => {
                if (selectedClipId) duplicateClipStore(selectedClipId);
              }}
            />
          </Tooltip>
          <span className="edtl__toolsep" aria-hidden="true" />
          <Tooltip label={snap ? 'Snapping on (N)' : 'Snapping off (N)'} side="top">
            <IconButton
              label="Toggle snapping"
              size="sm"
              active={snap}
              icon={<IconMagnet size={15} />}
              onClick={() => setSnap((value) => !value)}
            />
          </Tooltip>
          <Tooltip
            label={
              ripple
                ? 'Ripple edit ON (R) — Delete & trim shift downstream clips'
                : 'Ripple edit OFF (R) — click to auto-shift downstream clips on delete/trim'
            }
            side="top"
          >
            <IconButton
              label="Toggle ripple edit"
              size="sm"
              active={ripple}
              icon={<IconSplit size={15} />}
              onClick={() => setRipple((value) => !value)}
            />
          </Tooltip>
        </div>

        <div className="edtl__trackadd" role="group" aria-label="Add tracks">
          <button
            type="button"
            className="edtl__addtrack"
            onClick={() => {
              if (onAddTrack) onAddTrack();
              else addTrackStore('video');
            }}
          >
            <IconPlus size={13} />
            Video Track
          </button>
          <button type="button" className="edtl__addtrack" onClick={() => addTrackStore('audio')}>
            <IconPlus size={13} />
            Audio Track
          </button>
        </div>

        <p className="edtl__info t-meta">
          {tracks.length} tracks · {clips.length} clips · {durationSec.toFixed(0)}s · {fps} fps
          {tool === 'razor' ? ' · razor' : ''}
          {ripple ? ' · ripple' : ''}
        </p>

        <div className="edtl__right">
          <div className="edtl__zoom">
            <Tooltip label="Zoom out" side="top">
              <IconButton label="Zoom out" size="xs" icon={<IconZoomOut size={14} />} onClick={() => onZoomChange(clamp(zoom - 2, MIN_ZOOM, MAX_ZOOM))} />
            </Tooltip>
            <Slider
              ariaLabel="Timeline zoom"
              value={zoom}
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={1}
              hideValue
              onChange={onZoomChange}
              className="edtl__zoomslider"
            />
            <Tooltip label="Zoom in" side="top">
              <IconButton label="Zoom in" size="xs" icon={<IconZoomIn size={14} />} onClick={() => onZoomChange(clamp(zoom + 2, MIN_ZOOM, MAX_ZOOM))} />
            </Tooltip>
            <Tooltip label="Fit the whole edit to the viewport" side="top">
              <button
                type="button"
                className="edtl__fit"
                onClick={fitZoom}
                aria-label="Fit timeline to viewport"
                title="Fit timeline to viewport"
              >
                Fit
              </button>
            </Tooltip>
            <span className="edtl__zoomreadout t-mono">{zoom} px/s</span>
          </div>
        </div>
      </div>

      <div className="edtl__ruler-row">
        <div className="edtl__headpad">
          <span className="t-eyebrow">Tracks</span>
          <span className="t-meta">{tracks.length}</span>
        </div>
        <div className="edtl__ruler-scroll" ref={rulerScrollRef}>
          <div
            className="edtl__ruler-inner"
            style={{ width: laneWidthPx }}
            onPointerDown={seekFromEvent}
          >
            <Ruler
              widthPx={laneWidthPx}
              zoom={zoom}
              minorInterval={minorInterval}
              precise={preciseLabels}
              beatMarkers={beatMarkers}
            />
            <div className="tlplayhead tlplayhead--ruler" style={{ left: playhead * zoom }} aria-hidden="true">
              <span className="tlplayhead__cap" />
            </div>
          </div>
        </div>
      </div>

      <div className="edtl__main">
        <div className="edtl__heads">
          {tracks.map((track) => {
            const trackFlags: TrackFlags = {
              muted: Boolean(track.muted),
              hidden: false,
              locked: Boolean(track.locked),
            };
            const KindIcon = trackGlyph(track.kind);
            const flag = (key: keyof TrackFlags, value: boolean) => onTrackFlag?.(track.id, key, value);
            return (
              <div className="thead" key={track.id} style={{ height: laneHeight(track) }}>
                <span className="thead__kind" aria-hidden="true">
                  <KindIcon size={13} />
                </span>
                <span className="thead__name">{track.name}</span>
                <span className="thead__controls">
                  <IconButton
                    label={trackFlags.muted ? 'Unmute track' : 'Mute track'}
                    tooltip={trackFlags.muted ? 'Unmute track' : 'Mute track'}
                    size="xs"
                    active={trackFlags.muted}
                    icon={trackFlags.muted ? <IconVolumeOff size={12} /> : <IconVolume size={12} />}
                    onClick={() => flag('muted', !trackFlags.muted)}
                  />
                  <IconButton
                    label={trackFlags.locked ? 'Unlock track' : 'Lock track'}
                    tooltip={trackFlags.locked ? 'Unlock track' : 'Lock track'}
                    size="xs"
                    active={trackFlags.locked}
                    icon={trackFlags.locked ? <IconLock size={12} /> : <IconUnlock size={12} />}
                    onClick={() => flag('locked', !trackFlags.locked)}
                  />
                </span>
              </div>
            );
          })}
        </div>

        <div
          className="edtl__scroll"
          ref={scrollRef}
          onScroll={(e) => {
            if (rulerScrollRef.current) {
              rulerScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
            }
          }}
        >
          <div
            className="edtl__content"
            style={{ width: laneWidthPx, minHeight: totalHeight }}
            onPointerDown={seekFromEvent}
          >
            <div className="edtl__lanes">
              {tracks.map((track) => {
                const locked = Boolean(track.locked);
                const trackClips = clips.filter((clip) => clip.trackId === track.id);
                const trackTop = runningTrackTop;
                runningTrackTop += laneHeight(track);
                const junctions =
                  track.kind !== 'audio' && !locked
                    ? findAdjacentClipPairs(trackClips, track.id)
                    : [];

                return (
                  <div
                    className={`tlane tlane--${track.kind} ${locked ? 'is-locked' : ''}`.trim()}
                    key={track.id}
                    style={{ height: laneHeight(track) }}
                    onDragOver={(e) => {
                      if (!acceptsLaneDrag(e)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'copy';
                    }}
                    onDrop={(e) => dropFromEvent(e, track.id, trackClips)}
                  >
                    {trackClips.map((clip) => {
                      const realClip = realClipMap.get(clip.id);
                      const asset = realClip?.mediaId ? realMediaMap.get(realClip.mediaId) : undefined;
                      const filmstripFrames = asset ? filmstripsByMedia[asset.id] : undefined;
                      return (
                        <TimelineClip
                          key={clip.id}
                          clip={clip}
                          realClip={realClip}
                          asset={asset}
                          filmstripFrames={filmstripFrames}
                          neighbours={clips
                            .filter((other) => other.trackId === track.id && other.id !== clip.id)
                            .map((other) => [other.startSec, other.startSec + other.durationSec] as [number, number])}
                          tracks={tracks}
                          zoom={zoom}
                          fps={fps}
                          snap={snap}
                          snapPoints={snapPoints}
                          selected={clip.id === selectedClipId}
                          razor={tool === 'razor'}
                          locked={locked}
                          onSelect={onSelectClip}
                          onSeek={onSeek}
                          onMove={onMoveClip}
                          onTrim={handleTrimCommit}
                          onSplit={onSplitClip}
                          onDragState={setDragInfo}
                          onBlocked={() =>
                            toast('No room on this track — the neighbours are flush. Drag onto another track, or trim first.')
                          }
                        />
                      );
                    })}

                    {/* Transition junctions between touching clips */}
                    {junctions.map((pair) => {
                      const leftReal = realClipMap.get(pair.left.id);
                      const rightReal = realClipMap.get(pair.right.id);
                      const active =
                        (rightReal?.transitionIn && rightReal.transitionIn.type !== 'cut'
                          ? rightReal.transitionIn
                          : null) ??
                        (leftReal?.transitionOut && leftReal.transitionOut.type !== 'cut'
                          ? leftReal.transitionOut
                          : null);
                      const jKey = `${pair.left.id}->${pair.right.id}`;
                      const xPx = pair.cutSec * zoom;

                      return (
                        <button
                          key={jKey}
                          type="button"
                          className={`tljunction ${active ? 'has-transition' : ''} ${dragOverJunctionKey === jKey ? 'is-dragover' : ''}`.trim()}
                          style={{ left: xPx }}
                          data-testid={`transition-junction-${pair.right.id}`}
                          aria-label={
                            active
                              ? `Edit ${active.type} transition (${active.duration.toFixed(2)}s)`
                              : `Add transition between ${pair.left.label} and ${pair.right.label}`
                          }
                          title={
                            active
                              ? `${active.type} (${active.duration.toFixed(2)}s) — click to edit or drop transition`
                              : 'Click or drop a transition between clips'
                          }
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setTransitionPopover({
                              leftClipId: pair.left.id,
                              rightClipId: pair.right.id,
                              xPx,
                              yPx: trackTop + Math.max(8, laneHeight(track) / 2),
                              type: active?.type ?? 'dissolve',
                              duration: active?.duration ?? 0.45,
                            });
                          }}
                          onDragOver={(e) => {
                            if (!e.dataTransfer.types.includes(TRANSITION_MIME)) return;
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'copy';
                            setDragOverJunctionKey(jKey);
                          }}
                          onDragLeave={(e) => {
                            e.stopPropagation();
                            setDragOverJunctionKey((cur) => (cur === jKey ? null : cur));
                          }}
                          onDrop={(e) => {
                            const rawType = e.dataTransfer.getData(TRANSITION_MIME);
                            if (!rawType || !isValidTransitionType(rawType)) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setDragOverJunctionKey(null);
                            const rawDur = Number(e.dataTransfer.getData(TRANSITION_DURATION_MIME));
                            const dur = Number.isFinite(rawDur) && rawDur > 0
                              ? rawDur
                              : (findTransition(rawType)?.duration ?? 0.45);
                            applyBoundaryTransition(
                              pair.left.id,
                              pair.right.id,
                              rawType === 'cut' ? null : { type: rawType, duration: dur },
                            );
                          }}
                        >
                          {active ? (
                            <span className="tljunction__badge">
                              <IconTransition size={10} />
                              <span className="tljunction__name t-mono">{active.type}</span>
                            </span>
                          ) : (
                            <IconPlus size={10} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {transitionPopover ? (
              <div
                className="tljunction__popover"
                style={{
                  left: Math.max(12, Math.min(laneWidthPx - 236, transitionPopover.xPx - 110)),
                  top: Math.max(30, transitionPopover.yPx + 14),
                }}
                role="dialog"
                aria-label="Edit cut transition"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="tljunction__pophead">
                  <span className="t-eyebrow">Transition</span>
                  <button
                    type="button"
                    className="tljunction__popclose"
                    aria-label="Close transition picker"
                    onClick={() => setTransitionPopover(null)}
                  >
                    <IconClose size={12} />
                  </button>
                </div>
                <div className="tljunction__popgrid">
                  {QUICK_TRANSITIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`tljunction__popopt ${transitionPopover.type === item.id ? 'is-on' : ''}`.trim()}
                      onClick={() => {
                        setTransitionPopover((cur) =>
                          cur ? { ...cur, type: item.id, duration: item.duration } : null,
                        );
                        applyBoundaryTransition(
                          transitionPopover.leftClipId,
                          transitionPopover.rightClipId,
                          { type: item.id, duration: item.duration },
                        );
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <Slider
                  label="Duration"
                  min={0.15}
                  max={1.5}
                  step={0.05}
                  value={transitionPopover.duration}
                  format={(v) => `${v.toFixed(2)}s`}
                  onChange={(v) =>
                    setTransitionPopover((cur) => (cur ? { ...cur, duration: v } : null))
                  }
                  onCommit={(v) => {
                    applyBoundaryTransition(
                      transitionPopover.leftClipId,
                      transitionPopover.rightClipId,
                      { type: transitionPopover.type, duration: v },
                    );
                  }}
                />
                <button
                  type="button"
                  className="tljunction__popremove t-mono"
                  onClick={() => {
                    applyBoundaryTransition(
                      transitionPopover.leftClipId,
                      transitionPopover.rightClipId,
                      null,
                    );
                    setTransitionPopover(null);
                  }}
                >
                  Remove transition (Cut)
                </button>
              </div>
            ) : null}

            {markers.map((marker) => (
              <span
                className="tlmarker"
                key={marker.id}
                style={{ left: marker.timeSec * zoom }}
                title={marker.label}
                aria-hidden="true"
              />
            ))}

            {dragInfo?.snapAt != null ? (
              <span className="edtl__snapguide" style={{ left: dragInfo.snapAt * zoom }} aria-hidden="true" />
            ) : null}
            {dragInfo ? (
              <span className="edtl__dragpill t-mono" style={{ left: dragInfo.left }}>
                {dragInfo.label}
              </span>
            ) : null}

            <div className="tlplayhead" style={{ left: playhead * zoom }} aria-hidden="true">
              <span className="tlplayhead__cap" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Ruler({
  widthPx,
  zoom,
  minorInterval,
  precise,
  beatMarkers,
}: {
  widthPx: number;
  zoom: number;
  minorInterval: number;
  precise: boolean;
  beatMarkers?: number[];
}) {
  const ticks = useMemo(() => {
    const step = Math.max(minorInterval, 0.001);
    const count = Math.min(Math.floor(widthPx / (step * zoom)) + 1, MAX_TICKS);
    return Array.from({ length: Math.max(0, count) }, (_, index) => index * step);
  }, [widthPx, minorInterval, zoom]);

  return (
    <div className="edtl__ruler" style={{ width: widthPx }}>
      {ticks.map((second, index) => {
        const major = index % MINORS_PER_MAJOR === 0;
        return (
          <span
            key={index}
            className={`edtl__tick ${major ? 'is-major' : ''}`.trim()}
            style={{ left: second * zoom }}
          >
            {major ? <span className="edtl__ticklabel t-mono">{rulerLabel(second, precise)}</span> : null}
          </span>
        );
      })}
      {beatMarkers?.map((beat) => (
        <span
          key={beat}
          className="edtl__beatmarker"
          style={{ left: beat * zoom }}
          title={`Beat: ${beat.toFixed(2)}s`}
          aria-hidden="true"
        >
          <span className="edtl__beatmarker-dot" />
        </span>
      ))}
    </div>
  );
}

interface DragState {
  left: number;
  width: number;
}

function TimelineClip({
  clip,
  realClip,
  asset,
  filmstripFrames,
  neighbours,
  tracks,
  zoom,
  fps,
  snap,
  snapPoints,
  selected,
  razor,
  locked,
  onSelect,
  onSeek,
  onMove,
  onTrim,
  onSplit,
  onDragState,
  onBlocked,
}: {
  clip: UiClip;
  realClip?: Clip;
  asset?: MediaAsset;
  filmstripFrames?: string[];
  neighbours: Array<[number, number]>;
  tracks: UiTrack[];
  zoom: number;
  fps: number;
  snap: boolean;
  snapPoints: number[];
  selected: boolean;
  razor: boolean;
  locked: boolean;
  onSelect: (id: string) => void;
  onSeek: (timeSec: number) => void;
  onMove?: (clipId: string, startSec: number, trackId?: string) => void;
  onTrim?: (clipId: string, edge: 'start' | 'end', timeSec: number) => void;
  onSplit?: (clipId: string, atSec: number) => void;
  /** live float readout for the drag/trim pill + snap guide */
  onDragState?: (info: DragInfo | null) => void;
  onBlocked?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const width = Math.max(14, clip.durationSec * zoom - 2);
  const left = clip.startSec * zoom;

  const keyframeFractions = useMemo(() => {
    if (clip.keyframeFractions && clip.keyframeFractions.length > 0) return clip.keyframeFractions;
    return realClip ? computeClipKeyframeFractions(realClip) : [];
  }, [clip.keyframeFractions, realClip]);

  // Real animation data wins. When the clip is animated but its keyframe
  // positions are not available yet, one honest badge — never fake diamonds.
  const showKeyframeBadge = Boolean(clip.hasKeyframes) && keyframeFractions.length === 0;

  const peaks = useMemo(() => {
    if (realClip && asset?.peaks && asset.peaks.length > 0) {
      return sliceClipPeaks(realClip, asset, clamp(Math.round(width / 4), 24, 256)) ?? clip.peaks;
    }
    return clip.peaks;
  }, [asset, clip.peaks, realClip, width]);

  const stripCount = clamp(Math.round(width / 44), 2, 24);
  const slicedFrames = useMemo(() => {
    if (clip.kind !== 'video' || !filmstripFrames || filmstripFrames.length === 0) return [];
    const span = realClip ?? { in: clip.inSec ?? 0, duration: clip.durationSec, speed: 1 };
    return sliceFilmstripFrames(filmstripFrames, span, asset?.duration ?? clip.durationSec, stripCount);
  }, [asset?.duration, clip.durationSec, clip.inSec, clip.kind, filmstripFrames, realClip, stripCount]);

  const frameStep = 1 / Math.max(1, fps);

  /** Quantise to a frame, then magnetise to the nearest snap point. */
  function snapValue(value: number): { time: number; snapAt: number | null } {
    let t = Math.round(value / frameStep) * frameStep;
    let snapped = false;
    if (snap) {
      const tolerance = 6 / zoom; // 6 px in seconds
      for (const p of snapPoints) {
        if (Math.abs(t - p) <= tolerance) {
          t = p;
          snapped = true;
          break;
        }
      }
    }
    const time = Math.max(0, Math.round(t * 1000) / 1000);
    return { time, snapAt: snapped ? time : null };
  }

  function snapTime(value: number): number {
    return snapValue(value).time;
  }

  function beginDrag(mode: 'move' | 'trim-start' | 'trim-end') {
    return (event: React.PointerEvent<HTMLElement>) => {
      event.stopPropagation();
      event.preventDefault();
      if (locked) return;

      if (razor && mode === 'move' && onSplit) {
        const rect = event.currentTarget.getBoundingClientRect();
        const at = clip.startSec + (event.clientX - rect.left) / zoom;
        if (at > clip.startSec + MIN_CLIP_SEC && at < clip.startSec + clip.durationSec - MIN_CLIP_SEC) {
          onSplit(clip.id, snapTime(at));
        }
        return;
      }

      onSelect(clip.id);

      const startX = event.clientX;
      const startY = event.clientY;
      const origStart = clip.startSec;
      const origDur = clip.durationSec;
      let pending: { start: number; trackId?: string } | { edge: 'start' | 'end'; time: number } | null = null;
      let moved = false;
      let blocked = false;

      const laneLayout = tracks.map((t) => ({ id: t.id, height: laneHeight(t) }));

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = (moveEvent.clientX - startX) / zoom;
        if (Math.abs(moveEvent.clientX - startX) > 2 || Math.abs(moveEvent.clientY - startY) > 2) moved = true;

        if (mode === 'move') {
          // Which lane is under the pointer? Dragging onto another track is how
          // you move a clip when its own track is packed flush.
          let trackId: string | undefined;
          const lanesEl = ref.current?.closest('.edtl__lanes') as HTMLElement | null;
          if (lanesEl) {
            const rect = lanesEl.getBoundingClientRect();
            const relY = moveEvent.clientY - rect.top;
            let y = 0;
            for (const lane of laneLayout) {
              if (relY >= y && relY < y + lane.height) {
                trackId = lane.id;
                break;
              }
              y += lane.height;
            }
          }
          const sameTrack = !trackId || trackId === clip.trackId;
          const snapped = snapValue(origStart + dx);
          const start = sameTrack
            ? clampToGap(snapped.time, origDur, neighbours, origStart)
            : Math.max(0, snapped.time);
          blocked = sameTrack && Math.abs(start - origStart) < 1e-6 && Math.abs(dx) > 0.2;
          pending = { start, trackId: sameTrack ? undefined : trackId };
          setDrag({ left: start * zoom, width: origDur * zoom });
          onDragState?.({
            left: start * zoom,
            width: origDur * zoom,
            label: formatPillTime(start),
            snapAt: Math.abs(start - snapped.time) < 1e-6 ? snapped.snapAt : null,
          });
        } else if (mode === 'trim-start') {
          const snapped = snapValue(origStart + dx);
          const time = Math.min(snapped.time, origStart + origDur - MIN_CLIP_SEC);
          const trimmed = origStart + origDur - time;
          pending = { edge: 'start', time };
          setDrag({ left: time * zoom, width: trimmed * zoom });
          onDragState?.({
            left: time * zoom,
            width: trimmed * zoom,
            label: formatPillDuration(trimmed),
            snapAt: Math.abs(time - snapped.time) < 1e-6 ? snapped.snapAt : null,
          });
        } else {
          const snapped = snapValue(origStart + origDur + dx);
          const time = Math.max(origStart + MIN_CLIP_SEC, snapped.time);
          const trimmed = time - origStart;
          pending = { edge: 'end', time };
          setDrag({ left: origStart * zoom, width: trimmed * zoom });
          onDragState?.({
            left: origStart * zoom,
            width: trimmed * zoom,
            label: formatPillDuration(trimmed),
            snapAt: Math.abs(time - snapped.time) < 1e-6 ? snapped.snapAt : null,
          });
        }
      };

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        setDrag(null);
        onDragState?.(null);
        if (!moved || !pending) return;
        if ('start' in pending) {
          if (pending.trackId) onMove?.(clip.id, pending.start, pending.trackId);
          else if (onMove && pending.start !== origStart) onMove(clip.id, pending.start);
          else if (blocked) onBlocked?.();
        } else if (onTrim) {
          onTrim(clip.id, pending.edge, pending.time);
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    };
  }

  const hasPeaks = Array.isArray(peaks) && peaks.length > 0;

  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      className={`tlclip tlclip--${clip.kind} ${selected ? 'is-selected' : ''} ${razor ? 'is-razor' : ''} ${locked ? 'is-locked' : ''}`.trim()}
      style={drag ? { left: drag.left, width: Math.max(14, drag.width - 2) } : { left, width }}
      aria-pressed={selected}
      aria-label={`${clip.label}, ${clip.kind} clip starting at ${clip.startSec.toFixed(2)} seconds`}
      title={locked ? 'Track is locked' : razor ? 'Click to split' : 'Drag to move · drag edges to trim'}
      onPointerDown={beginDrag('move')}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(clip.id);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(clip.id);
        }
      }}
    >
      {clip.kind === 'video' || clip.kind === 'image' ? (
        <span className="tlclip__still" aria-hidden="true">
          {slicedFrames.length > 0 ? (
            <span className="tlclip__filmstrip">
              {slicedFrames.map((src, idx) => (
                <span
                  key={idx}
                  className="tlclip__filmframe"
                  style={{ backgroundImage: `url(${src})` }}
                />
              ))}
            </span>
          ) : (
            <Filmstrip
              seed={clip.seed}
              frames={Math.max(2, Math.round(clip.durationSec / 3))}
              thumbnailUrl={clip.thumbnailUrl}
              showPerforations={false}
              showIndex={false}
            />
          )}
        </span>
      ) : null}

      {clip.kind === 'video' && hasPeaks ? (
        <span className="tlclip__videowave" aria-hidden="true">
          <ClipPeaks peaks={peaks} widthPx={width} />
        </span>
      ) : null}

      {clip.kind === 'audio' ? (
        <span className="tlclip__wave" aria-hidden="true">
          {hasPeaks ? (
            <ClipPeaks peaks={peaks} widthPx={width} />
          ) : (
            <span className="tlhorizon" />
          )}
        </span>
      ) : null}

      {clip.kind === 'motion' ? (
        <span className="tlclip__motionmark" aria-hidden="true">
          <IconMotion size={12} />
        </span>
      ) : null}

      {clip.kind === 'text' ? (
        <span className="tlclip__motionmark" aria-hidden="true">
          <IconText size={12} />
        </span>
      ) : null}

      <span className="tlclip__label t-mono">{clip.label}</span>

      {keyframeFractions.map((fraction) => {
        const keyTime = clip.startSec + fraction * clip.durationSec;
        return (
          <button
            key={fraction}
            type="button"
            className="tlclip__key"
            style={{ left: `${fraction * 100}%` }}
            aria-label={`Seek to keyframe at ${keyTime.toFixed(2)}s`}
            title={`Keyframe at ${keyTime.toFixed(2)}s — click to seek`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(clip.id);
              onSeek(keyTime);
            }}
          />
        );
      })}

      {showKeyframeBadge ? (
        <span className="tlclip__keybadge" title="Animated clip" aria-hidden="true">
          <IconKeyframe size={10} />
        </span>
      ) : null}

      {selected ? (
        <>
          <span
            className="tlclip__handle tlclip__handle--l"
            aria-hidden="true"
            onPointerDown={beginDrag('trim-start')}
          />
          <span
            className="tlclip__handle tlclip__handle--r"
            aria-hidden="true"
            onPointerDown={beginDrag('trim-end')}
          />
        </>
      ) : null}
    </div>
  );
}

/**
 * Real waveform: max-pooled amplitudes from `clip.peaks`, resampled to one bar
 * per ~4px of the clip on screen and drawn symmetrically about the centre line.
 * Nothing here is synthesized — an absent waveform renders no bars at all.
 */
function ClipPeaks({ peaks, widthPx }: { peaks: number[]; widthPx: number }) {
  const bars = useMemo(() => {
    const count = Math.max(1, Math.min(1500, Math.floor(widthPx / 4)));
    const n = peaks.length;
    const out: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const s0 = (i * n) / count;
      const s1 = ((i + 1) * n) / count;
      let value: number;
      if (s1 - s0 >= 1) {
        // Downsampling: max-pool every source peak the bar covers.
        const first = Math.floor(s0);
        const last = Math.min(n - 1, Math.max(first, Math.ceil(s1) - 1));
        let max = 0;
        for (let j = first; j <= last; j += 1) {
          const sample = peaks[j];
          if (Number.isFinite(sample) && sample > max) max = sample;
        }
        value = max;
      } else {
        // Upsampling: interpolate at the bar centre so a narrow waveform stays smooth.
        const centre = (s0 + s1) / 2;
        const lower = Math.floor(centre);
        const upper = Math.min(n - 1, Math.ceil(centre));
        const a = Number.isFinite(peaks[lower]) ? peaks[lower] : 0;
        const b = Number.isFinite(peaks[upper]) ? peaks[upper] : 0;
        value = a + (b - a) * (centre - lower);
      }
      out.push(clamp(value, 0, 1));
    }
    return out;
  }, [peaks, widthPx]);

  return (
    <span className="tlpeak">
      {bars.map((value, index) => (
        <span
          key={index}
          className="tlpeak__bar"
          style={{ height: `${Math.max(6, Math.round(value * 100))}%` }}
        />
      ))}
    </span>
  );
}
