import React from 'react';
import { createRoot } from 'react-dom/client';
import './design/fonts.css';
import './design/tokens.css';
import './design/base.css';
import App from './app/App';
// Loaded after App so it layers on top of every component stylesheet.
import './design/surfaces.css';
// Motion layer: durations, stagger and entrance curves. Loaded last so its
// transitions win over the static component sheets.
import './design/motion.css';
// Studio Editing Bay layer: typography, press/ease motion and screen polish.
import './design/studio-bay.css';
import { useEditorStore } from './core/store';
import { platform } from './platform';
import { setAiPlatform, toAiPlatform } from './ai/platform';
import { setMediaHandleResolver } from './media/source';
import { installMcpRendererBridge } from './ai/agent/mcpBridge';

// Inject the platform-backed media handle resolver (resolves local paths in Electron & Web)
setMediaHandleResolver(platform);

// The AI layer talks to the same bridge: OS secret storage, CORS-free HTTP and —
// on desktop — the local-CLI spawn capability. Without this line every provider
// key would fall back to browser storage and CLI providers could never run.
setAiPlatform(toAiPlatform(platform));

// Desktop only: answer the built-in MCP server's tool calls. External agents
// (Claude Code, Codex, Antigravity) then edit this window's live project through
// the same validated, undoable command layer the UI uses. A no-op on Web/Android
// where `window.mitti` does not exist.
installMcpRendererBridge();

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
