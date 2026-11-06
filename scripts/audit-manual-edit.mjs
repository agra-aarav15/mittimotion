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

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1500);

  // Select the first clip
  await page.locator('.tlclip').first().click();
  await page.waitForTimeout(300);

  const readClip = () =>
    page.evaluate(() => {
      const s = window.__EDITOR_STORE__;
      if (!s) return null;
      const st = s.getState();
      const id = st.selection.clipIds[0];
      const c = st.project.clips.find((x) => x.id === id);
      return c ? { id: c.id, scale: c.transform.scale, speed: c.speed, volume: c.volume, label: c.label } : null;
    });

  console.log('store exposed:', await readClip() !== null ? 'yes' : 'NO — expose store for audit');

  // Change scale via the slider and commit
  const scaleSlider = page.locator('.mm-slider__input').first();
  await scaleSlider.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  const afterScale = await readClip();
  console.log('after scale arrows:', JSON.stringify(afterScale));

  // Delete the clip
  const before = await page.locator('.tlclip').count();
  await page.locator('button').filter({ hasText: /^Delete$/ }).click();
  await page.waitForTimeout(400);
  const after = await page.locator('.tlclip').count();
  console.log('delete: clips', before, '->', after);

  // Undo restores
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(400);
  const afterUndo = await page.locator('.tlclip').count();
  console.log('undo: clips ->', afterUndo);

  await page.screenshot({ path: path.join(outDir, 'flow-manual-edit.png') });
  console.log('errors:', errors.length);
  errors.slice(0, 6).forEach((e) => console.log('  ', e));
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
