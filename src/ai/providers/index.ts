/**
 * Adapter registry: the four provider adapter families implemented here.
 * The registry resolves the live ProviderConfig for a request id through the
 * injected resolver (the provider store), so adapters stay stateless.
 */
import type { ProviderAdapter, ProviderAdapterId } from '../types';
import { createOpenAICompatibleAdapter } from './openaiCompatible';
import { createAnthropicAdapter } from './anthropic';
import { createGeminiAdapter } from './gemini';
import { createCliAdapter } from './cli';
import { setAdapterProviderResolver, type ProviderResolver } from './util';

export { createOpenAICompatibleAdapter } from './openaiCompatible';
export { createAnthropicAdapter } from './anthropic';
export { createGeminiAdapter } from './gemini';
export { createCliAdapter } from './cli';
export { setAdapterProviderResolver } from './util';
export type { ProviderResolver } from './util';

export const ADAPTER_IDS: ProviderAdapterId[] = ['openai-compatible', 'gemini', 'anthropic', 'cli'];

export type AdapterFactory = (resolve?: ProviderResolver) => ProviderAdapter;

export const ADAPTER_FACTORIES: Record<ProviderAdapterId, AdapterFactory> = {
  'openai-compatible': createOpenAICompatibleAdapter,
  gemini: createGeminiAdapter,
  anthropic: createAnthropicAdapter,
  cli: createCliAdapter,
};

let activeResolver: ProviderResolver | null = null;
let registry: Record<ProviderAdapterId, ProviderAdapter> | null = null;

function ensureRegistry(): Record<ProviderAdapterId, ProviderAdapter> {
  if (registry) return registry;
  // The closure reads `activeResolver` at call time, so setting the resolver
  // after import still takes effect.
  const resolve: ProviderResolver = (providerId) => activeResolver?.(providerId);
  registry = {
    'openai-compatible': createOpenAICompatibleAdapter(resolve),
    gemini: createGeminiAdapter(resolve),
    anthropic: createAnthropicAdapter(resolve),
    cli: createCliAdapter(resolve),
  };
  return registry;
}

/** Set where adapters look up ProviderConfig by id (wired to the provider store). */
export function setProviderResolver(resolver: ProviderResolver | null): void {
  activeResolver = resolver;
  setAdapterProviderResolver(resolver);
}

export function getAdapter(id: ProviderAdapterId): ProviderAdapter {
  return ensureRegistry()[id];
}

export function listAdapters(): ProviderAdapter[] {
  return ensureRegistry() ? Object.values(ensureRegistry()) : [];
}

export function isProviderAdapterId(value: unknown): value is ProviderAdapterId {
  return typeof value === 'string' && (ADAPTER_IDS as string[]).includes(value);
}
