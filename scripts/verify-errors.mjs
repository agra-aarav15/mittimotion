import { chromium } from '@playwright/test';

const BASE = 'http://127.0.0.1:5174';
const ROUTES = ['home', 'import', 'editor', 'motion', 'captions', 'export', 'settings'];

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });

console.log('=== CONSOLE / PAGEERROR SCAN ===');
for (const route of ROUTES) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + String(e).slice(0, 260)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 260));
  });
  page.on('requestfailed', (r) => errors.push('REQFAIL: ' + r.url().slice(0, 160) + ' — ' + (r.failure()?.errorText ?? '')));
  await page.goto(`${BASE}/#/${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    scrollH: document.documentElement.scrollHeight,
  }));
  const hOver = overflow.scrollW > overflow.clientW + 2;
  console.log(
    `${errors.length === 0 && !hOver ? 'OK  ' : 'FAIL'} #/${route}  errors=${errors.length}` +
      (hOver ? ` HORIZONTAL-OVERFLOW ${overflow.scrollW}>${overflow.clientW}` : '') +
      ` scrollH=${overflow.scrollH}`,
  );
  for (const e of errors.slice(0, 6)) console.log('    ' + e);
  await page.close();
}

// Editor interaction probe: click a project, then probe key controls
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR: ' + String(e).slice(0, 300)));
page.on('console', (m) => {
  if (m.type() === 'error') errs.push('CONSOLE: ' + m.text().slice(0, 300));
});
await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2000);
console.log('\n=== INTERACTION PROBE ===');
const card = page.locator('.projcard').first();
if (await card.count()) {
  await card.click();
  await page.waitForTimeout(2000);
  console.log('opened project -> hash', await page.evaluate(() => location.hash));
}
const probes = [
  ['play button', '.edtransport__play'],
  ['export button', 'button:has-text("Export")'],
  ['auto-edit button', '.edtop__autoedit-btn'],
  ['timeline', '.edtl'],
  ['inspector', '.edinspect'],
];
for (const [name, sel] of probes) {
  const n = await page.locator(sel).count();
  console.log(`${n > 0 ? 'present' : 'MISSING'}  ${name} (${sel}) x${n}`);
}
for (const e of errs.slice(0, 10)) console.log('  ' + e);
console.log(`\ninteraction errors: ${errs.length}`);

await browser.close();