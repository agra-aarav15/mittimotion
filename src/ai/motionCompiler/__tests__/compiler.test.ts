/**
 * Compiler pipeline tests (Lead-owned).
 *
 * These cover the orchestration contract itself: staging, progress reporting,
 * the bounded self-repair loop, the deterministic fallback, and the hard rule
 * that a provider failure degrades instead of throwing. The engine-level
 * rendering guarantees live in the sceneDsl/codeSdk suites, and the
 * end-to-end-through-Compositor checks live in the verifier's integration suite.
 *
 * The frame renderer is injected here so these tests do not depend on the
 * template registry being populated; production uses MotionDrawer.
 */
import { describe, expect, it, vi } from 'vitest';
import { AiError } from '../../errors';
import { runMotionCompiler } from '../index';
import { normaliseBeatSheet } from '../beatPlanner';
import { createRecordingContext, recordFrame } from '../recordingCanvas';
import { runValidationWithRepair, summariseIssues, validateMotionInstance } from '../validator';
import { synthesiseSceneSpec } from '../fallbackScenes';
import type { MotionCompletion, MotionFrameRenderer } from '../types';
import { CUSTOM_SCENE_TEMPLATE_ID } from '../../../core/types';

/** A renderer that paints a real background plus moving content. */
const paintingRenderer: MotionFrameRenderer = ({ ctx, localTime, width, height }) => {
  ctx.fillStyle = '#0f0e0d';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ff6a1a';
  ctx.fillRect(width * 0.1 + localTime * 12, height * 0.4, width * 0.2, height * 0.1);
  ctx.fillStyle = '#f3ede4';
  ctx.font = '48px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MittiMotion', width / 2, height / 2);
};

/** A renderer that only paints its background: "blank" to the validator. */
const backgroundOnlyRenderer: MotionFrameRenderer = ({ ctx, width, height }) => {
  ctx.fillStyle = '#0f0e0d';
  ctx.fillRect(0, 0, width, height);
};

function beatSheetAnswer(): string {
  return JSON.stringify({
    title: 'Launch Reel',
    logline: 'A confident launch.',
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
    scenes: [
      { id: 's1', title: 'Hook', start: 0, duration: 3, visualHook: 'Kinetic headline', sceneArchetype: 'kinetic-hook' },
      { id: 's2', title: 'Proof', start: 3, duration: 4, visualHook: 'Bento metrics', sceneArchetype: 'product-bento' },
    ],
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
    theme: { bgPrimary: '#0f0e0d', bgSecondary: '#12100e', surface: '#1b1816', border: '#2e2925', textPrimary: '#f3ede4', textMuted: '#a89e93', accent: '#ff6a1a', accentBright: '#f0a077' },
    layers: [
      { id: 'bg', kind: 'background', start: 0, duration: 3, props: { variant: 'linear' } },
      { id: 'text', kind: 'kineticText', start: 0.1, duration: 2.5, props: { text: title, size: 96 } },
    ],
  });
}

describe('runMotionCompiler — happy path', () => {
  it('runs all four stages and returns sequential, ready-to-apply ops', async () => {
    const stages: string[] = [];
    const answers = [beatSheetAnswer(), themeAnswer(), dslSceneAnswer('Hook'), dslSceneAnswer('Proof')];
    let index = 0;
    const complete: MotionCompletion = async () => answers[Math.min(index++, answers.length - 1)];

    const result = await runMotionCompiler(
      { prompt: 'Launch our SaaS', durationSec: 7, aspect: '16:9', engine: 'scene-dsl' },
      {
        complete,
        render: paintingRenderer,
        onProgress: (progress) => stages.push(progress.stage),
      },
    );

    expect(result.ok).toBe(true);
    expect(result.scenes).toHaveLength(2);
    expect(result.ops).toHaveLength(2);
    expect(result.ops[0].start).toBe(0);
    expect(result.ops[1].start).toBeCloseTo(result.scenes[0].duration, 5);
    expect(result.ops.every((op) => op.templateId === CUSTOM_SCENE_TEMPLATE_ID)).toBe(true);
    expect(result.fallbackScenes).toBe(0);
    // Every scene is verified and none needed a repair turn.
    expect(result.scenes.every((scene) => scene.verified)).toBe(true);
    expect(result.scenes.every((scene) => scene.repairAttempts === 0)).toBe(true);
    // Progress reports the documented stage order.
    expect(stages).toContain('beat-sheet');
    expect(stages).toContain('theme');
    expect(stages).toContain('scenes');
    expect(stages).toContain('validate');
    expect(stages[stages.length - 1]).toBe('done');
  });

  it('repairs a scene that fails frame verification using only that scene + diagnostics', async () => {
    const prompts: string[] = [];
    let sceneCalls = 0;
    const complete: MotionCompletion = async (request) => {
      prompts.push(request.user);
      if (prompts.length === 1) return beatSheetAnswer();
      if (prompts.length === 2) return themeAnswer();
      sceneCalls += 1;
      if (sceneCalls === 1) return dslSceneAnswer('Hook'); // first attempt
      if (sceneCalls === 2) return dslSceneAnswer('Hook repaired');
      return dslSceneAnswer('Proof');
    };

    let renderCalls = 0;
    const render: MotionFrameRenderer = (input) => {
      renderCalls += 1;
      // The first scene's first attempt renders blank; everything after paints.
      if (renderCalls <= 5 && input.instance.sceneSpec?.title === 'Hook') return;
      paintingRenderer(input);
    };

    const result = await runMotionCompiler(
      { prompt: 'Launch', durationSec: 7, aspect: '16:9', engine: 'scene-dsl' },
      { complete, render, maxRepairAttempts: 2 },
    );

    expect(result.scenes[0].repairAttempts).toBe(1);
    expect(result.scenes[0].title).toBe('Hook repaired');
    expect(result.scenes[0].verified).toBe(true);
    expect(result.fallbackScenes).toBe(0);
    // The repair prompt must carry the diagnostics, not just "try again".
    const repairPrompt = prompts.find((prompt) => prompt.includes('failed automated verification'));
    expect(repairPrompt).toBeTruthy();
    expect(repairPrompt).toContain('painted nothing visible');
  });

  it('falls back to the deterministic DSL scene when repair cannot fix a scene', async () => {
    const complete: MotionCompletion = async (request) => {
      if (request.system.includes('director of a short')) return beatSheetAnswer();
      if (request.system.includes('art director')) return themeAnswer();
      return dslSceneAnswer('Broken');
    };
    const result = await runMotionCompiler(
      { prompt: 'Launch', durationSec: 7, aspect: '16:9', engine: 'scene-dsl' },
      {
        complete,
        // Never paints anything visible, so no answer can ever be verified.
        render: backgroundOnlyRenderer,
        maxRepairAttempts: 2,
      },
    );

    expect(result.scenes).toHaveLength(2);
    expect(result.fallbackScenes).toBe(2);
    expect(result.scenes.every((scene) => scene.sceneSpec !== undefined)).toBe(true);
    expect(result.scenes.every((scene) => scene.repairAttempts === 2)).toBe(true);
    expect(result.ops).toHaveLength(2);
    expect(result.warnings.some((warning) => warning.includes('Scene-DSL fallback'))).toBe(true);
  });

  it('degrades to the local director when every provider call fails', async () => {
    const complete: MotionCompletion = async () => {
      throw new AiError('config', 'No AI provider is configured.');
    };
    const result = await runMotionCompiler(
      { prompt: '', durationSec: 15, aspect: '9:16' },
      { complete, render: paintingRenderer },
    );

    expect(result.scenes.length).toBeGreaterThanOrEqual(3);
    expect(result.ops).toHaveLength(result.scenes.length);
    expect(result.fallbackScenes).toBe(result.scenes.length);
    expect(result.providerSummary).toBe('local director');
    expect(result.warnings.some((warning) => warning.includes('The prompt was empty'))).toBe(true);
  });

  it('propagates abort instead of degrading', async () => {
    const controller = new AbortController();
    controller.abort();
    const complete: MotionCompletion = async () => {
      throw new AiError('aborted');
    };
    await expect(
      runMotionCompiler(
        { prompt: 'x', durationSec: 10, aspect: '16:9', signal: controller.signal },
        { complete, render: paintingRenderer },
      ),
    ).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('normaliseBeatSheet', () => {
  it('rescales model scenes to the exact requested duration and repairs archetypes', () => {
    const sheet = normaliseBeatSheet(
      {
        title: 'T',
        scenes: [
          { title: 'A', duration: 2, visualHook: 'x', sceneArchetype: 'weird-name' },
          { title: 'B', duration: 2, visualHook: 'y', sceneArchetype: 'metrics' },
          { title: 'C', duration: 2, visualHook: 'z', sceneArchetype: 'bento' },
        ],
      },
      { prompt: 'data reel', durationSec: 30, aspect: '16:9' },
    );
    expect(sheet).not.toBeNull();
    const total = sheet!.scenes.reduce((sum, scene) => sum + scene.duration, 0);
    expect(total).toBeCloseTo(30, 1);
    expect(sheet!.scenes[0].start).toBe(0);
    expect(sheet!.scenes[1].start).toBeCloseTo(sheet!.scenes[0].duration, 5);
    expect(sheet!.scenes[0].sceneArchetype).toBe('kinetic-hook');
    expect(sheet!.scenes[1].sceneArchetype).toBe('metrics-chart');
    expect(sheet!.scenes[2].sceneArchetype).toBe('product-bento');
  });

  it('returns null for unusable input', () => {
    expect(normaliseBeatSheet(null, { prompt: 'x', durationSec: 10, aspect: '16:9' })).toBeNull();
    expect(normaliseBeatSheet({ scenes: [] }, { prompt: 'x', durationSec: 10, aspect: '16:9' })).toBeNull();
  });
});

describe('recording canvas + validator', () => {
  it('counts visible paint ops separately from full-frame backgrounds', () => {
    const recording = createRecordingContext(320, 180);
    const stats = recordFrame(paintingRenderer, {
      instance: { templateId: 'custom-scene-dsl', params: {}, in: 'easeOut', out: 'easeIn' },
      localTime: 0,
      duration: 3,
      width: 320,
      height: 180,
    });
    void recording;
    expect(stats.backgroundFills).toBe(1);
    expect(stats.visiblePaintOps).toBeGreaterThanOrEqual(2);
    expect(stats.textDraws).toBe(1);
    expect(stats.textInsideBounds).toBe(1);
    expect(stats.nanArgs).toEqual([]);
  });

  it('detects NaN arguments and off-frame text', () => {
    const recorder = createRecordingContext(200, 100);
    recorder.ctx.fillRect(Number.NaN, 0, 10, 10);
    recorder.ctx.fillStyle = '#fff';
    recorder.ctx.fillText('offscreen', 5000, 5000);
    recorder.ctx.fillRect(0, 0, 10, 10);
    expect(recorder.stats.nanArgs.join(' ')).toContain('NaN');
    expect(recorder.stats.textOutsideBounds).toBe(1);
    expect(recorder.stats.textInsideBounds).toBe(0);
  });

  it('reports blank scenes and shaped diagnostics, and stops after the attempt budget', async () => {
    const report = validateMotionInstance(
      { templateId: 'custom-scene-dsl', params: {}, in: 'easeOut', out: 'easeIn' },
      { duration: 3, width: 1920, height: 1080, render: backgroundOnlyRenderer },
    );
    expect(report.ok).toBe(false);
    expect(report.issues.every((issue) => issue.kind === 'blank')).toBe(true);
    expect(report.diagnostics).toContain('painted nothing visible');
    expect(report.frames).toHaveLength(5);

    const repair = vi.fn(async () => null);
    const outcome = await runValidationWithRepair(
      { value: 'first' },
      () => ({ templateId: 'custom-scene-dsl', params: {}, in: 'easeOut', out: 'easeIn' }),
      { duration: 3, width: 1920, height: 1080, render: backgroundOnlyRenderer },
      repair,
      2,
    );
    expect(repair).toHaveBeenCalledTimes(1); // null stops the loop early
    expect(outcome.repaired).toBe(false);
    expect(outcome.attempts).toBe(1);
    expect(summariseIssues(outcome.report.issues)).toContain('[blank]');
  });
});

describe('deterministic fallback scenes', () => {
  const theme = {
    bgPrimary: '#0f0e0d',
    bgSecondary: '#12100e',
    surface: '#1b1816',
    border: '#2e2925',
    textPrimary: '#f3ede4',
    textMuted: '#a89e93',
    accent: '#ff6a1a',
    accentBright: '#f0a077',
  };

  it('produces a validated, non-blank scene for every archetype', () => {
    const archetypes = ['kinetic-hook', 'product-bento', 'code-walkthrough', 'metrics-chart', 'architecture-flow', 'cta-outro'] as const;
    for (const [index, archetype] of archetypes.entries()) {
      const spec = synthesiseSceneSpec({
        scene: { id: `s${index}`, title: `Scene ${index}`, start: 0, duration: 5, visualHook: 'hook', sceneArchetype: archetype },
        theme,
        aspect: index % 2 === 0 ? '16:9' : '9:16',
        index,
      });
      expect(spec.layers.length).toBeGreaterThan(1);
      expect(spec.layers.some((layer) => layer.kind === 'background')).toBe(true);
      // Deterministic: same input, identical JSON.
      const again = synthesiseSceneSpec({
        scene: { id: `s${index}`, title: `Scene ${index}`, start: 0, duration: 5, visualHook: 'hook', sceneArchetype: archetype },
        theme,
        aspect: index % 2 === 0 ? '16:9' : '9:16',
        index,
      });
      expect(JSON.stringify(again)).toBe(JSON.stringify(spec));
    }
  });
});
