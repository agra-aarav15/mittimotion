/**
 * Motion-pass visual capture. Drives the running dev server (5174) and saves
 * three real states to docs/motion/. Not part of the app bundle.
 *
 *   node scripts/motion-shots.mjs
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const BASE = 'http://127.0.0.1:5174/';
const OUT = 'docs/motion';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });

page.on('pageerror', (err) => console.error('[pageerror]', err.message));

async function settle(ms = 900) {
  await page.waitForTimeout(ms);
}

// 1. Home / launcher
await page.goto(BASE, { waitUntil: 'networkidle' });
await settle(1400);
await page.screenshot({ path: `${OUT}/01-home.png` });
console.log('saved 01-home.png');

// 2. Command palette open (a real dialog surface, with the stagger)
await page.keyboard.press('Control+k');
await settle(700);
await page.screenshot({ path: `${OUT}/02-command-palette.png` });
console.log('saved 02-command-palette.png');
await page.keyboard.press('Escape');
await settle(500);

// 3. Editor with the timeline: create a blank project from the launcher.
const blank = page.getByRole('button', { name: /blank/i }).first();
if (await blank.count()) {
  await blank.click();
  await settle(2200);
  await page.screenshot({ path: `${OUT}/03-editor-timeline.png` });
  console.log('saved 03-editor-timeline.png');
} else {
  console.log('blank-project button not found; dumping buttons');
  console.log(await page.locator('button').allInnerTexts());
}

await browser.close();