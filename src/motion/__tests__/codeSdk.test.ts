/**
 * Mode 2 Code-Script SDK, sandbox and starter-reel suite.
 *
 * Everything here runs the PRODUCTION path: `motionDrawer` (the registry's
 * `custom-code-script` template) -> `renderScriptModule` -> `runScriptModule`,
 * against either the instrumented recording context (draw-op accounting and NaN
 * detection) or the software pixel canvas (deterministic pixel hashes).
 *
 * The suite is the contract for the four claims the engine makes:
 *   1. the `mm` SDK maths are pure and deterministic;
 *   2. multi-file bundles resolve and their `module.exports` round-trip;
 *   3. untrusted scripts are contained (blocked globals, op budget, NaN guard,
 *      structured diagnostics instead of crashes);
 *   4. the four built-in presets render real content at every validator sample.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  type MotionInstance,
  type MotionScriptFile,
  type MotionScriptModule,
} from '@/core/types';
import type { MotionSize } from '@/motion/types';
import { MM_DEFAULT_THEME, createMotionSdk, designSpaceForSize } from '@/motion/codeSdk/sdk';
import {
  MAX_SCRIPT_DRAW_OPS,
  clearScriptModuleCache,
  compileScriptModule,
  runScriptModule,
  transformEsmExports,
  type ScriptApi,
} from '@/motion/codeSdk/sandbox';
import { getScriptDiagnostics, resetScriptDiagnostics } from '@/motion/codeSdk/diagnostics';
import { renderScriptModule } from '@/motion/codeSdk/runner';
import { PROGRAMMATIC_PRESETS, type ProgrammaticPreset } from '@/motion/presets/programmaticPresets';
import { motionDrawer } from '@/motion/drawer';
import { createRecordingContext } from '@/ai/motionCompiler/recordingCanvas';
import { validateMotionInstance } from '@/ai/motionCompiler';
import { PixelCanvasContext, countTransparent, hashPixels } from '@/core/__tests__/pixelCanvas';

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const DESIGN: MotionSize = { width: 1920, height: 1080 };

const TEST_THEME: Record<string, string | number | boolean> = {
  bgPrimary: MM_DEFAULT_THEME.bgPrimary,
  bgSecondary: MM_DEFAULT_THEME.bgSecondary,
  surface: MM_DEFAULT_THEME.surface,
  border: MM_DEFAULT_THEME.border,
  textPrimary: MM_DEFAULT_THEME.textPrimary,
  textMuted: MM_DEFAULT_THEME.textMuted,
  accent: MM_DEFAULT_THEME.accent,
  accentBright: MM_DEFAULT_THEME.accentBright,
};

function scriptModule(
  files: Array<{ path: string; role: MotionScriptFile['role']; code: string }>,
  entry = 'masterComposition.js',
): MotionScriptModule {
  return { version: 1, title: `test-${entry}`, entry, files };
}

function instanceFor(
  module: MotionScriptModule,
  params: Record<string, string | number | boolean> = {},
): MotionInstance {
  return { templateId: CUSTOM_SCRIPT_TEMPLATE_ID, params, in: 'easeOut', out: 'easeIn', scriptModule: module };
}

function instanceFromPreset(preset: ProgrammaticPreset): MotionInstance {
  const partial = preset.build();
  return {
    templateId: partial.templateId ?? CUSTOM_SCRIPT_TEMPLATE_ID,
    params: partial.params ?? {},
    in: partial.in ?? 'easeOut',
    out: partial.out ?? 'easeIn',
    ...(partial.scriptModule ? { scriptModule: partial.scriptModule } : {}),
    ...(partial.sceneSpec ? { sceneSpec: partial.sceneSpec } : {}),
  };
}

function makeApi(ctx: CanvasRenderingContext2D, overrides: Partial<ScriptApi> = {}): ScriptApi {
  return {
    ctx,
    t: 1,
    duration: 4,
    progress: 0.25,
    frame: 30,
    fps: 30,
    width: DESIGN.width,
    height: DESIGN.height,
    cx: DESIGN.width / 2,
    cy: DESIGN.height / 2,
    aspect: DESIGN.width / DESIGN.height,
    params: {},
    mm: createMotionSdk({ width: DESIGN.width, height: DESIGN.height }),
    theme: TEST_THEME,
    helpers: {},
    ...overrides,
  };
}

function typesOf(value: unknown): string {
  return typeof value;
}

beforeEach(() => {
  resetScriptDiagnostics();
  clearScriptModuleCache();
});

// ---------------------------------------------------------------------------
// 1. mm SDK maths
// ---------------------------------------------------------------------------

describe('mm SDK maths', () => {
  const mm = createMotionSdk({ width: 1920, height: 1080 });

  it('clamps, lerps, remaps and smoothsteps in design space', () => {
    expect(mm.stage).toMatchObject({ width: 1920, height: 1080, cx: 960, cy: 540 });
    expect(mm.stage.left).toBe(0);
    expect(mm.stage.bottom).toBe(1080);
    expect(mm.clamp(5, 0, 1)).toBe(1);
    expect(mm.clamp(-5, 0, 1)).toBe(0);
    expect(mm.lerp(0, 10, 0.25)).toBeCloseTo(2.5, 10);
    expect(mm.remap(5, 0, 10, 0, 100)).toBeCloseTo(50, 10);
    expect(mm.smoothstep(0.5)).toBeCloseTo(0.5, 10);
    expect(mm.smoothstep(2)).toBe(1);
  });

  it('runs spring 0 -> 1 deterministically', () => {
    expect(mm.spring(0)).toBe(0);
    expect(mm.spring(1)).toBe(1);
    const samples = [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => mm.spring(t, { stiffness: 150, damping: 14 }));
    const again = [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => mm.spring(t, { stiffness: 150, damping: 14 }));
    expect(again).toEqual(samples);
    for (const value of samples) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThan(-0.5);
      expect(value).toBeLessThan(1.5);
    }
    expect(new Set(samples).size).toBeGreaterThan(1);
    // from/to remaps the spring's travel.
    expect(mm.spring(1, { from: 10, to: 20 })).toBeCloseTo(20, 10);
  });

  it('interpolates with named easings and clamps outside the range', () => {
    expect(mm.interpolate(0.5, [0, 1], [0, 100])).toBeCloseTo(50, 8);
    expect(mm.interpolate(0.5, [0, 1], [0, 100], 'easeIn')).toBeCloseTo(12.5, 8);
    expect(mm.interpolate(0.5, [0, 1], [10, 20], 'linear')).toBeCloseTo(15, 8);
    expect(mm.interpolate(2, [0, 1], [10, 20])).toBeCloseTo(20, 8);
    expect(mm.interpolate(-1, [0, 1], [10, 20])).toBeCloseTo(10, 8);
    expect(mm.interpolate(0.5, [0, 0], [7, 9])).toBe(7);
  });

  it('sequences and staggers items in order', () => {
    expect(mm.sequence(0.5, 0, 1)).toBeCloseTo(0.5, 10);
    expect(mm.sequence(2, 0, 1)).toBe(1);
    expect(mm.sequence(-1, 0, 1)).toBe(0);
    const first = mm.stagger(0.5, 0, 4, { step: 0.1, duration: 1 });
    const middle = mm.stagger(0.5, 1, 4, { step: 0.1, duration: 1 });
    const last = mm.stagger(0.5, 3, 4, { step: 0.1, duration: 1 });
    expect(first).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(last);
    expect(first).toBeLessThanOrEqual(1);
    expect(last).toBeGreaterThanOrEqual(0);
    expect(mm.stagger(0.5, 1, 4, { step: 0.1, duration: 1 })).toBe(middle);
  });

  it('exposes every contracted easing as a pure 0..1 function', () => {
    const names = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'cubicOut', 'expoOut', 'backOut'] as const;
    for (const name of names) {
      const fn = mm.easings[name];
      expect(fn(0)).toBeCloseTo(0, 6);
      expect(fn(1)).toBeCloseTo(1, 6);
      for (const t of [0, 0.25, 0.5, 0.75, 1]) expect(Number.isFinite(fn(t))).toBe(true);
    }
    expect(mm.easings.linear(0.5)).toBe(0.5);
    expect(mm.easings.easeIn(0.5)).toBeCloseTo(0.125, 8);
    expect(mm.easings.easeOut(0.5)).toBeCloseTo(0.875, 8);
    expect(mm.easings.easeInOut(0.5)).toBeCloseTo(0.5, 8);
  });

  it('produces reproducible rng streams and bounded 1D noise', () => {
    const a = mm.rng(42);
    const b = mm.rng(42);
    const streamA = [a(), a(), a(), a()];
    const streamB = [b(), b(), b(), b()];
    expect(streamA).toEqual(streamB);
    for (const value of streamA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(mm.noise1D(1.25, 3)).toBe(mm.noise1D(1.25, 3));
    expect(mm.noise1D(1.25, 3)).toBeGreaterThanOrEqual(0);
    expect(mm.noise1D(1.25, 3)).toBeLessThanOrEqual(1);
    expect(mm.noise1D(1.25, 3)).not.toBe(mm.noise1D(9.75, 3));
  });

  it('picks the contracted design space per aspect', () => {
    expect(designSpaceForSize({ width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 });
    expect(designSpaceForSize({ width: 1080, height: 1920 })).toEqual({ width: 1080, height: 1920 });
    expect(designSpaceForSize({ width: 1080, height: 1080 })).toEqual({ width: 1080, height: 1080 });
    expect(designSpaceForSize({ width: 640, height: 360 })).toEqual({ width: 1920, height: 1080 });
  });
});

// ---------------------------------------------------------------------------
// 2. multi-file bundles
// ---------------------------------------------------------------------------

describe('sandbox: multi-file modules', () => {
  const MULTI_FILE = scriptModule([
    {
      path: 'theme.js',
      role: 'theme',
      code: "module.exports = { accent: '#ff6a1a', nested: { ok: true } };",
    },
    {
      path: 'helpers.js',
      role: 'helpers',
      code: 'module.exports = { double: function (n) { return n * 2; } };',
    },
    {
      // Correct parent-relative require (this file lives in scenes/).
      path: 'scenes/scene1.js',
      role: 'scene',
      code: [
        "const theme = require('../theme.js');",
        "const helpers = require('../helpers.js');",
        'module.exports = {',
        '  render: function (api) { api.ctx.fillRect(0, 0, 8, 8); },',
        '  probe: function () { return { accent: theme.accent, nested: theme.nested.ok, doubled: helpers.double(21) }; },',
        '};',
      ].join('\n'),
    },
    {
      // Root-relative require written from inside a subdirectory: the resolver's
      // documented fallback must still find the bundle-root theme.
      path: 'scenes/scene2.js',
      role: 'scene',
      code: [
        "const theme = require('./theme.js');",
        'module.exports = { render: function (api) { api.ctx.fillRect(8, 8, 8, 8); }, probe: function () { return theme.accent; } };',
      ].join('\n'),
    },
    {
      path: 'masterComposition.js',
      role: 'entry',
      code: [
        "const one = require('./scenes/scene1.js');",
        "const two = require('./scenes/scene2.js');",
        'module.exports = {',
        '  render: function (api) { one.render(api); two.render(api); },',
        '  probe: function () { return { one: one.probe(), two: two.probe() }; },',
        '};',
      ].join('\n'),
    },
  ]);

  it('resolves require() across files and round-trips module.exports', () => {
    const recorder = createRecordingContext(320, 180);
    const result = runScriptModule(MULTI_FILE, makeApi(recorder.ctx));

    expect(result.ok).toBe(true);
    expect(result.rendered).toBe(true);
    expect(recorder.stats.methodCalls.fillRect).toBe(2);
    const probe = result.exports.probe;
    expect(typeof probe).toBe('function');
    expect((probe as () => unknown)()).toEqual({
      one: { accent: '#ff6a1a', nested: true, doubled: 42 },
      two: '#ff6a1a',
    });
  });

  it('caches compilation per content hash and reuses the compiled bundle', () => {
    const first = compileScriptModule(MULTI_FILE);
    const second = compileScriptModule(MULTI_FILE);
    expect(second).toBe(first);
    // A different body hashes differently.
    const variant = scriptModule([
      { path: 'masterComposition.js', role: 'entry', code: 'module.exports = { render: function () {} };' },
    ]);
    expect(compileScriptModule(variant).key).not.toBe(first.key);
  });

  it('accepts ES-module export syntax for render and params', () => {
    const esm = scriptModule([
      {
        path: 'masterComposition.js',
        role: 'entry',
        code: [
          'export function render(api) { api.ctx.fillRect(0, 0, 6, 6); }',
          'export const params = [{ key: "speed", label: "Speed", type: "number", default: 1 }];',
        ].join('\n'),
      },
    ]);
    const recorder = createRecordingContext(320, 180);
    const result = runScriptModule(esm, makeApi(recorder.ctx));

    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true);
    expect(recorder.stats.methodCalls.fillRect).toBe(1);
    expect(result.params?.map((entry) => entry.key)).toEqual(['speed']);
    // The transform itself is a pure string rewrite.
    expect(transformEsmExports('export function render(api) {}')).toContain('exports.render = function render');
  });

  it('supports an entry that exports renderScene(ctx, api)', () => {
    const sceneStyle = scriptModule([
      {
        path: 'masterComposition.js',
        role: 'entry',
        code: 'module.exports = { renderScene: function (ctx) { ctx.fillRect(0, 0, 5, 5); } };',
      },
    ]);
    const recorder = createRecordingContext(320, 180);
    const result = runScriptModule(sceneStyle, makeApi(recorder.ctx));
    expect(result.ok).toBe(true);
    expect(recorder.stats.methodCalls.fillRect).toBe(1);
  });

  it('reports a missing require() instead of throwing', () => {
    const brokenRequire = scriptModule([
      {
        path: 'masterComposition.js',
        role: 'entry',
        code: "const ghost = require('./does-not-exist.js');\nmodule.exports = { render: function (api) { api.ctx.fillRect(0, 0, 4, 4); } };",
      },
    ]);
    const recorder = createRecordingContext(320, 180);
    const result = runScriptModule(brokenRequire, makeApi(recorder.ctx));
    expect(result.ok).toBe(false);
    expect(recorder.stats.totalOps).toBe(0);
    expect(result.diagnostics.some((entry) => entry.kind === 'runtime' && entry.message.includes('does-not-exist'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 3. containment
// ---------------------------------------------------------------------------

describe('sandbox: containment', () => {
  const PROBE = scriptModule([
    {
      path: 'masterComposition.js',
      role: 'entry',
      code: [
        'module.exports = {',
        '  render: function (api) { api.ctx.fillRect(0, 0, 4, 4); },',
        '  probe: function () {',
        '    var out = {',
        '      window: typeof window, document: typeof document, fetch: typeof fetch,',
        '      process: typeof process, Function: typeof Function, eval: typeof eval,',
        '      globalThis: typeof globalThis, xmlhttp: typeof XMLHttpRequest,',
        '      storage: typeof localStorage, electron: typeof electron',
        '    };',
        "    try { fetch('https://example.com'); out.fetchCall = 'reached'; }",
        '    catch (error) { out.fetchCall = error && error.name ? error.name : String(error); }',
        "    try { Math.random(); out.mathRandom = 'reached'; }",
        '    catch (error) { out.mathRandom = error && error.name ? error.name : String(error); }',
        '    return out;',
        '  }',
        '};',
      ].join('\n'),
    },
  ]);

  it('shadows window, document, fetch, process, Function, eval and storage', () => {
    const recorder = createRecordingContext(320, 180);
    const result = runScriptModule(PROBE, makeApi(recorder.ctx));
    expect(result.ok).toBe(true);
    const probe = result.exports.probe as () => Record<string, string>;
    const values = probe();
    for (const key of [
      'window',
      'document',
      'fetch',
      'process',
      'Function',
      'eval',
      'globalThis',
      'xmlhttp',
      'storage',
      'electron',
    ]) {
      expect(`${key}=${values[key]}`).toBe(`${key}=undefined`);
    }
    expect(values.fetchCall).toBe('TypeError');
    expect(values.mathRandom).toBe('Error');
    expect(typesOf(result.exports.render)).toBe('function');
  });

  it('keeps Math and the mm SDK available inside the sandbox', () => {
    const maths = scriptModule([
      {
        path: 'masterComposition.js',
        role: 'entry',
        code: [
          'module.exports = {',
          '  render: function (api) { api.ctx.fillRect(0, 0, 4, 4); api.ctx.fillRect(1, 1, 4, 4); },',
          '  probe: function () {',
          '    return { floor: Math.floor(2.7), pi: Math.round(Math.PI * 100) / 100, mmType: typeof mm, stageWidth: mm.stage.width };',
          '  },',
          '};',
        ].join('\n'),
      },
    ]);
    const recorder = createRecordingContext(320, 180);
    const result = runScriptModule(maths, makeApi(recorder.ctx));

    expect(result.ok).toBe(true);
    const probe = result.exports.probe as () => Record<string, string | number>;
    expect(probe()).toEqual({ floor: 2, pi: 3.14, mmType: 'object', stageWidth: 1920 });
  });

  it('caps a runaway script at the per-frame draw-op budget', () => {
    const runaway = scriptModule([
      {
        path: 'masterComposition.js',
        role: 'entry',
        code: [
          'module.exports = { render: function (api) {',
          '  for (var i = 0; i < 6000; i += 1) { api.ctx.fillRect(0, 0, 2, 2); }',
          '} };',
        ].join('\n'),
      },
    ]);
    const recorder = createRecordingContext(320, 180);
    const result = runScriptModule(runaway, makeApi(recorder.ctx));

    expect(result.ok).toBe(false);
    expect(result.rendered).toBe(false);
    expect(recorder.stats.methodCalls.fillRect).toBeLessThanOrEqual(MAX_SCRIPT_DRAW_OPS);
    expect(recorder.stats.methodCalls.fillRect).toBeGreaterThan(0);
    const budget = result.diagnostics.filter((entry) => entry.kind === 'budget');
    expect(budget.length).toBe(1);
    expect(budget[0].message).toContain(String(MAX_SCRIPT_DRAW_OPS));
  });

  it('replaces NaN/Infinity arguments with 0 and records a diagnostic', () => {
    const nanScript = scriptModule([
      {
        path: 'masterComposition.js',
        role: 'entry',
        code: [
          'module.exports = { render: function (api) {',
          '  api.ctx.fillRect(NaN, 0, 10, 10);',
          '  api.ctx.fillRect(Infinity, -Infinity, 10, 10);',
          '  api.ctx.lineWidth = NaN;',
          '} };',
        ].join('\n'),
      },
    ]);
    const recorder = createRecordingContext(320, 180);
    const before = recorder.stats.nanArgs.length;
    const result = runScriptModule(nanScript, makeApi(recorder.ctx));

    expect(result.ok).toBe(true);
    // The guard sanitises before the context sees anything, so the recorder's own
    // NaN detector stays silent — the diagnostic store is the proof.
    expect(recorder.stats.nanArgs.length).toBe(before);
    expect(recorder.stats.methodCalls.fillRect).toBe(2);
    const nan = getScriptDiagnostics().filter((entry) => entry.kind === 'nan');
    expect(nan.length).toBeGreaterThanOrEqual(2);
    expect(nan.some((entry) => entry.message.includes('fillRect'))).toBe(true);
    expect(nan.some((entry) => entry.message.includes('lineWidth'))).toBe(true);
  });

  it('contains a syntax error as a compile diagnostic and draws nothing', () => {
    const broken = scriptModule([
      { path: 'masterComposition.js', role: 'entry', code: 'function render(api) { api.ctx.fillRect(0, 0, 4, 4);' },
    ]);
    const recorder = createRecordingContext(320, 180);

    expect(() =>
      renderScriptModule(recorder.ctx, instanceFor(broken), 0.5, 2, { width: 320, height: 180 }),
    ).not.toThrow();
    expect(recorder.stats.paintOps).toBe(0);
    const compile = getScriptDiagnostics().filter((entry) => entry.kind === 'compile');
    expect(compile.length).toBe(1);
    expect(compile[0].file).toBe('masterComposition.js');
  });

  it('contains a runtime throw with file context and keeps the frame alive', () => {
    const throwing = scriptModule([
      {
        path: 'scenes/scene1.js',
        role: 'scene',
        code: "module.exports = { render: function () { throw new Error('boom from scene'); } };",
      },
      {
        path: 'masterComposition.js',
        role: 'entry',
        code: [
          "const scene = require('./scenes/scene1.js');",
          'module.exports = { render: function (api) { scene.render(api); } };',
        ].join('\n'),
      },
    ]);
    const recorder = createRecordingContext(320, 180);

    expect(() =>
      renderScriptModule(recorder.ctx, instanceFor(throwing), 0.5, 2, { width: 320, height: 180 }),
    ).not.toThrow();
    // The recording context never saw the throw: the runner caught it first.
    expect(recorder.stats.errors).toEqual([]);
    expect(recorder.stats.paintOps).toBe(0);

    const runtime = getScriptDiagnostics().filter((entry) => entry.kind === 'runtime');
    expect(runtime.length).toBe(1);
    expect(runtime[0].message).toContain('boom from scene');
    expect(runtime[0].file.endsWith('.js')).toBe(true);
    if (runtime[0].line !== undefined) expect(runtime[0].line).toBeGreaterThan(0);
  });

  it('renders nothing (and does not throw) when there is no scriptModule payload', () => {
    const recorder = createRecordingContext(320, 180);
    const empty: MotionInstance = {
      templateId: CUSTOM_SCRIPT_TEMPLATE_ID,
      params: {},
      in: 'easeOut',
      out: 'easeIn',
      scriptModule: scriptModule([]),
    };
    expect(() => renderScriptModule(recorder.ctx, empty, 0.5, 2, { width: 320, height: 180 })).not.toThrow();
    expect(recorder.stats.totalOps).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. determinism through the real drawer
// ---------------------------------------------------------------------------

describe('runner: deterministic pixels', () => {
  const preset = PROGRAMMATIC_PRESETS[0];

  function renderPresetFrame(time: number, width = 640, height = 360): PixelCanvasContext {
    const ctx = new PixelCanvasContext(width, height);
    motionDrawer.draw(
      ctx as unknown as CanvasRenderingContext2D,
      instanceFromPreset(preset),
      time,
      { width, height },
      preset.durationSec,
    );
    return ctx;
  }

  it('registers the code-sdk engine in the production motion drawer', () => {
    expect(motionDrawer.has(CUSTOM_SCRIPT_TEMPLATE_ID)).toBe(true);
  });

  it('produces identical pixel hashes for the same frame', () => {
    const first = renderPresetFrame(1.5);
    const similar = renderPresetFrame(1.5);
    expect(hashPixels(similar)).toBe(hashPixels(first));
    expect(countTransparent(first)).toBeLessThan(640 * 360);
  });

  it('produces a different frame at a different time', () => {
    const early = renderPresetFrame(1.5);
    const late = renderPresetFrame(8);
    expect(hashPixels(late)).not.toBe(hashPixels(early));
  });
});

// ---------------------------------------------------------------------------
// 5. the four starter reels
// ---------------------------------------------------------------------------

describe('programmatic presets', () => {
  it('ships exactly the four contracted reels', () => {
    expect(PROGRAMMATIC_PRESETS.map((preset) => preset.title)).toEqual([
      'SaaS Product Launch Reel',
      'Developer CLI & Code Walkthrough',
      'Startup Metrics & Bento Showcase',
      'Kinetic Manifesto Reel',
    ]);
    expect(PROGRAMMATIC_PRESETS.map((preset) => preset.id)).toEqual([
      'saas-launch',
      'cli-walkthrough',
      'metrics-bento',
      'kinetic-manifesto',
    ]);
    for (const preset of PROGRAMMATIC_PRESETS) {
      expect(preset.description.length).toBeGreaterThan(20);
      expect(preset.durationSec).toBeGreaterThan(0);
    }
  });

  for (const preset of PROGRAMMATIC_PRESETS) {
    it(`builds a valid MotionInstance: ${preset.title}`, () => {
      const partial = preset.build();
      expect(partial.templateId).toBe(CUSTOM_SCRIPT_TEMPLATE_ID);
      expect(partial.in).toBeTruthy();
      expect(partial.out).toBeTruthy();
      const module = partial.scriptModule;
      expect(module).toBeTruthy();
      if (!module) return;
      expect(module.version).toBe(1);
      expect(module.files.some((file) => file.path === module.entry)).toBe(true);
      expect(module.files.map((file) => file.path)).toEqual(
        expect.arrayContaining(['theme.js', 'helpers.js', 'masterComposition.js']),
      );
      expect(module.files.filter((file) => file.role === 'scene').length).toBeGreaterThanOrEqual(3);
      expect((module.paramSchema ?? []).length).toBeGreaterThan(0);
      expect((module.scenes ?? []).length).toBeGreaterThanOrEqual(3);
      expect(partial.params).toBeTruthy();
    });

    it(`renders >= 2 visible ops at all 5 validator samples: ${preset.title}`, () => {
      const instance = instanceFromPreset(preset);
      const report = validateMotionInstance(instance, {
        duration: preset.durationSec,
        width: 1080,
        height: 1920,
        collectDiagnostics: () =>
          getScriptDiagnostics().map((entry) => `${entry.kind} ${entry.file}: ${entry.message}`),
      });

      expect(report.frames).toHaveLength(5);
      for (const frame of report.frames) {
        expect(frame.errors).toEqual([]);
        expect(frame.nanArgs).toEqual([]);
        expect(frame.visiblePaintOps).toBeGreaterThanOrEqual(2);
      }
      expect(report.diagnostics).toBe('');
      expect(report.ok).toBe(true);
    });
  }

  it('exposes a Mode 1 Scene DSL variant for the showcase reels', () => {
    const variants = PROGRAMMATIC_PRESETS.filter((preset) => typeof preset.buildSceneSpec === 'function');
    expect(variants.length).toBeGreaterThanOrEqual(2);
    for (const preset of variants) {
      const partial = preset.buildSceneSpec?.();
      expect(partial?.templateId).toBe(CUSTOM_SCENE_TEMPLATE_ID);
      expect(partial?.sceneSpec?.layers.length).toBeGreaterThan(0);
      expect(partial?.sceneSpec?.theme.accent).toBe('#ff6a1a');
    }
  });
});
