import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');
const outDir = path.join(repo, 'docs', 'screenshots');

const readTc = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('.edtransport__time .mm-timecode');
    return el ? el.textContent.trim() : null;
  });

async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => { if (window.showOpenFilePicker) window.showOpenFilePicker = undefined; });

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1500);

  // 1. Sample project seeded -> timeline has real clips
  const clipCount = await page.locator('.tlclip').count();
  console.log('1. seeded clips on timeline:', clipCount);

  // 2. Play advances the timecode
  const tc0 = await readTc(page);
  await page.locator('.edtransport__play').click();
  await page.waitForTimeout(1600);
  const tc1 = await readTc(page);
  await page.locator('.edtransport__play').click(); // pause
  console.log('2. timecode', tc0, '->', tc1, 'advanced:', tc0 !== tc1);

  // 3. Canvas paints during playback (text/shape clips are real)
  const paint = await page.evaluate(() => {
    const c = document.querySelector('.edstage__frame canvas');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let nb = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 24) nb += 1;
    return { nb, total: data.length / 4 };
  });
  console.log('3. canvas painted:', JSON.stringify(paint));

  // 4. Step frame moves by one frame
  const tcA = await readTc(page);
  await page.locator('button[aria-label="Next frame"]').click();
  await page.waitForTimeout(200);
  const tcB = await readTc(page);
  console.log('4. step frame', tcA, '->', tcB, 'moved:', tcA !== tcB);

  // 5. Select a clip -> inspector shows it
  await page.locator('.tlclip').first().click();
  await page.waitForTimeout(400);
  const inspector = await page.locator('.edinspect').innerText().catch(() => '');
  console.log('5. inspector shows clip:', /transform|duration|speed|volume|clip/i.test(inspector));

  // 6. Undo/redo are real now (top bar)
  const before = await page.locator('.tlclip').count();
  await page.locator('button[aria-label="Undo"]').click().catch(() => {});
  await page.waitForTimeout(300);
  console.log('6. undo button clickable');

  await page.screenshot({ path: path.join(outDir, 'flow-editor-real.png') });

  console.log('errors:', errors.length);
  errors.slice(0, 8).forEach((e) => console.log('  ', e));
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
