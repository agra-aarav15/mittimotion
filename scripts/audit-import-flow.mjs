import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'screenshots');

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));

  // Force the <input type=file> fallback so Playwright can drive the picker.
  await page.addInitScript(() => {
    if (window.showOpenFilePicker) window.showOpenFilePicker = undefined;
  });

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1200);

  // web fallback opens a hidden <input type=file>; feed it the real fixture.
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: 'Import media' }).click();
  const fc = await chooser;
  await fc.setFiles(path.join(repo, 'tests', 'fixtures', 'test-10s.mp4'));
  await page.waitForTimeout(4000);

  const bin = await page.locator('.edpanel__body').innerText();
  console.log('bin shows fixture:', bin.includes('test-10s'));

  const store = await page.evaluate(() => {
    const w = window;
    return w.__DSH_DEBUG_STORE__ ? Object.keys(w.__DSH_DEBUG_STORE__) : null;
  });
  console.log('store handle:', store);

  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(500);
  await page.locator('button').filter({ hasText: 'Cut Like a Master' }).click();
  await page.waitForTimeout(7000);

  const toast = await page.locator('.mm-toast').allInnerTexts().catch(() => []);
  console.log('toasts:', JSON.stringify(toast).slice(0, 300));

  // Seek to 2s (inside the first cut) by clicking the ruler, then let the monitor redraw.
  const ruler = await page.locator('.edtl__ruler').boundingBox();
  if (ruler) await page.mouse.click(ruler.x + 30, ruler.y + ruler.height / 2);
  await page.waitForTimeout(2500);

  const stats = await page.evaluate(() => {
    const c = document.querySelector('.edstage__frame canvas');
    if (!c) return { found: false };
    const ctx = c.getContext('2d');
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let nonBlack = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 24) nonBlack += 1;
    return { found: true, nonBlack, total: data.length / 4, debug: window.__PREVIEW_DEBUG__ };
  });
  console.log('canvas:', JSON.stringify(stats));
  console.log('errors:', errors.length);
  errors.slice(0, 6).forEach((e) => console.log('  ', e));

  await page.screenshot({ path: path.join(outDir, 'flow-import-autoedit.png') });
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
