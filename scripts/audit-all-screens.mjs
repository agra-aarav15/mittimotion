import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'screenshots');
const BASE = 'http://127.0.0.1:5174';

async function shot(page, name) {
  await page.screenshot({ path: path.join(outDir, name) });
  console.log('  shot:', name);
}

async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => { if (window.showOpenFilePicker) window.showOpenFilePicker = undefined; });

  console.log('== HOME ==');
  await page.goto(`${BASE}/#/home`);
  await page.waitForTimeout(1200);
  await shot(page, 'screen-home.png');

  console.log('== IMPORT (real file) ==');
  await page.goto(`${BASE}/#/import`);
  await page.waitForTimeout(800);
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: 'Pick files' }).click();
  (await chooser).setFiles(path.join(repo, 'tests', 'fixtures', 'test-10s.mp4'));
  await page.waitForTimeout(4000);
  const binText = await page.locator('.impbin').innerText().catch(() => '');
  console.log('  bin has fixture:', binText.includes('test-10s'));
  await shot(page, 'screen-import.png');

  console.log('== EDITOR: play + auto-edit ==');
  await page.goto(`${BASE}/#/editor`);
  await page.waitForTimeout(1200);
  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(600);
  await page.locator('button').filter({ hasText: 'Cut Like a Master' }).click();
  await page.waitForTimeout(8000);
  const clipCount = await page.locator('.tlclip').count();
  console.log('  clips after auto-edit:', clipCount);
  await page.locator('.edtransport__play').click();
  await page.waitForTimeout(1500);
  await shot(page, 'screen-editor.png');
  await page.locator('.edtransport__play').click();

  console.log('== EXPORT ==');
  await page.goto(`${BASE}/#/export`);
  await page.waitForTimeout(1000);
  await shot(page, 'screen-export.png');
  // Run a real short export using the fastest preset
  await page.locator('.exppreset').nth(1).click();
  const runBtn = page.locator('button').filter({ hasText: /^Export/ });
  await runBtn.click();
  await page.waitForTimeout(20000);
  const status = await page.locator('.expcard--status').innerText().catch(() => '');
  console.log('  export status:', status.replace(/\n+/g, ' | ').slice(0, 200));
  await shot(page, 'screen-export-done.png');

  console.log('== SETTINGS ==');
  await page.goto(`${BASE}/#/settings`);
  await page.waitForTimeout(1200);
  await shot(page, 'screen-settings.png');
  const addBtn = page.locator('button').filter({ hasText: 'Add provider' });
  await addBtn.click();
  await page.waitForTimeout(500);
  const gemini = page.locator('.settadd__item').filter({ hasText: 'Google Gemini' });
  if (await gemini.count()) {
    await gemini.click();
    await page.waitForTimeout(1200);
    console.log('  added Gemini provider');
  }
  await shot(page, 'screen-settings-added.png');

  console.log('== MOTION ==');
  await page.goto(`${BASE}/#/motion`);
  await page.waitForTimeout(1500);
  const cards = await page.locator('.mtcard').count();
  console.log('  templates:', cards);
  await shot(page, 'screen-motion.png');

  console.log('== CAPTIONS ==');
  await page.goto(`${BASE}/#/captions`);
  await page.waitForTimeout(1000);
  await page.locator('button').filter({ hasText: 'Add cue' }).click();
  await page.waitForTimeout(600);
  await shot(page, 'screen-captions.png');

  console.log('errors:', errors.length);
  [...new Set(errors)].slice(0, 12).forEach((e) => console.log('  ', e.slice(0, 200)));
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
