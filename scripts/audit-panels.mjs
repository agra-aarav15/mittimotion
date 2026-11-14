import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const BASE = 'http://127.0.0.1:5174';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.addInitScript(() => {
    if (window.showOpenFilePicker) window.showOpenFilePicker = undefined;
    if (window.showSaveFilePicker) window.showSaveFilePicker = undefined;
  });

  console.log('=== AUDIT PANELS: ACTION VERIFICATION ===');
  let failures = 0;

  // 1. New project with zero media: verify Auto-Edit refuses with explanation
  await page.goto(`${BASE}/#/home`);
  await page.waitForTimeout(1000);
  await page.locator('button').filter({ hasText: 'Start a project' }).click();
  await page.waitForTimeout(1500);

  // Clear clips if any sample loaded so we test true empty behavior
  await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    st.loadProject({ ...st.project, clips: [], media: [] });
  });
  await page.waitForTimeout(400);

  const initialClips = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.clips.length);
  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(500);

  // Verify warning banner is displayed and run button is disabled
  const warnBanner = await page.locator('.aemodal__warnbanner').isVisible();
  const runBtnDisabled = await page.locator('button').filter({ hasText: 'Apply sequence' }).isDisabled();
  await page.locator('.aemodal__close').click();
  await page.waitForTimeout(400);

  const emptyRefusalPass = warnBanner && runBtnDisabled && initialClips === 0;
  if (!emptyRefusalPass) failures++;
  console.log(`${emptyRefusalPass ? 'PASS' : 'FAIL'}  Auto-edit on empty project refused honestly [warn: ${warnBanner}, btnDisabled: ${runBtnDisabled}]`);

  // 2. Import real media
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: 'Import media' }).click();
  (await chooser).setFiles(path.join(repo, 'tests', 'fixtures', 'test-10s.mp4'));
  await page.waitForTimeout(4000);

  const mediaCount = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.media.length);
  console.log(`  Imported ${mediaCount} media asset(s).`);

  // 3. Auto-edit cut now generates clips from imported media
  await page.locator('.edtop__autoedit-btn').click();
  await page.waitForTimeout(500);
  await page.locator('button').filter({ hasText: 'Apply sequence' }).click();
  await page.waitForTimeout(8000);

  const cutClips = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.clips.length);
  const autoCutPass = cutClips >= 4;
  if (!autoCutPass) failures++;
  console.log(`${autoCutPass ? 'PASS' : 'FAIL'}  Auto-edit generated real clips [count: ${cutClips}]`);

  // 4. Program monitor canvas > 50% painted
  const painted = await page.evaluate(() => {
    const c = document.querySelector('.edstage__frame canvas');
    if (!c) return 0;
    const ctx = c.getContext('2d');
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let nb = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] + data[i + 1] + data[i + 2] > 24) nb++;
    }
    return Math.round((nb / (data.length / 4)) * 100);
  });
  const canvasPass = painted > 50;
  if (!canvasPass) failures++;
  console.log(`${canvasPass ? 'PASS' : 'FAIL'}  Program monitor renders compositor [painted: ${painted}%]`);

  // 5. Motion panel: open Motion panel on rail, click a tile -> clip added with kind === 'motion'
  await page.getByRole('tab', { name: 'Motion' }).click();
  await page.waitForTimeout(800);
  const clipsBeforeMotion = await page.evaluate(() => window.__EDITOR_STORE__.getState().project.clips.length);
  await page.locator('.motiontile').first().click();
  await page.waitForTimeout(600);
  const clipsAfterMotion = await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const lastClip = st.project.clips[st.project.clips.length - 1];
    return { count: st.project.clips.length, kind: lastClip?.kind, templateId: lastClip?.motion?.templateId };
  });
  const motionPass = clipsAfterMotion.count === clipsBeforeMotion + 1 && clipsAfterMotion.kind === 'motion';
  if (!motionPass) failures++;
  console.log(`${motionPass ? 'PASS' : 'FAIL'}  Motion panel tile click inserts real motion clip [kind: ${clipsAfterMotion.kind}, template: ${clipsAfterMotion.templateId}]`);

  // 6. Transitions panel: select a clip, apply Cross fade -> transitionIn.type === 'fade'
  await page.getByRole('tab', { name: 'Transitions' }).click();
  await page.waitForTimeout(600);
  const firstVideoId = await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const c = st.project.clips.find((x) => x.kind === 'video');
    return c?.id;
  });
  await page.evaluate((id) => window.__EDITOR_STORE__.getState().selectClip(id), firstVideoId);
  await page.waitForTimeout(400);

  // Click Fade row then Apply button
  await page.locator('.transitionrow').filter({ hasText: 'Cross fade' }).click();
  await page.waitForTimeout(200);
  await page.locator('button').filter({ hasText: /Apply.*transition/ }).click();
  await page.waitForTimeout(500);

  const transitionResult = await page.evaluate((id) => {
    const c = window.__EDITOR_STORE__.getState().project.clips.find((x) => x.id === id);
    return c?.transitionIn?.type;
  }, firstVideoId);
  const transPass = transitionResult === 'fade';
  if (!transPass) failures++;
  console.log(`${transPass ? 'PASS' : 'FAIL'}  Transitions panel applies real transition [type: ${transitionResult}]`);

  // 7. Captions panel: add cue -> cues +1, edit text -> persisted
  await page.getByRole('tab', { name: 'Captions' }).click();
  await page.waitForTimeout(600);

  const initialCuesCount = await page.evaluate(() => {
    const c = window.__EDITOR_STORE__.getState().project.clips.find((x) => x.kind === 'caption');
    return c?.caption?.cues.length ?? 0;
  });

  await page.locator('button').filter({ hasText: 'Add cue' }).click();
  await page.waitForTimeout(500);

  const afterAddCues = await page.evaluate(() => {
    const c = window.__EDITOR_STORE__.getState().project.clips.find((x) => x.kind === 'caption');
    return c?.caption?.cues.length ?? 0;
  });

  // Edit the cue text in the input
  const cueInput = page.locator('.cuelist input[type="text"]').last();
  await cueInput.fill('Verified subtitle text');
  await cueInput.blur();
  await page.waitForTimeout(400);

  const persistedText = await page.evaluate(() => {
    const c = window.__EDITOR_STORE__.getState().project.clips.find((x) => x.kind === 'caption');
    const cues = c?.caption?.cues ?? [];
    return cues[cues.length - 1]?.text;
  });

  const captionsPass = afterAddCues === initialCuesCount + 1 && persistedText === 'Verified subtitle text';
  if (!captionsPass) failures++;
  console.log(`${captionsPass ? 'PASS' : 'FAIL'}  Captions panel adds and persists edited cue [cues: ${afterAddCues}, text: "${persistedText}"]`);

  console.log(`\nPage errors: ${errors.length}`);
  errors.forEach((e) => console.error('  error:', e));
  await browser.close();

  if (failures > 0 || errors.length > 0) {
    console.error(`\nFAILED: ${failures} panel check(s) failed.`);
    process.exit(1);
  }

  console.log('\nALL PANEL ACTION AUDITS PASSED CLEANLY.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
