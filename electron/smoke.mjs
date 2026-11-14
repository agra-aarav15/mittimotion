/**
 * Automated Electron smoke suite (development only).
 *
 * Launched by electron/main.mjs when MITTI_SMOKE=1. Verifies, against the real running
 * dev server + preload + main process:
 *   - window loads the dev server, security defaults intact
 *   - raw window.mitti IPC surface (platform info, fs, secrets, prefs, http, SSE stream)
 *   - the actual src/platform bridge wrapper (dynamic import from the Vite dev server)
 *   - mitti-media:// byte-range protocol for <video> scrubbing (prefix/mid/suffix/416/404)
 *   - app menu exists and menu actions reach the renderer
 *   - httpSse + multipart (httpForm) work end to end
 *
 * Writes a JSON report to MITTI_SMOKE_OUT (default <userData>/smoke-results.json) and
 * exits 0 only when every check passes.
 */
import { app, Menu, protocol } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function startSseServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write('event: greeting\ndata: alpha\n\n');
      setTimeout(() => res.write(': keep-alive comment\n\ndata: beta\n\n'), 25);
      setTimeout(() => {
        res.write('data: gamma\n\n');
        res.end();
      }, 60);
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/events` });
    });
  });
}

function startFormServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            contentType: req.headers['content-type'] || '',
            method: req.method,
            bodyLength: body.length,
            body,
          }),
        );
      });
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/upload` });
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs, label) {
  const started = Date.now();
  for (;;) {
    if (await predicate()) return;
    if (Date.now() - started > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await delay(50);
  }
}

function waitForLoad(win, timeoutMs = 20_000) {
  return new Promise((resolve, reject) => {
    if (win.isDestroyed()) return reject(new Error('window destroyed'));
    if (!win.webContents.isLoading()) return resolve();
    const timer = setTimeout(() => reject(new Error('timeout waiting for page reload')), timeoutMs);
    win.webContents.once('did-finish-load', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

// ---------------------------------------------------------------------------
// A. Raw preload/IPC checks — executed in the real dev-server page
// ---------------------------------------------------------------------------

async function rawBridgeChecks(params) {
  const results = [];
  const record = async (name, fn) => {
    try {
      const detail = await fn();
      results.push({ name, ok: true, detail: detail === undefined ? 'ok' : detail });
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
      results.push({ name, ok: false, error: message });
    }
  };
  const mitti = window.mitti;

  await record('raw-bridge-present', () => {
    if (!mitti || typeof mitti.invoke !== 'function') throw new Error('window.mitti.invoke missing');
    if (typeof mitti.invokeStream !== 'function') throw new Error('window.mitti.invokeStream missing');
    return { platform: mitti.platform, version: mitti.version, userData: !!mitti.userData };
  });

  await record('raw-platform-info', async () => {
    const info = await mitti.invoke('platform:info');
    if (!info || typeof info !== 'object') throw new Error('empty platform:info');
    if (typeof info.version !== 'string' || info.version.length === 0) throw new Error('no version');
    if (typeof info.autosaveDir !== 'string' || !info.autosaveDir.includes('autosave')) {
      throw new Error('autosaveDir not exposed');
    }
    return { platform: info.platform, version: info.version, autosaveDir: info.autosaveDir, isPackaged: info.isPackaged };
  });

  await record('raw-fs-stat', async () => {
    const stat = await mitti.invoke('fs:stat', params.fixturePath);
    if (!stat || stat.size !== params.fixtureSize) throw new Error(`size ${stat && stat.size} != ${params.fixtureSize}`);
    if (stat.mime !== 'video/mp4') throw new Error(`unexpected mime ${stat.mime}`);
    return { size: stat.size, mime: stat.mime };
  });

  await record('raw-http-sse', async () => {
    const chunks = [];
    let meta = null;
    const final = await mitti.invokeStream(
      'http:sse',
      { url: params.sseUrl, method: 'GET', headers: { accept: 'text/event-stream' } },
      (message) => {
        if (message.kind === 'meta') meta = message;
        if (message.kind === 'chunk') chunks.push(message.chunk);
      },
    );
    const data = chunks
      .join('')
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());
    if (!meta || meta.status !== 200) throw new Error(`bad stream meta ${JSON.stringify(meta)}`);
    if (data.join('|') !== 'alpha|beta|gamma') throw new Error(`bad stream data ${JSON.stringify(data)}`);
    return { events: meta.status, data, final: final && final.status };
  });

  return results;
}

// ---------------------------------------------------------------------------
// B. src/platform wrapper checks — dynamic import of the real bridge module
// ---------------------------------------------------------------------------

async function platformWrapperChecks(params) {
  const results = [];
  const record = async (name, fn) => {
    try {
      const detail = await fn();
      results.push({ name, ok: true, detail: detail === undefined ? 'ok' : detail });
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
      results.push({ name, ok: false, error: message });
    }
  };
  const module = window.__mittiPlatformModule;
  if (!module) {
    return [{ name: 'platform-module', ok: false, error: 'bridge module was not imported' }];
  }

  const sha256 = async (buffer) => {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  };

  await record('platform-module-exports', () => {
    const expected = ['getPlatform', 'platform', 'getPlatformCapabilities', 'createPlatform'];
    const missing = expected.filter((name) => !(name in module));
    if (missing.length) throw new Error(`missing exports: ${missing.join(', ')}`);
    return { exports: Object.keys(module).sort() };
  });

  const platform = module.getPlatform();
  const capabilities = module.getPlatformCapabilities();

  await record('platform-capabilities', () => {
    if (capabilities.shell !== 'electron') throw new Error(`shell ${capabilities.shell}`);
    if (capabilities.isDesktop !== true) throw new Error('isDesktop should be true');
    if (capabilities.isMobile !== false) throw new Error('isMobile should be false');
    if (capabilities.canSaveFiles !== true) throw new Error('canSaveFiles should be true');
    if (capabilities.canRevealFiles !== true) throw new Error('canRevealFiles should be true');
    if (capabilities.secretStorage !== 'os-encrypted') throw new Error('secretStorage should be os-encrypted');
    if (capabilities.mediaProtocol !== 'mitti-media') throw new Error('mediaProtocol should be mitti-media');
    if (capabilities.httpStreaming !== true) throw new Error('httpStreaming should be true');
    if (capabilities.httpMultipart !== true) throw new Error('httpMultipart should be true');
    return capabilities;
  });

  await record('platform-info-version', () => {
    if (typeof platform.info.appVersion !== 'string' || platform.info.appVersion.length === 0) {
      throw new Error('appVersion missing');
    }
    if (platform.info.isDesktop !== true) throw new Error('info.isDesktop should be true');
    if (!platform.info.webCodecs) throw new Error('WebCodecs should be available in Electron 38');
    return {
      os: platform.info.os,
      appVersion: platform.info.appVersion,
      webCodecs: platform.info.webCodecs,
    };
  });

  await record('platform-autosave-dir', async () => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (platform.autosaveDir) {
        return { autosaveDir: platform.autosaveDir, directoryExposed: true };
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('autosaveDir was not populated by platform:info');
  });

  await record('platform-read-write-text', async () => {
    const payload = `{"bridge":true,"at":"${new Date().toISOString()}"}`;
    await platform.writeTextFile(params.tmpTextPath, payload);
    const read = await platform.readTextFile(params.tmpTextPath);
    if (read !== payload) throw new Error('write/read mismatch');
    const pkg = JSON.parse(await platform.readTextFile(params.packageJsonPath));
    if (pkg.name !== 'mittimotion') throw new Error('readTextFile(package.json) unexpected');
    return { path: params.tmpTextPath, bytes: read.length };
  });

  await record('platform-media-protocol', async () => {
    const mediaUrl = platform.mediaUrl(params.fixturePath);
    if (!mediaUrl.startsWith('mitti-media://file/?p=')) throw new Error(`unexpected mediaUrl ${mediaUrl}`);
    const fullResponse = await fetch(mediaUrl);
    if (fullResponse.status !== 200) throw new Error(`full GET status ${fullResponse.status}`);
    if (fullResponse.headers.get('accept-ranges') !== 'bytes') throw new Error('Accept-Ranges missing');
    const full = await fullResponse.arrayBuffer();
    if (full.byteLength !== params.fixtureSize) throw new Error('full body length mismatch');
    const fullBytes = new Uint8Array(full);
    const fullHash = await sha256(full);

    const prefixResponse = await fetch(mediaUrl, { headers: { Range: 'bytes=0-1023' } });
    if (prefixResponse.status !== 206) throw new Error(`prefix status ${prefixResponse.status}`);
    const contentRange = prefixResponse.headers.get('content-range');
    if (!/^bytes 0-1023\/\d+$/.test(contentRange || '')) throw new Error(`bad Content-Range ${contentRange}`);
    const prefix = new Uint8Array(await prefixResponse.arrayBuffer());
    for (let index = 0; index < 1024; index += 1) {
      if (prefix[index] !== fullBytes[index]) throw new Error('prefix bytes differ from full body');
    }

    const middleStart = Math.floor(params.fixtureSize / 2);
    const middleResponse = await fetch(mediaUrl, { headers: { Range: `bytes=${middleStart}-${middleStart + 4095}` } });
    if (middleResponse.status !== 206) throw new Error(`middle status ${middleResponse.status}`);
    const middle = new Uint8Array(await middleResponse.arrayBuffer());
    if (middle.length !== 4096) throw new Error('middle length');
    for (let index = 0; index < 4096; index += 1) {
      if (middle[index] !== fullBytes[middleStart + index]) throw new Error('middle bytes differ');
    }

    const suffixResponse = await fetch(mediaUrl, { headers: { Range: 'bytes=-512' } });
    if (suffixResponse.status !== 206) throw new Error(`suffix status ${suffixResponse.status}`);
    const suffix = new Uint8Array(await suffixResponse.arrayBuffer());
    if (suffix.length !== 512) throw new Error('suffix length');
    for (let index = 0; index < 512; index += 1) {
      if (suffix[index] !== fullBytes[fullBytes.length - 512 + index]) throw new Error('suffix bytes differ');
    }

    const invalidResponse = await fetch(mediaUrl, { headers: { Range: `bytes=${params.fixtureSize + 1000}-` } });
    if (invalidResponse.status !== 416) throw new Error(`expected 416, got ${invalidResponse.status}`);

    const missingResponse = await fetch(`mitti-media://file/?p=${encodeURIComponent(params.missingPath)}`);
    if (missingResponse.status !== 404) throw new Error(`expected 404, got ${missingResponse.status}`);

    return { contentRange, sha256: fullHash, bytesVerified: 1024 + 4096 + 512, statuses: [200, 206, 416, 404] };
  });

  await record('platform-read-bytes', async () => {
    const bytes = await platform.readBytes(params.fixturePath);
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== params.fixtureSize) {
      throw new Error('readBytes payload unexpected');
    }
    const hash = await sha256(bytes);
    if (hash !== params.fixtureSha256) throw new Error('readBytes SHA-256 mismatch');
    return { bytes: bytes.byteLength, sha256: hash };
  });

  await record('platform-secrets', async () => {
    const ref = 'smoke.bridge.secret';
    await platform.setSecret(ref, 'sk-smoke-bridge-not-real');
    const got = await platform.getSecret(ref);
    if (got !== 'sk-smoke-bridge-not-real') throw new Error('getSecret mismatch');
    await platform.deleteSecret(ref);
    if ((await platform.getSecret(ref)) !== null) throw new Error('deleteSecret failed');
    return { ref, atRest: 'os-encrypted' };
  });

  await record('platform-preferences', async () => {
    await platform.setPreference('smoke.bridge.pref', 'value-7');
    const got = await platform.getPreference('smoke.bridge.pref');
    if (got !== 'value-7') throw new Error('preference mismatch');
    return 'value-7';
  });

  await record('platform-http', async () => {
    const response = await platform.http({ url: `${params.devUrl}/`, method: 'GET', headers: {} });
    if (!response.ok || response.status !== 200) throw new Error(`status ${response.status}`);
    if (!String(response.text).includes('id="root"')) throw new Error('unexpected dev server body');
    return { status: response.status, bytes: response.text.length };
  });

  await record('platform-http-sse', async () => {
    const result = await platform.httpSse({
      url: params.sseUrl,
      method: 'GET',
      headers: { accept: 'text/event-stream' },
    });
    if (result.status !== 200 || !result.ok) throw new Error(`status ${result.status}`);
    const events = [];
    const timeout = new Promise((_resolve, reject) => setTimeout(() => reject(new Error('SSE timeout')), 10_000));
    const collect = (async () => {
      for await (const event of result.events) events.push(event);
    })();
    await Promise.race([collect, timeout]);
    const payload = events.map((event) => event.data).join('|');
    if (payload !== 'alpha|beta|gamma') throw new Error(`unexpected SSE payload ${payload}`);
    const named = events.filter((event) => event.event).map((event) => event.event);
    if (!named.includes('greeting')) throw new Error('named SSE event missing');
    return { status: result.status, data: payload, events: events.length };
  });

  await record('platform-http-multipart', async () => {
    const form = new FormData();
    form.append('model', 'whisper-1');
    form.append('file', new Blob(['hello audio bytes'], { type: 'audio/wav' }), 'audio.wav');
    const response = await platform.httpForm({ url: params.formUrl, method: 'POST', headers: {}, form });
    if (response.status !== 200) throw new Error(`status ${response.status}`);
    const echo = JSON.parse(response.text);
    if (!String(echo.contentType).includes('multipart/form-data; boundary=')) {
      throw new Error(`bad content-type ${echo.contentType}`);
    }
    if (!echo.body.includes('name="model"') || !echo.body.includes('whisper-1')) {
      throw new Error('multipart text field missing');
    }
    if (!echo.body.includes('name="file"; filename="audio.wav"') || !echo.body.includes('hello audio bytes')) {
      throw new Error('multipart file part missing');
    }
    return { contentType: echo.contentType.split(';')[0], bodyLength: echo.bodyLength };
  });

  return results;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export async function runSmoke({ window, app: electronApp, devUrl, sendMenuAction, allowPath }) {
  const startedAt = new Date().toISOString();
  const results = [];
  const record = async (name, fn) => {
    try {
      const detail = await fn();
      results.push({ name, ok: true, detail: detail === undefined ? 'ok' : detail });
    } catch (error) {
      results.push({ name, ok: false, error: error?.message ? String(error.message) : String(error) });
    }
  };

  const fixturePath = path.join(ROOT, 'tests', 'fixtures', 'test-10s.mp4');
  const packageJsonPath = path.join(ROOT, 'package.json');
  const missingPath = path.join(ROOT, 'tests', 'fixtures', 'does-not-exist.mp4');
  const tmpTextPath = path.join(electronApp.getPath('temp'), `mitti-smoke-${Date.now()}.json`);
  // The main-process path allowlist trusts only dialog picks + app-owned roots, so the
  // smoke harness explicitly authorizes the fixtures it is about to exercise. This is a
  // smoke-only hook and does not weaken the allowlist for the app itself.
  if (typeof allowPath === 'function') {
    for (const candidate of [fixturePath, packageJsonPath, missingPath, tmpTextPath]) allowPath(candidate);
  }
  let fixtureSize = 0;
  let fixtureSha256 = '';
  try {
    const fixture = await fs.readFile(fixturePath);
    fixtureSize = fixture.byteLength;
    fixtureSha256 = crypto.createHash('sha256').update(fixture).digest('hex');
  } catch (error) {
    results.push({ name: 'fixture-available', ok: false, error: `missing ${fixturePath}: ${error.message}` });
  }

  const sse = await startSseServer();
  const form = await startFormServer();
  const outPath = process.env.MITTI_SMOKE_OUT || path.join(electronApp.getPath('userData'), 'smoke-results.json');
  const platformModuleUrl = `${devUrl.replace(/\/$/, '')}/src/platform/index.ts`;

  const overallTimeout = setTimeout(() => {
    console.error('[smoke] overall timeout');
    electronApp.exit(1);
  }, 150_000);

  try {
    await waitFor(() => !window.isDestroyed() && !window.webContents.isLoading(), 25_000, 'dev server page load');

    await record('window-loaded-dev-server', () => {
      const url = window.webContents.getURL();
      if (!url.startsWith(devUrl)) throw new Error(`window URL ${url} != ${devUrl}`);
      return { url, title: window.getTitle(), visible: window.isVisible() };
    });

    await record('security-defaults', () => {
      const prefs = window.webContents.getLastWebPreferences?.() || {};
      if (prefs.contextIsolation !== true) throw new Error('contextIsolation is not true');
      if (prefs.sandbox !== true) throw new Error('sandbox is not true');
      if (prefs.nodeIntegration !== false) throw new Error('nodeIntegration is not false');
      if (prefs.webSecurity !== true) throw new Error('webSecurity is not true');
      return {
        contextIsolation: prefs.contextIsolation,
        sandbox: prefs.sandbox,
        nodeIntegration: prefs.nodeIntegration,
        webSecurity: prefs.webSecurity,
        devToolsInDev: prefs.devTools,
      };
    });

    await record('media-protocol-handled', async () => {
      const handled = await protocol.isProtocolHandled('mitti-media');
      if (!handled) throw new Error('mitti-media not handled');
      return handled;
    });

    await record('app-menu', () => {
      const menu = Menu.getApplicationMenu();
      if (!menu) throw new Error('no application menu');
      const labels = menu.items.map((item) => item.label);
      for (const label of ['File', 'Edit', 'View', 'Help']) {
        if (!labels.includes(label)) throw new Error(`menu missing ${label}: got ${labels.join(', ')}`);
      }
      const file = menu.items.find((item) => item.label === 'File');
      const fileItems = file?.submenu?.items || [];
      const fileLabels = fileItems.map((item) => item.label);
      for (const label of ['Open Project…', 'Import Media…', 'Save', 'Save As…', 'Export Video…']) {
        if (!fileLabels.includes(label)) throw new Error(`File menu missing ${label}`);
      }
      return {
        labels,
        fileItems: fileLabels,
        accelerators: fileItems.map((item) => item.accelerator).filter(Boolean),
      };
    });

    await record('menu-event-delivery', async () => {
      await window.webContents.executeJavaScript(
        `window.__mittiSmokeMenu = null;
         window.__mittiSmokeUnsub = window.mitti.on('app:menu', (action) => { window.__mittiSmokeMenu = action; });
         true;`,
      );
      sendMenuAction('smoke:ping');
      await waitFor(
        async () => (await window.webContents.executeJavaScript('window.__mittiSmokeMenu')) === 'smoke:ping',
        5_000,
        'menu action delivery',
      );
      await window.webContents.executeJavaScript('window.__mittiSmokeUnsub && window.__mittiSmokeUnsub(); true;');
      return 'app:menu routed to renderer';
    });

    // Import the real bridge module from the Vite dev server. A first import can trigger
    // Vite dependency pre-bundling, which reloads the page; retry once after the reload.
    await record('platform-module-warmup', async () => {
      const importScript = `import(${JSON.stringify(platformModuleUrl)})
        .then((module) => { window.__mittiPlatformModule = module; return { ok: true, exports: Object.keys(module).length }; })
        .catch((error) => ({ ok: false, error: String((error && error.message) || error) }))`;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        let outcome;
        try {
          outcome = await Promise.race([
            window.webContents.executeJavaScript(importScript, true),
            delay(30_000).then(() => ({ ok: false, error: 'timeout' })),
          ]);
        } catch (error) {
          outcome = { ok: false, error: error?.message ? String(error.message) : String(error) };
        }
        if (outcome && outcome.ok) return { attempt, exports: outcome.exports };
        await waitForLoad(window).catch(() => undefined);
        await delay(1_000);
      }
      throw new Error('could not import src/platform/index.ts from the dev server');
    });

    const rawResults = await window.webContents.executeJavaScript(
      `(${rawBridgeChecks.toString()})(${JSON.stringify({ fixturePath, fixtureSize, packageJsonPath, sseUrl: sse.url })})`,
      true,
    );
    if (Array.isArray(rawResults)) results.push(...rawResults);

    const wrapperResults = await window.webContents.executeJavaScript(
      `(${platformWrapperChecks.toString()})(${JSON.stringify({
        fixturePath,
        fixtureSize,
        fixtureSha256,
        missingPath,
        packageJsonPath,
        devUrl,
        sseUrl: sse.url,
        formUrl: form.url,
        tmpTextPath,
      })})`,
      true,
    );
    if (Array.isArray(wrapperResults)) results.push(...wrapperResults);
    else results.push({ name: 'platform-wrapper-checks', ok: false, error: 'no results returned' });
  } catch (error) {
    results.push({ name: 'smoke-harness', ok: false, error: error?.message ? String(error.message) : String(error) });
  } finally {
    clearTimeout(overallTimeout);
    sse.server.close();
    form.server.close();
  }

  const failures = results.filter((check) => !check.ok).length;
  const summary = {
    startedAt,
    finishedAt: new Date().toISOString(),
    devUrl,
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    fixture: { path: fixturePath, size: fixtureSize, sha256: fixtureSha256 },
    total: results.length,
    failures,
    checks: results,
  };
  await fs.writeFile(outPath, JSON.stringify(summary, null, 2), 'utf8').catch((error) => {
    console.error('[smoke] could not write report', error);
  });
  console.log(`SMOKE_RESULTS_FILE ${outPath}`);
  console.log(JSON.stringify({ total: summary.total, failures, checks: results }, null, 2));
  setTimeout(() => electronApp.exit(failures === 0 ? 0 : 1), 100);
}
