import { useEffect, useMemo, useState } from 'react';
import type { Ratio } from '@/ui/frames';
import {
  MOCK_ASSETS,
  MOCK_CLIPS,
  MOCK_FPS,
  MOCK_PLAYHEAD_SEC,
  MOCK_PROJECT_DURATION_SEC,
  MOCK_TRACKS,
  type UiAsset,
  type UiClip,
  type UiTrack,
} from '@/ui/mock';
import { EditorTopBar } from '@/ui/editor/EditorTopBar';
import { EditorRail, type EditorPanelId } from '@/ui/editor/EditorRail';
import { EditorLeftPanel } from '@/ui/editor/EditorLeftPanel';
import { PreviewStage } from '@/ui/editor/PreviewStage';
import { Inspector } from '@/ui/editor/Inspector';
import { Timeline } from '@/ui/editor/Timeline';
import '@/ui/editor/editor.css';

export interface EditorScreenProps {
  projectName?: string;
  aspectLabel?: string;
  ratio?: Ratio;
  resolution?: string;
  fps?: number;
  durationSec?: number;
  assets?: UiAsset[];
  tracks?: UiTrack[];
  clips?: UiClip[];
  onBackToLibrary?: () => void;
  onOpenExport?: () => void;
  onOpenSettings?: () => void;
  onOpenMotionStudio?: () => void;
  onOpenCaptions?: () => void;
  onCommandPalette?: () => void;
}

/**
 * Editor workspace: rail + panel, program monitor + transport, inspector, and a
 * full-width timeline. All editing state is local UI state in this build; the
 * command layer, store, and compositor connect in M2 without changing layout.
 */
export default function EditorScreen({
  projectName = 'A Week in Prayagraj',
  aspectLabel = 'Vertical 9:16',
  ratio = '9:16',
  resolution = '1080 × 1920',
  fps = MOCK_FPS,
  durationSec = MOCK_PROJECT_DURATION_SEC,
  assets = MOCK_ASSETS,
  tracks = MOCK_TRACKS,
  clips = MOCK_CLIPS,
  onBackToLibrary,
  onOpenExport,
  onOpenSettings,
  onOpenMotionStudio,
  onOpenCaptions,
  onCommandPalette,
}: EditorScreenProps) {
  const [panel, setPanel] = useState<EditorPanelId>('media');
  const [selectedAssetId, setSelectedAssetId] = useState(assets[0]?.id);
  const [selectedClipId, setSelectedClipId] = useState<string | undefined>('cl_02');
  const [playhead, setPlayhead] = useState(MOCK_PLAYHEAD_SEC);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [quality, setQuality] = useState('Half');
  const [zoom, setZoom] = useState(14);

  /* UI-only demo clock. The real PlaybackClock comes from src/core/playback.ts. */
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = (now - last) / 1000;
      last = now;
      setPlayhead((current) => {
        const next = current + delta;
        if (next >= durationSec) {
          if (loop) return 0;
          setPlaying(false);
          return durationSec;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, loop, durationSec]);

  const selectedClip = clips.find((clip) => clip.id === selectedClipId);

  const activeCaption = useMemo(() => {
    const caption = clips.find(
      (clip) =>
        clip.kind === 'caption' && playhead >= clip.startSec && playhead < clip.startSec + clip.durationSec,
    );
    return caption?.label.replace(/[“”]/g, '');
  }, [clips, playhead]);

  const activeLowerThird = useMemo(() => {
    const overlay = clips.find(
      (clip) =>
        clip.kind === 'motion' &&
        clip.motionTemplateId === 'lower-third' &&
        playhead >= clip.startSec &&
        playhead < clip.startSec + clip.durationSec,
    );
    return overlay ? { title: 'AARAV AGRAWAL', subtitle: 'FILMMAKER' } : undefined;
  }, [clips, playhead]);

  function seek(time: number) {
    setPlayhead(Math.min(durationSec, Math.max(0, time)));
  }

  function stepFrame(direction: 1 | -1) {
    const frame = Math.round(playhead * fps) + direction;
    seek(frame / fps);
  }

  return (
    <div className="ed">
      <EditorTopBar
        projectName={projectName}
        aspectLabel={aspectLabel}
        resolution={resolution}
        fps={fps}
        onBackToLibrary={onBackToLibrary}
        onOpenExport={onOpenExport}
        onCommandPalette={onCommandPalette}
      />

      <div className="ed__body">
        <EditorRail
          active={panel}
          onChange={setPanel}
          onOpenSettings={onOpenSettings}
          onOpenHistory={() => setPlayhead(0)}
        />
        <EditorLeftPanel
          active={panel}
          assets={assets}
          clips={clips}
          selectedAssetId={selectedAssetId}
          playhead={playhead}
          fps={fps}
          onSelectAsset={setSelectedAssetId}
          onOpenSettings={onOpenSettings}
          onOpenMotionStudio={onOpenMotionStudio}
          onOpenCaptions={onOpenCaptions}
        />
        <PreviewStage
          ratio={ratio}
          resolution={resolution}
          fps={fps}
          timeSec={playhead}
          durationSec={durationSec}
          playing={playing}
          loop={loop}
          showGuides={showGuides}
          quality={quality}
          caption={activeCaption}
          lowerThird={activeLowerThird}
          onTogglePlay={() => setPlaying((value) => !value)}
          onStepFrame={stepFrame}
          onToggleLoop={() => setLoop((value) => !value)}
          onToggleGuides={() => setShowGuides((value) => !value)}
          onQualityChange={setQuality}
        />
        <Inspector selectedClip={selectedClip} playhead={playhead} fps={fps} />
      </div>

      <Timeline
        tracks={tracks}
        clips={clips}
        durationSec={durationSec}
        fps={fps}
        playhead={playhead}
        selectedClipId={selectedClipId}
        zoom={zoom}
        onSeek={seek}
        onSelectClip={setSelectedClipId}
        onZoomChange={setZoom}
      />
    </div>
  );
}
