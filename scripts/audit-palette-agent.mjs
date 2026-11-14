import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1500);

  // 1. Command palette
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(600);
  const open = await page.locator('.palette__input').isVisible().catch(() => false);
  console.log('palette opens on Ctrl+K:', open);
  if (open) {
    console.log('groups:', JSON.stringify(await page.locator('.palette__grouphead').allInnerTexts()));
    await page.locator('.palette__input').fill('export');
    await page.waitForTimeout(300);
    console.log('filtered items:', await page.locator('.palette__item').count());
    await page.screenshot({ path: path.join(outDir, 'screen-palette.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }

  // 2. Space plays
  const tc0 = await page.evaluate(() => window.__EDITOR_STORE__.getState().playback.time);
  await page.keyboard.press('Space');
  await page.waitForTimeout(1200);
  const tc1 = await page.evaluate(() => window.__EDITOR_STORE__.getState().playback.time);
  console.log('space plays:', tc1 > tc0, tc0.toFixed(2), '->', tc1.toFixed(2));
  await page.keyboard.press('Space');

  // 3. Delete key
  await page.evaluate(() => {
    const s = window.__EDITOR_STORE__.getState();
    const c = s.project.clips[0];
    if (c) s.selectClip(c.id);
  });
  await page.waitForTimeout(300);
  const n0 = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.clips.length);
  await page.keyboard.press('Delete');
  await page.waitForTimeout(500);
  const n1 = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.clips.length);
  console.log('delete key:', n0, '->', n1, 'removed:', n1 === n0 - 1);

  // 4. Agent panel readiness
  await page.getByRole('tab', { name: 'AI' }).click();
  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.waitForTimeout(1500);
  const agent = await page.locator('#ed-panel').innerText();
  console.log('agent readiness shown:', /planner connected/i.test(agent));
  await page.screenshot({ path: path.join(outDir, 'screen-agent.png') });

  console.log('errors:', errors.length);
  [...new Set(errors)].slice(0, 6).forEach((e) => console.log('  ', e.slice(0, 160)));
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
