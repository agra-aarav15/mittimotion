import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/jetbrains-mono';
import './design/tokens.css';
import './design/base.css';
import App from './app/App';
import { useEditorStore } from './core/store';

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
