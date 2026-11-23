/**
 * Mode 1 scene-graph engine: maths, layer craft and the frozen renderer API.
 *
 * The pixel assertions run through the software `PixelCanvasContext` harness, so
 * "determinism" here means real rasterised bytes, not recorded call shapes. The
 * validator-shaped assertions use the compiler's recording context and mirror
 * the Stage-4 checks (`errors`, `nanArgs`, `visiblePaintOps`).
 */
import { describe, expect, it } from 'vitest';
import {
  CUSTOM_SCENE_TEMPLATE_ID,
  type MotionInstance,
  type MotionSceneLayer,
  type MotionSceneLayerKind,
  type MotionSceneSpec,
  type MotionSceneTheme,
} from '../../core/types';
import {
  countTransparent,
  hashPixels,
  PixelCanvasContext,
  pixelDifference,
} from '../../core/__tests__/pixelCanvas';
import { createRecordingContext } from '../../ai/motionCompiler/recordingCanvas';
import { synthesiseBeatSheet, synthesiseSceneSpec, synthesiseTheme } from '../../ai/motionCompiler/fallbackScenes';
import type { MotionReelAspect } from '../../ai/motionCompiler/types';
import { parseKineticWords, tokeniseCode } from '../sceneDsl/layers';
import { renderSceneSpec, resolveDesignSpace, resolveSceneTheme, sampleCameraChannel } from '../sceneDsl/renderer';
import { createRng, interpolate, solveSpring, staggerDelay } from '../sceneDsl/spring';

// ---------------------------------------------------------------------------
// fixtures + helpers
// ---------------------------------------------------------------------------

const THEME: MotionSceneTheme = {
  bgPrimary: '#0f0e0d',
  bgSecondary: '#12100e',
  surface: '#1b1816',
  border: '#2e2925',
  textPrimary: '#f3ede4',
  textMuted: '#a89f94',
  accent: '#e07a1a',
  accentBright: '#f0a077',
};

function layer(kind: MotionSceneLayerKind, overrides: Partial<MotionSceneLayer> = {}): MotionSceneLayer {
  return {
    id: `${kind}-${Math.round(Math.abs(Math.sin(overrides.start ?? 0) * 1000))}`,
    kind,
    start: 0,
    duration: 2,
    props: {},
    ...overrides,
  };
}

function specWith(layers: MotionSceneLayer[], extra: Partial<MotionSceneSpec> = {}): MotionSceneSpec {
  return {
    version: 1,
    title: 'Test scene',
    theme: { ...THEME },
    layers,
    ...extra,
  };
}

function instanceOf(spec: MotionSceneSpec, params: Record<string, string | number | boolean> = {}): MotionInstance {
  return { templateId: CUSTOM_SCENE_TEMPLATE_ID, params, in: 'easeOut', out: 'easeIn', sceneSpec: spec };
}

function specDuration(spec: MotionSceneSpec): number {
  let end = 0;
  for (const entry of spec.layers) end = Math.max(end, entry.start + entry.duration);
  return end > 0 ? end : 1;
}

function renderPixels(
  spec: MotionSceneSpec | undefined,
  time: number,
  options: { params?: Record<string, string | number | boolean>; width?: number; height?: number } = {},
): PixelCanvasContext {
  const width = options.width ?? 108;
  const height = options.height ?? 192;
  const ctx = new PixelCanvasContext(width, height);
  // The production compositor translates the origin to the canvas CENTRE before
  // invoking the drawer (`drawMotionClip` in src/core/render/compositor.ts); the
  // renderer's coordinate contract relies on that, so the harness emulates it.
  ctx.translate(width / 2, height / 2);
  const instance = spec ? instanceOf(spec, options.params) : undefined;
  renderSceneSpec(
    ctx as unknown as CanvasRenderingContext2D,
    instance as unknown as MotionInstance,
    time,
    spec ? specDuration(spec) : 1,
    { width, height },
  );
  return ctx;
}

const PIXEL_TOTAL = (ctx: PixelCanvasContext): number => ctx.pixelData.length / 4;

/** Fraction of the frame that has any paint on it at all. */
function paintedFraction(ctx: PixelCanvasContext): number {
  return 1 - countTransparent(ctx, 10) / PIXEL_TOTAL(ctx);
}

/** Fraction of the frame that is effectively opaque (a real background plate). */
function opaqueFraction(ctx: PixelCanvasContext): number {
  return 1 - countTransparent(ctx, 245) / PIXEL_TOTAL(ctx);
}

// ---------------------------------------------------------------------------
// spring / interpolation / rng
// ---------------------------------------------------------------------------

describe('sceneDsl spring maths', () => {
  it('starts at `from`, settles at `to`, and never returns NaN', () => {
    expect(solveSpring(0, { from: 0, to: 1 })).toBe(0);
    expect(solveSpring(-5, { from: 0.25, to: 1 })).toBe(0.25);
    expect(solveSpring(6, { from: 0, to: 1 })).toBeCloseTo(1, 3);
    expect(solveSpring(Number.NaN, { from: 0, to: 1 })).toBe(0);
    const samples = [0, 0.05, 0.2, 0.5, 1, 2].map((t) => solveSpring(t, { from: 0, to: 1 }));
    for (const value of samples) expect(Number.isFinite(value)).toBe(true);
  });

  it('overshoots a little when underdamped and never when critically damped', () => {
    let underMax = Number.NEGATIVE_INFINITY;
    let underMin = Number.POSITIVE_INFINITY;
    for (let step = 0; step <= 200; step += 1) {
      const value = solveSpring(step * 0.01, { stiffness: 170, damping: 10, mass: 1, from: 0, to: 1 });
      underMax = Math.max(underMax, value);
      underMin = Math.min(underMin, value);
    }
    expect(underMax).toBeGreaterThan(1); // a real pop
    expect(underMax).toBeLessThan(1.5); // but bounded, never silly
    expect(underMin).toBeGreaterThan(-0.2);

    let criticalMax = Number.NEGATIVE_INFINITY;
    const criticalDamping = 2 * Math.sqrt(170 * 1);
    for (let step = 0; step <= 200; step += 1) {
      criticalMax = Math.max(criticalMax, solveSpring(step * 0.01, { stiffness: 170, damping: criticalDamping, from: 0, to: 1 }));
    }
    expect(criticalMax).toBeLessThanOrEqual(1 + 1e-6);
  });

  it('interpolates piecewise, clamps, and handles degenerate ranges', () => {
    expect(interpolate(0.5, [0, 1], [0, 10], 'linear')).toBeCloseTo(5, 6);
    expect(interpolate(-3, [0, 1], [2, 4], 'linear')).toBe(2);
    expect(interpolate(9, [0, 1], [2, 4], 'linear')).toBe(4);
    expect(interpolate(1.5, [0, 1, 2], [0, 10, 30], 'linear')).toBeCloseTo(20, 6);
    expect(interpolate(0.5, [], [])).toBe(0);
    expect(interpolate(0.5, [0], [7])).toBe(7);
    expect(Number.isFinite(interpolate(Number.NaN, [0, 1], [0, 1]))).toBe(true);
  });

  it('staggers deterministically and seeds a reproducible RNG', () => {
    expect(staggerDelay(0, 0.1)).toBe(0);
    expect(staggerDelay(3, 0.1)).toBeCloseTo(0.3, 6);
    expect(staggerDelay(-4, 0.1)).toBe(0);
    const a = createRng(1234);
    const b = createRng(1234);
    const c = createRng(1235);
    const first = Array.from({ length: 8 }, () => a());
    const second = Array.from({ length: 8 }, () => b());
    const other = Array.from({ length: 8 }, () => c());
    expect(first).toEqual(second);
    expect(first).not.toEqual(other);
    for (const value of first) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

// ---------------------------------------------------------------------------
// layer-level helpers
// ---------------------------------------------------------------------------

describe('sceneDsl layer helpers', () => {
  it('tokenises code losslessly and classifies the common kinds', () => {
    const code = 'const answer = 42; // the number\nfunction run() { return "hi"; }';
    const tokens = tokeniseCode(code, 'javascript');
    expect(tokens.map((token) => token.text).join('')).toBe(code);
    const kinds = (kind: string): string[] => tokens.filter((token) => token.kind === kind).map((token) => token.text);
    expect(kinds('keyword')).toContain('const');
    expect(kinds('keyword')).toContain('function');
    expect(kinds('keyword')).toContain('return');
    expect(kinds('number')).toContain('42');
    expect(kinds('string')).toContain('"hi"');
    expect(kinds('comment').join('')).toContain('// the number');
    expect(kinds('function')).toContain('run');
    expect(tokeniseCode('', 'javascript')).toEqual([]);
  });

  it('marks *accent* words without leaking the asterisks', () => {
    const tokens = parseKineticWords('make *this* count');
    expect(tokens.map((token) => token.text)).toEqual(['make', 'this', 'count']);
    expect(tokens.map((token) => token.accent)).toEqual([false, true, false]);
  });

  it('picks the design space from the frame aspect', () => {
    expect(resolveDesignSpace({ width: 1080, height: 1920 })).toEqual({ width: 1080, height: 1920 });
    expect(resolveDesignSpace({ width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 });
    expect(resolveDesignSpace({ width: 1080, height: 1080 })).toEqual({ width: 1080, height: 1080 });
    expect(resolveDesignSpace({ width: 0, height: 0 })).toEqual({ width: 1080, height: 1080 });
  });

  it('falls back to the warm theme for a partial/garbage theme', () => {
    const theme = resolveSceneTheme({ accent: '#ff0000', nonsense: true });
    expect(theme.accent).toBe('#ff0000');
    expect(theme.bgPrimary).toBe('#0f0e0d');
    expect(resolveSceneTheme(undefined).textPrimary).toBe('#f3ede4');
  });
});

// ---------------------------------------------------------------------------
// camera
// ---------------------------------------------------------------------------

describe('sceneDsl camera tracks', () => {
  it('samples a keyframed channel with easing and clamps outside the range', () => {
    const keys = [
      { t: 0, v: 1 },
      { t: 2, v: 2, ease: 'linear' as const },
      { t: 4, v: 0, ease: 'linear' as const },
    ];
    expect(sampleCameraChannel(keys, 0, 9)).toBeCloseTo(1, 6);
    expect(sampleCameraChannel(keys, 1, 9)).toBeCloseTo(1.5, 6);
    expect(sampleCameraChannel(keys, 3, 9)).toBeCloseTo(1, 6);
    expect(sampleCameraChannel(keys, -2, 9)).toBeCloseTo(1, 6);
    expect(sampleCameraChannel(keys, 99, 9)).toBeCloseTo(0, 6);
    expect(sampleCameraChannel(undefined, 1, 1.25)).toBe(1.25);
    expect(sampleCameraChannel([], 1, 1.25)).toBe(1.25);
  });

  it('sorts unsorted keys and ignores garbage ones', () => {
    const keys = [
      { t: 4, v: 3, ease: 'linear' as const },
      { t: 0, v: 1, ease: 'linear' as const },
      { t: Number.NaN, v: 5 },
      { t: 2, v: 2, ease: 'linear' as const },
    ];
    expect(sampleCameraChannel(keys, 2, 0)).toBeCloseTo(2, 6);
    expect(sampleCameraChannel(keys, 6, 0)).toBeCloseTo(3, 6);
  });

  it('camera motion changes the rendered pixels', () => {
    const base = specWith([
      layer('background', { duration: 3, props: { variant: 'radial' } }),
      layer('kineticText', { start: 0.1, duration: 2.6, props: { text: 'MOVE', size: 120, mode: 'word', reveal: 'fade' } }),
    ]);
    const still = specWith(base.layers, { camera: { zoom: [{ t: 0, v: 1 }, { t: 3, v: 1 }] } });
    const moving = specWith(base.layers, {
      camera: {
        zoom: [{ t: 0, v: 1 }, { t: 3, v: 1.6, ease: 'linear' }],
        x: [{ t: 0, v: -0.05 }, { t: 3, v: 0.05, ease: 'linear' }],
        rotation: [{ t: 0, v: 0 }, { t: 3, v: 8, ease: 'linear' }],
        shake: { intensity: 0.0015, frequency: 3, start: 0, end: 3 },
      },
    });
    const a = renderPixels(moving, 0.2);
    const b = renderPixels(moving, 2.8);
    expect(pixelDifference(a, b)).toBeGreaterThan(0);
    // A still camera at the same times paints the same layers, but the shake-free
    // variant must differ from the shaking one (camera actually evaluated).
    const stillEarly = renderPixels(still, 0.2);
    const stillLate = renderPixels(still, 2.8);
    expect(hashPixels(stillEarly)).not.toBe(hashPixels(stillLate));
    expect(pixelDifference(stillEarly, renderPixels(moving, 0.2))).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// layer rendering + growth
// ---------------------------------------------------------------------------

describe('sceneDsl layer rendering', () => {
  it('reveals kinetic text progressively (typewriter/spring)', () => {
    const spec = specWith([
      layer('background', { duration: 3, props: { variant: 'linear', angle: 118 } }),
      layer('kineticText', {
        start: 0,
        duration: 3,
        width: 0.84,
        props: { text: 'Make *every* frame count', size: 96, mode: 'word', reveal: 'springPop', karaoke: true },
      }),
    ]);
    const early = renderPixels(spec, 0.08);
    const late = renderPixels(spec, 2.6);
    expect(paintedFraction(early), 'kinetic text frame is painted').toBeGreaterThan(0.5);
    expect(opaqueFraction(late), 'settled frame is a solid plate').toBeGreaterThan(0.95);
    expect(pixelDifference(early, late), 'the reveal changed the pixels').toBeGreaterThan(0);

    const typed = specWith([
      layer('background', { duration: 2, props: { variant: 'solid' } }),
      layer('kineticText', { start: 0, duration: 2, props: { text: 'TYPING', size: 100, reveal: 'typewriter' } }),
    ]);
    expect(pixelDifference(renderPixels(typed, 0.2), renderPixels(typed, 1.8))).toBeGreaterThan(0);
  });

  it('animates a bento card (progress + sparkline grow)', () => {
    const spec = specWith([
      layer('background', { duration: 3, props: { variant: 'radial' } }),
      layer('bentoCard', {
        start: 0,
        duration: 3,
        x: 0,
        y: 0,
        width: 0.4,
        height: 0.3,
        props: { kicker: 'SPEED', metric: '3.1x', subtitle: 'faster exports', icon: 'spark', progress: 0.8, sparkline: [2, 4, 3, 6, 5, 9] },
      }),
    ]);
    const start = renderPixels(spec, 0.15);
    const end = renderPixels(spec, 2.7);
    expect(paintedFraction(start), 'bento frame is painted').toBeGreaterThan(0.5);
    expect(opaqueFraction(end), 'settled bento frame is a solid plate').toBeGreaterThan(0.95);
    expect(pixelDifference(start, end), 'bento progress/sparkline grew').toBeGreaterThan(0);
  });

  it('grows bar and line charts with spring/progressive draw-on', () => {
    const bars = specWith([
      layer('background', { duration: 3, props: { variant: 'linear' } }),
      layer('barChart', { start: 0, duration: 3, width: 0.6, height: 0.4, props: { title: 'Output', labels: ['Mon', 'Tue', 'Wed'], values: [8, 14, 21], unit: 'k' } }),
    ]);
    const barsEarly = renderPixels(bars, 0.1);
    const barsLate = renderPixels(bars, 2.8);
    expect(pixelDifference(barsEarly, barsLate)).toBeGreaterThan(0);

    const lines = specWith([
      layer('background', { duration: 3, props: { variant: 'linear' } }),
      layer('lineChart', { start: 0, duration: 3, width: 0.6, height: 0.4, props: { title: 'Growth', values: [1, 3, 2, 6, 9], labels: ['a', 'b', 'c', 'd', 'e'], unit: '%', showEndpoint: true } }),
    ]);
    const lineEarly = renderPixels(lines, 0.1);
    const lineLate = renderPixels(lines, 2.8);
    expect(pixelDifference(lineEarly, lineLate)).toBeGreaterThan(0);
  });

  // 15 layer kinds x several timestamps through the software rasteriser is
  // genuinely heavy (~10s alone); a 90s budget keeps it honest under the
  // parallel full-suite load instead of flaking on a 20s default.
  it('draws every declared layer kind without throwing', { timeout: 90_000 }, () => {
    const kinds: MotionSceneLayerKind[] = [
      'background', 'gridBackground', 'particleField', 'kineticText', 'bentoCard', 'codeBlock',
      'terminalWindow', 'barChart', 'lineChart', 'counter', 'badge', 'vectorShape', 'arrowCallout',
      'deviceMockup', 'cursorClick',
    ];
    const propsFor: Record<MotionSceneLayerKind, Record<string, unknown>> = {
      background: { variant: 'radial', angle: 118 },
      gridBackground: { spacing: 64, perspective: 'perspective', scrollSpeed: 0.4, dot: false },
      particleField: { count: 24, style: 'confetti', speed: 0.4, seed: 7 },
      kineticText: { text: 'Hello *world*', size: 90, mode: 'word', reveal: 'springPop', karaoke: true },
      bentoCard: { kicker: 'KICK', metric: '42', subtitle: 'sub', icon: 'chart', progress: 0.6, sparkline: [1, 3, 2, 5] },
      codeBlock: { filename: 'a.js', language: 'javascript', code: 'const a = 1; // hi', reveal: 'chars', highlightLines: [1] },
      terminalWindow: { title: 'zsh', prompt: '$', lines: ['run', 'done'], reveal: 'lines', cursor: true },
      barChart: { title: 'Bars', labels: ['a', 'b'], values: [3, 7], unit: '' },
      lineChart: { title: 'Line', values: [1, 4, 2, 6], labels: ['a', 'b', 'c', 'd'], showEndpoint: true },
      counter: { from: 0, to: 128, prefix: '', suffix: '%', label: 'faster', decimals: 0, size: 120 },
      badge: { text: 'NEW', variant: 'pill' },
      vectorShape: { shape: 'star', fill: 'accent', stroke: true },
      arrowCallout: { from: { x: -0.3, y: 0.2 }, to: { x: 0.3, y: -0.1 }, label: 'flows to', curve: 0.2 },
      deviceMockup: { device: 'browser', title: 'mitti.dev', lines: ['one', 'two', 'three'] },
      cursorClick: { waypoints: [{ x: -0.2, y: 0.3, t: 0 }, { x: 0.2, y: -0.1, t: 0.7 }], clickAt: 0.8, label: 'click' },
    };
    for (const kind of kinds) {
      const spec = specWith([
        layer('background', { duration: 2, props: { variant: 'linear' } }),
        layer(kind, { start: 0, duration: 2, width: 0.6, height: 0.4, props: propsFor[kind] }),
      ]);
      const ctx = renderPixels(spec, 1.2, { width: 270, height: 480 });
      const backgroundOnly = renderPixels(specWith([layer('background', { duration: 2, props: { variant: 'linear' } })]), 1.2, { width: 270, height: 480 });
      expect(pixelDifference(ctx, backgroundOnly), `${kind} should paint pixels over the background`).toBeGreaterThan(0);
    }
  });

  it('applies instance.params overrides to layer props', () => {
    const spec = specWith(
      [
        layer('background', { duration: 2, props: { variant: 'solid' } }),
        layer('kineticText', { start: 0, duration: 2, props: { text: 'ALPHA', size: 110, reveal: 'fade' } }),
      ],
      { paramSchema: [{ key: 'text', label: 'Text', type: 'text', default: 'ALPHA' }] },
    );
    const alpha = renderPixels(spec, 1.5, { params: { text: 'ALPHA' } });
    const beta = renderPixels(spec, 1.5, { params: { text: 'BETA' } });
    expect(pixelDifference(alpha, beta)).toBeGreaterThan(0);
    // Param schema defaults are honoured when the instance omits the key.
    expect(pixelDifference(renderPixels(spec, 1.5, { params: {} }), alpha)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// determinism + robustness
// ---------------------------------------------------------------------------

describe('sceneDsl determinism and robustness', () => {
  const spec = specWith(
    [
      layer('background', { duration: 4, props: { variant: 'linear', angle: 118 } }),
      layer('gridBackground', { duration: 4, opacity: 0.5, props: { spacing: 72, perspective: 'flat', scrollSpeed: 0.5 } }),
      layer('particleField', { duration: 4, props: { count: 30, style: 'dust', speed: 0.3, seed: 11 } }),
      layer('kineticText', { start: 0.2, duration: 3.4, props: { text: 'DETERMINISTIC', size: 84, reveal: 'springPop' } }),
    ],
    { camera: { zoom: [{ t: 0, v: 1.05 }, { t: 4, v: 1, ease: 'easeOut' }] } },
  );

  it('paints identical pixels for the same input and different pixels across time', () => {
    const first = renderPixels(spec, 1.4);
    const second = renderPixels(spec, 1.4);
    expect(hashPixels(first)).toBe(hashPixels(second));
    expect(pixelDifference(first, second)).toBe(0);

    const other = renderPixels(spec, 2.9);
    expect(hashPixels(other)).not.toBe(hashPixels(first));
    expect(pixelDifference(first, other)).toBeGreaterThan(0);
  });

  it('never throws on a missing, empty or malformed spec', () => {
    const ctx = new PixelCanvasContext(64, 64) as unknown as CanvasRenderingContext2D;
    const duration = 2;
    const size = { width: 64, height: 64 };
    const malformed: unknown[] = [
      undefined,
      null,
      {},
      { templateId: CUSTOM_SCENE_TEMPLATE_ID, params: {} },
      { templateId: CUSTOM_SCENE_TEMPLATE_ID, params: null, sceneSpec: null },
      { templateId: CUSTOM_SCENE_TEMPLATE_ID, params: {}, sceneSpec: { version: 1, title: 'x', layers: 'nope' } },
      { templateId: CUSTOM_SCENE_TEMPLATE_ID, params: {}, sceneSpec: { version: 1, title: 'x', layers: [] } },
      {
        templateId: CUSTOM_SCENE_TEMPLATE_ID,
        params: { intensity: Number.NaN, accent: 42 },
        sceneSpec: {
          version: 1,
          title: null,
          theme: 'warm',
          layers: [
            { kind: 'not-a-kind', start: 0, duration: 1, props: {} },
            { kind: 'kineticText', start: Number.NaN, duration: Number.NaN, props: null },
            { kind: 'barChart', start: 0, duration: 1, width: 'wide', height: Number.POSITIVE_INFINITY, props: { values: 'nope', labels: 7 } },
            { kind: 'vectorShape', start: 0, duration: 1, props: { shape: 12, fill: {}, stroke: null } },
          ],
        },
      },
    ];
    for (const entry of malformed) {
      expect(() => renderSceneSpec(ctx, entry as MotionInstance, Number.NaN, Number.NaN, size)).not.toThrow();
    }
    // A spec with no drawable layers leaves the frame untouched.
    const blank = new PixelCanvasContext(48, 48);
    renderSceneSpec(
      blank as unknown as CanvasRenderingContext2D,
      { templateId: CUSTOM_SCENE_TEMPLATE_ID, params: {}, in: 'easeOut', out: 'easeIn', sceneSpec: { version: 1, title: 'x', theme: THEME, layers: [] } },
      0.5,
      duration,
      { width: 48, height: 48 },
    );
    expect(countTransparent(blank, 250)).toBe(PIXEL_TOTAL(blank));
  });
});

// ---------------------------------------------------------------------------
// compiler fallback integration (validator-shaped)
// ---------------------------------------------------------------------------

describe('sceneDsl draws the compiler fallback scenes', () => {
  const request = {
    prompt: '30 second product launch reel with metrics, a code walkthrough and a strong call to action',
    durationSec: 30,
    aspect: '9:16' as MotionReelAspect,
  };
  const beat = synthesiseBeatSheet(request);
  const theme = synthesiseTheme(beat);
  const specs = beat.scenes.map((scene) => synthesiseSceneSpec({ scene, theme, aspect: '9:16' }));

  it('synthesises a real spec for every archetype with layers', () => {
    expect(specs.length).toBeGreaterThanOrEqual(3);
    for (const spec of specs) {
      expect(spec.layers.length).toBeGreaterThan(0);
      expect(spec.theme.accent.length).toBeGreaterThan(0);
    }
  });

  it('passes the Stage-4 shape checks at all five sample timestamps', () => {
    for (const spec of specs) {
      const duration = specDuration(spec);
      const instance = instanceOf(spec);
      for (const progress of [0.05, 0.25, 0.5, 0.75, 0.95]) {
        // The compiler validates at the scene's own design-space stage size
        // (`designSpaceFor(aspect)`), so mirror that here.
        const recorder = createRecordingContext(1080, 1920);
        renderSceneSpec(recorder.ctx, instance, progress * duration, duration, { width: 1080, height: 1920 });
        const where = `${spec.title} @ progress ${progress}`;
        expect(recorder.stats.errors, where).toEqual([]);
        expect(recorder.stats.nanArgs, where).toEqual([]);
        expect(recorder.stats.visiblePaintOps, where).toBeGreaterThanOrEqual(2);
        expect(recorder.stats.totalOps, where).toBeLessThan(20_000);
        expect(recorder.stats.backgroundFills, where).toBeGreaterThanOrEqual(1);
        if (recorder.stats.textDraws > 0) {
          // The validator only rejects a frame when *every* text run is outside.
          expect(
            recorder.stats.textInsideBounds,
            `${where} text bounds (draws=${recorder.stats.textDraws})`,
          ).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });

  it('rasterises non-blank, moving frames for every fallback scene', () => {
    for (const spec of specs) {
      const duration = specDuration(spec);
      const early = renderPixels(spec, duration * 0.1, { width: 180, height: 320 });
      const late = renderPixels(spec, duration * 0.9, { width: 180, height: 320 });
      expect(opaqueFraction(early), `${spec.title} background plate at 10%`).toBeGreaterThan(0.95);
      expect(pixelDifference(early, late), `${spec.title} should animate between frames`).toBeGreaterThan(0);
    }
  });

  it('renders the same fallback scene identically on a second run', () => {
    for (const spec of specs) {
      const duration = specDuration(spec);
      const a = renderPixels(spec, duration * 0.5, { width: 180, height: 320 });
      const b = renderPixels(spec, duration * 0.5, { width: 180, height: 320 });
      expect(hashPixels(a)).toBe(hashPixels(b));
    }
  });
});
