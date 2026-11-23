/**
 * Independent verification suite for the 4-stage Motion Reel Compiler
 * (DEEPSEEK_MASTER_PLAN PILLAR 5, task-54).
 *
 * This file is verifier-owned and deliberately adversarial: it re-derives the
 * orchestration contract from the outside (stage order, bounded self-repair with
 * the failing payload + diagnostics, DSL fallback, empty/garbage answers, the
 * unkeyed provider chain) instead of trusting the owner's own suite. The engine
 * pixel guarantees live in the sceneDsl/codeSdk integration suites.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiError } from '../errors';
import { getAdapter } from '../providers';
import { createProviderConfig } from '../catalog';
import { CUSTOM_SCENE_TEMPLATE_ID } from '../../core/types';
import {
  createAnyProviderCompletion,
  normaliseBeatSheet,
  runMotionCompiler,
  type MotionCompletion,
  type MotionCompilerDeps,
  type MotionFrameRenderer,
} from '../motionCompiler';
import type { ProviderConfig } from '../types';

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

/** Paints a background + moving content, so the validator counts it as visible. */
const paintingRenderer: MotionFrameRenderer = ({ ctx, localTime, width, height }) => {
  ctx.fillStyle = '#0f0e0d';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ff6a1a';
  ctx.fillRect(width * 0.1 + localTime * 10, height * 0.4, width * 0.25, height * 0.12);
  ctx.fillStyle = '#f3ede4';
  ctx.font = '48px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('verify', width / 2, height / 2);
};

/** Paints only a full-frame background: "blank" to the validator. */
const blankRenderer: MotionFrameRenderer = ({ ctx, width, height }) => {
  ctx.fillStyle = '#0f0e0d';
  ctx.fillRect(0, 0, width, height);
};

function beatSheetAnswer(titles: string[]): string {
  return JSON.stringify({
    title: 'Verifier Reel',
    logline: 'Independent verification reel.',
    palette: {
      bgPrimary: '#0f0e0d',
      bgSecondary: '#12100e',
      surface: '#1b1816',
      textPrimary: '#f3ede4',
      textMuted: '#a89e93',
      accent: '#ff6a1a',
      accentBright: '#f0a077',
    },
    typography: { display: 'Bricolage Grotesque', body: 'Bricolage Grotesque', mono: 'JetBrains Mono' },
    scenes: titles.map((title, index) => ({
      id: `s${index + 1}`,
      title,
      start: index * 3,
      duration: 3,
      visualHook: `${title} hook`,
      sceneArchetype: 'kinetic-hook',
    })),
  });
}

function themeAnswer(): string {
  return JSON.stringify({
    theme: {
      bgPrimary: '#0f0e0d',
      bgSecondary: '#12100e',
      surface: '#1b1816',
      border: '#2e2925',
      textPrimary: '#f3ede4',
      textMuted: '#a89e93',
      accent: '#ff6a1a',
      accentBright: '#f0a077',
    },
  });
}

function dslSceneAnswer(title: string): string {
  return JSON.stringify({
    version: 1,
    title,
    theme: {
      bgPrimary: '#0f0e0d',
      bgSecondary: '#12100e',
      surface: '#1b1816',
      border: '#2e2925',
      textPrimary: '#f3ede4',
      textMuted: '#a89e93',
      accent: '#ff6a1a',
      accentBright: '#f0a077',
    },
    layers: [
      { id: 'bg', kind: 'background', start: 0, duration: 3, props: { variant: 'linear' } },
      { id: 'text', kind: 'kineticText', start: 0.1, duration: 2.5, props: { text: title, size: 96 } },
    ],
  });
}

interface RecordedCall {
  system: string;
  user: string;
}

type Role = 'beat' | 'theme' | 'scene' | 'repair';

function roleOf(call: RecordedCall): Role {
  if (call.system.includes('director of a short')) return 'beat';
  if (call.system.includes('art director')) return 'theme';
  if (call.user.includes('failed automated verification')) return 'repair';
  return 'scene';
}

/** Scripted completion that records every request and dispatches by role. */
function scriptedCompletion(handlers: {
  beat: () => string;
  theme: () => string;
  scene: (call: RecordedCall, index: number) => string;
  repair?: (call: RecordedCall, index: number) => string;
}): { complete: MotionCompletion; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  let sceneIndex = 0;
  let repairIndex = 0;
  const complete: MotionCompletion = async (request) => {
    const call: RecordedCall = { system: request.system, user: request.user };
    calls.push(call);
    switch (roleOf(call)) {
      case 'beat':
        return handlers.beat();
      case 'theme':
        return handlers.theme();
      case 'repair': {
        const value = handlers.repair ? handlers.repair(call, repairIndex) : '';
        repairIndex += 1;
        return value;
      }
      default: {
        const value = handlers.scene(call, sceneIndex);
        sceneIndex += 1;
        return value;
      }
    }
  };
  return { complete, calls };
}

function roles(calls: RecordedCall[]): Role[] {
  return calls.map(roleOf);
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. four-stage happy path
// ---------------------------------------------------------------------------

describe('runMotionCompiler — 4-stage happy path (injected deps.complete)', () => {
  it('runs beat sheet -> theme -> scenes -> validator, in order, with ready-to-apply ops', async () => {
    const stages: string[] = [];
    const titles = ['Hook', 'Proof'];
    const { complete, calls } = scriptedCompletion({
      beat: () => beatSheetAnswer(titles),
      theme: () => themeAnswer(),
      scene: (_call, index) => dslSceneAnswer(titles[index] ?? `Scene ${index}`),
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('the compiler must not touch the network when complete is injected');
    });

    const result = await runMotionCompiler(
      { prompt: 'Independent launch reel', durationSec: 7, aspect: '16:9', engine: 'scene-dsl' },
      { complete, render: paintingRenderer, onProgress: (progress) => stages.push(progress.stage) },
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.scenes).toHaveLength(2);
    expect(result.ops).toHaveLength(2);
    expect(result.ops.map((op) => op.templateId)).toEqual([CUSTOM_SCENE_TEMPLATE_ID, CUSTOM_SCENE_TEMPLATE_ID]);
    expect(result.ops[0].start).toBe(0);
    expect(result.ops[1].start).toBeCloseTo(result.scenes[0].duration, 5);
    expect(result.scenes.every((scene) => scene.verified && scene.repairAttempts === 0 && !scene.fallback)).toBe(true);
    expect(result.fallbackScenes).toBe(0);

    // Stage order is observable and the stage roles were dispatched exactly once each.
    expect(stages[0]).toBe('beat-sheet');
    expect(stages).toContain('theme');
    expect(stages).toContain('scenes');
    expect(stages).toContain('validate');
    expect(stages[stages.length - 1]).toBe('done');
    expect(roles(calls).filter((role) => role === 'beat')).toHaveLength(1);
    expect(roles(calls).filter((role) => role === 'theme')).toHaveLength(1);
    expect(roles(calls).filter((role) => role === 'scene')).toHaveLength(2);
    expect(roles(calls).filter((role) => role === 'repair')).toHaveLength(0);
  });

  it('caps an oversized beat sheet at the documented scene limit', () => {
    const fifty = Array.from({ length: 50 }, (_, index) => `Scene ${index}`);
    const sheet = normaliseBeatSheet(JSON.parse(beatSheetAnswer(fifty)), {
      prompt: 'fifty scenes',
      durationSec: 120,
      aspect: '16:9',
    });
    expect(sheet).not.toBeNull();
    expect(sheet!.scenes.length).toBeLessThanOrEqual(7);
    expect(sheet!.scenes.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 2. bounded self-repair
// ---------------------------------------------------------------------------

describe('runMotionCompiler — self-repair', () => {
  it('sends exactly one repair turn with the failing payload + diagnostics, and the second answer replaces the scene', async () => {
    const { complete, calls } = scriptedCompletion({
      beat: () => beatSheetAnswer(['BROKEN-1', 'Fine']),
      theme: () => themeAnswer(),
      // Scene answers follow beat-sheet order: the first one is the broken scene.
      scene: (_call, index) => dslSceneAnswer(index === 0 ? 'BROKEN-1' : 'Fine'),
      repair: () => dslSceneAnswer('REPAIRED-1'),
    });
    // Only the first answer of the first scene renders blank.
    const render: MotionFrameRenderer = (input) => {
      if (input.instance.sceneSpec?.title === 'BROKEN-1') return;
      paintingRenderer(input);
    };

    const result = await runMotionCompiler(
      { prompt: 'repair me', durationSec: 7, aspect: '16:9', engine: 'scene-dsl' },
      { complete, render, maxRepairAttempts: 2 },
    );

    const repairCalls = calls.filter((call) => roleOf(call) === 'repair');
    expect(repairCalls).toHaveLength(1);
    const repairPrompt = repairCalls[0].user;
    expect(repairPrompt).toContain('Diagnostics:');
    expect(repairPrompt).toContain('painted nothing visible');
    expect(repairPrompt).toContain('The scene that failed:');
    expect(repairPrompt).toContain('BROKEN-1');

    const first = result.scenes[0];
    expect(first.title).toBe('REPAIRED-1');
    expect(first.verified).toBe(true);
    expect(first.repairAttempts).toBe(1);
    expect(first.fallback).toBe(false);
    // The untouched second scene never needed a repair turn.
    expect(result.scenes[1].repairAttempts).toBe(0);
    expect(result.fallbackScenes).toBe(0);
  });

  it('honours maxRepairAttempts = 0 and falls back instead of asking for a repair', async () => {
    const { complete, calls } = scriptedCompletion({
      beat: () => beatSheetAnswer(['BROKEN-2']),
      theme: () => themeAnswer(),
      scene: () => dslSceneAnswer('BROKEN-2'),
    });

    const result = await runMotionCompiler(
      { prompt: 'no repairs', durationSec: 4, aspect: '16:9', engine: 'scene-dsl' },
      { complete, render: blankRenderer, maxRepairAttempts: 0 },
    );

    expect(calls.filter((call) => roleOf(call) === 'repair')).toHaveLength(0);
    expect(result.scenes).toHaveLength(1);
    expect(result.scenes[0].fallback).toBe(true);
    expect(result.scenes[0].repairAttempts).toBe(0);
    expect(result.ops).toHaveLength(1);
    expect(result.ok).toBe(true);
  });

  it('clamps an oversized repair budget to the documented maximum of two', async () => {
    const { complete, calls } = scriptedCompletion({
      beat: () => beatSheetAnswer(['BROKEN-3']),
      theme: () => themeAnswer(),
      scene: () => dslSceneAnswer('BROKEN-3'),
      repair: () => dslSceneAnswer('STILL-BROKEN-3'),
    });

    const result = await runMotionCompiler(
      { prompt: 'clamp', durationSec: 4, aspect: '16:9', engine: 'scene-dsl' },
      { complete, render: blankRenderer, maxRepairAttempts: 99 },
    );

    expect(calls.filter((call) => roleOf(call) === 'repair')).toHaveLength(2);
    expect(result.scenes[0].repairAttempts).toBe(2);
    expect(result.scenes[0].fallback).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 3. DSL fallback when repair keeps failing
// ---------------------------------------------------------------------------

describe('runMotionCompiler — deterministic DSL fallback', () => {
  it('replaces an unrepairable scene with a verified-capable Scene-DSL scene and still returns ops', async () => {
    const { complete, calls } = scriptedCompletion({
      beat: () => beatSheetAnswer(['Hopeless']),
      theme: () => themeAnswer(),
      scene: () => dslSceneAnswer('Hopeless'),
      repair: () => dslSceneAnswer('Hopeless again'),
    });

    const result = await runMotionCompiler(
      { prompt: 'hopeless', durationSec: 4, aspect: '9:16', engine: 'scene-dsl' },
      { complete, render: blankRenderer, maxRepairAttempts: 2 },
    );

    expect(result.ok).toBe(true);
    expect(result.scenes).toHaveLength(1);
    const scene = result.scenes[0];
    expect(scene.fallback).toBe(true);
    expect(scene.engine).toBe('scene-dsl');
    expect(scene.repairAttempts).toBe(2);
    expect(scene.sceneSpec).toBeDefined();
    expect(scene.sceneSpec!.layers.length).toBeGreaterThan(1);
    expect(result.ops).toHaveLength(1);
    expect(result.warnings.some((warning) => warning.includes('Scene-DSL fallback'))).toBe(true);
    expect(calls.filter((call) => roleOf(call) === 'repair')).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// 4. empty / garbage input robustness
// ---------------------------------------------------------------------------

describe('runMotionCompiler — empty and garbage answers never dead-end', () => {
  it('degrades an empty prompt to the local director with a warning instead of hanging or throwing', async () => {
    const { complete } = scriptedCompletion({
      beat: () => '',
      theme: () => '',
      scene: () => '',
    });

    const result = await runMotionCompiler(
      { prompt: '   ', durationSec: 12, aspect: '9:16' },
      { complete, render: paintingRenderer },
    );

    expect(result.ok).toBe(true);
    expect(result.warnings.some((warning) => warning.includes('The prompt was empty'))).toBe(true);
    expect(result.scenes.length).toBeGreaterThanOrEqual(3);
    expect(result.ops).toHaveLength(result.scenes.length);
    expect(result.fallbackScenes).toBe(result.scenes.length);
    expect(result.providerSummary).toBe('local director');
  });

  it('survives non-JSON, empty-object and array answers from every stage', async () => {
    for (const answer of ['not json at all', '{}', '[]', '{"unexpected":true}', '```json\n{"broken"']) {
      const { complete } = scriptedCompletion({
        beat: () => answer,
        theme: () => answer,
        scene: () => answer,
        repair: () => answer,
      });
      const result = await runMotionCompiler(
        { prompt: `garbage ${answer.length}`, durationSec: 9, aspect: '16:9', engine: 'scene-dsl' },
        { complete, render: paintingRenderer, maxRepairAttempts: 1 },
      );
      expect(result.ok).toBe(true);
      expect(result.scenes.length).toBeGreaterThan(0);
      expect(result.ops).toHaveLength(result.scenes.length);
      expect(result.ops.every((op) => op.templateId === CUSTOM_SCENE_TEMPLATE_ID)).toBe(true);
    }
  });

  it('does not break when the progress sink throws', async () => {
    const { complete } = scriptedCompletion({
      beat: () => beatSheetAnswer(['A', 'B']),
      theme: () => themeAnswer(),
      scene: () => dslSceneAnswer('A'),
    });

    const result = await runMotionCompiler(
      { prompt: 'sink throws', durationSec: 6, aspect: '16:9', engine: 'scene-dsl' },
      {
        complete,
        render: paintingRenderer,
        onProgress: () => {
          throw new Error('sink exploded');
        },
      },
    );

    expect(result.ok).toBe(true);
    expect(result.ops.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 5. unkeyed provider chain
// ---------------------------------------------------------------------------

describe('createAnyProviderCompletion — unkeyed chains degrade, never raw-throw', () => {
  const deps = { getAdapter, getKey: async () => null };

  it('throws a typed AiError(config) when no provider is configured at all', async () => {
    const completion = createAnyProviderCompletion({ providers: () => [], ...deps });
    const error = await completion({ system: 's', user: 'u' }).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).kind).toBe('config');
    expect((error as AiError).userMessage).toContain('Settings');
  });

  it('skips an enabled but unkeyed provider and reports it as a typed AiError(server)', async () => {
    const gemini: ProviderConfig = createProviderConfig('gemini', { id: 'gemini', enabled: true });
    const completion = createAnyProviderCompletion({ providers: () => [gemini], ...deps });
    const error = await completion({ system: 's', user: 'u' }).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).kind).toBe('server');
    expect((error as AiError).userMessage).toContain('no API key saved');
  });

  it('lets runMotionCompiler degrade to the local director with an unkeyed chain (no raw error escapes)', async () => {
    const gemini: ProviderConfig = createProviderConfig('gemini', { id: 'gemini', enabled: true });
    const completion = createAnyProviderCompletion({ providers: () => [gemini], ...deps });
    const depsForRun: MotionCompilerDeps = { complete: completion, render: paintingRenderer };

    const result = await runMotionCompiler(
      { prompt: 'unkeyed chain', durationSec: 10, aspect: '16:9' },
      depsForRun,
    );

    expect(result.ok).toBe(true);
    expect(result.scenes.length).toBeGreaterThanOrEqual(3);
    expect(result.ops).toHaveLength(result.scenes.length);
    expect(result.fallbackScenes).toBe(result.scenes.length);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 6. abort is the one thing that must propagate
// ---------------------------------------------------------------------------

describe('runMotionCompiler — abort', () => {
  it('rejects with AiError(aborted) when the signal trips mid-run instead of degrading', async () => {
    const controller = new AbortController();
    const calls: Role[] = [];
    const complete: MotionCompletion = async (request) => {
      const call: RecordedCall = { system: request.system, user: request.user };
      calls.push(roleOf(call));
      if (roleOf(call) === 'beat') {
        controller.abort();
        return beatSheetAnswer(['A', 'B']);
      }
      return roleOf(call) === 'theme' ? themeAnswer() : dslSceneAnswer('A');
    };

    const error = await runMotionCompiler(
      { prompt: 'abort me', durationSec: 6, aspect: '16:9', engine: 'scene-dsl', signal: controller.signal },
      { complete, render: paintingRenderer },
    ).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).kind).toBe('aborted');
    expect(calls).toContain('beat');
  });
});
