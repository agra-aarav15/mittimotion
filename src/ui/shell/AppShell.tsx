import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ToastProvider, useToast } from '@/ui/primitives';
import HomeScreen, { type StartProjectOptions } from '@/ui/screens/HomeScreen';
import IntroScreen from '@/ui/screens/IntroScreen';
import CaptionsScreen from '@/ui/screens/CaptionsScreen';
import ReferenceRemixScreen from '@/ui/screens/ReferenceRemixScreen';
import EditorScreen, { type EditorIntent, type EditorIntentKind } from '@/ui/screens/EditorScreen';
import { CommandPalette, type PaletteCommand } from '@/ui/editor/CommandPalette';
import SettingsModal from '@/ui/editor/SettingsModal';
import { useEditorStore } from '@/core/store';
import { loadAutosave, openProjectFile, saveProjectAs } from '@/core/persist';
import { persistLiveProject } from '@/core/persistLive';
import {
  createProject as createProjectInLibrary,
  getProject,
  saveProjectToLibrary,
} from '@/core/library';
import { currentShell, platform } from '@/platform';
import { hydrateProjectMedia } from '@/media/blobStore';
import './shell.css';

/**
 * App composition shell. The Lead mounts this from src/app/App.tsx.
 *
 * Owns: screen routing (hash based), the toast provider, the global command
 * palette + Ctrl/Cmd+K binding, native menu actions, and the callbacks between
 * screens.
 *
 * Exactly two places are real: `#/home` (the Studio Launcher) and `#/editor`
 * (the one workspace). The five legacy ids below still exist as *targets*, but
 * every one of them folds into the editor as an intent — an in-editor modal or
 * dock panel — so nothing ever leaves the workspace for a full-screen detour.
 */
export type AppScreen =
  | 'intro'
  | 'home'
  | 'import'
  | 'editor'
  | 'motion'
  | 'remix'
  | 'captions'
  | 'history'
  | 'export'
  | 'settings';

const SCREENS: AppScreen[] = [
  'intro',
  'home',
  'import',
  'editor',
  'motion',
  'remix',
  'captions',
  'history',
  'export',
  'settings',
];

/** Targets that fold into the editor as an intent (panel, modal or action). */
const EDITOR_PANELS: ReadonlyArray<
  Extract<AppScreen, 'import' | 'export' | 'history' | 'settings'>
> = ['import', 'export', 'history', 'settings'];

function readScreenFromHash(): AppScreen {
  if (typeof window === 'undefined') return 'intro';
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return (SCREENS as string[]).includes(raw) ? (raw as AppScreen) : 'intro';
}

function hashFor(screen: AppScreen): string {
  return `#/${screen}`;
}

/** True when the store has a project to land intents in. */
function ensureProject(): void {
  const store = useEditorStore.getState();
  // Defensive: a store that somehow holds no project still gets a real
  // workspace, so an intent is never dropped on the floor.
  if (!store.project) store.newProject();
}

/** Honest runtime label: which shell this really is, not a marketing claim. */
function shellLabel(): string {
  const shell = currentShell();
  if (shell === 'electron') {
    const os = platform.info.os;
    return `Local-first · ${os === 'windows' ? 'Windows' : os === 'linux' ? 'Linux' : 'Desktop'} app`;
  }
  if (shell === 'capacitor') return 'Local-first · Android';
  return 'Local-first · Browser mode';
}

/** Human project name for a new frame, so the library never shows a blank title. */
function projectNameFor(aspectId: StartProjectOptions['aspectId']): string {
  switch (aspectId) {
    case 'landscape':
      return 'Untitled 16:9';
    case 'square':
      return 'Untitled 1:1';
    case 'portrait':
      return 'Untitled 4:5';
    default:
      return 'Untitled 9:16';
  }
}

export interface AppShellProps {
  initialScreen?: AppScreen;
}

export default function AppShell({ initialScreen }: AppShellProps) {
  return (
    <ToastProvider>
      <ShellRoutes initialScreen={initialScreen} />
    </ToastProvider>
  );
}

/** The routed screens, inside the toast provider so shell callbacks can toast. */
function ShellRoutes({ initialScreen }: { initialScreen?: AppScreen }) {
  const { toast } = useToast();
  const [screen, setScreen] = useState<AppScreen>(initialScreen ?? readScreenFromHash());
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** Settings open over the launcher: #/home stays the location, no navigation. */
  const [homeSettingsOpen, setHomeSettingsOpen] = useState(false);
  /** Set by the palette / home / native menu, consumed and cleared by EditorScreen. */
  const [pendingIntent, setPendingIntent] = useState<EditorIntent | null>(null);

  const navigate = useCallback((next: AppScreen) => {
    setScreen(next);
    if (window.location.hash !== hashFor(next)) {
      window.history.replaceState(null, '', hashFor(next));
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const next = readScreenFromHash();
      // Leaving the workspace for the launcher must never race the 800ms
      // debounce: flush the live project before Home reads the library.
      if (next === 'home') persistLiveProject();
      setScreen(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  /** Back to projects always flushes first, so Recent shows what was just edited. */
  const goHome = useCallback(() => {
    persistLiveProject();
    navigate('home');
  }, [navigate]);

  const project = useEditorStore((s) => s.project);
  const dirty = useEditorStore((s) => s.dirty);
  const platformLabel = useMemo(() => shellLabel(), []);

  // First run: restore a real autosave when there is one. Otherwise the store's
  // clean empty Untitled project is the honest starting point — nothing is
  // fabricated to look like work the user never did.
  const bootstrapped = useRef(false);
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    const state = useEditorStore.getState();
    if (state.project.clips.length > 0 || state.project.media.length > 0) return;
    const saved = loadAutosave();
    if (!saved) return;
    // Browser mode: re-attach imported bytes stored in IndexedDB before the
    // project lands in the store, so preview and export work after a reload.
    void hydrateProjectMedia(saved).then((hydrated) => {
      useEditorStore.getState().loadProject(hydrated);
    });
  }, []);

  const handleSave = useCallback(async () => {
    const state = useEditorStore.getState();
    saveProjectToLibrary(state.project);
    const res = await saveProjectAs(state.project);
    if (res.ok || res.message === 'Save cancelled.') state.markSaved(Date.now());
    return res;
  }, []);

  /** Load a library project into the store and land in the editor. */
  const openProject = useCallback(
    (id: string) => {
      const saved = getProject(id);
      if (!saved) {
        toast({ message: 'That project is no longer in the library.', tone: 'danger' });
        return;
      }
      void hydrateProjectMedia(saved).then((hydrated) => {
        const loaded = useEditorStore.getState().loadProject(hydrated);
        if (!loaded.ok) {
          toast({ message: loaded.issues.join('; '), tone: 'danger' });
          return;
        }
        navigate('editor');
      });
    },
    [navigate, toast],
  );

  /**
   * Create a studio project for `options.aspectId`, load it, land in the editor,
   * and — when the user wrote a brief or explicitly asked for the Director — hand
   * the editor an `ai-director` intent. Home inserts the imported media right
   * after this call so the timeline and monitor show real footage immediately.
   */
  const startProject = useCallback(
    (options: StartProjectOptions) => {
      const created = createProjectInLibrary(projectNameFor(options.aspectId), options.aspectId);
      saveProjectToLibrary(created);
      useEditorStore.getState().loadProject(created);
      navigate('editor');
      const brief = options.prompt?.trim() ?? '';
      // An empty brief only opens the drawer: the panel bails out before it
      // generates, so nothing runs behind the user's back.
      if (brief.length > 0 || options.openAiDirector === true) {
        setPendingIntent({ kind: 'ai-director', prompt: brief, nonce: Date.now() });
      }
    },
    [navigate],
  );

  /** Load a blank frame without leaving Home's promise of an empty timeline. */
  const createBlankProject = useCallback(
    (aspectId: string) => {
      startProject({ aspectId: aspectId as StartProjectOptions['aspectId'] });
    },
    [startProject],
  );

  // Open a .mitti.json from disk. On any failure the message explains why and
  // the current project stays loaded — we never navigate on a bad open.
  const handleOpenProjectFile = useCallback(async () => {
    const result = await openProjectFile();
    if (!result.project) {
      if (result.message && result.message !== 'Open cancelled.') {
        toast({ message: result.message, tone: 'danger' });
      }
      return;
    }
    const hydrated = await hydrateProjectMedia(result.project);
    const loaded = useEditorStore.getState().loadProject(hydrated);
    if (!loaded.ok) {
      toast({ message: loaded.issues.join('; '), tone: 'danger' });
      return;
    }
    saveProjectToLibrary(useEditorStore.getState().project);
    navigate('editor');
  }, [navigate, toast]);

  /**
   * Ask the editor for a panel/modal. The prompt rides along for `ai-director`.
   * Returns true when the editor is (or will be) the screen that handles it.
   */
  const requestIntent = useCallback(
    (kind: EditorIntentKind, prompt?: string) => {
      setPendingIntent({ kind, nonce: Date.now(), ...(prompt ? { prompt } : {}) });
      navigate('editor');
    },
    [navigate],
  );

  /**
   * A secondary target is never a place: it always travels into the editor as an
   * intent, where the matching modal or dock panel opens over the workspace.
   */
  const goSecondary = useCallback(
    (target: (typeof EDITOR_PANELS)[number]) => requestIntent(target),
    [requestIntent],
  );

  // A direct hash (or a back/forward into one) folds into the editor as the
  // matching intent — unconditionally, including a blank project.
  useEffect(() => {
    if (!EDITOR_PANELS.includes(screen as (typeof EDITOR_PANELS)[number])) return;
    const kind = screen as EditorIntentKind;
    ensureProject();
    setPendingIntent({ kind, nonce: Date.now() });
    setScreen('editor');
    if (window.location.hash !== hashFor('editor')) {
      window.history.replaceState(null, '', hashFor('editor'));
    }
  }, [screen, project]);

  // Autosave the live project so a refresh never loses work — but never seed the
  // library with an untouched empty project: a clean first launch must stay
  // clean, not gain a phantom "Untitled" entry nobody asked for.
  useEffect(() => {
    const id = window.setTimeout(() => {
      persistLiveProject();
    }, 800);
    return () => window.clearTimeout(id);
  }, [project]);

  // Arriving on the launcher is a hard flush point: whatever the editor holds
  // when Home mounts is what Home's Recent grid must show.
  useEffect(() => {
    if (screen === 'home') persistLiveProject();
  }, [screen]);

  // A closed tab or a killed window must not swallow the last edit either.
  useEffect(() => {
    const flush = () => persistLiveProject();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, []);

  // The Electron titlebar / close guard reads this flag.
  useEffect(() => {
    platform.setDirty?.(dirty);
  }, [dirty]);

  // One global Ctrl/Cmd+K binding for the whole shell. EditorScreen keeps its
  // own palette only as a standalone-mount fallback (it receives this handler).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Native menu actions from electron/main.mjs ('app:menu') plus the aliases
  // the menu wiring may emit. Every action calls a real handler.
  useEffect(() => {
    if (typeof platform.onMenuAction !== 'function') return;
    return platform.onMenuAction((action) => {
      const store = useEditorStore.getState();
      switch (action) {
        case 'file:open':
        case 'open-project':
          void handleOpenProjectFile();
          break;
        case 'file:import':
        case 'import-media':
          goSecondary('import');
          break;
        case 'file:save':
        case 'file:save-as':
        case 'save-project':
          void handleSave();
          break;
        case 'file:export':
        case 'export':
          goSecondary('export');
          break;
        case 'file:new':
        case 'new-project':
          createBlankProject('landscape');
          break;
        case 'app:settings':
        case 'settings':
          goSecondary('settings');
          break;
        case 'edit:undo':
        case 'undo':
          store.undo();
          break;
        case 'edit:redo':
        case 'redo':
          store.redo();
          break;
        default:
          break;
      }
    });
  }, [createBlankProject, goSecondary, handleOpenProjectFile, handleSave]);

  const commands: PaletteCommand[] = useMemo(
    () => [
      // ---- Navigate ----
      { id: 'nav-intro', label: 'Go to Studio intro', group: 'Navigate', run: () => navigate('intro') },
      { id: 'nav-home', label: 'Go to Projects / Home', group: 'Navigate', run: () => navigate('home') },
      { id: 'nav-import', label: 'Import footage', group: 'Navigate', run: () => goSecondary('import') },
      { id: 'nav-editor', label: 'Go to Editor', group: 'Navigate', run: () => navigate('editor') },
      { id: 'nav-motion', label: 'Go to Reference remix', group: 'Navigate', run: () => navigate('motion') },
      { id: 'nav-captions', label: 'Go to Captions', group: 'Navigate', run: () => navigate('captions') },
      { id: 'nav-history', label: 'Open Version history', group: 'Navigate', run: () => goSecondary('history') },
      { id: 'nav-export', label: 'Render video', group: 'Navigate', run: () => goSecondary('export') },
      { id: 'nav-settings', label: 'Open Settings', group: 'Navigate', run: () => goSecondary('settings') },

      // ---- Project ----
      { id: 'prj-save', label: 'Save project', hint: 'Ctrl S', group: 'Project', run: () => void handleSave() },
      {
        id: 'prj-open-file',
        label: 'Open .mitti.json project file',
        hint: 'Ctrl O',
        group: 'Project',
        run: () => void handleOpenProjectFile(),
      },
      {
        id: 'prj-new-landscape',
        label: 'New 16:9 Landscape project',
        group: 'Project',
        run: () => createBlankProject('landscape'),
      },
      {
        id: 'prj-new-vertical',
        label: 'New 9:16 Vertical project',
        group: 'Project',
        run: () => createBlankProject('vertical'),
      },

      // ---- Editor ----
      {
        id: 'ed-play',
        label: 'Play / Pause',
        hint: 'Space',
        group: 'Editor',
        run: () => useEditorStore.getState().togglePlay(),
      },
      {
        id: 'ed-split',
        label: 'Split at playhead',
        hint: 'S',
        group: 'Editor',
        run: () => useEditorStore.getState().splitAtPlayhead(),
      },
      { id: 'ed-undo', label: 'Undo', hint: 'Ctrl Z', group: 'Editor', run: () => useEditorStore.getState().undo() },
      {
        id: 'ed-redo',
        label: 'Redo',
        hint: 'Ctrl Shift Z',
        group: 'Editor',
        run: () => useEditorStore.getState().redo(),
      },
      { id: 'ed-director', label: 'AI Director', group: 'Editor', run: () => requestIntent('ai-director') },
      { id: 'ed-autoedit', label: 'Open Auto Edit', group: 'Editor', run: () => requestIntent('auto-edit') },
      { id: 'ed-autocut', label: 'Open AutoCut', group: 'Editor', run: () => requestIntent('autocut') },
      { id: 'ed-vibe', label: 'Apply Vibe', group: 'Editor', run: () => requestIntent('vibe') },
    ],
    [createBlankProject, goSecondary, handleOpenProjectFile, handleSave, navigate, requestIntent],
  );

  const openPalette = useCallback(() => setPaletteOpen(true), []);

  return (
    <>
      {screen === 'intro' ? (
        <IntroScreen
          onStartProject={startProject}
        />
      ) : screen === 'home' ? (
        <HomeScreen
          platformLabel={platformLabel}
          onStartProject={startProject}
          onOpenProject={openProject}
          onCreateProject={createBlankProject}
          onOpenSettings={() => setHomeSettingsOpen(true)}
          onCommandPalette={openPalette}
          onOpenProjectFile={handleOpenProjectFile}
        />
      ) : screen === 'captions' ? (
        <CaptionsScreen
          onBackToEditor={() => navigate('editor')}
          onRender={() => requestIntent('export')}
          onOpenSettings={() => requestIntent('settings')}
        />
      ) : screen === 'motion' || screen === 'remix' ? (
        <ReferenceRemixScreen
          onBackToEditor={() => navigate('editor')}
          onOpenMotionStudio={() => requestIntent('motion')}
          onRender={() => requestIntent('export')}
        />
      ) : (
        <EditorScreen
          onBackToLibrary={goHome}
          onOpenExport={() => requestIntent('export')}
          onOpenSettings={() => requestIntent('settings')}
          onOpenMotionStudio={() => navigate('motion')}
          onOpenCaptions={() => navigate('captions')}
          onSave={handleSave}
          onCommandPalette={openPalette}
          intent={pendingIntent}
          onIntentHandled={() => setPendingIntent(null)}
        />
      )}

      {/* Settings opens over the launcher; #/home stays the location. */}
      {screen === 'home' ? (
        <SettingsModal open={homeSettingsOpen} onClose={() => setHomeSettingsOpen(false)} />
      ) : null}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
    </>
  );
}