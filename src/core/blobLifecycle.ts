/**
 * Blob object-URL lifecycle helpers.
 *
 * Importing media creates session-scoped object URLs (`URL.createObjectURL`)
 * that pin a whole file's bytes in memory until they are revoked. This module
 * is intentionally dependency-free and DOM-free at load time: `src/core/**`
 * must never pull in the mediabunny-based media pipeline just to release a
 * handle, so the only DOM touch happens lazily inside `revokeMediaBlobUrls`.
 *
 * `MediaAsset` stores its session URL on `url` (see `src/media/import.ts`),
 * while other callers/platform code may use `platformHandle`; both are honoured.
 */

/** True for a session object URL created by `URL.createObjectURL`. */
export function isBlobHandle(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('blob:');
}

/** Anything that can carry one or more session object URLs. */
export interface BlobHandleCarrier {
  url?: string;
  platformHandle?: string;
}

/**
 * Collect every distinct `blob:` handle carried by the given assets.
 * Non-blob values (`path`, `assetKey`, plain http URLs, `null`, `undefined`)
 * are ignored. A carrier that sets both field names contributes both handles.
 */
export function collectBlobHandles(
  assets: Iterable<BlobHandleCarrier | null | undefined>,
): Set<string> {
  const handles = new Set<string>();
  for (const carrier of assets) {
    if (!carrier) continue;
    if (isBlobHandle(carrier.url)) handles.add(carrier.url);
    if (isBlobHandle(carrier.platformHandle)) handles.add(carrier.platformHandle);
  }
  return handles;
}

/**
 * Revoke every distinct `blob:` handle carried by the given assets.
 *
 * Safe to call anywhere: the `URL` API is probed lazily and every revoke is
 * wrapped in try/catch, so environments without `URL.revokeObjectURL` (Node
 * tests, exotic runtimes) are a no-op rather than a crash.
 *
 * @returns the number of handles actually revoked.
 */
export function revokeMediaBlobUrls(
  assets: Iterable<BlobHandleCarrier | null | undefined>,
): number {
  let revoked = 0;
  for (const handle of collectBlobHandles(assets)) {
    if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') break;
    try {
      URL.revokeObjectURL(handle);
      revoked += 1;
    } catch {
      // An already-revoked handle must never break project teardown.
    }
  }
  return revoked;
}
