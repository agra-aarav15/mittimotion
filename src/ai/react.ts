/**
 * Typed services + React hooks for the AI screens.
 *
 * No UI markup lives here: screens import these hooks and render their own
 * design system. The hooks only expose honest state (status, results, typed
 * errors, warnings) — they never fake progress.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type {
  AgentRuntime,
  ChatChunk,
  ChatMessage,
  ModelInfo,
  PlanContext,
  PlanResult,
  ProviderConfig,
} from './types';
import type { EditPlan } from '../core/types';
import { AiError, isAiError, PlanFailedError } from './errors';
import {
  PROVIDER_PRESETS,
  isLocalBaseUrl,
  listFreeModels,
  providerNeedsKey,
  resolveTaskRouting,
  type FreeModelEntry,
  type ProviderPreset,
  type RoutingCandidate,
  type RoutingTask,
} from './catalog';
import { ensureProviderStoreReady, providerStore } from './store';
import {
  clearProviderKey,
  getKeyStorageInfo,
  getProviderKey,
  hasProviderKey,
  setProviderKey,
  testProviderKey,
  type KeyStorageInfo,
  type KeyTestResult,
} from './keys';
import { createProviderConfig } from './catalog';
import { getAgentRuntime } from './agent';
import { getAdapter } from './providers';
import { createTranscriber, type SttRequest, type TranscriptionResult } from './analysis/transcript';

// ---------------------------------------------------------------------------
// Provider service
// ---------------------------------------------------------------------------

export interface ProviderView {
  config: ProviderConfig;
  preset?: ProviderPreset;
  isLocal: boolean;
  needsKey: boolean;
  hasKey: boolean;
  /** masked key hint when the platform can read it (never the key) */
  keyHint?: string;
  storage: KeyStorageInfo;
  enabled: boolean;
}

export interface ProviderService {
  ready(): Promise<void>;
  subscribe(listener: () => void): () => void;
  snapshot(): ProviderConfig[];
  list(): ProviderConfig[];
  presets(): ProviderPreset[];
  freeModels(): FreeModelEntry[];
  get(id: string): ProviderConfig | undefined;
  addProvider(presetId: string, overrides?: Partial<ProviderConfig>): Promise<ProviderConfig>;
  saveProvider(provider: ProviderConfig): Promise<void>;
  removeProvider(id: string): Promise<void>;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  move(id: string, direction: -1 | 1): Promise<void>;
  reorder(ids: string[]): Promise<void>;
  setTaskRouting(id: string, task: RoutingTask, modelId: string | undefined): Promise<void>;
  setKey(id: string, key: string): Promise<{ ok: boolean; masked?: string; message?: string }>;
  clearKey(id: string): Promise<void>;
  hasKey(id: string): Promise<boolean>;
  keyHint(id: string): Promise<string | undefined>;
  testKey(id: string): Promise<KeyTestResult>;
  refreshModels(id: string): Promise<ModelInfo[]>;
  getKeyStorageInfo(): KeyStorageInfo;
  /** failover-ordered candidates for a task, for Settings/UI previews */
  routingCandidates(task: RoutingTask): RoutingCandidate[];
}

function maskFromKey(key: string): string {
  const value = key.trim();
  if (value.length <= 4) return '••••';
  return `••••${value.slice(-4)}`;
}

export function createProviderService(store = providerStore): ProviderService {
  const requireProvider = (id: string): ProviderConfig => {
    const provider = store.get(id);
    if (!provider) throw new AiError('config', `Unknown provider: ${id}`, { providerId: id });
    return provider;
  };

  return {
    ready: () => ensureProviderStoreReady(),
    subscribe: (listener) => store.subscribe(listener),
    snapshot: () => store.getSnapshot(),
    list: () => store.list(),
    presets: () => PROVIDER_PRESETS,
    freeModels: () => listFreeModels(),
    get: (id) => store.get(id),

    async addProvider(presetId, overrides = {}) {
      const existing = new Set(store.list().map((provider) => provider.id));
      let id = overrides.id ?? presetId;
      let suffix = 2;
      while (existing.has(id)) {
        id = `${presetId}-${suffix}`;
        suffix += 1;
      }
      const config = createProviderConfig(presetId, {
        ...overrides,
        id,
        order: store.list().length,
      });
      await store.save(config);
      return config;
    },

    saveProvider: (provider) => store.save(provider),
    removeProvider: (id) => store.remove(id),
    setEnabled: (id, enabled) => store.setEnabled(id, enabled),
    move: (id, direction) => store.move(id, direction),
    reorder: (ids) => store.reorder(ids),
    setTaskRouting: (id, task, modelId) => store.setTaskRouting(id, task, modelId),

    setKey: (id, key) => setProviderKey(requireProvider(id), key),
    clearKey: (id) => clearProviderKey(requireProvider(id)),
    hasKey: (id) => hasProviderKey(requireProvider(id)),
    keyHint: async (id) => {
      try {
        const key = await getProviderKey(requireProvider(id));
        return key ? maskFromKey(key) : undefined;
      } catch {
        return undefined;
      }
    },
    testKey: (id) => testProviderKey(requireProvider(id)),
    async refreshModels(id) {
      const provider = requireProvider(id);
      const key = (await getProviderKey(provider)) ?? '';
      const adapter = getAdapter(provider.adapter);
      if (!adapter.listModels) {
        throw new AiError('unsupported', `${provider.label} does not expose a model list.`, {
          providerId: provider.id,
        });
      }
      const models = await adapter.listModels(provider, key);
      await store.updateModels(id, models);
      return models;
    },
    getKeyStorageInfo,
    routingCandidates: (task) => resolveTaskRouting(store.ordered(), task),
  };
}

export const providerService: ProviderService = createProviderService();

/** Build view models (key presence etc.) for the settings screen. */
export async function loadProviderViews(store = providerStore): Promise<ProviderView[]> {
  const storage = getKeyStorageInfo();
  const views: ProviderView[] = [];
  for (const config of store.list()) {
    let hasKey = false;
    let keyHint: string | undefined;
    if (!config.baseUrl.includes('127.0.0.1') && !config.baseUrl.includes('localhost')) {
      try {
        const key = await getProviderKey(config);
        hasKey = key !== null;
        keyHint = key ? maskFromKey(key) : undefined;
      } catch {
        hasKey = false;
      }
    }
    views.push({
      config,
      preset: PROVIDER_PRESETS.find((preset) => preset.id === config.id),
      isLocal: /127\.0\.0\.1|localhost/.test(config.baseUrl),
      needsKey: providerNeedsKey(config),
      hasKey,
      keyHint,
      storage,
      enabled: config.enabled,
    });
  }
  return views;
}

// ---------------------------------------------------------------------------
// Readiness summary (honest labels for Home / Settings)
// ---------------------------------------------------------------------------

export interface AiReadiness {
  configuredProviders: number;
  enabledProviders: number;
  hasAnyKey: boolean;
  keyStorage: KeyStorageInfo;
  /** at least one provider/model can plan */
  canPlan: boolean;
  /** a vision-capable planner is routed */
  canSeeFrames: boolean;
  /** a speech-to-text model is routed */
  canTranscribe: boolean;
  plannerCandidates: RoutingCandidate[];
  transcriptionCandidates: RoutingCandidate[];
}

/** How long a loopback reachability result is trusted before probing again. */
const LOCAL_PROBE_TTL_MS = 15_000;
const LOCAL_PROBE_TIMEOUT_MS = 1_500;
const localProbeCache = new Map<string, { at: number; reachable: boolean }>();

/**
 * Probe a keyless loopback provider (the local free pool, Ollama, LM Studio).
 *
 * A local preset needs no key, so `hasProviderKey` alone would report it ready
 * even when nothing is listening. One cheap `GET /models` keeps readiness
 * honest. Results are cached briefly so a render loop does not hammer the
 * gateway, and any failure (including a timeout) counts as "not reachable".
 * Keyed remote providers never reach this path.
 */
async function probeLocalProvider(provider: ProviderConfig): Promise<boolean> {
  if (!isLocalBaseUrl(provider.baseUrl)) return true;
  const key = `${provider.id}|${provider.baseUrl}`;
  const cached = localProbeCache.get(key);
  const now = Date.now();
  if (cached && now - cached.at < LOCAL_PROBE_TTL_MS) return cached.reachable;
  const url = `${provider.baseUrl.replace(/\/+$/, '')}/models`;
  let reachable = false;
  try {
    const { httpRequest } = await import('./http');
    const res = await httpRequest({
      url,
      method: 'GET',
      headers: {},
      providerId: provider.id,
      timeoutMs: LOCAL_PROBE_TIMEOUT_MS,
    });
    reachable = res.ok;
  } catch {
    reachable = false;
  }
  localProbeCache.set(key, { at: now, reachable });
  return reachable;
}

/** Clear the loopback probe cache (tests, or after the user edits a provider). */
export function resetLocalProbeCache(): void {
  localProbeCache.clear();
}

export async function loadAiReadiness(store = providerStore): Promise<AiReadiness> {
  await store.ready();
  const providers = store.list();
  // Only enabled providers that can actually authenticate count as usable: a
  // stored key, or a keyless CLI/local preset. This keeps a fresh 0-key install
  // honest — an enabled-but-unkeyed row must never report "ready". A keyless
  // loopback row additionally has to answer, so a stopped gateway reads as off.
  const usable: ProviderConfig[] = [];
  for (const provider of providers) {
    if (!provider.enabled) continue;
    try {
      if (!(await hasProviderKey(provider))) continue;
      if (!(await probeLocalProvider(provider))) continue;
      usable.push(provider);
    } catch {
      /* treat an unreadable key store as unusable */
    }
  }
  const plannerCandidates = resolveTaskRouting(usable, 'planner');
  const transcriptionCandidates = resolveTaskRouting(usable, 'transcription', { requireAudio: true });
  return {
    configuredProviders: providers.length,
    enabledProviders: providers.filter((provider) => provider.enabled).length,
    hasAnyKey: usable.length > 0,
    keyStorage: getKeyStorageInfo(),
    canPlan: plannerCandidates.length > 0,
    canSeeFrames: plannerCandidates.some((candidate) => candidate.model.capabilities.vision === true),
    canTranscribe: transcriptionCandidates.length > 0,
    plannerCandidates,
    transcriptionCandidates,
  };
}

// ---------------------------------------------------------------------------
// Plan runner hook
// ---------------------------------------------------------------------------

export type PlanRunStatus = 'idle' | 'planning' | 'done' | 'error' | 'cancelled';

export interface PlanRunState {
  status: PlanRunStatus;
  result: PlanResult | null;
  error: AiError | null;
  warnings: string[];
}

export interface PlanRunOptions {
  signal?: AbortSignal;
  /** called with the validated plan when the run succeeds (e.g. store.applyEditPlan) */
  onApply?: (plan: EditPlan) => void;
}

export interface PlanRunner extends PlanRunState {
  run(ctx: PlanContext, options?: PlanRunOptions): Promise<PlanResult | null>;
  cancel(): void;
  reset(): void;
}

const IDLE_PLAN_STATE: PlanRunState = { status: 'idle', result: null, error: null, warnings: [] };

/** Combine an external signal with the hook's own cancel signal. */
function mergeSignals(external: AbortSignal | undefined, internal: AbortSignal): AbortSignal {
  if (!external) return internal;
  const anyFn = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  if (typeof anyFn === 'function') return anyFn([external, internal]);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (external.aborted || internal.aborted) {
    controller.abort();
    return controller.signal;
  }
  external.addEventListener('abort', onAbort, { once: true });
  internal.addEventListener('abort', onAbort, { once: true });
  return controller.signal;
}

export function usePlanRunner(runtime?: AgentRuntime): PlanRunner {
  const [state, setState] = useState<PlanRunState>(IDLE_PLAN_STATE);
  const controllerRef = useRef<AbortController | null>(null);
  const active = runtime ?? getAgentRuntime();

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const run = useCallback(
    async (ctx: PlanContext, options: PlanRunOptions = {}): Promise<PlanResult | null> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const signal = mergeSignals(options.signal, controller.signal);
      setState({ status: 'planning', result: null, error: null, warnings: [] });
      try {
        const result = await active.plan(ctx, signal);
        setState({ status: 'done', result, error: null, warnings: result.warnings });
        if (options.onApply && result.plan.ops.length > 0) options.onApply(result.plan);
        return result;
      } catch (error) {
        const aiError = isAiError(error) ? error : new AiError('network', 'Planning failed.');
        const warnings = error instanceof PlanFailedError ? error.warnings : [];
        if (aiError.kind === 'aborted') {
          setState({ status: 'cancelled', result: null, error: null, warnings });
          return null;
        }
        setState({ status: 'error', result: null, error: aiError, warnings });
        return null;
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }
    },
    [active],
  );

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState(IDLE_PLAN_STATE);
  }, []);

  return { ...state, run, cancel, reset };
}

// ---------------------------------------------------------------------------
// Chat stream hook
// ---------------------------------------------------------------------------

export type ChatStreamStatus = 'idle' | 'streaming' | 'done' | 'error';

export interface ChatStreamState {
  status: ChatStreamStatus;
  text: string;
  error: string | null;
}

export interface ChatStreamController extends ChatStreamState {
  send(messages: ChatMessage[], signal?: AbortSignal): Promise<void>;
  cancel(): void;
  reset(): void;
}

export function useChatStream(runtime?: AgentRuntime): ChatStreamController {
  const [state, setState] = useState<ChatStreamState>({ status: 'idle', text: '', error: null });
  const controllerRef = useRef<AbortController | null>(null);
  const active = runtime ?? getAgentRuntime();

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const send = useCallback(
    async (messages: ChatMessage[], signal?: AbortSignal): Promise<void> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const merged = mergeSignals(signal, controller.signal);
      setState({ status: 'streaming', text: '', error: null });
      let text = '';
      try {
        for await (const chunk of active.chat(messages, merged) as AsyncIterable<ChatChunk>) {
          if (chunk.type === 'text') {
            text += chunk.text;
            setState({ status: 'streaming', text, error: null });
          } else if (chunk.type === 'error') {
            setState({ status: 'error', text, error: chunk.error });
            return;
          } else {
            setState({ status: 'done', text, error: null });
            return;
          }
        }
        setState({ status: 'done', text, error: null });
      } catch (error) {
        const cancelled = error instanceof AiError && error.kind === 'aborted';
        setState({
          status: 'done',
          text,
          error: cancelled ? null : error instanceof Error ? error.message : 'Chat failed.',
        });
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }
    },
    [active],
  );

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
  }, []);
  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState({ status: 'idle', text: '', error: null });
  }, []);

  return { ...state, send, cancel, reset };
}

// ---------------------------------------------------------------------------
// Providers hook (list + actions)
// ---------------------------------------------------------------------------

export interface ProvidersHook extends ProviderService {
  providers: ProviderConfig[];
}

export function useProviders(service: ProviderService = providerService): ProvidersHook {
  const providers = useSyncExternalStore(service.subscribe, service.snapshot, service.snapshot);
  useEffect(() => {
    void service.ready();
  }, [service]);
  return { ...service, providers };
}

// ---------------------------------------------------------------------------
// Transcription service hook
// ---------------------------------------------------------------------------

export type TranscriptionFn = (request: SttRequest) => Promise<TranscriptionResult>;

const defaultTranscriber: TranscriptionFn = createTranscriber();

export function useTranscriber(transcribe: TranscriptionFn = defaultTranscriber): TranscriptionFn {
  return transcribe;
}
