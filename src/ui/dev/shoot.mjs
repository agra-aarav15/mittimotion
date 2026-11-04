/**
 * Dev-only screenshot helper (Playwright API). Not part of the app bundle.
 *
 *   node src/ui/dev/shoot.mjs <url> <out.png> [width] [height] [selector]
 *
 * Screenshots go next to this file's screenshots/ folder by convention.
 */
import { chromium } from '@playwright/test';

const url = process.argv[2];
const out = process.argv[3];
const width = Number(process.argv[4] ?? 1440);
const height = Number(process.argv[5] ?? 900);
const selector = process.argv[6] ?? '';

if (!url || !out) {
  console.error('usage: node src/ui/dev/shoot.mjs <url> <out.png> [w] [h] [selector]');
  process.exit(1);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
page.on('pageerror', (error) => errors.push(String(error)));
await page.goto(url, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
await page.waitForTimeout(2200);
if (selector) {
  await page.locator(selector).first().screenshot({ path: out });
} else {
  await page.screenshot({ path: out });
}
await browser.close();

if (errors.length) {
  console.log('console errors:');
  for (const error of errors) console.log(' -', error.slice(0, 300));
} else {
  console.log('no console errors');
}
console.log('saved', out);
