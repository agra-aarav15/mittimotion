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
  IconCursor,
  IconDuplicate,
  IconLock,
  IconMotion,
  IconMagnet,
  IconPlus,
  IconScissors,
  IconText,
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
  splitAtPlayhead,
  useEditorStore,
} from '@/core/store';
import { MIN_CLIP_DURATION } from '@/core/util';
import './editor.css';
/* Loaded after editor.css on purpose: the precision-timeline rules here win the
   cascade without touching the shared editor stylesheet. */
import './timeline.css';

/** No markers until the project really has some: never invent timeline data. */
const EMPTY_MARKERS: UiMarker[] = [];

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
}

interface TrackFlags {
  muted: boolean;
  hidden: boolean;
  locked: boolean;
}

const MIN_CLIP_SEC = 0.1;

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
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
}

/** Pick the smallest interval that keeps major labels 70–140px apart. */
function chooseMajorInterval(zoom: number): number {
  for (const interval of TICK_INTERVALS) {
    if (interval * zoom >= TARGET_LABEL_PX) return interval;
  }
  return TICK_INTERVALS[TICK_INTERVALS.length - 1];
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
}: TimelineProps) {
  const { toast } = useToast();
  const [tool, setTool] = useState<'select' | 'razor'>('select');
  const [snap, setSnap] = useState(true);
  const [dragInfo, setDragInfo] = useState<DragInfo | null>(null);

  // Measured scroll viewport: the ruler and lanes always span it, and auto-fit
  // settles the whole edit inside it (Fit uses viewport-80 over the duration).
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  /** Cursor-anchored zoom: the time under the pointer to restore after re-zoom. */
  const zoomAnchorRef = useRef<{ time: number; offsetX: number } | null>(null);

  const totalHeight = tracks.reduce((sum, track) => sum + track.height, 0);
  // Never let the track surface stop short of the viewport, or ticks and lanes
  // visibly end mid-screen on short edits.
  const laneWidthPx = Math.max(viewportWidth, Math.ceil(Math.max(durationSec + 5, 15) * zoom));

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

  // Tool keys that belong to the timeline surface itself: V select, C razor,
  // N magnetic snap. Skipped while typing so they never hijack text fields.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === 'v') setTool('select');
      else if (key === 'c') setTool((current) => (current === 'razor' ? 'select' : 'razor'));
      else if (key === 'n') setSnap((value) => !value);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  function timeFromClientX(clientX: number, rect: DOMRect | { left: number }): number {
    const time = Math.min(durationSec, Math.max(0, (clientX - rect.left) / zoom));
    return Math.round(time * fps) / fps;
  }

  function seekFromEvent(event: React.PointerEvent<HTMLDivElement>) {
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

  function dropFromEvent(event: React.DragEvent<HTMLDivElement>, trackId: string) {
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
          <Tooltip label="Delete selection (Del)" side="top">
            <IconButton
              label="Delete selection"
              size="sm"
              disabled={!hasSelection}
              icon={<IconTrash size={15} />}
              onClick={() => useEditorStore.getState().deleteSelection()}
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

      <div className="edtl__main">
        <div className="edtl__heads">
          <div className="edtl__headpad">
            <span className="t-eyebrow">Tracks</span>
            <span className="t-meta">{tracks.length}</span>
          </div>
          {tracks.map((track) => {
            const trackFlags: TrackFlags = {
              muted: Boolean(track.muted),
              hidden: false,
              locked: Boolean(track.locked),
            };
            const KindIcon = trackGlyph(track.kind);
            const flag = (key: keyof TrackFlags, value: boolean) => onTrackFlag?.(track.id, key, value);
            return (
              <div className="thead" key={track.id} style={{ height: track.height }}>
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

        <div className="edtl__scroll" ref={scrollRef}>
          <div
            className="edtl__content"
            style={{ width: laneWidthPx, minHeight: totalHeight + 26 }}
            onPointerDown={seekFromEvent}
          >
            <Ruler
              widthPx={laneWidthPx}
              zoom={zoom}
              minorInterval={minorInterval}
              precise={preciseLabels}
              beatMarkers={beatMarkers}
            />
            <div className="edtl__lanes">
              {tracks.map((track) => {
                const locked = Boolean(track.locked);
                const trackClips = clips.filter((clip) => clip.trackId === track.id);
                return (
                  <div
                    className={`tlane tlane--${track.kind} ${locked ? 'is-locked' : ''}`.trim()}
                    key={track.id}
                    style={{ height: track.height }}
                    onDragOver={(e) => {
                      if (!acceptsLaneDrag(e)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'copy';
                    }}
                    onDrop={(e) => dropFromEvent(e, track.id)}
                  >
                    {trackClips.map((clip) => (
                      <TimelineClip
                        key={clip.id}
                        clip={clip}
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
                        onMove={onMoveClip}
                        onTrim={onTrimClip}
                        onSplit={onSplitClip}
                        onDragState={setDragInfo}
                        onBlocked={() =>
                          toast('No room on this track — the neighbours are flush. Drag onto another track, or trim first.')
                        }
                      />
                    ))}
                  </div>
                );
              })}
            </div>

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
  onMove,
  onTrim,
  onSplit,
  onDragState,
  onBlocked,
}: {
  clip: UiClip;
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
  onMove?: (clipId: string, startSec: number, trackId?: string) => void;
  onTrim?: (clipId: string, edge: 'start' | 'end', timeSec: number) => void;
  onSplit?: (clipId: string, atSec: number) => void;
  /** live float readout for the drag/trim pill + snap guide */
  onDragState?: (info: DragInfo | null) => void;
  onBlocked?: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const width = Math.max(14, clip.durationSec * zoom - 2);
  const left = clip.startSec * zoom;
  const keyframeFractions = clip.keyframeFractions ?? [];
  // Real animation data wins. When the clip is animated but its keyframe
  // positions are not available yet, one honest badge — never fake diamonds.
  const showKeyframeBadge = Boolean(clip.hasKeyframes) && keyframeFractions.length === 0;
  const peaks = clip.peaks;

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
    return (event: React.PointerEvent<HTMLButtonElement>) => {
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

      const laneLayout = tracks.map((t) => ({ id: t.id, height: t.height }));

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

  return (
    <button
      ref={ref}
      type="button"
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
    >
      {clip.kind === 'video' || clip.kind === 'image' ? (
        <span className="tlclip__still" aria-hidden="true">
          <Filmstrip
            seed={clip.seed}
            frames={Math.max(2, Math.round(clip.durationSec / 3))}
            thumbnailUrl={clip.thumbnailUrl}
            showPerforations={false}
            showIndex={false}
          />
        </span>
      ) : null}

      {clip.kind === 'audio' ? (
        <span className="tlclip__wave" aria-hidden="true">
          {Array.isArray(peaks) && peaks.length > 0 ? (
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

      {keyframeFractions.map((fraction) => (
        <span
          key={fraction}
          className="tlclip__key"
          style={{ left: `${fraction * 100}%` }}
          aria-hidden="true"
        />
      ))}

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
    </button>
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
