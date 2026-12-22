/**
 * AI readiness honesty suite (v3 audit, task-27).
 *
 * `loadAiReadiness` is what the Home pill, the Settings header and the AI
 * Director use to decide between "AI Model Ready" and the offline Film Grammar
 * path. These tests pin the honest contract: a fresh install with two enabled
 * remote providers but zero stored keys must NOT claim it can plan, and a
 * keyless local HTTP or CLI provider must.
 *
 * Everything runs against an injected secret-store fake and an isolated
 * `AiProviderStore` — no network, no singleton state.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { loadAiReadiness, resetLocalProbeCache } from '../react';
import { AiProviderStore, createMemoryProviderStorage } from '../store';
import { createDefaultProviderConfigs, providerNeedsKey } from '../catalog';
import { resetAiPlatformForTests, setAiPlatform } from '../platform';
import { setProviderKey } from '../keys';
import { createFakePlatform, jsonResponse, makeModel, makeProvider } from './testUtils';
import type { ProviderConfig } from '../types';

/** Fresh isolated store over in-memory persistence. */
function newStore(providers: ProviderConfig[] = createDefaultProviderConfigs()): AiProviderStore {
  return new AiProviderStore(providers, createMemoryProviderStorage());
}

/** A keyless local HTTP runtime (Ollama-style), no vision. */
function localHttpProvider(): ProviderConfig {
  return makeProvider({
    id: 'ollama-local',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: [makeModel('llama3.2', { vision: false })],
    taskRouting: { planner: 'llama3.2', fast: 'llama3.2' },
    order: 0,
  });
}

/** A keyless desktop CLI provider, no vision. */
function cliProvider(): ProviderConfig {
  return makeProvider({
    id: 'claude-cli',
    adapter: 'cli',
    baseUrl: '',
    models: [makeModel('claude-cli', { vision: false })],
    taskRouting: { planner: 'claude-cli', fast: 'claude-cli' },
    cli: {
      command: 'claude',
      args: ['-p', '{prompt}'],
      promptMode: 'arg',
      extractJson: true,
      timeoutSec: 60,
    },
    order: 0,
  });
}

afterEach(() => {
  resetAiPlatformForTests();
  resetLocalProbeCache();
});

/** Serve a live /models answer for every loopback probe (the pool is running). */
const poolUp = () => jsonResponse({ object: 'list', data: [] });
/** Refuse every loopback probe (the pool is stopped). */
const poolDown = () => jsonResponse({ error: { message: 'connection refused' } }, 503);

describe('loadAiReadiness with zero keys', () => {
  it('defaults to free pool + gemini + openrouter, and the running pool can plan', async () => {
    const fake = createFakePlatform({ http: async () => poolUp() });
    setAiPlatform(fake.platform);
    const store = newStore();

    expect(store.list().map((provider) => provider.id)).toEqual(['local-free-pool', 'gemini', 'openrouter']);
    expect(store.list().every((provider) => provider.enabled)).toBe(true);

    const readiness = await loadAiReadiness(store);

    expect(fake.secrets.size).toBe(0);
    // No stored key anywhere: only the keyless loopback pool is usable.
    expect(readiness.canPlan).toBe(true);
    expect([...new Set(readiness.plannerCandidates.map((candidate) => candidate.provider.id))]).toEqual(['local-free-pool']);
    expect(readiness.plannerCandidates.map((candidate) => candidate.model.id)).toEqual([
      'openrouter/openai/gpt-6.3-astra',
      'openrouter/openai/gpt-6.2-sol',
      'oc/deepseek-v4.1-flash-free',
      'cx/gpt-6-luna',
    ]);
    // The pool's vision route exists, so frames are honestly available.
    expect(readiness.canSeeFrames).toBe(true);
    // No speech-to-text model is routed in the pool.
    expect(readiness.canTranscribe).toBe(false);
  });

  it('stays honest when the local pool is off: no plan without a live provider', async () => {
    const fake = createFakePlatform({ http: async () => poolDown() });
    setAiPlatform(fake.platform);

    const readiness = await loadAiReadiness(newStore());

    expect(readiness.canPlan).toBe(false);
    expect(readiness.plannerCandidates).toHaveLength(0);
    // The two cloud rows are enabled but unkeyed, so they never mask the outage.
    expect(readiness.enabledProviders).toBe(3);
  });

  it('still counts the configured/enabled providers and reports key storage honestly', async () => {
    const fake = createFakePlatform({ http: async () => poolUp() });
    setAiPlatform(fake.platform);

    const readiness = await loadAiReadiness(newStore());

    expect(readiness.configuredProviders).toBe(3);
    expect(readiness.enabledProviders).toBe(3);
    // A bridge is injected, so keys live in the OS secret store label.
    expect(readiness.keyStorage.source).toBe('bridge');
    expect(readiness.keyStorage.secure).toBe(true);
  });
});

describe('loadAiReadiness once a provider is usable', () => {
  it('can plan + see frames after storing a key for an enabled remote provider', async () => {
    const fake = createFakePlatform({ http: async () => poolDown() });
    setAiPlatform(fake.platform);
    const store = newStore();
    const gemini = store.get('gemini');
    expect(gemini).toBeDefined();

    const saved = await setProviderKey(gemini!, 'AIzaSy-test-key-1234567890');
    expect(saved.ok).toBe(true);
    expect(fake.secrets.size).toBe(1);

    const readiness = await loadAiReadiness(store);

    expect(readiness.hasAnyKey).toBe(true);
    expect(readiness.canPlan).toBe(true);
    // gemini-2.5-flash is vision capable, so frames become available too.
    expect(readiness.canSeeFrames).toBe(true);
    expect(readiness.plannerCandidates.length).toBeGreaterThan(0);
  });

  it('can plan with a keyless local HTTP provider and no key at all', async () => {
    const fake = createFakePlatform({ http: async () => poolUp() });
    setAiPlatform(fake.platform);

    const readiness = await loadAiReadiness(newStore([localHttpProvider()]));

    expect(fake.secrets.size).toBe(0);
    expect(readiness.hasAnyKey).toBe(true);
    expect(readiness.canPlan).toBe(true);
    // The local model has no vision, so frame analysis stays honestly off.
    expect(readiness.canSeeFrames).toBe(false);
  });

  it('can plan with a keyless CLI provider and no key at all', async () => {
    const fake = createFakePlatform();
    setAiPlatform(fake.platform);

    const readiness = await loadAiReadiness(newStore([cliProvider()]));

    expect(fake.secrets.size).toBe(0);
    expect(readiness.hasAnyKey).toBe(true);
    expect(readiness.canPlan).toBe(true);
    expect(readiness.canSeeFrames).toBe(false);
  });
});

describe('providerNeedsKey', () => {
  it('is false for a CLI adapter even with an empty base URL', () => {
    expect(providerNeedsKey(makeProvider({ id: 'cli-a', adapter: 'cli', baseUrl: '' }))).toBe(false);
  });

  it('is false for a localhost base URL', () => {
    expect(providerNeedsKey(makeProvider({ id: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }))).toBe(false);
    expect(providerNeedsKey(makeProvider({ id: 'local2', baseUrl: 'http://localhost:1234/v1' }))).toBe(false);
  });

  it('is true for a remote https provider', () => {
    expect(providerNeedsKey(makeProvider({ id: 'remote', baseUrl: 'https://api.example.com/v1' }))).toBe(true);
  });
});
