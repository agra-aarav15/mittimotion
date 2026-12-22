/**
 * Browser export benchmark against the live dev server (127.0.0.1:5174).
 *
 *   node scripts/export-bench.mjs <tag> [--presets vertical,landscape] [--fixtures <dir>] [--prompt "..."]
 *
 * Imports real clips, applies one AI cut sentence, then exports the timeline with the
 * built-in (browser) encoder and records wall-clock time plus the exporter's own
 * per-stage profile (audio / decode / render / encode / mux). The MP4 and the timing
 * JSON land in docs/first-version/.
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'first-version');
fs.mkdirSync(outDir, { recursive: true });

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5174';

const argv = process.argv.slice(2);
const tag = argv.find((a) => !a.startsWith('--')) || 'run';
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const presetsArg = flag('presets', 'vertical');
const presetSpecs = presetsArg.split(',').map((p) => {
  if (p === 'landscape') return { id: 'landscape', label: 'Landscape 1080p', size: '1920x1080' };
  return { id: 'vertical', label: 'Vertical 1080p', size: '1080x1920' };
});
const fixturesDir = flag('fixtures', path.join(repo, 'tests', 'fixtures'));
const promptText = flag('prompt', 'make a 20 second hype cut from these clips');
const fixtureFiles =
  flag('files', null)?.split(',') ||
  ['test-10s.mp4', 'test-scenes.mp4', 'test-vertical.mp4'];
const fixtures = fixtureFiles.map((f) => path.join(fixturesDir, f));

const state = (page) =>
  page.evaluate(() => {
    const s = window.__EDITOR_STORE__.getState();
    return {
      clips: s.project.clips.length,
      media: s.project.media.length,
      duration: Math.max(0, ...s.project.clips.map((c) => c.start + c.duration)),
      width: s.project.settings.width,
      height: s.project.settings.height,
    };
  });

async function main() {
  if (!fs.existsSync(fixtures[0])) throw new Error(`Missing fixture: ${fixtures[0]}`);
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  const profiles = [];
  const readerStats = [];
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
    if (m.text().startsWith('[reader-stats] ')) readerStats.push(m.text().slice('[reader-stats] '.length));
  });
  await page.addInitScript(() => {
    if (window.showOpenFilePicker) window.showOpenFilePicker = undefined;
    if (window.showSaveFilePicker) window.showSaveFilePicker = undefined;
  });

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

  const chooserPromise = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: /^Import$/ }).first().click();
  await (await chooserPromise).setFiles(fixtures);
  await page.waitForTimeout(6000);

  await page.locator('button').filter({ hasText: /AI Director/i }).first().click();
  await page.waitForTimeout(700);
  const prompt = page.locator('#aidirector-prompt');
  await prompt.waitFor({ timeout: 5000 });
  await prompt.fill(promptText);
  await page.locator('button').filter({ hasText: /Generate Edit|Generate motion reel|Build offline/i }).first().click();
  await page.waitForTimeout(4500);
  const apply = page.locator('button').filter({ hasText: /^Apply Edit$/ }).first();
  if (await apply.count()) {
    await apply.click();
    await page.waitForTimeout(1500);
  }
  const project = await state(page);
  console.log(`project: ${project.clips} clips, ${project.media} assets, ${project.duration.toFixed(2)}s, ${project.width}x${project.height}`);

  const runs = [];
  for (const spec of presetSpecs) {
    const exportBtn = page.locator('button').filter({ hasText: /^Export$/ }).first();
    if (!(await exportBtn.count())) {
      await page.locator('button').filter({ hasText: /Export/ }).first().click();
    } else {
      await exportBtn.click();
    }
    await page.waitForTimeout(900);
    const preset = page.locator('.exppreset').filter({ hasText: spec.label }).first();
    if (await preset.count()) await preset.click();
    const nameInput = page.locator('input[aria-label="Output file name"]').first();
    if (await nameInput.count()) await nameInput.fill(`bench-${tag}-${spec.size}`);
    await page.waitForTimeout(300);
    const before = profiles.length;
    const t0 = Date.now();
    const dlPromise = page.waitForEvent('download', { timeout: 540000 }).catch(() => null);
    await page.locator('button').filter({ hasText: /^Export MP4/ }).first().click();
    const dl = await dlPromise;
    const wallMs = Date.now() - t0;
    let saved = '';
    if (dl) {
      saved = path.join(outDir, `bench-${tag}-${spec.size}.mp4`);
      await dl.saveAs(saved);
    }
    await page.waitForTimeout(800);
    const profile = profiles.length > before ? profiles[profiles.length - 1] : null;
    const run = {
      preset: spec.id,
      size: spec.size,
      wallMs,
      file: saved && fs.existsSync(saved) ? saved : null,
      bytes: saved && fs.existsSync(saved) ? fs.statSync(saved).size : 0,
      profile,
    };
    runs.push(run);
    console.log(
      `${spec.id} ${spec.size}: wall ${(wallMs / 1000).toFixed(1)}s, ` +
        `${run.bytes} bytes` +
        (profile
          ? ` | audio ${Math.round(profile.audioMs)}ms decode ${Math.round(profile.decodeMs)}ms render ${Math.round(profile.renderMs)}ms encode ${Math.round(profile.encodeMs)}ms mux ${Math.round(profile.muxMs)}ms`
          : ' | no profile'),
    );
    await page.screenshot({ path: path.join(outDir, `bench-${tag}-${spec.size}.png`) });
    const closeBtn = page.locator('button').filter({ hasText: /^Close$/ }).first();
    if (await closeBtn.count()) await closeBtn.click().catch(() => {});
    await page.waitForTimeout(500);
  }

  const summary = {
    tag,
    when: new Date().toISOString(),
    prompt: promptText,
    fixtures: fixtures.map((f) => path.basename(f)),
    project,
    runs,
    readerStats,
    consoleErrors: errors,
  };
  fs.writeFileSync(path.join(outDir, `timing-${tag}.json`), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  await browser.close();
  process.exit(errors.length === 0 && runs.every((r) => r.file) ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
