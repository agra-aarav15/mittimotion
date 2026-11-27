/**
 * Preload bridge. Exposes a narrow, explicit surface to the renderer:
 *   window.mitti.invoke(channel, payload)            -> ipcRenderer.invoke
 *   window.mitti.invokeStream(channel, payload, cb)  -> invoke + event chunks (SSE)
 *   window.mitti.on(channel, handler) -> unsubscribe  -> menu/app events
 *
 * Keep this file CommonJS: sandboxed preloads are loaded as CJS.
 * No Node APIs are exposed; contextIsolation stays on.
 */
const { contextBridge, ipcRenderer } = require('electron');

let info = { platform: process.platform, version: '0.3.1', userData: '', autosaveDir: '', isPackaged: false };
try {
  const synced = ipcRenderer.sendSync('platform:info-sync');
  if (synced && typeof synced === 'object') info = synced;
} catch {
  /* keep fallbacks if the main process was not ready */
}

let streamCounter = 0;

/**
 * Invokes an IPC channel that streams intermediate messages in addition to its final
 * result. `onEvent` receives `{ kind: 'meta'|'chunk'|'error', ... }` messages carrying
 * the same generated stream id; the returned promise resolves with the handler result.
 */
function invokeStream(channel, payload, onEvent) {
  streamCounter += 1;
  const id = `${channel}-${Date.now()}-${streamCounter}`;
  const eventChannel = `${channel}:event`;
  return new Promise((resolve, reject) => {
    const cleanup = () => ipcRenderer.removeListener(eventChannel, listener);
    const listener = (_event, message) => {
      if (!message || message.id !== id) return;
      if (message.kind === 'meta' || message.kind === 'chunk' || message.kind === 'error') {
        try {
          onEvent(message);
        } catch (error) {
          cleanup();
          reject(error);
          return;
        }
      }
    };
    ipcRenderer.on(eventChannel, listener);
    ipcRenderer
      .invoke(channel, { ...payload, streamId: id })
      .then((result) => {
        cleanup();
        resolve(result);
      })
      .catch((error) => {
        cleanup();
        reject(error);
      });
  });
}

/** Subscribes to shell events (menu actions). Returns an unsubscribe function. */
function on(channel, handler) {
  const listener = (_event, payload) => {
    try {
      handler(payload);
    } catch (error) {
      // Never let a renderer handler crash the preload bridge.
      console.error('[mitti] event handler failed', channel, error);
    }
  };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

/**
 * Media-tool progress: one global channel, filtered by job id so concurrent
 * exports/downloads cannot cross-report. Handler failures stay contained.
 */
function onMediaToolProgress(jobId, handler) {
  const listener = (_event, progress) => {
    if (!progress || typeof progress !== 'object' || progress.jobId !== jobId) return;
    try {
      handler(progress);
    } catch (error) {
      console.error('[mitti] media progress handler failed', error);
    }
  };
  ipcRenderer.on('mediaTools:progress', listener);
  return () => ipcRenderer.removeListener('mediaTools:progress', listener);
}

contextBridge.exposeInMainWorld('mitti', {
  platform: info.platform || process.platform,
  version: info.version || '0.3.1',
  userData: info.userData || '',
  autosaveDir: info.autosaveDir || '',
  isPackaged: Boolean(info.isPackaged),
  invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
  invokeStream,
  on,
  /** Live state of the built-in MCP endpoint (url, tool count, call count). */
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  /**
   * Optional local media binaries (FFmpeg / ffprobe / yt-dlp). The main process
   * resolves the executable; the renderer only names a tool and passes argv.
   */
  mediaTools: {
    status: () => ipcRenderer.invoke('mediaTools:status'),
    probe: () => ipcRenderer.invoke('mediaTools:probe'),
    run: (request) => ipcRenderer.invoke('mediaTools:run', request),
    cancel: (jobId) => ipcRenderer.invoke('mediaTools:cancel', jobId),
    onProgress: onMediaToolProgress,
  },
});
