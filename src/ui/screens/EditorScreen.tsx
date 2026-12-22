import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Ratio } from '@/ui/frames';
import {
  type UiAsset,
  type UiClip,
  type UiTrack,
} from '@/ui/mock';
import { EditorTopBar, type EditorAspect } from '@/ui/editor/EditorTopBar';
import { EditorRail } from '@/ui/editor/EditorRail';
import {
  EditorLeftPanel,
  LIBRARY_TABS,
  resolvePanelId,
  type AnyEditorPanelId,
  type EditorPanelId,
} from '@/ui/editor/EditorLeftPanel';
import { PreviewStage, type PreviewQuality } from '@/ui/editor/PreviewStage';
import { IconEqualizer } from '@/ui/icons';
import { Inspector } from '@/ui/editor/Inspector';
import { Timeline } from '@/ui/editor/Timeline';
import { AutoEditModal } from '@/ui/editor/AutoEditModal';
import { AutoCutModal } from '@/ui/editor/AutoCutModal';
import { ExportModal } from '@/ui/editor/ExportModal';
import { VersionHistoryModal } from '@/ui/editor/VersionHistoryModal';
import { SettingsModal } from '@/ui/editor/SettingsModal';
import { CommandPalette, useEditorCommands } from '@/ui/editor/CommandPalette';
import { useAudioPreview } from '@/ui/editor/useAudioPreview';
import { useEditorShortcuts } from '@/ui/editor/useEditorShortcuts';
import { pickAndImportMedia } from '@/ui/media/pickAndImport';
import { useToast } from '@/ui/primitives';
import { useEditorStore } from '@/core/store';
import { projectDuration } from '@/core/project';
import { computeClipKeyframeFractions, sliceClipPeaks } from '@/core/timelineVisuals';
import '@/ui/editor/editor.css';

/**
 * Cross-screen intent pushed down by the shell (native menu, global palette or
 * navigation). The nonce makes a repeated request for the same intent fire
 * again; the editor reports back through `onIntentHandled`.
 */
export type EditorIntentKind =
  | 'ai-director'
  | 'auto-edit'
  | 'autocut'
  | 'vibe'
  | 'export'
  | 'history'
  | 'settings'
  | 'captions'
  | 'motion'
  | 'import'
  /** @deprecated legacy spelling of 'auto-edit'; still accepted. */
  | 'autoedit';

export interface EditorIntent {
  kind: EditorIntentKind;
  nonce: number;
  /** Optional free-text prompt carried by an `ai-director` intent. */
  prompt?: string;
}

export interface EditorScreenProps {
  projectName?: string;
  aspectLabel?: string;
  ratio?: Ratio;
  resolution?: string;
  fps?: number;
  durationSec?: number;
  onBackToLibrary?: () => void;
  /**
   * @deprecated v3 keeps export/settings/import/motion/captions inside the
   * editor. Accepted from v2 hosts but intentionally never called, so the host
   * can no longer tear the workspace down; the in-editor surface opens instead.
   */
  onOpenExport?: () => void;
  /** @deprecated see `onOpenExport`. */
  onOpenSettings?: () => void;
  /** @deprecated see `onOpenExport`. */
  onOpenMotionStudio?: () => void;
  /** @deprecated see `onOpenExport`. */
  onOpenCaptions?: () => void;
  onSave?: () => void;
  onCommandPalette?: () => void;
  /** Intent requested by the shell (native menu / global palette). */
  intent?: EditorIntent | null;
  /** Called once an inbound intent has been applied. */
  onIntentHandled?: () => void;
}

/** Every aspect the top bar can switch to, with its real render dimensions. */
const ASPECT_SIZES: Record<EditorAspect, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
};

/** Default on-timeline length for a still, matching `store.addMediaClip`. */
const IMAGE_CLIP_SECONDS = 5;

/**
 * Editor workspace: rail + panel, program monitor + transport, inspector, and a
 * full-width timeline. Editing state lives in the core store; the transport runs
 * on the real PlaybackClock with the WebAudio engine, and the monitor renders
 * through the deterministic compositor.
 *
 * Every surface a user reaches from here — export, settings, import, the AI
 * Director, the dock panels — opens *inside* this workspace. Nothing routes to a
 * full-screen detour that would throw away the playhead and the undo stack.
 */
export default function EditorScreen({
  projectName = 'Untitled',
  aspectLabel = 'Landscape 16:9',
  ratio = '16:9',
  resolution = '1920 × 1080',
  fps = 30,
  durationSec = 0,
  onBackToLibrary,
  onSave,
  onCommandPalette,
  intent,
  onIntentHandled,
}: EditorScreenProps) {
  const storeProject = useEditorStore((s) => s.project);
  const addMediaClip = useEditorStore((s) => s.addMediaClip);
  const addMedia = useEditorStore((s) => s.addMedia);
  const setProjectNameStore = useEditorStore((s) => s.setProjectName);
  const setProjectSettingsStore = useEditorStore((s) => s.setProjectSettings);
  const dirty = useEditorStore((s) => s.dirty);
  const { toast } = useToast();

  const [panel, setPanel] = useState<AnyEditorPanelId>('media');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [autoEditOpen, setAutoEditOpen] = useState(false);
  const [autoCutOpen, setAutoCutOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string | undefined>(undefined);
  const [showGuides, setShowGuides] = useState(false);
  const [quality, setQuality] = useState<PreviewQuality>('Full');
  const [zoom, setZoom] = useState(14);
  // Bumped to ask the timeline to re-fit its zoom (Fit button / Shift+Z).
  const [fitNonce, setFitNonce] = useState(0);
  // Bumped when provider settings are saved/closed so the AI Director re-reads
  // readiness without a reload.
  const [aiRefreshKey, setAiRefreshKey] = useState(0);
  // A prompt handed in from Home or an intent; a fresh nonce re-applies a repeat.
  const [aiPrompt, setAiPrompt] = useState<{ text: string; nonce: number } | null>(null);

  // Inside AppShell the global Ctrl/Cmd+K binding owns the palette; standalone
  // (dev preview / a bare mount) the local palette is the fallback.
  const openPalette = onCommandPalette ?? (() => setPaletteOpen(true));

  /** Open a dock workspace and make sure the drawer is showing it. */
  const showPanel = useCallback((id: AnyEditorPanelId) => {
    setPanel(id);
    setDrawerOpen(true);
  }, []);

  function handleRailSelect(id: EditorPanelId) {
    // A legacy `active` id (e.g. 'captions') still belongs to `text`; the rail
    // reports the owning workspace, so compare against the resolved primary.
    if (id === resolvePanelId(panel).primary) {
      setDrawerOpen((open) => !open);
      return;
    }
    setPanel(id);
    setDrawerOpen(true);
  }

  /** Ctrl/Cmd+J and the top bar: collapse the AI Director if showing, else open it. */
  const toggleAiDirector = useCallback(() => {
    if (resolvePanelId(panel).primary === 'ai') {
      setDrawerOpen((open) => !open);
      return;
    }
    setPanel('ai');
    setDrawerOpen(true);
  }, [panel]);

  /* --------------------------- phone / tablet layout ---------------------------
   * At <=960px the 64px rail is replaced by a bottom dock (see .eddock in
   * dock.css) and the drawer + inspector open as overlay sheets instead of grid
   * columns. On desktop `isMobile` is false and nothing below changes anything:
   * the same rail, drawer and inspector stay in the same grid columns.
   * -------------------------------------------------------------------------- */
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 960px)').matches,
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetKind, setSheetKind] = useState<'panel' | 'inspector'>('panel');

  useEffect(() => {
    const query = window.matchMedia('(max-width: 960px)');
    const onChange = () => setIsMobile(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // A sheet only exists on the phone layout; widening the window closes it so
  // the desktop grid is never left with an invisible overlay flag on.
  useEffect(() => {
    if (!isMobile) setSheetOpen(false);
  }, [isMobile]);

  /** Bottom-dock tab: opens that workspace as a sheet; re-tapping closes it. */
  function handleDockSelect(id: EditorPanelId) {
    if (sheetOpen && sheetKind === 'panel' && resolvePanelId(panel).primary === id) {
      setSheetOpen(false);
      return;
    }
    setPanel(id);
    setSheetKind('panel');
    setSheetOpen(true);
  }

  /** The inspector is only offered while a clip is selected (it needs one). */
  function handleDockInspector() {
    if (sheetOpen && sheetKind === 'inspector') {
      setSheetOpen(false);
      return;
    }
    setSheetKind('inspector');
    setSheetOpen(true);
  }

  function closeSheet() {
    setSheetOpen(false);
  }

  /**
   * Real import: OS picker -> media engine -> project bin -> timeline at the
   * playhead. Partial failures are reported honestly instead of silently
   * dropping files.
   */
  const handleImport = useCallback(async () => {
    const result = await pickAndImportMedia();
    if (result.imported.length === 0) {
      const failure = result.failed[0];
      if (failure) toast({ message: failure.message, tone: 'danger' });
      return;
    }

    addMedia(result.imported);

    const state = useEditorStore.getState();
    let cursor = Math.max(0, state.playback.time);
    for (const asset of result.imported) {
      if (!state.addMediaClip(asset.id, cursor)) continue;
      cursor += asset.kind === 'image' ? IMAGE_CLIP_SECONDS : Math.max(0.1, asset.duration);
    }

    const failure = result.failed[0];
    if (failure) {
      toast({
        message: `Imported ${result.imported.length}, ${result.failed.length} failed — ${failure.message}`,
        tone: 'danger',
      });
    } else {
      toast({
        message: `Imported ${result.imported.length} file${result.imported.length === 1 ? '' : 's'} at the playhead.`,
        tone: 'success',
      });
    }
  }, [addMedia, toast]);

  // Derive dynamic aspect ratio & label from the loaded project settings
  const effectiveRatio: Ratio = useMemo(() => {
    if (storeProject?.settings) {
      const { width, height } = storeProject.settings;
      if (width === 1920 && height === 1080) return '16:9';
      if (width === 1080 && height === 1920) return '9:16';
      if (width === 1080 && height === 1080) return '1:1';
      if (width === 1080 && height === 1350) return '4:5';
      const r = width / height;
      if (Math.abs(r - 16 / 9) < 0.05) return '16:9';
      if (Math.abs(r - 9 / 16) < 0.05) return '9:16';
      if (Math.abs(r - 1) < 0.05) return '1:1';
      if (Math.abs(r - 4 / 5) < 0.05) return '4:5';
    }
    return ratio;
  }, [storeProject?.settings, ratio]);

  const effectiveResolution = useMemo(() => {
    if (storeProject?.settings) {
      return `${storeProject.settings.width} × ${storeProject.settings.height}`;
    }
    return resolution;
  }, [storeProject?.settings, resolution]);

  const effectiveAspectLabel = useMemo(() => {
    if (effectiveRatio === '16:9') return 'Landscape 16:9';
    if (effectiveRatio === '9:16') return 'Vertical 9:16';
    if (effectiveRatio === '1:1') return 'Square 1:1';
    if (effectiveRatio === '4:5') return 'Portrait 4:5';
    return aspectLabel;
  }, [effectiveRatio, aspectLabel]);

  // Synchronize with store project when populated by the Auto-Editor or manual editing
  const activeClips: UiClip[] = useMemo(() => {
    if (storeProject) {
      return storeProject.clips.map((c) => {
        // Real waveform + real keyframe positions, sliced from the source asset.
        const asset = storeProject.media.find((m) => m.id === c.mediaId);
        return {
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
          peaks: sliceClipPeaks(c, asset, 64),
          keyframeFractions: computeClipKeyframeFractions(c),
          thumbnailUrl: asset?.thumbnailDataUrl,
        };
      });
    }
    return [];
  }, [storeProject]);

  // Real media bin: imported assets.
  const activeAssets: UiAsset[] = useMemo(() => {
    if (storeProject) {
      return storeProject.media.map((m, index) => ({
        id: m.id,
        name: m.fileName || m.name,
        kind: m.kind,
        durationSec: m.duration,
        width: m.width,
        height: m.height,
        fps: m.fps,
        hasAudio: m.hasAudio,
        thumbnailDataUrl: m.thumbnailDataUrl,
        seed: index + 1,
      }));
    }
    return [];
  }, [storeProject]);

  const activeTracks: UiTrack[] = useMemo(() => {
    if (storeProject) {
      return storeProject.tracks.map((t) => ({
        id: t.id,
        kind: t.kind as UiTrack['kind'],
        name: t.name,
        height: t.height,
        muted: t.muted,
        locked: t.locked,
      }));
    }
    return [];
  }, [storeProject]);

  const effectiveDuration = useMemo(() => {
    if (storeProject) {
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
  const clearSelection = useEditorStore((s) => s.clearSelection);
  const [loop, setLoop] = useState(false);
  const { audioReady, audioBlocked, getMeterLevels } = useAudioPreview(storeProject);

  // Ctrl+K opens the palette; its commands act on this workspace's surfaces.
  const paletteCommands = useEditorCommands((target) => {
    if (target === 'autoedit') setAutoEditOpen(true);
    else if (target === 'home') onBackToLibrary?.();
    else if (target === 'export') setExportOpen(true);
    else if (target === 'settings') setSettingsOpen(true);
    else if (target === 'motion') showPanel('motion');
    else if (target === 'captions') showPanel('captions');
    else if (target === 'ai-director') toggleAiDirector();
  });

  useEditorShortcuts({
    onCommandPalette: openPalette,
    // The shell owns Ctrl/Cmd+K whenever it supplies its own handler.
    suppressCommandPalette: Boolean(onCommandPalette),
    onSave,
    // Escape is never allowed to tear down the workspace: a modal owns its own
    // Escape, then the drawer collapses, then the selection clears. Leaving the
    // project is an explicit action (the Home button), not a stray key press.
    onEscape: () => {
      if (exportOpen || settingsOpen || autoEditOpen || autoCutOpen) return;
      if (drawerOpen) {
        setDrawerOpen(false);
        return;
      }
      if (selectedClipIds.length > 0) {
        clearSelection();
        return;
      }
      toast({
        message: 'Home (top-left) leaves the project · Ctrl+K opens commands.',
        tone: 'default',
      });
    },
    onToggleAiDirector: toggleAiDirector,
    onFitTimeline: () => setFitNonce((nonce) => nonce + 1),
  });

  // Apply an intent pushed down by the shell. Keyed on the nonce only: the
  // callback identity must not re-open the same surface on every parent render.
  useEffect(() => {
    if (!intent) return;

    // A folded intent replaces whatever surface is open. The shell folds legacy
    // routes into this editor without remounting it, so the previous modal would
    // otherwise stay stacked over the new surface (and over its Escape/focus).
    // Every modal starts closed, then the switch below opens the one this intent
    // is about. React batches these, so re-issuing the same intent through a new
    // nonce re-applies it without flickering the modal it re-opens.
    setAutoEditOpen(false);
    setAutoCutOpen(false);
    setExportOpen(false);
    setHistoryOpen(false);
    setSettingsOpen(false);

    switch (intent.kind) {
      case 'ai-director':
        showPanel('ai');
        // A fresh nonce makes the AI Director re-run with the new prompt.
        setAiPrompt({ text: intent.prompt ?? '', nonce: intent.nonce });
        break;
      case 'auto-edit':
      case 'autoedit':
        setAutoEditOpen(true);
        break;
      case 'autocut':
        setAutoCutOpen(true);
        break;
      case 'vibe':
        showPanel('ai');
        break;
      case 'export':
        setExportOpen(true);
        break;
      case 'history':
        setHistoryOpen(true);
        break;
      case 'settings':
        setSettingsOpen(true);
        break;
      case 'captions':
        // Legacy id: the dock maps it to Text + the Captions sub-pill.
        showPanel('captions');
        break;
      case 'motion':
        showPanel('motion');
        break;
      case 'import':
        void handleImport();
        break;
    }

    onIntentHandled?.();
  }, [intent?.nonce]);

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
    const overlay = storeProject?.clips.find(
      (clip) =>
        clip.kind === 'motion' &&
        clip.motion?.templateId === 'lower-third' &&
        playhead >= clip.start &&
        playhead < clip.start + clip.duration,
    );
    if (!overlay?.motion?.params) return undefined;
    const title = String(overlay.motion.params.title || overlay.motion.params.name || overlay.label || '');
    const subtitle = String(overlay.motion.params.subtitle || overlay.motion.params.role || '');
    return title ? { title, subtitle } : undefined;
  }, [storeProject, playhead]);

  // One-time convenience: auto-select the first clip so the Inspector starts
  // useful. It must never fight an explicit deselect — an empty-lane click
  // (Timeline's clearSelection) and Escape both drop the selection to zero, and
  // a selection-driven effect would instantly re-grab `clips[0]`, making
  // deselection impossible and turning the next Delete into a delete of clip 1.
  const autoSelected = useRef<{ projectId: string | null; done: boolean }>({ projectId: null, done: false });
  useEffect(() => {
    const project = storeProject;
    if (autoSelected.current.projectId !== project.id) {
      // A newly-current project gets exactly one auto-selection. A project that
      // is still empty stays armed: Home loads the blank project first and only
      // then inserts media, so the first clip can arrive after the load.
      autoSelected.current = { projectId: project.id, done: false };
    }
    if (autoSelected.current.done) return;
    const first = project.clips[0];
    if (!first) return;
    autoSelected.current.done = true;
    // Consume the one shot even when something is already selected (a screen
    // switch can carry a selection over); only grab clips[0] when truly empty.
    if (selectedClipIds.length === 0) selectClipStore(first.id);
  }, [storeProject, selectedClipIds.length, selectClipStore]);

  function seek(time: number) {
    seekStore(Math.min(effectiveDuration, Math.max(0, time)));
  }

  function stepFrame(direction: 1 | -1) {
    stepFrameStore(direction);
  }

  function handleRenameProject(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    setProjectNameStore(trimmed);
  }

  function handleAspectChange(aspect: EditorAspect) {
    const size = ASPECT_SIZES[aspect];
    setProjectSettingsStore({ width: size.width, height: size.height });
  }

  // Sheet state rides on the body element so the fixed-position panel/inspector
  // (see editor.css) can be animated open without re-parenting either component.
  const bodyClassName = [
    'ed__body',
    'ed__body--with-rail',
    drawerOpen ? '' : 'ed__body--drawer-closed',
    isMobile && sheetOpen && sheetKind === 'panel' ? 'is-panel-sheet' : '',
    isMobile && sheetOpen && sheetKind === 'inspector' ? 'is-inspector-sheet' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const modalOpen = exportOpen || historyOpen || settingsOpen || autoEditOpen || autoCutOpen;

  return (
    <div className={`ed${modalOpen ? ' is-modal-open' : ''}`.trim()}>
      <EditorTopBar
        projectName={storeProject?.name || projectName}
        aspectLabel={effectiveAspectLabel}
        resolution={effectiveResolution}
        fps={storeProject?.settings?.fps || fps}
        dirty={dirty}
        onBackToLibrary={onBackToLibrary}
        onRenameProject={handleRenameProject}
        onAspectChange={handleAspectChange}
        onOpenExport={() => setExportOpen(true)}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAiDirector={toggleAiDirector}
        onOpenImport={() => void handleImport()}
        onSave={onSave}
        onCommandPalette={openPalette}
      />

      <div className={bodyClassName}>
        {isMobile ? null : <EditorRail active={panel} onSelect={handleRailSelect} />}
        {drawerOpen || (isMobile && sheetOpen) ? (
          <EditorLeftPanel
            active={panel}
            onChange={showPanel}
            assets={activeAssets}
            clips={activeClips}
            selectedAssetId={selectedAssetId}
            playhead={playhead}
            fps={fps}
            beats={beatMarkers}
            onBeats={setBeats}
            onSelectAsset={setSelectedAssetId}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenMotionStudio={() => showPanel('motion')}
            onOpenCaptions={() => showPanel('captions')}
            onOpenAutoEdit={() => setAutoEditOpen(true)}
            onOpenAutoCutStudio={() => setAutoCutOpen(true)}
            aiPrompt={aiPrompt}
            aiRefreshKey={aiRefreshKey}
            onCollapse={() => {
              setSheetOpen(false);
              setDrawerOpen(false);
            }}
          />
        ) : null}
        <div className="edcenter">
          <PreviewStage
            ratio={effectiveRatio}
            resolution={effectiveResolution}
            fps={storeProject?.settings?.fps || fps}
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
            getMeterLevels={getMeterLevels}
            renderWidth={effectiveRatio === '16:9' ? 960 : effectiveRatio === '1:1' ? 720 : effectiveRatio === '4:5' ? 720 : 540}
            renderHeight={effectiveRatio === '16:9' ? 540 : effectiveRatio === '1:1' ? 720 : effectiveRatio === '4:5' ? 900 : 960}
            onTogglePlay={togglePlay}
            onStepFrame={stepFrame}
            onToggleLoop={() => setLoop((value) => !value)}
            onToggleGuides={() => setShowGuides((value) => !value)}
            onQualityChange={setQuality}
            onOpenAiDirector={() => showPanel('ai')}
          />
        </div>
        <Inspector
          clip={selectedRealClip}
          playhead={playhead}
          fps={fps}
          // 'code' is the dock alias for Motion -> Code Studio (see LEGACY_TARGETS),
          // so the Inspector's "Edit in Code Studio" button lands on the real tab.
          onOpenCodeStudio={() => showPanel('code')}
        />
      </div>

      <Timeline
        tracks={activeTracks}
        clips={activeClips}
        durationSec={effectiveDuration}
        fps={fps}
        playhead={playhead}
        selectedClipId={selectedClipId}
        zoom={zoom}
        autoFitKey={`${storeProject?.id ?? 'none'}:${fitNonce}`}
        beatMarkers={beatMarkers}
        onSeek={seek}
        onSelectClip={selectClipStore}
        onZoomChange={setZoom}
        onMoveClip={(clipId, startSec, trackId) => moveClipStore(clipId, startSec, trackId)}
        onTrimClip={(clipId, edge, timeSec) => trimClipStore(clipId, edge, timeSec)}
        onSplitClip={(clipId, atSec) => splitClipStore(clipId, atSec)}
        onAddTrack={() => addTrackStore('video', `Video ${storeProject.tracks.filter((t) => t.kind === 'video').length + 1}`)}
        onTrackFlag={(trackId, key, value) => setTrackStateStore(trackId, { [key]: value })}
        onAddMediaClip={addMediaClip}
      />

      {/* Phones/tablets: the rail's six workspaces become a thumb-reachable
          bottom dock, each opening its panel as an overlay sheet. */}
      {isMobile ? (
        <nav className="eddock" aria-label="Editor workspaces">
          {LIBRARY_TABS.map((item) => {
            const Glyph = item.icon;
            const selected = resolvePanelId(panel).primary === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`eddock__tab ${selected ? 'is-active' : ''}`.trim()}
                aria-pressed={selected}
                title={item.hint}
                onClick={() => handleDockSelect(item.id)}
              >
                <span className="eddock__glyph" aria-hidden="true">
                  <Glyph size={18} />
                </span>
                <span className="eddock__label">{item.label}</span>
              </button>
            );
          })}
          {selectedClipId ? (
            <button
              type="button"
              className={`eddock__tab eddock__tab--inspector ${
                sheetOpen && sheetKind === 'inspector' ? 'is-active' : ''
              }`.trim()}
              aria-pressed={sheetOpen && sheetKind === 'inspector'}
              title="Inspector"
              onClick={handleDockInspector}
            >
              <span className="eddock__glyph" aria-hidden="true">
                <IconEqualizer size={18} />
              </span>
              <span className="eddock__label">Inspector</span>
            </button>
          ) : null}
        </nav>
      ) : null}

      {isMobile && sheetOpen ? (
        <button
          type="button"
          className="edsheet-backdrop is-open"
          aria-label="Close panel"
          onClick={closeSheet}
        />
      ) : null}

      <AutoEditModal
        open={autoEditOpen}
        onClose={() => setAutoEditOpen(false)}
        onBeats={setBeats}
      />

      <AutoCutModal
        open={autoCutOpen}
        onClose={() => setAutoCutOpen(false)}
        onOpenProviders={() => setSettingsOpen(true)}
      />

      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} />

      <VersionHistoryModal open={historyOpen} onClose={() => setHistoryOpen(false)} />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => setAiRefreshKey((key) => key + 1)}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={paletteCommands}
      />
    </div>
  );
}
