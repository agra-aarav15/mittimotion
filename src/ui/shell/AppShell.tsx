import { useCallback, useEffect, useState } from 'react';
import { ToastProvider } from '@/ui/primitives';
import HomeScreen from '@/ui/screens/HomeScreen';
import EditorScreen from '@/ui/screens/EditorScreen';
import { ScreenChrome } from '@/ui/shell/ScreenChrome';
import { EmptyState, Button } from '@/ui/primitives';
import './shell.css';

/**
 * App composition shell. The Lead mounts this from src/app/App.tsx.
 *
 * Owns: screen routing (hash based), the toast provider, and the callbacks
 * between screens. Screens themselves are self-contained and can be mounted
 * directly with props. As new screens land (import, plan review, motion studio,
 * captions, export, settings, onboarding) they are registered here.
 */
export type AppScreen =
  | 'home'
  | 'import'
  | 'editor'
  | 'plan'
  | 'motion'
  | 'captions'
  | 'export'
  | 'settings'
  | 'onboarding';

const SCREENS: AppScreen[] = [
  'home',
  'import',
  'editor',
  'plan',
  'motion',
  'captions',
  'export',
  'settings',
  'onboarding',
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

  return (
    <ToastProvider>
      {screen === 'home' ? (
        <HomeScreen
          platformLabel="local-first · web preview"
          onOpenProject={() => navigate('editor')}
          onCreateProject={() => navigate('import')}
          onOpenImport={() => navigate('import')}
          onOpenSettings={() => navigate('settings')}
        />
      ) : null}

      {screen === 'editor' ? (
        <EditorScreen
          onBackToLibrary={goHome}
          onOpenExport={() => navigate('export')}
          onOpenSettings={() => navigate('settings')}
          onOpenMotionStudio={() => navigate('motion')}
          onOpenCaptions={() => navigate('captions')}
        />
      ) : null}

      {screen !== 'home' && screen !== 'editor' ? (
        <ScreenChrome
          active={screen === 'settings' ? 'settings' : 'none'}
          onOpenLibrary={goHome}
          onOpenSettings={() => navigate('settings')}
          platformLabel="local-first · web preview"
        >
          <div className="shell-placeholder">
            <EmptyState
              kicker={`Screen / ${screen}`}
              title="This room is still being built."
              body="The screen exists in the M1 plan and is being designed next. Home and the editor workspace are ready for review."
              actions={
                <>
                  <Button variant="primary" onClick={() => navigate('editor')}>
                    Open editor
                  </Button>
                  <Button variant="ghost" onClick={goHome}>
                    Back to library
                  </Button>
                </>
              }
              note="Placeholder — not a shipped feature claim"
            />
          </div>
        </ScreenChrome>
      ) : null}
    </ToastProvider>
  );
}
