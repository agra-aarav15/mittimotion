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
import { AutoEditModal } from '@/ui/editor/AutoEditModal';
import { useEditorStore } from '@/core/store';
import { projectDuration } from '@/core/project';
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
  const storeProject = useEditorStore((s) => s.project);
  const [panel, setPanel] = useState<EditorPanelId>('media');
  const [autoEditOpen, setAutoEditOpen] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState(assets[0]?.id);
  const [selectedClipId, setSelectedClipId] = useState<string | undefined>('cl_02');
  const [playhead, setPlayhead] = useState(MOCK_PLAYHEAD_SEC);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [quality, setQuality] = useState('Half');
  const [zoom, setZoom] = useState(14);

  // Synchronize with store project when populated by the Auto-Editor or manual editing
  const activeClips: UiClip[] = useMemo(() => {
    if (storeProject && storeProject.clips.length > 0) {
      return storeProject.clips.map((c) => ({
        id: c.id,
        trackId: c.trackId,
        kind: c.kind as UiClip['kind'],
        label: c.label || c.text?.text || (c.motion?.templateId ? c.motion.templateId.replace('-', ' ') : c.kind),
        startSec: c.start,
        durationSec: c.duration,
        inSec: c.in,
        hasKeyframes: Boolean(c.keyframes && Object.keys(c.keyframes).length > 0),
        motionTemplateId: c.motion?.templateId,
        seed: c.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0),
      }));
    }
    return clips;
  }, [storeProject, clips]);

  const activeTracks: UiTrack[] = useMemo(() => {
    if (storeProject && storeProject.tracks.length > 0) {
      return storeProject.tracks.map((t) => ({
        id: t.id,
        kind: t.kind as UiTrack['kind'],
        name: t.name,
        height: t.height,
        muted: t.muted,
        locked: t.locked,
      }));
    }
    return tracks;
  }, [storeProject, tracks]);

  const effectiveDuration = useMemo(() => {
    if (storeProject && storeProject.clips.length > 0) {
      return Math.max(durationSec, projectDuration(storeProject));
    }
    return durationSec;
  }, [storeProject, durationSec]);

  const beatMarkers = useMemo(() => {
    const list: number[] = [];
    for (let t = 0.8; t < effectiveDuration; t += 0.95) {
      list.push(Math.round(t * 100) / 100);
    }
    return list;
  }, [effectiveDuration]);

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
        if (next >= effectiveDuration) {
          if (loop) return 0;
          setPlaying(false);
          return effectiveDuration;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, loop, effectiveDuration]);

  const selectedClip = activeClips.find((clip) => clip.id === selectedClipId);

  const activeCaption = useMemo(() => {
    const caption = activeClips.find(
      (clip) =>
        clip.kind === 'caption' && playhead >= clip.startSec && playhead < clip.startSec + clip.durationSec,
    );
    return caption?.label.replace(/[“”]/g, '');
  }, [activeClips, playhead]);

  const activeLowerThird = useMemo(() => {
    const overlay = activeClips.find(
      (clip) =>
        clip.kind === 'motion' &&
        clip.motionTemplateId === 'lower-third' &&
        playhead >= clip.startSec &&
        playhead < clip.startSec + clip.durationSec,
    );
    return overlay ? { title: 'AARAV AGRAWAL', subtitle: 'FILMMAKER' } : undefined;
  }, [activeClips, playhead]);

  function seek(time: number) {
    setPlayhead(Math.min(effectiveDuration, Math.max(0, time)));
  }

  function stepFrame(direction: 1 | -1) {
    const frame = Math.round(playhead * fps) + direction;
    seek(frame / fps);
  }

  return (
    <div className="ed">
      <EditorTopBar
        projectName={storeProject?.name || projectName}
        aspectLabel={aspectLabel}
        resolution={resolution}
        fps={fps}
        onBackToLibrary={onBackToLibrary}
        onOpenExport={onOpenExport}
        onOpenAutoEdit={() => setAutoEditOpen(true)}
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
          clips={activeClips}
          selectedAssetId={selectedAssetId}
          playhead={playhead}
          fps={fps}
          onSelectAsset={setSelectedAssetId}
          onOpenSettings={onOpenSettings}
          onOpenMotionStudio={onOpenMotionStudio}
          onOpenCaptions={onOpenCaptions}
          onOpenAutoEdit={() => setAutoEditOpen(true)}
        />
        <PreviewStage
          ratio={ratio}
          resolution={resolution}
          fps={fps}
          timeSec={playhead}
          durationSec={effectiveDuration}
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
        tracks={activeTracks}
        clips={activeClips}
        durationSec={effectiveDuration}
        fps={fps}
        playhead={playhead}
        selectedClipId={selectedClipId}
        zoom={zoom}
        beatMarkers={beatMarkers}
        onSeek={seek}
        onSelectClip={setSelectedClipId}
        onZoomChange={setZoom}
      />

      <AutoEditModal open={autoEditOpen} onClose={() => setAutoEditOpen(false)} />
    </div>
  );
}
