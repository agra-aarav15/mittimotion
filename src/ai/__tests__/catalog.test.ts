import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRESET_IDS,
  PROVIDER_PRESETS,
  createDefaultProviderConfigs,
  createProviderConfig,
  estimateUsageCost,
  inferModelCapabilities,
  isFreeModelId,
  isLocalBaseUrl,
  listFreeModels,
  listFreePlannerModels,
  listFreeVisionModels,
  listFreeTranscriptionModels,
  providerNeedsKey,
  resolveTaskRouting,
  sanitizeProviderConfig,
} from '../catalog';
import { isKeyRef } from '../secretRefs';
import { makeProvider } from './testUtils';

describe('provider presets', () => {
  it('are complete and consistent', () => {
    const ids = new Set<string>();
    for (const preset of PROVIDER_PRESETS) {
      expect(preset.id).toBeTruthy();
      ids.add(preset.id);
      expect(['openai-compatible', 'gemini', 'anthropic', 'cli']).toContain(preset.adapter);
      if (preset.adapter === 'cli') {
        // CLI presets never call an HTTP endpoint; they must describe a command.
        expect(preset.cli?.command).toBeDefined();
        expect(preset.requiresKey).toBe(false);
      } else if (preset.id !== 'custom') {
        expect(preset.baseUrl).toBeTruthy();
        expect(preset.baseUrl.endsWith('/')).toBe(false);
      }
      if (preset.requiresKey) expect(preset.keyUrl).toBeTruthy();
    }
    expect(ids.size).toBe(PROVIDER_PRESETS.length);
  });

  it('ships the local free pool + Gemini + OpenRouter by default', () => {
    const providers = createDefaultProviderConfigs();
    expect(providers).toHaveLength(DEFAULT_PRESET_IDS.length);
    expect(providers.map((provider) => provider.id)).toEqual([...DEFAULT_PRESET_IDS]);
    for (const provider of providers) {
      expect(isKeyRef(provider.apiKeyRef)).toBe(true);
      expect(JSON.stringify(provider)).not.toMatch(/sk-|AIza/i);
      expect(provider.enabled).toBe(true);
    }
    // The free pool is first so a fresh zero-key install can plan immediately.
    expect(providers[0].id).toBe('local-free-pool');
    expect(providerNeedsKey(providers[0])).toBe(false);
    expect(providers[1].adapter).toBe('gemini');
    expect(providers[2].adapter).toBe('openai-compatible');
  });

  it('orders the free-pool planner route Astra -> Sol -> DeepSeek -> Luna', () => {
    const pool = createProviderConfig('local-free-pool');
    expect(pool.taskRouting.planner).toBe('openrouter/openai/gpt-6.3-astra');
    expect(pool.plannerFallbacks).toEqual([
      'openrouter/openai/gpt-6.2-sol',
      'oc/deepseek-v4.1-flash-free',
      'cx/gpt-6-luna',
    ]);

    const candidates = resolveTaskRouting([pool], 'planner');
    expect(candidates.map((candidate) => candidate.model.id)).toEqual([
      'openrouter/openai/gpt-6.3-astra',
      'openrouter/openai/gpt-6.2-sol',
      'oc/deepseek-v4.1-flash-free',
      'cx/gpt-6-luna',
    ]);
    // All routes count as configured, not heuristic guesses.
    expect(candidates.every((candidate) => candidate.configured)).toBe(true);
  });

  it('round-trips plannerFallbacks through the sanitizer', () => {
    const pool = createProviderConfig('local-free-pool');
    const restored = sanitizeProviderConfig(JSON.parse(JSON.stringify(pool)));
    expect(restored?.plannerFallbacks).toEqual(pool.plannerFallbacks);
    // A bogus/empty list collapses to undefined rather than an empty array.
    const stripped = sanitizeProviderConfig({ ...pool, plannerFallbacks: [1, null, '  '] });
    expect(stripped?.plannerFallbacks).toBeUndefined();
  });

  it('keeps a working free path', () => {
    const free = listFreeModels();
    expect(free.length).toBeGreaterThan(5);
    expect(free.every((entry) => entry.model.free === true)).toBe(true);
    expect(free.some((entry) => entry.providerPresetId === 'gemini')).toBe(true);
    expect(free.some((entry) => entry.providerPresetId === 'openrouter' && entry.model.id.endsWith(':free'))).toBe(true);
    expect(listFreePlannerModels().length).toBeGreaterThan(0);
    expect(listFreeVisionModels().length).toBeGreaterThan(0);
    expect(listFreeTranscriptionModels().length).toBeGreaterThan(0);
  });
});

describe('model capability inference', () => {
  it('knows vision, audio and context basics', () => {
    expect(inferModelCapabilities('gemini-2.5-flash').vision).toBe(true);
    expect(inferModelCapabilities('gemini-2.5-flash').context).toBeGreaterThan(100_000);
    expect(inferModelCapabilities('claude-sonnet-4-5').context).toBe(200_000);
    expect(inferModelCapabilities('whisper-large-v3').audio).toBe(true);
    expect(inferModelCapabilities('whisper-large-v3').json).toBe(false);
    expect(inferModelCapabilities('llama-3.3-70b-versatile').context).toBeGreaterThan(0);
    expect(inferModelCapabilities('totally-unknown-model').context).toBeGreaterThan(0);
  });

  it('recognises free model ids', () => {
    expect(isFreeModelId('deepseek/deepseek-r1:free')).toBe(true);
    expect(isFreeModelId('meta-llama/Llama-3.3-70B-Instruct-Turbo-Free')).toBe(true);
    expect(isFreeModelId('gpt-4o-mini')).toBe(false);
  });

  it('detects local base URLs', () => {
    expect(isLocalBaseUrl('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isLocalBaseUrl('http://localhost:1234/v1')).toBe(true);
    expect(isLocalBaseUrl('https://api.openai.com/v1')).toBe(false);
  });
});

describe('createProviderConfig', () => {
  it('builds a valid config with a secret ref and curated routing', () => {
    const config = createProviderConfig('openrouter', { order: 3 });
    expect(config.id).toBe('openrouter');
    expect(config.adapter).toBe('openai-compatible');
    expect(config.apiKeyRef).toBe('mittimotion.ai.apiKey.openrouter');
    expect(config.order).toBe(3);
    expect(config.models.length).toBeGreaterThan(0);
    expect(config.taskRouting.planner).toBeTruthy();
    expect(config.baseUrl.endsWith('/')).toBe(false);
  });

  it('supports custom ids without clobbering the secret ref', () => {
    const config = createProviderConfig('openrouter', { id: 'my-openrouter' });
    expect(config.id).toBe('my-openrouter');
    expect(config.apiKeyRef).toBe('mittimotion.ai.apiKey.my-openrouter');
  });

  it('rejects unknown presets', () => {
    expect(() => createProviderConfig('nope')).toThrow(/Unknown provider preset/);
  });
});

describe('sanitizeProviderConfig', () => {
  it('never keeps raw key material from a persisted config', () => {
    const sanitized = sanitizeProviderConfig({
      id: 'leaky',
      label: 'Leaky',
      adapter: 'openai-compatible',
      baseUrl: 'https://example.test/v1/',
      apiKey: 'sk-should-never-persist-123456',
      apiKeyRef: '',
      models: [{ id: 'm1', label: 'M1' }],
      taskRouting: { planner: 'm1' },
      order: 2,
      enabled: true,
    });
    expect(sanitized).not.toBeNull();
    expect(JSON.stringify(sanitized)).not.toContain('sk-should-never-persist');
    expect(sanitized!.baseUrl).toBe('https://example.test/v1');
    expect(sanitized!.apiKeyRef).toBe('mittimotion.ai.apiKey.leaky');
    expect(sanitized!.models[0].capabilities.context).toBeGreaterThan(0);
  });

  it('rejects unusable configs', () => {
    expect(sanitizeProviderConfig(null)).toBeNull();
    expect(sanitizeProviderConfig({ id: '', adapter: 'gemini' })).toBeNull();
    expect(sanitizeProviderConfig({ id: 'x', adapter: 'unknown-adapter' })).toBeNull();
  });
});

describe('task routing', () => {
  it('follows provider order and honours configured routing', () => {
    const first = makeProvider({ id: 'first', order: 0, modelIds: ['fast-model'], taskRouting: { planner: 'fast-model' } });
    const second = makeProvider({ id: 'second', order: 1, modelIds: ['planner-b'], taskRouting: { planner: 'planner-b' } });
    const candidates = resolveTaskRouting([second, first], 'planner');
    expect(candidates.map((candidate) => candidate.provider.id)).toEqual(['first', 'second']);
    expect(candidates[0].configured).toBe(true);
    expect(candidates[0].model.id).toBe('fast-model');
  });

  it('skips disabled providers and missing capabilities, then falls back to a capable model', () => {
    const disabled = makeProvider({ id: 'disabled', order: 0, enabled: false });
    const noVision = makeProvider({ id: 'no-vision', order: 1, modelIds: ['text-only'], taskRouting: {} });
    noVision.models = [{ ...noVision.models[0], capabilities: { json: true, context: 8_000, vision: false } }];
    const vision = makeProvider({ id: 'vision', order: 2, modelIds: ['seer'], taskRouting: {} });
    const candidates = resolveTaskRouting([disabled, noVision, vision], 'vision', { requireVision: true });
    expect(candidates.map((candidate) => candidate.provider.id)).toEqual(['vision']);
    expect(candidates[0].configured).toBe(false);
    expect(candidates[0].reasons.join(' ')).toContain('auto-picked');
  });

  it('does not route chat tasks to whisper models but does route transcription', () => {
    const provider = makeProvider({
      id: 'groq',
      models: [
        { id: 'whisper-large-v3', label: 'Whisper', capabilities: { audio: true, json: false } },
        { id: 'llama-3.3-70b-versatile', label: 'Llama', capabilities: { json: true, context: 131_072 } },
      ],
      taskRouting: { transcription: 'whisper-large-v3', planner: 'llama-3.3-70b-versatile' },
    });
    expect(resolveTaskRouting([provider], 'transcription', { requireAudio: true })[0].model.id).toBe('whisper-large-v3');
    expect(resolveTaskRouting([provider], 'planner')[0].model.id).toBe('llama-3.3-70b-versatile');
    expect(resolveTaskRouting([provider], 'image')).toEqual([]);
  });

  it('needs keys only for non-local providers', () => {
    expect(providerNeedsKey(makeProvider({ id: 'remote', baseUrl: 'https://api.example/v1' }))).toBe(true);
    expect(providerNeedsKey(makeProvider({ id: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }))).toBe(false);
  });
});

describe('cost estimates', () => {
  it('marks free models as zero cost', () => {
    const estimate = estimateUsageCost('deepseek/deepseek-r1:free', { inputTokens: 1000, outputTokens: 2000 });
    expect(estimate.free).toBe(true);
    expect(estimate.usd).toBe(0);
  });

  it('is honest when usage or pricing is unknown', () => {
    expect(estimateUsageCost('gpt-4o-mini', undefined).usd).toBeNull();
    expect(estimateUsageCost('mystery-model', { inputTokens: 10 }).usd).toBeNull();
    const known = estimateUsageCost('gpt-4o-mini', { inputTokens: 1_000_000, outputTokens: 1_000_000 });
    expect(known.usd).toBeCloseTo(0.15 + 0.6, 5);
  });
});
