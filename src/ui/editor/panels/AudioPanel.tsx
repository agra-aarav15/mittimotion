/**
 * Audio tab: music library, voiceover, per-track mixer and beat markers.
 *
 * Capability notes (what is real, what is not):
 *  - Waveforms: `MediaAsset.peaks` when the importer packed them; otherwise the
 *    asset is decoded once through media/audio/waveform and cached locally. When
 *    decoding is unavailable here (no media handle resolver, no decoder) the
 *    canvas draws a neutral placeholder bar and the row says why.
 *  - Beat/silence detection: the real energy-onset analysis in ai/analysis/audio,
 *    labelled approximate. When decoding is unavailable the panel says exactly
 *    that and offers manual marker placement at the playhead instead.
 *  - Mixer + duck writes go through `applyOps` with the contract's
 *    `set_track_audio` op, one undo step per drag. core/commands.ts does not
 *    implement that op yet, so the store answers `unsupported edit operation`;
 *    the panel surfaces that reply verbatim instead of pretending it landed.
 *  - Markers need a store action that does not exist yet, so writing them is
 *    delegated to `onWriteMarkers` (same callback pattern as MediaPanel).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Slider, Tag, formatDuration, useToast } from '@/ui/primitives';
import { IconAudio, IconMic, IconPlus, IconRecord, IconWaveform } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import {
  DEFAULT_TRACK_AUDIO,
  resolveTrackAudio,
  type Clip,
  type Marker,
  type MediaAsset,
  type Project,
  type TrackAudio,
} from '@/core/types';
import { decodeAndAnalyzeAudio } from '@/ai/analysis/audio';
import type { AudioAnalysis } from '@/ai/types';
import { computeAssetWaveform } from '@/media/audio/waveform';
import { readSourceBytes, sourceForAsset } from '@/media/source';
import {
  METER_SEGMENTS,
  MIX_ROWS,
  audioAssetsOf,
  audioTrackIds,
  beatMarkers,
  clipLabel,
  clipVolumesOnTrack,
  duckTargetTrackId,
  formatGainDb,
  formatPan,
  mergeMarkers,
  meterLevel,
  meterSegmentCount,
  pickBeatClip,
} from './AudioPanel.utils';
import type { MarkerDraft } from './AudioPanel.types';
import './AudioPanel.css';

export interface AudioPanelProps {
  /** Add `markers` to the project marker list (append) or replace it. */
  onWriteMarkers?: (markers: Marker[], mode: 'append' | 'replace') => void;
  /** Reflect the panel's chosen audio clip in the host selection. */
  onSelectClip?: (clipId: string) => void;
}

type SectionId = 'music' | 'voice' | 'mixer' | 'beats';

const SECTIONS: ReadonlyArray<readonly [SectionId, string]> = [
  ['music', 'Music'],
  ['voice', 'Voiceover'],
  ['mixer', 'Mixer'],
  ['beats', 'Beats'],
];
/** Beats closer together than this collapse into one marker. */
const MARKER_MERGE_SECONDS = 0.08;
/** neutral waveform colour (no token: canvas cannot read CSS variables) */
const WAVE_INK = 'rgba(242, 240, 234, 0.45)';

/** Peaks on a canvas. `peaks === null` means "not decoded", not "silent". */
function Waveform({ peaks, label }: { peaks: number[] | null; label: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const width = Math.max(40, Math.round(canvas.clientWidth || 240));
    const height = 26;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const mid = height / 2;
    if (!peaks || peaks.length === 0) {
      // No packed peaks and decoding was unavailable: one neutral hairline,
      // never a synthesized shape pretending to be audio.
      ctx.fillStyle = 'rgba(242, 240, 234, 0.16)';
      ctx.fillRect(0, mid - 0.5, width, 1);
      return;
    }
    ctx.fillStyle = WAVE_INK;
    const perBucket = peaks.length / width;
    for (let x = 0; x < width; x += 1) {
      const from = Math.floor(x * perBucket);
      const to = Math.max(from + 1, Math.floor((x + 1) * perBucket));
      let peak = 0;
      for (let i = from; i < to && i < peaks.length; i += 1) peak = Math.max(peak, peaks[i] ?? 0);
      const half = Math.max(0.5, peak * (height / 2 - 1));
      ctx.fillRect(x, mid - half, 1, half * 2);
    }
  }, [peaks, label]);
  return <canvas ref={ref} className="audiopanel__wave" role="img" aria-label={`Waveform for ${label}`} />;
}

/** Static level readout: clip volumes x track volume, pulled down by ducking. */
function Meter({ name, level }: { name: string; level: number }) {
  const lit = meterSegmentCount(level);
  return (
    <div className="audiopanel__meter" role="meter" aria-label={`${name} level`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((lit / METER_SEGMENTS) * 100)}>
      {Array.from({ length: METER_SEGMENTS }, (_, segment) => (
        <span key={segment} className={`audiopanel__seg ${lit > segment ? 'is-lit' : ''}`.trim()} />
      ))}
    </div>
  );
}

/** Two-state switch with the panel's own styling; native button, so keyboard-reachable. */
function Switch({ on, label, ariaLabel, onClick }: { on: boolean; label: string; ariaLabel: string; onClick: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={ariaLabel} className={`audiopanel__switch ${on ? 'is-on' : ''}`.trim()} onClick={onClick}>
      {label}
    </button>
  );
}

/** The asset rows both the Music and Voiceover sections render. */
function AssetList(props: {
  project: Project;
  assets: MediaAsset[];
  clips: Clip[];
  peaks: Record<string, number[] | null>;
  notes: Record<string, string>;
  selectedIds: string[];
  music: boolean;
  onInsert: (asset: MediaAsset, label: string) => void;
  onBed: (asset: MediaAsset) => void;
  onEnsurePeaks: (asset: MediaAsset) => void;
}) {
  const { project, assets, clips, peaks, notes, selectedIds, music } = props;
  return (
    <ul className="audiopanel__list">
      {assets.map((asset) => {
        const clip = clips.find((item) => item.mediaId === asset.id);
        const assetPeaks = asset.peaks?.length ? asset.peaks : (peaks[asset.id] ?? null);
        const selected = clip ? selectedIds.includes(clip.id) : false;
        const note = notes[asset.id] ?? (assetPeaks ? '' : 'waveform not decoded yet');
        const spec = `${asset.sampleRate ? `${asset.sampleRate} Hz` : 'rate unknown'} · ${asset.channels ?? '?'} ch · ${asset.audioCodec ?? asset.kind}`;
        const state = selected ? 'Selected on the timeline.' : clip ? `On the timeline as "${clipLabel(clip, project)}".` : 'Not on the timeline yet.';
        return (
          <li key={asset.id} className={`audiopanel__item ${selected ? 'is-selected' : ''}`.trim()}>
            <div className="audiopanel__itemhead">
              <IconAudio size={14} />
              <span className="audiopanel__name">{asset.name}</span>
              <span className="t-meta">{formatDuration(asset.duration)}</span>
            </div>
            <Waveform peaks={assetPeaks} label={asset.name} />
            <p className="audiopanel__units t-mono">{`${spec}${note ? ` · ${note}` : ''}`}</p>
            <div className="audiopanel__grp">
              {music ? (
                <Button variant="secondary" size="sm" iconLeft={<IconPlus size={13} />} onClick={() => { props.onEnsurePeaks(asset); props.onInsert(asset, 'Music'); }}>
                  Insert at playhead
                </Button>
              ) : (
                <>
                  <Button variant="secondary" size="sm" iconLeft={<IconMic size={13} />} onClick={() => props.onInsert(asset, 'Voiceover')}>
                    Insert voiceover
                  </Button>
                  <Button variant="ghost" size="sm" iconLeft={<IconRecord size={13} />} onClick={() => props.onBed(asset)}>
                    Voiceover bed
                  </Button>
                </>
              )}
            </div>
            <p className="audiopanel__units">{state}</p>
          </li>
        );
      })}
    </ul>
  );
}

export function AudioPanel({ onWriteMarkers, onSelectClip }: AudioPanelProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playback.time);
  const selectedIds = useEditorStore((s) => s.selection.clipIds);
  const addClip = useEditorStore((s) => s.addClip);
  const applyOps = useEditorStore((s) => s.applyOps);
  const setTrackState = useEditorStore((s) => s.setTrackState);

  const [section, setSection] = useState<SectionId>('music');
  /** In-progress mixer state for one track; the store stays the source of truth. */
  const [draft, setDraft] = useState<{ trackId: string; audio: TrackAudio } | null>(null);
  const [peaks, setPeaks] = useState<Record<string, number[] | null>>({});
  const [peakNotes, setPeakNotes] = useState<Record<string, string>>({});
  const [beatClipId, setBeatClipId] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<{ clipId: string; result: AudioAnalysis } | null>(null);
  const [analysing, setAnalysing] = useState(false);
  const [manualMarkers, setManualMarkers] = useState<MarkerDraft[]>([]);

  const assets = useMemo(() => audioAssetsOf(project), [project]);
  const clips = useMemo(() => project.clips.filter((clip) => clip.kind === 'audio'), [project]);
  const trackIds = useMemo(() => audioTrackIds(project), [project]);
  const beatClip = pickBeatClip(clips, beatClipId);
  const beatAsset = project.media.find((asset) => asset.id === beatClip?.mediaId);
  const beats = analysis?.result.beats ?? [];

  /** One fader change: one `set_track_audio` op, so the store turn is one undo step. */
  function mix(trackId: string, patch: Partial<TrackAudio>, label: string) {
    const track = project.tracks.find((item) => item.id === trackId);
    if (!track) return;
    const next = {
      ...resolveTrackAudio(track.audio),
      ...(draft?.trackId === trackId ? draft.audio : null),
      ...patch,
    };
    setDraft({ trackId, audio: next });
    const result = applyOps(label, [{ op: 'set_track_audio', trackId, audio: next }]);
    if (result.warnings.length > 0) {
      // core/commands.ts does not apply this op yet; report what the store said.
      toast({ message: result.warnings[0], tone: 'danger' });
    }
  }

  function insertAudio(asset: MediaAsset, label: string): string | null {
    const clipId = addClip({
      op: 'add_clip',
      trackId: duckTargetTrackId(project) ?? 'audio',
      kind: 'audio',
      mediaId: asset.id,
      start: Math.max(0, playhead),
      duration: Math.max(0.1, asset.duration),
      in: 0,
      label,
    });
    if (!clipId) {
      toast({ message: `Could not insert ${asset.name}: no audio track can hold it.`, tone: 'danger' });
      return null;
    }
    setBeatClipId(clipId);
    onSelectClip?.(clipId);
    return clipId;
  }

  async function ensurePeaks(asset: MediaAsset) {
    if (peaks[asset.id] !== undefined || asset.peaks?.length) return;
    try {
      const waveform = await computeAssetWaveform(asset, { buckets: 1200 });
      setPeaks((current) => ({ ...current, [asset.id]: waveform?.peaks ?? null }));
      if (!waveform) setPeakNotes((current) => ({ ...current, [asset.id]: 'no decodable audio track' }));
    } catch (error) {
      setPeaks((current) => ({ ...current, [asset.id]: null }));
      setPeakNotes((current) => ({ ...current, [asset.id]: `waveform unavailable: ${error instanceof Error ? error.message : String(error)}` }));
    }
  }

  async function runAnalysis(clip: Clip) {
    const asset = project.media.find((item) => item.id === clip.mediaId);
    if (!asset) {
      toast({ message: 'This clip has no library asset to analyse.', tone: 'danger' });
      return;
    }
    setAnalysing(true);
    try {
      const bytes = await readSourceBytes(sourceForAsset(asset));
      const result = await decodeAndAnalyzeAudio(bytes, {});
      setAnalysis({ clipId: clip.id, result });
      toast({ message: `Detected ${result.beats.length} onsets and ${result.silence.length} silence ranges in ${asset.name}.`, tone: 'success' });
    } catch (error) {
      setAnalysis(null);
      toast({ message: `Beat detection unavailable: ${error instanceof Error ? error.message : String(error)} Use manual markers.`, tone: 'danger' });
    } finally {
      setAnalysing(false);
    }
  }

  function writeMarkers(drafts: MarkerDraft[], mode: 'append' | 'replace') {
    const merged = mergeMarkers(project.markers, drafts, mode, MARKER_MERGE_SECONDS);
    const markers: Marker[] = merged.map((item, index) => ({
      id: `marker-${String(item.time).replace('.', '-')}-${index}-${Date.now().toString(36)}`,
      time: item.time,
      label: item.label,
    }));
    if (!onWriteMarkers) {
      toast({ message: `Marker write is not wired: the store exposes no marker action yet. ${markers.length} markers are ready for the host.`, tone: 'danger' });
      return;
    }
    onWriteMarkers(markers, mode);
    toast({ message: `Wrote ${markers.length} markers.`, tone: 'success' });
  }

  const head = (eyebrow: string, meta: string) => (
    <div className="panel-blockhead">
      <span className="t-eyebrow">{eyebrow}</span>
      <span className="t-meta">{meta}</span>
    </div>
  );

  return (
    <div className="panelstack audiopanel">
      <div className="audiopanel__tabs" role="tablist" aria-label="Audio sections">
        {SECTIONS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={section === id} className={`audiopanel__tab ${section === id ? 'is-on' : ''}`.trim()} onClick={() => setSection(id)}>
            {label}
          </button>
        ))}
      </div>

      {(section === 'music' || section === 'voice') && (
        <>
          {head(section === 'music' ? 'Music' : 'Voiceover', `${assets.length} audio assets`)}
          {assets.length === 0 ? (
            <div className="panelvoid">
              <p className="panelvoid__title">No audio in the library</p>
              <p className="panelvoid__body">Import a music bed or a mic recording in the Media tab; it appears here with its waveform.</p>
            </div>
          ) : (
            <AssetList
              project={project}
              assets={assets}
              clips={clips}
              peaks={peaks}
              notes={peakNotes}
              selectedIds={selectedIds}
              music={section === 'music'}
              onEnsurePeaks={(asset) => void ensurePeaks(asset)}
              onInsert={insertAudio}
              onBed={(asset) => {
                if (!insertAudio(asset, 'Voiceover')) return;
                const target = duckTargetTrackId(project);
                if (target) mix(target, { duck: true }, 'Duck music under voiceover');
              }}
            />
          )}
          <p className="panelnote">
            {section === 'music'
              ? 'Inserting adds a real audio clip on the audio track at the playhead.'
              : 'Voiceover inserts on the audio track too. "Voiceover bed" also turns the music track duck on, through the same set_track_audio op.'}
          </p>
        </>
      )}

      {section === 'mixer' && (
        <>
          {head('Channels', `${trackIds.length} audio tracks`)}
          {trackIds.length === 0 ? (
            <div className="panelvoid">
              <p className="panelvoid__title">No audio tracks</p>
              <p className="panelvoid__body">Add an audio track, or import audio and insert a clip first.</p>
            </div>
          ) : (
            trackIds.map((trackId) => {
              const track = project.tracks.find((item) => item.id === trackId)!;
              const value = { ...resolveTrackAudio(track.audio), ...(draft?.trackId === trackId ? draft.audio : null) };
              const gains = clipVolumesOnTrack(project, trackId);
              const patch = (next: Partial<TrackAudio>) => mix(trackId, next, `Mix ${track.name}`);
              return (
                <div key={trackId} className="audiopanel__strip">
                  <div className="audiopanel__striphead">
                    <span className="audiopanel__stripname">{track.name}</span>
                    <Tag tone={track.muted ? 'warning' : 'neutral'}>{track.muted ? 'muted' : 'live'}</Tag>
                  </div>
                  <Meter name={track.name} level={meterLevel(gains, value)} />
                  <p className="audiopanel__units t-mono">
                    {`${formatGainDb(value.volume)} · pan ${formatPan(value.pan)} · clip gain ${gains.length > 0 ? formatGainDb(gains.reduce((a, b) => a * b, 1)) : 'none'}`}
                  </p>
                  <Switch on={track.muted} label={track.muted ? 'Muted' : 'Mute'} ariaLabel={`Mute ${track.name}`} onClick={() => setTrackState(trackId, { muted: !track.muted })} />
                  <Switch on={value.duck} label={value.duck ? 'Duck on' : 'Duck off'} ariaLabel={`Duck ${track.name} under speech`} onClick={() => patch({ duck: !value.duck })} />
                  {MIX_ROWS.map((row) => (
                    <Slider
                      key={row.key}
                      label={row.label}
                      min={row.min}
                      max={row.max}
                      step={row.step}
                      value={value[row.key]}
                      format={() => row.readout(value)}
                      disabled={row.needsDuck === true && !value.duck}
                      onChange={(next) => patch({ [row.key]: next === 0 ? 0 : next })}
                      onCommit={(next) => patch({ [row.key]: next === 0 ? 0 : next })}
                    />
                  ))}
                </div>
              );
            })
          )}
          <p className="panelnote">
            Every fader is one `set_track_audio` op through applyOps, so a drag is one undo step. The meter reads clip and
            track gain state, not live metering; mute is the track flag.
          </p>
        </>
      )}

      {section === 'beats' && (
        <>
          {head('Beat analysis', `${project.markers.length} markers`)}
          {clips.length === 0 ? (
            <div className="panelvoid">
              <p className="panelvoid__title">No audio clips</p>
              <p className="panelvoid__body">Insert a music or voiceover clip first; beat detection reads a timeline clip.</p>
            </div>
          ) : (
            <>
              <div className="audiopanel__picks">
                {clips.map((clip) => (
                  <button
                    key={clip.id}
                    type="button"
                    aria-pressed={clip.id === beatClip?.id}
                    className={`audiopanel__pick ${clip.id === beatClip?.id ? 'is-on' : ''}`.trim()}
                    onClick={() => {
                      setBeatClipId(clip.id);
                      setAnalysis(null);
                    }}
                  >
                    <IconWaveform size={12} />
                    {clipLabel(clip, project)}
                  </button>
                ))}
              </div>
              <div className="audiopanel__grp">
                <Button variant="secondary" size="sm" disabled={analysing} iconLeft={<IconWaveform size={13} />} onClick={() => beatClip && void runAnalysis(beatClip)}>
                  {analysing ? 'Analysing...' : 'Detect beats'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  iconLeft={<IconPlus size={13} />}
                  onClick={() => setManualMarkers((current) => [...current, { time: playhead, label: `Manual marker ${current.length + 1}` }])}
                >
                  {`Place marker at ${formatDuration(playhead)}`}
                </Button>
              </div>
              {analysis && analysis.clipId === beatClip?.id ? (
                <>
                  <p className="audiopanel__units t-mono">
                    {`${beats.length} onsets (approximate, energy-based) · ${analysis.result.silence.length} silence ranges`}
                  </p>
                  <p className="audiopanel__units t-mono">
                    {`${beats.slice(0, 12).map((time) => time.toFixed(2)).join(' ')}${beats.length > 12 ? ' ...' : ''}`}
                  </p>
                  <div className="audiopanel__grp">
                    <Button variant="secondary" size="sm" onClick={() => writeMarkers(beatMarkers(beats, MARKER_MERGE_SECONDS, project.markers.length), 'append')}>
                      Append beat markers
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => writeMarkers(beatMarkers(beats, MARKER_MERGE_SECONDS, 0), 'replace')}>
                      Replace markers
                    </Button>
                  </div>
                </>
              ) : (
                <p className="audiopanel__units">
                  {`Detection reads ${beatAsset ? beatAsset.name : 'the chosen clip'} from disk and finds energy onsets, not a tempo map.`}
                </p>
              )}
              {manualMarkers.length > 0 && (
                <>
                  <p className="audiopanel__units t-mono">{`${manualMarkers.length} manual markers queued`}</p>
                  <Button variant="secondary" size="sm" onClick={() => writeMarkers(manualMarkers, 'append')}>
                    Write manual markers
                  </Button>
                </>
              )}
              {!onWriteMarkers && (
                <p className="panelnote">
                  Marker writing is not wired: the store exposes no marker action yet, so this panel hands the list to
                  `onWriteMarkers` and changes nothing else.
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export default AudioPanel;
