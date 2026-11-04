/**
 * Preload bridge. Only exposes a single narrow invoke() function to the renderer.
 * Keep this file CommonJS: sandboxed preloads are loaded as CJS.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mitti', {
  platform: process.platform,
  version: process.env.npm_package_version || '0.2.0',
  invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
});
