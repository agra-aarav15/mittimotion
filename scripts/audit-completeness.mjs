import { chromium } from '@playwright/test';

const BASE = 'http://127.0.0.1:5174';
const ROUTES = ['home', 'import', 'editor', 'motion', 'captions', 'export', 'settings'];

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  console.log('=== AUDIT COMPLETENESS: ROUTE VERIFICATION ===');
  let failures = 0;

  for (const route of ROUTES) {
    await page.goto(`${BASE}/#/${route}`);
    await page.waitForTimeout(1000);

    const placeholders = await page.locator('.shell-placeholder').count();
    const scrollHeight = await page.evaluate(() => document.body.scrollHeight);
    const containerCount = await page
      .locator('.home, .impscreen, .ed, .mtscreen, .capscreen, .expscreen, .settscreen')
      .count();

    const passPlaceholder = placeholders === 0;
    const passHeight = scrollHeight <= 1200;
    const passContainer = containerCount === 1;

    const ok = passPlaceholder && passHeight && passContainer;
    if (!ok) failures += 1;

    console.log(
      `${ok ? 'PASS' : 'FAIL'}  #/${route}  ` +
      `[placeholders: ${placeholders}, containers: ${containerCount}, scrollHeight: ${scrollHeight}px]`
    );
  }

  console.log(`\nPage errors: ${errors.length}`);
  errors.forEach((e) => console.log('  ', e));

  await browser.close();

  if (failures > 0 || errors.length > 0) {
    console.error(`\nFAILED: ${failures} route(s) failed completeness checks.`);
    process.exit(1);
  }

  console.log('\nALL ROUTES PASSED COMPLETENESS CHECK (0 placeholders, clean heights).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
