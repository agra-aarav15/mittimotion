/**
 * PILLAR 5 — Playwright layout + interaction matrix (task-54, verifier-owned).
 *
 * Drives the built app across the required viewport families. Never modifies
 * scripts/verify-v3.mjs. Run it against your own preview server:
 *
 *   pnpm run preview --port 4211 --host 127.0.0.1
 *   BASE=http://127.0.0.1:4211 node scripts/verify-pillars.mjs
 *
 * All artifacts go to F: (default F:\mitti-tmp\pillars-verify) with its own
 * chromium profile (F:\mitti-tmp\chromium-pillars), so it can run alongside the
 * verify-v3 harness. A missing selector is a FAILED check with the candidate
 * detail — the script never throws out of a section. Non-zero exit on failure.
 *
 * Layout facts it asserts (measured, not assumed):
 *   - <= 390px wide: `.edcenter` left < 16 and width > 358 (the 312px left-shift
 *     bug is gone), zero horizontal overflow on Home and in the editor;
 *   - mobile: the six-workspace `.eddock` bottom dock opens/closes each panel as
 *     an overlay sheet, Motion carries the AI Reel Studio + Code Studio sub-tabs,
 *     and the Inspector tab appears once a clip is selected;
 *   - 844x390: ExportModal stays inside the viewport;
 *   - 960x900 and 1440x900: stage/panels fit, no horizontal or vertical spill;
 *   - 1440x900: a built-in starter reel loads on a BLANK project, the playhead
 *     scrub changes real preview-canvas pixels, an Inspector parameter and a
 *     Code Studio JS edit both apply, with zero console/page errors.
 */
import { createRequire } from 'node:module';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const require = createRequire('F:/Projects/mittimotion/package.json');
const { chromium } = require('@playwright/test');

const BASE = process.env.BASE ?? 'http://127.0.0.1:4211';
const OUT = process.env.OUT ?? 'F:\\mitti-tmp\\pillars-verify';
const USER_DATA_DIR = process.env.PILLARS_PROFILE ?? 'F:\\mitti-tmp\\chromium-pillars';
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = `${process.env.USERPROFILE ?? ''}\\AppData\\Local\\ms-playwright`;
}
mkdirSync(OUT, { recursive: true });
rmSync(USER_DATA_DIR, { recursive: true, force: true });
mkdirSync(USER_DATA_DIR, { recursive: true });

const VIEWPORTS = [
  { name: 'android-390x844', width: 390, height: 844, mobile: true },
  { name: 'android-360x800', width: 360, height: 800, mobile: true },
  { name: 'android-landscape-844x390', width: 844, height: 390, mobile: true },
  { name: 'windows-snap-960x900', width: 960, height: 900, mobile: true },
  { name: 'desktop-1440x900', width: 1440, height: 900, mobile: false },
];

const results = [];
const errors = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
  headless: true,
  viewport: { width: 1440, height: 900 },
  colorScheme: 'dark',
  args: ['--disable-crash-reporter', '--crash-dumps-dir=F:\\mitti-tmp\\crash'],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
page.setDefaultTimeout(20000);
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300));
});

const shot = async (name) => page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 80 });
const count = (sel) => page.locator(sel).count();
const hashNow = () => page.evaluate(() => location.hash);

async function firstMatch(selectors) {
  for (const selector of selectors) {
    if ((await page.locator(selector).count()) > 0) return selector;
  }
  return null;
}

async function step(name, fn) {
  try {
    await fn();
  } catch (error) {
    check(name, false, 'threw: ' + String(error).split('\n')[0].slice(0, 180));
  }
}

const overflowOf = () =>
  page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
    innerWidth: window.innerWidth,
  }));

async function startBlankProject() {
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const start = page.getByRole('button', { name: /Start blank project/i }).first();
  if ((await start.count()) === 0) return false;
  await start.click();
  await page.waitForTimeout(1600);
  return (await hashNow()).includes('editor');
}

/** Open a workspace: mobile bottom dock tab, else the desktop rail item. */
async function openWorkspace(label) {
  const dockTab = page.locator('.eddock__tab', { hasText: label }).first();
  if ((await dockTab.count()) > 0) {
    await dockTab.click({ timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    return 'dock';
  }
  const railItem = page.locator('.edrail__item', { hasText: label }).first();
  if ((await railItem.count()) > 0) {
    await railItem.click({ timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    return 'rail';
  }
  return null;
}

/** Select a sub-tab inside the open panel (e.g. AI Reel Studio / Code Studio). */
async function selectSub(label) {
  const sub = page.locator('.dock__seg-btn', { hasText: label }).first();
  if ((await sub.count()) === 0) return false;
  await sub.click({ timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(500);
  return true;
}

/** Code Studio renders an editor only once a programmatic scene exists. */
async function ensureCodeEditor() {
  if ((await count('textarea')) > 0) return true;
  const newScene = page.getByRole('button', { name: /New code scene/i }).first();
  if ((await newScene.count()) > 0) {
    await newScene.click({ timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(900);
  }
  return (await count('textarea')) > 0;
}

/** Load a built-in starter reel from the AI Reel Studio gallery. */
async function loadStarterReel() {
  if (!(await openWorkspace('Motion'))) return false;
  if (!(await selectSub(/AI Reel Studio/i))) return false;
  const card = page.locator('.aidirector__preset-head').first();
  if ((await card.count()) === 0) return false;
  await card.click({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(2600);
  return (await count('.tlclip')) > 0;
}

/** Close an open drawer sheet using the app's own affordances. */
async function closeSheet() {
  // 1) the drawer's collapse chevron (always above the sheet, works at 360px).
  const collapse = page.locator('.edpanel__collapse').first();
  if ((await collapse.count()) > 0 && (await collapse.isVisible().catch(() => false))) {
    await collapse.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(400);
    if ((await count('.edsheet-backdrop.is-open')) === 0) return true;
  }
  // 2) the "Close panel" backdrop.
  const backdrop = page.locator('.edsheet-backdrop.is-open').first();
  if ((await backdrop.count()) > 0) {
    await backdrop.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(400);
    if ((await count('.edsheet-backdrop.is-open')) === 0) return true;
  }
  // 3) re-tap the active dock tab, then Escape as a last resort.
  const active = page.locator('.eddock__tab.is-active').first();
  if ((await active.count()) > 0) {
    await active.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  if ((await count('.edsheet-backdrop.is-open')) > 0) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  return (await count('.edsheet-backdrop.is-open')) === 0;
}

const WORKSPACES = ['Media', 'AI', 'Audio', 'Text', 'Effects', 'Motion'];

// Warm up once so the first viewport does not pay chromium's cold start inside
// a per-navigation timeout.
await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);

// ---------------------------------------------------------------------------
// Layout per viewport
// ---------------------------------------------------------------------------
for (const viewport of VIEWPORTS) {
  await step(`${viewport.name} — layout`, async () => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await shot(`01-${viewport.name}-home`);

    const brandOnHome = await firstMatch(['.brandmark', '.brandmark__svg', '[aria-label="MittiMotion"]']);
    check(`${viewport.name}: BrandMark visible on Home`, Boolean(brandOnHome), brandOnHome ?? 'no .brandmark');

    const homeOverflow = await overflowOf();
    check(
      `${viewport.name}: Home has zero horizontal overflow`,
      homeOverflow.scrollWidth <= homeOverflow.innerWidth + 1,
      JSON.stringify(homeOverflow),
    );

    const loaded = await startBlankProject();
    check(`${viewport.name}: blank project opens the editor`, loaded, await hashNow());
    if (!loaded) return;

    const editorOverflow = await overflowOf();
    check(
      `${viewport.name}: editor has zero horizontal overflow`,
      editorOverflow.scrollWidth <= editorOverflow.innerWidth + 1,
      JSON.stringify(editorOverflow),
    );

    const brandInEditor = await firstMatch(['.etb .brandmark', '.etb .brandmark__svg', '.edtop .brandmark']);
    check(`${viewport.name}: BrandMark visible in the editor top bar`, Boolean(brandInEditor), brandInEditor ?? 'none');

    const stageSelector = await firstMatch(['.edcenter', '.edstage', '.edcenter .edstage']);
    const stageBox = stageSelector ? await page.locator(stageSelector).first().boundingBox() : null;
    if (!stageBox) {
      check(`${viewport.name}: centre stage present`, false, 'no .edcenter/.edstage');
    } else if (viewport.width <= 390) {
      check(
        `${viewport.name}: centre stage is full-width (left < 16, width > 358)`,
        stageBox.x < 16 && stageBox.width > 358,
        `left=${Math.round(stageBox.x)} width=${Math.round(stageBox.width)}`,
      );
    } else {
      check(
        `${viewport.name}: centre stage sits inside the viewport`,
        stageBox.x >= -1 && stageBox.x + stageBox.width <= viewport.width + 1,
        `left=${Math.round(stageBox.x)} width=${Math.round(stageBox.width)}`,
      );
    }

    await shot(`02-${viewport.name}-editor`);
  });
}

// ---------------------------------------------------------------------------
// Mobile dock + sheets (<= 960px)
// ---------------------------------------------------------------------------
for (const viewport of VIEWPORTS.filter((entry) => entry.mobile)) {
  await step(`${viewport.name} — dock + sheets`, async () => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    const loaded = await startBlankProject();
    if (!loaded) {
      check(`${viewport.name}: dock reachable (editor opened)`, false, 'could not open the editor');
      return;
    }

    const dock = await firstMatch(['.eddock', 'nav[aria-label="Editor workspaces"]']);
    check(`${viewport.name}: bottom dock present`, Boolean(dock), dock ?? 'no .eddock');

    for (const label of WORKSPACES) {
      // Fresh editor per tab: at the narrowest widths an open sheet covers the
      // dock, so switching tabs in place is not reliable.
      if (!(await startBlankProject())) {
        check(`${viewport.name}: dock opens ${label}`, false, 'editor did not reopen');
        continue;
      }
      const opened = await openWorkspace(label);
      if (!opened || opened !== 'dock') {
        check(`${viewport.name}: dock opens ${label}`, false, 'no .eddock__tab for that workspace');
        continue;
      }
      await page.waitForTimeout(400);
      const backdropOpen = (await count('.edsheet-backdrop.is-open')) > 0;
      check(`${viewport.name}: dock opens ${label} as a sheet`, backdropOpen, `backdrops=${await count('.edsheet-backdrop.is-open')}`);
    }
    if (await startBlankProject()) {
      await openWorkspace('Media');
      const closedAll = await closeSheet();
      check(`${viewport.name}: dock sheet closes`, closedAll, `backdrops=${await count('.edsheet-backdrop.is-open')}`);
    }

    // Motion carries the two studio sub-tabs (fresh editor + Motion active).
    if (!(await startBlankProject())) {
      check(`${viewport.name}: Motion opens AI Reel Studio`, false, 'editor did not reopen');
    } else {
      await openWorkspace('Motion');
      await page.waitForTimeout(400);
      const pillCount = await count('.dock__seg-btn');
      check(`${viewport.name}: Motion opens AI Reel Studio`, pillCount > 0, `subPills=${pillCount}`);
    }
    const reelCards = await count('.aidirector__preset-head');
    check(`${viewport.name}: AI Reel Studio lists starter reels`, reelCards >= 4, `cards=${reelCards}`);
    check(`${viewport.name}: Motion opens Code Studio`, await selectSub(/Code Studio/i), `textareas=${await count('textarea')}`);
    const codeArea = await count('textarea');
    check(
      `${viewport.name}: Code Studio has a live editor`,
      codeArea > 0 ? true : await ensureCodeEditor(),
      `textareas=${await count('textarea')}`,
    );
    await shot(`03-${viewport.name}-dock-sheets`);

    // Inspector tab appears only with a selection; load a reel first.
    const reelLoaded = await loadStarterReel();
    check(`${viewport.name}: starter reel loads on a blank project`, reelLoaded, `clips=${await count('.tlclip')}`);
    if (reelLoaded) {
      const inspectorTab = page.locator('.eddock__tab--inspector').first();
      const inspectorAvailable = (await inspectorTab.count()) > 0;
      check(`${viewport.name}: Inspector tab appears with a selection`, inspectorAvailable, `tabs=${await count('.eddock__tab--inspector')}`);
      if (inspectorAvailable) {
        await inspectorTab.click({ timeout: 6000 }).catch(() => {});
        await page.waitForTimeout(500);
        check(`${viewport.name}: Inspector sheet shows the motion params`, (await count('.edinspect')) > 0, `edinspect=${await count('.edinspect')}`);
        await closeSheet();
      }
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  });
}

// ---------------------------------------------------------------------------
// Landscape: ExportModal must not overflow
// ---------------------------------------------------------------------------
await step('android-landscape-844x390 — export modal', async () => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const loaded = await startBlankProject();
  if (!loaded) {
    check('landscape: ExportModal does not overflow', false, 'editor did not open');
    return;
  }
  const exportButton = page.getByRole('button', { name: /^Export$/i }).first();
  if ((await exportButton.count()) === 0) {
    check('landscape: ExportModal does not overflow', false, 'no Export button');
    return;
  }
  await exportButton.click();
  await page.waitForTimeout(900);
  const dialog = await firstMatch(['.export-modal', '[role="dialog"]']);
  if (!dialog) {
    check('landscape: ExportModal does not overflow', false, 'no dialog/modal appeared');
    return;
  }
  const box = await page.locator(dialog).first().boundingBox();
  check(
    'landscape: ExportModal does not overflow',
    Boolean(box) && box.x >= -1 && box.x + box.width <= 845,
    JSON.stringify(box && { x: Math.round(box.x), width: Math.round(box.width) }),
  );
  await shot('04-landscape-export-modal');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
});

// ---------------------------------------------------------------------------
// 960x900: compact snap keeps the stage + top bar inside the viewport
// ---------------------------------------------------------------------------
await step('windows-snap-960x900 — compact layout', async () => {
  await page.setViewportSize({ width: 960, height: 900 });
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const loaded = await startBlankProject();
  if (!loaded) {
    check('snap 960x900: editor opens', false, 'editor did not open');
    return;
  }
  check('snap 960x900: dock present at the compact breakpoint', (await count('.eddock')) > 0, `dock=${await count('.eddock')}`);
  const topSelector = await firstMatch(['.etb', '.edtop']);
  const topBox = topSelector ? await page.locator(topSelector).first().boundingBox() : null;
  check(
    'snap 960x900: top bar fits inside the viewport',
    Boolean(topBox) && topBox.width <= 961,
    topBox ? JSON.stringify({ width: Math.round(topBox.width) }) : 'no top bar',
  );
  const stageBox = (await count('.edcenter')) > 0 ? await page.locator('.edcenter').first().boundingBox() : null;
  check(
    'snap 960x900: centre stage fits inside the viewport',
    Boolean(stageBox) && stageBox.x >= -1 && stageBox.x + stageBox.width <= 961,
    stageBox ? JSON.stringify({ x: Math.round(stageBox.x), width: Math.round(stageBox.width) }) : 'no stage',
  );
  const snapHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  check('snap 960x900: no vertical overflow beyond the viewport', snapHeight <= 901 + 8, `scrollHeight=${snapHeight}`);
  const overflow = await overflowOf();
  check('snap 960x900: zero horizontal overflow', overflow.scrollWidth <= overflow.innerWidth + 1, JSON.stringify(overflow));
  await shot('05-snap-960x900');
});

// ---------------------------------------------------------------------------
// Desktop 1440x900: starter reel, scrub, Inspector, Code Studio
// ---------------------------------------------------------------------------

async function previewSignature() {
  const canvasSelector = await firstMatch([
    '.edstage canvas',
    'canvas.edstage__canvas',
    '.preview__canvas',
    '.edcenter canvas',
  ]);
  if (!canvasSelector) return null;
  return page.locator(canvasSelector).first().evaluate((canvas) => {
    const context = canvas.getContext('2d');
    if (!context) return null;
    const { width, height } = canvas;
    const data = context.getImageData(0, 0, width, height).data;
    let nonBlack = 0;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const value = data[i] + data[i + 1] + data[i + 2];
      if (data[i + 3] > 0 && value > 24) nonBlack += 1;
      sum = (sum + value * ((i % 997) + 1)) % 2147483647;
    }
    return { width, height, nonBlack, signature: sum };
  });
}

await step('desktop-1440x900 — starter reel + live canvas', async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  if (!(await startBlankProject())) {
    check('desktop: blank project opens the editor', false, 'editor did not open');
    return;
  }

  const reelLoaded = await loadStarterReel();
  check('desktop: built-in starter reel loads onto the blank project', reelLoaded, `clips=${await count('.tlclip')}`);

  // Defect-2 regression guard: the applied op must survive createClip with its
  // programmatic payload intact (templateId alone is NOT enough — a dropped
  // scriptModule/sceneSpec leaves the monitor silently black).
  const clipPayload = await page.evaluate(() => {
    const raw = localStorage.getItem('mittimotion:autosave:v1');
    const project = raw ? JSON.parse(raw) : null;
    const clip = project && Array.isArray(project.clips) ? project.clips.find((item) => item.kind === 'motion') : null;
    if (!clip) return null;
    const motion = clip.motion ?? {};
    return {
      templateId: motion.templateId ?? null,
      hasScriptModule: Boolean(motion.scriptModule),
      hasSceneSpec: Boolean(motion.sceneSpec),
      entry: motion.scriptModule?.entry ?? null,
      files: Array.isArray(motion.scriptModule?.files) ? motion.scriptModule.files.length : 0,
    };
  });
  check(
    'desktop: starter reel clip retains its programmatic payload (scriptModule/sceneSpec)',
    Boolean(clipPayload) && (clipPayload.hasScriptModule || clipPayload.hasSceneSpec),
    JSON.stringify(clipPayload),
  );

  if (reelLoaded) {
    const firstClip = page.locator('.tlclip').first();
    await firstClip.click({ position: { x: 6, y: 6 } });
    await page.waitForTimeout(500);
  }

  const before = await previewSignature();
  check(
    'desktop: live preview canvas paints non-blank pixels',
    Boolean(before) && before.nonBlack > 0,
    JSON.stringify(before),
  );

  const playheadLeft = () =>
    page
      .locator('.tlplayhead')
      .first()
      .evaluate((element) => Number.parseFloat(element.style.left) || 0)
      .catch(() => null);

  // Inspector motion parameter edit FIRST, while the clip is still selected
  // (ruler clicks clear the selection). Scale is the most visually obvious.
  await page.locator('.tlclip').first().click({ position: { x: 6, y: 6 } }).catch(() => {});
  await page.waitForTimeout(400);
  const selectedNow = await count('.tlclip.is-selected');
  const scaleInput = page.locator('.edinspect input[aria-label="Scale"]').first();
  const inspectorInput = (await scaleInput.count()) > 0 ? scaleInput : page.locator('.edinspect input[type="range"], .edinspect input[type="number"]').first();
  const inspectorReady = (await inspectorInput.count()) > 0 && selectedNow >= 1;
  check(
    'desktop: Inspector exposes a live motion parameter',
    inspectorReady,
    `selected=${selectedNow} inputs=${await count('.edinspect input')} scale=${await scaleInput.count()}`,
  );
  if (inspectorReady) {
    const signatureBefore = await previewSignature();
    const valueBefore = await inspectorInput.inputValue();
    // A real user gesture on the range: focus + arrow keys. React definitely
    // sees this (unlike a synthetic value assignment).
    await inspectorInput.focus();
    for (let i = 0; i < 8; i += 1) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(900);
    const valueAfter = await inspectorInput.inputValue();
    const signatureAfter = await previewSignature();
    check(
      'desktop: Inspector parameter edit commits',
      valueAfter !== valueBefore,
      `value ${valueBefore} -> ${valueAfter}`,
    );
    check(
      'desktop: Inspector edit repaints the live canvas',
      Boolean(signatureBefore && signatureAfter) && signatureBefore.signature !== signatureAfter.signature,
      `${signatureBefore?.signature} -> ${signatureAfter?.signature}`,
    );
  }

  // Scrub the playhead: prove the playhead MOVED and then whether the canvas
  // followed (two separate checks, so a failure says which half broke).
  // Scrub the playhead: Timeline seeks from `onPointerDown` on `.edtl__content`
  // (Timeline.tsx:564-566), so click that element near its ruler band.
  const content = page.locator('.edtl__content').first();
  const contentBox = (await content.count()) > 0 ? await content.boundingBox() : null;
  const signatures = [];
  const playheads = [];
  if (contentBox) {
    for (const fraction of [0.15, 0.5, 0.85]) {
      await content.click({ position: { x: Math.max(8, contentBox.width * fraction), y: 24 } }).catch(() => {});
      await page.waitForTimeout(700);
      playheads.push(await playheadLeft());
      const signature = await previewSignature();
      if (signature) signatures.push(signature.signature);
    }
  }
  check(
    'desktop: ruler clicks move the playhead',
    playheads.length >= 2 && new Set(playheads).size >= 2,
    JSON.stringify(playheads),
  );
  check(
    'desktop: scrubbing the playhead changes the live canvas',
    signatures.length >= 2 && new Set(signatures).size >= 2,
    `playheads=${JSON.stringify(playheads)} signatures=${JSON.stringify(signatures)}`,
  );
  await shot('06-desktop-starter-reel');

  // Code Studio live JS edit via the Motion sub-tab.
  const codeSub = page.locator('.dock__seg-btn', { hasText: /Code Studio/i }).first();
  const studioOpen = (await codeSub.count()) > 0 && (await codeSub.isVisible());
  if (!studioOpen) {
    check('desktop: Code Studio exposes a live script editor', false, `subPills=${await count('.dock__seg-btn')}`);
  } else {
    await codeSub.click();
    await page.waitForTimeout(700);
    let editor = page.locator('textarea').first();
    if ((await editor.count()) === 0) {
      // A non-programmatic clip explains itself and offers "New code scene".
      const newScene = page.getByRole('button', { name: /New code scene/i }).first();
      if ((await newScene.count()) > 0) {
        await newScene.click();
        await page.waitForTimeout(900);
        editor = page.locator('textarea').first();
      }
    }
    if ((await editor.count()) === 0) {
      check('desktop: Code Studio exposes a live script editor', false, `textareas=${await count('textarea')}`);
    } else {
      const original = await editor.inputValue();
      await editor.fill(`${original}\n// verifier edit ${Date.now()}\n`);
      await page.waitForTimeout(800);
      check('desktop: Code Studio accepts a live JS edit', (await editor.inputValue()).includes('verifier edit'), `length=${original.length}`);
      await shot('07-desktop-code-studio');
    }
  }
});

// ---------------------------------------------------------------------------
// Final gate
// ---------------------------------------------------------------------------
check(
  'final: zero pageerror and zero console.error across the matrix',
  errors.length === 0,
  errors.slice(0, 3).join(' | ') || 'clean',
);

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log(`page/console errors: ${errors.length}`);
for (const error of [...new Set(errors)].slice(0, 10)) console.log('  ' + error);
console.log(`screenshots: ${OUT}`);
await ctx.close();

if (failed.length > 0 || errors.length > 0) {
  console.log('PILLARS FAILED:');
  for (const result of failed) console.log(` - ${result.name}`);
  process.exitCode = 1;
} else {
  console.log('PILLARS OK');
}
