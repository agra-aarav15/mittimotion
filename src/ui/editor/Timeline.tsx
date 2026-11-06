import { useMemo, useRef, useState } from 'react';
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
  IconCursor,
  IconEye,
  IconEyeOff,
  IconLock,
  IconMotion,
  IconMore,
  IconMagnet,
  IconPlus,
  IconScissors,
  IconText,
  IconAudio,
  IconFilm,
  IconCaptions,
  IconVolume,
  IconVolumeOff,
  IconUnlock,
  IconZoomIn,
  IconZoomOut,
} from '@/ui/icons';
import {
  MOCK_MARKERS,
  type UiClip,
  type UiMarker,
  type UiTrack,
} from '@/ui/mock';
import './editor.css';

export interface TimelineProps {
  tracks: UiTrack[];
  clips: UiClip[];
  durationSec: number;
  fps: number;
  playhead: number;
  selectedClipId?: string;
  zoom: number;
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

function rulerLabel(second: number): string {
  const m = Math.floor(second / 60);
  const s = second % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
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
  markers = MOCK_MARKERS,
  beatMarkers,
  onSeek,
  onSelectClip,
  onZoomChange,
  onMoveClip,
  onTrimClip,
  onSplitClip,
  onAddTrack,
  onTrackFlag,
}: TimelineProps) {
  const { toast } = useToast();
  const [tool, setTool] = useState<'select' | 'razor'>('select');
  const [snap, setSnap] = useState(true);

  const totalHeight = tracks.reduce((sum, track) => sum + track.height, 0);
  const contentWidth = Math.max(durationSec * zoom + 96, 480);

  // Snap targets: playhead, every clip edge, every beat.
  const snapPoints = useMemo(() => {
    const points: number[] = [0, playhead];
    for (const clip of clips) {
      points.push(clip.startSec, clip.startSec + clip.durationSec);
    }
    if (beatMarkers) points.push(...beatMarkers);
    return points;
  }, [clips, playhead, beatMarkers]);

  function seekFromEvent(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const time = Math.min(durationSec, Math.max(0, (event.clientX - rect.left) / zoom));
    onSeek(Math.round(time * fps) / fps);
  }

  return (
    <section className="edtl" aria-label="Timeline">
      <div className="edtl__toolbar">
        <div className="edtl__tools" role="group" aria-label="Timeline tools">
          <Tooltip label="Select tool — drag clips to move, drag edges to trim" side="top">
            <IconButton
              label="Select tool"
              size="sm"
              active={tool === 'select'}
              icon={<IconCursor size={15} />}
              onClick={() => setTool('select')}
            />
          </Tooltip>
          <Tooltip label="Razor tool — click a clip to split it" side="top">
            <IconButton
              label="Razor tool"
              size="sm"
              active={tool === 'razor'}
              icon={<IconScissors size={15} />}
              onClick={() => setTool((t) => (t === 'razor' ? 'select' : 'razor'))}
            />
          </Tooltip>
          <span className="edtl__toolsep" aria-hidden="true" />
          <Tooltip label={snap ? 'Snapping on' : 'Snapping off'} side="top">
            <IconButton
              label="Toggle snapping"
              size="sm"
              active={snap}
              icon={<IconMagnet size={15} />}
              onClick={() => setSnap((value) => !value)}
            />
          </Tooltip>
        </div>

        <p className="edtl__info t-meta">
          {tracks.length} tracks · {clips.length} clips · {durationSec.toFixed(0)}s · {fps} fps
          {tool === 'razor' ? ' · razor' : ''}
        </p>

        <div className="edtl__right">
          <div className="edtl__zoom">
            <Tooltip label="Zoom out" side="top">
              <IconButton label="Zoom out" size="xs" icon={<IconZoomOut size={14} />} onClick={() => onZoomChange(Math.max(6, zoom - 2))} />
            </Tooltip>
            <Slider
              ariaLabel="Timeline zoom"
              value={zoom}
              min={6}
              max={48}
              step={1}
              hideValue
              onChange={onZoomChange}
              className="edtl__zoomslider"
            />
            <Tooltip label="Zoom in" side="top">
              <IconButton label="Zoom in" size="xs" icon={<IconZoomIn size={14} />} onClick={() => onZoomChange(Math.min(48, zoom + 2))} />
            </Tooltip>
            <span className="edtl__zoomreadout t-mono">{zoom} px/s</span>
          </div>
          <button
            type="button"
            className="edtl__addtrack"
            onClick={() => {
              if (onAddTrack) onAddTrack();
              else toast('Adding tracks is not available here.');
            }}
          >
            <IconPlus size={13} />
            Track
          </button>
          <Tooltip label="Timeline options" side="top">
            <IconButton
              label="Timeline options"
              size="sm"
              icon={<IconMore size={15} />}
              onClick={() => toast('Snapping, ripple and roll edits live in the toolbar toggles; more options land with the command palette.')}
            />
          </Tooltip>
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
                    label={`${trackFlags.muted ? 'Unmute' : 'Mute'} ${track.name} track`}
                    size="xs"
                    active={trackFlags.muted}
                    icon={trackFlags.muted ? <IconVolumeOff size={12} /> : <IconVolume size={12} />}
                    onClick={() => flag('muted', !trackFlags.muted)}
                  />
                  <IconButton
                    label={`${trackFlags.locked ? 'Unlock' : 'Lock'} ${track.name} track`}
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

        <div className="edtl__scroll">
          <div
            className="edtl__content"
            style={{ width: contentWidth, minHeight: totalHeight + 26 }}
            onPointerDown={seekFromEvent}
          >
            <Ruler durationSec={durationSec} zoom={zoom} beatMarkers={beatMarkers} />
            <div className="edtl__lanes">
              {tracks.map((track) => {
                const locked = Boolean(track.locked);
                const trackClips = clips.filter((clip) => clip.trackId === track.id);
                return (
                  <div
                    className={`tlane tlane--${track.kind} ${locked ? 'is-locked' : ''}`.trim()}
                    key={track.id}
                    style={{ height: track.height }}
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

            <div className="tlplayhead" style={{ left: playhead * zoom }} aria-hidden="true">
              <span className="tlplayhead__cap" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Ruler({ durationSec, zoom, beatMarkers }: { durationSec: number; zoom: number; beatMarkers?: number[] }) {
  const ticks = useMemo(() => Array.from({ length: Math.ceil(durationSec) + 1 }, (_, i) => i), [durationSec]);
  return (
    <div className="edtl__ruler" style={{ width: durationSec * zoom + 96 }}>
      {ticks.map((second) => {
        const major = second % 5 === 0;
        return (
          <span
            key={second}
            className={`edtl__tick ${major ? 'is-major' : ''}`.trim()}
            style={{ left: second * zoom }}
          >
            {major ? <span className="edtl__ticklabel t-mono">{rulerLabel(second)}</span> : null}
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
  onBlocked?: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const width = Math.max(14, clip.durationSec * zoom - 2);
  const left = clip.startSec * zoom;
  const keyframes = selected && clip.hasKeyframes ? [0.18, 0.46, 0.78] : [];

  const frameStep = 1 / Math.max(1, fps);

  function snapTime(value: number): number {
    let t = Math.round(value / frameStep) * frameStep;
    if (snap) {
      const tolerance = 6 / zoom; // 6 px in seconds
      for (const p of snapPoints) {
        if (Math.abs(t - p) <= tolerance) {
          t = p;
          break;
        }
      }
    }
    return Math.max(0, Math.round(t * 1000) / 1000);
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
          const start = sameTrack
            ? clampToGap(snapTime(origStart + dx), origDur, neighbours, origStart)
            : Math.max(0, snapTime(origStart + dx));
          blocked = sameTrack && Math.abs(start - origStart) < 1e-6 && Math.abs(dx) > 0.2;
          pending = { start, trackId: sameTrack ? undefined : trackId };
          setDrag({ left: start * zoom, width: origDur * zoom });
        } else if (mode === 'trim-start') {
          const time = Math.min(snapTime(origStart + dx), origStart + origDur - MIN_CLIP_SEC);
          pending = { edge: 'start', time };
          setDrag({ left: time * zoom, width: (origStart + origDur - time) * zoom });
        } else {
          const time = Math.max(origStart + MIN_CLIP_SEC, snapTime(origStart + origDur + dx));
          pending = { edge: 'end', time };
          setDrag({ left: origStart * zoom, width: (time - origStart) * zoom });
        }
      };

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        setDrag(null);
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
            showPerforations={false}
            showIndex={false}
          />
        </span>
      ) : null}

      {clip.kind === 'audio' ? (
        <span className="tlclip__wave" aria-hidden="true">
          <Waveform seed={clip.seed} />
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

      {keyframes.map((fraction) => (
        <span
          key={fraction}
          className="tlclip__key"
          style={{ left: `${Math.round(fraction * 100)}%` }}
          aria-hidden="true"
        />
      ))}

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

function Waveform({ seed }: { seed: number }) {
  const bars = useMemo(() => {
    let value = seed || 1;
    const out: number[] = [];
    for (let i = 0; i < 48; i += 1) {
      value = (value * 1103515245 + 12345) & 0x7fffffff;
      out.push(0.25 + (value % 1000) / 1000 * 0.7);
    }
    return out;
  }, [seed]);
  return (
    <span className="tlwave" aria-hidden="true">
      {bars.map((bar, i) => (
        <span key={i} style={{ height: `${Math.round(bar * 100)}%` }} />
      ))}
    </span>
  );
}
