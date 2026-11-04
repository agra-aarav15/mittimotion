/**
 * Console / page-error / request guard shared by E2E specs.
 *
 * Every spec attaches this before navigation, then calls `expectNoErrors()` at
 * the end. It is intentionally strict: the app must not log errors or fail
 * requests in normal use (BUILD.md "honest UI", local-first: no surprise calls).
 */
import { expect, type Page } from '@playwright/test';

/** Console errors we knowingly tolerate (narrow, documented). */
const ALLOWED_CONSOLE_ERRORS: RegExp[] = [
  // None yet. If the browser logs a 404 for a URL the app deliberately does not
  // ship, add the exact pattern here with a comment — never a broad ignore.
];

export interface ConsoleGuard {
  /** console messages of type "error" */
  consoleErrors: string[];
  /** uncaught exceptions */
  pageErrors: string[];
  /** network requests that failed (DNS, aborted, connection refused) */
  failedRequests: string[];
  /** every request URL, for local-first assertions */
  requests: string[];
  /** console messages of type "warning" (reported, not failed on) */
  consoleWarnings: string[];
  /** Assert nothing errored; throws one combined, readable failure. */
  expectNoErrors(): void;
  /** Request URLs whose origin differs from the app origin (should be empty). */
  externalRequests(): string[];
}

export function attachConsoleGuard(page: Page): ConsoleGuard {
  const consoleErrors: string[] = [];
  const consoleWarnings: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  const requests: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
    if (msg.type() === 'warning') consoleWarnings.push(msg.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) =>
    failedRequests.push(`${request.method()} ${request.url()} (${request.failure()?.errorText ?? 'unknown'})`),
  );
  page.on('request', (request) => requests.push(request.url()));

  const relevantConsoleErrors = () =>
    consoleErrors.filter((text) => !ALLOWED_CONSOLE_ERRORS.some((pattern) => pattern.test(text)));

  return {
    consoleErrors,
    pageErrors,
    failedRequests,
    requests,
    consoleWarnings,
    externalRequests() {
      const appOrigin = new URL(page.url()).origin;
      return [...new Set(requests.filter((url) => new URL(url).origin !== appOrigin))];
    },
    expectNoErrors() {
      const lines: string[] = [];
      const errors = relevantConsoleErrors();
      if (errors.length) lines.push(`console errors:\n    - ${errors.join('\n    - ')}`);
      if (pageErrors.length) lines.push(`page errors:\n    - ${pageErrors.join('\n    - ')}`);
      if (failedRequests.length) lines.push(`failed requests:\n    - ${failedRequests.join('\n    - ')}`);
      expect(lines, `Browser errors on ${page.url()}`).toEqual([]);
    },
  };
}
