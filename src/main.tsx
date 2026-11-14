import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/jetbrains-mono';
import './design/tokens.css';
import './design/base.css';
import App from './app/App';
// Loaded after App so it layers on top of every component stylesheet.
import './design/surfaces.css';
import { useEditorStore } from './core/store';
import { platform } from './platform';
import { setAiPlatform, toAiPlatform } from './ai/platform';
import { setMediaHandleResolver } from './media/source';

// Inject the platform-backed media handle resolver (resolves local paths in Electron & Web)
setMediaHandleResolver(platform);

// The AI layer talks to the same bridge: OS secret storage, CORS-free HTTP and —
// on desktop — the local-CLI spawn capability. Without this line every provider
// key would fall back to browser storage and CLI providers could never run.
setAiPlatform(toAiPlatform(platform));

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');

// Dev-only: inspect the live project from the console while testing.
if (import.meta.env.DEV) {
  (window as unknown as { __EDITOR_STORE__: typeof useEditorStore }).__EDITOR_STORE__ = useEditorStore;
}

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
