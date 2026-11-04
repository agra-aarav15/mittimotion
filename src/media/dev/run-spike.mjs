#!/usr/bin/env node
/**
 * M0 spike runner — serves src/media/dev/spike.html from a temporary Vite dev server
 * (ephemeral port; never 5173), drives it in a real Chrome via Playwright, writes the
 * encoded files, runs ffprobe on them and prints the evidence.
 *
 * Usage: node src/media/dev/run-spike.mjs
 * Requires: generated fixtures (`pnpm fixtures`), Chrome installed, ffprobe on PATH.
 *
 * Note: port 5173 is NOT used — the Lead owns the app dev server there, and it may be
 * occupied by unrelated processes. This harness only needs Vite's module pipeline.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer as createViteServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const fixture = path.join(root, 'tests', 'fixtures', 'test-10s.mp4');
const outDir = path.join(os.tmpdir(), 'mittimotion-spike');

fs.mkdirSync(outDir, { recursive: true });

if (!fs.existsSync(fixture)) {
  console.error(`[spike] missing fixture: ${fixture}\n[spike] run: node scripts/fixtures.mjs`);
  process.exit(1);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function ffprobeJson(filePath) {
  const res = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath],
    { encoding: 'utf8' },
  );
  if (res.error) throw new Error(`ffprobe not runnable: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`ffprobe exited ${res.status}: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

function ffprobeText(filePath) {
  const res = spawnSync('ffprobe', ['-hide_banner', filePath], { encoding: 'utf8' });
  return `${res.stdout}${res.stderr}`.trim();
}

const fail = (message) => {
  console.error(`[spike] FAILED: ${message}`);
  process.exit(1);
};

let vite;
let browser;
try {
  // Temporary Vite server so spike.html gets the real app module pipeline (TS + mediabunny).
  const port = await freePort();
  vite = await createViteServer({
    configFile: path.join(root, 'vite.config.ts'),
    root,
    logLevel: 'warn',
    server: { host: '127.0.0.1', port, strictPort: false },
  });
  await vite.listen();
  const pageUrl = process.env.SPIKE_URL || `http://127.0.0.1:${port}/src/media/dev/spike.html`;
  console.log(`[spike] temporary Vite server on port ${port}`);

  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    console.log('[spike] browser: installed Chrome');
  } catch (err) {
    console.warn(`[spike] Chrome channel unavailable (${err.message}); using Playwright Chromium`);
    browser = await chromium.launch({ headless: true });
  }

  const page = await browser.newPage();
  page.on('console', (msg) => console.log(msg.text()));
  page.on('pageerror', (err) => console.error('[pageerror]', err.message));
  page.on('requestfailed', (req) =>
    console.error(`[requestfailed] ${req.url()} ${req.failure()?.errorText ?? ''}`),
  );

  console.log(`[spike] opening ${pageUrl}`);
  const response = await page.goto(pageUrl, { waitUntil: 'load', timeout: 120_000 });
  if (!response || !response.ok()) {
    fail(`harness page did not load (${response ? response.status() : 'no response'})`);
  }

  await page.waitForFunction(() => window.__SPIKE__?.ready === true, null, { timeout: 120_000 });
  console.log('[spike] harness ready; uploading fixture');
  await page.setInputFiles('#file', fixture);

  await page.waitForFunction(() => window.__SPIKE__?.done === true, null, { timeout: 600_000 });

  const report = await page.evaluate(() => window.__SPIKE__.report);
  const error = await page.evaluate(() => window.__SPIKE__.error ?? null);
  const outputs = await page.evaluate(() =>
    window.__SPIKE__.outputs.map((o) => ({ name: o.name, mime: o.mime, bytes: o.bytes })),
  );

  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ error, report }, null, 2));
  if (error) fail(error);
  if (outputs.length === 0) fail('harness produced no output files');

  const evidence = [];
  for (let i = 0; i < outputs.length; i += 1) {
    const out = await page.evaluate((idx) => {
      const o = window.__SPIKE__.outputs[idx];
      return { name: o.name, mime: o.mime, base64: o.base64 };
    }, i);
    const filePath = path.join(outDir, out.name);
    fs.writeFileSync(filePath, Buffer.from(out.base64, 'base64'));
    const probe = ffprobeJson(filePath);
    const probeText = ffprobeText(filePath);
    fs.writeFileSync(path.join(outDir, `${out.name}.ffprobe.txt`), probeText);
    fs.writeFileSync(path.join(outDir, `${out.name}.ffprobe.json`), JSON.stringify(probe, null, 2));
    evidence.push({ name: out.name, mime: out.mime, path: filePath, bytes: fs.statSync(filePath).size, probe, probeText });
    console.log(`\n===== ${out.name} (${fs.statSync(filePath).size} bytes) =====`);
    console.log(probeText);
  }

  fs.writeFileSync(
    path.join(outDir, 'evidence.json'),
    JSON.stringify({ pageUrl, report, evidence: evidence.map(({ probeText, ...rest }) => rest) }, null, 2),
  );
  console.log(`\n[spike] PASS — outputs + report in ${outDir}`);
  console.log(`[spike] report: ${path.join(outDir, 'report.json')}`);
} finally {
  await browser?.close();
  await vite?.close();
}
