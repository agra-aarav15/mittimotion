import { describe, expect, it, vi } from 'vitest';
import { runAutoCut, snapBoundaries, snapPlanClipBoundaries } from '../autocut';
import type { AutoCutAnalysis, AutoCutRuntime, AutoCutSource } from '../autocut';
import { DefaultAgentRuntime } from '../agent';
import type { AgentConfig } from '../agent';
import type { PlanContext, PlanResult, TranscriptionSegment } from '../types';
import type { EditPlan, Project } from '../../core/types';
import type { Planner } from '../planner';
import { createFakeAdapter, fakeStore, makeContext, makeProject, makeProvider } from './testUtils';

/**
 * Five short spoken sentences. Numbers are chosen so a mid-sentence cut at 2.4s
 * has a sentence start at 2.2s and a sentence end at 7.2s within reach.
 */
const WORD_TIMINGS: { start: number; end: number; text: string }[] = [
  { start: 0.0, end: 0.5, text: 'First.' },
  { start: 2.2, end: 2.6, text: 'we' },
  { start: 2.6, end: 3.0, text: 'walk' },
  { start: 3.0, end: 4.2, text: 'together' },
  { start: 4.2, end: 4.4, text: '.' },
  { start: 4.4, end: 5.0, text: 'until' },
  { start: 5.0, end: 5.2, text: 'the' },
  { start: 5.2, end: 5.8, text: 'light' },
  { start: 5.8, end: 6.2, text: 'goes.' },
  { start: 6.2, end: 6.6, text: 'then' },
  { start: 6.6, end: 6.8, text: 'we' },
  { start: 6.8, end: 7.2, text: 'stop.' },
  { start: 7.2, end: 7.6, text: 'and' },
  { start: 7.6, end: 8.0, text: 'wait.' },
];

const WITH_WORDS: TranscriptionSegment[] = [
  { start: 0, end: 8, text: 'First. we walk together. until the light goes. then we stop. and wait.', words: WORD_TIMINGS },
];

const WITHOUT_WORDS: TranscriptionSegment[] = [
  { start: 0, end: 8, text: 'First. we walk together. until the light goes. then we stop. and wait.' },
];

function clipOp(patch: Partial<Extract<EditPlan['ops'][number], { op: 'add_clip' }>> = {}): EditPlan['ops'][number] {
  return {
    op: 'add_clip',
    trackId: 'video',
    kind: 'video',
    mediaId: 'media-1',
    start: 0,
    duration: 4.4,
    in: 2.4,
    ...patch,
  };
}

function planWith(ops: EditPlan['ops']): EditPlan {
  return { planVersion: 1, summary: 'plan', ops };
}

function firstClip(plan: EditPlan): Extract<EditPlan['ops'][number], { op: 'add_clip' }> {
  const op = plan.ops[0];
  if (!op || op.op !== 'add_clip') throw new Error('expected an add_clip op');
  return op;
}

describe('snapPlanClipBoundaries', () => {
  it('moves a mid-sentence clip onto the spoken sentence edges', () => {
    const plan = planWith([clipOp()]);
    const result = snapPlanClipBoundaries(plan, WITH_WORDS, { sourceDuration: 60 });

    expect(result.snappedCount).toBe(1);
    const clip = firstClip(result.plan);
    // Sentence starts at 2.2s; the 300ms pad lands the in-point at 1.9s.
    expect(clip.in).toBe(1.9);
    // End extends to the sentence end at 7.2s plus the pad, so the window is 5.6s.
    expect(clip.duration).toBe(5.6);
    // Timeline start is the model's business; snapping only moves source edges.
    expect(clip.start).toBe(0);
  });

  it('is a no-op object-for-object without word timings', () => {
    const plan = planWith([clipOp()]);
    const result = snapPlanClipBoundaries(plan, WITHOUT_WORDS);
    expect(result.plan).toBe(plan);
    expect(result.snappedCount).toBe(0);
  });

  it('is a no-op when the analysis is missing altogether', () => {
    const plan = planWith([clipOp()]);
    expect(snapPlanClipBoundaries(plan, undefined).plan).toBe(plan);
  });

  it('can be switched off without touching the call sites', () => {
    const plan = planWith([clipOp()]);
    const result = snapPlanClipBoundaries(plan, WITH_WORDS, { enabled: false });
    expect(result.plan).toBe(plan);
    expect(result.snappedCount).toBe(0);
  });

  it('keeps the model cut when word timings disagree by more than the snap window', () => {
    // Words only cover 0-8s; a clip at 40s has no sentence to land on.
    const plan = planWith([clipOp({ in: 40, duration: 5 })]);
    const result = snapPlanClipBoundaries(plan, WITH_WORDS);
    expect(result.plan).toBe(plan);
    expect(result.snappedCount).toBe(0);
  });

  it('never shrinks a clip below the 5s minimum', () => {
    const plan = planWith([clipOp({ in: 2.4, duration: 2.5 })]);
    const result = snapPlanClipBoundaries(plan, WITH_WORDS, { sourceDuration: 60 });
    const clip = firstClip(result.plan);
    expect(result.snappedCount).toBe(1);
    expect(clip.duration).toBe(5);
    expect(clip.in).toBe(1.9);
  });

  it('leaves non-clip ops and clips without a source in-point alone', () => {
    const captionOp: EditPlan['ops'][number] = {
      op: 'add_captions',
      cues: [{ start: 0, end: 2, text: 'hi' }],
    };
    const textClip: EditPlan['ops'][number] = {
      op: 'add_clip',
      trackId: 'overlay',
      kind: 'text',
      start: 0,
      duration: 3,
    };
    const result = snapPlanClipBoundaries(planWith([captionOp, textClip]), WITH_WORDS);
    expect(result.plan.ops[0]).toBe(captionOp);
    expect(result.plan.ops[1]).toBe(textClip);
    expect(result.snappedCount).toBe(0);
  });

  it('scales the source span by the clip speed', () => {
    // At 2x speed a 2.2s timeline clip covers 4.4 source seconds: 2.4 -> 6.8.
    const plan = planWith([clipOp({ duration: 2.2, speed: 2 })]);
    const result = snapPlanClipBoundaries(plan, WITH_WORDS, { sourceDuration: 60 });
    const clip = firstClip(result.plan);
    expect(result.snappedCount).toBe(1);
    expect(clip.in).toBe(1.9);
    expect(clip.duration).toBe(2.8); // 5.6 source seconds at 2x
  });

  it('agrees with the snapper it delegates to', () => {
    const span = snapBoundaries({ start: 2.4, end: 6.8, transcript: WITH_WORDS, sourceDuration: 60 });
    const clip = firstClip(snapPlanClipBoundaries(planWith([clipOp()]), WITH_WORDS, { sourceDuration: 60 }).plan);
    expect(clip.in).toBe(span.start);
    expect(clip.duration).toBe(span.duration);
  });
});

describe('Auto Clips pipeline (runAutoCut)', () => {
  const source: AutoCutSource = { assetId: 'med_source', name: 'source.mp4', duration: 60 };

  const project = {
    id: 'prj_test',
    name: 'Test',
    settings: { width: 1920, height: 1080, fps: 30 },
    media: [{ id: 'med_source' }],
    tracks: [{ id: 'trk_video', kind: 'video', name: 'Video', clips: [] }],
    clips: [],
    markers: [],
    createdAt: 0,
    updatedAt: 0,
  } as unknown as Project;

  const analysis = (transcript: TranscriptionSegment[] | undefined): AutoCutAnalysis => ({
    duration: source.duration,
    ...(transcript ? { transcript } : {}),
    shots: [],
    audioEvents: [],
    moments: [{ start: 2.4, duration: 4.4, score: 72, reason: 'strong opening' }],
    warnings: [],
  });

  const plannedPlan = (): EditPlan => ({
    planVersion: 1,
    summary: 'A tight cut.',
    ops: [
      {
        op: 'add_clip',
        trackId: 'trk_video',
        kind: 'video',
        mediaId: 'med_source',
        start: 0,
        duration: 4.4,
        in: 2.4,
      },
    ],
  } as unknown as EditPlan);

  function runtimeFor(transcript: TranscriptionSegment[] | undefined): AutoCutRuntime {
    return {
      analyse: vi.fn(async () => analysis(transcript)),
      plan: vi.fn(async () => ({ plan: plannedPlan(), providerId: 'gemini', model: 'gemini-2.5-flash', warnings: [] })),
      hasProvider: vi.fn(async () => true),
    };
  }

  it('returns clips that start and end on spoken sentences', async () => {
    const result = await runAutoCut({ instruction: 'cut me a 30s reel of the good parts' }, project, source, runtimeFor(WITH_WORDS));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');

    const clip = firstClip(result.plan);
    expect(clip.in).toBe(1.9);
    expect(clip.duration).toBe(5.6);
    expect(result.estimatedOutputSec).toBe(5.6);
    expect(result.warnings.some((warning) => /Aligned 1 clip to spoken sentence boundaries/.test(warning))).toBe(true);
  });

  it('returns the model plan untouched when the analysis has no word timings', async () => {
    const result = await runAutoCut({ instruction: 'cut me a 30s reel' }, project, source, runtimeFor(WITHOUT_WORDS));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');

    const clip = firstClip(result.plan);
    expect(clip.in).toBe(2.4);
    expect(clip.duration).toBe(4.4);
    expect(result.estimatedOutputSec).toBe(4.4);
    expect(result.warnings.join(' ')).not.toContain('sentence boundaries');
  });
});

describe('DefaultAgentRuntime apply path', () => {
  function makeResult(plan: EditPlan): PlanResult {
    return { plan, providerId: 'p1', model: 'test-model', warnings: [] };
  }

  function fakePlanner(plan: EditPlan): Planner {
    return { plan: async (_ctx: PlanContext) => makeResult(plan) };
  }

  function runtime(overrides: Partial<AgentConfig> = {}): DefaultAgentRuntime {
    return new DefaultAgentRuntime({
      planner: fakePlanner(planWith([clipOp()])),
      store: fakeStore([makeProvider({ id: 'p1' })]),
      getAdapter: () => createFakeAdapter(),
      getKey: async () => 'test-key-1234567890',
      caps: { maxClips: 10 },
      ...overrides,
    });
  }

  function autoClipsContext(transcript: TranscriptionSegment[] | undefined): PlanContext {
    return makeContext({
      mode: 'auto-clips',
      mediaAnalysis: { transcript },
    });
  }

  it('snaps auto-clip in-points when the context carries word timings', async () => {
    const result = await runtime().plan(autoClipsContext(WITH_WORDS));
    const clip = firstClip(result.plan);
    expect(clip.in).toBe(1.9);
    expect(clip.duration).toBe(5.6);
  });

  it('leaves the plan untouched without word timings', async () => {
    const result = await runtime().plan(autoClipsContext(WITHOUT_WORDS));
    const clip = firstClip(result.plan);
    expect(clip.in).toBe(2.4);
    expect(clip.duration).toBe(4.4);
  });

  it('honours snapClipBoundaries: false', async () => {
    const result = await runtime({ snapClipBoundaries: false }).plan(autoClipsContext(WITH_WORDS));
    const clip = firstClip(result.plan);
    expect(clip.in).toBe(2.4);
    expect(clip.duration).toBe(4.4);
  });

  it('only snaps auto-clips plans; other modes keep the model numbers', async () => {
    const result = await runtime().plan({ ...autoClipsContext(WITH_WORDS), mode: 'auto-edit' });
    const clip = firstClip(result.plan);
    expect(clip.in).toBe(2.4);
    expect(clip.duration).toBe(4.4);
  });

  it('snaps chunked auto-clips plans after the chunks are merged', async () => {
    const longProject = makeProject({
      media: [{ id: 'media-1', kind: 'video', name: 'Long', fileName: 'long.mp4', duration: 2000, importedAt: 1 }],
    });
    const chunkContext: PlanContext = makeContext({
      mode: 'auto-clips',
      project: longProject,
      mediaAnalysis: {
        transcript: WITH_WORDS,
        shots: { shots: [], motion: [], duration: 2000 },
      },
      candidates: [
        { start: 2.4, duration: 4.4, score: 0.9, reason: 'loud' },
        { start: 1000, duration: 4.4, score: 0.8, reason: 'loud' },
      ],
    });
    const result = await runtime({ caps: { chunkSeconds: 900, maxChunks: 5, maxClips: 10 } }).plan(chunkContext);
    // Both chunked clips are the same model numbers; the merged plan gets snapped once.
    const clips = result.plan.ops.filter((op) => op.op === 'add_clip');
    expect(clips).toHaveLength(2);
    for (const clip of clips) {
      if (clip.op !== 'add_clip') continue;
      expect(clip.in).toBe(1.9);
      expect(clip.duration).toBe(5.6);
    }
  });
});