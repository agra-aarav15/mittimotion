/**
 * MittiMotion desktop shell (Electron).
 *
 * Security defaults (do not weaken without a review):
 *   contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
 *   devTools only in development, external links go through shell.openExternal,
 *   renderer <webview> tags are refused, and the preload exposes one narrow invoke().
 *
 * The renderer talks to the OS only through `window.mitti.invoke(channel, payload)`.
 * Channels are registered explicitly below; unknown channels reject.
 *
 * Set MITTI_SMOKE=1 (dev only) to run the automated bridge/protocol smoke suite and exit.
 */
import {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  net,
  protocol,
  safeStorage,
  shell,
} from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;
const DEV_URL = 'http://127.0.0.1:5174';
const APP_ID = 'dev.aarav.mittimotion';
const WEBSITE_URL = 'https://aarav.runs-on.dev';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mitti-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

/** @type {BrowserWindow | null} */
let mainWindow = null;
let isDirty = false;
let forceClose = false;

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function logPath() {
  return path.join(app.getPath('userData'), 'logs', 'main.log');
}

function logLine(level, message) {
  const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
  try {
    fsSync.mkdirSync(path.dirname(logPath()), { recursive: true });
    fsSync.appendFileSync(logPath(), line, 'utf8');
  } catch {
    /* logging must never crash the app */
  }
  if (level === 'error' || level === 'fatal') console.error(line.trimEnd());
}

function fatal(kind, error) {
  const detail = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
  logLine('fatal', `${kind}: ${detail}`);
  try {
    dialog.showErrorBox(
      'MittiMotion — internal error',
      `The main process hit an unexpected error (${kind}).\n\n${detail.slice(0, 1500)}\n\nDetails: ${logPath()}`,
    );
  } catch {
    /* no dialog available (e.g. during shutdown) */
  }
  app.exit(1);
}

process.on('uncaughtException', (error) => fatal('uncaught exception', error));
process.on('unhandledRejection', (reason) => {
  logLine('error', `unhandled rejection: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`);
  try {
    dialog.showErrorBox('MittiMotion — unhandled error', String(reason).slice(0, 1500));
  } catch {
    /* ignore */
  }
});

function autosaveDir() {
  return path.join(app.getPath('userData'), 'autosave');
}

function platformInfo() {
  return {
    platform: process.platform,
    version: app.getVersion(),
    userData: app.getPath('userData'),
    autosaveDir: autosaveDir(),
    isPackaged: app.isPackaged,
  };
}

// ---------------------------------------------------------------------------
// Local media protocol: streams files with byte-range support so <video>
// scrubbing works without reading whole files into memory.
// ---------------------------------------------------------------------------

const MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.flac': 'audio/flac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.json': 'application/json',
  '.txt': 'text/plain',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
};

function mimeForPath(filePath) {
  return MIME_BY_EXT[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/**
 * Canonical media URL. The query-param form survives Chromium URL canonicalisation on
 * every OS; the legacy path form is still accepted for old project files.
 */
function mediaUrlForPath(filePath) {
  return `mitti-media://file/?p=${encodeURIComponent(filePath)}`;
}

function pathForMediaUrl(rawUrl) {
  const url = new URL(rawUrl);
  const fromQuery = url.searchParams.get('p');
  if (fromQuery) return path.normalize(fromQuery);
  let decoded = decodeURIComponent(url.pathname.replace(/^\//, ''));
  // Windows absolute path arrives as "/F:/Projects/..." after scheme parsing.
  if (/^\/[A-Za-z]:[\\/]/.test(decoded)) decoded = decoded.slice(1);
  return path.normalize(decoded);
}

/** Parses a single `bytes=` range; returns null when the header is unsatisfiable/invalid. */
function parseRangeHeader(rangeHeader, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec((rangeHeader || '').trim());
  if (!match) return null;
  const [, startRaw, endRaw] = match;
  if (!startRaw && !endRaw) return null;
  let start;
  let end;
  if (!startRaw) {
    // suffix range: last N bytes
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw ? Math.min(Number(endRaw), size - 1) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start < 0 || start >= size || end < start) return null;
  return { start, end };
}

function streamFileResponse(filePath, stat, request, mime) {
  const size = stat.size;
  const method = (request.method || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...CORS_HEADERS } });
  }

  const rangeHeader = request.headers.get('Range');
  if (method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': mime,
        'Content-Length': String(size),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      },
    });
  }

  if (rangeHeader) {
    const range = parseRangeHeader(rangeHeader, size);
    if (!range) {
      return new Response(null, {
        status: 416,
        headers: { ...CORS_HEADERS, 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' },
      });
    }
    const { start, end } = range;
    const stream = Readable.toWeb(fsSync.createReadStream(filePath, { start, end }));
    return new Response(stream, {
      status: 206,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': mime,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      },
    });
  }

  const stream = Readable.toWeb(fsSync.createReadStream(filePath));
  return new Response(stream, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': mime,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    },
  });
}

function registerMediaProtocol() {
  protocol.handle('mitti-media', async (request) => {
    try {
      const filePath = pathForMediaUrl(request.url);
      if (!filePath || !path.isAbsolute(filePath)) {
        return new Response('mitti-media: absolute file path required', { status: 400, headers: CORS_HEADERS });
      }
      const stat = await fs.stat(filePath).catch(() => null);
      if (!stat || !stat.isFile()) {
        return new Response(`mitti-media: file not found: ${filePath}`, { status: 404, headers: CORS_HEADERS });
      }
      return await streamFileResponse(filePath, stat, request, mimeForPath(filePath));
    } catch (error) {
      logLine('error', `media protocol error for ${request.url}: ${error?.stack || error}`);
      return new Response(`mitti-media: ${error?.message || error}`, { status: 500, headers: CORS_HEADERS });
    }
  });
}

// ---------------------------------------------------------------------------
// Secrets: API keys encrypted with the OS credential store (DPAPI on Windows).
// Never log values; only refs are stored in project files.
// ---------------------------------------------------------------------------

function secretsPath() {
  return path.join(app.getPath('userData'), 'secrets.json');
}

let secretsCache = null;

async function loadSecrets() {
  if (secretsCache) return secretsCache;
  try {
    const raw = await fs.readFile(secretsPath(), 'utf8');
    const decrypted = safeStorage.decryptString(Buffer.from(raw, 'base64'));
    secretsCache = JSON.parse(decrypted);
  } catch {
    secretsCache = {};
  }
  return secretsCache;
}

async function persistSecrets() {
  const data = JSON.stringify(secretsCache || {});
  if (!safeStorage.isEncryptionAvailable()) {
    // Honest failure instead of silently writing plaintext keys to disk.
    throw new Error(
      'OS credential storage is unavailable on this machine; refusing to store API keys unencrypted.',
    );
  }
  const encrypted = safeStorage.encryptString(data).toString('base64');
  await fs.mkdir(path.dirname(secretsPath()), { recursive: true });
  await fs.writeFile(secretsPath(), encrypted, 'utf8');
}

// ---------------------------------------------------------------------------
// Non-secret preferences (JSON file in userData)
// ---------------------------------------------------------------------------

function prefsPath() {
  return path.join(app.getPath('userData'), 'preferences.json');
}

let prefsCache = null;

async function loadPrefs() {
  if (prefsCache) return prefsCache;
  try {
    prefsCache = JSON.parse(await fs.readFile(prefsPath(), 'utf8'));
    if (!prefsCache || typeof prefsCache !== 'object') prefsCache = {};
  } catch {
    prefsCache = {};
  }
  return prefsCache;
}

async function persistPrefs() {
  const file = prefsPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(prefsCache || {}, null, 2), 'utf8');
  await fs.rename(tmp, file);
}

// ---------------------------------------------------------------------------
// HTTP (CORS-free AI calls) + SSE streaming
// ---------------------------------------------------------------------------

/** @type {Map<string, AbortController>} */
const httpControllers = new Map();
/** @type {Map<string, AbortController>} */
const sseControllers = new Map();

function toBuffer(value) {
  if (value == null) return undefined;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  return Buffer.from(JSON.stringify(value), 'utf8');
}

function normalizeHeaders(rawHeaders) {
  /** @type {Record<string, string>} */
  const headers = {};
  for (const [key, value] of Object.entries(rawHeaders || {})) {
    if (typeof value === 'string') headers[key] = value;
    else if (value != null) headers[key] = String(value);
  }
  return headers;
}

function responseHeadersToRecord(headers) {
  /** @type {Record<string, string>} */
  const out = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function buildRequestInit(request) {
  const headers = normalizeHeaders(request.headers);
  let body;
  if (request.bodyBytes != null) {
    body = toBuffer(request.bodyBytes);
  } else if (request.body !== undefined) {
    body = JSON.stringify(request.body);
    if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
  }
  return { method: request.method || 'GET', headers, body };
}

async function handleHttpRequest(request) {
  const controller = new AbortController();
  const requestId = typeof request.requestId === 'string' ? request.requestId : null;
  if (requestId) httpControllers.set(requestId, controller);
  try {
    const response = await net.fetch(request.url, {
      ...buildRequestInit(request),
      signal: controller.signal,
    });
    const text = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      headers: responseHeadersToRecord(response.headers),
      text,
    };
  } catch (error) {
    const aborted = controller.signal.aborted;
    return {
      status: 0,
      ok: false,
      headers: {},
      text: '',
      error: aborted ? 'aborted' : String(error?.message || error),
    };
  } finally {
    if (requestId) httpControllers.delete(requestId);
  }
}

function registerHttpSseHandler() {
  ipcMain.handle('http:sse', async (event, request) => {
    const streamId = typeof request?.streamId === 'string' ? request.streamId : null;
    const send = (message) => {
      if (event.sender.isDestroyed()) return;
      event.sender.send('http:sse:event', { id: streamId, ...message });
    };
    if (!streamId) return { status: 0, ok: false, headers: {}, error: 'streamId required' };
    const controller = new AbortController();
    sseControllers.set(streamId, controller);
    try {
      const response = await net.fetch(request.url, {
        ...buildRequestInit(request),
        headers: { accept: 'text/event-stream', ...normalizeHeaders(request.headers) },
        signal: controller.signal,
      });
      const headers = responseHeadersToRecord(response.headers);
      send({ kind: 'meta', status: response.status, ok: response.ok, headers });
      if (!response.body) {
        return { status: response.status, ok: response.ok, headers };
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        if (chunk) send({ kind: 'chunk', chunk });
      }
      const tail = decoder.decode();
      if (tail) send({ kind: 'chunk', chunk: tail });
      return { status: response.status, ok: response.ok, headers };
    } catch (error) {
      const aborted = controller.signal.aborted;
      const message = aborted ? 'aborted' : String(error?.message || error);
      send({ kind: 'error', error: message });
      return { status: 0, ok: false, headers: {}, error: message };
    } finally {
      sseControllers.delete(streamId);
    }
  });

  ipcMain.handle('http:sse-abort', (_event, streamId) => {
    sseControllers.get(streamId)?.abort();
    return true;
  });
}

// ---------------------------------------------------------------------------
// IPC surface (typed on the renderer side by src/platform/*.ts)
// ---------------------------------------------------------------------------

function withWindowDialog(options) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return dialog.showOpenDialog(mainWindow, options);
  }
  return dialog.showOpenDialog(options);
}

function withWindowSaveDialog(options) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return dialog.showSaveDialog(mainWindow, options);
  }
  return dialog.showSaveDialog(options);
}

function registerIpc() {
  // --- platform info -----------------------------------------------------
  ipcMain.on('platform:info-sync', (event) => {
    event.returnValue = platformInfo();
  });
  ipcMain.handle('platform:info', () => platformInfo());

  // --- dialogs -----------------------------------------------------------
  ipcMain.handle('dialog:open-files', async (_event, payload = {}) => {
    const { filters, multi = true } = payload;
    const result = await withWindowDialog({
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: filters?.length ? filters : undefined,
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('dialog:save-path', async (_event, payload = {}) => {
    const { defaultName, filters } = payload;
    const result = await withWindowSaveDialog({
      defaultPath: defaultName,
      filters: filters?.length ? filters : undefined,
    });
    return result.canceled ? null : result.filePath;
  });

  ipcMain.handle('dialog:open-path', async (_event, payload = {}) => {
    const { filters } = payload;
    const result = await withWindowDialog({ properties: ['openFile'], filters });
    return result.canceled ? null : result.filePaths[0];
  });

  // --- filesystem --------------------------------------------------------
  ipcMain.handle('fs:stat', async (_event, filePath) => {
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:stat: path required');
    const stat = await fs.stat(filePath);
    return {
      size: stat.size,
      mime: mimeForPath(filePath),
      name: path.basename(filePath),
      isFile: stat.isFile(),
    };
  });

  ipcMain.handle('fs:read-text', async (_event, filePath) => {
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:read-text: path required');
    return fs.readFile(filePath, 'utf8');
  });

  ipcMain.handle('fs:write-text', async (_event, payload = {}) => {
    const { path: filePath, text } = payload;
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:write-text: path required');
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, String(text ?? ''), 'utf8');
    return true;
  });

  ipcMain.handle('fs:read-binary', async (_event, filePath) => {
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:read-binary: path required');
    const buf = await fs.readFile(filePath);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });

  ipcMain.handle('fs:write-binary', async (_event, payload = {}) => {
    const { path: filePath, data } = payload;
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:write-binary: path required');
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, toBuffer(data));
    return true;
  });

  ipcMain.handle('dialog:save-binary', async (_event, payload = {}) => {
    const { defaultName, filters, data } = payload;
    const result = await withWindowSaveDialog({ defaultPath: defaultName, filters });
    if (result.canceled || !result.filePath) return null;
    await fs.writeFile(result.filePath, toBuffer(data));
    return result.filePath;
  });

  // --- media -------------------------------------------------------------
  ipcMain.handle('media:url', (_event, filePath) => {
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('media:url: path required');
    return mediaUrlForPath(filePath);
  });

  // --- secrets -----------------------------------------------------------
  ipcMain.handle('secret:get', async (_event, ref) => {
    const secrets = await loadSecrets();
    return secrets[ref] ?? null;
  });
  ipcMain.handle('secret:set', async (_event, payload = {}) => {
    const { ref, value } = payload;
    if (typeof ref !== 'string' || ref.length === 0) throw new Error('secret:set: ref required');
    if (typeof value !== 'string' || value.length === 0) throw new Error('secret:set: value required');
    const secrets = await loadSecrets();
    secrets[ref] = value;
    await persistSecrets();
    return true;
  });
  ipcMain.handle('secret:delete', async (_event, ref) => {
    const secrets = await loadSecrets();
    delete secrets[ref];
    await persistSecrets();
    return true;
  });

  // --- preferences (non-secret) ------------------------------------------
  ipcMain.handle('prefs:get', async (_event, key) => {
    const prefs = await loadPrefs();
    return typeof key === 'string' ? prefs[key] ?? null : null;
  });
  ipcMain.handle('prefs:set', async (_event, payload = {}) => {
    const { key, value } = payload;
    if (typeof key !== 'string' || key.length === 0) throw new Error('prefs:set: key required');
    const prefs = await loadPrefs();
    prefs[key] = String(value ?? '');
    await persistPrefs();
    return true;
  });

  // --- network -----------------------------------------------------------
  ipcMain.handle('http:request', (_event, request = {}) => handleHttpRequest(request));
  ipcMain.handle('http:abort', (_event, requestId) => {
    httpControllers.get(requestId)?.abort();
    return true;
  });
  registerHttpSseHandler();

  // --- shell / window ----------------------------------------------------
  ipcMain.handle('shell:reveal', (_event, filePath) => {
    if (typeof filePath === 'string' && filePath.length > 0) {
      shell.showItemInFolder(filePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('window:dirty', (_event, dirty) => {
    isDirty = dirty === true;
    updateWindowTitle();
    return isDirty;
  });
}

// ---------------------------------------------------------------------------
// Menu + window
// ---------------------------------------------------------------------------

function sendMenuAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('app:menu', action);
}

function openExternalUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      void shell.openExternal(url);
    }
  } catch {
    /* ignore malformed URLs */
  }
}

function showAboutDialog() {
  const detail = [
    `Version ${app.getVersion()}`,
    `Electron ${process.versions.electron}`,
    `Chromium ${process.versions.chrome}`,
    `Node ${process.versions.node}`,
    '',
    'Free, local-first AI video editor. AGPL-3.0-or-later.',
    'No accounts, no cloud, no telemetry.',
  ].join('\n');
  const options = {
    type: 'info',
    title: 'About MittiMotion',
    message: 'MittiMotion',
    detail,
    buttons: ['Close'],
  };
  if (mainWindow && !mainWindow.isDestroyed()) dialog.showMessageBox(mainWindow, options);
  else dialog.showMessageBox(options);
}

function buildMenu() {
  const send = (action) => () => sendMenuAction(action);

  const fileMenu = {
    label: 'File',
    submenu: [
      { label: 'Open Project…', accelerator: 'CmdOrCtrl+O', click: send('file:open') },
      { label: 'Import Media…', accelerator: 'CmdOrCtrl+I', click: send('file:import') },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('file:save') },
      { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('file:save-as') },
      { type: 'separator' },
      { label: 'Export Video…', accelerator: 'CmdOrCtrl+E', click: send('file:export') },
      { type: 'separator' },
      { role: 'quit' },
    ],
  };

  const editMenu = {
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'delete' },
      { type: 'separator' },
      { role: 'selectAll' },
    ],
  };

  const viewSubmenu = [{ role: 'reload' }];
  if (isDev) {
    viewSubmenu.push({ type: 'separator' }, { role: 'toggleDevTools' }, { role: 'forceReload' });
  }
  viewSubmenu.push(
    { type: 'separator' },
    { role: 'resetZoom' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  );
  const viewMenu = { label: 'View', submenu: viewSubmenu };

  const helpMenu = {
    role: 'help',
    submenu: [
      { label: 'MittiMotion Website', click: () => openExternalUrl(WEBSITE_URL) },
      { label: 'About MittiMotion', click: () => showAboutDialog() },
    ],
  };

  Menu.setApplicationMenu(Menu.buildFromTemplate([fileMenu, editMenu, viewMenu, helpMenu]));
}

function updateWindowTitle() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setTitle(`${isDirty ? '• ' : ''}MittiMotion`);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#080808',
    title: 'MittiMotion',
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: isDev,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  mainWindow.on('close', (event) => {
    if (forceClose || !isDirty || !mainWindow) return;
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: ['Keep editing', 'Discard and quit'],
      defaultId: 0,
      cancelId: 0,
      title: 'Unsaved changes',
      message: 'Quit without saving?',
      detail: 'The current project has unsaved changes.',
    });
    if (choice === 0) {
      event.preventDefault();
    } else {
      forceClose = true;
      isDirty = false;
      updateWindowTitle();
      mainWindow?.close();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl) => {
    logLine('error', `renderer failed to load ${validatedUrl}: ${errorCode} ${errorDescription}`);
    if (process.env.MITTI_SMOKE === '1') return;
    const message = isDev
      ? `Could not reach the dev server at ${DEV_URL}.\n\nStart it with "pnpm dev:desktop" and relaunch.\n\n(${errorCode} ${errorDescription})`
      : `Could not load the app UI.\n\n(${errorCode} ${errorDescription})`;
    dialog.showErrorBox('MittiMotion — failed to load', message);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logLine('error', `renderer gone: ${JSON.stringify(details)}`);
    if (details.reason !== 'clean-exit') {
      dialog.showErrorBox(
        'MittiMotion — renderer crashed',
        `The UI process exited (${details.reason}, code ${details.exitCode}).\nDetails: ${logPath()}`,
      );
    }
  });

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  return mainWindow;
}

// ---------------------------------------------------------------------------
// Security hardening for every webContents (window, devtools, etc.)
// ---------------------------------------------------------------------------

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(DEV_URL) : url.startsWith('file://');
    if (!allowed) {
      event.preventDefault();
      openExternalUrl(url);
    }
  });

  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
});

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  // Another instance owns the lock: exit quietly (the running one gets focused).
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app
    .whenReady()
    .then(async () => {
      app.setAppUserModelId(APP_ID);
      try {
        await fs.mkdir(autosaveDir(), { recursive: true });
      } catch (error) {
        logLine('error', `could not create autosave dir: ${error}`);
      }
      try {
        await fs.mkdir(path.dirname(logPath()), { recursive: true });
      } catch {
        /* ignore */
      }

      registerMediaProtocol();
      registerIpc();
      buildMenu();
      createWindow();

      if (isDev && process.env.MITTI_SMOKE === '1') {
        const win = mainWindow;
        if (win) {
          win.webContents.once('did-finish-load', () => {
            import('./smoke.mjs')
              .then(({ runSmoke }) =>
                runSmoke({
                  window: win,
                  app,
                  devUrl: DEV_URL,
                  sendMenuAction: (action) => win.webContents.send('app:menu', action),
                  autosaveDir: autosaveDir(),
                }),
              )
              .catch((error) => {
                console.error('[smoke] failed to start', error);
                app.exit(1);
              });
          });
        }
      }
    })
    .catch((error) => fatal('app startup', error));
}
