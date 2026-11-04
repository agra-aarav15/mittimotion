/**
 * Provider store: the ordered, persisted list of configured AI providers.
 *
 * Persistence holds ProviderConfig objects only. API keys are *never* part of
 * this data — `apiKeyRef` is a pointer into the platform secret store.
 * On desktop the configs live in Electron userData/preferences; in the web
 * fallback they live in localStorage (labelled as development storage).
 */
import type { ModelInfo, ProviderConfig, ProviderStore, TaskRouting } from './types';
import {
  createDefaultProviderConfigs,
  ROUTING_TASKS,
  sanitizeProviderConfig,
} from './catalog';
import { readPreference, writePreference } from './platform';
import { PROVIDER_STORE_PREFERENCE_KEY } from './secretRefs';
import { AiError } from './errors';
import { setProviderResolver } from './providers';

const STORE_VERSION = 1;

export interface ProviderStoreStorage {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
}

interface PersistedProviderStore {
  version: number;
  providers: unknown[];
}

/** Default storage: platform preferences when the bridge provides them, else localStorage. */
export function createPlatformProviderStorage(): ProviderStoreStorage {
  return {
    load: () => readPreference(PROVIDER_STORE_PREFERENCE_KEY),
    save: (value) => writePreference(PROVIDER_STORE_PREFERENCE_KEY, value),
  };
}

/** In-memory storage, useful for tests and for a throwaway onboarding session. */
export function createMemoryProviderStorage(initial: string | null = null): ProviderStoreStorage {
  let value = initial;
  return {
    load: async () => value,
    save: async (next: string) => {
      value = next;
    },
  };
}

function renumber(providers: ProviderConfig[]): ProviderConfig[] {
  return providers.map((provider, index) => (provider.order === index ? provider : { ...provider, order: index }));
}

/**
 * Observable provider store. `getSnapshot()` returns a stable array reference
 * that changes only on mutation, so it can back React's useSyncExternalStore.
 */
export class AiProviderStore implements ProviderStore {
  private providers: ProviderConfig[];
  private readonly listeners = new Set<() => void>();
  private readonly storage: ProviderStoreStorage;
  private hydration: Promise<void> | null = null;
  private hydrated = false;
  private loadWarning: string | null = null;

  constructor(initial: ProviderConfig[] = createDefaultProviderConfigs(), storage: ProviderStoreStorage = createPlatformProviderStorage()) {
    this.providers = renumber(initial.map((provider) => sanitizeProviderConfig(provider) ?? provider));
    this.storage = storage;
  }

  // ---- ProviderStore contract -------------------------------------------

  list(): ProviderConfig[] {
    return this.getSnapshot();
  }

  get(id: string): ProviderConfig | undefined {
    return this.providers.find((provider) => provider.id === id);
  }

  async save(provider: ProviderConfig): Promise<void> {
    const sanitized = sanitizeProviderConfig(provider, this.nextOrder());
    if (!sanitized) {
      throw new AiError('config', `Provider "${provider.id}" is not a valid configuration.`, {
        providerId: provider.id,
      });
    }
    const index = this.providers.findIndex((existing) => existing.id === sanitized.id);
    const next = [...this.providers];
    if (index === -1) {
      next.push(sanitized);
    } else {
      next[index] = sanitized;
    }
    this.providers = renumber(next);
    this.commit();
    await this.persist();
  }

  async remove(id: string): Promise<void> {
    if (!this.providers.some((provider) => provider.id === id)) return;
    this.providers = renumber(this.providers.filter((provider) => provider.id !== id));
    this.commit();
    await this.persist();
  }

  /** Failover order: enabled providers, lowest `order` first. */
  ordered(): ProviderConfig[] {
    return this.providers.filter((provider) => provider.enabled).sort((a, b) => a.order - b.order);
  }

  // ---- observation -------------------------------------------------------

  getSnapshot(): ProviderConfig[] {
    return this.providers;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private commit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* a broken listener must not break the store */
      }
    }
  }

  private nextOrder(): number {
    return this.providers.reduce((max, provider) => Math.max(max, provider.order), -1) + 1;
  }

  // ---- hydration / persistence ------------------------------------------

  /** Load persisted configs once. Never throws; a corrupt store falls back to defaults. */
  ready(): Promise<void> {
    if (!this.hydration) this.hydration = this.hydrate();
    return this.hydration;
  }

  private async hydrate(): Promise<void> {
    if (this.hydrated) return;
    this.hydrated = true;
    try {
      const raw = await this.storage.load();
      if (raw === null || raw === undefined || raw.trim() === '') return;
      const parsed = JSON.parse(raw) as Partial<PersistedProviderStore>;
      if (!Array.isArray(parsed.providers)) {
        this.loadWarning = 'Saved provider settings were unreadable; using defaults.';
        this.providers = createDefaultProviderConfigs();
        this.commit();
        return;
      }
      const restored: ProviderConfig[] = [];
      for (let index = 0; index < parsed.providers.length; index += 1) {
        const sanitized = sanitizeProviderConfig(parsed.providers[index], index);
        if (sanitized) restored.push(sanitized);
      }
      if (restored.length === 0) return;
      const deduped: ProviderConfig[] = [];
      for (const provider of restored) {
        if (!deduped.some((existing) => existing.id === provider.id)) deduped.push(provider);
      }
      this.providers = renumber(deduped);
      this.commit();
    } catch {
      this.loadWarning = 'Could not load saved provider settings; using defaults.';
      this.providers = createDefaultProviderConfigs();
      this.commit();
    }
  }

  private async persist(): Promise<void> {
    const payload: PersistedProviderStore = { version: STORE_VERSION, providers: this.providers };
    try {
      await this.storage.save(JSON.stringify(payload));
    } catch (error) {
      throw new AiError('config', 'Could not save provider settings on this device.', {
        detail: error instanceof Error ? error.message : undefined,
      });
    }
  }

  /** Human-readable warning from the last load, for an honest settings notice. */
  getLoadWarning(): string | null {
    return this.loadWarning;
  }

  // ---- convenience mutators used by the settings screen -----------------

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const provider = this.get(id);
    if (!provider) throw new AiError('config', `Unknown provider: ${id}`, { providerId: id });
    await this.save({ ...provider, enabled });
  }

  /** Move a provider one slot earlier (-1) or later (+1) in failover order. */
  async move(id: string, direction: -1 | 1): Promise<void> {
    const provider = this.get(id);
    if (!provider) return;

    if (provider.enabled) {
      const enabled = this.ordered();
      const index = enabled.findIndex((p) => p.id === id);
      if (index === -1) return;
      const target = index + direction;
      if (target < 0 || target >= enabled.length) return;
      const [moved] = enabled.splice(index, 1);
      enabled.splice(target, 0, moved);
      const disabled = this.providers.filter((p) => !p.enabled).sort((a, b) => a.order - b.order);
      this.providers = renumber([...enabled, ...disabled]);
      this.commit();
      await this.persist();
      return;
    }

    const ordered = [...this.providers].sort((a, b) => a.order - b.order);
    const index = ordered.findIndex((p) => p.id === id);
    if (index === -1) return;
    const target = index + direction;
    if (target < 0 || target >= ordered.length) return;
    const [moved] = ordered.splice(index, 1);
    ordered.splice(target, 0, moved);
    this.providers = renumber(ordered);
    this.commit();
    await this.persist();
  }

  /** Apply an explicit ordering (drag and drop in the UI). Unknown ids are ignored. */
  async reorder(ids: string[]): Promise<void> {
    const byId = new Map(this.providers.map((provider) => [provider.id, provider]));
    const next: ProviderConfig[] = [];
    for (const id of ids) {
      const provider = byId.get(id);
      if (provider && !next.some((entry) => entry.id === id)) {
        next.push(provider);
        byId.delete(id);
      }
    }
    for (const provider of byId.values()) next.push(provider);
    this.providers = renumber(next);
    this.commit();
    await this.persist();
  }

  /** Change the model used for one routing task on one provider. */
  async setTaskRouting(id: string, task: keyof TaskRouting, modelId: string | undefined): Promise<void> {
    const provider = this.get(id);
    if (!provider) throw new AiError('config', `Unknown provider: ${id}`, { providerId: id });
    const routing: TaskRouting = { ...provider.taskRouting };
    if (modelId && modelId.trim()) routing[task] = modelId.trim();
    else delete routing[task];
    await this.save({ ...provider, taskRouting: routing });
  }

  /** Merge provider model metadata after a `/models` refresh. */
  async updateModels(id: string, models: ModelInfo[]): Promise<void> {
    const provider = this.get(id);
    if (!provider) throw new AiError('config', `Unknown provider: ${id}`, { providerId: id });
    await this.save({ ...provider, models });
  }

  /** Replace the whole list (import a settings file, or reset to defaults). */
  async replaceAll(providers: ProviderConfig[]): Promise<void> {
    const clean =
      providers.length === 0
        ? createDefaultProviderConfigs()
        : providers
            .map((provider, index) => sanitizeProviderConfig(provider, index))
            .filter((provider): provider is ProviderConfig => provider !== null);
    this.providers = renumber(clean.length > 0 ? clean : createDefaultProviderConfigs());
    this.commit();
    await this.persist();
  }

  async resetDefaults(): Promise<void> {
    await this.replaceAll(createDefaultProviderConfigs());
  }

  /** Providers that still have no key stored are checked by the UI via keys.ts. */
  configuredTaskModels(task: keyof TaskRouting): { provider: ProviderConfig; modelId: string }[] {
    const out: { provider: ProviderConfig; modelId: string }[] = [];
    for (const provider of this.ordered()) {
      const modelId = provider.taskRouting[task];
      if (modelId) out.push({ provider, modelId });
    }
    return out;
  }
}

/**
 * App-wide provider store. Adapters resolve ProviderConfig through it.
 * Hydration is lazy so importing this module in Node/tests is safe.
 */
export const providerStore = new AiProviderStore();
setProviderResolver((providerId) => providerStore.get(providerId));

/** Idempotent: call before first use (src/app bootstrap or the first AI screen). */
export function ensureProviderStoreReady(): Promise<void> {
  return providerStore.ready();
}
