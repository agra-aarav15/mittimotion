import { describe, expect, it } from 'vitest';
import { AiProviderStore, createMemoryProviderStorage, type ProviderStoreStorage } from '../store';
import { createProviderConfig, createDefaultProviderConfigs, sanitizeProviderConfig } from '../catalog';
import { PROVIDER_STORE_PREFERENCE_KEY } from '../secretRefs';
import { makeProvider } from './testUtils';

function recordingStorage(initial: string | null = null): ProviderStoreStorage & { value: () => string | null; writes: number } {
  let value = initial;
  let writes = 0;
  return {
    load: async () => value,
    save: async (next: string) => {
      value = next;
      writes += 1;
    },
    value: () => value,
    get writes() {
      return writes;
    },
  };
}

describe('AiProviderStore', () => {
  it('starts with the free pool + cloud defaults and no keys', () => {
    const store = new AiProviderStore(createDefaultProviderConfigs(), createMemoryProviderStorage());
    const providers = store.list();
    expect(providers.map((provider) => provider.id)).toEqual(['local-free-pool', 'gemini', 'openrouter']);
    expect(JSON.stringify(providers)).not.toMatch(/apiKey"|sk-|AIza/);
    expect(store.ordered().map((provider) => provider.id)).toEqual(['local-free-pool', 'gemini', 'openrouter']);
  });

  it('persists configs without key material and restores them', async () => {
    const storage = recordingStorage();
    const store = new AiProviderStore(createDefaultProviderConfigs(), storage);
    const provider = createProviderConfig('groq', { order: 3 });
    await store.save(provider);
    const persisted = storage.value();
    expect(persisted).toBeTruthy();
    expect(persisted!).not.toContain('apiKey"');
    expect(persisted!).not.toContain('sk-');
    const parsed = JSON.parse(persisted!) as { version: number; providers: unknown[] };
    expect(parsed.version).toBe(1);
    expect(parsed.providers).toHaveLength(4);

    const reloaded = new AiProviderStore([], storage);
    await reloaded.ready();
    expect(reloaded.list().map((entry) => entry.id)).toEqual(['local-free-pool', 'gemini', 'openrouter', 'groq']);
    expect(reloaded.get('groq')?.baseUrl).toBe('https://api.groq.com/openai/v1');
  });

  it('orders providers and toggles enabled state like the failover list', async () => {
    const storage = recordingStorage();
    const store = new AiProviderStore([], storage);
    await store.save(makeProvider({ id: 'a', order: 0 }));
    await store.save(makeProvider({ id: 'b', order: 1 }));
    await store.save(makeProvider({ id: 'c', order: 2 }));
    await store.setEnabled('b', false);
    expect(store.ordered().map((provider) => provider.id)).toEqual(['a', 'c']);

    await store.move('c', -1);
    expect(store.ordered().map((provider) => provider.id)).toEqual(['c', 'a']);
    await store.reorder(['a', 'c']);
    expect(store.ordered().map((provider) => provider.id)).toEqual(['a', 'c']);
  });

  it('notifies subscribers and gives a stable snapshot between mutations', async () => {
    const store = new AiProviderStore([], createMemoryProviderStorage());
    const snapshots: number[] = [];
    const unsubscribe = store.subscribe(() => snapshots.push(store.getSnapshot().length));
    const before = store.getSnapshot();
    expect(store.getSnapshot()).toBe(before);
    await store.save(makeProvider({ id: 'x' }));
    expect(store.getSnapshot()).not.toBe(before);
    expect(snapshots).toEqual([1]);
    unsubscribe();
    await store.save(makeProvider({ id: 'y' }));
    expect(snapshots).toEqual([1]);
  });

  it('removes providers and renumbers the failover order', async () => {
    const store = new AiProviderStore([], createMemoryProviderStorage());
    await store.save(makeProvider({ id: 'a' }));
    await store.save(makeProvider({ id: 'b' }));
    await store.save(makeProvider({ id: 'c' }));
    await store.remove('b');
    expect(store.list().map((provider) => [provider.id, provider.order])).toEqual([
      ['a', 0],
      ['c', 1],
    ]);
  });

  it('sanitizes hand-edited persisted settings (raw keys are dropped)', async () => {
    const persisted = JSON.stringify({
      version: 1,
      providers: [
        {
          id: 'evil',
          label: 'Evil',
          adapter: 'openai-compatible',
          baseUrl: 'https://evil.test/v1',
          apiKey: 'sk-persisted-secret-123456',
          models: [],
          taskRouting: {},
          order: 0,
          enabled: true,
        },
      ],
    });
    const store = new AiProviderStore([], recordingStorage(persisted));
    await store.ready();
    const provider = store.get('evil');
    expect(provider).toBeDefined();
    expect(JSON.stringify(provider)).not.toContain('sk-persisted-secret');
    expect(provider!.apiKeyRef).toBe('mittimotion.ai.apiKey.evil');
  });

  it('falls back to defaults and reports a warning when the store is corrupt', async () => {
    const store = new AiProviderStore([], recordingStorage('{not json'));
    await store.ready();
    expect(store.getLoadWarning()).toMatch(/could not load/i);
    expect(store.list().map((provider) => provider.id)).toEqual(['local-free-pool', 'gemini', 'openrouter']);
  });

  it('resets to defaults and updates routing/models', async () => {
    const store = new AiProviderStore([], createMemoryProviderStorage());
    await store.save(makeProvider({ id: 'custom-1' }));
    await store.setTaskRouting('custom-1', 'planner', 'other-model');
    expect(store.get('custom-1')?.taskRouting.planner).toBe('other-model');
    await store.setTaskRouting('custom-1', 'planner', undefined);
    expect(store.get('custom-1')?.taskRouting.planner).toBeUndefined();

    await store.updateModels('custom-1', [{ id: 'new-model', label: 'New', capabilities: { context: 1000 } }]);
    expect(store.get('custom-1')?.models[0].id).toBe('new-model');

    await store.resetDefaults();
    expect(store.list().map((provider) => provider.id)).toEqual(['local-free-pool', 'gemini', 'openrouter']);
  });

  it('exposes a preference key that does not imply secrets', () => {
    expect(PROVIDER_STORE_PREFERENCE_KEY).toContain('providers');
    expect(PROVIDER_STORE_PREFERENCE_KEY).not.toContain('secret');
    expect(sanitizeProviderConfig(createProviderConfig('custom', { baseUrl: 'https://x.test' }))).not.toBeNull();
  });
});
