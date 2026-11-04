/**
 * Dev-only preview harness. Not part of the app bundle: Vite only builds
 * index.html, so this file exists purely so ui-design can render screens in the
 * running dev server before src/app/App.tsx is wired by the Lead.
 *
 * Usage: http://127.0.0.1:<port>/src/ui/dev/preview.html?screen=home
 * Screens: home | editor | import | plan | motion | captions | export | settings | onboarding | mobile
 */
import { StrictMode, useState } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/jetbrains-mono';
import '@/design/tokens.css';
import '@/design/base.css';
import { ToastProvider, Button, Filmstrip, Tag, Tabs, Timecode } from '@/ui/primitives';
import HomeScreen from '@/ui/screens/HomeScreen';
import EditorScreen from '@/ui/screens/EditorScreen';
import AppShell from '@/ui/shell/AppShell';

const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') ?? 'lab';

function Lab() {
  const [tab, setTab] = useState('media');
  return (
    <div style={{ padding: 48, display: 'grid', gap: 28, maxWidth: 900 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
        <h1 className="t-display-2">MittiMotion primitives</h1>
        <Tag tone="outline">lab</Tag>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <Button variant="primary">Start a project</Button>
        <Button variant="secondary">Import media</Button>
        <Button variant="ghost">Cancel</Button>
        <Button variant="danger">Delete</Button>
        <Button variant="dashed">+ Add track</Button>
      </div>
      <Tabs
        ariaLabel="Panel tabs"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'media', label: 'Media', count: 5 },
          { id: 'agent', label: 'Agent' },
          { id: 'motion', label: 'Motion' },
        ]}
      />
      <div style={{ display: 'flex', gap: 24, alignItems: 'center' }}>
        <Timecode seconds={72.4} fps={30} />
        <Timecode seconds={3725} fps={30} dim />
        <Tag tone="success">verified</Tag>
        <Tag tone="warning">needs key</Tag>
        <Tag tone="danger">error</Tag>
      </div>
      <Filmstrip seed={3} frames={8} height={64} />
    </div>
  );
}

const roots: Record<string, () => ReactElement> = {
  lab: () => <Lab />,
  home: () => <HomeScreen platformLabel="web preview" />,
  editor: () => <EditorScreen />,
  app: () => <AppShell initialScreen="home" />,
};

const Root = roots[screen] ?? Lab;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <Root />
    </ToastProvider>
  </StrictMode>,
);
