import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(__dirname, '..');

async function main() {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    if (window.showOpenFilePicker) window.showOpenFilePicker = undefined;
    if (window.showSaveFilePicker) window.showSaveFilePicker = undefined;
  });

  await page.goto('http://127.0.0.1:5174/#/editor');
  await page.waitForTimeout(1200);

  // Import real footage into the sample project
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 });
  await page.locator('button').filter({ hasText: 'Import media' }).click();
  (await chooser).setFiles(path.join(repo, 'tests', 'fixtures', 'test-10s.mp4'));
  await page.waitForTimeout(5000);

  const asset = await page.evaluate(() => {
    const m = window.__EDITOR_STORE__.getState().project.media;
    return m.map((x) => ({ id: x.id, name: x.name, url: x.url?.slice(0, 22), path: x.path?.slice(0, 22), dur: x.duration }));
  });
  console.log('assets:', JSON.stringify(asset));

  // Put one clip of the imported media on the timeline
  await page.evaluate(() => {
    const st = window.__EDITOR_STORE__.getState();
    const m = st.project.media.find((x) => x.kind === 'video');
    st.addMediaClip(m.id, 0);
  });
  await page.waitForTimeout(600);

  await page.goto('http://127.0.0.1:5174/#/export');
  await page.waitForTimeout(1000);
  await page.locator('.exppreset').nth(1).click();

  page.on('console', (m) => {
    const t = m.text();
    if (/frame|encode|export|error/i.test(t)) console.log('  log:', t.slice(0, 120));
  });

  await page.locator('button').filter({ hasText: /^Export/ }).click();
  const downloadPromise = page.waitForEvent('download', { timeout: 600_000 }).catch(() => null);
  for (let i = 0; i < 90; i += 1) {
    await page.waitForTimeout(5000);
    const status = await page.locator('.expcard--status').innerText().catch(() => '');
    if (i % 4 === 0) console.log(`t+${(i + 1) * 5}s:`, status.replace(/\n+/g, ' | ').slice(0, 160));
    if (/Complete|SAVED|Failed/i.test(status)) {
      console.log('FINAL:', status.replace(/\n+/g, ' | ').slice(0, 260));
      break;
    }
  }
  const download = await downloadPromise;
  if (download) {
    const out = path.join(repo, 'tmp-diag.mp4');
    await download.saveAs(out);
    const { statSync } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    console.log('downloaded:', download.suggestedFilename(), statSync(out).size, 'bytes');
    console.log(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height',
      '-of', 'default=noprint_wrappers=1', out], { encoding: 'utf8' }).trim());
    (await import('node:fs')).rmSync(out, { force: true });
  } else {
    console.log('NO DOWNLOAD EVENT');
  }
  console.log('errors:', errors.length, errors.slice(0, 4));
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
