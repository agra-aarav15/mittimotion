import { describe, expect, it } from 'vitest';
import { createPlanner } from '../planner';
import { AiError, isAiError, PlanFailedError } from '../errors';
import { makeContext, makePlanJson, makeProvider, createFakeAdapter, fakeStore } from './testUtils';
import type { ProviderConfig } from '../types';
import type { FakeAdapter } from './testUtils';
import type { Planner } from '../planner';

const KEY = 'test-key-1234567890';

interface SetupOptions {
  responses?: string[];
  keys?: Record<string, string | null>;
  adapters?: Record<string, FakeAdapter>;
  providers?: ProviderConfig[];
  plannerOptions?: Parameters<typeof createPlanner>[1];
  plannerDeps?: Parameters<typeof createPlanner>[0];
}

function setup(options: SetupOptions = {}) {
  const providers =
    options.providers ??
    [makeProvider({ id: 'p1', adapter: 'openai-compatible', baseUrl: 'https://p1.test/v1', taskRouting: { planner: 'test-model' } })];
  const defaultAdapter = createFakeAdapter('openai-compatible', { responses: options.responses ?? [makePlanJson()] });
  const adapters = options.adapters ?? { 'openai-compatible': defaultAdapter };
  const adapterFor = (id: string): FakeAdapter => {
    const adapter = adapters[id];
    if (!adapter) throw new Error(`No fake adapter for ${id}`);
    return adapter;
  };
  const planner: Planner = createPlanner(
    {
      store: fakeStore(providers),
      getAdapter: (id) => adapterFor(id),
      getKey: async (provider) => (options.keys ? (options.keys[provider.id] ?? null) : KEY),
      ...options.plannerDeps,
    },
    options.plannerOptions,
  );
  return { planner, providers, adapters, adapter: defaultAdapter };
}

describe('planner happy path', () => {
  it('parses a valid plan and reports provider/model/usage', async () => {
    const { planner } = setup();
    const result = await planner.plan(makeContext());
    expect(result.plan.planVersion).toBe(1);
    expect(result.plan.ops).toHaveLength(2);
    expect(result.plan.ops[0].op).toBe('add_clip');
    expect(result.providerId).toBe('p1');
    expect(result.model).toBe('test-model');
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 50 });
    expect(result.warnings).toEqual([]);
  });

  it('extracts JSON from chatty, fenced model output', async () => {
    const plan = makePlanJson();
    const { planner } = setup({ responses: [`Sure — here is the plan:\n\`\`\`json\n${plan}\n\`\`\`\nDone.`] });
    const result = await planner.plan(makeContext());
    expect(result.plan.ops).toHaveLength(2);
  });

  it('sends the system prompt and the user brief to the adapter', async () => {
    const { planner, adapter } = setup();
    await planner.plan(makeContext({ prompt: 'Make it 20 seconds' }));
    expect(adapter.calls).toHaveLength(1);
    const call = adapter.calls[0];
    expect(call.key).toBe(KEY);
    expect(call.request.json).toBe(true);
    expect(call.request.messages[0].role).toBe('system');
    expect(call.request.messages[0].content).toContain('planVersion');
    expect(call.request.messages[1].content).toContain('Make it 20 seconds');
  });
});

describe('planner repair loop', () => {
  it('feeds validation issues back and accepts the repaired plan', async () => {
    const { planner, adapter } = setup({ responses: ['I cannot do that in JSON, sorry.', makePlanJson()] });
    const result = await planner.plan(makeContext());
    expect(result.plan.ops).toHaveLength(2);
    expect(adapter.calls).toHaveLength(2);
    const repairMessages = adapter.calls[1].request.messages;
    expect(repairMessages[repairMessages.length - 1].content).toContain('VALIDATION ISSUES');
    expect(repairMessages[repairMessages.length - 1].content).toContain('no JSON object');
    expect(repairMessages[repairMessages.length - 2].role).toBe('assistant');
    expect(result.warnings.some((warning) => warning.includes('Repairing plan'))).toBe(true);
  });

  it('repairs a structurally invalid plan by feeding zod issues back', async () => {
    const broken = JSON.stringify({ planVersion: 1, summary: 'x', ops: [{ op: 'add_clip' }] });
    const { planner, adapter } = setup({ responses: [broken, makePlanJson()] });
    const result = await planner.plan(makeContext());
    expect(result.plan.ops).toHaveLength(2);
    expect(adapter.calls).toHaveLength(2);
    expect(adapter.calls[1].request.messages.at(-1)?.content).toContain('VALIDATION ISSUES');
  });

  it('gives up after two repair attempts and reports every provider attempt', async () => {
    const { planner, adapter } = setup({ responses: ['still not json'] });
    await expect(planner.plan(makeContext())).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(PlanFailedError);
      if (!(error instanceof PlanFailedError)) return false;
      expect(error.attempts).toHaveLength(1);
      expect(error.attempts[0].error.kind).toBe('invalid');
      expect(error.warnings.length).toBeGreaterThan(0);
      return true;
    });
    // 1 initial + 2 repair attempts
    expect(adapter.calls).toHaveLength(3);
  });
});

describe('planner semantic repair', () => {
  it('drops unknown media, clamps durations and reports repairs', async () => {
    const plan = JSON.stringify({
      planVersion: 1,
      summary: 'Risky plan',
      ops: [
        { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'missing-media', start: 0, duration: 2 },
        { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'media-1', start: 0, duration: 999, in: 0 },
        { op: 'split_clip', clipId: 'clip-1', at: 99 },
        { op: 'remove_clip', clipId: 'ghost' },
      ],
    });
    const { planner } = setup({ responses: [plan] });
    const result = await planner.plan(makeContext());
    expect(result.plan.ops).toHaveLength(1);
    const clip = result.plan.ops[0];
    expect(clip.op).toBe('add_clip');
    if (clip.op === 'add_clip') expect(clip.duration).toBe(10); // media is 10s long
    expect(result.warnings.join(' ')).toContain('not in this project');
    expect(result.warnings.join(' ')).toContain('clamped');
  });

  it('enforces the clip cap from planner options', async () => {
    const ops = Array.from({ length: 5 }, (_, index) => ({
      op: 'add_clip',
      trackId: 'video',
      kind: 'video',
      mediaId: 'media-1',
      start: index,
      duration: 1,
    }));
    const { planner } = setup({
      responses: [JSON.stringify({ planVersion: 1, summary: 'many', ops })],
      plannerOptions: { maxClips: 2 },
    });
    const result = await planner.plan(makeContext({ maxClips: 2 }));
    expect(result.plan.ops.filter((op) => op.op === 'add_clip')).toHaveLength(2);
    expect(result.warnings.join(' ')).toContain('clip cap');
  });

  it('returns questions instead of inventing ops', async () => {
    const { planner, adapter } = setup({
      responses: [JSON.stringify({ planVersion: 1, summary: 'Need details', questions: ['Which clip should be the hook?'], ops: [] })],
    });
    const result = await planner.plan(makeContext());
    expect(result.plan.ops).toEqual([]);
    expect(result.plan.questions).toEqual(['Which clip should be the hook?']);
    expect(adapter.calls).toHaveLength(1); // no repair needed
  });
});

describe('planner failover', () => {
  it('falls over after a rate limit and reports the working provider', async () => {
    const providers = [
      makeProvider({ id: 'p1', order: 0, adapter: 'gemini', modelIds: ['model-a'], taskRouting: { planner: 'model-a' } }),
      makeProvider({ id: 'p2', order: 1, adapter: 'anthropic', modelIds: ['model-b'], taskRouting: { planner: 'model-b' } }),
    ];
    const failing = createFakeAdapter('gemini', {
      failWith: () => new AiError('rate-limit', 'quota exceeded', { retryable: true }),
    });
    const working = createFakeAdapter('anthropic', { responses: [makePlanJson()] });
    const { planner } = setup({ providers, adapters: { gemini: failing, anthropic: working } });
    const result = await planner.plan(makeContext());
    expect(result.providerId).toBe('p2');
    expect(result.warnings.join(' ')).toContain('quota exceeded');
  });

  it('skips providers with no stored key and uses the next one', async () => {
    const providers = [
      makeProvider({ id: 'nokey', order: 0, adapter: 'gemini', modelIds: ['model-a'], taskRouting: { planner: 'model-a' } }),
      makeProvider({ id: 'withkey', order: 1, adapter: 'anthropic', modelIds: ['model-b'], taskRouting: { planner: 'model-b' } }),
    ];
    const { planner } = setup({
      providers,
      adapters: {
        gemini: createFakeAdapter('gemini', { responses: ['should never run'] }),
        anthropic: createFakeAdapter('anthropic', { responses: [makePlanJson()] }),
      },
      keys: { nokey: null, withkey: KEY },
    });
    const result = await planner.plan(makeContext());
    expect(result.providerId).toBe('withkey');
    expect(result.warnings.join(' ')).toContain('No API key');
  });

  it('reports a typed failure when nothing is configured for planning', async () => {
    const { planner } = setup({ providers: [] });
    await expect(planner.plan(makeContext())).rejects.toSatisfy((error: unknown) => {
      expect(isAiError(error)).toBe(true);
      if (!isAiError(error)) return false;
      expect(error.kind).toBe('config');
      return true;
    });
  });
});

describe('planner cancellation and budgets', () => {
  it('does not call the provider when the signal is already aborted', async () => {
    const { planner, adapter } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(planner.plan(makeContext(), controller.signal)).rejects.toSatisfy(
      (error: unknown) => isAiError(error) && error.kind === 'aborted',
    );
    expect(adapter.calls).toHaveLength(0);
  });

  it('drops sampled frames when no vision model is available and warns', async () => {
    const provider = makeProvider({
      id: 'p1',
      modelIds: ['text-model'],
      taskRouting: { planner: 'text-model' },
    });
    provider.models = [{ ...provider.models[0], capabilities: { json: true, context: 32_000, vision: false } }];
    const adapter = createFakeAdapter('openai-compatible', { responses: [makePlanJson()] });
    const { planner } = setup({
      providers: [provider],
      adapters: { 'openai-compatible': adapter },
    });
    const result = await planner.plan(
      makeContext({
        frames: [{ time: 1, image: { mimeType: 'image/jpeg', data: 'AAAA' } }],
      }),
    );
    expect(result.plan.ops).toHaveLength(2);
    expect(result.warnings.join(' ')).toContain('vision-capable');
    expect(adapter.calls[0].request.messages[1].images).toBeUndefined();
  });

  it('attaches frames to the user turn for a vision model', async () => {
    const adapter = createFakeAdapter('openai-compatible', { responses: [makePlanJson()] });
    const visionProvider = makeProvider({ id: 'p1', taskRouting: { planner: 'test-model' } });
    const { planner } = setup({ providers: [visionProvider], adapters: { 'openai-compatible': adapter } });
    await planner.plan(makeContext({ frames: [{ time: 2, image: { mimeType: 'image/jpeg', data: 'FRAME' } }] }));
    expect(adapter.calls[0].request.messages[1].images).toEqual([{ mimeType: 'image/jpeg', data: 'FRAME' }]);
  });
});
