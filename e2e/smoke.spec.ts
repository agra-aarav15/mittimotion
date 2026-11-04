/**
 * Smoke test for the M0/M1 web shell.
 *
 * Only asserts things that the BUILD.md contract guarantees no matter how the
 * UI evolves: the dev server serves the app, the HTML title is MittiMotion, the
 * React root mounts, the product name is visible, no browser errors, and no
 * document-level horizontal overflow at 1440x900.
 */
import { expect, test } from '@playwright/test';
import { attachConsoleGuard } from './helpers/console';

test.describe('web shell smoke', () => {
  test('dev server serves the app over HTTP', async ({ page }) => {
    const response = await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(response, 'navigation produced no response (is the Lead dev server on 5174 up?)').not.toBeNull();
    expect(response!.status()).toBe(200);
  });

  test('HTML title is MittiMotion', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await expect(page).toHaveTitle(/MittiMotion/);
  });

  test('React mounts into #root and the product name is visible', async ({ page }) => {
    const guard = attachConsoleGuard(page);
    await page.goto('/', { waitUntil: 'load' });

    const root = page.locator('#root');
    await expect(root).toBeVisible();
    await expect(root).not.toBeEmpty();
    await expect(page.getByText('MittiMotion').first()).toBeVisible();

    guard.expectNoErrors();
  });

  test('no document-level horizontal overflow at 1440x900', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator('#root')).not.toBeEmpty();

    const dimensions = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(
      dimensions.scrollWidth,
      `document scrollWidth ${dimensions.scrollWidth} exceeds viewport ${dimensions.viewportWidth}`,
    ).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
    expect(dimensions.bodyScrollWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
  });
});
