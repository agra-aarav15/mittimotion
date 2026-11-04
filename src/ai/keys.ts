/**
 * API key handling for the AI layer.
 *
 * Rules enforced here:
 *  - a ProviderConfig only ever carries `apiKeyRef`; the key itself lives in the
 *    platform secret store (OS keychain on desktop, app preferences on Android,
 *    localStorage only in the labelled web dev fallback),
 *  - keys are fetched per request, never cached in module state, never logged,
 *    never written to project files, and never included in error messages,
 *  - local providers (Ollama / LM Studio) work with no key at all.
 */
import type { ModelInfo, ProviderConfig } from './types';
import { AiError, isAiError } from './errors';
import { describeKeyStorage, getAiPlatform, type AiPlatformSource } from './platform';
import { keyRefFor } from './secretRefs';
import { getAdapter } from './providers';
import { isLocalBaseUrl, providerNeedsKey } from './catalog';

export interface KeyStorageInfo {
  source: AiPlatformSource;
  label: string;
  warning?: string;
  /** true when keys are encrypted by the OS rather than kept in dev storage */
  secure: boolean;
}

/** Describe where keys will be stored, for an honest settings screen label. */
export function getKeyStorageInfo(): KeyStorageInfo {
  const described = describeKeyStorage();
  return {
    source: described.source,
    label: described.label,
    warning: described.warning,
    secure: described.source === 'bridge',
  };
}

/** The secret ref to use for a provider (falls back to the id-derived ref). */
export function providerKeyRef(provider: ProviderConfig): string {
  return provider.apiKeyRef.trim() || keyRefFor(provider.id);
}

/**
 * Read the key for a provider. Returns null when no key is stored.
 * The value is returned to exactly one caller and never retained here.
 */
export async function getProviderKey(provider: ProviderConfig): Promise<string | null> {
  const platform = getAiPlatform();
  try {
    const stored = await platform.getSecret(providerKeyRef(provider));
    if (stored === null || stored === undefined) return null;
    const trimmed = String(stored).trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch (error) {
    throw new AiError('config', 'Could not read the stored API key from the platform secret store.', {
      providerId: provider.id,
      detail: isAiError(error) ? error.userMessage : undefined,
    });
  }
}

export async function hasProviderKey(provider: ProviderConfig): Promise<boolean> {
  if (!providerNeedsKey(provider)) return true;
  return (await getProviderKey(provider)) !== null;
}

export interface KeyValidation {
  ok: boolean;
  /** key with all but the last 4 characters masked, safe to show */
  masked?: string;
  message?: string;
}

/** Validate a pasted key without storing it. */
export function validateApiKey(raw: string): KeyValidation {
  const value = raw.trim();
  if (!value) return { ok: false, message: 'Paste an API key first.' };
  if (/\s/.test(value)) return { ok: false, message: 'API keys do not contain spaces — check the paste.' };
  if (value.length < 8) return { ok: false, message: 'That looks too short for an API key.' };
  return { ok: true, masked: maskKey(value) };
}

/**
 * Store a key in the platform secret store. An empty string clears it.
 * Returns a masked hint only — never the key.
 */
export async function setProviderKey(provider: ProviderConfig, rawKey: string): Promise<{ ok: boolean; masked?: string; message?: string }> {
  const value = rawKey.trim();
  if (!value) {
    await clearProviderKey(provider);
    return { ok: true };
  }
  const validation = validateApiKey(value);
  if (!validation.ok) return { ok: false, message: validation.message };
  const platform = getAiPlatform();
  try {
    await platform.setSecret(providerKeyRef(provider), value);
    return { ok: true, masked: maskKey(value) };
  } catch (error) {
    return {
      ok: false,
      message: isAiError(error)
        ? error.userMessage
        : 'Could not save the API key. The platform secret store is not available.',
    };
  }
}

export async function clearProviderKey(provider: ProviderConfig): Promise<void> {
  const platform = getAiPlatform();
  try {
    await platform.deleteSecret(providerKeyRef(provider));
  } catch (error) {
    throw new AiError('config', 'Could not clear the stored API key.', {
      providerId: provider.id,
      detail: isAiError(error) ? error.userMessage : undefined,
    });
  }
}

/** Mask a key for display: only the last four characters survive. */
export function maskKey(key: string): string {
  const value = key.trim();
  if (!value) return '';
  if (value.length <= 4) return '••••';
  return `••••${value.slice(-4)}`;
}

export interface KeyTestResult {
  ok: boolean;
  detail: string;
  models?: ModelInfo[];
  /** classified failure kind, when the test failed */
  kind?: string;
}

/**
 * Test a provider connection using the stored key. Never throws: the settings
 * screen needs a plain result it can show.
 */
export async function testProviderKey(provider: ProviderConfig): Promise<KeyTestResult> {
  const adapter = getAdapter(provider.adapter);
  let key = '';
  const needsKey = providerNeedsKey(provider);
  if (needsKey) {
    try {
      const stored = await getProviderKey(provider);
      if (!stored) {
        return {
          ok: false,
          kind: 'auth',
          detail: 'No API key saved for this provider. Add a key first.',
        };
      }
      key = stored;
    } catch (error) {
      return { ok: false, kind: 'config', detail: isAiError(error) ? error.userMessage : 'Could not read the stored API key.' };
    }
  } else if (isLocalBaseUrl(provider.baseUrl)) {
    // Local servers: a stored key is optional; send it when present.
    try {
      key = (await getProviderKey(provider)) ?? '';
    } catch {
      key = '';
    }
  }

  if (!adapter.testKey) {
    return { ok: false, kind: 'unsupported', detail: 'This adapter cannot test a key yet.' };
  }
  try {
    const result = await adapter.testKey(provider, key);
    return { ok: result.ok, kind: (result.kind as any) ?? (result.ok ? undefined : 'network'), detail: result.detail, models: result.models };
  } catch (error) {
    if (isAiError(error)) return { ok: false, kind: error.kind, detail: error.userMessage };
    return { ok: false, kind: 'network', detail: 'Connection test failed.' };
  }
}

/**
 * Resolve the key a request must use, or throw a typed auth/config error.
 * Local providers may return an empty string.
 */
export async function requireProviderKey(provider: ProviderConfig): Promise<string> {
  if (!providerNeedsKey(provider)) {
    const stored = await getProviderKey(provider).catch(() => null);
    return stored ?? '';
  }
  const key = await getProviderKey(provider);
  if (!key) {
    throw new AiError('auth', `No API key saved for ${provider.label}. Add one in Settings → AI providers.`, {
      providerId: provider.id,
    });
  }
  return key;
}

/** True when the provider is a local runtime (keyless). */
export function providerIsLocal(provider: ProviderConfig): boolean {
  return isLocalBaseUrl(provider.baseUrl);
}
