/**
 * Studio Editing Bay UI proof: screenshots every screen at 1440 px wide into
 * docs/first-version/ui/. Uses the live dev server at 127.0.0.1:5174.
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'first-version', 'ui');
fs.mkdirSync(outDir, { recursive: true });

const BASE = 'http://127.0.0.1:5174';
const fixtures = ['test-10s.mp4', 'test-scenes.mp4', 'test-vertical.mp4'].map((f) =>
  path.join(repo, 'tests', 'fixtures', f),
);
const shot = async (page, name) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, name) });
  console.log('shot', name);
};

async function main() {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200));
  });
  await page.addInitScript(() => {
    if (window.showOpenFilePicker) window.showOpenFilePicker = undefined;
    if (window.showSaveFilePicker) window.showSaveFilePicker = undefined;
  });

  // Fresh state.
  await page.goto(`${BASE}/#/intro`);
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase('mittimotion-media');
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });
  await page.goto(`${BASE}/#/intro`);
  await page.reload();
  await page.waitForTimeout(1800);
  await shot(page, '01-intro.png');

  await page.goto(`${BASE}/#/home`);
  await page.waitForTimeout(900);
  await shot(page, '02-projects-home.png');

  // Import three real clips from the home screen -> editor with real media.
  const chooserPromise = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: /^Import media$/ }).first().click();
  await (await chooserPromise).setFiles(fixtures);
  await page.waitForTimeout(6500);

  // One Director sentence -> 20 s cut with captions.
  await page.locator('button').filter({ hasText: /AI Director/i }).first().click();
  await page.waitForTimeout(700);
  const prompt = page.locator('#aidirector-prompt');
  await prompt.waitFor({ timeout: 5000 });
  await prompt.fill('make a 20 second hype cut from these clips');
  await page.locator('button').filter({ hasText: /Generate Edit|Generate motion reel|Build offline/i }).first().click();
  await page.waitForTimeout(4500);
  const apply = page.locator('button').filter({ hasText: /^Apply Edit$/ }).first();
  if (await apply.count()) {
    await apply.click();
    await page.waitForTimeout(1600);
  }
  await page.evaluate(() => window.__EDITOR_STORE__.getState().seek(1.0));
  await page.waitForTimeout(1000);
  await page.locator('.edpanel__collapse').first().click().catch(() => {});
  await page.waitForTimeout(600);
  await shot(page, '03-editor.png');

  // Reference remix panel.
  await page.evaluate(() => (location.hash = '#/motion'));
  await page.waitForTimeout(1200);
  await shot(page, '04-reference-remix.png');

  // Captions panel.
  await page.evaluate(() => (location.hash = '#/captions'));
  await page.waitForTimeout(1200);
  await shot(page, '05-captions.png');

  // Version history sheet.
  await page.evaluate(() => (location.hash = '#/history'));
  await page.waitForTimeout(1200);
  await shot(page, '06-version-history.png');

  // Render sheet.
  await page.evaluate(() => (location.hash = '#/export'));
  await page.waitForTimeout(1200);
  await shot(page, '07-render.png');

  // Projects home with a real project card.
  await page.evaluate(() => (location.hash = '#/home'));
  await page.waitForTimeout(1500);
  await shot(page, '08-projects-with-project.png');

  console.log(errors.length ? `ERRORS: ${errors.slice(0, 5).join(' | ')}` : 'no console errors');
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
