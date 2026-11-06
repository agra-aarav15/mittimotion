import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'screenshots');
const dlDir = path.join(repo, 'tmp-export');

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // Headless cannot answer showSaveFilePicker, so force the download fallback.
  await page.addInitScript(() => {
    if (window.showSaveFilePicker) window.showSaveFilePicker = undefined;
  });

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1500);

  await page.goto('http://127.0.0.1:5174/#/export');
  await page.waitForTimeout(800);

  // Fastest preset: vertical 720p
  await page.locator('.exppreset').nth(1).click();

  const downloadPromise = page.waitForEvent('download', { timeout: 240_000 });
  await page.locator('button').filter({ hasText: /^Export/ }).click();

  const download = await downloadPromise;
  const file = path.join(dlDir, download.suggestedFilename());
  await download.saveAs(file);
  console.log('downloaded:', download.suggestedFilename());

  const status = await page.locator('.expcard--status').innerText().catch(() => '');
  console.log('status:', status.replace(/\n+/g, ' | ').slice(0, 300));

  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'format=duration,size:stream=codec_name,width,height,codec_type', '-of', 'default=noprint_wrappers=1', file],
    { encoding: 'utf8' });
  console.log('ffprobe:\n' + probe.trim());

  await page.screenshot({ path: path.join(outDir, 'export-complete.png') });
  console.log('page errors:', errors.length);
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
