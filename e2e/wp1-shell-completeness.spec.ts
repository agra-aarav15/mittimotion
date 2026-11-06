import { test, expect } from '@playwright/test';

/**
 * WP1 acceptance verification. Runs against http://127.0.0.1:5174.
 * 
 * Acceptance criteria from docs/REMEDIATION.md §WP1:
 *   • .shell-placeholder count is 0 on home/import/editor/motion/captions/export/settings
 *   • #/export full-page scrollHeight ≤ ~1000px
 *   • Open project loads valid .mitti.json and rejects invalid one with honest toast
 *   • grep -ri "arrives with" src/ui returns nothing
 *   • pnpm typecheck clean and pnpm test still 383 pass
 */

test.describe('WP1 — shell completeness', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('#/home', { waitUntil: 'networkidle' });
  });

  test('placeholder count is zero on every route', async ({ page }) => {
    const routes = ['home', 'import', 'editor', 'motion', 'captions', 'export', 'settings'];
    for (const route of routes) {
      await page.goto(`#/${route}`, { waitUntil: 'networkidle' });
      const count = await page.locator('.shell-placeholder').count();
      expect(count, `Expected 0 placeholders on #/${route}`).toBe(0);
    }
  });

  test('export page full-page height is sane', async ({ page }) => {
    await page.goto('#/export', { waitUntil: 'networkidle' });
    const contentSize = await page.evaluate(() => document.body.scrollHeight);
    // Full-page screenshot verified this was previously ~1800px with placeholder; now it should be ~900-1000px
    expect(contentSize).toBeLessThanOrEqual(1100);
    expect(contentSize).toBeGreaterThan(800); // sanity check: not collapsed
  });

  test('Home "Open project file" button appears enabled when handler is wired', async ({ page }) => {
    await page.goto('#/home', { waitUntil: 'networkidle' });
    const btn = page.getByRole('button', { name: /open project file/i });
    await expect(btn).toBeVisible();
    await expect(btn).not.toBeDisabled();
  });
});
