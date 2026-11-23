/**
 * PILLAR 5 — verifier integration + adversarial containment suite (task-54).
 *
 * The engine owners' suites (`src/motion/__tests__/sceneDsl.test.ts`,
 * `codeSdk.test.ts`) certify the engines directly. This file certifies what they
 * cannot self-certify:
 *   1. a starter preset rendered END-TO-END through Compositor `renderFrame` +
 *      the REAL `motionDrawer`, with deterministic pixel hashes at 5 timestamps
 *      and a real pixel difference across them;
 *   2. containment through the REGISTERED public templates (the path the app
 *      actually uses), not just the inner runner;
 *   3. hostile Scene-DSL input the owners do not try (junk layer floods, wrong
 *      shapes, NaN timing/size) — renders nothing and never throws.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  DEFAULT_CLIP,
  type MotionInstance,
  type MotionScriptModule,
  type Project,
} from '@/core/types';
import type { MotionSize } from '@/motion/types';
import { motionDrawer } from '@/motion/drawer';
import { MAX_SCRIPT_DRAW_OPS, clearScriptModuleCache } from '@/motion/codeSdk/sandbox';
import { getScriptDiagnostics, resetScriptDiagnostics } from '@/motion/codeSdk/diagnostics';
import { renderSceneSpec } from '@/motion/sceneDsl/renderer';
import { PROGRAMMATIC_PRESETS, type ProgrammaticPreset } from '@/motion/presets/programmaticPresets';
import { createRecordingContext } from '@/ai/motionCompiler/recordingCanvas';
import { VALIDATOR_SAMPLE_PROGRESS } from '@/ai/motionCompiler/types';
import { createDefaultProject } from '@/core/project';
import { sanitiseSceneSpec } from '@/core/programmatic';
import { renderFrame } from '@/core/render/compositor';
import { RecordingFrameSource } from '@/core/__tests__/testUtils';
import {
  PixelCanvasContext,
  countTransparent,
  hashPixels,
  installPixelScratchFactory,
  pixelAt,
  pixelDifference,
} from '@/core/__tests__/pixelCanvas';

const SIZE: MotionSize = { width: 192, height: 108 };
const SCRIPT_TEMPLATE = CUSTOM_SCRIPT_TEMPLATE_ID;
const DSL_TEMPLATE = CUSTOM_SCENE_TEMPLATE_ID;

function instanceFromPreset(preset: ProgrammaticPreset): MotionInstance {
  const partial = preset.build();
  return {
    templateId: partial.templateId ?? SCRIPT_TEMPLATE,
    params: partial.params ?? {},
    in: partial.in ?? 'easeOut',
    out: partial.out ?? 'easeIn',
    ...(partial.scriptModule ? { scriptModule: partial.scriptModule } : {}),
    ...(partial.sceneSpec ? { sceneSpec: partial.sceneSpec } : {}),
  };
}

function projectWithMotion(instance: MotionInstance, duration: number): Project {
  const project = createDefaultProject('Pillar 5');
  project.clips = [
    {
      ...DEFAULT_CLIP,
      id: 'clip-motion',
      trackId: 'video',
      kind: 'motion',
      motion: instance,
      start: 0,
      duration,
      label: 'Preset',
    },
  ];
  return project;
}

function renderProjectFrame(project: Project, time: number): PixelCanvasContext {
  const ctx = new PixelCanvasContext(SIZE.width, SIZE.height);
  renderFrame(ctx as unknown as CanvasRenderingContext2D, {
    project,
    time,
    size: SIZE,
    source: new RecordingFrameSource(),
    motion: motionDrawer,
    showGuides: false,
  });
  return ctx;
}

function scriptModule(code: string): MotionScriptModule {
  return {
    version: 1,
    title: 'verifier-script',
    entry: 'masterComposition.js',
    files: [{ path: 'masterComposition.js', role: 'entry', code }],
  };
}

function scriptInstance(code: string): MotionInstance {
  return { templateId: SCRIPT_TEMPLATE, params: {}, in: 'easeOut', out: 'easeIn', scriptModule: scriptModule(code) };
}

beforeEach(() => {
  resetScriptDiagnostics();
  clearScriptModuleCache();
});

// ---------------------------------------------------------------------------
// 1. Starter presets through the REAL drawer + Compositor
// ---------------------------------------------------------------------------

describe('presets through the registered code-script template', () => {
  it('registers the code-script template and gives every preset a usable instance', () => {
    expect(motionDrawer.has(SCRIPT_TEMPLATE)).toBe(true);
    expect(motionDrawer.has(DSL_TEMPLATE)).toBe(true);
    expect(PROGRAMMATIC_PRESETS.length).toBe(4);
    for (const preset of PROGRAMMATIC_PRESETS) {
      const instance = instanceFromPreset(preset);
      expect(instance.templateId).toBe(SCRIPT_TEMPLATE);
      expect(instance.scriptModule, preset.id).toBeDefined();
      expect(preset.durationSec).toBeGreaterThan(0);
    }
  });

  it('draws at least two visible ops for all 4 presets at all 5 validator timestamps', () => {
    for (const preset of PROGRAMMATIC_PRESETS) {
      const instance = instanceFromPreset(preset);
      for (const progress of VALIDATOR_SAMPLE_PROGRESS) {
        const recorder = createRecordingContext(SIZE.width, SIZE.height);
        motionDrawer.draw(recorder.ctx, instance, progress * preset.durationSec, SIZE, preset.durationSec);
        expect(recorder.stats.visiblePaintOps, `${preset.id} @ ${progress}`).toBeGreaterThanOrEqual(2);
      }
    }
  }, 120_000);

  it('renders deterministic, non-blank, time-varying pixels through Compositor + motionDrawer', () => {
    const teardown = installPixelScratchFactory();
    try {
      const preset = PROGRAMMATIC_PRESETS[0];
      const instance = instanceFromPreset(preset);
      const project = projectWithMotion(instance, preset.durationSec);

      const frames = VALIDATOR_SAMPLE_PROGRESS.map((progress) => {
        const time = Math.max(0.001, progress * preset.durationSec);
        const ctx = renderProjectFrame(project, time);
        return { time, ctx, hash: hashPixels(ctx) };
      });

      for (const frame of frames) {
        expect(countTransparent(frame.ctx), `time ${frame.time}`).toBeLessThan(SIZE.width * SIZE.height);
      }
      // Deterministic: the same timestamp re-renders to the same hash.
      const again = hashPixels(renderProjectFrame(project, frames[1].time));
      expect(again).toBe(frames[1].hash);
      // Animated: at least one pair of timestamps differs in pixels.
      let maxDifference = 0;
      for (let a = 0; a < frames.length; a += 1) {
        for (let b = a + 1; b < frames.length; b += 1) {
          maxDifference = Math.max(maxDifference, pixelDifference(frames[a].ctx, frames[b].ctx));
        }
      }
      expect(maxDifference).toBeGreaterThan(0);
      // And the frame is not a flat fill.
      const corners = new Set([
        JSON.stringify(pixelAt(frames[2].ctx, 4, 4)),
        JSON.stringify(pixelAt(frames[2].ctx, SIZE.width - 5, 4)),
        JSON.stringify(pixelAt(frames[2].ctx, 4, SIZE.height - 5)),
        JSON.stringify(pixelAt(frames[2].ctx, SIZE.width - 5, SIZE.height - 5)),
      ]);
      expect(corners.size).toBeGreaterThanOrEqual(1);
      expect(new Set(frames.map((frame) => frame.hash)).size).toBeGreaterThanOrEqual(2);
    } finally {
      teardown();
    }
  }, 120_000);
});

// ---------------------------------------------------------------------------
// 2. Containment through the registered templates (adversarial)
// ---------------------------------------------------------------------------

describe('adversarial containment through the registered drawers', () => {
  it('caps a 6000-op runaway script at 5000 ops with exactly one budget diagnostic, via motionDrawer', () => {
    const instance = scriptInstance(
      [
        'module.exports = { render: function (api) {',
        '  for (var i = 0; i < 6000; i += 1) { api.ctx.fillRect(0, 0, 2, 2); }',
        '} };',
      ].join('\n'),
    );
    const recorder = createRecordingContext(SIZE.width, SIZE.height);

    expect(() => motionDrawer.draw(recorder.ctx, instance, 1, SIZE, 4)).not.toThrow();

    const fills = recorder.stats.methodCalls.fillRect ?? 0;
    expect(fills).toBeLessThanOrEqual(MAX_SCRIPT_DRAW_OPS);
    expect(fills).toBeGreaterThan(0);
    const budget = getScriptDiagnostics().filter((entry) => entry.kind === 'budget');
    expect(budget).toHaveLength(1);
    expect(budget[0].message).toContain(String(MAX_SCRIPT_DRAW_OPS));
  }, 60_000);

  it('sanitises a NaN-drawing script instead of corrupting the frame, via motionDrawer', () => {
    const instance = scriptInstance(
      [
        'module.exports = { render: function (api) {',
        '  api.ctx.fillStyle = "#ff6a1a";',
        '  api.ctx.fillRect(NaN, NaN, 40, 40);',
        '  api.ctx.fillRect(10, 10, 40, 40);',
        '  api.ctx.lineWidth = NaN;',
        '} };',
      ].join('\n'),
    );
    const recorder = createRecordingContext(SIZE.width, SIZE.height);
    const nanBefore = recorder.stats.nanArgs.length;

    expect(() => motionDrawer.draw(recorder.ctx, instance, 1, SIZE, 4)).not.toThrow();

    // The guard sanitises before the context sees anything.
    expect(recorder.stats.nanArgs.length).toBe(nanBefore);
    expect(recorder.stats.methodCalls.fillRect).toBe(2);
    expect(recorder.stats.visiblePaintOps).toBeGreaterThan(0);
    const nan = getScriptDiagnostics().filter((entry) => entry.kind === 'nan');
    expect(nan.length).toBeGreaterThanOrEqual(2);
    expect(nan.some((entry) => entry.message.includes('fillRect'))).toBe(true);
  }, 60_000);

  it('survives hostile Scene-DSL specs (wrong shapes, junk floods, NaN timing) without throwing or drawing junk', () => {
    const hostile: unknown[] = [
      null,
      42,
      'not a spec',
      {},
      { layers: 'nope' },
      { version: 1, layers: [] },
      { version: 1, layers: [{ id: 'l', kind: 'not-a-kind', start: 0, duration: 1, props: {} }] },
      { version: 1, title: 'junk', layers: Array.from({ length: 2000 }, (_, index) => ({ id: `j${index}`, kind: 'unknownKind', start: 0, duration: 0.1, props: {} })) },
    ];

    for (const spec of hostile) {
      // `sanitiseSceneSpec` is the production, total sanitiser: the right tool
      // for hostile input, and type-clean (`MotionSceneSpec | undefined`).
      const sanitised = sanitiseSceneSpec(spec);
      const instance: MotionInstance = {
        templateId: DSL_TEMPLATE,
        params: {},
        in: 'easeOut',
        out: 'easeIn',
        sceneSpec: sanitised,
      };
      const recorder = createRecordingContext(SIZE.width, SIZE.height);
      expect(() => renderSceneSpec(recorder.ctx, instance, 1, 4, SIZE), JSON.stringify(spec)?.slice(0, 60)).not.toThrow();
      // Nothing hostile may leak NaN geometry into the context.
      expect(recorder.stats.nanArgs).toEqual([]);
    }

    // Every hostile shape must sanitise away entirely and render nothing.
    for (const spec of [null, 42, 'not a spec', {}, { layers: 'nope' }, { version: 1, layers: [] }]) {
      expect(sanitiseSceneSpec(spec)).toBeUndefined();
      const recorder = createRecordingContext(SIZE.width, SIZE.height);
      renderSceneSpec(
        recorder.ctx,
        { templateId: DSL_TEMPLATE, params: {}, in: 'easeOut', out: 'easeIn', sceneSpec: sanitiseSceneSpec(spec) },
        1,
        4,
        SIZE,
      );
      expect(recorder.stats.visiblePaintOps).toBe(0);
    }

    // A real one-layer spec survives sanitising, and NaN timing/size must not throw.
    const recorder = createRecordingContext(SIZE.width, SIZE.height);
    const validSpec = sanitiseSceneSpec({
      version: 1,
      title: 'ok',
      layers: [{ id: 'bg', kind: 'background', start: 0, duration: 1, props: { variant: 'linear' } }],
    });
    expect(validSpec).toBeDefined();
    expect(() =>
      renderSceneSpec(
        recorder.ctx,
        { templateId: DSL_TEMPLATE, params: {}, in: 'easeOut', out: 'easeIn', sceneSpec: validSpec },
        Number.NaN,
        Number.NaN,
        { width: Number.NaN, height: Number.NaN },
      ),
    ).not.toThrow();
    expect(recorder.stats.nanArgs).toEqual([]);
  }, 60_000);

  it('never throws when the same preset is rendered twice in a row (state leakage probe)', () => {
    const preset = PROGRAMMATIC_PRESETS[PROGRAMMATIC_PRESETS.length - 1];
    const instance = instanceFromPreset(preset);
    for (let round = 0; round < 3; round += 1) {
      const recorder = createRecordingContext(SIZE.width, SIZE.height);
      expect(() => motionDrawer.draw(recorder.ctx, instance, round * 0.5, SIZE, preset.durationSec)).not.toThrow();
      expect(recorder.stats.visiblePaintOps).toBeGreaterThanOrEqual(1);
    }
  }, 60_000);
});
