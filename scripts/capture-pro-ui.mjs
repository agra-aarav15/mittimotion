import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  console.log('Navigating to Editor...');
  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(2000);

  // 1. Editor Screen with Obsidian Pro Broadcast UI (Ambient bloom, VU meter, glowing beat markers)
  await page.screenshot({ path: path.join(outDir, 'editor-obsidian-pro.png') });
  console.log('Captured editor-obsidian-pro.png');

  // 2. Click Auto-Edit button in top bar to open Auto-Edit Modal
  const autoEditBtn = page.locator('.edtop__autoedit-btn');
  if (await autoEditBtn.isVisible()) {
    await autoEditBtn.click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(outDir, 'autoedit-modal.png') });
    console.log('Captured autoedit-modal.png');

    // Close dialog
    const closeBtn = page.locator('.aemodal__close');
    if (await closeBtn.isVisible()) {
      await closeBtn.click();
      await page.waitForTimeout(500);
    }
  }

  // 3. Click Auto-Edit tool in the rail to show AutoEditRailPanel
  const railAutoEdit = page.locator('button[aria-label="Auto Edit"]');
  if (await railAutoEdit.isVisible()) {
    await railAutoEdit.click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(outDir, 'autoedit-rail-panel.png') });
    console.log('Captured autoedit-rail-panel.png');
  }

  await browser.close();
  console.log('Screenshots captured successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
