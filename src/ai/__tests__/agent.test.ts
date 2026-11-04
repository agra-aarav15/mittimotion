import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_CAPS,
  DefaultAgentRuntime,
  buildAutoClipsPrompt,
  buildAutoEditPrompt,
  buildReEditPrompt,
  chunkWindows,
  mergeChunkPlans,
  offsetPlan,
  planEndTime,
  prependChatSystem,
  sampleTimesForProject,
} from '../agent';
import type { ChatChunk, PlanContext, PlanResult, ProviderAdapter } from '../types';
import type { EditPlan } from '../../core/types';
import type { Planner } from '../planner';
import { createFakeAdapter, fakeStore, FAKE_MESSAGES, makeContext, makePlanJson, makeProject, makeProvider } from './testUtils';

function planWithOps(ops: EditPlan['ops'], summary = 'plan'): EditPlan {
  return { planVersion: 1, summary, ops };
}

function makeResult(plan: EditPlan, providerId = 'p1', model = 'test-model'): PlanResult {
  return { plan, providerId, model, usage: { inputTokens: 10, outputTokens: 5 }, warnings: [] };
}

function fakePlanner(handler: (ctx: PlanContext) => PlanResult | Promise<PlanResult>): Planner & { contexts: PlanContext[] } {
  const contexts: PlanContext[] = [];
  return {
    contexts,
    async plan(ctx: PlanContext): Promise<PlanResult> {
      contexts.push(ctx);
      return handler(ctx);
    },
  };
}

const clipOp = (start = 0, duration = 2): EditPlan['ops'][number] => ({
  op: 'add_clip',
  trackId: 'video',
  kind: 'video',
  mediaId: 'media-1',
  start,
  duration,
});

function makeRuntime(
  planner: Planner,
  overrides: Partial<ConstructorParameters<typeof DefaultAgentRuntime>[0]> = {},
): DefaultAgentRuntime {
  return new DefaultAgentRuntime({
    planner,
    store: fakeStore([makeProvider({ id: 'p1' })]),
    getAdapter: () => createFakeAdapter(),
    getKey: async () => 'test-key-1234567890',
    caps: { maxClips: 10 },
    ...overrides,
  });
}

async function collectChunks(iterable: AsyncIterable<ChatChunk>): Promise<ChatChunk[]> {
  const chunks: ChatChunk[] = [];
  for await (const chunk of iterable) chunks.push(chunk);
  return chunks;
}

describe('mode prompt builders', () => {
  it('auto-clips explains source in-points vs timeline starts', () => {
    const text = buildAutoClipsPrompt(makeContext({ mode: 'auto-clips' }));
    expect(text).toContain('AUTO-CLIPS TASK');
    expect(text).toContain('add_clip.in = the moment start in SOURCE seconds');
    expect(text).toContain('add_clip.start = its position on the TIMELINE');
  });

  it('auto-edit lists the real media ids', () => {
    const text = buildAutoEditPrompt(makeContext({ mode: 'auto-edit' }));
    expect(text).toContain('AUTO-EDIT TASK');
    expect(text).toContain('media-1');
  });

  it('re-edit focuses on selected clips', () => {
    const text = buildReEditPrompt(makeContext({ mode: 're-edit', selectedClipIds: ['clip-1', 'clip-2'] }));
    expect(text).toContain('RE-EDIT TASK');
    expect(text).toContain('clip-1, clip-2');
    expect(text).toContain('do not restructure');
  });

  it('prepends the assistant system prompt for chat', () => {
    const messages = prependChatSystem([{ role: 'user', content: 'hi' }]);
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('editing assistant');
    expect(prependChatSystem(messages)).toHaveLength(messages.length);
  });
});

describe('chunking helpers', () => {
  it('splits long sources into capped windows', () => {
    expect(chunkWindows(2000, 900, 12)).toEqual([
      { index: 0, start: 0, end: 900 },
      { index: 1, start: 900, end: 1800 },
      { index: 2, start: 1800, end: 2000 },
    ]);
    expect(chunkWindows(100, 900, 12)).toHaveLength(1);
    expect(chunkWindows(0, 900, 12)).toEqual([]);
    expect(chunkWindows(10_000, 100, 5)).toHaveLength(5);
  });

  it('offsets every timeline time inside a plan', () => {
    const plan = planWithOps([
      { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'media-1', start: 1, duration: 2 },
      { op: 'add_motion', templateId: 'lower-third', start: 2, duration: 3 },
      { op: 'move_clip', clipId: 'clip-1', start: 3 },
      { op: 'split_clip', clipId: 'clip-1', at: 1 },
      {
        op: 'add_captions',
        cues: [{ start: 1, end: 2, text: 'hi', words: [{ start: 1, end: 1.5, text: 'hi' }] }],
      },
    ]);
    const shifted = offsetPlan(plan, 10);
    expect(shifted.ops[0]).toMatchObject({ op: 'add_clip', start: 11 });
    expect(shifted.ops[1]).toMatchObject({ op: 'add_motion', start: 12 });
    expect(shifted.ops[2]).toMatchObject({ op: 'move_clip', start: 13 });
    expect(shifted.ops[3]).toMatchObject({ op: 'split_clip', at: 11 });
    const captions = shifted.ops[4];
    if (captions.op === 'add_captions') {
      expect(captions.cues[0].start).toBe(11);
      expect(captions.cues[0].words?.[0].start).toBe(11);
    }
    expect(planEndTime(plan)).toBe(5);
  });

  it('merges chunk plans sequentially and enforces caps', () => {
    const first = planWithOps([clipOp(0, 2)], 'first');
    const second = planWithOps([clipOp(0, 3)], 'second');
    const merged = mergeChunkPlans([first, second], { maxClips: 10, maxPlanOps: 20 });
    expect(merged.plan.ops).toHaveLength(2);
    expect(merged.plan.ops[0]).toMatchObject({ op: 'add_clip', start: 0 });
    expect(merged.plan.ops[1]).toMatchObject({ op: 'add_clip', start: 2 });
    expect(merged.plan.summary).toBe('first second');

    const capped = mergeChunkPlans([first, second], { maxClips: 1, maxPlanOps: 20 });
    expect(capped.plan.ops).toHaveLength(1);
    expect(capped.warnings.join(' ')).toContain('cap');
  });
});

describe('DefaultAgentRuntime.plan', () => {
  it('applies hard caps and passes them into the planner context', async () => {
    const planner = fakePlanner(() => makeResult(planWithOps(Array.from({ length: 5 }, () => clipOp()))));
    const runtime = makeRuntime(planner, { caps: { maxClips: 3 } });
    const result = await runtime.plan(makeContext());
    expect(planner.contexts[0].maxClips).toBe(3);
    expect(result.plan.ops).toHaveLength(3);
    expect(result.warnings.join(' ')).toContain('clip cap');
  });

  it('clamps an oversized requested clip cap and warns', async () => {
    const planner = fakePlanner(() => makeResult(planWithOps([clipOp()])));
    const runtime = makeRuntime(planner, { caps: { maxClips: 3 } });
    await runtime.plan(makeContext({ maxClips: 99 }));
    expect(planner.contexts[0].maxClips).toBe(3);
  });

  it('samples frames through the injected sampler and attaches them', async () => {
    const planner = fakePlanner(() => makeResult(planWithOps([clipOp()])));
    let sampledTimes: number[] = [];
    const runtime = makeRuntime(planner, {
      frameSampler: async (_project, times) => {
        sampledTimes = times;
        return times.slice(0, 2).map((time) => ({ time, image: { mimeType: 'image/jpeg', data: 'FRAME' } }));
      },
    });
    await runtime.plan(makeContext());
    expect(sampledTimes.length).toBe(DEFAULT_AGENT_CAPS.maxFrames);
    expect(planner.contexts[0].frames).toHaveLength(2);
  });

  it('continues without frames when sampling fails (honest warning)', async () => {
    const planner = fakePlanner(() => makeResult(planWithOps([clipOp()])));
    const runtime = makeRuntime(planner, {
      frameSampler: async () => {
        throw new Error('decode failed');
      },
    });
    const result = await runtime.plan(makeContext());
    expect(planner.contexts[0].frames).toBeUndefined();
    expect(result.warnings.join(' ')).toContain('Frame sampling failed');
  });

  it('chunks long auto-clips sources and merges the plans with offsets', async () => {
    const planner = fakePlanner(() => makeResult(planWithOps([clipOp(0, 2)])));
    const runtime = makeRuntime(planner, {
      caps: { chunkSeconds: 900, maxChunks: 5, maxClips: 10 },
    });
    const project = makeProject({
      media: [{ id: 'media-1', kind: 'video', name: 'Long', fileName: 'long.mp4', duration: 2000, importedAt: 1 }],
    });
    const result = await runtime.plan(
      makeContext({
        mode: 'auto-clips',
        project,
        mediaAnalysis: { shots: { shots: [], motion: [], duration: 2000 } },
        candidates: [
          { start: 100, duration: 2, score: 0.9, reason: 'loud' },
          { start: 1000, duration: 2, score: 0.8, reason: 'loud' },
          { start: 1900, duration: 2, score: 0.7, reason: 'loud' },
        ],
      }),
    );
    expect(planner.contexts).toHaveLength(3);
    expect(planner.contexts.map((ctx) => ctx.candidates?.length)).toEqual([1, 1, 1]);
    expect(result.plan.ops.map((op) => (op.op === 'add_clip' ? op.start : -1))).toEqual([0, 2, 4]);
    expect(result.warnings.join(' ')).toContain('planning in 3 windows');
  });
});

describe('DefaultAgentRuntime.chat', () => {
  function chatRuntime(adapters: Record<string, ProviderAdapter>, providers = [makeProvider({ id: 'p1', adapter: 'openai-compatible' })]): DefaultAgentRuntime {
    return new DefaultAgentRuntime({
      planner: fakePlanner(() => makeResult(planWithOps([clipOp()]))),
      store: fakeStore(providers),
      getAdapter: (id) => {
        const adapter = adapters[id];
        if (!adapter) throw new Error(`missing adapter ${id}`);
        return adapter;
      },
      getKey: async () => 'test-key-1234567890',
    });
  }

  it('streams chat text with the assistant system prompt', async () => {
    const adapter = createFakeAdapter('openai-compatible', { responses: ['Hello there'] });
    const runtime = chatRuntime({ 'openai-compatible': adapter });
    const chunks = await collectChunks(runtime.chat(FAKE_MESSAGES));
    expect(chunks.filter((chunk) => chunk.type === 'text').map((chunk) => (chunk.type === 'text' ? chunk.text : '')).join('')).toBe('Hello there');
    expect(chunks.at(-1)?.type).toBe('done');
    expect(adapter.calls[0].request.messages[0].role).toBe('system');
    expect(adapter.calls[0].request.messages[0].content).toContain('editing assistant');
  });

  it('fails over to the next provider before the first token', async () => {
    const failing = createFakeAdapter('gemini', {
      failWith: () => new Error('connection reset'),
    });
    const working = createFakeAdapter('anthropic', { responses: ['fallback answer'] });
    const providers = [
      makeProvider({ id: 'p1', order: 0, adapter: 'gemini', modelIds: ['m1'], taskRouting: { fast: 'm1' } }),
      makeProvider({ id: 'p2', order: 1, adapter: 'anthropic', modelIds: ['m2'], taskRouting: { fast: 'm2' } }),
    ];
    const runtime = chatRuntime({ gemini: failing, anthropic: working }, providers);
    const chunks = await collectChunks(runtime.chat(FAKE_MESSAGES));
    const text = chunks.filter((chunk) => chunk.type === 'text').map((chunk) => (chunk.type === 'text' ? chunk.text : '')).join('');
    expect(text).toBe('fallback answer');
  });

  it('returns a clear error chunk when no provider is configured', async () => {
    const runtime = new DefaultAgentRuntime({
      planner: fakePlanner(() => makeResult(planWithOps([]))),
      store: fakeStore([]),
      getAdapter: () => createFakeAdapter(),
      getKey: async () => null,
    });
    const chunks = await collectChunks(runtime.chat(FAKE_MESSAGES));
    expect(chunks).toHaveLength(1);
    expect(chunks[0].type).toBe('error');
    if (chunks[0].type === 'error') expect(chunks[0].error).toContain('No AI provider');
  });
});

describe('frame sampling times', () => {
  it('picks evenly spaced times inside the project', () => {
    const project = makeProject(); // 5s of clips
    expect(sampleTimesForProject(project, 4)).toEqual([0.625, 1.875, 3.125, 4.375]);
    expect(sampleTimesForProject(project, 1)).toEqual([2.5]);
    expect(sampleTimesForProject(project, 0)).toEqual([]);
    expect(sampleTimesForProject(makeProject({ clips: [] }), 4)).toEqual([]);
  });
});
