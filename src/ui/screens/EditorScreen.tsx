import { useEffect, useMemo, useRef, useState } from 'react';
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
import { CommandPalette, useEditorCommands } from '@/ui/editor/CommandPalette';
import { useAudioPreview } from '@/ui/editor/useAudioPreview';
import { useEditorShortcuts } from '@/ui/editor/useEditorShortcuts';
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
  onSave?: () => void;
  onCommandPalette?: () => void;
}

/**
 * Editor workspace: rail + panel, program monitor + transport, inspector, and a
 * full-width timeline. Editing state lives in the core store; the transport runs
 * on the real PlaybackClock with the WebAudio engine, and the monitor renders
 * through the deterministic compositor.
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
  onSave,
  onCommandPalette,
}: EditorScreenProps) {
  const storeProject = useEditorStore((s) => s.project);
  const dirty = useEditorStore((s) => s.dirty);
  const [panel, setPanel] = useState<EditorPanelId>('media');
  const [autoEditOpen, setAutoEditOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState(assets[0]?.id);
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

  // Real media bin: imported assets once the store has any, mocks until then.
  const activeAssets: UiAsset[] = useMemo(() => {
    if (storeProject && storeProject.media.length > 0) {
      return storeProject.media.map((m, index) => ({
        id: m.id,
        name: m.fileName || m.name,
        kind: m.kind,
        durationSec: m.duration,
        width: m.width,
        height: m.height,
        fps: m.fps,
        hasAudio: m.hasAudio,
        seed: index + 1,
      }));
    }
    return assets;
  }, [storeProject, assets]);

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

  // Real beat onsets from the last auto-edit, if it managed to analyse audio.
  const [beats, setBeats] = useState<number[]>([]);
  const beatMarkers = useMemo(
    () => beats.filter((b) => b >= 0 && b < effectiveDuration),
    [beats, effectiveDuration],
  );

  // Transport time lives in the store's PlaybackClock (monotonic, frame-stepped),
  // not in a UI-local rAF loop. The audio engine mirrors it for sound.
  const playhead = useEditorStore((s) => s.playback.time);
  const playing = useEditorStore((s) => s.playback.playing);
  const togglePlay = useEditorStore((s) => s.togglePlay);
  const seekStore = useEditorStore((s) => s.seek);
  const stepFrameStore = useEditorStore((s) => s.stepFrame);
  const selectClipStore = useEditorStore((s) => s.selectClip);
  const moveClipStore = useEditorStore((s) => s.moveClip);
  const trimClipStore = useEditorStore((s) => s.trimClip);
  const splitClipStore = useEditorStore((s) => s.splitClip);
  const addTrackStore = useEditorStore((s) => s.addTrack);
  const setTrackStateStore = useEditorStore((s) => s.setTrackState);
  const selectedClipIds = useEditorStore((s) => s.selection.clipIds);
  const [loop, setLoop] = useState(false);
  const { audioReady, audioBlocked } = useAudioPreview(storeProject);

  // Ctrl+K opens the palette; the palette's own navigation covers screens.
  const paletteCommands = useEditorCommands((target) => {
    if (target === 'autoedit') setAutoEditOpen(true);
    else if (target === 'home') onBackToLibrary?.();
    else if (target === 'export') onOpenExport?.();
    else if (target === 'settings') onOpenSettings?.();
    else if (target === 'motion') onOpenMotionStudio?.();
    else if (target === 'captions') onOpenCaptions?.();
  });

  useEditorShortcuts({
    onCommandPalette: () => setPaletteOpen(true),
    onSave,
    onEscape: onBackToLibrary,
  });

  // Loop: when the clock stops at the end and loop is on, restart from zero.
  const prevPlaying = useRef(false);
  useEffect(() => {
    if (prevPlaying.current && !playing && loop && playhead >= effectiveDuration - 0.05) {
      seekStore(0);
      useEditorStore.getState().play();
    }
    prevPlaying.current = playing;
  }, [playing, loop, playhead, effectiveDuration, seekStore]);

  const selectedClipId = selectedClipIds[0];
  const selectedClip = activeClips.find((clip) => clip.id === selectedClipId);
  const selectedRealClip = storeProject.clips.find((c) => c.id === selectedClipId);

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
    seekStore(Math.min(effectiveDuration, Math.max(0, time)));
  }

  function stepFrame(direction: 1 | -1) {
    stepFrameStore(direction);
  }

  return (
    <div className="ed">
      <EditorTopBar
        projectName={storeProject?.name || projectName}
        aspectLabel={aspectLabel}
        resolution={resolution}
        fps={fps}
        dirty={dirty}
        onBackToLibrary={onBackToLibrary}
        onOpenExport={onOpenExport}
        onOpenAutoEdit={() => setAutoEditOpen(true)}
        onSave={onSave}
        onCommandPalette={() => setPaletteOpen(true)}
      />

      <div className="ed__body">
        <EditorRail
          active={panel}
          onChange={setPanel}
          onOpenSettings={onOpenSettings}
          onOpenHistory={() => seekStore(0)}
        />
        <EditorLeftPanel
          active={panel}
          assets={activeAssets}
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
          project={storeProject}
          audioReady={audioReady}
          audioBlocked={audioBlocked}
          renderWidth={ratio === '16:9' ? 960 : ratio === '1:1' ? 720 : ratio === '4:5' ? 720 : 540}
          renderHeight={ratio === '16:9' ? 540 : ratio === '1:1' ? 720 : ratio === '4:5' ? 900 : 960}
          onTogglePlay={togglePlay}
          onStepFrame={stepFrame}
          onToggleLoop={() => setLoop((value) => !value)}
          onToggleGuides={() => setShowGuides((value) => !value)}
          onQualityChange={setQuality}
        />
        <Inspector clip={selectedRealClip} playhead={playhead} fps={fps} />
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
        onSelectClip={selectClipStore}
        onZoomChange={setZoom}
        onMoveClip={(clipId, startSec, trackId) => moveClipStore(clipId, startSec, trackId)}
        onTrimClip={(clipId, edge, timeSec) => trimClipStore(clipId, edge, timeSec)}
        onSplitClip={(clipId, atSec) => splitClipStore(clipId, atSec)}
        onAddTrack={() => addTrackStore('video', `Video ${storeProject.tracks.filter((t) => t.kind === 'video').length + 1}`)}
        onTrackFlag={(trackId, key, value) => setTrackStateStore(trackId, { [key]: value })}
      />

      <AutoEditModal
        open={autoEditOpen}
        onClose={() => setAutoEditOpen(false)}
        onBeats={setBeats}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={paletteCommands}
      />
    </div>
  );
}
