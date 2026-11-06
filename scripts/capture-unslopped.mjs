import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'screenshots');
const BASE = 'http://127.0.0.1:5174';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  // 1. Home
  await page.goto(`${BASE}/#/home`);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: path.join(outDir, 'screen-home-unslopped.png'), fullPage: true });

  // 2. Editor
  await page.goto(`${BASE}/#/editor`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(outDir, 'screen-editor-unslopped.png') });

  // 3. Auto-Edit Modal
  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(outDir, 'screen-autoedit-unslopped.png') });
  await page.locator('.aemodal__close').click();
  await page.waitForTimeout(400);

  // 4. Transitions Panel on rail
  await page.locator('button[aria-label="Transitions"]').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, 'screen-transitions-panel.png') });

  // 5. Captions Panel on rail
  await page.locator('button[aria-label="Captions"]').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, 'screen-captions-panel.png') });

  // 6. Motion Panel on rail
  await page.locator('button[aria-label="Motion"]').click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(outDir, 'screen-motion-panel.png') });

  // 7. Export Screen (fullPage to verify NO double placeholder below)
  await page.goto(`${BASE}/#/export`);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: path.join(outDir, 'screen-export-unslopped.png'), fullPage: true });

  // 8. Settings Screen
  await page.goto(`${BASE}/#/settings`);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: path.join(outDir, 'screen-settings-unslopped.png'), fullPage: true });

  console.log('All unslopped screenshots captured cleanly.');
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
