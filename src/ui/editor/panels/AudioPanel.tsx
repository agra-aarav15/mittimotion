/**
 * Audio tab: music library, live microphone voiceover studio, per-track mixer
 * (volume, pan, mute, solo, auto-ducking, 3-band EQ, denoise) and beat markers.
 *
 * Waveforms use `MediaAsset.peaks` when packed or decode once via
 * `media/audio/waveform`. Mixer + ducking writes commit atomically through
 * `set_track_audio` (`applyOps` / `updateTrackAudio`) so every fader drag is
 * one undoable step.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Slider, Tag, formatDuration, useToast } from '@/ui/primitives';
import { IconAudio, IconMic, IconPlus, IconRecord, IconWaveform } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import {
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
import {
  createVoiceoverRecorder,
  isMicrophoneSupported,
  type VoiceoverRecorder,
  type VoiceoverRecorderState,
} from '@/media/audio/recorder';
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

function formatRecTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
}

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

/** Segmented level meter: live microphone RMS or static track gain readout. */
function Meter({ name, level }: { name: string; level: number }) {
  const lit = meterSegmentCount(level);
  return (
    <div
      className="audiopanel__meter"
      role="meter"
      aria-label={`${name} level`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round((lit / METER_SEGMENTS) * 100)}
    >
      {Array.from({ length: METER_SEGMENTS }, (_, segment) => (
        <span key={segment} className={`audiopanel__seg ${lit > segment ? 'is-lit' : ''}`.trim()} />
      ))}
    </div>
  );
}

/** Two-state switch with the panel's own styling; native button, so keyboard-reachable. */
function Switch({ on, label, ariaLabel, onClick }: { on: boolean; label: string; ariaLabel: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={ariaLabel}
      className={`audiopanel__switch ${on ? 'is-on' : ''}`.trim()}
      onClick={onClick}
    >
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
        const state = selected
          ? 'Selected on the timeline.'
          : clip
            ? `On the timeline as "${clipLabel(clip, project)}".`
            : 'Not on the timeline yet.';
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
                <Button
                  variant="secondary"
                  size="sm"
                  iconLeft={<IconPlus size={13} />}
                  onClick={() => {
                    props.onEnsurePeaks(asset);
                    props.onInsert(asset, 'Music');
                  }}
                >
                  Insert at playhead
                </Button>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    iconLeft={<IconMic size={13} />}
                    onClick={() => props.onInsert(asset, 'Voiceover')}
                  >
                    Insert voiceover
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconLeft={<IconRecord size={13} />}
                    onClick={() => props.onBed(asset)}
                  >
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
  const addMedia = useEditorStore((s) => s.addMedia);
  const addClip = useEditorStore((s) => s.addClip);
  const addTrack = useEditorStore((s) => s.addTrack);
  const applyOps = useEditorStore((s) => s.applyOps);
  const setTrackState = useEditorStore((s) => s.setTrackState);
  const setMarkersStore = useEditorStore((s) => s.setMarkers);

  const [section, setSection] = useState<SectionId>('music');
  /** In-progress mixer state while dragging a slider; cleared on commit. */
  const [draft, setDraft] = useState<{ trackId: string; audio: TrackAudio } | null>(null);
  const [peaks, setPeaks] = useState<Record<string, number[] | null>>({});
  const [peakNotes, setPeakNotes] = useState<Record<string, string>>({});
  const [beatClipId, setBeatClipId] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<{ clipId: string; result: AudioAnalysis } | null>(null);
  const [analysing, setAnalysing] = useState(false);
  const [manualMarkers, setManualMarkers] = useState<MarkerDraft[]>([]);

  // Solo state memory: remembers prior mute flags before soloing a track.
  const preSoloMutedRef = useRef<Record<string, boolean> | null>(null);

  // Voiceover studio bar state
  const [countdownEnabled, setCountdownEnabled] = useState(true);
  const [countdownLeft, setCountdownLeft] = useState<number | null>(null);
  const [recState, setRecState] = useState<VoiceoverRecorderState>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [recElapsed, setRecElapsed] = useState(0);
  const [recError, setRecError] = useState<string | null>(null);

  const recorderRef = useRef<VoiceoverRecorder | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const assets = useMemo(() => audioAssetsOf(project), [project]);
  const clips = useMemo(() => project.clips.filter((clip) => clip.kind === 'audio'), [project]);
  const trackIds = useMemo(() => audioTrackIds(project), [project]);
  const beatClip = pickBeatClip(clips, beatClipId);
  const beatAsset = project.media.find((asset) => asset.id === beatClip?.mediaId);
  const beats = analysis?.result.beats ?? [];
  const micSupported = isMicrophoneSupported();

  // Clean up countdown / recorder on unmount
  useEffect(() => {
    return () => {
      if (countdownTimerRef.current !== null) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      recorderRef.current?.dispose();
      recorderRef.current = null;
    };
  }, []);

  function resolveVoiceoverTrackId(): string {
    const latest = useEditorStore.getState().project;
    const voiceTrack = latest.tracks.find(
      (t) => t.kind === 'audio' && /voice|mic|narration/i.test(t.name),
    );
    if (voiceTrack) return voiceTrack.id;
    const anyAudio = duckTargetTrackId(latest);
    if (anyAudio) return anyAudio;
    return addTrack('audio', 'Voiceover') ?? 'audio';
  }

  function insertAudio(asset: MediaAsset, label: string, preferredTrackId?: string): string | null {
    const targetTrack = preferredTrackId ?? duckTargetTrackId(useEditorStore.getState().project) ?? 'audio';
    const clipId = addClip({
      op: 'add_clip',
      trackId: targetTrack,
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
    useEditorStore.getState().selectClip(clipId);
    onSelectClip?.(clipId);
    return clipId;
  }

  async function beginCaptureNow() {
    setRecError(null);
    setRecElapsed(0);
    setMicLevel(0);

    const recorder = createVoiceoverRecorder({
      onLevel: (lvl) => setMicLevel(lvl),
      onElapsed: (sec) => setRecElapsed(sec),
      onStateChange: (next) => setRecState(next),
    });
    recorderRef.current = recorder;

    try {
      await recorder.start();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Microphone access denied.';
      setRecError(msg);
      setRecState('idle');
      recorderRef.current = null;
      toast({ message: msg, tone: 'danger' });
    }
  }

  function handleStartRecording() {
    if (recState === 'recording' || recState === 'requesting' || recState === 'processing') return;
    setRecError(null);

    if (!countdownEnabled) {
      void beginCaptureNow();
      return;
    }

    setCountdownLeft(3);
    let remaining = 3;
    if (countdownTimerRef.current !== null) clearInterval(countdownTimerRef.current);
    countdownTimerRef.current = setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        setCountdownLeft(remaining);
        return;
      }
      if (countdownTimerRef.current !== null) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      setCountdownLeft(null);
      void beginCaptureNow();
    }, 1000);
  }

  function handleCancelCountdown() {
    if (countdownTimerRef.current !== null) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdownLeft(null);
  }

  async function handleStopRecording() {
    const recorder = recorderRef.current;
    if (!recorder) return;
    try {
      const result = await recorder.stop();
      recorderRef.current = null;
      setMicLevel(0);
      setRecElapsed(0);

      addMedia(result.asset);
      const trackId = resolveVoiceoverTrackId();
      const clipId = insertAudio(result.asset, result.asset.name, trackId);
      if (clipId) {
        toast({
          message: `Recorded voiceover (${result.duration.toFixed(1)}s) inserted at playhead.`,
          tone: 'success',
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not finish recording.';
      setRecError(msg);
      setRecState('idle');
      recorderRef.current = null;
      toast({ message: msg, tone: 'danger' });
    }
  }

  function handleCancelRecording() {
    handleCancelCountdown();
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setMicLevel(0);
    setRecElapsed(0);
    setRecState('idle');
  }

  /** Update smooth local slider draft during drag without creating undo spam. */
  function mixDraft(trackId: string, patch: Partial<TrackAudio>) {
    const track = project.tracks.find((item) => item.id === trackId);
    if (!track) return;
    const next = {
      ...resolveTrackAudio(track.audio),
      ...(draft?.trackId === trackId ? draft.audio : null),
      ...patch,
    };
    setDraft({ trackId, audio: next });
  }

  /** Commit one atomic `set_track_audio` op to the store (one undo step). */
  function mixCommit(trackId: string, patch: Partial<TrackAudio>, label: string) {
    const track = project.tracks.find((item) => item.id === trackId);
    if (!track) return;
    const next = {
      ...resolveTrackAudio(track.audio),
      ...(draft?.trackId === trackId ? draft.audio : null),
      ...patch,
    };
    setDraft(null);
    const result = applyOps(label, [{ op: 'set_track_audio', trackId, audio: next }]);
    if (result.warnings.length > 0) {
      toast({ message: result.warnings[0], tone: 'danger' });
    }
  }

  function isTrackSoloed(trackId: string): boolean {
    if (trackIds.length <= 1) return false;
    const target = project.tracks.find((t) => t.id === trackId);
    if (!target || target.muted) return false;
    return trackIds
      .filter((id) => id !== trackId)
      .every((id) => Boolean(project.tracks.find((t) => t.id === id)?.muted));
  }

  function toggleSolo(trackId: string) {
    if (trackIds.length <= 1) {
      const track = project.tracks.find((t) => t.id === trackId);
      if (track?.muted) setTrackState(trackId, { muted: false });
      return;
    }

    if (isTrackSoloed(trackId)) {
      const prev = preSoloMutedRef.current;
      preSoloMutedRef.current = null;
      for (const id of trackIds) {
        const restoreMuted = prev?.[id] ?? false;
        setTrackState(id, { muted: restoreMuted });
      }
      return;
    }

    const snapshot: Record<string, boolean> = {};
    for (const id of trackIds) {
      const t = project.tracks.find((item) => item.id === id);
      snapshot[id] = Boolean(t?.muted);
    }
    preSoloMutedRef.current = snapshot;

    for (const id of trackIds) {
      setTrackState(id, { muted: id !== trackId });
    }
  }

  async function ensurePeaks(asset: MediaAsset) {
    if (peaks[asset.id] !== undefined || asset.peaks?.length) return;
    try {
      const waveform = await computeAssetWaveform(asset, { buckets: 1200 });
      setPeaks((current) => ({ ...current, [asset.id]: waveform?.peaks ?? null }));
      if (!waveform) setPeakNotes((current) => ({ ...current, [asset.id]: 'no decodable audio track' }));
    } catch (error) {
      setPeaks((current) => ({ ...current, [asset.id]: null }));
      setPeakNotes((current) => ({
        ...current,
        [asset.id]: `waveform unavailable: ${error instanceof Error ? error.message : String(error)}`,
      }));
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
      toast({
        message: `Detected ${result.beats.length} onsets and ${result.silence.length} silence ranges in ${asset.name}.`,
        tone: 'success',
      });
    } catch (error) {
      setAnalysis(null);
      toast({
        message: `Beat detection unavailable: ${error instanceof Error ? error.message : String(error)} Use manual markers.`,
        tone: 'danger',
      });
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
    if (onWriteMarkers) {
      onWriteMarkers(markers, mode);
    } else {
      setMarkersStore(markers, mode);
    }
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
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={section === id}
            className={`audiopanel__tab ${section === id ? 'is-on' : ''}`.trim()}
            onClick={() => setSection(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {section === 'voice' && (
        <div className="audiopanel__strip" aria-label="Record voiceover studio">
          <div className="audiopanel__striphead">
            <span className="audiopanel__stripname" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconMic size={14} />
              Record Voiceover
            </span>
            <Tag tone={recState === 'recording' ? 'warning' : countdownLeft !== null ? 'accent' : 'neutral'}>
              {recState === 'recording'
                ? `REC ${formatRecTime(recElapsed)}`
                : countdownLeft !== null
                  ? `Starting in ${countdownLeft}`
                  : recState === 'processing'
                    ? 'Saving…'
                    : 'Ready'}
            </Tag>
          </div>

          <Meter name="Microphone" level={micLevel} />

          <div className="audiopanel__grp" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Switch
              on={countdownEnabled}
              label={countdownEnabled ? '3-2-1 On' : '3-2-1 Off'}
              ariaLabel="Toggle 3-2-1 recording countdown"
              onClick={() => setCountdownEnabled((v) => !v)}
            />
            <span className="audiopanel__units t-mono">
              {`Lands at ${formatDuration(playhead)}`}
            </span>
          </div>

          <div className="audiopanel__grp">
            {countdownLeft !== null ? (
              <Button variant="secondary" size="sm" onClick={handleCancelCountdown}>
                {`Cancel (${countdownLeft})`}
              </Button>
            ) : recState === 'recording' ? (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  iconLeft={<IconRecord size={13} />}
                  onClick={() => void handleStopRecording()}
                >
                  Stop & Insert
                </Button>
                <Button variant="ghost" size="sm" onClick={handleCancelRecording}>
                  Discard
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                size="sm"
                disabled={!micSupported || recState === 'requesting' || recState === 'processing'}
                iconLeft={<IconMic size={13} />}
                onClick={handleStartRecording}
              >
                {recState === 'requesting'
                  ? 'Requesting mic…'
                  : recState === 'processing'
                    ? 'Encoding…'
                    : 'Start recording'}
              </Button>
            )}
          </div>

          {!micSupported ? (
            <p className="audiopanel__units">Microphone capture is unavailable in this environment.</p>
          ) : recError ? (
            <p className="audiopanel__units">{recError}</p>
          ) : null}
        </div>
      )}

      {(section === 'music' || section === 'voice') && (
        <>
          {head(section === 'music' ? 'Music' : 'Voiceover Library', `${assets.length} audio assets`)}
          {assets.length === 0 ? (
            <div className="panelvoid">
              <p className="panelvoid__title">No audio in the library</p>
              <p className="panelvoid__body">
                {section === 'voice'
                  ? 'Record a voiceover above or import audio in the Media tab; it appears here with its waveform.'
                  : 'Import a music bed or a mic recording in the Media tab; it appears here with its waveform.'}
              </p>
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
              onInsert={(asset, label) => insertAudio(asset, label)}
              onBed={(asset) => {
                if (!insertAudio(asset, 'Voiceover')) return;
                const target = duckTargetTrackId(project);
                if (target) mixCommit(target, { duck: true }, 'Duck music under voiceover');
              }}
            />
          )}
          <p className="panelnote">
            {section === 'music'
              ? 'Inserting adds a real audio clip on the audio track at the playhead.'
              : 'Recorded voiceovers save as PCM WAV with real peaks and land on the voiceover track at the playhead.'}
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
              const value = {
                ...resolveTrackAudio(track.audio),
                ...(draft?.trackId === trackId ? draft.audio : null),
              };
              const gains = clipVolumesOnTrack(project, trackId);
              const soloed = isTrackSoloed(trackId);
              return (
                <div key={trackId} className="audiopanel__strip">
                  <div className="audiopanel__striphead">
                    <span className="audiopanel__stripname">{track.name}</span>
                    <Tag tone={track.muted ? 'warning' : soloed ? 'accent' : 'neutral'}>
                      {track.muted ? 'muted' : soloed ? 'solo' : 'live'}
                    </Tag>
                  </div>
                  <Meter name={track.name} level={track.muted ? 0 : meterLevel(gains, value)} />
                  <p className="audiopanel__units t-mono">
                    {`${formatGainDb(value.volume)} · pan ${formatPan(value.pan)} · clip gain ${gains.length > 0 ? formatGainDb(gains.reduce((a, b) => a * b, 1)) : 'none'}`}
                  </p>
                  <div className="audiopanel__grp" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
                    <Switch
                      on={track.muted}
                      label={track.muted ? 'Muted' : 'Mute'}
                      ariaLabel={`Mute ${track.name}`}
                      onClick={() => setTrackState(trackId, { muted: !track.muted })}
                    />
                    <Switch
                      on={soloed}
                      label={soloed ? 'Soloed' : 'Solo'}
                      ariaLabel={`Solo ${track.name}`}
                      onClick={() => toggleSolo(trackId)}
                    />
                  </div>
                  <Switch
                    on={value.duck}
                    label={value.duck ? 'Auto-duck on' : 'Auto-duck off'}
                    ariaLabel={`Duck ${track.name} under speech`}
                    onClick={() => mixCommit(trackId, { duck: !value.duck }, `Toggle ducking on ${track.name}`)}
                  />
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
                      onChange={(next) => mixDraft(trackId, { [row.key]: next === 0 ? 0 : next })}
                      onCommit={(next) => mixCommit(trackId, { [row.key]: next === 0 ? 0 : next }, `Mix ${track.name}`)}
                    />
                  ))}
                </div>
              );
            })
          )}
          <p className="panelnote">
            Every fader drag commits one `set_track_audio` op through `applyOps` for clean single-step undo; mute and
            solo update the track flags consumed by the audio mix graph.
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
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={analysing}
                  iconLeft={<IconWaveform size={13} />}
                  onClick={() => beatClip && void runAnalysis(beatClip)}
                >
                  {analysing ? 'Analysing...' : 'Detect beats'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  iconLeft={<IconPlus size={13} />}
                  onClick={() =>
                    setManualMarkers((current) => [
                      ...current,
                      { time: playhead, label: `Manual marker ${current.length + 1}` },
                    ])
                  }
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
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => writeMarkers(beatMarkers(beats, MARKER_MERGE_SECONDS, project.markers.length), 'append')}
                    >
                      Append beat markers
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => writeMarkers(beatMarkers(beats, MARKER_MERGE_SECONDS, 0), 'replace')}
                    >
                      Replace markers
                    </Button>
                  </div>
                </>
              ) : (
                <p className="audiopanel__units">
                  {`Detection reads ${beatAsset ? beatAsset.name : 'the chosen clip'} and finds energy onsets, not a tempo map.`}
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
            </>
          )}
        </>
      )}
    </div>
  );
}

export default AudioPanel;
