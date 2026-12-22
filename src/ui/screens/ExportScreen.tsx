/**
 * Export screen and its shared panel.
 *
 * `ExportPanel` holds the real export UI — preset selector (EXPORT_PRESETS),
 * resolution / frame rate / bitrate summary, live render progress, cancel, and the
 * save trigger. It is rendered BOTH by the standalone `ExportScreen` (kept for
 * legacy routes and the empty/home case) and by the in-editor `ExportModal`, so the
 * two surfaces can never drift apart.
 *
 * The optional FFmpeg pass is offered next to the built-in encoder when the desktop
 * capability probe proves FFmpeg exists. It renders the timeline with the same
 * compositor and hands the result to FFmpeg for the finish (hardware encoder,
 * loudness compliance, burned subtitles). When FFmpeg is missing or unverified the
 * option is disabled with the probe's own one-line reason, and the built-in path
 * stays exactly as it was.
 *
 * Nothing here is simulated: the progress comes from the exporter's real stages,
 * the byte count from the produced file, and the verification summary from
 * probing the finished output.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScreenChrome } from '@/ui/shell/ScreenChrome';
import { Button, Field, Progress, Tag, TextInput, Toggle, Tooltip, formatDuration, useToast } from '@/ui/primitives';
import { IconArrowLeft, IconExport, IconClose, IconFolder } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import { projectDuration } from '@/core/project';
import { createExporter, sanitiseFileName } from '@/export/mp4';
import { describeVerification } from '@/export/verify';
import { exportProjectWithFfmpeg } from '@/export/ffmpegExport';
import {
  collectCaptionCues,
  ffmpegSuggestedName,
  getExportOutputOps,
  resolveFfmpegRenderOption,
  type FfmpegRenderOption,
  type FfmpegRenderRequest,
} from '@/export/ffmpegOutput';
import type { LoudnessPresetId } from '@/export/ffmpegJobs';
import { LOUDNESS_PRESETS } from '@/export/ffmpegJobs';
import { motionDrawer } from '@/motion/drawer';
import { platform } from '@/platform';
import type { MediaToolsProbe } from '@/platform/types';
import { EXPORT_PRESETS, type ExportProgress, type ExportPreset, type ExportResult } from '@/media/types';
import { audioCodecLabel, presetExtension, presetIsAudioOnly } from '@/export/presetConfig';
import { readEditorPreferences } from './SettingsScreen';
import './screens.css';
import './exportScreen.css';

export interface ExportScreenProps {
  onBackToEditor?: () => void;
  onOpenLibrary?: () => void;
  onOpenSettings?: () => void;
  onCommandPalette?: () => void;
  platformLabel?: string;
}

const STAGE_LABEL: Record<ExportProgress['stage'], string> = {
  prepare: 'Checking settings',
  audio: 'Mixing audio',
  video: 'Rendering frames',
  mux: 'Muxing container',
  saving: 'Saving file',
  done: 'Complete',
  cancelled: 'Cancelled',
  error: 'Failed',
};

/** Human sentence for the preset's video bitrate; audio-only presets report audio. */
export function exportBitrateSummary(preset: ExportPreset): string {
  if (presetIsAudioOnly(preset)) {
    return `${preset.audioBitrateKbps ?? 128} kbps audio`;
  }
  if (!Number.isFinite(preset.bitrateKbps) || preset.bitrateKbps <= 0) {
    return 'Auto (codec decides)';
  }
  return `≈ ${(preset.bitrateKbps / 1000).toFixed(1)} Mbps`;
}

export interface ExportPanelProps {
  /** `screen` keeps the two-column screen grid; `dialog` stacks it inside the modal. */
  layout?: 'screen' | 'dialog';
  /** Called after a file was produced (a modal can surface it without leaving the editor). */
  onExported?: (result: ExportResult) => void;
  /** Called after a failed/cancelled attempt. */
  onFinished?: () => void;
}

/** What the export surface learned about the desktop FFmpeg bridge. */
interface FfmpegCapabilityState {
  /** False until the probe settles: the option stays off while undecided. */
  settled: boolean;
  probe: MediaToolsProbe | null;
}

/**
 * Ask the desktop bridge whether FFmpeg exists, once per export surface mount.
 *
 * `status()` is the cheap path: it resolves the binary without reading the encoder
 * list. A failed probe resolves `null`, which every consumer reads as `unknown` —
 * never as `missing` — so an unreadable capability list disables the FFmpeg option
 * with a "run the probe" reason instead of claiming FFmpeg is not installed.
 */
function useFfmpegCapability(): FfmpegCapabilityState {
  const [state, setState] = useState<FfmpegCapabilityState>({ settled: false, probe: null });
  useEffect(() => {
    let cancelled = false;
    const mediaTools = platform.mediaTools;
    if (!mediaTools?.canUseMediaTools) {
      setState({ settled: true, probe: null });
      return () => {
        cancelled = true;
      };
    }
    void mediaTools
      .status()
      .then((probe) => {
        if (!cancelled) setState({ settled: true, probe });
      })
      .catch(() => {
        if (!cancelled) setState({ settled: true, probe: null });
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

/** Session token that keeps two concurrent exports' temp files apart. */
function newExportToken(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The one export surface. Shared verbatim by the standalone screen and the
 * in-editor modal.
 */
export function ExportPanel({ layout = 'screen', onExported, onFinished }: ExportPanelProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const pausePlayback = useEditorStore((s) => s.pause);
  const [presetId, setPresetId] = useState(EXPORT_PRESETS[0].id);
  const [outputName, setOutputName] = useState(sanitiseFileName(project.name || 'mittimotion-export'));
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [showVerification, setShowVerification] = useState(true);
  const [engine, setEngine] = useState<'builtin' | 'ffmpeg'>('builtin');
  const [loudness, setLoudness] = useState<LoudnessPresetId | null>(null);
  const [burnSubtitles, setBurnSubtitles] = useState(false);
  const capability = useFfmpegCapability();
  const abortRef = useRef<AbortController | null>(null);
  const ffmpegJobRef = useRef<string | null>(null);
  const presetTouched = useRef(false);

  const preset = useMemo(() => EXPORT_PRESETS.find((p) => p.id === presetId) ?? EXPORT_PRESETS[0], [presetId]);
  const duration = useMemo(() => projectDuration(project), [project]);
  const hasAudio = useMemo(
    () => project.clips.some((c) => (c.kind === 'audio' || c.kind === 'video') && !c.muted),
    [project],
  );
  const hasVideo = !presetIsAudioOnly(preset);
  const captionCues = useMemo(() => collectCaptionCues(project), [project]);
  const hasSubtitles = captionCues.length > 0;

  const ffmpegOption = useMemo<FfmpegRenderOption | null>(() => {
    if (!capability.settled) return null;
    return resolveFfmpegRenderOption({
      mediaTools: platform.mediaTools,
      probe: capability.probe,
      preset,
      request: { enabled: engine === 'ffmpeg', loudness, burnSubtitles },
      hasVideo,
      hasSubtitles,
    });
  }, [capability.settled, capability.probe, preset, engine, loudness, burnSubtitles, hasVideo, hasSubtitles]);

  const ffmpegBlocked = Boolean(ffmpegOption?.disabledReason);
  const ffmpegOutputOps = useMemo(() => getExportOutputOps(platform), []);

  // Real desktop/web preferences chosen in Settings → Editor preferences.
  useEffect(() => {
    let cancelled = false;
    void readEditorPreferences().then((prefs) => {
      if (cancelled) return;
      setShowVerification(prefs.exportVerification);
      if (presetTouched.current || !prefs.exportPresetId) return;
      if (EXPORT_PRESETS.some((candidate) => candidate.id === prefs.exportPresetId)) {
        setPresetId(prefs.exportPresetId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const runBuiltIn = useCallback(async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    const exporter = createExporter({
      motion: motionDrawer,
      bridge: platform,
      onProfile: (summary) => console.info('[export-profile] ' + JSON.stringify(summary)),
    });
    const res = await exporter.exportProject({
      project,
      preset,
      outputName: sanitiseFileName(outputName),
      signal: controller.signal,
      onProgress: (p) => setProgress(p),
    });
    setResult(res);
    toast({ message: `Exported ${res.fileName}.`, tone: 'success' });
    onExported?.(res);
  }, [project, preset, outputName, toast, onExported]);

  const runFfmpeg = useCallback(
    async (token: string) => {
      const mediaTools = platform.mediaTools;
      const render = ffmpegOption?.request;
      if (!mediaTools || !ffmpegOutputOps || !render) {
        throw new Error('The desktop FFmpeg bridge is not available in this build.');
      }
      // The destination is chosen up front: the FFmpeg pass needs a real path to
      // place its temp sibling beside, and the render must not start before the
      // user has confirmed where the finished file goes.
      const chosen = await ffmpegOutputOps.chooseOutputPath(ffmpegSuggestedName(outputName, preset), token);
      if (!chosen) return false;
      const controller = new AbortController();
      abortRef.current = controller;
      ffmpegJobRef.current = `export-${token}`;
      const res = await exportProjectWithFfmpeg({
        project,
        preset,
        outputName: sanitiseFileName(outputName),
        target: chosen,
        token,
        render,
        mediaTools,
        outputOps: ffmpegOutputOps,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });
      setResult(res);
      toast({ message: `Exported ${res.fileName}.`, tone: 'success' });
      onExported?.(res);
      return true;
    },
    [project, preset, outputName, ffmpegOption, ffmpegOutputOps, toast, onExported],
  );

  const run = useCallback(async () => {
    if (duration <= 0) {
      toast('The timeline is empty — add clips or run Auto-Edit first.');
      return;
    }
    const useFfmpeg = engine === 'ffmpeg' && Boolean(ffmpegOption?.request);
    if (engine === 'ffmpeg' && !useFfmpeg) {
      toast(ffmpegOption?.disabledReason || 'The FFmpeg pass is not ready. Render with the built-in encoder.');
      return;
    }
    // Never let the transport compete with the render for the same clock.
    pausePlayback();
    setBusy(true);
    setResult(null);
    setProgress({ stage: 'prepare', progress: 0 });
    try {
      if (useFfmpeg) {
        const started = await runFfmpeg(newExportToken());
        if (!started) {
          // The save dialog was dismissed: nothing was rendered, nothing written.
          setProgress(null);
          setBusy(false);
          return;
        }
      } else {
        await runBuiltIn();
      }
      setProgress({ stage: 'done', progress: 1 });
    } catch (error) {
      const cancelled =
        (error instanceof Error && error.name === 'ExportCancelledError') || abortRef.current?.signal.aborted === true;
      if (cancelled) {
        setProgress({ stage: 'cancelled', progress: 0 });
        toast('Export cancelled. No partial file was left in the export folder.');
      } else {
        const msg = error instanceof Error ? error.message : String(error);
        setProgress({ stage: 'error', progress: 0, error: msg });
        toast({ message: `Export failed: ${msg}`, tone: 'danger' });
      }
      onFinished?.();
    } finally {
      setBusy(false);
      abortRef.current = null;
      ffmpegJobRef.current = null;
    }
  }, [project, preset, outputName, duration, toast, pausePlayback, onExported, onFinished, engine, ffmpegOption, runFfmpeg, runBuiltIn]);

  const cancel = useCallback(() => {
    // FFmpeg runs as its own process: kill the process tree first so the file
    // handle is released, then abort so the flow stops at its next checkpoint.
    const jobId = ffmpegJobRef.current;
    if (jobId) void platform.mediaTools?.cancel(jobId).catch(() => undefined);
    abortRef.current?.abort();
  }, []);

  const copyPath = useCallback(() => {
    const path = result?.filePath;
    if (!path) return;
    void navigator.clipboard
      ?.writeText(path)
      .then(() => toast('Path copied.'))
      .catch(() => toast('Could not copy the path.'));
  }, [result, toast]);

  const ffmpegCopy = !capability.settled
    ? 'Checking the FFmpeg bridge…'
    : ffmpegOption?.disabledReason
      ? ffmpegOption.disabledReason
      : `Finish with ${ffmpegOption?.encoder.encoder ?? 'libx264'}${
          ffmpegOption?.encoder.hardware ? ' (hardware)' : ''
        } after a single render.`;

  // The FFmpeg pass reports percent and speed inside its progress message; showing
  // it separately keeps the live figure next to the bar.
  const progressNote = useMemo(() => {
    const message = progress?.message ?? '';
    return message.startsWith('FFmpeg pass') ? message.replace(/^FFmpeg pass\s*·\s*/, '') : '';
  }, [progress]);

  return (
    <div className={`exppanel exppanel--${layout}`}>
      <div className="exppanel__grid">
        <section className="expcard" aria-label="Render settings">
          <h2 className="expcard__title">Delivery settings</h2>
          <div className="exppreset-grid" role="radiogroup" aria-label="Export presets">
            {EXPORT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={p.id === presetId}
                className={`exppreset ${p.id === presetId ? 'is-selected' : ''}`.trim()}
                onClick={() => {
                  presetTouched.current = true;
                  setPresetId(p.id);
                }}
              >
                <span className="exppreset__label">{p.label}</span>
                <span className="exppreset__dims t-mono">
                  {presetIsAudioOnly(p)
                    ? `audio only · ${p.audioCodec ? audioCodecLabel(p.audioCodec) : 'audio'} · ${p.audioBitrateKbps ?? 128} kbps`
                    : `${p.width}×${p.height} · ${p.fps} fps · ${p.bitrateKbps / 1000} Mbps`}
                </span>
              </button>
            ))}
          </div>

          <Field label="File name" hint="Extension is added automatically.">
            <TextInput value={outputName} onChange={(e) => setOutputName(e.target.value)} aria-label="Output file name" />
          </Field>

          <div className="expengine" role="radiogroup" aria-label="Render engine">
            <p className="expengine__title">Encoder</p>
            <button
              type="button"
              role="radio"
              aria-checked={engine === 'builtin'}
              className={`expengine__choice ${engine === 'builtin' ? 'is-selected' : ''}`.trim()}
              onClick={() => setEngine('builtin')}
            >
              <span className="expengine__label">Built-in encoder</span>
              <span className="expengine__detail">WebCodecs on this device. Works offline everywhere.</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={engine === 'ffmpeg'}
              aria-disabled={ffmpegBlocked}
              disabled={!capability.settled || ffmpegBlocked}
              className={`expengine__choice ${engine === 'ffmpeg' ? 'is-selected' : ''} ${
                ffmpegBlocked ? 'is-disabled' : ''
              }`.trim()}
              onClick={() => setEngine('ffmpeg')}
            >
              <span className="expengine__label">FFmpeg</span>
              <span className="expengine__detail">{ffmpegCopy}</span>
            </button>
          </div>

          {engine === 'ffmpeg' && !ffmpegBlocked ? (
            <div className="expoptions">
              <Toggle
                label="Normalise loudness"
                description="One loudness target for the whole mix."
                checked={loudness !== null}
                onChange={(checked) => setLoudness(checked ? 'social' : null)}
              />
              {loudness ? (
                <div className="expoptions__loudness" role="radiogroup" aria-label="Loudness target">
                  {(Object.keys(LOUDNESS_PRESETS) as LoudnessPresetId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={loudness === id}
                      className={`exppreset expoptions__preset ${loudness === id ? 'is-selected' : ''}`.trim()}
                      onClick={() => setLoudness(id)}
                    >
                      <span className="exppreset__label">
                        {id === 'social' ? 'Social' : id === 'podcast' ? 'Podcast' : 'Broadcast'}
                      </span>
                      <span className="exppreset__dims t-mono">I {LOUDNESS_PRESETS[id].i} LUFS</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {hasVideo ? (
                <Toggle
                  label="Burn in subtitles"
                  description={
                    hasSubtitles
                      ? `${captionCues.length} caption cue${captionCues.length === 1 ? '' : 's'} from the caption track.`
                      : 'No caption cues in this project yet.'
                  }
                  checked={burnSubtitles}
                  disabled={!hasSubtitles}
                  onChange={setBurnSubtitles}
                />
              ) : null}
              <p className="t-meta expoptions__note">
                The timeline is rendered once, then FFmpeg finishes the file. This pass takes longer than the
                built-in encoder.
              </p>
            </div>
          ) : null}

          {/* The blocked reason already lives in the FFmpeg card's own detail line, so it
           * is not repeated here — two identical sentences read as noise. */}

          <div className="expsummary">
            <div className="expsummary__row">
              <span className="t-meta">Duration</span>
              <span className="t-mono">{formatDuration(duration)}</span>
            </div>
            <div className="expsummary__row">
              <span className="t-meta">{presetIsAudioOnly(preset) ? 'Audio format' : 'Frame size'}</span>
              <span className="t-mono">
                {presetIsAudioOnly(preset)
                  ? `${preset.audioCodec ? audioCodecLabel(preset.audioCodec) : 'audio'} · ${preset.audioBitrateKbps ?? 128} kbps`
                  : `${preset.width} × ${preset.height}`}
              </span>
            </div>
            <div className="expsummary__row">
              <span className="t-meta">Frame rate</span>
              <span className="t-mono">{presetIsAudioOnly(preset) ? '—' : `${preset.fps} fps`}</span>
            </div>
            <div className="expsummary__row">
              <span className="t-meta">Bitrate</span>
              <span className="t-mono">{exportBitrateSummary(preset)}</span>
            </div>
            <div className="expsummary__row">
              <span className="t-meta">Audio</span>
              <span className="t-mono">{hasAudio ? 'stereo 48 kHz' : 'none'}</span>
            </div>
            <div className="expsummary__row">
              <span className="t-meta">Container</span>
              <span className="t-mono">
                {presetIsAudioOnly(preset)
                  ? presetExtension(preset).toUpperCase()
                  : preset.container.toUpperCase()}
              </span>
            </div>
            {engine === 'ffmpeg' && !ffmpegBlocked ? (
              <div className="expsummary__row">
                <span className="t-meta">Encoder</span>
                <span className="t-mono">
                  {ffmpegOption?.encoder.encoder ?? 'libx264'}
                  {ffmpegOption?.encoder.hardware ? ' · hardware' : ''}
                </span>
              </div>
            ) : null}
          </div>

        </section>

        <aside className="exprail">
          <section className="expcard expcard--go" aria-label="Render controls">
            <div className="expcard__actions">
              {busy ? (
                <Button variant="danger" size="lg" className="expcard__render" iconLeft={<IconClose size={14} />} onClick={cancel}>
                  Cancel render
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="lg"
                  className="expcard__render"
                  iconLeft={<IconExport size={14} />}
                  disabled={duration <= 0}
                  onClick={run}
                >
                  Render {presetExtension(preset).replace('.', '').toUpperCase()}
                  {engine === 'ffmpeg' && !ffmpegBlocked ? ' with FFmpeg' : ''}
                </Button>
              )}
            </div>
            {duration <= 0 ? (
              <p className="t-meta expwarn">
                The timeline is empty. Cut something with the AI Director or add clips first.
              </p>
            ) : null}
          </section>

          <section className="expcard expcard--monitor" aria-label="Render monitor" aria-live="polite">
            <div className="expmonitor__head">
              <h2 className="expcard__title">Render monitor</h2>
              <span className="t-mono expmonitor__readout">
                {presetIsAudioOnly(preset)
                  ? `${preset.audioBitrateKbps ?? 128} kbps`
                  : `${preset.width}×${preset.height} · ${preset.fps} fps`}
              </span>
            </div>
            <div className="expmonitor__screen" aria-hidden="true">
              <span className={`expmonitor__dot${busy ? ' is-live' : result ? ' is-done' : ''}`.trim()} />
              <span className="expmonitor__state t-mono">{busy ? 'RENDERING' : result ? 'DONE' : 'READY'}</span>
              <span className="expmonitor__time t-mono">{formatDuration(duration)}</span>
            </div>

          {progress ? (
            <div className="expprogress">
              <div className="expprogress__labels">
                <span className="t-mono">{STAGE_LABEL[progress.stage]}</span>
                {progressNote ? <span className="t-mono expprogress__speed t-num">{progressNote}</span> : null}
              </div>
              <Progress
                value={progress.progress}
                detail={
                  progress.framesTotal
                    ? `frame ${progress.framesDone ?? 0} / ${progress.framesTotal}`
                    : progress.message
                }
              />
              {progress.error ? <p className="experror t-mono">{progress.error}</p> : null}
            </div>
          ) : (
            <p className="t-meta">{result ? 'This render is saved.' : 'Ready. Render writes the file to this machine.'}</p>
          )}

          {result ? (
            <div className="expresult">
              <Tag tone="success">saved</Tag>
              <p className="expresult__name">{result.fileName}</p>
              <p className="t-mono expresult__meta">
                {(result.bytes / 1_048_576).toFixed(1)} MB · {formatDuration(result.duration)}
              </p>
              {result.verification && showVerification ? (
                <p className="t-meta expresult__verify">{describeVerification(result.verification)}</p>
              ) : null}
              {result.filePath ? (
                <div className="expresult__where">
                  <p className="t-mono expresult__path">{result.filePath}</p>
                  <div className="expresult__actions">
                    <Button variant="ghost" size="sm" onClick={copyPath}>
                      Copy path
                    </Button>
                    {platform.info.isDesktop ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        iconLeft={<IconFolder size={14} />}
                        onClick={() => void platform.revealFile(result.filePath as string).catch(() => undefined)}
                      >
                        Show in folder
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          </section>
        </aside>
      </div>
    </div>
  );
}
export default function ExportScreen({
  onBackToEditor,
  onOpenLibrary,
  onOpenSettings,
  onCommandPalette,
  platformLabel = 'local-first',
}: ExportScreenProps) {
  return (
    <ScreenChrome
      active="none"
      onOpenLibrary={onOpenLibrary}
      onOpenSettings={onOpenSettings}
      onCommandPalette={onCommandPalette}
      platformLabel={platformLabel}
    >
      <div className="expscreen">
        <div className="expscreen__head">
          <div>
            <p className="t-eyebrow">Master render</p>
            <h1 className="expscreen__title">Render &amp; frame</h1>
          </div>
          <Button variant="ghost" size="sm" iconLeft={<IconArrowLeft size={14} />} onClick={onBackToEditor}>
            Back to editor
          </Button>
        </div>

        <ExportPanel />
      </div>
    </ScreenChrome>
  );
}