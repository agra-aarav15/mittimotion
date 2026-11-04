/**
 * Fails fast with a useful message when the Lead-owned dev server is not up.
 * The verifier must never start a second server on 5174.
 */
import { request as playwrightRequest } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5174';

export default async function globalSetup(): Promise<void> {
  const context = await playwrightRequest.newContext();
  const deadline = Date.now() + 15_000;
  let lastError = '';
  try {
    while (Date.now() < deadline) {
      try {
        const res = await context.get(baseURL, { timeout: 5_000 });
        if (res.ok()) {
          console.log(`[e2e] dev server reachable at ${baseURL} (HTTP ${res.status()})`);
          return;
        }
        lastError = `HTTP ${res.status()} from ${baseURL}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    throw new Error(
      `[e2e] Vite dev server is not reachable at ${baseURL}.\n` +
        `The verifier does not start servers: ask the Lead to run \`pnpm dev\` (port 5174), then re-run.\n` +
        `Last error: ${lastError}`,
    );
  } finally {
    await context.dispose();
  }
}
