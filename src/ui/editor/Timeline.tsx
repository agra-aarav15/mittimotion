import { useMemo, useState } from 'react';
import { IconButton, Slider, Tooltip, useToast } from '@/ui/primitives';
import { Filmstrip } from '@/ui/primitives';
import {
  MOCK_MARKERS,
  mockPeaks,
  type UiClip,
  type UiMarker,
  type UiTrack,
} from '@/ui/mock';
import {
  IconAudio,
  IconCaptions,
  IconCursor,
  IconEye,
  IconEyeOff,
  IconFilm,
  IconLayers,
  IconLock,
  IconMagnet,
  IconMore,
  IconMotion,
  IconPlus,
  IconScissors,
  IconText,
  IconUnlock,
  IconVolume,
  IconVolumeOff,
  IconZoomIn,
  IconZoomOut,
} from '@/ui/icons';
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
}

interface TrackFlags {
  muted: boolean;
  hidden: boolean;
  locked: boolean;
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
}: TimelineProps) {
  const { toast } = useToast();
  const [tool, setTool] = useState<'select' | 'razor'>('select');
  const [snap, setSnap] = useState(true);
  const [flags, setFlags] = useState<Record<string, TrackFlags>>(() =>
    Object.fromEntries(
      tracks.map((track) => [
        track.id,
        { muted: Boolean(track.muted), hidden: false, locked: Boolean(track.locked) },
      ]),
    ),
  );

  const totalHeight = tracks.reduce((sum, track) => sum + track.height, 0);
  const contentWidth = Math.max(durationSec * zoom + 96, 480);

  function toggleFlag(trackId: string, key: keyof TrackFlags) {
    setFlags((current) => ({
      ...current,
      [trackId]: { ...current[trackId], [key]: !current[trackId]?.[key] },
    }));
  }

  function seekFromEvent(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const time = Math.min(durationSec, Math.max(0, (event.clientX - rect.left) / zoom));
    onSeek(Math.round(time * fps) / fps);
  }

  return (
    <section className="edtl" aria-label="Timeline">
      <div className="edtl__toolbar">
        <div className="edtl__tools" role="group" aria-label="Timeline tools">
          <Tooltip label="Select tool" side="top">
            <IconButton
              label="Select tool"
              size="sm"
              active={tool === 'select'}
              icon={<IconCursor size={15} />}
              onClick={() => setTool('select')}
            />
          </Tooltip>
          <Tooltip label="Razor tool — M2" side="top">
            <IconButton
              label="Razor tool"
              size="sm"
              active={tool === 'razor'}
              icon={<IconScissors size={15} />}
              onClick={() => {
                setTool('razor');
                toast('Razor cutting arrives with the editor core (M2).');
              }}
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
            onClick={() => toast('Adding tracks arrives with the editor core (M2).')}
          >
            <IconPlus size={13} />
            Track
          </button>
          <Tooltip label="Timeline options" side="top">
            <IconButton
              label="Timeline options"
              size="sm"
              icon={<IconMore size={15} />}
              onClick={() => toast('Timeline options arrive with the editor core (M2).')}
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
            const trackFlags = flags[track.id] ?? { muted: false, hidden: false, locked: false };
            const KindIcon = trackGlyph(track.kind);
            return (
              <div className="thead" key={track.id} style={{ height: track.height }}>
                <span className="thead__kind" aria-hidden="true">
                  <KindIcon size={13} />
                </span>
                <span className="thead__name">{track.name}</span>
                <span className="thead__controls">
                  <IconButton
                    label={`${trackFlags.hidden ? 'Show' : 'Hide'} ${track.name} track`}
                    size="xs"
                    active={trackFlags.hidden}
                    icon={trackFlags.hidden ? <IconEyeOff size={12} /> : <IconEye size={12} />}
                    onClick={() => toggleFlag(track.id, 'hidden')}
                  />
                  {track.kind !== 'caption' && track.kind !== 'text' ? (
                    <IconButton
                      label={`${trackFlags.muted ? 'Unmute' : 'Mute'} ${track.name} track`}
                      size="xs"
                      active={trackFlags.muted}
                      icon={trackFlags.muted ? <IconVolumeOff size={12} /> : <IconVolume size={12} />}
                      onClick={() => toggleFlag(track.id, 'muted')}
                    />
                  ) : null}
                  <IconButton
                    label={`${trackFlags.locked ? 'Unlock' : 'Lock'} ${track.name} track`}
                    size="xs"
                    active={trackFlags.locked}
                    icon={trackFlags.locked ? <IconLock size={12} /> : <IconUnlock size={12} />}
                    onClick={() => toggleFlag(track.id, 'locked')}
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
                const trackFlags = flags[track.id] ?? { muted: false, hidden: false, locked: false };
                const trackClips = clips.filter((clip) => clip.trackId === track.id);
                return (
                  <div
                    className={`tlane tlane--${track.kind} ${trackFlags.hidden ? 'is-hidden' : ''}`.trim()}
                    key={track.id}
                    style={{ height: track.height }}
                  >
                    {trackClips.map((clip) => (
                      <TimelineClip
                        key={clip.id}
                        clip={clip}
                        zoom={zoom}
                        selected={clip.id === selectedClipId}
                        onSelect={onSelectClip}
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
function TimelineClip({
  clip,
  zoom,
  selected,
  onSelect,
}: {
  clip: UiClip;
  zoom: number;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const width = Math.max(14, clip.durationSec * zoom - 2);
  const left = clip.startSec * zoom;
  const keyframes = selected && clip.hasKeyframes ? [0.18, 0.46, 0.78] : [];

  return (
    <button
      type="button"
      className={`tlclip tlclip--${clip.kind} ${selected ? 'is-selected' : ''}`.trim()}
      style={{ left, width }}
      aria-pressed={selected}
      aria-label={`${clip.label}, clip on ${clip.trackId} track`}
      onPointerDown={(event) => event.stopPropagation()}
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
          <span className="tlclip__handle tlclip__handle--l" aria-hidden="true" />
          <span className="tlclip__handle tlclip__handle--r" aria-hidden="true" />
        </>
      ) : null}
    </button>
  );
}

function Waveform({ seed }: { seed: number }) {
  const peaks = useMemo(() => mockPeaks(seed, 90), [seed]);
  const top = peaks.map((peak, index) => `${((index / (peaks.length - 1)) * 100).toFixed(2)},${(50 - peak * 44).toFixed(2)}`);
  const bottom = [...peaks].reverse().map((peak, index) => `${(100 - (index / (peaks.length - 1)) * 100).toFixed(2)},${(50 + peak * 44).toFixed(2)}`);
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="edwave" aria-hidden="true">
      <polygon points={[...top, ...bottom].join(' ')} />
      <line x1="0" y1="50" x2="100" y2="50" />
    </svg>
  );
}

function trackGlyph(kind: UiTrack['kind']): typeof IconFilm {
  switch (kind) {
    case 'audio':
      return IconAudio;
    case 'caption':
      return IconCaptions;
    case 'overlay':
      return IconLayers;
    case 'text':
      return IconText;
    default:
      return IconFilm;
  }
}

function rulerLabel(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
