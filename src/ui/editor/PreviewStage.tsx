import { useState } from 'react';
import { MonitorFrame, PreviewStill } from '@/ui/frames';
import type { Ratio } from '@/ui/frames';
import { IconButton, Select, Timecode, Tooltip } from '@/ui/primitives';
import {
  IconEqualizer,
  IconFullscreen,
  IconGrid,
  IconLoop,
  IconPause,
  IconPlay,
  IconStepBack,
  IconStepForward,
} from '@/ui/icons';
import { VuMeter } from './VuMeter';
import { PreviewCanvas } from './PreviewCanvas';
import type { Project } from '@/core/types';
import './editor.css';

export interface PreviewStageProps {
  ratio: Ratio;
  resolution: string;
  fps: number;
  timeSec: number;
  durationSec: number;
  playing: boolean;
  loop: boolean;
  showGuides: boolean;
  quality: string;
  caption?: string;
  lowerThird?: { title: string; subtitle: string };
  /** when supplied the real compositor drives the monitor; otherwise a mock still is shown */
  project?: Project;
  /** audio preview state from the WebAudio engine */
  audioReady?: boolean;
  audioBlocked?: boolean;
  /** compositor pixel size for the real preview */
  renderWidth?: number;
  renderHeight?: number;
  onTogglePlay: () => void;
  onStepFrame: (direction: 1 | -1) => void;
  onToggleLoop: () => void;
  onToggleGuides: () => void;
  onQualityChange: (quality: string) => void;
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
  renderWidth = 540,
  renderHeight = 960,
  onTogglePlay,
  onStepFrame,
  onToggleLoop,
  onToggleGuides,
  onQualityChange,
}: PreviewStageProps) {
  const [showVu, setShowVu] = useState(true);
  const progress = durationSec > 0 ? Math.min(1, Math.max(0, timeSec / durationSec)) : 0;

  return (
    <section className="edstage" aria-label="Program monitor">
      <div className="edstage__meta">
        <span className="edstage__broadcast-badge t-mono">
          <span className={`edstage__recdot ${playing ? 'is-live' : ''}`} aria-hidden="true" />
          {playing ? 'ON AIR' : 'MASTER MONITOR'}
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
            {audioBlocked ? 'AUDIO BLOCKED' : audioReady ? 'AUDIO LIVE' : 'AUDIO IDLE'}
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
        <span className="edstage__qualityreadout t-mono">{quality}</span>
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
          <div
            className={`edstage__ambient-bloom ${playing ? 'is-active' : ''}`}
            aria-hidden="true"
          />
          <MonitorFrame ratio={ratio} className="edstage__frame">
            {project ? (
              <PreviewCanvas
                project={project}
                timeSec={timeSec}
                width={renderWidth}
                height={renderHeight}
                showGuides={showGuides}
              />
            ) : (
              <PreviewStill
                timecode={`${formatTc(timeSec, fps)}`}
                caption={caption}
                lowerThird={lowerThird}
                showGuides={showGuides}
              />
            )}
            <div className="grain" aria-hidden="true" />
          </MonitorFrame>
        </div>
        {showVu ? <VuMeter playing={playing} timeSec={timeSec} /> : null}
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
            onChange={onQualityChange}
            options={[
              { value: 'Full', label: 'Full' },
              { value: 'Half', label: 'Half' },
              { value: 'Quarter', label: 'Quarter' },
            ]}
          />
          <Tooltip label="Fullscreen preview" side="top">
            <IconButton label="Fullscreen preview" size="sm" icon={<IconFullscreen size={15} />} />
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
