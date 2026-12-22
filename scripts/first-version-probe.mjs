/**
 * First-version proof run against the live dev server (127.0.0.1:5174).
 *
 *   1. blank project -> import 3 real clips -> timeline -> play + scrub
 *   2. split + delete + undo on the timeline
 *   3. reload in browser mode: media bytes come back from IndexedDB, preview
 *      paints video, console stays at 0 errors
 *   4. one AI box sentence ("make a 20 second hype cut from these clips") ->
 *      assembled timeline with captions, cut length ~20s and never over
 *   5. export vertical 1080x1920 + landscape 1920x1080 MP4 after the reload
 *
 * Screenshots + exported files land in docs/first-version/.
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'first-version');
fs.mkdirSync(outDir, { recursive: true });

const BASE = 'http://127.0.0.1:5174';
const fixtures = ['test-10s.mp4', 'test-scenes.mp4', 'test-vertical.mp4'].map((f) =>
  path.join(repo, 'tests', 'fixtures', f),
);

/** A 20 s browser export must finish under this wall-clock target (ms). */
const EXPORT_TARGET_MS = 60_000;
const results = [];
const profiles = [];
const exportRuns = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const state = (page) =>
  page.evaluate(() => {
    const s = window.__EDITOR_STORE__.getState();
    const clips = s.project.clips.map((c) => ({
      id: c.id,
      kind: c.kind,
      trackId: c.trackId,
      start: +c.start.toFixed(3),
      duration: +c.duration.toFixed(3),
      end: +(c.start + c.duration).toFixed(3),
      mediaId: c.mediaId,
      url: c.mediaId
        ? (() => {
            const m = s.project.media.find((x) => x.id === c.mediaId);
            return m ? m.url ?? m.path ?? null : null;
          })()
        : null,
      label: c.label || c.text?.text || '',
    }));
    return {
      name: s.project.name,
      clips,
      media: s.project.media.length,
      time: s.playback.time,
      playing: s.playback.playing,
      width: s.project.settings.width,
      height: s.project.settings.height,
    };
  });

/** Share of painted (non-near-black) pixels on the program monitor canvas. */
const painted = (page) =>
  page.evaluate(() => {
    const c = document.querySelector('.edstage__frame canvas');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let nb = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 24) nb += 1;
    return Math.round((nb / (data.length / 4)) * 100);
  });

async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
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

  // ---- 0. fresh browser profile: clean state, home screen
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
  await page.screenshot({ path: path.join(outDir, '01-home.png') });
  check('Home screen renders', (await page.locator('button').filter({ hasText: /Start blank project/i }).count()) > 0);

  // ---- 1. blank project + import 3 real clips
  await page.locator('button').filter({ hasText: /Start blank project/i }).first().click();
  await page.waitForTimeout(1500);
  check('Blank project opens the editor', (await page.evaluate(() => location.hash)).startsWith('#/editor'));

  const chooserPromise = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: /^Import$/ }).first().click();
  await (await chooserPromise).setFiles(fixtures);
  await page.waitForTimeout(6000);

  let s = await state(page);
  const videoClips = s.clips.filter((c) => c.kind === 'video');
  check('Import adds 3 media assets', s.media === 3, `${s.media} assets`);
  check('Import places clips on the timeline', videoClips.length >= 3, `${videoClips.length} video clips`);
  await page.screenshot({ path: path.join(outDir, '02-imported-timeline.png') });

  // ---- play + scrub
  const t0 = (await state(page)).time;
  await page.locator('.edtransport__play').click();
  await page.waitForTimeout(1400);
  const tPlaying = await state(page);
  await page.locator('.edtransport__play').click();
  await page.waitForTimeout(200);
  check('Play advances the playhead', tPlaying.playing && tPlaying.time > t0 + 0.5, `${t0.toFixed(2)}s -> ${tPlaying.time.toFixed(2)}s`);

  const ruler = page.locator('.edtl__ruler, .tlruler, [class*="ruler"]').first();
  const box = await ruler.boundingBox().catch(() => null);
  let scrubOk = false;
  let scrubDetail = 'no ruler box';
  if (box) {
    await page.mouse.click(box.x + box.width * 0.45, box.y + box.height / 2);
    await page.waitForTimeout(300);
    const tScrub = (await state(page)).time;
    scrubOk = Math.abs(tScrub - tPlaying.time) > 0.2;
    scrubDetail = `clicked ruler -> ${tScrub.toFixed(2)}s`;
  }
  check('Scrub seeks the playhead', scrubOk, scrubDetail);

  // ---- 2. split + delete + undo
  await page.evaluate(() => window.__EDITOR_STORE__.getState().seek(2.5));
  await page.waitForTimeout(200);
  await page.locator('.tlclip').first().click();
  await page.waitForTimeout(250);
  const before = await state(page);
  await page.keyboard.press('s');
  await page.waitForTimeout(400);
  const afterSplit = await state(page);
  check('Split at playhead adds a clip', afterSplit.clips.length === before.clips.length + 1,
    `${before.clips.length} -> ${afterSplit.clips.length}`);

  await page.locator('.tlclip').nth(1).click();
  await page.waitForTimeout(200);
  await page.keyboard.press('Delete');
  await page.waitForTimeout(400);
  const afterDelete = await state(page);
  check('Delete removes the selected clip', afterDelete.clips.length === afterSplit.clips.length - 1,
    `${afterSplit.clips.length} -> ${afterDelete.clips.length}`);

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(400);
  const afterUndo = await state(page);
  check('Undo restores split + delete', afterUndo.clips.length === before.clips.length,
    `back to ${afterUndo.clips.length} clips`);
  // Make sure the edit is flushed to autosave before the reload.
  await page.waitForTimeout(1200);

  // ---- 3. reload in browser mode: IndexedDB bytes restore the media
  errors.length = 0;
  const beforeReload = await state(page);
  await page.reload();
  await page.waitForTimeout(3000);
  const afterReload = await state(page);
  check('Reload keeps the project', afterReload.clips.length === beforeReload.clips.length,
    `${beforeReload.clips.length} -> ${afterReload.clips.length} clips`);

  const blobUrls = afterReload.clips.filter((c) => c.kind === 'video').map((c) => c.url);
  const freshUrls = blobUrls.filter((u) => typeof u === 'string' && u.startsWith('blob:'));
  const urlsChanged = freshUrls.filter((u) => !blobUrls.includes(u) || !beforeReload.clips.some((c) => c.url === u));
  check('Media URLs are restored after reload', freshUrls.length === blobUrls.length && freshUrls.length > 0,
    `${freshUrls.length} blob URLs, ${urlsChanged.length} fresh`);

  await page.evaluate(() => window.__EDITOR_STORE__.getState().seek(1.0));
  await page.waitForTimeout(1200);
  const paintAfterReload = await painted(page);
  check('Preview paints video after reload', paintAfterReload !== null && paintAfterReload > 40, `${paintAfterReload}% painted`);
  await page.screenshot({ path: path.join(outDir, '08-after-reload.png') });
  check('No console errors after reload', errors.length === 0, errors.slice(0, 3).join(' | '));

  // ---- 4. one AI box: a 20 second request -> about 20s, never over
  await page.locator('button').filter({ hasText: /AI Director/i }).first().click();
  await page.waitForTimeout(700);
  const prompt = page.locator('#aidirector-prompt');
  await prompt.waitFor({ timeout: 5000 });
  await prompt.fill('make a 20 second hype cut from these clips');
  await page.screenshot({ path: path.join(outDir, '05-ai-box.png') });
  await page.locator('button').filter({ hasText: /Generate Edit|Generate motion reel|Build offline/i }).first().click();
  await page.waitForTimeout(4500);

  const apply = page.locator('button').filter({ hasText: /^Apply Edit$/ }).first();
  if (await apply.count()) {
    await page.screenshot({ path: path.join(outDir, '06-ai-plan.png') });
    await apply.click();
    await page.waitForTimeout(1500);
  }
  const afterAi = await state(page);
  const aiVideo = afterAi.clips.filter((c) => c.kind === 'video');
  const aiCaps = afterAi.clips.filter((c) => c.kind === 'caption' || c.kind === 'text');
  const aiVideoEnd = Math.max(...aiVideo.map((c) => c.end));
  const aiClipEnd = Math.max(...afterAi.clips.map((c) => c.end));
  check('AI sentence assembles multiple cuts', aiVideo.length >= 3, `${aiVideo.length} video cuts`);
  check('AI edit adds captions', aiCaps.length >= 1, `${aiCaps.length} caption/text clips`);
  check('AI edit sets 9:16 1080x1920', afterAi.width === 1080 && afterAi.height === 1920, `${afterAi.width}x${afterAi.height}`);
  check('AI cut reaches ~20 seconds', Math.abs(aiVideoEnd - 20) <= 0.25, `video ends at ${aiVideoEnd.toFixed(2)}s`);
  check('AI cut does not go over 20 seconds', aiClipEnd <= 20.05, `last clip ends at ${aiClipEnd.toFixed(2)}s`);

  await page.evaluate(() => window.__EDITOR_STORE__.getState().seek(1.0));
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(outDir, '07-ai-timeline.png') });

  // ---- 5. exports (after the reload path: media comes from IndexedDB)
  const exportOnce = async (presetLabel, fileLabel, fileName, shot) => {
    const exportBtn = page.locator('button').filter({ hasText: /^Render$/ }).first();
    if (!(await exportBtn.count())) {
      await page.locator('button').filter({ hasText: /^Render/ }).first().click();
    } else {
      await exportBtn.click();
    }
    await page.waitForTimeout(900);
    const preset = page.locator('.exppreset').filter({ hasText: presetLabel }).first();
    if (await preset.count()) await preset.click();
    const nameInput = page.locator('input[aria-label="Output file name"]').first();
    if (await nameInput.count()) await nameInput.fill(fileName);
    await page.waitForTimeout(300);
    const beforeProfile = profiles.length;
    const t0 = Date.now();
    const dlPromise = page.waitForEvent('download', { timeout: 540000 }).catch(() => null);
    await page.locator('button').filter({ hasText: /^Render MP4/ }).first().click();
    const dl = await dlPromise;
    const wallMs = Date.now() - t0;
    let saved = '';
    if (dl) {
      saved = path.join(outDir, fileLabel);
      await dl.saveAs(saved);
    }
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(outDir, shot) });
    const profile = profiles.length > beforeProfile ? profiles[profiles.length - 1] : null;
    if (!saved || !fs.existsSync(saved)) return null;
    const run = { fileLabel, bytes: fs.statSync(saved).size, wallMs, profile };
    exportRuns.push(run);
    console.log(`      export timing: ${(wallMs / 1000).toFixed(1)}s wall` +
      (profile
        ? ` | audio ${Math.round(profile.audioMs)}ms decode ${Math.round(profile.decodeMs)}ms render ${Math.round(profile.renderMs)}ms encode ${Math.round(profile.encodeMs)}ms mux ${Math.round(profile.muxMs)}ms`
        : ''));
    return { saved, ...run };
  };

  const vert = await exportOnce('Vertical 1080p', 'mittimotion-1080x1920.mp4', 'hype-cut-vertical', '09-export-vertical.png');
  check('Export renders vertical MP4 after reload', Boolean(vert), vert ? `${vert.saved} (${vert.bytes} bytes)` : 'no file');
  check(`20s browser export is under ${EXPORT_TARGET_MS / 1000}s`,
    Boolean(vert) && vert.wallMs < EXPORT_TARGET_MS,
    vert ? `${(vert.wallMs / 1000).toFixed(1)}s wall (target < ${EXPORT_TARGET_MS / 1000}s)` : 'no export');

  const closeBtn = page.locator('button').filter({ hasText: /^Close$/ }).first();
  if (await closeBtn.count()) await closeBtn.click().catch(() => {});
  await page.waitForTimeout(500);

  const exp2 = page.locator('button').filter({ hasText: /^Render$/ }).first();
  if (await exp2.count()) {
    await exp2.click();
  } else {
    await page.locator('button').filter({ hasText: /^Render/ }).first().click();
  }
  await page.waitForTimeout(900);
  await page.locator('.exppreset').filter({ hasText: 'Landscape 1080p' }).first().click();
  const nameInput2 = page.locator('input[aria-label="Output file name"]').first();
  if (await nameInput2.count()) await nameInput2.fill('hype-cut-landscape');
  const dl2Promise = page.waitForEvent('download', { timeout: 540000 }).catch(() => null);
  await page.locator('button').filter({ hasText: /^Render MP4/ }).first().click();
  const dl2 = await dl2Promise;
  let land = null;
  if (dl2) {
    const saved = path.join(outDir, 'mittimotion-1920x1080.mp4');
    await dl2.saveAs(saved);
    land = { saved, bytes: fs.statSync(saved).size };
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(outDir, '10-export-landscape.png') });
  check('Export renders landscape MP4 after reload', Boolean(land), land ? `${land.saved} (${land.bytes} bytes)` : 'no file');

  check('Console errors total (whole run)', errors.length === 0, errors.slice(0, 4).join(' | '));

  console.log('\n=== SUMMARY ===');
  console.log(`${results.filter((r) => r.pass).length}/${results.length} checks passed`);
  fs.writeFileSync(path.join(outDir, 'probe-result.json'), JSON.stringify({ results, errors }, null, 2));
  fs.writeFileSync(
    path.join(outDir, 'timing-probe.json'),
    JSON.stringify({ when: new Date().toISOString(), targetMs: EXPORT_TARGET_MS, runs: exportRuns }, null, 2),
  );
  await browser.close();
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
