import { useCallback, useMemo, useState } from 'react';
import type { DragEvent } from 'react';
import { MonitorFrame, PreviewStill } from '@/ui/frames';
import type { Ratio } from '@/ui/frames';
import { Button, IconButton, Select, Timecode, Tooltip, useToast } from '@/ui/primitives';
import {
  IconEqualizer,
  IconFilm,
  IconFullscreen,
  IconGrid,
  IconImport,
  IconLoop,
  IconPause,
  IconPlay,
  IconStepBack,
  IconStepForward,
  IconWand,
} from '@/ui/icons';
import { VuMeter } from './VuMeter';
import { PreviewCanvas } from './PreviewCanvas';
import { PreviewOverlay } from './PreviewOverlay';
import { importRawFiles, pickAndImportMedia } from '@/ui/media/pickAndImport';
import { clipsAtTime } from '@/core/project';
import { addMedia, seek, useEditorStore } from '@/core/store';
import type { MediaAsset, Project, Transform } from '@/core/types';
import './editor.css';
/* Loaded after editor.css on purpose: the empty-monitor drop card rules here
   win the cascade without touching the shared editor stylesheet. */
import './previewStage.css';


/**
 * Monitor render quality. The canvas backing store is scaled down for Half and
 * Quarter while the CSS display size stays identical, so a 4K sequence actually
 * composites fewer pixels during the cut instead of only relabelling the chip.
 */
export type PreviewQuality = 'Full' | 'Half' | 'Quarter';

export interface PreviewStageProps {
  ratio: Ratio;
  resolution: string;
  fps: number;
  timeSec: number;
  durationSec: number;
  playing: boolean;
  loop: boolean;
  showGuides: boolean;
  quality: PreviewQuality;
  caption?: string;
  lowerThird?: { title: string; subtitle: string };
  /** when supplied the real compositor drives the monitor; otherwise a mock still is shown */
  project?: Project;
  /** audio preview state from the WebAudio engine */
  audioReady?: boolean;
  audioBlocked?: boolean;
  getMeterLevels?: () => { l: number; r: number; peakL: number; peakR: number; clipped: boolean };
  /** full-resolution compositor base; scaled by `quality` inside the stage */
  renderWidth?: number;
  renderHeight?: number;
  onTogglePlay: () => void;
  onStepFrame: (direction: 1 | -1) => void;
  onToggleLoop: () => void;
  onToggleGuides: () => void;
  onQualityChange: (quality: PreviewQuality) => void;
  /** open the AI Director workspace from the empty-monitor drop card */
  onOpenAiDirector?: () => void;
  /** optional override for the currently selected clip (defaults to store selection) */
  selectedClipId?: string;
  /** optional selection callback (defaults to store.selectClip) */
  onSelectClip?: (clipId: string) => void;
}

/** Backing-store multiplier per quality step. */
export function qualityScaleFor(quality: PreviewQuality): number {
  return quality === 'Quarter' ? 0.25 : quality === 'Half' ? 0.5 : 1;
}

function asQuality(value: string): PreviewQuality {
  return value === 'Quarter' ? 'Quarter' : value === 'Half' ? 'Half' : 'Full';
}

/**
 * Center zone: program monitor, transport, and audio state. When a project is
 * supplied the real compositor (PreviewCanvas) drives the monitor — the same
 * render path export uses; without one the drawn still is shown and labelled
 * as a mock. The frame is letterboxed and carries crop marks and safe guides.
 */
export function PreviewStage({
  ratio,
  resolution,
  fps,
  timeSec,
  durationSec,
  playing,
  loop,
  showGuides,
  quality,
  caption,
  lowerThird,
  project,
  audioReady,
  audioBlocked,
  getMeterLevels,
  renderWidth = 540,
  renderHeight = 960,
  onTogglePlay,
  onStepFrame,
  onToggleLoop,
  onToggleGuides,
  onQualityChange,
  onOpenAiDirector,
  selectedClipId,
  onSelectClip,
}: PreviewStageProps) {
  const [showVu, setShowVu] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const [liveTransform, setLiveTransform] = useState<{ clipId: string; transform: Transform } | null>(null);
  const { toast } = useToast();
  const progress = durationSec > 0 ? Math.min(1, Math.max(0, timeSec / durationSec)) : 0;

  // PreviewStage owns the scale: renderWidth/Height arrive as the full base.
  const qualityScale = qualityScaleFor(quality);
  const backingWidth = Math.max(160, Math.round(renderWidth * qualityScale));
  const backingHeight = Math.max(90, Math.round(renderHeight * qualityScale));
  const audioLabel = audioBlocked ? 'Audio blocked' : audioReady ? 'Audio live' : 'Audio idle';
  const isEmpty = !project || project.clips.length === 0;
  const hasClipsAtTime = useMemo(
    () => Boolean(project && clipsAtTime(project, timeSec).length > 0),
    [project, timeSec],
  );
  const effectiveProject = useMemo(() => {
    if (!project || !liveTransform) return project;
    return {
      ...project,
      clips: project.clips.map((clip) =>
        clip.id === liveTransform.clipId ? { ...clip, transform: liveTransform.transform } : clip,
      ),
    };
  }, [project, liveTransform]);

  const handleLiveTransformChange = useCallback((clipId: string, transform: Transform | null) => {
    setLiveTransform(transform ? { clipId, transform } : null);
  }, []);

  /** Add the assets to the bin, then lay them end-to-end from the playhead. */
  const insertImported = useCallback(
    (assets: MediaAsset[]) => {
      if (assets.length === 0) return;
      const startAt = isEmpty ? 0 : timeSec;
      addMedia(assets);
      let cursor = startAt;
      let firstStart: number | null = null;
      for (const asset of assets) {
        const clipId = useEditorStore.getState().addMediaClip(asset.id, cursor);
        if (!clipId) continue;
        const clip = useEditorStore.getState().project.clips.find((item) => item.id === clipId);
        if (!clip) continue;
        if (firstStart === null) firstStart = clip.start;
        cursor = clip.start + clip.duration;
      }
      if (firstStart !== null) seek(firstStart);
    },
    [isEmpty, timeSec],
  );

  const importFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setImporting(true);
      try {
        const result = await importRawFiles(files);
        if (result.imported.length === 0) {
          if (result.failed.length > 0) toast(`Could not import ${result.failed.length} file(s).`);
          return;
        }
        insertImported(result.imported);
        if (result.failed.length > 0) toast(`Imported ${result.imported.length} · ${result.failed.length} failed.`);
      } finally {
        setImporting(false);
      }
    },
    [insertImported, toast],
  );

  const pickFiles = useCallback(async () => {
    setImporting(true);
    try {
      const result = await pickAndImportMedia();
      if (result.imported.length === 0) {
        if (result.failed.length > 0) toast(`Could not import ${result.failed.length} file(s).`);
        return;
      }
      insertImported(result.imported);
      if (result.failed.length > 0) toast(`Imported ${result.imported.length} · ${result.failed.length} failed.`);
    } finally {
      setImporting(false);
    }
  }, [insertImported, toast]);

  function acceptsFiles(event: DragEvent<HTMLElement>): boolean {
    return event.dataTransfer.types.includes('Files');
  }

  return (
    <section
      className={`edstage ${dragOver ? 'is-dragover' : ''}`.trim()}
      aria-label="Program monitor"
      onDragOver={(event) => {
        if (!acceptsFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDragOver(true);
      }}
      onDragLeave={(event) => {
        // Ignore the leave events fired while crossing children.
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragOver(false);
      }}
      onDrop={(event) => {
        if (!acceptsFiles(event)) return;
        event.preventDefault();
        setDragOver(false);
        void importFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <div className="edstage__meta">
        <span className="edstage__broadcast-badge">
          <span className={`edstage__recdot ${playing ? 'is-live' : ''}`} aria-hidden="true" />
          {playing ? 'ON AIR' : 'Master monitor'}
        </span>
        <span className="edstage__metadim t-meta">
          {ratio.replace(':', '×')} · {resolution} · {fps} fps
        </span>
        {project ? (
          <span
            className={`edstage__audiostat t-mono ${audioBlocked ? 'is-blocked' : ''}`}
            title={
              audioBlocked
                ? 'Audio needs a browser gesture or a decodable file'
                : audioReady
                  ? 'Audio mix live'
                  : 'Audio idle'
            }
          >
            {audioLabel}
          </span>
        ) : null}
        <span className="u-spacer" />
        <Tooltip label="Toggle stereo VU peak meters" side="bottom">
          <IconButton
            label="Toggle stereo VU peak meters"
            size="sm"
            active={showVu}
            icon={<IconEqualizer size={14} />}
            onClick={() => setShowVu((v) => !v)}
          />
        </Tooltip>
        <Tooltip label="Toggle safe guides" side="bottom">
          <IconButton
            label="Toggle safe guides"
            size="sm"
            active={showGuides}
            icon={<IconGrid size={15} />}
            onClick={onToggleGuides}
          />
        </Tooltip>
      </div>

      <div className="edstage__canvas">
        <div className="edstage__ambient-wrap">
          <MonitorFrame ratio={ratio} className="edstage__frame">
            {effectiveProject ? (
              <>
                <PreviewCanvas
                  project={effectiveProject}
                  timeSec={timeSec}
                  width={backingWidth}
                  height={backingHeight}
                  showGuides={showGuides}
                />
                {hasClipsAtTime ? (
                  <PreviewOverlay
                    project={effectiveProject}
                    timeSec={timeSec}
                    selectedClipId={selectedClipId}
                    onSelectClip={onSelectClip}
                    onLiveTransformChange={handleLiveTransformChange}
                  />
                ) : null}
              </>
            ) : (
              <PreviewStill
                timecode={`${formatTc(timeSec, fps)}`}
                caption={caption}
                lowerThird={lowerThird}
                showGuides={showGuides}
              />
            )}
          </MonitorFrame>
        </div>
        {isEmpty ? (
          <div className="edstage__dropcard">
            <div className="edstage__dropcard-inner">
              <span className="edstage__dropcard-icon" aria-hidden="true">
                <IconFilm size={22} />
              </span>
              <p className="edstage__dropcard-title">Drop video, audio, or images here</p>
              <p className="edstage__dropcard-hint t-meta">
                Or drop files anywhere on this monitor — they land on the playhead.
              </p>
              <div className="edstage__dropcard-actions">
                <Button
                  variant="primary"
                  size="sm"
                  iconLeft={<IconImport size={14} />}
                  disabled={importing}
                  onClick={() => void pickFiles()}
                >
                  {importing ? 'Importing…' : 'Import Media'}
                </Button>
                {onOpenAiDirector ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    iconLeft={<IconWand size={14} />}
                    onClick={onOpenAiDirector}
                  >
                    Open AI Director
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
        {showVu ? <VuMeter getMeterLevels={getMeterLevels} /> : null}
      </div>

      <div className="edtransport">
        <div className="edtransport__time">
          <Timecode seconds={timeSec} fps={fps} />
          <span className="edtransport__slash" aria-hidden="true">
            /
          </span>
          <Timecode seconds={durationSec} fps={fps} dim />
        </div>

        <div className="edtransport__controls">
          <Tooltip label="Previous frame" side="top">
            <IconButton label="Previous frame" size="sm" icon={<IconStepBack size={16} />} onClick={() => onStepFrame(-1)} />
          </Tooltip>
          <button
            type="button"
            className="edtransport__play"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={onTogglePlay}
          >
            {playing ? <IconPause size={17} /> : <IconPlay size={17} />}
          </button>
          <Tooltip label="Next frame" side="top">
            <IconButton label="Next frame" size="sm" icon={<IconStepForward size={16} />} onClick={() => onStepFrame(1)} />
          </Tooltip>
          <Tooltip label="Loop playback" side="top">
            <IconButton
              label="Loop playback"
              size="sm"
              active={loop}
              icon={<IconLoop size={15} />}
              onClick={onToggleLoop}
            />
          </Tooltip>
        </div>

        <div className="edtransport__right">
          <Select
            ariaLabel="Preview quality"
            size="sm"
            value={quality}
            onChange={(next) => onQualityChange(asQuality(next))}
            options={[
              { value: 'Full', label: 'Full' },
              { value: 'Half', label: 'Half' },
              { value: 'Quarter', label: 'Quarter' },
            ]}
          />
          <Tooltip label="Fullscreen preview" side="top">
            <IconButton
              label="Fullscreen preview"
              size="sm"
              icon={<IconFullscreen size={15} />}
              onClick={() => {
                const stage = document.querySelector('.edstage__canvas');
                if (!document.fullscreenElement) {
                  stage?.requestFullscreen().catch(() => {});
                } else {
                  document.exitFullscreen().catch(() => {});
                }
              }}
            />
          </Tooltip>
        </div>
      </div>

      <div className="edtransport__bar" aria-hidden="true">
        <span style={{ width: `${progress * 100}%` }} />
      </div>

      <p className="edstage__note t-meta">
        {project
          ? 'Live compositor preview — same render path as the export.'
          : 'Mock still: pass a project to drive the compositor.'}
      </p>
    </section>
  );
}

function formatTc(seconds: number, fps: number): string {
  const totalFrames = Math.floor(Math.max(0, seconds) * fps);
  const f = totalFrames % fps;
  const totalSeconds = Math.floor(totalFrames / fps);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(f)}`;
}
