import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  console.log('1. Navigating to Editor...');
  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1500);

  // Open Auto-Edit Modal
  const autoEditBtn = page.locator('.edtop__autoedit-btn');
  await autoEditBtn.click();
  await page.waitForTimeout(600);

  // Viral Beat-Sync is default selected; let's set custom hook text
  console.log('2. Entering hook text for Viral Beat-Sync...');
  const hookInput = page.locator('input[placeholder*="Stop Scrolling"]');
  if (await hookInput.isVisible()) {
    await hookInput.fill('WATCH TO THE END');
  }

  // Click "Cut Like a Master"
  console.log('3. Clicking "Cut Like a Master"...');
  const cutBtn = page.locator('button').filter({ hasText: 'Cut Like a Master' });
  await cutBtn.click();
  await page.waitForTimeout(1500);

  console.log('4. Capturing timeline after viral beat-sync cut...');
  await page.screenshot({ path: path.join(outDir, 'after-master-cut-viral.png') });

  await browser.close();
  console.log('Viral beat-sync test completed successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
