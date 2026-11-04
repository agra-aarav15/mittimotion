/**
 * Unit-test configuration (owner: verifier).
 *
 * Kept separate from vite.config.ts on purpose: unit tests run in a plain Node
 * environment with no DOM and no React plugin. If a test ever needs a DOM,
 * happy-dom/jsdom would have to be installed first (Lead owns dependencies).
 *
 * The include globs span both tests/ (verifier-owned contract tests) and
 * src/**\/*.test.ts / src/**\/__tests__ (owner tests, e.g. editor-core).
 * E2E specs are .spec.ts under e2e/ and are run by Playwright, not Vitest.
 */
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: [
      'tests/**/*.test.{ts,tsx}',
      'src/**/*.test.{ts,tsx}',
      'src/**/__tests__/**/*.test.{ts,tsx}',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**', 'tests/screenshots/**'],
    globals: false,
    clearMocks: true,
    restoreMocks: true,
    testTimeout: 20_000,
    hookTimeout: 180_000,
    // Deterministic order; media/number tests are not order-dependent.
    sequence: { shuffle: false },
    reporters: ['default'],
  },
});
