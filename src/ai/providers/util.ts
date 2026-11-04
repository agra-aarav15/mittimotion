/**
 * Shared helpers for provider adapters: provider lookup, endpoint joining,
 * header merging and merge semantics for model lists. No adapter logs anything.
 */
import type { ModelInfo, ProviderAdapter, ProviderConfig } from '../types';
import { AiError, httpStatusError } from '../errors';
import { inferModelCapabilities, isFreeModelId, isLocalBaseUrl } from '../catalog';
import { httpRequest } from '../http';

/** Resolves the current ProviderConfig for a provider id (set by the store layer). */
export type ProviderResolver = (providerId: string) => ProviderConfig | undefined;

/** Default resolvers are injected by the app wiring; adapters never import the store directly. */
let defaultResolver: ProviderResolver | null = null;

export function setAdapterProviderResolver(resolver: ProviderResolver | null): void {
  defaultResolver = resolver;
}

export function getProviderOrThrow(resolve: ProviderResolver | undefined, providerId: string): ProviderConfig {
  const resolver = resolve ?? defaultResolver;
  const provider = resolver?.(providerId);
  if (!provider) {
    throw new AiError('config', `Provider "${providerId}" is not configured. Add it in Settings → AI providers.`, {
      providerId,
    });
  }
  return provider;
}

/** Join a base URL with an API suffix without double-appending known suffixes. */
export function endpointUrl(baseUrl: string, suffix: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) return suffix.startsWith('/') ? suffix : `/${suffix}`;
  const normalizedSuffix = suffix.startsWith('/') ? suffix : `/${suffix}`;
  if (base.toLowerCase().endsWith(normalizedSuffix.toLowerCase())) return base;
  return base + normalizedSuffix;
}

export function requireBaseUrl(provider: ProviderConfig, fallback = ''): string {
  const baseUrl = provider.baseUrl.trim().replace(/\/+$/, '') || fallback;
  if (!baseUrl) {
    throw new AiError('config', 'This provider has no base URL. Add one in Settings → AI providers.', {
      providerId: provider.id,
    });
  }
  return baseUrl;
}

/** Merge adapter defaults with user-configured extra headers. */
export function withHeaders(defaults: Record<string, string>, provider: ProviderConfig): Record<string, string> {
  const headers: Record<string, string> = { ...defaults, ...(provider.extraHeaders ?? {}) };
  if (!('Content-Type' in headers) && 'content-type' in headers) {
    headers['Content-Type'] = headers['content-type'];
  }
  return headers;
}

export function authHeaderFor(providerId: string): string {
  return `Bearer`;
}

/** Hint appended to auth failures so users know where to look. */
export function authHint(provider: ProviderConfig): string {
  if (isLocalBaseUrl(provider.baseUrl)) {
    return `Could not reach the local model server at ${provider.baseUrl}. Is it running?`;
  }
  return `Check the API key for ${provider.label}, or add a new key in Settings → AI providers.`;
}

export function networkHint(provider: ProviderConfig): string {
  if (isLocalBaseUrl(provider.baseUrl)) {
    return `Is the local server at ${provider.baseUrl} running and listening?`;
  }
  return `Could not reach ${provider.label}. Check the connection and the base URL (${provider.baseUrl || 'empty'}).`;
}

export function statusError(
  provider: ProviderConfig,
  status: number,
  body: string | undefined,
  model?: string,
): AiError {
  const hint = status === 401 || status === 403 ? authHint(provider) : undefined;
  return httpStatusError(status, provider.id, body, { model, hint });
}

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export function mapUsage(usage: unknown): TokenUsage | undefined {
  if (!usage || typeof usage !== 'object') return undefined;
  const record = usage as Record<string, unknown>;
  const input = firstNumber(record.prompt_tokens, record.input_tokens, record.inputTokens);
  const output = firstNumber(record.completion_tokens, record.output_tokens, record.outputTokens);
  if (input === undefined && output === undefined) return undefined;
  return { ...(input !== undefined ? { inputTokens: input } : {}), ...(output !== undefined ? { outputTokens: output } : {}) };
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

/** Merge a freshly listed model id set with the configured entries (keeps curated flags). */
export function mergeModelList(provider: ProviderConfig, listedIds: string[]): ModelInfo[] {
  const seen = new Set<string>();
  const merged: ModelInfo[] = [];
  for (const id of listedIds) {
    const clean = id.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    const existing = provider.models.find((model) => model.id === clean);
    if (existing) {
      merged.push({ ...existing, capabilities: { ...existing.capabilities } });
      continue;
    }
    const free = isFreeModelId(clean);
    merged.push({
      id: clean,
      label: free ? `${clean} (free)` : clean,
      capabilities: inferModelCapabilities(clean),
      ...(free ? { free: true } : {}),
    });
  }
  return merged;
}

/** Model ids from the two common /models response shapes. */
export function extractModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  const rawList = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : Array.isArray(payload)
        ? (payload as unknown[])
        : [];
  const ids: string[] = [];
  for (const item of rawList) {
    if (typeof item === 'string') {
      ids.push(item);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const candidates = [entry.id, entry.name, entry.model];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim()) {
        ids.push(candidate.trim().replace(/^models\//, ''));
        break;
      }
    }
  }
  return ids;
}

/** Shared testKey implementation: list models, report a human sentence. */
export async function testKeyViaListModels(
  adapter: ProviderAdapter,
  provider: ProviderConfig,
  key: string,
): Promise<{ ok: boolean; detail: string; kind?: string; models?: ModelInfo[] }> {
  if (!adapter.listModels) {
    return { ok: false, kind: 'unsupported', detail: 'This provider does not expose a model list to test against.' };
  }
  try {
    const models = await adapter.listModels(provider, key);
    return { ok: true, detail: `Connected — ${models.length} model${models.length === 1 ? '' : 's'} listed.`, models };
  } catch (error) {
    const message = error instanceof AiError ? error.userMessage : 'Connection test failed.';
    const kind = error instanceof AiError ? error.kind : 'network';
    return { ok: false, kind, detail: message };
  }
}

/** Fetch a /models list and shape the response, mapping HTTP failures. */
export async function fetchModelList(
  provider: ProviderConfig,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<ModelInfo[]> {
  const response = await httpRequest({
    url,
    method: 'GET',
    headers,
    signal,
    providerId: provider.id,
    timeoutMs: 30_000,
  });
  if (!response.ok) throw statusError(provider, response.status, response.text);
  let payload: unknown = null;
  try {
    payload = JSON.parse(response.text);
  } catch {
    throw new AiError('invalid', 'The provider returned an unreadable model list.', {
      providerId: provider.id,
      status: response.status,
    });
  }
  const listed = mergeModelList(provider, extractModelIds(payload));
  if (listed.length > 0) return listed;
  // Gemini nests ids under models[].name — extractModelIds already unwraps name.
  return listed;
}
