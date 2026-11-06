import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1200);

  const canvasBefore = await page.locator('.edstage__frame canvas').count();
  console.log('survey: canvas mounted before cut =', canvasBefore);

  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(500);
  await page.locator('button').filter({ hasText: 'Cut Like a Master' }).click();
  await page.waitForTimeout(2500);

  // Seek into the cut and confirm the monitor canvas paints non-empty pixels.
  const box = await page.locator('.edtl__scroll').boundingBox();
  if (box) await page.mouse.click(box.x + 260, box.y + 120);
  await page.waitForTimeout(900);

  const stats = await page.evaluate(() => {
    const c = document.querySelector('.edstage__frame canvas');
    if (!c) return { found: false };
    const ctx = c.getContext('2d');
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let nonBlack = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] + data[i + 1] + data[i + 2] > 24) nonBlack += 1;
    }
    return { found: true, w: c.width, h: c.height, nonBlack, total: data.length / 4 };
  });
  console.log('survey: canvas pixels =', JSON.stringify(stats));

  await page.screenshot({ path: path.join(outDir, 'preview-real-compositor.png') });
  console.log('survey: console errors =', errors.length);
  errors.slice(0, 5).forEach((e) => console.log('   ', e));

  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
