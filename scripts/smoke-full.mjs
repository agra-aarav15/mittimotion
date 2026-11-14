import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    if (window.showOpenFilePicker) window.showOpenFilePicker = undefined;
    if (window.showSaveFilePicker) window.showSaveFilePicker = undefined;
  });

  // 1. Library boots with a real project
  await page.goto('http://127.0.0.1:5174/#/home');
  await page.waitForTimeout(1500);
  const rows = await page.locator('.home__projrow, [class*=projrow]').count();
  check('Home shows the local library', rows > 0, `${rows} row elements`);

  // 2. Create a new project
  await page.locator('button').filter({ hasText: /Start a project/ }).click();
  await page.waitForTimeout(1500);
  const created = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.name);
  check('New project opens in the editor', created === 'New vertical', created);

  // 3. Import real footage
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: 'Import media' }).click();
  (await chooser).setFiles(path.join(repo, 'tests', 'fixtures', 'test-10s.mp4'));
  await page.waitForTimeout(5000);
  const mediaCount = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.media.length);
  check('Media import reads real files', mediaCount >= 1, `${mediaCount} assets`);

  // 4. Auto-edit cuts the footage
  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(500);
  await page.locator('button').filter({ hasText: /Apply sequence|Cut Like a Master/ }).click();
  await page.waitForTimeout(9000);
  const afterCut = await page.evaluate(() => {
    const clips = window.__EDITOR_STORE__.getState().project.clips;
    const video = clips.filter((c) => c.kind === 'video');
    return {
      total: clips.length,
      video: video.length,
      styled: video.filter((c) => c.transform.scale !== 1 || (c.keyframes?.scale?.length ?? 0) > 1).length,
    };
  });
  check('Auto-edit builds a styled cut', afterCut.video > 3 && afterCut.styled > 0,
    `${afterCut.total} clips, ${afterCut.styled} carrying film grammar`);

  // 5. Compositor preview paints the edit
  const painted = await page.evaluate(() => {
    const c = document.querySelector('.edstage__frame canvas');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let nb = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 24) nb += 1;
    return Math.round((nb / (data.length / 4)) * 100);
  });
  check('Program monitor renders the compositor', painted !== null && painted > 50, `${painted}% painted`);

  // 6. Playback advances on the real clock
  const t0 = await page.evaluate(() => window.__EDITOR_STORE__.getState().playback.time);
  await page.keyboard.press('Space');
  await page.waitForTimeout(1500);
  const t1 = await page.evaluate(() => window.__EDITOR_STORE__.getState().playback.time);
  check('Playback runs on the real clock', t1 > t0 + 0.5, `${t0.toFixed(2)}s -> ${t1.toFixed(2)}s`);
  await page.keyboard.press('Space');

  // 7. Manual edit round-trip: undo then redo restores the cut
  const beforeUndo = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.clips.length);
  await page.locator('button[aria-label="Undo"]').click();
  await page.waitForTimeout(400);
  const afterUndo = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.clips.length);
  await page.locator('button[aria-label="Redo"]').click();
  await page.waitForTimeout(400);
  const afterRedo = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.clips.length);
  check('Undo and redo restore the edit', afterUndo !== beforeUndo && afterRedo === beforeUndo,
    `${beforeUndo} -> ${afterUndo} -> ${afterRedo}`);

  // 8. Command palette
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(500);
  const palette = await page.locator('.palette__input').isVisible().catch(() => false);
  check('Command palette opens', palette);
  await page.keyboard.press('Escape');

  // 9. Export produces a real file
  await page.goto('http://127.0.0.1:5174/#/export');
  await page.waitForTimeout(1200);
  await page.locator('.exppreset').nth(1).click();
  const summary = await page.locator('.expsummary').innerText().catch(() => 'no summary');
  console.log('  export summary:', summary.replace(/\n+/g, ' | '));
  const downloadPromise = page.waitForEvent('download', { timeout: 600_000 }).catch(() => null);
  await page.locator('button').filter({ hasText: /^Export/ }).click();
  let finalStatus = '';
  for (let i = 0; i < 60; i += 1) {
    await page.waitForTimeout(5000);
    finalStatus = await page.locator('.expcard--status').innerText().catch(() => '');
    if (i % 6 === 0) console.log(`  t+${(i + 1) * 5}s:`, finalStatus.replace(/\n+/g, ' | ').slice(0, 140));
    if (/Complete|SAVED|Failed|Idle/i.test(finalStatus)) break;
  }
  const download = await downloadPromise;
  check('Export writes a real MP4', !!download, finalStatus.replace(/\n+/g, ' | ').slice(0, 160));
  if (download) {
    const out = path.join(repo, 'tmp-smoke.mp4');
    await download.saveAs(out);
    const { statSync, rmSync } = await import('node:fs');
    console.log('  exported bytes:', statSync(out).size);
    rmSync(out, { force: true });
  }

  // 10. Persistence across reload
  await page.goto('http://127.0.0.1:5174/#/home');
  await page.waitForTimeout(1800);
  const homeText = await page.locator('.home').innerText();
  check('Project survives a reload', homeText.includes('New vertical'));

  // 11. Zero placeholder leakage across any route
  let totalPlaceholders = 0;
  for (const r of ['export', 'settings', 'motion', 'captions', 'import']) {
    await page.goto(`http://127.0.0.1:5174/#/${r}`);
    await page.waitForTimeout(400);
    totalPlaceholders += await page.locator('.shell-placeholder').count();
  }
  check('Zero placeholder leakage across routes', totalPlaceholders === 0, `${totalPlaceholders} placeholder blocks found`);

  console.log('\npage errors:', errors.length);
  [...new Set(errors)].slice(0, 8).forEach((e) => console.log('  ', e.slice(0, 180)));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
