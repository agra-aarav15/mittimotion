// Exports the primary mark (brand/mark.svg) and the two concept alternates to
// PNG at 512, 192, 64 and 32, plus the 32px favicon. Rasterised with Chromium so
// the PNGs come from the exact same vector geometry as the SVG sources.
//
//   node brand/scripts/export-marks.mjs
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const BRAND = join(dirname(fileURLToPath(import.meta.url)), '..');
const SIZES = [512, 192, 64, 32];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

/**
 * Render an SVG string at an exact pixel size. The SVG is inlined as a data URL
 * so no file:// subresource ever loads (which can hang the screenshot).
 */
async function rasterise(svg, size) {
  const url = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:transparent">
       <img src="${url}" width="${size}" height="${size}" style="display:block">
     </body></html>`,
    { waitUntil: 'load' },
  );
  return page.screenshot({ omitBackground: true });
}

const PREFIX = { 'mark': '', 'mitti-mark-a': 'concept-a-', 'mitti-mark-c': 'concept-c-' };

mkdirSync(join(BRAND, 'png'), { recursive: true });

for (const [stem, prefix] of Object.entries(PREFIX)) {
  const svg = readFileSync(join(BRAND, `${stem}.svg`), 'utf8');
  for (const size of SIZES) {
    const png = await rasterise(svg, size);
    const name = `${prefix}mark-${size}.png`;
    writeFileSync(join(BRAND, 'png', name), png);
    console.log(`brand/png/${name}  ${png.length} B`);
  }
}

await browser.close();