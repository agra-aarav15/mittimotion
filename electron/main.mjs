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
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { authorizeProjectMedia, createPathRegistry } from './path-allowlist.mjs';
import { startMcpServer, MCP_TOOLS } from './mcpServer.mjs';
import { createMediaTools } from './mediaTools.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;
const DEV_URL = 'http://127.0.0.1:5174';
const APP_ID = 'dev.aarav.mittimotion';
const WEBSITE_URL = 'https://aarav.runs-on.dev';

// Windows taskbar identity: set before the app becomes ready so the shell groups the
// window under the MittiMotion AppUserModelId and shows the orange/black icon
// (generated into build/icon.ico) instead of Electron's default.
if (process.platform === 'win32') {
  try {
    app.setAppUserModelId(APP_ID);
  } catch {
    /* non-fatal: the window still opens under the default identity */
  }
}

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

// ---------------------------------------------------------------------------
// Path allowlist
//
// The renderer can only stream/read files the user picked in a native dialog, plus
// app-owned directories (userData / autosave dir). See electron/path-allowlist.mjs
// for the pure, unit-tested implementation.
// ---------------------------------------------------------------------------

const pathRegistry = createPathRegistry();
const { allowFilePath, allowRoot, isPathAllowed } = pathRegistry;

/** Trusts the app-owned directories at startup (they are never user-picked). */
function seedAllowedRoots() {
  allowRoot(app.getPath('userData'));
  allowRoot(autosaveDir());
}

/**
 * True only for an existing regular file. Used to validate project media handles.
 * @param {string} p
 */
function isExistingFile(p) {
  try {
    return fsSync.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Authorizes every existing media file referenced by a saved project, plus the
 * project's own directory (sibling/relative assets). Never throws.
 * @param {string} projectPath
 * @param {string} text
 * @returns {{ paths: string[] }}
 */
function authorizeProjectMediaFiles(projectPath, text) {
  const { paths, projectDir } = authorizeProjectMedia(text, isExistingFile, undefined, projectPath);
  if (typeof projectPath === 'string' && projectPath.length > 0) allowFilePath(projectPath);
  if (projectDir) allowRoot(projectDir);
  for (const p of paths) allowFilePath(p);
  return { paths };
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

// Explicit loopback/app origins only: the Vite dev renderer, the packaged
// file:// renderer (whose Origin serializes as "null" in Chromium), and file://.
const ALLOWED_MEDIA_ORIGINS = new Set([
  DEV_URL,
  'http://localhost:5174',
  'file://',
  'null',
]);

function corsHeadersFor(request) {
  const origin = request?.headers?.get('Origin') || '';
  const headers = {
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    'Vary': 'Origin',
  };
  if (ALLOWED_MEDIA_ORIGINS.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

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

/**
 * Temp file the FFmpeg export pass writes, a sibling of the destination.
 *
 * Mirrors `tempSiblingPath` in src/export/ffmpegOutput.ts — the renderer derives the
 * same name, and this side re-derives it so only a real sibling can ever be committed
 * onto a user-chosen destination. Keep the two in step.
 * @param {string} targetPath
 * @param {string} token
 */
function tempSiblingFor(targetPath, token) {
  const directory = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const extension = dot > 0 ? base.slice(dot) : '';
  const safeToken = String(token || 'job').replace(/[^a-zA-Z0-9_-]/g, '') || 'job';
  return path.join(directory, `${stem}.mittimotion-part-${safeToken}${extension}`);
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
    return new Response(null, { status: 204, headers: { ...corsHeadersFor(request) } });
  }

  const rangeHeader = request.headers.get('Range');
  if (method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        ...corsHeadersFor(request),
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
        headers: { ...corsHeadersFor(request), 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' },
      });
    }
    const { start, end } = range;
    const stream = Readable.toWeb(fsSync.createReadStream(filePath, { start, end }));
    return new Response(stream, {
      status: 206,
      headers: {
        ...corsHeadersFor(request),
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
      ...corsHeadersFor(request),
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
        return new Response('mitti-media: absolute file path required', { status: 400, headers: corsHeadersFor(request) });
      }
      if (!isPathAllowed(filePath)) {
        logLine('error', `mitti-media: blocked unauthorized path: ${filePath}`);
        return new Response('Forbidden', { status: 403, headers: corsHeadersFor(request) });
      }
      const stat = await fs.stat(filePath).catch(() => null);
      if (!stat || !stat.isFile()) {
        return new Response(`mitti-media: file not found: ${filePath}`, { status: 404, headers: corsHeadersFor(request) });
      }
      return await streamFileResponse(filePath, stat, request, mimeForPath(filePath));
    } catch (error) {
      logLine('error', `media protocol error for ${request.url}: ${error?.stack || error}`);
      return new Response(`mitti-media: ${error?.message || error}`, { status: 500, headers: corsHeadersFor(request) });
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
// Local AI CLIs (docs/BRIEF-2026.md §2D)
//
// These rules are security requirements, not preferences:
//   * spawn() only - never a shell string, never { shell: true }. The prompt is
//     arbitrary user text, so it must never reach anything that parses a command
//     line.
//   * the command must be a bare executable name with no shell metacharacters.
//   * stdout/stderr are capped; on timeout the whole process tree is killed.
//   * the child environment is never logged.
// ---------------------------------------------------------------------------

const CLI_DEFAULT_TIMEOUT_MS = 120_000;
const CLI_MAX_TIMEOUT_MS = 600_000;
const CLI_STDOUT_CAP = 2 * 1024 * 1024;
const CLI_STDERR_CAP = 256 * 1024;
/** Characters that would let a command escape a bare-executable invocation. */
const CLI_FORBIDDEN = /[;&|><`$(){}"'\s]/;
/** Allowed shape for a command: a bare name on PATH, or an absolute path. */
const CLI_ALLOWED = /^[A-Za-z0-9._:\\/~+@-]+$/;

/**
 * Active CLI child processes keyed by the renderer-supplied `runId`, so a UI Cancel
 * can terminate the OS process tree instead of leaving it running for minutes.
 * @type {Map<string, { child: ReturnType<typeof spawn>, aborted: boolean }>}
 */
const activeCliRuns = new Map();

/** @returns {string | null} an error sentence, or null when the command is safe. */
function validateCliCommand(command) {
  if (typeof command !== 'string') return 'command must be a string';
  const trimmed = command.trim();
  if (!trimmed) return 'command is required';
  if (CLI_FORBIDDEN.test(trimmed)) {
    return 'command must be a plain executable — no spaces, quotes or shell characters';
  }
  if (!CLI_ALLOWED.test(trimmed)) {
    return 'command contains characters that are not allowed in an executable name';
  }
  return null;
}

function validateCliArgs(args) {
  if (args === undefined) return [];
  if (!Array.isArray(args)) throw new Error('cli: args must be an array');
  if (args.length > 128) throw new Error('cli: too many arguments (max 128)');
  return args.map((arg) => {
    if (typeof arg !== 'string') throw new Error('cli: every argument must be a string');
    if (arg.length > 100_000) throw new Error('cli: argument too long');
    return arg;
  });
}

/** Kill a process and everything it started. */
function killProcessTree(child) {
  if (!child || child.pid === undefined) return;
  try {
    if (process.platform === 'win32') {
      // taskkill is an .exe, so this stays shell-free.
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true });
    } else {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/**
 * Windows: npm and most installers ship a `.cmd` shim, which cannot be spawned
 * without a shell. Resolve the shim down to the Node script it wraps and run
 * that with Electron's own Node, so we still never touch a shell. Shims that do
 * not wrap a Node script (Python/Rust/Go/bun/custom wrappers such as aider.cmd
 * or ollama.cmd) go through cmd.exe instead — see `spawnBatchShim`.
 */
function resolveWindowsShim(command) {
  const exts = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  /** First .cmd/.bat that failed the safety check; reported only if nothing safer is found. */
  let unsafeShim = null;
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext.toLowerCase());
      if (!fsSync.existsSync(candidate)) continue;
      const lower = ext.toLowerCase();
      if (lower === '.exe' || lower === '.com') return { kind: 'direct', file: candidate };
      if (lower === '.cmd' || lower === '.bat') {
        const script = extractShimScript(candidate);
        if (script) return { kind: 'node', file: script };
        // Not a plain Node shim: it can only run through cmd.exe. Validate the
        // absolute path first so a hostile PATH entry can never inject a command.
        if (isSafeCmdShim(candidate)) return { kind: 'cmd', file: candidate };
        unsafeShim = unsafeShim ?? candidate;
        continue;
      }
    }
  }
  if (unsafeShim) return { kind: 'unsafe', file: unsafeShim };
  return null;
}

/** Pull the JS entry point out of an npm-style `.cmd`/`.bat` shim. */
function extractShimScript(shimPath) {
  try {
    const text = fsSync.readFileSync(shimPath, 'utf8');
    const dir = path.dirname(shimPath);
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const match = /"?([^"'\s]*?\.(?:js|cjs|mjs))"?/.exec(line);
      if (!match) continue;
      const raw = match[1].replace(/%~?dp0%?/gi, dir).replace(/\$basedir/g, dir);
      const resolved = path.resolve(dir, raw);
      if (fsSync.existsSync(resolved)) return resolved;
    }
  } catch {
    /* fall through: caller reports that the command could not be launched */
  }
  return null;
}

/**
 * Characters that must never appear in a batch shim path handed to cmd.exe.
 * Quotes would break the command line, `%`/`!` expand, `^` escapes and
 * `& | < >` chain commands. Spaces and parentheses stay allowed because real
 * installs live in `C:\Program Files (x86)\...`; they are quoted, not rejected.
 */
const CMD_SHIM_FORBIDDEN = /["%!^&|<>`\r\n\0]/;

/** True only for an absolute .cmd/.bat path that is safe to pass to cmd.exe. */
function isSafeCmdShim(binary) {
  if (typeof binary !== 'string' || binary.length === 0) return false;
  if (!path.isAbsolute(binary)) return false;
  if (CMD_SHIM_FORBIDDEN.test(binary)) return false;
  return /\.(cmd|bat)$/i.test(binary);
}

/**
 * Quote one token for a cmd.exe command line. Mirrors libuv's Windows quoting:
 * quote when the token is empty or holds whitespace/quotes/metacharacters, and
 * double any embedded quote. Every argument is quoted independently, so an
 * arbitrary prompt cannot break out of its own token.
 */
function quoteCmdArg(value) {
  const text = String(value);
  if (text.length === 0) return '""';
  if (!/[ \t"&|<>^()%!]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * Build the `/c` payload for a batch shim. Each token is quoted, then the whole
 * payload is wrapped once more so `cmd /s` strips exactly the outer pair (the
 * documented `cmd /d /s /c ""prog" "arg""` form). Passed with
 * `windowsVerbatimArguments: true`, so Node adds no quoting of its own.
 */
function quoteCmdInvocation(binary, args) {
  return `"${[binary, ...args].map(quoteCmdArg).join(' ')}"`;
}

/**
 * Spawn a validated .cmd/.bat shim through the command interpreter. Node 20.12+/22
 * refuses `spawn(file, args, { shell: false })` for batch files (EINVAL,
 * CVE-2024-27980), so the interpreter is invoked explicitly with a command line
 * that was quoted here and validated in `resolveWindowsShim`.
 */
function spawnBatchShim(file, args, options) {
  const comSpec = process.env.ComSpec || process.env.COMSPEC || 'C:\\Windows\\System32\\cmd.exe';
  return spawn(comSpec, ['/d', '/s', '/c', quoteCmdInvocation(file, args)], {
    ...options,
    windowsVerbatimArguments: true,
  });
}

function spawnCliChild(command, args) {
  const options = { shell: false, windowsHide: true, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] };
  if (process.platform !== 'win32') {
    // Own process group so the whole tree can be killed on timeout.
    return { child: spawn(command, args, { ...options, detached: true }), note: null };
  }
  const shim = resolveWindowsShim(command);
  if (shim?.kind === 'node') {
    return {
      child: spawn(process.execPath, [shim.file, ...args], {
        ...options,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      }),
      note: null,
    };
  }
  if (shim?.kind === 'cmd') {
    return { child: spawnBatchShim(shim.file, args, options), note: null };
  }
  if (shim?.kind === 'unsafe') {
    throw new Error(
      `Refusing to run "${command}": the resolved shim "${shim.file}" contains characters that are not allowed in a command.`,
    );
  }
  if (shim?.kind === 'direct') {
    return { child: spawn(shim.file, args, options), note: null };
  }
  return { child: spawn(command, args, options), note: null };
}

/** @returns {Promise<import('./main.mjs').CliRunResult>} */
function runCliProcess(request) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timeoutMs = Math.min(
      Math.max(Number(request?.timeoutMs) || CLI_DEFAULT_TIMEOUT_MS, 1_000),
      CLI_MAX_TIMEOUT_MS,
    );

    const commandError = validateCliCommand(request?.command);
    if (commandError) {
      resolve({ ok: false, code: null, stdout: '', stderr: commandError, timedOut: false, durationMs: 0 });
      return;
    }
    let args;
    try {
      args = validateCliArgs(request?.args);
    } catch (error) {
      resolve({ ok: false, code: null, stdout: '', stderr: String(error?.message || error), timedOut: false, durationMs: 0 });
      return;
    }

    let child;
    try {
      ({ child } = spawnCliChild(request.command.trim(), args));
    } catch (error) {
      resolve({
        ok: false,
        code: null,
        stdout: '',
        stderr: String(error?.message || error),
        timedOut: false,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let overflowed = false;
    let settled = false;

    // Abort bookkeeping: only runs with a non-empty renderer-supplied runId can be aborted.
    const runId = typeof request?.runId === 'string' && request.runId.length > 0 ? request.runId : null;
    const entry = runId ? { child, aborted: false } : null;
    if (runId && entry) activeCliRuns.set(runId, entry);

    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (runId) activeCliRuns.delete(runId);
      const aborted = entry?.aborted === true;
      const note = overflowed
        ? '\n[output was truncated: the process produced more than the allowed limit and was stopped]'
        : '';
      resolve({
        ok: !timedOut && !aborted && !overflowed && code === 0,
        code,
        stdout,
        stderr: stderr + note,
        timedOut: timedOut || aborted,
        durationMs: Date.now() - startedAt,
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      // Give the kill a moment to land before reporting.
      setTimeout(() => finish(null), 400);
    }, timeoutMs);

    child.stdout?.on('data', (buffer) => {
      if (overflowed) return;
      stdout += buffer.toString('utf8');
      if (stdout.length > CLI_STDOUT_CAP) {
        stdout = stdout.slice(0, CLI_STDOUT_CAP);
        overflowed = true;
        killProcessTree(child);
      }
    });
    child.stderr?.on('data', (buffer) => {
      if (stderr.length >= CLI_STDERR_CAP) return;
      stderr += buffer.toString('utf8');
      if (stderr.length > CLI_STDERR_CAP) stderr = stderr.slice(0, CLI_STDERR_CAP);
    });

    child.on('error', (error) => {
      stderr += `${error?.code === 'ENOENT' ? 'ENOENT: ' : ''}${String(error?.message || error)}`;
      finish(null);
    });
    child.on('close', (code) => finish(typeof code === 'number' ? code : null));

    // Prompt delivery. In `arg` mode stdin is closed immediately so CLIs that
    // wait on it are not left hanging.
    try {
      if (request.promptMode === 'stdin' && typeof request.prompt === 'string') {
        child.stdin?.end(request.prompt);
      } else {
        child.stdin?.end();
      }
    } catch {
      /* the child may have exited already */
    }
  });
}

function registerCliHandlers() {
  ipcMain.handle('cli:run', async (_event, request = {}) => {
    if (request.promptMode !== 'stdin' && request.promptMode !== 'arg') {
      return { ok: false, code: null, stdout: '', stderr: 'cli: promptMode must be "stdin" or "arg"', timedOut: false, durationMs: 0 };
    }
    const result = await runCliProcess(request);
    // Never log the prompt or the environment; only the shape of the outcome.
    logLine('info', `cli:run ${request.command} -> code=${result.code} timedOut=${result.timedOut} ${result.durationMs}ms`);
    return result;
  });

  ipcMain.handle('cli:ping', async (_event, payload = {}) => {
    const pingArgs = Array.isArray(payload.args) && payload.args.length > 0 ? payload.args : ['--version'];
    return runCliProcess({ command: payload.command, args: pingArgs, promptMode: 'stdin', prompt: '', timeoutMs: 15_000 });
  });

  // UI Cancel: kill the spawned CLI process tree and report whether the run was known.
  ipcMain.handle('cli:abort', (_event, runId) => {
    if (typeof runId !== 'string' || runId.length === 0) return false;
    const entry = activeCliRuns.get(runId);
    if (!entry) return false;
    entry.aborted = true;
    activeCliRuns.delete(runId);
    killProcessTree(entry.child);
    logLine('info', 'cli:abort -> killed a running CLI process tree');
    return true;
  });
}

// ---------------------------------------------------------------------------
// Optional media binaries (FFmpeg / ffprobe / yt-dlp)
//
// Detection and argv execution live in electron/mediaTools.mjs. The renderer
// names a tool id; this process resolves the executable, so a hostile request
// can never choose what gets spawned. No binary is bundled: when nothing is
// installed the bridge reports `missing` and the UI offers an install hint.
// ---------------------------------------------------------------------------

/** @type {ReturnType<typeof createMediaTools> | null} */
let mediaTools = null;

function getMediaTools() {
  if (!mediaTools) {
    mediaTools = createMediaTools({
      getConfiguredPath: async (toolId) => {
        const prefs = await loadPrefs();
        const key = toolId === 'yt-dlp' ? 'mediaTools.ytDlpPath' : `mediaTools.${toolId}Path`;
        return typeof prefs[key] === 'string' ? prefs[key] : '';
      },
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      moduleDir: __dirname,
      log: logLine,
    });
  }
  return mediaTools;
}

function registerMediaToolHandlers() {
  const tools = getMediaTools();

  ipcMain.handle('mediaTools:status', () => tools.status());
  ipcMain.handle('mediaTools:probe', () => tools.probe());

  ipcMain.handle('mediaTools:run', async (event, request = {}) => {
    const jobId =
      typeof request?.jobId === 'string' && request.jobId.length > 0
        ? request.jobId
        : `media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sender = event.sender;
    const result = await tools.run({ ...request, jobId }, (progress) => {
      // The window can close mid-export; progress must never throw into the job.
      if (!sender.isDestroyed()) sender.send('mediaTools:progress', progress);
    });
    // Log the shape only: paths, titles and URLs stay out of the log file.
    logLine(
      'info',
      `mediaTools:run ${request?.tool} -> code=${result.code} cancelled=${result.cancelled} ${result.durationMs}ms`,
    );
    return result;
  });

  ipcMain.handle('mediaTools:cancel', (_event, jobId) => tools.cancel(jobId));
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
    if (result.canceled) return [];
    for (const filePath of result.filePaths) allowFilePath(filePath);
    return result.filePaths;
  });

  ipcMain.handle('dialog:save-path', async (_event, payload = {}) => {
    const { defaultName, filters } = payload;
    const result = await withWindowSaveDialog({
      defaultPath: defaultName,
      filters: filters?.length ? filters : undefined,
    });
    if (result.canceled || !result.filePath) return null;
    allowFilePath(result.filePath);
    return result.filePath;
  });

  ipcMain.handle('dialog:open-path', async (_event, payload = {}) => {
    const { filters } = payload;
    const result = await withWindowDialog({ properties: ['openFile'], filters });
    if (result.canceled || !result.filePaths[0]) return null;
    allowFilePath(result.filePaths[0]);
    return result.filePaths[0];
  });

  // --- filesystem --------------------------------------------------------
  ipcMain.handle('fs:stat', async (_event, filePath) => {
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:stat: path required');
    if (!isPathAllowed(filePath)) {
      throw new Error('Access denied: path not authorized by user dialog');
    }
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
    if (!isPathAllowed(filePath)) {
      throw new Error('Access denied: path not authorized by user dialog');
    }
    const text = await fs.readFile(filePath, 'utf8');
    // Reopening a saved project must re-authorize its media (and its own directory).
    if (/\.json$/i.test(filePath)) {
      authorizeProjectMediaFiles(filePath, text);
    }
    return text;
  });

  ipcMain.handle('fs:write-text', async (_event, payload = {}) => {
    const { path: filePath, text } = payload;
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:write-text: path required');
    if (!isPathAllowed(filePath)) {
      throw new Error('Access denied: path not authorized by user dialog');
    }
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, String(text ?? ''), 'utf8');
    return true;
  });

  ipcMain.handle('fs:read-binary', async (_event, filePath) => {
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:read-binary: path required');
    if (!isPathAllowed(filePath)) {
      throw new Error('Access denied: path not authorized by user dialog');
    }
    const buf = await fs.readFile(filePath);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });

  // Optional helper: authorize a saved project's media files. The project path itself
  // must already be authorized, and only existing media-extension files are ever added.
  ipcMain.handle('fs:allow-project-media', async (_event, payload = {}) => {
    const projectPath = typeof payload?.projectPath === 'string' ? payload.projectPath : '';
    if (!projectPath || !isPathAllowed(projectPath)) return { paths: [] };
    let text = typeof payload?.jsonText === 'string' ? payload.jsonText : '';
    if (!text) {
      try {
        text = await fs.readFile(projectPath, 'utf8');
      } catch {
        return { paths: [] };
      }
    }
    return authorizeProjectMediaFiles(projectPath, text);
  });

  ipcMain.handle('fs:write-binary', async (_event, payload = {}) => {
    const { path: filePath, data } = payload;
    if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('fs:write-binary: path required');
    if (!isPathAllowed(filePath)) {
      throw new Error('Access denied: path not authorized by user dialog');
    }
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, toBuffer(data));
    return true;
  });

  ipcMain.handle('dialog:save-binary', async (_event, payload = {}) => {
    const { defaultName, filters, data } = payload;
    const result = await withWindowSaveDialog({ defaultPath: defaultName, filters });
    if (result.canceled || !result.filePath) return null;
    allowFilePath(result.filePath);
    await fs.writeFile(result.filePath, toBuffer(data));
    return result.filePath;
  });

  // --- export finalisation ------------------------------------------------
  //
  // The FFmpeg pass never writes the destination directly: it renders into a
  // temp sibling and this pair of channels performs the atomic swap (or the
  // cleanup). Both authorize exactly ONE derived path next to a user-chosen
  // destination, so the renderer still cannot name a path of its own.
  ipcMain.handle('export:choose-output-path', async (_event, payload = {}) => {
    const { defaultName, filters, token } = payload;
    const result = await withWindowSaveDialog({ defaultPath: defaultName, filters });
    if (result.canceled || !result.filePath) return null;
    allowFilePath(result.filePath);
    const safeToken = String(token || 'job').replace(/[^a-zA-Z0-9_-]/g, '') || 'job';
    const tempPath = tempSiblingFor(result.filePath, safeToken);
    allowFilePath(tempPath);
    return { path: result.filePath, tempPath };
  });

  ipcMain.handle('export:commit-output', async (_event, payload = {}) => {
    const target = typeof payload?.path === 'string' ? payload.path : '';
    const tempPath = typeof payload?.tempPath === 'string' ? payload.tempPath : '';
    const token = typeof payload?.token === 'string' ? payload.token : '';
    if (!target || !tempPath || !token) {
      throw new Error('export:commit-output: path, tempPath and token are required');
    }
    // Only the temp file derived from THIS token may be committed onto the
    // destination: the rename stays atomic (same volume) and a stale temp file
    // from another export can never be swapped in by mistake.
    if (tempSiblingFor(target, token) !== tempPath) {
      throw new Error('export:commit-output: the temp file must sit beside the destination');
    }
    try {
      // Same-directory rename: on Windows this replaces an existing file, so an
      // export can overwrite a previous one without a second prompt.
      await fs.rename(tempPath, target);
    } catch {
      // Cross-device or a locked target: copy rather than fail an otherwise good render.
      await fs.copyFile(tempPath, target);
      await fs.rm(tempPath, { force: true });
    }
    return target;
  });

  ipcMain.handle('export:discard-output', async (_event, tempPath) => {
    if (typeof tempPath !== 'string' || tempPath.length === 0) return false;
    // The exact path was authorized when the destination was chosen.
    if (!isPathAllowed(tempPath)) return false;
    try {
      await fs.rm(tempPath, { force: true });
      return true;
    } catch {
      return false;
    }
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

  // --- built-in MCP bridge ------------------------------------------------
  // The MCP server lives in the main process; the editor lives in the renderer.
  // These two channels are the whole bridge: a command out, a reply back.
  ipcMain.handle('mcp:reply', (_event, payload = {}) => {
    const { requestId, ok, result, error } = payload;
    if (typeof requestId !== 'string' || !requestId) return false;
    const pending = mcpPending.get(requestId);
    if (!pending) return false; // already timed out or answered
    mcpPending.delete(requestId);
    clearTimeout(pending.timer);
    if (ok) pending.resolve(result ?? null);
    else pending.reject(new Error(typeof error === 'string' && error ? error : 'MCP tool call failed.'));
    return true;
  });
  ipcMain.handle('mcp:status', () => mcpStatus());

  // --- network -----------------------------------------------------------
  ipcMain.handle('http:request', (_event, request = {}) => handleHttpRequest(request));
  ipcMain.handle('http:abort', (_event, requestId) => {
    httpControllers.get(requestId)?.abort();
    return true;
  });
  registerHttpSseHandler();
  registerCliHandlers();
  registerMediaToolHandlers();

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

/**
 * Real window/taskbar icon from build/, with packaged fallbacks. Returns null when
 * the icon generator has not run yet, so BrowserWindow/dialog keep their defaults
 * instead of failing on a missing file.
 */
function resolveAppIcon() {
  const fileName = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  /** @type {string[]} */
  const candidates = [path.join(__dirname, '..', 'build', fileName)];
  try {
    if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'build', fileName));
  } catch {
    /* no resourcesPath outside a packaged app */
  }
  try {
    candidates.push(path.join(app.getAppPath(), 'build', fileName));
  } catch {
    /* getAppPath can fail during very early startup */
  }
  try {
    if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, fileName));
  } catch {
    /* ignore */
  }
  for (const candidate of candidates) {
    try {
      if (fsSync.existsSync(candidate)) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return null;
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
    icon: resolveAppIcon() ?? undefined,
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
    // Windows 11 side-by-side snap (960x1040 on 1080p, 683x728 on 1366x768).
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#12100e',
    icon: resolveAppIcon() ?? undefined,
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
// Built-in MCP server (external agents: Claude Code, Codex, Antigravity, ...)
//
// The server is transport only. Every tool call is forwarded to the focused
// renderer, which executes it against the live project through the same
// validated, undoable command layer the UI uses — so an external agent can never
// write something the editor itself could not do.
// ---------------------------------------------------------------------------

/** @type {{ url: string, port: number, close: () => Promise<void>, state: () => object } | null} */
let mcpServer = null;
let mcpStartError = '';

/** requestId -> { resolve, reject, timer } for in-flight renderer tool calls. */
const mcpPending = new Map();

function mcpTargetWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  const [first] = BrowserWindow.getAllWindows();
  return first && !first.isDestroyed() ? first : null;
}

/** Forward one tool call into the renderer and await its reply. */
function callRendererTool(tool, args) {
  const win = mcpTargetWindow();
  if (!win) return Promise.reject(new Error('No MittiMotion window is open.'));
  const requestId = `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      mcpPending.delete(requestId);
      reject(new Error(`The editor did not answer "${tool}" within 120s.`));
    }, 120_000);
    mcpPending.set(requestId, { resolve, reject, timer });
    win.webContents.send('mcp:command', { requestId, tool, args: args ?? {} });
  });
}

function mcpStatus() {
  const state = mcpServer ? mcpServer.state() : null;
  const token = process.env.MITTI_MCP_TOKEN ?? '';
  return {
    running: Boolean(mcpServer),
    url: mcpServer?.url ?? '',
    host: '127.0.0.1',
    port: mcpServer?.port ?? 0,
    // Tool names come from the server so the Settings panel can never advertise
    // a tool the running endpoint does not expose.
    tools: mcpServer ? MCP_TOOLS.map((tool) => tool.name) : [],
    toolCount: state?.toolCount ?? 0,
    calls: state?.calls ?? 0,
    uptimeSec: state?.uptimeSec ?? 0,
    tokenRequired: Boolean(token),
    // Only echoed when the user set MITTI_MCP_TOKEN themselves, so the copied
    // client config is copy-paste correct. The endpoint is loopback-only.
    ...(token ? { token } : {}),
    ...(mcpStartError ? { error: mcpStartError } : {}),
  };
}

async function startBuiltInMcpServer() {
  if (process.env.MITTI_MCP_DISABLE === '1') return;
  try {
    mcpServer = await startMcpServer({
      callTool: (tool, args) => callRendererTool(tool, args),
      status: () => mcpStatus(),
    });
    logLine('info', `MCP server listening on ${mcpServer.url}`);
  } catch (error) {
    mcpStartError = error instanceof Error ? error.message : String(error);
    logLine('error', `MCP server failed to start: ${mcpStartError}`);
  }
}

app.on('will-quit', () => {
  for (const [, pending] of mcpPending) {
    clearTimeout(pending.timer);
    pending.reject(new Error('MittiMotion is shutting down.'));
  }
  mcpPending.clear();
  void mcpServer?.close();
  mcpServer = null;
  mediaTools?.dispose();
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

      // Trust app-owned directories (userData + autosave) before any IPC can run.
      seedAllowedRoots();

      registerMediaProtocol();
      registerIpc();
      buildMenu();
      createWindow();

      // Start the local MCP endpoint for external agents. Failure is logged and
      // reported through mcp:status rather than blocking the app.
      void startBuiltInMcpServer();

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
                  allowPath: (filePath) => allowFilePath(filePath),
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
