/**
 * Playwright E2E configuration (owner: verifier).
 *
 * Runs against the Lead-owned Vite dev server at http://127.0.0.1:5174.
 * We deliberately do NOT configure a `webServer` here: starting a second server
 * is forbidden, and the test must exercise the same build the team is using.
 * If the server is down, e2e/global-setup.ts fails with an actionable message.
 *
 * Manual run:  npx playwright test
 * Single file: npx playwright test e2e/smoke.spec.ts
 * Report:      npx playwright show-report
 */
import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5174';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false, // one dev server, one project, deterministic runs
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL,
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    locale: 'en-US',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
});
