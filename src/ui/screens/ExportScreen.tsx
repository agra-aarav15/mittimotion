/**
 * Export screen. Renders the timeline through the same deterministic compositor
 * as the preview (via MediabunnyExporter) and muxes audio from the WebAudio mix,
 * then saves the file through the platform bridge (native dialog on desktop,
 * download on web).
 *
 * Nothing here is simulated: the progress comes from the exporter's real stages,
 * the byte count from the produced blob, and the verification summary from
 * probing the finished file.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScreenChrome } from '@/ui/shell/ScreenChrome';
import { Button, Field, Progress, Select, Tag, TextInput, Tooltip, formatDuration, useToast } from '@/ui/primitives';
import { IconArrowLeft, IconExport, IconClose } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import { projectDuration } from '@/core/project';
import { createExporter, sanitiseFileName } from '@/export/mp4';
import { describeVerification } from '@/export/verify';
import { motionDrawer } from '@/motion/drawer';
import { platform } from '@/platform';
import { EXPORT_PRESETS, type ExportProgress, type ExportResult } from '@/media/types';
import './screens.css';
import './exportScreen.css';

export interface ExportScreenProps {
  onBackToEditor?: () => void;
  onOpenLibrary?: () => void;
  onOpenSettings?: () => void;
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

export default function ExportScreen({
  onBackToEditor,
  onOpenLibrary,
  onOpenSettings,
  platformLabel = 'local-first',
}: ExportScreenProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const [presetId, setPresetId] = useState(EXPORT_PRESETS[0].id);
  const [outputName, setOutputName] = useState(sanitiseFileName(project.name || 'mittimotion-export'));
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const preset = useMemo(() => EXPORT_PRESETS.find((p) => p.id === presetId) ?? EXPORT_PRESETS[0], [presetId]);
  const duration = useMemo(() => projectDuration(project), [project]);
  const hasAudio = useMemo(
    () => project.clips.some((c) => (c.kind === 'audio' || c.kind === 'video') && !c.muted),
    [project],
  );

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(async () => {
    if (duration <= 0) {
      toast('The timeline is empty — add clips or run Auto-Edit first.');
      return;
    }
    setBusy(true);
    setResult(null);
    setProgress({ stage: 'prepare', progress: 0 });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const exporter = createExporter({ motion: motionDrawer, bridge: platform });
      const res = await exporter.exportProject({
        project,
        preset,
        outputName: sanitiseFileName(outputName),
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });
      setResult(res);
      setProgress({ stage: 'done', progress: 1 });
      toast({ message: `Exported ${res.fileName}.`, tone: 'success' });
    } catch (error) {
      if (error instanceof Error && error.name === 'ExportCancelledError') {
        setProgress({ stage: 'cancelled', progress: 0 });
        toast('Export cancelled.');
      } else {
        const msg = error instanceof Error ? error.message : String(error);
        setProgress({ stage: 'error', progress: 0, error: msg });
        toast({ message: `Export failed: ${msg}`, tone: 'danger' });
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }, [project, preset, outputName, duration, toast]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  return (
    <ScreenChrome
      active="none"
      onOpenLibrary={onOpenLibrary}
      onOpenSettings={onOpenSettings}
      platformLabel={platformLabel}
    >
      <div className="expscreen">
        <div className="expscreen__head">
          <div>
            <p className="t-eyebrow">Output</p>
            <h1 className="expscreen__title">Export video</h1>
          </div>
          <Button variant="ghost" size="sm" iconLeft={<IconArrowLeft size={14} />} onClick={onBackToEditor}>
            Back to editor
          </Button>
        </div>

        <div className="expscreen__grid">
          <section className="expcard" aria-label="Export settings">
            <h2 className="expcard__title">Preset</h2>
            <div className="exppreset-grid" role="radiogroup" aria-label="Export presets">
              {EXPORT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={p.id === presetId}
                  className={`exppreset ${p.id === presetId ? 'is-selected' : ''}`.trim()}
                  onClick={() => setPresetId(p.id)}
                >
                  <span className="exppreset__label">{p.label}</span>
                  <span className="exppreset__dims t-mono">
                    {p.width}×{p.height} · {p.fps} fps · {p.bitrateKbps / 1000} Mbps
                  </span>
                </button>
              ))}
            </div>

            <Field label="File name" hint="Extension is added automatically.">
              <TextInput value={outputName} onChange={(e) => setOutputName(e.target.value)} aria-label="Output file name" />
            </Field>

            <div className="expsummary">
              <div className="expsummary__row">
                <span className="t-meta">Duration</span>
                <span className="t-mono">{formatDuration(duration)}</span>
              </div>
              <div className="expsummary__row">
                <span className="t-meta">Frame size</span>
                <span className="t-mono">{preset.width} × {preset.height}</span>
              </div>
              <div className="expsummary__row">
                <span className="t-meta">Audio</span>
                <span className="t-mono">{hasAudio ? 'stereo 48 kHz' : 'none'}</span>
              </div>
              <div className="expsummary__row">
                <span className="t-meta">Container</span>
                <span className="t-mono">{preset.format.toUpperCase()}</span>
              </div>
            </div>

            <div className="expcard__actions">
              {busy ? (
                <Button variant="danger" size="sm" iconLeft={<IconClose size={14} />} onClick={cancel}>
                  Cancel
                </Button>
              ) : (
                <Tooltip
                  label={duration > 0 ? 'Render the timeline to a file' : 'Nothing to export yet — the timeline is empty'}
                  side="top"
                >
                  <Button
                    variant="primary"
                    size="sm"
                    iconLeft={<IconExport size={14} />}
                    disabled={duration <= 0}
                    onClick={run}
                  >
                    Export {preset.format.toUpperCase()}
                  </Button>
                </Tooltip>
              )}
            </div>
            {duration <= 0 ? (
              <p className="t-meta expwarn">
                The timeline is empty. Cut something with Auto-Edit or add clips first.
              </p>
            ) : null}
          </section>

          <section className="expcard expcard--status" aria-label="Export status" aria-live="polite">
            <h2 className="expcard__title">Status</h2>
            {progress ? (
              <div className="expprogress">
                <div className="expprogress__labels">
                  <span className="t-mono">{STAGE_LABEL[progress.stage]}</span>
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
              <p className="t-meta">Idle. Choose a preset and start the export.</p>
            )}

            {result ? (
              <div className="expresult">
                <Tag tone="success">saved</Tag>
                <p className="expresult__name">{result.fileName}</p>
                <p className="t-mono expresult__meta">
                  {(result.bytes / 1_048_576).toFixed(1)} MB · {formatDuration(result.duration)}
                </p>
                {result.verification ? (
                  <p className="t-meta expresult__verify">{describeVerification(result.verification)}</p>
                ) : null}
                {result.filePath ? <p className="t-mono expresult__path">{result.filePath}</p> : null}
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </ScreenChrome>
  );
}
