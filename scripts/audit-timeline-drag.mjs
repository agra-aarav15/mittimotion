import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'screenshots');

const readClips = (page) =>
  page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    return st.project.clips.map((c) => ({ id: c.id, kind: c.kind, start: c.start, dur: c.duration, track: c.trackId }));
  });

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1500);

  // Auto-edit so we have real clips
  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(500);
  await page.locator('button').filter({ hasText: 'Cut Like a Master' }).click();
  await page.waitForTimeout(7000);

  let clips = await readClips(page);
  console.log('clips after auto-edit:', clips.length);

  // --- DRAG MOVE the first video clip LEFT into the empty head region
  const videoClip = page.locator('.tlclip--video').first();
  const box = await videoClip.boundingBox();
  const before = (await readClips(page)).find((c) => c.kind === 'video');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const afterMove = (await readClips(page)).find((c) => c.id === before.id);
  console.log('drag move left: start', before.start, '->', afterMove.start, 'delta', (afterMove.start - before.start).toFixed(2));

  // blocked direction should not teleport
  const boxR = await page.locator('.tlclip.is-selected').boundingBox();
  await page.mouse.move(boxR.x + boxR.width / 2, boxR.y + boxR.height / 2);
  await page.mouse.down();
  await page.mouse.move(boxR.x + boxR.width / 2 + 200, boxR.y + boxR.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const afterBlocked = (await readClips(page)).find((c) => c.id === before.id);
  console.log('drag into packed neighbours: ->', afterBlocked.start, '(no teleport:', afterBlocked.start < 20, ')');

  // --- DRAG TRIM the right edge inward by 40px (~2.8s)
  await videoClip.click();
  await page.waitForTimeout(300);
  const box2 = await videoClip.boundingBox();
  const durBefore = (await readClips(page)).find((c) => c.id === afterMove.id).dur;
  await page.mouse.move(box2.x + box2.width - 4, box2.y + box2.height / 2);
  await page.mouse.down();
  await page.mouse.move(box2.x + box2.width - 44, box2.y + box2.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const durAfter = (await readClips(page)).find((c) => c.id === afterMove.id).dur;
  console.log('drag trim: duration', durBefore, '->', durAfter, 'shrank:', durAfter < durBefore);

  // --- RAZOR split (pick a clip that is comfortably wide)
  const wide = await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const c = st.project.clips.filter((x) => x.kind === 'video').sort((a, b) => b.duration - a.duration)[0];
    return { id: c.id, start: c.start, dur: c.duration };
  });
  const clipsBefore = (await readClips(page)).length;
  await page.locator('button[aria-label="Razor tool"]').click();
  await page.waitForTimeout(200);
  await page.evaluate((id) => window.__EDITOR_STORE__.getState().selectClip(id), wide.id);
  await page.waitForTimeout(300);
  const box3 = await page.locator('.tlclip.is-selected').boundingBox();
  await page.mouse.click(box3.x + box3.width / 2, box3.y + box3.height / 2);
  await page.waitForTimeout(600);
  const clipsAfter = (await readClips(page)).length;
  console.log('razor split: clips', clipsBefore, '->', clipsAfter, 'split:', clipsAfter === clipsBefore + 1);

  // --- UNDO restores
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(500);
  console.log('undo after split -> clips:', (await readClips(page)).length);

  // --- TRACK MUTE commits to store
  const muteBtn = page.locator('.thead').filter({ hasText: 'Audio' }).locator('button').first();
  await muteBtn.click();
  await page.waitForTimeout(400);
  const audioTrackMuted = await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const t = st.project.tracks.find((x) => x.kind === 'audio');
    return t ? t.muted : null;
  });
  console.log('track mute committed:', audioTrackMuted);

  await page.screenshot({ path: path.join(outDir, 'flow-timeline-drag.png') });
  console.log('errors:', errors.length);
  [...new Set(errors)].slice(0, 6).forEach((e) => console.log('  ', e.slice(0, 160)));
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
