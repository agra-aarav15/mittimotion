/**
 * Secret reference naming.
 *
 * `ProviderConfig.apiKeyRef` stores one of these strings, never the key itself.
 * The platform bridge turns the ref into an OS keychain entry, so refs must be
 * stable (changing one orphans the stored key).
 */
export const API_KEY_REF_PREFIX = 'mittimotion.ai.apiKey.';

/** Secret ref for a provider id, e.g. `mittimotion.ai.apiKey.gemini`. */
export function keyRefFor(providerId: string): string {
  const safe = providerId.trim().replace(/[^A-Za-z0-9._-]/g, '-');
  return API_KEY_REF_PREFIX + safe;
}

/** True when a string looks like a secret ref rather than key material. */
export function isKeyRef(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.startsWith(API_KEY_REF_PREFIX);
}

/** Storage ref for non-secret provider settings (preferences, not secrets). */
export const PROVIDER_STORE_PREFERENCE_KEY = 'mittimotion.ai.providers.v1';

/** Never persist these fields inside a ProviderConfig (defence in depth). */
export const FORBIDDEN_PROVIDER_FIELDS = ['apiKey', 'key', 'secret', 'token', 'password'] as const;
