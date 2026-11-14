/**
 * AutoCut engine tests.
 *
 * Everything here runs with injected fakes: no DOM, no network, no store. The
 * point is to prove three things:
 *   1. instruction parsing is right for realistic phrasing,
 *   2. the dossier respects its token budget and is deterministic,
 *   3. the pipeline is honest — no provider, empty plan and garbage all fail
 *      with an actionable message instead of inventing an edit.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  buildAutoCutPrompt,
  compressAnalysis,
  estimatePlanDuration,
  parseDuration,
  parseInstruction,
  planHasOps,
  runAutoCut,
} from '../autocut';
import type { AutoCutAnalysis, AutoCutRuntime, AutoCutSource } from '../autocut';
import type { EditPlan, Project } from '../../core/types';

const source: AutoCutSource = { assetId: 'med_source', name: 'long_interview.mp4', duration: 2_400 };

/** Minimal project: one video track, one media asset. */
const project = {
  id: 'prj_test',
  name: 'Test',
  version: 1,
  settings: { width: 1920, height: 1080, fps: 30, aspect: '16:9' },
  media: [{ id: 'med_source' }],
  tracks: [{ id: 'trk_video', kind: 'video', name: 'Video', clips: [] }],
  clips: [],
  markers: [],
  createdAt: 0,
  updatedAt: 0,
} as unknown as Project;

function fakeAnalysis(overrides: Partial<AutoCutAnalysis> = {}): AutoCutAnalysis {
  const shots: number[] = [];
  for (let t = 0; t < 600; t += 4) shots.push(t);
  const transcript = Array.from({ length: 300 }, (_, index) => ({
    start: index * 8,
    end: index * 8 + 6,
    text: `Spoken sentence number ${index} about the topic at hand.`,
  }));
  return {
    duration: source.duration,
    shots,
    transcript,
    audioEvents: [
      { time: 12, kind: 'silence', strength: 0.1 },
      { time: 40, kind: 'peak', strength: 0.8 },
    ],
    moments: [
      { start: 120, duration: 14, score: 0.92, reason: 'strong opening' },
      { start: 640, duration: 9, score: 0.81, reason: 'clear explanation' },
    ],
    warnings: [],
    ...overrides,
  };
}

function fakePlan(): EditPlan {
  return {
    planVersion: 1,
    summary: 'A tight 60s cut of the strongest explanations.',
    ops: [
      {
        op: 'add_clip',
        trackId: 'trk_video',
        kind: 'video',
        mediaId: 'med_source',
        start: 0,
        duration: 30,
        in: 120,
        out: 150,
      },
      {
        op: 'add_clip',
        trackId: 'trk_video',
        kind: 'video',
        mediaId: 'med_source',
        start: 30,
        duration: 30,
        in: 640,
        out: 670,
      },
    ],
  } as unknown as EditPlan;
}

function runtime(overrides: Partial<AutoCutRuntime> = {}): AutoCutRuntime {
  return {
    analyse: vi.fn(async () => fakeAnalysis()),
    plan: vi.fn(async () => ({ plan: fakePlan(), providerId: 'gemini', model: 'gemini-2.5-flash', warnings: [] })),
    hasProvider: vi.fn(async () => true),
    ...overrides,
  };
}

describe('parseDuration', () => {
  const table: [string, number | undefined][] = [
    ['cut me a 60s reel of the best parts', 60],
    ['make a 90 second teaser', 90],
    ['keep it under 2 minutes', 120],
    ['about one minute please', 60],
    ['a thirty-second highlight', 30],
    ['make it 1.5 minutes', 90],
    ['trim to 1:30', 90],
    ['two minutes max', 120],
    ['just give me the best bits', undefined],
    ['remove every silence', undefined],
  ];
  it.each(table)('%s -> %s', (instruction, expected) => {
    expect(parseDuration(instruction)).toBe(expected);
  });
});

describe('parseInstruction', () => {
  it('detects style, aspect and captions', () => {
    const result = parseInstruction('a punchy vertical 45s reel with captions');
    expect(result.targetDurationSec).toBe(45);
    expect(result.style).toBe('punchy');
    expect(result.aspect).toBe('9:16');
    expect(result.captions).toBe(true);
  });

  it('honours explicit "no captions"', () => {
    expect(parseInstruction('a cinematic 60s cut with no captions').captions).toBe(false);
  });

  it('lets explicit request fields win over the text', () => {
    const result = parseInstruction('a 60s reel', { targetDurationSec: 30, captions: true });
    expect(result.targetDurationSec).toBe(30);
    expect(result.captions).toBe(true);
  });

  it('stays usable when nothing is recognised', () => {
    const result = parseInstruction('do something good with this');
    expect(result.targetDurationSec).toBeUndefined();
    expect(result.style).toBe('unknown');
    expect(result.captions).toBe(false);
  });
});

describe('compressAnalysis', () => {
  it('respects the token budget', () => {
    const constraints = parseInstruction('60s reel');
    const dossier = compressAnalysis(fakeAnalysis(), constraints, source.name, { tokenBudget: 2000 });
    expect(dossier.length).toBeLessThanOrEqual(2000 * 4 + 40);
    expect(dossier).toContain('SOURCE:');
    expect(dossier).toContain('CANDIDATE MOMENTS');
  });

  it('is deterministic', () => {
    const constraints = parseInstruction('60s reel');
    const a = compressAnalysis(fakeAnalysis(), constraints, source.name, { tokenBudget: 3000 });
    const b = compressAnalysis(fakeAnalysis(), constraints, source.name, { tokenBudget: 3000 });
    expect(a).toBe(b);
  });

  it('records missing layers instead of failing', () => {
    const constraints = parseInstruction('60s reel');
    const dossier = compressAnalysis(
      fakeAnalysis({ transcript: undefined, warnings: ['No transcription provider configured.'] }),
      constraints,
      source.name,
    );
    expect(dossier).toContain('TRANSCRIPT: unavailable');
    expect(dossier).toContain('LIMITS:');
  });
});

describe('buildAutoCutPrompt', () => {
  it('carries the instruction, constraints and track ids', () => {
    const constraints = parseInstruction('cut me a 60s reel of the best parts');
    const prompt = buildAutoCutPrompt('cut me a 60s reel of the best parts', 'DOSSIER BODY', constraints, project);
    expect(prompt).toContain('cut me a 60s reel of the best parts');
    expect(prompt).toContain('DOSSIER BODY');
    expect(prompt).toContain('trk_video');
    expect(prompt).toContain('single JSON object only');
  });
});

describe('runAutoCut', () => {
  it('returns a validated plan and the estimated duration', async () => {
    const result = await runAutoCut({ instruction: 'cut me a 60s reel of the best parts' }, project, source, runtime());
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');
    expect(result.plan.ops).toHaveLength(2);
    expect(result.estimatedOutputSec).toBe(60);
    expect(result.usedProvider).toBe('gemini');
    expect(result.constraints.targetDurationSec).toBe(60);
  });

  it('reports only real stages to the UI', async () => {
    const stages: string[] = [];
    await runAutoCut(
      { instruction: 'a 45s punchy reel' },
      project,
      source,
      runtime({ onProgress: (event) => stages.push(event.stage) }),
    );
    expect(stages).toContain('analysing');
    expect(stages).toContain('thinking');
    expect(stages[stages.length - 1]).toBe('done');
  });

  it('fails honestly with no provider and does not call the model', async () => {
    const plan = vi.fn();
    const result = await runAutoCut(
      { instruction: 'cut me a 60s reel' },
      project,
      source,
      runtime({ hasProvider: vi.fn(async () => false), plan }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.kind).toBe('no-provider');
    expect(result.action?.target).toBe('settings-providers');
    expect(plan).not.toHaveBeenCalled();
  });

  it('treats an empty plan as a failure, never a success', async () => {
    const empty: EditPlan = { planVersion: 1, summary: 'nothing', ops: [] } as EditPlan;
    const result = await runAutoCut(
      { instruction: 'cut me a 60s reel' },
      project,
      source,
      runtime({ plan: vi.fn(async () => ({ plan: empty, providerId: 'gemini', model: 'x', warnings: [] })) }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.kind).toBe('invalid-plan');
  });

  it('surfaces clarifying questions instead of cutting blindly', async () => {
    const asking: EditPlan = {
      planVersion: 1,
      summary: 'need more',
      questions: ['Which of the two speakers should lead the cut?'],
      ops: [],
    } as EditPlan;
    const result = await runAutoCut(
      { instruction: 'cut the good parts' },
      project,
      source,
      runtime({ plan: vi.fn(async () => ({ plan: asking, providerId: 'gemini', model: 'x', warnings: [] })) }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.message).toContain('Which of the two speakers');
  });

  it('turns a planner exception into a structured failure', async () => {
    const result = await runAutoCut(
      { instruction: 'cut me a 60s reel' },
      project,
      source,
      runtime({ plan: vi.fn(async () => Promise.reject(new Error('rate limited'))) }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.kind).toBe('provider-error');
    expect(result.detail).toContain('rate limited');
    // A provider failure is fixable in Settings, so the failure must carry
    // a route there instead of only offering "try again".
    expect(result.action?.target).toBe('settings-providers');
  });

  it('works without a transcript', async () => {
    const result = await runAutoCut(
      { instruction: 'a 30s cinematic montage' },
      project,
      source,
      runtime({ analyse: vi.fn(async () => fakeAnalysis({ transcript: undefined })) }),
    );
    expect(result.ok).toBe(true);
  });

  it('warns when the plan misses the target length badly', async () => {
    const long = fakePlan();
    const result = await runAutoCut(
      { instruction: 'a 20s reel' },
      project,
      source,
      runtime({ plan: vi.fn(async () => ({ plan: long, providerId: 'gemini', model: 'x', warnings: [] })) }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');
    expect(result.warnings.some((warning) => /against a 20s target/.test(warning))).toBe(true);
  });

  it('cancels cleanly', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await runAutoCut(
      { instruction: 'cut me a 60s reel' },
      project,
      source,
      runtime({ signal: controller.signal }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.kind).toBe('aborted');
  });
});

describe('helpers', () => {
  it('estimatePlanDuration only counts clips', () => {
    expect(estimatePlanDuration(fakePlan())).toBe(60);
  });
  it('planHasOps rejects empty plans', () => {
    expect(planHasOps({ planVersion: 1, summary: '', ops: [] } as EditPlan)).toBe(false);
    expect(planHasOps(fakePlan())).toBe(true);
  });
});