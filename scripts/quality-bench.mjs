#!/usr/bin/env node
/**
 * Visual quality bench: renders 5 real bench clips through the production
 * compositor/motion path in headless Chromium, measures render time, encodes
 * MP4s and 2x2 contact sheets into review/quality_bench/.
 *
 * Usage: node scripts/quality-bench.mjs <before|after>
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const phase = process.argv[2] === 'before' ? 'before' : 'after';
const outDir = path.join(root, 'review', 'quality_bench');
mkdirSync(outDir, { recursive: true });

const PORT = phase === 'before' ? 5197 : 5198;
const BASE = `http://127.0.0.1:${PORT}`;
const ffmpeg = process.env.FFMPEG || 'ffmpeg';

const WORDS = [
  { start: 0, word: 'THIS' },
  { start: 0.42, word: 'IS' },
  { start: 0.84, word: 'THE' },
  { start: 1.24, word: 'HOOK' },
  { start: 1.68, word: 'THAT' },
  { start: 2.08, word: 'STOPS' },
  { start: 2.52, word: 'THE' },
  { start: 2.92, word: 'SCROLL' },
];

const SOURCE_SPECS = [
  { id: 'bench-landscape', file: 'tests/fixtures/test-10s.mp4', width: 640, height: 360 },
  { id: 'bench-vertical', file: 'tests/fixtures/test-vertical.mp4', width: 360, height: 640 },
  { id: 'bench-scenes', file: 'tests/fixtures/test-scenes.mp4', width: 640, height: 360 },
  // Real 1080x1920 phone footage on this laptop for the split-screen clip.
  // Seek past the dark fade-in so every panel has a usable real crop at t=0.
  {
    id: 'bench-real',
    file: process.env.BENCH_REAL_CLIP || path.join(os.homedir(), 'Desktop', 'pro x v5', '8e96829c_1.mp4'),
    width: 540,
    height: 960,
    seek: 0.5,
  },
];

function extractSources(tmp) {
  const sources = {};
  for (const spec of SOURCE_SPECS) {
    const dir = path.join(tmp, spec.id);
    mkdirSync(dir, { recursive: true });
    const res = spawnSync(
      ffmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        ...(spec.seek ? ['-ss', String(spec.seek)] : []),
        '-i',
        path.isAbsolute(spec.file) ? spec.file : path.join(root, spec.file),
        '-vf',
        `fps=30,scale=${spec.width}:${spec.height}`,
        '-frames:v',
        '121',
        '-q:v',
        '4',
        path.join(dir, 'frame-%04d.jpg'),
      ],
      { stdio: 'inherit' },
    );
    if (res.status !== 0) throw new Error(`ffmpeg frame extract failed for ${spec.id}`);
    const files = readdirSync(dir).filter((name) => name.endsWith('.jpg')).sort();
    const frames = files.map((name) => `data:image/jpeg;base64,${readFileSync(path.join(dir, name)).toString('base64')}`);
    sources[spec.id] = { kind: 'video', width: spec.width, height: spec.height, fps: 30, frames };
  }
  const imageData = readFileSync(path.join(root, 'tests/fixtures/test-image.png')).toString('base64');
  sources['bench-image'] = {
    kind: 'image',
    width: 800,
    height: 600,
    fps: 30,
    frames: [`data:image/png;base64,${imageData}`],
  };
  return sources;
}

async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`dev server not ready at ${url}`);
}

async function ensureServer() {
  const require = createRequire(import.meta.url);
  const viteEntry = require.resolve('vite');
  const { createServer } = await import(pathToFileURL(viteEntry).href);
  const server = await createServer({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: PORT, strictPort: true },
  });
  await server.listen();
  await waitForServer(`${BASE}/src/ui/dev/quality-bench.html`);
  return server;
}

function encodeMp4(jpegs, file) {
  const res = spawnSync(
    ffmpeg,
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      '-framerate',
      '30',
      '-i',
      '-',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-movflags',
      '+faststart',
      file,
    ],
    { input: Buffer.concat(jpegs.map((data) => Buffer.from(data, 'base64'))), maxBuffer: 64 * 1024 * 1024 },
  );
  if (res.status !== 0) throw new Error(`ffmpeg encode failed: ${res.stderr?.toString()}`);
}

async function main() {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'mitti-quality-bench-'));
  const server = await ensureServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const sources = extractSources(tmp);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await page.goto(`${BASE}/src/ui/dev/quality-bench.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__benchReady === true, null, { timeout: 30000 });
    const result = await page.evaluate(
      (config) => window.__renderBench(config),
      { capture: true, sources, words: WORDS },
    );
    if (errors.length > 0) console.error('page errors:', errors.slice(0, 8));
    const summary = [];
    for (const clip of result.clips) {
      const mp4 = phase === 'after' ? path.join(outDir, `${clip.name}.mp4`) : path.join(tmp, `${clip.name}.mp4`);
      const encodeStarted = performance.now();
      encodeMp4(clip.jpegs ?? [], mp4);
      const encodeMs = performance.now() - encodeStarted;
      const row = {
        name: clip.name,
        width: clip.width,
        height: clip.height,
        frames: clip.frames,
        totalMs: clip.totalMs,
        avgMs: clip.avgMs,
        captureMs: clip.captureMs,
        encodeMs: Math.round(encodeMs * 10) / 10,
        renderMs: Math.round((clip.totalMs + encodeMs) * 10) / 10,
        exportMs: Math.round((clip.totalMs + clip.captureMs + encodeMs) * 10) / 10,
      };
      summary.push(row);
      console.log(
        `${clip.name} (${clip.width}x${clip.height}): ${clip.totalMs.toFixed(1)} ms frames + ${encodeMs.toFixed(1)} encode = ${row.renderMs.toFixed(1)} ms render`,
      );
      if (phase === 'after' && clip.sheetPng) {
        const sheet = path.join(outDir, `${clip.name}.sheet.png`);
        writeFileSync(sheet, Buffer.from(clip.sheetPng.split(',')[1], 'base64'));
      }
    }
    console.log('detected beats:', result.beats.join(', '));
    const timesPath = path.join(outDir, `times-${phase}.json`);
    // A fresh run fully replaces the previous record: no min-merging stale
    // preview-resolution times into real export-resolution measurements.
    const clips = summary;
    const record = { phase, measuredAt: new Date().toISOString(), platform: process.platform, exportSettings: '1080x1920 portrait / 1920x1080 landscape at 30 fps', clips, beats: result.beats };
    writeFileSync(timesPath, JSON.stringify(record, null, 2));
    if (phase === 'after') {
      const beforePath = path.join(outDir, 'times-before.json');
      if (existsSync(beforePath)) {
        const before = JSON.parse(readFileSync(beforePath, 'utf8'));
        const merged = summary.map((clip) => {
          const beforeClip = before.clips.find((entry) => entry.name === clip.name);
          const comparable =
            beforeClip && beforeClip.width === clip.width && beforeClip.height === clip.height;
          const beforeRender = comparable
            ? (beforeClip.renderMs ?? (beforeClip.totalMs + (beforeClip.encodeMs ?? 0)))
            : null;
          const increasePct = beforeRender ? ((clip.renderMs - beforeRender) / beforeRender) * 100 : null;
          return {
            ...clip,
            beforeMs: beforeRender,
            increasePct: increasePct === null ? null : Math.round(increasePct * 10) / 10,
          };
        });
        writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(merged, null, 2));
      }
    }
  } finally {
    await browser.close();
    if (server) await server.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
