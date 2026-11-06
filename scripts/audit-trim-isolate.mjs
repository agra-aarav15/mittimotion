import { chromium } from '@playwright/test';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1500);
  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(400);
  await page.locator('button').filter({ hasText: 'Cut Like a Master' }).click();
  await page.waitForTimeout(7000);

  // A) command layer directly
  const cmd = await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const clip = st.project.clips.find((c) => c.kind === 'video');
    const before = { start: clip.start, dur: clip.duration };
    const ok = st.trimClip(clip.id, 'end', clip.start + clip.duration - 1.0);
    const after = window.__EDITOR_STORE__.getState().project.clips.find((c) => c.id === clip.id);
    return { before, after: { start: after.start, dur: after.duration }, ok };
  });
  console.log('A) store.trimClip:', JSON.stringify(cmd));

  // B) UI drag on the right handle of a known clip
  const target = await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const clip = st.project.clips.filter((c) => c.kind === 'video')[1];
    return { id: clip.id, start: clip.start, dur: clip.duration };
  });
  console.log('B) target clip:', JSON.stringify(target));

  const clipEl = page.locator(`.tlclip[aria-label*="${target.id}"], .tlclip`).filter({ has: page.locator(':scope') }).nth(0);
  // select by clicking, then find its handle via the selected class
  await page.evaluate((id) => window.__EDITOR_STORE__.getState().selectClip(id), target.id);
  await page.waitForTimeout(400);

  const sel = await page.locator('.tlclip.is-selected').boundingBox();
  console.log('B) selected box:', JSON.stringify(sel));
  await page.mouse.move(sel.x + sel.width - 1, sel.y + sel.height / 2);
  await page.mouse.down();
  await page.mouse.move(sel.x + sel.width - 41, sel.y + sel.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(600);

  const afterUi = await page.evaluate((id) => {
    const c = window.__EDITOR_STORE__.getState().project.clips.find((x) => x.id === id);
    return { start: c.start, dur: c.duration };
  }, target.id);
  console.log('B) after UI trim:', JSON.stringify(afterUi));

  console.log('errors:', errors.length, errors.slice(0, 4));
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
