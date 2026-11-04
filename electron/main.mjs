/**
 * MittiMotion desktop shell (Electron).
 *
 * Owned by platform-shell after M0. Security defaults:
 *   contextIsolation: true, nodeIntegration: false, sandbox: true.
 * The renderer only sees `window.mitti.invoke(channel, payload)` from preload.cjs.
 */
import { app, BrowserWindow, protocol, ipcMain, dialog, net, shell, safeStorage } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;
const DEV_URL = 'http://127.0.0.1:5174';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mitti-media',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#080808',
    title: 'MittiMotion',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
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
};

function mediaUrlForPath(filePath) {
  return `mitti-media://file/${encodeURIComponent(filePath)}`;
}

function pathForMediaUrl(rawUrl) {
  const url = new URL(rawUrl);
  let decoded = decodeURIComponent(url.pathname.replace(/^\//, ''));
  // Windows absolute path arrives as "F:/Projects/..." -> "F:/Projects/..."
  if (/^\/[A-Za-z]:\//.test(decoded)) decoded = decoded.slice(1);
  return path.normalize(decoded);
}

async function streamFileResponse(filePath, rangeHeader, mime) {
  const stat = await fs.stat(filePath);
  const size = stat.size;

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) return new Response(null, { status: 416 });
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start >= size || end < start) return new Response(null, { status: 416 });
    const stream = Readable.toWeb(fsSync.createReadStream(filePath, { start, end }));
    return new Response(stream, {
      status: 206,
      headers: {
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
      const mime = MIME_BY_EXT[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
      return await streamFileResponse(filePath, request.headers.get('Range'), mime);
    } catch (error) {
      return new Response(`media error: ${error?.message || error}`, { status: 404 });
    }
  });
}

// ---------------------------------------------------------------------------
// Secrets: API keys encrypted with the OS credential store (DPAPI on Windows).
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
  const encrypted = safeStorage.encryptString(data).toString('base64');
  await fs.mkdir(path.dirname(secretsPath()), { recursive: true });
  await fs.writeFile(secretsPath(), encrypted, 'utf8');
}

// ---------------------------------------------------------------------------
// IPC surface (kept small and typed on the renderer side by src/platform).
// ---------------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('platform:info', () => ({
    platform: process.platform,
    version: app.getVersion(),
    userData: app.getPath('userData'),
  }));

  ipcMain.handle('dialog:open-files', async (_e, { filters, multi = true } = {}) => {
    const result = await dialog.showOpenDialog({
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: filters?.length ? filters : undefined,
    });
    if (result.canceled) return [];
    return result.filePaths;
  });

  ipcMain.handle('dialog:save-path', async (_e, { defaultName, filters } = {}) => {
    const result = await dialog.showSaveDialog({
      defaultPath: defaultName,
      filters: filters?.length ? filters : undefined,
    });
    return result.canceled ? null : result.filePath;
  });

  ipcMain.handle('dialog:open-path', async (_e, { filters } = {}) => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'], filters });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('fs:read-text', async (_e, filePath) => fs.readFile(filePath, 'utf8'));
  ipcMain.handle('fs:write-text', async (_e, { path: filePath, text }) => {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, text, 'utf8');
    return true;
  });
  ipcMain.handle('fs:read-binary', async (_e, filePath) => {
    const buf = await fs.readFile(filePath);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });
  ipcMain.handle('fs:write-binary', async (_e, { path: filePath, data }) => {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, Buffer.from(data));
    return true;
  });
  ipcMain.handle('dialog:save-binary', async (_e, { defaultName, filters, data }) => {
    const result = await dialog.showSaveDialog({ defaultPath: defaultName, filters });
    if (result.canceled || !result.filePath) return null;
    await fs.writeFile(result.filePath, Buffer.from(data));
    return result.filePath;
  });

  ipcMain.handle('media:url', (_e, filePath) => mediaUrlForPath(filePath));

  ipcMain.handle('secret:get', async (_e, ref) => {
    const secrets = await loadSecrets();
    return secrets[ref] ?? null;
  });
  ipcMain.handle('secret:set', async (_e, { ref, value }) => {
    const secrets = await loadSecrets();
    secrets[ref] = value;
    await persistSecrets();
    return true;
  });
  ipcMain.handle('secret:delete', async (_e, ref) => {
    const secrets = await loadSecrets();
    delete secrets[ref];
    await persistSecrets();
    return true;
  });

  ipcMain.handle('http:request', async (_e, req) => {
    try {
      const response = await net.fetch(req.url, {
        method: req.method || 'GET',
        headers: req.headers || {},
        body: req.body ? JSON.stringify(req.body) : undefined,
      });
      const text = await response.text();
      const headers = {};
      response.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      return { status: response.status, ok: response.ok, headers, text };
    } catch (error) {
      return { status: 0, ok: false, headers: {}, text: '', error: String(error?.message || error) };
    }
  });

  ipcMain.handle('shell:reveal', async (_e, filePath) => {
    shell.showItemInFolder(filePath);
    return true;
  });
}

// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  registerMediaProtocol();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
