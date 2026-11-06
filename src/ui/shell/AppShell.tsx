import { useCallback, useEffect, useRef, useState } from 'react';
import { ToastProvider, useToast } from '@/ui/primitives';
import HomeScreen from '@/ui/screens/HomeScreen';
import EditorScreen from '@/ui/screens/EditorScreen';
import ImportScreen from '@/ui/screens/ImportScreen';
import ExportScreen from '@/ui/screens/ExportScreen';
import SettingsScreen from '@/ui/screens/SettingsScreen';
import MotionScreen from '@/ui/screens/MotionScreen';
import CaptionsScreen from '@/ui/screens/CaptionsScreen';
import { useEditorStore } from '@/core/store';
import { autosaveLocal, loadAutosave, openProjectFile, saveProjectAs } from '@/core/persist';
import { createSampleProject } from '@/core/project';
import {
  createProject as createProjectInLibrary,
  getProject,
  listProjects,
  saveProjectToLibrary,
  type NewProjectAspect,
} from '@/core/library';
import './shell.css';

/**
 * App composition shell. The Lead mounts this from src/app/App.tsx.
 *
 * Owns: screen routing (hash based), the toast provider, and the callbacks
 * between screens. Screens themselves are self-contained and can be mounted
 * directly with props. Every AppScreen maps to exactly one real screen —
 * there is no placeholder route: an unknown hash falls back to `home`.
 */
export type AppScreen =
  | 'home'
  | 'import'
  | 'editor'
  | 'motion'
  | 'captions'
  | 'export'
  | 'settings';

const SCREENS: AppScreen[] = [
  'home',
  'import',
  'editor',
  'motion',
  'captions',
  'export',
  'settings',
];

function readScreenFromHash(): AppScreen {
  if (typeof window === 'undefined') return 'home';
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return (SCREENS as string[]).includes(raw) ? (raw as AppScreen) : 'home';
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

  useEffect(() => {
    const onHashChange = () => setScreen(readScreenFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((next: AppScreen) => {
    setScreen(next);
    if (window.location.hash !== `#/${next}`) {
      window.history.replaceState(null, '', `#/${next}`);
    }
  }, []);

  const goHome = useCallback(() => navigate('home'), [navigate]);

  // First run: start from the sample cutting-room project so the editor has
  // something real to play with. A stable id keeps it a single library entry,
  // and an explicit new/open project is never overwritten.
  const bootstrapped = useRef(false);
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    const state = useEditorStore.getState();
    if (state.project.clips.length > 0 || state.project.media.length > 0) return;
    const saved = loadAutosave();
    if (saved) {
      state.loadProject(saved);
      return;
    }
    if (listProjects().length === 0) {
      const sample = { ...createSampleProject('A Week in Prayagraj'), id: 'prj_sample' };
      saveProjectToLibrary(sample);
      state.loadProject(sample);
    }
  }, []);

  const handleSave = useCallback(async () => {
    const state = useEditorStore.getState();
    saveProjectToLibrary(state.project);
    const res = await saveProjectAs(state.project);
    if (res.ok || res.message === 'Save cancelled.') state.markSaved(Date.now());
    return res;
  }, []);

  const createProject = useCallback((aspectId: string) => {
    const project = createProjectInLibrary(
      aspectId === 'landscape' ? 'New landscape' : aspectId === 'square' ? 'New square' : 'New vertical',
      aspectId as NewProjectAspect,
    );
    useEditorStore.getState().loadProject(project);
    navigate('editor');
  }, [navigate]);

  const openProject = useCallback((id: string) => {
    const project = getProject(id);
    if (project) useEditorStore.getState().loadProject(project);
    navigate('editor');
  }, [navigate]);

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
    const loaded = useEditorStore.getState().loadProject(result.project);
    if (!loaded.ok) {
      toast({ message: loaded.issues.join('; '), tone: 'danger' });
      return;
    }
    saveProjectToLibrary(useEditorStore.getState().project);
    navigate('editor');
  }, [navigate, toast]);

  // Autosave the live project so a refresh never loses work.
  const project = useEditorStore((s) => s.project);
  useEffect(() => {
    const id = window.setTimeout(() => {
      autosaveLocal(project);
      saveProjectToLibrary(project);
    }, 800);
    return () => window.clearTimeout(id);
  }, [project]);

  return (
    <>
      {screen === 'home' ? (
        <HomeScreen
          platformLabel="local-first · web preview"
          onOpenProject={openProject}
          onCreateProject={createProject}
          onOpenImport={() => navigate('import')}
          onOpenSettings={() => navigate('settings')}
          onOpenProjectFile={handleOpenProjectFile}
        />
      ) : null}

      {screen === 'import' ? (
        <ImportScreen
          onOpenEditor={() => navigate('editor')}
          onOpenLibrary={goHome}
        />
      ) : null}

      {screen === 'editor' ? (
        <EditorScreen
          onBackToLibrary={goHome}
          onOpenExport={() => navigate('export')}
          onOpenSettings={() => navigate('settings')}
          onOpenMotionStudio={() => navigate('motion')}
          onOpenCaptions={() => navigate('captions')}
          onSave={handleSave}
        />
      ) : null}

      {screen === 'export' ? (
        <ExportScreen
          onBackToEditor={() => navigate('editor')}
          onOpenLibrary={goHome}
          onOpenSettings={() => navigate('settings')}
        />
      ) : null}

      {screen === 'settings' ? (
        <SettingsScreen
          onBackToEditor={() => navigate('editor')}
          onOpenLibrary={goHome}
        />
      ) : null}

      {screen === 'motion' ? (
        <MotionScreen
          onBackToEditor={() => navigate('editor')}
          onOpenLibrary={goHome}
        />
      ) : null}

      {screen === 'captions' ? (
        <CaptionsScreen
          onBackToEditor={() => navigate('editor')}
          onOpenLibrary={goHome}
        />
      ) : null}
    </>
  );
}
