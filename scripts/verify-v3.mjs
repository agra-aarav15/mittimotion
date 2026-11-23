/**
 * v3 verification: drives the built app in headless Chromium and checks the
 * Studio Launcher, the unified editor, the AI Director (0-key offline honesty),
 * the in-editor modals and the route fold-back.
 *
 * Runs as: `BASE=http://127.0.0.1:4199 node scripts/verify-v3.mjs`
 *
 * Every artifact is written to F: (default F:\mitti-tmp\v3-verify) and Chromium's
 * profile/crash dumps are pinned to F: too — the machine's C: drive is full.
 * Exits non-zero when any check fails or any page/console error is seen.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'http://127.0.0.1:4199';
const OUT = process.env.OUT ?? 'F:\\mitti-tmp\\v3-verify';
const CRASH_DIR = 'F:\\mitti-tmp\\crash';
const USER_DATA_DIR = 'F:\\mitti-tmp\\chromium-v3';
// The bundled browsers live in the per-user cache; allow an explicit override.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = `${process.env.USERPROFILE ?? ''}\\AppData\\Local\\ms-playwright`;
}
mkdirSync(OUT, { recursive: true });
mkdirSync(CRASH_DIR, { recursive: true });
// The checks below are written for a first-launch context (0 keys, no recent
// projects, default zoom). A persistent profile keeps localStorage between
// runs, so start from a clean profile at the required F: path every run.
rmSync(USER_DATA_DIR, { recursive: true, force: true });
mkdirSync(USER_DATA_DIR, { recursive: true });

/**
 * A tiny solid-colour opaque PNG as a data URL, built with zlib so no asset or
 * dependency is needed. A data: URL does not taint the canvas, so the thumbnail
 * pixel readback stays legal. Used by the fix-5 thumbnail proof.
 */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}
function solidPngDataUrl(size, [r, g, b]) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0; // filter: none
    for (let x = 0; x < size; x += 1) {
      const p = y * stride + 1 + x * 4;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
      raw[p + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}
const TINY_PNG = solidPngDataUrl(4, [224, 122, 79]);

// Playwright owns the profile switch, so the F:-backed profile goes through
// `launchPersistentContext` (passing `--user-data-dir` in `args` is rejected).
const ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
  headless: true,
  viewport: { width: 1600, height: 1000 },
  colorScheme: 'dark',
  args: ['--disable-crash-reporter', '--crash-dumps-dir=F:\\mitti-tmp\\crash'],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
const errors = [];
// Check D deliberately serves HTTP 400 from the Gemini endpoint, which the
// browser itself reports as a failed-resource console error. Only those induced
// failures are exempted, and only while that interception window is open;
// every other console error and every pageerror still fails the final gate.
const deliberateNetworkErrors = [];
let deliberateFailureWindow = false;
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const text = m.text().slice(0, 300);
  if (deliberateFailureWindow && /Failed to load resource/.test(text) && /status of 400/.test(text)) {
    deliberateNetworkErrors.push(text);
    return;
  }
  errors.push('console: ' + text);
});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const shot = async (name) => page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 80 });
const count = (sel) => page.locator(sel).count();
const visible = async (loc) => (await loc.count()) > 0 && (await loc.first().isVisible());
const hashNow = () => page.evaluate(() => location.hash);

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    check(name, false, 'threw: ' + String(e).split('\n')[0].slice(0, 200));
  }
}

// ---- Home, first launch ----
await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);
await shot('01-home');
await step('home', async () => {
  const body = await page.locator('body').innerText();
  check('home: launcher renders', (await count('.launch__hero')) === 1);
  check('home: no Prayagraj sample', !/Prayagraj/i.test(body));
  check('home: 4 aspect choices', (await count('.launch__aspect')) === 4);
  check('home: AI prompt box', (await count('#launch-prompt')) === 1);
  check('home: 3 suggestion pills', (await count('.launch__pill')) === 3);
  check('home: empty recent-projects line', /saved projects will appear here/i.test(body));
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  check('home: terracotta accent token', accent.toLowerCase() === '#e07a4f', accent);
  // Permanent copy guard: the helper line under the CTA pair must keep the
  // conventional ASCII shortcut wording, with no U+2318 command glyph.
  const helperText = (await page.locator('.launch__briefnote').innerText()).replace(/\s+/g, ' ').trim();
  check(
    'home: helper line uses ASCII "Ctrl/Cmd + Enter to run the import."',
    helperText.includes('Ctrl/Cmd + Enter to run the import.'),
    helperText.slice(-120),
  );
  const homeBody = await page.locator('body').innerText();
  check('home: no U+2318 command glyph anywhere on Home', !homeBody.includes('\u2318'));
  console.log('      body background:', bg);
});

// ---- Home settings button on a clean launch (must stay a modal over Home) ----
await step('home settings', async () => {
  await page.getByRole('button', { name: /AI keys/i }).click();
  await page.waitForTimeout(900);
  const hash = await hashNow();
  const dialog = await count('[role="dialog"]');
  console.log(`      after Home "AI keys & settings": hash=${hash} dialogs=${dialog}`);
  await shot('02-home-settings');
  check('home: "AI keys & settings" opens a modal and keeps #home', dialog > 0 && hash.includes('home'), `hash=${hash}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
});

// ---- Empty blank project: legacy routes must fold into the in-editor modals ----
await step('empty route fold', async () => {
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: /Start blank project/i }).click();
  await page.waitForTimeout(1600);
  let hash = await hashNow();
  check('empty: Start blank project lands on #/editor', hash.includes('editor'), hash);
  check('empty: no clips on a blank project', (await count('.tlclip')) === 0, String(await count('.tlclip')));

  await page.evaluate(() => {
    location.hash = '#/export';
  });
  await page.waitForTimeout(1200);
  hash = await hashNow();
  check('empty: #/export folds into #/editor', hash.includes('editor'), hash);
  check('empty: #/export opens .export-modal over the workspace', await visible(page.locator('.export-modal')));
  await shot('02b-empty-export-fold');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  check('empty: Escape closes the export modal', (await count('.export-modal')) === 0);

  await page.evaluate(() => {
    location.hash = '#/settings';
  });
  await page.waitForTimeout(1200);
  hash = await hashNow();
  check('empty: #/settings folds into #/editor', hash.includes('editor'), hash);
  check('empty: #/settings opens .settings-modal over the workspace', await visible(page.locator('.settings-modal')));
  await shot('02c-empty-settings-fold');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
});

// ---- Blank project with a prompt -> editor + AI Director ----
await step('start blank', async () => {
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.locator('.launch__aspect').nth(1).click();
  await page.locator('#launch-prompt').fill('Punchy 30s vertical reel');
  await page.getByRole('button', { name: /Start blank project/i }).click();
  await page.waitForTimeout(1800);
  await shot('03-editor-blank-ai');
  const hash = await hashNow();
  check('editor: lands on #/editor', hash.includes('editor'), hash);
  check('editor: 6 rail workspaces', (await count('.edrail__item')) === 6, String(await count('.edrail__item')));
  const top = await page.locator('.etb').innerText();
  check('topbar: single AI Director button', /AI Director/.test(top) && !/Auto ?Edit|AutoCut|Vibe/i.test(top), top.replace(/\n/g, ' | '));
  check('topbar: Import + Export present', /Import/.test(top) && /Export/.test(top));
  check('ai director: panel opened from Home prompt', (await count('.aidirector')) > 0);
  const promptVal = await page.locator('.aidirector textarea').first().inputValue().catch(() => '');
  check('ai director: Home prompt carried over', /Punchy 30s/.test(promptVal), promptVal);
  const panel = await page.locator('.edpanel').innerText();
  check('ai director: 3 mode tabs', /Direct/.test(panel) && /Viral Clips/i.test(panel) && /Styles/i.test(panel));
  check('ai director: offline state is honest', /Offline Film Grammar Active/i.test(panel));
  const panelText = await page.locator('.aidirector').innerText();
  check('ai director: 0-key shows "Connect Free AI"', /Connect Free AI/i.test(panelText));
  // Permanent visual-regression guard: the offline CTA must read "Connect Free
  // AI" in full and must never be clipped horizontally (button + label span).
  const connectBtn = page.getByRole('button', { name: 'Connect Free AI', exact: true }).first();
  const connectFacts = (await connectBtn.count())
    ? await connectBtn.evaluate((el) => {
        const measure = (node) => (node ? { scrollWidth: node.scrollWidth, clientWidth: node.clientWidth } : null);
        const labels = [...el.querySelectorAll('.mm-btn__label')];
        return {
          text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
          button: measure(el),
          labels: labels.map((node) => ({ text: (node.textContent || '').trim(), ...measure(node) })),
        };
      })
    : null;
  const fitsHorizontally = (box) => Boolean(box) && box.scrollWidth <= box.clientWidth + 1;
  check(
    'ai director: "Connect Free AI" button is not clipped',
    Boolean(connectFacts) &&
      connectFacts.text === 'Connect Free AI' &&
      fitsHorizontally(connectFacts.button) &&
      connectFacts.labels.every((label) => label.text === 'Connect Free AI' && fitsHorizontally(label)),
    JSON.stringify(connectFacts),
  );
  check('ai director: 0-key never claims "AI Model Ready"', !/AI Model Ready/i.test(panelText));
  check('ai director: 0-key has zero issue alerts', (await count('.aidirector__issue')) === 0, String(await count('.aidirector__issue')));
  check('monitor: empty drop card', (await count('.edstage__dropcard')) === 1);
  const pill = await page.locator('.etb__pill').innerText();
  check('editor: vertical aspect carried from Home', /9:16/.test(pill), pill);
});

// ---- 0-key generation must degrade to a real local result, never an error ----
// On a BLANK project the Director's primary action is the Motion Reel compiler
// ("Generate reel"), which degrades to the deterministic local director + Scene
// DSL when no provider is configured; projects with footage keep the edit-plan
// path and its local Film Grammar plan. Both are honest local results, so the
// check accepts either — and still requires zero error alerts.
await step('ai generate offline', async () => {
  const primary = page.locator('.aidirector').getByRole('button', { name: /Generate (Edit|reel|motion)/i }).first();
  await primary.click();
  await page.waitForTimeout(3500);
  const panelText = await page.locator('.aidirector').innerText();
  const filmGrammar = /Local Film Grammar/i.test(panelText);
  const reelReady = /Reel ready|Compiled reel|scene/i.test(panelText);
  const motionClips = await page.locator('.tlclip').count();
  check(
    'ai director: 0-key generation degrades to a real local result (plan or reel)',
    filmGrammar || (reelReady && motionClips > 0),
    `filmGrammar=${filmGrammar} reelReady=${reelReady} clips=${motionClips} :: ${panelText.replace(/\n/g, ' | ').slice(0, 200)}`,
  );
  check(
    'ai director: 0-key generation shows zero issue alerts',
    (await count('.aidirector__issue')) === 0,
    String(await count('.aidirector__issue')),
  );
  await shot('03b-ai-offline-plan');
});

// ---- Timeline toolbar ----
await step('timeline', async () => {
  const labels = await page.locator('.edtl__toolbar button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent?.trim()));
  console.log('      timeline toolbar:', labels.join(' · '));
  for (const want of ['Split at playhead', 'Delete selection', 'Ripple delete selection', 'Duplicate clip', 'Toggle snapping', 'Fit timeline to viewport']) {
    check(`timeline: "${want}" button`, labels.includes(want));
  }
  check('timeline: Video + Audio track buttons', labels.some((l) => /Video Track/.test(l ?? '')) && labels.some((l) => /Audio Track/.test(l ?? '')));
});

// ---- AI Director tabs ----
await step('ai tabs', async () => {
  await page.locator('.aidirector').getByText(/Viral Clips/i).first().click();
  await page.waitForTimeout(400);
  check('ai director: Viral Clips has Find Best Clips', await visible(page.getByRole('button', { name: /Find Best Clips/i })));
  await shot('04-ai-viral');
  await page.locator('.aidirector').getByText(/Styles/i).first().click();
  await page.waitForTimeout(600);
  check('ai director: Styles tab shows vibe swatches', (await count('.aidirector canvas')) > 0, String(await count('.aidirector canvas')));
  await shot('05-ai-styles');
});

// ---- Export + Settings modals stay in the editor ----
await step('export modal', async () => {
  await page.locator('.etb').getByRole('button', { name: 'Export' }).click();
  await page.waitForTimeout(900);
  await shot('06-export-modal');
  const hash = await hashNow();
  check('export: opens as in-editor modal', (await count('[role="dialog"]')) > 0 && hash.includes('editor') && (await count('.edtl')) === 1, hash);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  check('export: Escape closes, editor still mounted', (await count('[role="dialog"]')) === 0 && (await count('.edtl')) === 1);
});
await step('settings modal', async () => {
  await page.locator('.etb').getByRole('button', { name: /Settings and AI keys/i }).click();
  await page.waitForTimeout(900);
  await shot('07-settings-modal');
  const hash = await hashNow();
  check('settings: opens as in-editor modal', (await count('[role="dialog"]')) > 0 && hash.includes('editor'), hash);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
});

// ---- Rail groups ----
await step('rail groups', async () => {
  for (const [label, subs] of [['Text', ['Titles', 'Captions']], ['Effects', ['Effects', 'Transitions', 'Color Looks']], ['Motion', ['Motion Templates', 'Shapes & Elements', 'Split Layouts']]]) {
    await page.locator('.edrail__item', { hasText: label }).click();
    await page.waitForTimeout(400);
    const seg = await page.locator('.dock__seg-btn').allInnerTexts();
    check(`rail: ${label} has sub-pills ${subs.join('/')}`, subs.every((s) => seg.includes(s)), seg.join(','));
  }
  await shot('08-rail-motion');
});

// ---- Real edit: add a title, split with nothing selected, ripple delete, shortcuts ----
await step('manual edit', async () => {
  await page.locator('.edrail__item', { hasText: 'Text' }).click();
  await page.waitForTimeout(500);
  const clipsBefore = await count('.tlclip');
  // Insert the first real title tile; `.edpanel__body button` would hit the
  // family filter chips (`.catalog-chip`), which do not add a clip.
  const cards = page.locator('.edpanel__body .catalog-tile--title');
  console.log('      title tiles:', await cards.count());
  await cards.first().click();
  await page.waitForTimeout(500);
  const clipsAfter = await count('.tlclip');
  check('edit: inserting a title adds a timeline clip', clipsAfter > clipsBefore, `${clipsBefore} -> ${clipsAfter}`);
  if (clipsAfter === 0) return;

  // Deselect, park the playhead inside the clip, press S.
  const box = await page.locator('.tlclip').first().boundingBox();
  const lane = await page.locator('.edtl__ruler').boundingBox();
  await page.mouse.click(box.x + box.width / 2, lane.y + 8);
  await page.waitForTimeout(300);
  const selectedAfterSeek = await count('.tlclip.is-selected');
  await page.keyboard.press('s');
  await page.waitForTimeout(400);
  const afterSplit = await count('.tlclip');
  check('edit: S splits at playhead', afterSplit === clipsAfter + 1, `${clipsAfter} -> ${afterSplit} (selected before split: ${selectedAfterSeek})`);
  await shot('09-after-split');

  // Ripple delete the first clip: the survivor must slide to 0.
  await page.locator('.tlclip').first().click({ position: { x: 6, y: 6 } });
  await page.waitForTimeout(200);
  await page.keyboard.press('Shift+Delete');
  await page.waitForTimeout(400);
  const afterRipple = await count('.tlclip');
  const firstLeft = afterRipple > 0 ? await page.locator('.tlclip').first().evaluate((el) => parseFloat(getComputedStyle(el).left)) : -1;
  check('edit: Shift+Delete ripple-deletes and closes the gap', afterRipple === afterSplit - 1 && Math.abs(firstLeft) < 2, `clips ${afterSplit} -> ${afterRipple}, first clip left=${firstLeft}px`);

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  check('edit: one undo restores the ripple delete', (await count('.tlclip')) === afterSplit);

  await page.locator('.tlclip').first().click({ position: { x: 6, y: 6 } });
  await page.keyboard.press('Control+d');
  await page.waitForTimeout(400);
  check('edit: Ctrl+D duplicates', (await count('.tlclip')) === afterSplit + 1, String(await count('.tlclip')));

  // Ctrl+J toggles the AI Director.
  await page.mouse.click(lane.x + 400, lane.y + 8);
  await page.keyboard.press('Control+j');
  await page.waitForTimeout(500);
  check('shortcut: Ctrl+J opens AI Director', (await count('.aidirector')) > 0);

  // Ctrl+wheel zoom / Shift+Z fit. The readout is pinned at the 240 px/s
  // ceiling for short timelines, so step off it first — otherwise a correct
  // clamp makes the "zooms" assertions impossible to satisfy.
  const readout = page.locator('.edtl__zoomreadout');
  const zoomValue = async () => parseFloat((await readout.innerText()).replace(/[^0-9.]/g, ''));
  const zoomOut = page.getByRole('button', { name: /Zoom out/i }).first();
  if ((await zoomValue()) >= 240) {
    await zoomOut.click();
    await page.waitForTimeout(300);
  }
  const z0 = await zoomValue();
  const sc = await page.locator('.edtl__scroll').boundingBox();
  await page.mouse.move(sc.x + 300, sc.y + 60);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await page.waitForTimeout(400);
  const z1 = await zoomValue();
  check('timeline: Ctrl+wheel zooms', z0 !== z1, `${z0} -> ${z1}`);
  // Move off the fit target as well, so Shift+Z has a change to make.
  await zoomOut.click();
  await page.waitForTimeout(300);
  const zBeforeFit = await zoomValue();
  await page.keyboard.press('Shift+Z');
  await page.waitForTimeout(400);
  const z2 = await zoomValue();
  check('timeline: Shift+Z fits', zBeforeFit !== z2, `${zBeforeFit} -> ${z2}`);
  await shot('10-editor-final');
});

// Snapshot the live project while it really has clips: the fix-5 thumbnail
// proof reuses this app-authored JSON instead of hand-building a project.
await page.waitForTimeout(900);
const capturedClipProject = await page.evaluate(() => {
  try {
    return JSON.parse(localStorage.getItem('mittimotion:autosave:v1') || 'null');
  } catch {
    return null;
  }
});

// ---- Empty-lane click clears the selection and it must STAY cleared ----
await step('empty lane deselect', async () => {
  // Precondition: a clip really is selected.
  await page.locator('.tlclip').first().click({ position: { x: 6, y: 6 } });
  await page.waitForTimeout(300);
  const selectedBefore = await count('.tlclip.is-selected');
  check('deselect: a clip is selected first (precondition)', selectedBefore >= 1, String(selectedBefore));

  // Zoom out so the video lane has empty space to the right of the last clip.
  const zoomOut = page.getByRole('button', { name: /Zoom out/i }).first();
  for (let i = 0; i < 6; i += 1) {
    await zoomOut.click();
    await page.waitForTimeout(120);
  }

  const lane = page.locator('.tlane--video').first();
  const laneCount = await lane.count();
  const box = laneCount > 0 ? await lane.boundingBox() : null;
  if (box) {
    // Element-relative position makes Playwright scroll the lane into view.
    await lane.click({ position: { x: Math.max(20, box.width - 24), y: Math.max(6, box.height / 2) } });
  }
  await page.waitForTimeout(500);
  const selectedAfter = await count('.tlclip.is-selected');
  check(
    'deselect: empty-lane click clears the selection',
    laneCount > 0 && selectedAfter === 0,
    `lane=${laneCount} selected=${selectedAfter}`,
  );
  const inspectText = await page.locator('.edinspect').innerText().catch(() => '');
  check(
    'deselect: Inspector shows the "Sequence properties" empty state',
    /Sequence properties/i.test(inspectText),
    inspectText.replace(/\n/g, ' | ').slice(0, 120),
  );
  // The real regression: it used to snap back to clips[0].
  await page.waitForTimeout(700);
  const selectedLater = await count('.tlclip.is-selected');
  check('deselect: selection stays cleared (no snap-back to clips[0])', selectedLater === 0, String(selectedLater));
  await shot('12b-empty-lane-deselect');

  // Escape path (optional reinforcement): clear, then confirm it stays clear.
  await page.locator('.tlclip').first().click({ position: { x: 6, y: 6 } });
  await page.waitForTimeout(250);
  const selectedForEscape = await count('.tlclip.is-selected');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  const selectedAfterEscape = await count('.tlclip.is-selected');
  check(
    'deselect: Escape clears the selection and it stays clear',
    selectedForEscape >= 1 && selectedAfterEscape === 0,
    `${selectedForEscape} -> ${selectedAfterEscape}`,
  );
});

// ---- Legacy routes with work open fold into the editor ----
await step('legacy routes', async () => {
  await page.evaluate(() => { location.hash = '#/export'; });
  await page.waitForTimeout(1200);
  const hash = await hashNow();
  check('route: #/export with a project open stays in editor + modal', hash.includes('editor') && (await count('[role="dialog"]')) > 0 && (await count('.export-modal')) > 0, hash);
  await page.keyboard.press('Escape');
});

// ---- Back home: the project is in Recent ----
await step('recent', async () => {
  await page.getByRole('button', { name: /Back to projects/i }).click();
  await page.waitForTimeout(1500);
  await shot('11-home-recent');
  check('home: created project appears in Recent', (await count('.launch__card')) >= 1, String(await count('.launch__card')));
});

// ---- (A) Home -> "Open in AI Director" with an explicitly EMPTY brief ----
await step('home empty brief', async () => {
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1400);
  await page.locator('#launch-prompt').fill('');
  await page.getByRole('button', { name: /Open in AI Director/i }).first().click();
  await page.waitForTimeout(1800);

  const hash = await hashNow();
  check('home empty brief: lands on #/editor', hash.includes('editor'), hash);
  check(
    'home empty brief: the AI Director surface opened (not Media)',
    (await count('.aidirector')) > 0,
    String(await count('.aidirector')),
  );
  const promptVal = await page.locator('.aidirector textarea').first().inputValue().catch(() => 'missing');
  check('home empty brief: Director prompt stays empty', promptVal === '', JSON.stringify(promptVal));
  const applyEdit = page.getByRole('button', { name: 'Apply Edit', exact: true });
  const applyVisible = (await applyEdit.count()) > 0 && (await applyEdit.first().isVisible());
  check('home empty brief: no plan auto-ran (no visible Apply Edit)', !applyVisible, `applyEditVisible=${applyVisible}`);
  await shot('12-home-empty-brief');
});

// ---- (C) Image-only project: the offline Film Grammar still builds a plan ----
await step('image-only offline plan', async () => {
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: /Start blank project/i }).click();
  // Let the 800ms autosave debounce write localStorage before patching it.
  await page.waitForTimeout(1800);

  const seedPayload = await page.evaluate(() => {
    const raw = localStorage.getItem('mittimotion:autosave:v1');
    const project = raw ? JSON.parse(raw) : null;
    if (!project) return null;
    project.clips = [];
    project.media = [
      {
        id: 'img-verify-1',
        kind: 'image',
        name: 'Still 01',
        fileName: 'still-01.jpg',
        duration: 0,
        width: 1920,
        height: 1080,
        importedAt: Date.now(),
      },
    ];
    return JSON.stringify(project);
  });
  // Fix A flushes the live project on pagehide, which would overwrite a seed
  // written by page.evaluate before the reload. An init script runs in the new
  // document *after* the old pagehide flush, so the seed wins; the
  // sessionStorage marker stops it re-seeding on later navigations.
  if (seedPayload) {
    await page.addInitScript(
      (payload) => {
        try {
          if (!sessionStorage.getItem('__verifySeedImageOnce')) {
            localStorage.setItem('mittimotion:autosave:v1', payload);
            sessionStorage.setItem('__verifySeedImageOnce', '1');
          }
        } catch {
          /* storage unavailable */
        }
      },
      seedPayload,
    );
  }
  check('image-only: autosave project seeded', Boolean(seedPayload), seedPayload ? seedPayload.slice(0, 60) : 'null');

  await page.evaluate(() => {
    location.hash = '#/editor';
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);

  await page.keyboard.press('Control+j');
  await page.waitForTimeout(600);
  const directorOpen = (await count('.aidirector')) > 0;
  if (directorOpen) {
    // Generate Edit requires a brief (AiDirectorPanel generate() returns early on
    // an empty prompt), so type one exactly as a user would.
    await page.locator('.aidirector textarea').first().fill('30s energetic reel');
    await page.waitForTimeout(200);
    await page.locator('.aidirector').getByRole('button', { name: /Generate Edit/i }).click();
    await page.waitForTimeout(2500);
  }
  const panelText = directorOpen ? await page.locator('.aidirector').innerText() : '';
  const planRendered = (await count('.aidirector__plan-actions')) > 0;
  check(
    'image-only: shows a Local Film Grammar plan',
    /Local Film Grammar/i.test(panelText) && planRendered,
    `planActions=${planRendered} ${panelText.replace(/\n/g, ' | ').slice(0, 140)}`,
  );
  const applyEdit = page.getByRole('button', { name: 'Apply Edit', exact: true });
  const applyCount = await applyEdit.count();
  const applyVisible = applyCount > 0 && (await applyEdit.first().isVisible());
  const applyEnabled = applyVisible ? await applyEdit.first().isEnabled() : false;
  check(
    'image-only: "Apply Edit" is visible and enabled',
    applyVisible && applyEnabled,
    `count=${applyCount} visible=${applyVisible} enabled=${applyEnabled}`,
  );
  check('image-only: zero .aidirector__issue alerts', (await count('.aidirector__issue')) === 0, String(await count('.aidirector__issue')));
  await shot('13-image-only-plan');
});

// ---- (D) Gemini HTTP 400 (invalid key) must fall back to the offline plan ----
await step('gemini 400 fallback', async () => {
  // The built app injects the real platform bridge (src/main.tsx:21), so the key
  // is read by WebPlatform.getSecret with prefix 'mitti.dev.secret.' (web.ts:41).
  await page.evaluate(() => {
    localStorage.setItem('mitti.dev.secret.mittimotion.ai.apiKey.gemini', 'AIzaSyDVERIFYONLY0123456789');
  });
  let geminiHits = 0;
  deliberateFailureWindow = true;
  await page.route('**/generativelanguage.googleapis.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
        },
      });
    }
    geminiHits += 1;
    return route.fulfill({
      status: 400,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify({
        error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' },
      }),
    });
  });

  const seedPayload = await page.evaluate(() => {
    const raw = localStorage.getItem('mittimotion:autosave:v1');
    const project = raw ? JSON.parse(raw) : null;
    if (!project) return null;
    project.clips = [];
    project.media = [
      {
        id: 'vid-verify-1',
        kind: 'video',
        name: 'Clip 01',
        fileName: 'clip-01.mp4',
        duration: 8,
        width: 1920,
        height: 1080,
        fps: 30,
        hasAudio: true,
        importedAt: Date.now(),
      },
    ];
    return JSON.stringify(project);
  });
  // Same pagehide-flush workaround as the image-only step, own marker key.
  if (seedPayload) {
    await page.addInitScript(
      (payload) => {
        try {
          if (!sessionStorage.getItem('__verifySeedVideoOnce')) {
            localStorage.setItem('mittimotion:autosave:v1', payload);
            sessionStorage.setItem('__verifySeedVideoOnce', '1');
          }
        } catch {
          /* storage unavailable */
        }
      },
      seedPayload,
    );
  }
  check('gemini 400: autosave video project seeded', Boolean(seedPayload), seedPayload ? seedPayload.slice(0, 60) : 'null');

  await page.evaluate(() => {
    location.hash = '#/editor';
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);

  await page.keyboard.press('Control+j');
  await page.waitForTimeout(900);
  const directorOpen = (await count('.aidirector')) > 0;
  // With a stored key the panel must NOT be in the 0-key offline state, or the
  // fallback assertions below would pass without ever exercising the provider.
  const readyPanelText = directorOpen ? await page.locator('.aidirector').innerText() : '';
  check(
    'gemini 400: Director is in a usable AI state (not the 0-key offline banner)',
    directorOpen && !/Offline Film Grammar Active/i.test(readyPanelText),
    readyPanelText.replace(/\n/g, ' | ').slice(0, 160),
  );
  if (directorOpen) {
    await page.locator('.aidirector textarea').first().fill('30s energetic reel');
    await page.waitForTimeout(200);
    await page.locator('.aidirector').getByRole('button', { name: /Generate Edit/i }).click();
    await page.waitForTimeout(3000);
  }
  // The failed SSE request plus the http.ts body-recovery request both hit the
  // intercepted endpoint; a 0 here would mean the offline path ran instead.
  check(
    'gemini 400: provider was actually called',
    geminiHits >= 1,
    `hits=${geminiHits} (expected 2 after the http.ts recovery fix)`,
  );
  const panelText = directorOpen ? await page.locator('.aidirector').innerText() : '';
  const planRendered = (await count('.aidirector__plan-actions')) > 0;
  check(
    'gemini 400: falls back to the Local Film Grammar plan',
    /Local Film Grammar/i.test(panelText) && planRendered,
    `planActions=${planRendered} ${panelText.replace(/\n/g, ' | ').slice(0, 140)}`,
  );
  const applyEdit = page.getByRole('button', { name: 'Apply Edit', exact: true });
  const applyCount = await applyEdit.count();
  const applyVisible = applyCount > 0 && (await applyEdit.first().isVisible());
  const applyEnabled = applyVisible ? await applyEdit.first().isEnabled() : false;
  check(
    'gemini 400: "Apply Edit" is visible and enabled',
    applyVisible && applyEnabled,
    `count=${applyCount} visible=${applyVisible} enabled=${applyEnabled}`,
  );
  check('gemini 400: zero .aidirector__issue alerts', (await count('.aidirector__issue')) === 0, String(await count('.aidirector__issue')));
  await page.unroute('**/generativelanguage.googleapis.com/**');
  deliberateFailureWindow = false;
  await shot('14-gemini-400-fallback');
});

// ---- Real import -> immediate "Back to projects": the 800ms library race guard ----
await step('library race round trip', async () => {
  // Headless Chromium on localhost IS a secure context, so
  // WebPlatform.pickMediaFiles would take the File System Access path
  // (web.ts:198) and Playwright could never see a filechooser. Disable just
  // that API, exactly as the repo's other drivers do, so the app uses its own
  // production web fallback `pickViaInput` (web.ts:128, a real <input type=file>).
  await page.addInitScript(() => {
    if (window.showOpenFilePicker) window.showOpenFilePicker = undefined;
  });
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1400); // let any earlier 800ms debounce settle

  const pngPath = path.join(OUT, 'verify-race.png');
  writeFileSync(pngPath, Buffer.from(TINY_PNG.split(',')[1], 'base64'));
  const importedName = 'verify-race.png';

  // Drive the REAL import: the platform bridge opens a hidden file input.
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Import footage & edit/i }).first().click();
  const chooser = await chooserPromise;
  await chooser.setFiles(pngPath);

  // Detect the real editor mount, then click Back immediately — no
  // page.evaluate may sit between detection and the click.
  const mountWaitStart = Date.now();
  let mounted = false;
  try {
    await page.waitForFunction(
      () => location.hash.includes('editor') && Boolean(document.querySelector('.tlclip')),
      undefined,
      { timeout: 15000 },
    );
    await page.locator('.tlclip').first().waitFor({ state: 'visible', timeout: 5000 });
    mounted = true;
  } catch {
    mounted = false;
  }
  const mountMs = Date.now() - mountWaitStart;
  const detectedAt = Date.now();
  check('race: real import mounts the editor with a visible clip', mounted, `mountMs=${mountMs}`);

  await page.getByRole('button', { name: /Back to projects/i }).click();
  const clickLatencyMs = Date.now() - detectedAt;

  // Read the library only AFTER the click: this is the fix guard. Pre-fix
  // nothing writes between the click and this read (the 800ms debounce has not
  // run — archived pre-fix evidence: verify-prefix.txt recorded
  // hasImportedMedia=false at clickMs=386, and the adversary recorded
  // libraryImmediatelyAfterClick clips=0); post-fix the flush is synchronous.
  const afterClick = await page.evaluate((name) => {
    const raw = localStorage.getItem('mittimotion:library:v1');
    let store = {};
    try {
      store = raw ? JSON.parse(raw) : {};
    } catch {
      store = {};
    }
    const entries = Object.entries(store).map(([id, project]) => ({
      id,
      clips: Array.isArray(project?.clips) ? project.clips.length : -1,
      mediaNames: Array.isArray(project?.media) ? project.media.map((m) => m?.fileName).filter(Boolean) : [],
    }));
    return { hasImportedMedia: entries.some((entry) => entry.mediaNames.includes(name)), entries };
  }, importedName);

  check(
    'race: the Back click is immediate (no 800ms wait)',
    mounted && clickLatencyMs < 800,
    `mountMs=${mountMs} clickLatencyMs=${clickLatencyMs}`,
  );
  check(
    'race: the import is persisted to the library before the editor is left (fix guard)',
    mounted && afterClick.hasImportedMedia,
    `hasImportedMedia=${afterClick.hasImportedMedia} entries=${JSON.stringify(afterClick.entries)}`,
  );

  await page.waitForTimeout(700); // home route + list render
  const topCard = page.locator('.launch__card').first();
  const topCardCount = await topCard.count();
  const topText = topCardCount > 0 ? (await topCard.innerText()).replace(/\s+/g, ' ').trim() : '';
  check(
    'race: top card shows the imported project as 1 clip (not Empty/0 clips)',
    topCardCount > 0 && !/\bEmpty\b|\b0 clips\b/.test(topText) && /\b1 clip\b/.test(topText),
    topText.slice(0, 160),
  );

  const cardOutline = topCard.locator('.launch__outline');
  await cardOutline.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  const outlineCount = await cardOutline.count();
  check(
    'race: the imported project card shows no .launch__outline',
    topCardCount > 0 && outlineCount === 0,
    `outline=${outlineCount}`,
  );

  const cardCanvas = topCard.locator('canvas.launch__canvas').first();
  const pixels =
    (await cardCanvas.count()) > 0
      ? await cardCanvas
          .evaluate((canvas) => {
            const context = canvas.getContext('2d');
            if (!context) return { error: 'no 2d context' };
            const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
            let opaque = 0;
            for (let i = 3; i < data.length; i += 4) if (data[i] > 0) opaque += 1;
            return { width: canvas.width, height: canvas.height, opaque };
          })
          .catch((error) => ({ error: String(error).split('\n')[0].slice(0, 120) }))
      : { error: 'no canvas' };
  check(
    'race: the imported project card paints a real thumbnail',
    (pixels.opaque ?? 0) > 0,
    JSON.stringify(pixels),
  );

  await shot('16-library-race');

  if (topCardCount > 0) {
    await topCard.locator('.launch__cardopen').click();
    await page.waitForTimeout(1400);
  }
  const reopenedHash = await hashNow();
  const reopenedClips = await count('.tlclip');
  check(
    'race: reopening that card lands in the editor with the clip intact',
    reopenedHash.includes('editor') && reopenedClips >= 1,
    `hash=${reopenedHash} clips=${reopenedClips}`,
  );
  await shot('16b-library-race-reopened');
});

// ---- Fix 5 pixel proof: a real still paints; a missing still keeps the outline ----
await step('home thumbnails', async () => {
  // Reuse the app's own captured project (clips intact) and any saved empty
  // project, patching only names/media/cover so every field stays schema-valid
  // (src/core/library.ts:13 stores a Record<id, Project>).
  const patched = await page.evaluate(({ project, png }) => {
    const raw = localStorage.getItem('mittimotion:library:v1');
    let store = {};
    try {
      store = raw ? JSON.parse(raw) : {};
    } catch {
      store = {};
    }
    if (!store || typeof store !== 'object') store = {};
    const entries = Object.entries(store).filter(([, p]) => p && Array.isArray(p.clips) && Array.isArray(p.media));
    const summary = entries.map(([id, p]) => `${id}:${p.clips.length}clips`);
    const source =
      project && Array.isArray(project.clips) && project.clips.length > 0
        ? project
        : entries.find(([, p]) => p.clips.length > 0)?.[1] ?? null;
    if (!source) return { ok: false, reason: 'no project with clips available', entries: summary };

    const painted = JSON.parse(JSON.stringify(source));
    painted.id = 'verify-thumb-painted';
    painted.name = 'Verify thumb painted';
    painted.updatedAt = Date.now();
    painted.media = [
      {
        id: 'img-thumb-1',
        kind: 'image',
        name: 'Thumb Still',
        fileName: 'thumb.png',
        duration: 0,
        width: 1920,
        height: 1080,
        importedAt: Date.now(),
        thumbnailDataUrl: png,
      },
    ];
    const coverClip = painted.clips[0];
    coverClip.kind = 'image';
    coverClip.mediaId = 'img-thumb-1';

    const existingControl = entries.find(([, p]) => p.clips.length === 0)?.[1];
    const control = existingControl ? JSON.parse(JSON.stringify(existingControl)) : JSON.parse(JSON.stringify(source));
    if (!existingControl) {
      control.clips = [];
      control.media = [];
    }
    control.id = 'verify-thumb-empty';
    control.name = 'Verify thumb empty';
    control.updatedAt = Date.now() - 1000;

    store['verify-thumb-painted'] = painted;
    store['verify-thumb-empty'] = control;
    localStorage.setItem('mittimotion:library:v1', JSON.stringify(store));
    return { ok: true, capturedClips: source.clips.length, controlSource: existingControl ? 'existing' : 'derived', entries: summary };
  }, { project: capturedClipProject, png: TINY_PNG });
  check('thumb: library patched with a real still and an empty control', patched.ok, JSON.stringify(patched));

  await page.evaluate(() => {
    location.hash = '#/home';
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);

  const paintedCard = page.locator('.launch__card', { hasText: 'Verify thumb painted' });
  const controlCard = page.locator('.launch__card', { hasText: 'Verify thumb empty' });
  const paintedCount = await paintedCard.count();
  const controlCount = await controlCard.count();
  check('thumb: both the still card and the empty control card render', paintedCount > 0 && controlCount > 0, `painted=${paintedCount} control=${controlCount}`);

  // The paint effect detaches the outline only after renderFrame has run.
  if (paintedCount > 0) {
    await paintedCard.locator('.launch__outline').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(250);
  }

  const measure = async (card) => {
    if ((await card.count()) === 0) return { error: 'card missing' };
    return card
      .locator('.launch__canvas')
      .first()
      .evaluate((canvas) => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return { error: 'no 2d context' };
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let opaque = 0;
        let bright = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 0) {
            opaque += 1;
            if (data[i] + data[i + 1] + data[i + 2] > 24) bright += 1;
          }
        }
        return { width: canvas.width, height: canvas.height, total: data.length / 4, opaque, bright };
      })
      .catch((error) => ({ error: String(error).split('\n')[0].slice(0, 140) }));
  };

  const paintedPixels = await measure(paintedCard);
  check(
    'thumb: a card with a real media still paints a non-black frame',
    (paintedPixels.bright ?? 0) > 0,
    JSON.stringify(paintedPixels),
  );

  const paintedOutline = await paintedCard.locator('.launch__outline').count();
  check('thumb: the painted card shows no .launch__outline', paintedOutline === 0, `outline=${paintedOutline}`);

  const controlPixels = await measure(controlCard);
  const controlOutlineVisible =
    (await controlCard.locator('.launch__outline').count()) > 0 &&
    (await controlCard.locator('.launch__outline').first().isVisible().catch(() => false));
  check(
    'thumb: a card without a usable still falls back to .launch__outline',
    controlOutlineVisible && (controlPixels.bright ?? 0) === 0,
    `outlineVisible=${controlOutlineVisible} ${JSON.stringify(controlPixels)}`,
  );

  await shot('15-thumbnails');
});

// ---- Final honesty gate: no page errors and no console errors anywhere ----
check(
  'final: zero pageerror and zero console.error for the whole run',
  errors.length === 0,
  `${errors.slice(0, 3).join(' | ') || 'clean'} (induced provider 400s excluded: ${deliberateNetworkErrors.length})`,
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log(`page/console errors: ${errors.length}`);
for (const e of [...new Set(errors)].slice(0, 10)) console.log('  ' + e);
console.log(`screenshots: ${OUT}`);
await ctx.close();

if (failed.length > 0 || errors.length > 0) {
  console.log(`VERIFY FAILED (${failed.length} failed check(s), ${errors.length} error(s))`);
  process.exitCode = 1;
} else {
  console.log('VERIFY OK');
}
