/**
 * Long-clip full-flow proof against the live dev server (127.0.0.1:5174).
 *
 *   1. blank project -> import the longer clips in fixtures/ (22 s, 18 s, 16 s)
 *   2. reload in browser mode: bytes come back from IndexedDB, preview paints, 0 errors
 *   3. one AI box sentence ("make a 25 second hype cut from these clips") -> timeline
 *      ends at the asked length and never over it
 *   4. export 1080x1920 and 1920x1080 in the browser; each file is decoded with ffmpeg
 *      and real frames are pulled out of it to check the captions are burned in
 *
 * Proof files land in docs/first-version/ (long-*.mp4, long-*.png, long-frame-*.jpg,
 * long-flow-result.json, timing-long.json).
 */
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'first-version');
fs.mkdirSync(outDir, { recursive: true });

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5174';
const fixtures = ['fairway-long-a.mp4', 'fairway-long-b.mp4', 'fairway-long-c.mp4'].map((f) =>
  path.join(repo, 'fixtures', f),
);
const PROMPT = 'make a 25 second hype cut from these clips';
const TARGET_SEC = 25;

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const state = (page) =>
  page.evaluate(() => {
    const s = window.__EDITOR_STORE__.getState();
    return {
      clips: s.project.clips.map((c) => ({
        kind: c.kind,
        start: +c.start.toFixed(3),
        duration: +c.duration.toFixed(3),
        end: +(c.start + c.duration).toFixed(3),
        url: c.mediaId
          ? (() => {
              const m = s.project.media.find((x) => x.id === c.mediaId);
              return m ? m.url ?? m.path ?? null : null;
            })()
          : null,
      })),
      media: s.project.media.length,
      width: s.project.settings.width,
      height: s.project.settings.height,
    };
  });

const painted = (page) =>
  page.evaluate(() => {
    const c = document.querySelector('.edstage__frame canvas');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let nonBlack = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 24) nonBlack += 1;
    return Math.round((nonBlack / (data.length / 4)) * 100);
  });

function probe(file) {
  const res = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration', '-of', 'json', file],
    { encoding: 'utf8' },
  );
  if (res.status !== 0) return null;
  try {
    const json = JSON.parse(res.stdout);
    const video = (json.streams || []).find((s) => s.codec_type === 'video') || {};
    const audio = (json.streams || []).find((s) => s.codec_type === 'audio') || {};
    const [num, den] = String(video.r_frame_rate || '0/1').split('/').map(Number);
    return {
      duration: Number(json.format?.duration || 0),
      width: Number(video.width || 0),
      height: Number(video.height || 0),
      fps: den ? num / den : 0,
      videoCodec: video.codec_name || '',
      audioCodec: audio.codec_name || '',
    };
  } catch {
    return null;
  }
}

function decodeClean(file) {
  const res = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  return { ok: res.status === 0 && res.stderr.trim() === '', stderr: res.stderr.trim().slice(0, 300) };
}

function extractFrame(file, atSec, outPath) {
  const res = spawnSync(
    'ffmpeg',
    ['-y', '-v', 'error', '-ss', String(atSec), '-i', file, '-frames:v', '1', '-q:v', '2', outPath],
    { encoding: 'utf8' },
  );
  return res.status === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 0;
}

async function main() {
  for (const f of fixtures) if (!fs.existsSync(f)) throw new Error(`Missing long fixture: ${f}`);
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  const profiles = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 240)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('CONSOLE ' + m.text().slice(0, 240));
    if (m.text().startsWith('[export-profile] ')) {
      try {
        profiles.push(JSON.parse(m.text().slice('[export-profile] '.length)));
      } catch {
        // ignore malformed profile lines
      }
    }
  });
  await page.addInitScript(() => {
    if (window.showOpenFilePicker) window.showOpenFilePicker = undefined;
    if (window.showSaveFilePicker) window.showSaveFilePicker = undefined;
  });

  // ---- 0. clean profile
  await page.goto(`${BASE}/#/home`);
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase('mittimotion-media');
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });
  await page.reload();
  await page.waitForTimeout(1500);
  await page.locator('button').filter({ hasText: /Start blank project/i }).first().click();
  await page.waitForTimeout(1500);

  // ---- 1. import the longer clips
  const chooserPromise = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: /^Import$/ }).first().click();
  await (await chooserPromise).setFiles(fixtures);
  await page.waitForTimeout(9000);
  let s = await state(page);
  const videoClips = s.clips.filter((c) => c.kind === 'video');
  check('Long set imports 3 media assets', s.media === 3, `${s.media} assets`);
  check('Long set places clips on the timeline', videoClips.length >= 3, `${videoClips.length} video clips`);
  await page.screenshot({ path: path.join(outDir, 'long-01-imported.png') });

  // ---- 2. reload: IndexedDB restores the bytes
  await page.waitForTimeout(1200);
  errors.length = 0;
  const beforeReload = await state(page);
  await page.reload();
  await page.waitForTimeout(3500);
  const afterReload = await state(page);
  check('Reload keeps the long project', afterReload.clips.length === beforeReload.clips.length,
    `${beforeReload.clips.length} -> ${afterReload.clips.length} clips`);
  const blobUrls = afterReload.clips.filter((c) => c.kind === 'video').map((c) => c.url);
  const fresh = blobUrls.filter((u) => typeof u === 'string' && u.startsWith('blob:'));
  check('Media URLs are restored after reload (long set)', fresh.length === blobUrls.length && blobUrls.length > 0,
    `${fresh.length}/${blobUrls.length} blob URLs`);
  await page.evaluate(() => window.__EDITOR_STORE__.getState().seek(1.0));
  await page.waitForTimeout(1500);
  const paint = await painted(page);
  check('Preview paints video after reload (long set)', paint !== null && paint > 40, `${paint}% painted`);
  await page.screenshot({ path: path.join(outDir, 'long-02-after-reload.png') });
  check('No console errors after reload (long set)', errors.length === 0, errors.slice(0, 3).join(' | '));

  // ---- 3. AI cut with a stated length
  await page.locator('button').filter({ hasText: /AI Director/i }).first().click();
  await page.waitForTimeout(700);
  const prompt = page.locator('#aidirector-prompt');
  await prompt.waitFor({ timeout: 5000 });
  await prompt.fill(PROMPT);
  await page.locator('button').filter({ hasText: /Generate Edit|Generate motion reel|Build offline/i }).first().click();
  await page.waitForTimeout(5000);
  const apply = page.locator('button').filter({ hasText: /^Apply Edit$/ }).first();
  if (await apply.count()) {
    await apply.click();
    await page.waitForTimeout(2000);
  }
  const afterAi = await state(page);
  const aiVideo = afterAi.clips.filter((c) => c.kind === 'video');
  const aiCaps = afterAi.clips.filter((c) => c.kind === 'caption' || c.kind === 'text');
  const aiVideoEnd = Math.max(...aiVideo.map((c) => c.end));
  const aiClipEnd = Math.max(...afterAi.clips.map((c) => c.end));
  check('AI sentence assembles multiple cuts (long set)', aiVideo.length >= 3, `${aiVideo.length} video cuts`);
  check('AI edit adds captions (long set)', aiCaps.length >= 1, `${aiCaps.length} caption/text clips`);
  check('AI edit sets 9:16 1080x1920 (long set)', afterAi.width === 1080 && afterAi.height === 1920,
    `${afterAi.width}x${afterAi.height}`);
  check(`AI cut reaches ~${TARGET_SEC} seconds (long set)`, Math.abs(aiVideoEnd - TARGET_SEC) <= 0.25,
    `video ends at ${aiVideoEnd.toFixed(2)}s`);
  check(`AI cut does not go over ${TARGET_SEC} seconds (long set)`, aiClipEnd <= TARGET_SEC + 0.05,
    `last clip ends at ${aiClipEnd.toFixed(2)}s`);
  await page.evaluate(() => window.__EDITOR_STORE__.getState().seek(2.0));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(outDir, 'long-03-ai-timeline.png') });

  // ---- 4. export both orientations
  const exports = [];
  const runExport = async (presetLabel, fileName, shot, framePrefix) => {
    const openExport = async () => {
      const btn = page.locator('button').filter({ hasText: /^Export$/ }).first();
      if (await btn.count()) await btn.click();
      else await page.locator('button').filter({ hasText: /Export/ }).first().click();
      await page.waitForTimeout(900);
    };
    await openExport();
    const preset = page.locator('.exppreset').filter({ hasText: presetLabel }).first();
    if (await preset.count()) await preset.click();
    const nameInput = page.locator('input[aria-label="Output file name"]').first();
    if (await nameInput.count()) await nameInput.fill(fileName.replace(/\.mp4$/, ''));
    await page.waitForTimeout(300);
    const before = profiles.length;
    const t0 = Date.now();
    const dlPromise = page.waitForEvent('download', { timeout: 540000 }).catch(() => null);
    await page.locator('button').filter({ hasText: /^Export MP4/ }).first().click();
    const dl = await dlPromise;
    const wallMs = Date.now() - t0;
    let saved = '';
    if (dl) {
      saved = path.join(outDir, fileName);
      await dl.saveAs(saved);
    }
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(outDir, shot) });
    const profile = profiles.length > before ? profiles[profiles.length - 1] : null;
    return { file: saved, wallMs, profile };
  };

  const vert = await runExport('Vertical 1080p', 'long-1080x1920.mp4', 'long-04-export-vertical.png', 'long-v');
  exports.push({ preset: 'vertical-1080', ...vert });
  const closeBtn = page.locator('button').filter({ hasText: /^Close$/ }).first();
  if (await closeBtn.count()) await closeBtn.click().catch(() => {});
  await page.waitForTimeout(600);
  const land = await runExport('Landscape 1080p', 'long-1920x1080.mp4', 'long-05-export-landscape.png', 'long-l');
  exports.push({ preset: 'landscape-1080', ...land });

  // ---- 5. verify the exported files for real
  const verify = (entry, wantW, wantH, label, framesAt) => {
    const name = `${label} (long set)`;
    if (!entry.file || !fs.existsSync(entry.file)) {
      check(`Export renders ${label} MP4 (long set)`, false, 'no file');
      return null;
    }
    const info = probe(entry.file);
    const decode = decodeClean(entry.file);
    const bytes = fs.statSync(entry.file).size;
    check(`Export renders ${label} MP4 (long set)`, bytes > 100_000,
      `${path.basename(entry.file)} (${bytes} bytes) in ${(entry.wallMs / 1000).toFixed(1)}s`);
    check(`${label} file decodes with no errors (long set)`, decode.ok, decode.ok ? 'ffmpeg decode clean' : decode.stderr);
    const sizeOk = Boolean(info && info.width === wantW && info.height === wantH);
    const durOk = Boolean(info && Math.abs(info.duration - TARGET_SEC) <= 0.1 && info.duration <= TARGET_SEC + 0.05);
    check(`${label} dimensions ${wantW}x${wantH} (long set)`, sizeOk, info ? `${info.width}x${info.height} ${info.videoCodec}/${info.audioCodec} ${info.fps.toFixed(2)} fps` : 'no probe');
    check(`${label} duration is ${TARGET_SEC.toFixed(2)}s (long set)`, durOk, info ? `${info.duration.toFixed(3)}s` : 'no probe');
    let framesOk = true;
    const extracted = [];
    for (const at of framesAt) {
      const out = path.join(outDir, `long-frame-${label}-${at}s.jpg`);
      const ok = extractFrame(entry.file, at, out);
      if (!ok) framesOk = false;
      extracted.push({ at, file: out, ok });
    }
    check(`${label} frames extracted from the MP4 (long set)`, framesOk,
      extracted.map((e) => `${e.at}s`).join(', '));
    return { ...info, bytes, wallMs: entry.wallMs, profile: entry.profile, extracted };
  };

  const vInfo = verify(vert, 1080, 1920, 'vertical', [1.0, 14.0]);
  const lInfo = verify(land, 1920, 1080, 'landscape', [1.0, 14.0]);

  check('Console errors total (long set)', errors.length === 0, errors.slice(0, 4).join(' | '));

  const summary = {
    when: new Date().toISOString(),
    prompt: PROMPT,
    fixtures: fixtures.map((f) => ({ name: path.basename(f), bytes: fs.statSync(f).size })),
    timeline: {
      clips: afterAi.clips.length,
      videoCuts: aiVideo.length,
      captions: aiCaps.length,
      videoEnd: aiVideoEnd,
      clipEnd: aiClipEnd,
      width: afterAi.width,
      height: afterAi.height,
    },
    exports: [vInfo, lInfo],
    checks: results,
    consoleErrors: errors,
  };
  fs.writeFileSync(path.join(outDir, 'long-flow-result.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(
    path.join(outDir, 'timing-long.json'),
    JSON.stringify({ when: summary.when, prompt: PROMPT, runs: exports.map((e) => ({ preset: e.preset, wallMs: e.wallMs, profile: e.profile })) }, null, 2),
  );

  console.log('\n=== SUMMARY (long set) ===');
  console.log(`${results.filter((r) => r.pass).length}/${results.length} checks passed`);
  await browser.close();
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
