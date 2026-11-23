/**
 * Built-in programmatic starter reels — zero API keys required.
 *
 * These are the "open the AI Reel Studio and press play" experience: four real
 * multi-scene reels, written by hand, that exercise both engines and every part
 * of the pipeline (multi-file `require`, the frozen `mm` SDK, deterministic
 * rendering, Inspector parameters, Code Studio editing and 60fps export).
 *
 * They double as living documentation: each module is small enough to read in
 * the Code Studio and shows the shape the 4-stage compiler generates, so a user
 * can start from a working reel instead of a blank editor.
 *
 * Everything here is pure data + pure code: no network, no keys, no timers.
 */
import {
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  type MotionInstance,
  type MotionParamSchema,
  type MotionSceneSpec,
  type MotionScriptFile,
  type MotionScriptModule,
} from '../../core/types';

/** One clickable starter reel in the AI Reel Studio gallery. */
export interface ProgrammaticPreset {
  id: string;
  title: string;
  description: string;
  engine: 'code-sdk' | 'scene-dsl';
  durationSec: number;
  /** Ready to store on a clip / turn into one `add_motion` op. */
  build(): Partial<MotionInstance>;
  /**
   * Optional Mode 1 (Scene DSL) variant of the same reel, for showcases where a
   * declarative spec is the better teaching example.
   */
  buildSceneSpec?(): Partial<MotionInstance>;
}

const THEME_SOURCE = `// Shared design tokens for this reel.
module.exports = {
  bgPrimary: '#0f0e0d',
  bgSecondary: '#12100e',
  surface: '#1b1816',
  border: '#2e2925',
  textPrimary: '#f3ede4',
  textMuted: '#a89e93',
  accent: '#ff6a1a',
  accentBright: '#f0a077',
  fontDisplay: 'Bricolage Grotesque',
  fontBody: 'Bricolage Grotesque',
  fontMono: 'JetBrains Mono',
};
`;

const HELPERS_SOURCE = `// Shared helpers. Deterministic only: no Date.now, no Math.random.
function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}
function mix(a, b, t) {
  return a + (b - a) * clamp01(t);
}
function easeOutCubic(t) {
  const p = clamp01(t);
  return 1 - Math.pow(1 - p, 3);
}
function easeInOutCubic(t) {
  const p = clamp01(t);
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}
function segment(progress, index, count) {
  const span = 1 / Math.max(1, count);
  return clamp01((progress - index * span) / span);
}
function appear(progress, start, span) {
  return clamp01((progress - start) / Math.max(0.0001, span));
}
function leave(progress, at, span) {
  return clamp01((at - progress) / Math.max(0.0001, span));
}
module.exports = { clamp01, mix, easeOutCubic, easeInOutCubic, segment, appear, leave };
`;

/** Master composition that switches between the reel's scenes by progress. */
function masterSource(sceneCount: number): string {
  const requires = Array.from({ length: sceneCount }, (_, index) => `const scene${index + 1} = require('./scenes/scene${index + 1}.js');`).join('\n');
  const list = Array.from({ length: sceneCount }, (_, index) => `scene${index + 1}`).join(', ');
  return `const theme = require('./theme.js');
const helpers = require('./helpers.js');
${requires}

const SCENES = [${list}];

function render(api) {
  const total = SCENES.length;
  const scaled = helpers.clamp01(api.progress) * total;
  const index = Math.min(total - 1, Math.floor(scaled));
  const local = scaled - index;
  const scene = SCENES[Math.max(0, index)];
  if (!scene || typeof scene.render !== 'function') return;
  scene.render(Object.assign({}, api, { theme: theme, helpers: helpers, local: local, sceneIndex: index, sceneCount: total }));
}

module.exports = { render };
`;
}

interface SceneSpec {
  title: string;
  code: string;
}

interface ModuleInput {
  title: string;
  durationSec: number;
  scenes: SceneSpec[];
  params: MotionParamSchema[];
}

/** Assemble a complete, valid MotionScriptModule from scene sources. */
function buildModule(input: ModuleInput): MotionScriptModule {
  const files: MotionScriptFile[] = [
    { path: 'theme.js', role: 'theme', code: THEME_SOURCE },
    { path: 'helpers.js', role: 'helpers', code: HELPERS_SOURCE },
    ...input.scenes.map((scene, index) => ({
      path: `scenes/scene${index + 1}.js`,
      role: 'scene' as const,
      code: scene.code,
    })),
    { path: 'masterComposition.js', role: 'entry' as const, code: masterSource(input.scenes.length) },
  ];
  const span = input.durationSec / input.scenes.length;
  return {
    version: 1,
    title: input.title,
    entry: 'masterComposition.js',
    files,
    paramSchema: input.params,
    scenes: input.scenes.map((scene, index) => ({
      id: `scene-${index + 1}`,
      title: scene.title,
      start: Math.round(index * span * 100) / 100,
      duration: Math.round(span * 100) / 100,
    })),
  };
}

function clipFrom(module: MotionScriptModule, params: Record<string, string | number | boolean>): Partial<MotionInstance> {
  return {
    templateId: CUSTOM_SCRIPT_TEMPLATE_ID,
    params: { ...params },
    in: 'easeOut',
    out: 'easeIn',
    scriptModule: module,
  };
}

const ACCENT_PARAM: MotionParamSchema = {
  key: 'accent',
  label: 'Accent',
  type: 'color',
  default: '#ff6a1a',
};
const INTENSITY_PARAM: MotionParamSchema = {
  key: 'intensity',
  label: 'Motion intensity',
  type: 'number',
  default: 1,
  min: 0.3,
  max: 2,
  step: 0.05,
};
const HEADLINE_PARAM: MotionParamSchema = {
  key: 'headline',
  label: 'Headline',
  type: 'text',
  default: '',
};

// ---------------------------------------------------------------------------
// Reel 1 — SaaS Product Launch
// ---------------------------------------------------------------------------

const SAAS_SCENE_1 = `const theme = require('../theme.js');

function render(api) {
  const { ctx, mm, t, local, params, helpers } = api;
  const intensity = mm.clamp(params.intensity || 1, 0.3, 2);
  mm.bg.gradient(ctx, { from: theme.bgSecondary, to: theme.bgPrimary, angle: 118 });
  mm.bg.particles(ctx, { count: 44, seed: 7, speed: 0.35, style: 'dust', time: t, color: theme.accent });
  mm.withCamera(ctx, { zoom: 1 + 0.08 * helpers.easeOutCubic(local), y: 18 * (1 - local) }, function () {
    const wordProgress = mm.stagger(local, 0, 3, { step: 0.12, stagger: 0.1 });
    mm.text.kinetic(ctx, params.headline || 'SHIP FASTER', {
      x: mm.stage.cx, y: mm.stage.cy - 30, size: 148, color: theme.textPrimary,
      progress: wordProgress, mode: 'word', align: 'center'
    });
    mm.text.badge(ctx, 'MITTIMOTION 3.0', {
      x: mm.stage.cx, y: mm.stage.cy + 120, size: 34, color: theme.textPrimary, bg: theme.accent
    });
  });
  mm.draw.lineWipe(ctx, {
    x: mm.stage.cx - 220, y: mm.stage.cy + 190, width: 440 * helpers.easeOutCubic(local),
    color: theme.accent, thickness: 6 * intensity
  });
}
module.exports = { render };
`;

const SAAS_SCENE_2 = `const theme = require('../theme.js');

const CELLS = [
  { kicker: 'EXPORT', metric: '60 fps', subtitle: 'frame-accurate' },
  { kicker: 'SETUP', metric: '0 keys', subtitle: 'local first' },
  { kicker: 'COST', metric: '$0', subtitle: 'no subscription' }
];

function render(api) {
  const { ctx, mm, t, local, helpers } = api;
  mm.bg.gradient(ctx, { from: theme.bgPrimary, to: theme.bgSecondary, angle: 300 });
  mm.bg.grid(ctx, { spacing: 72, scroll: t * 24, alpha: 0.16, color: theme.border });
  const boxWidth = mm.stage.width * 0.72;
  const boxHeight = mm.stage.height * 0.34;
  mm.ui.bentoGrid(ctx, {
    x: mm.stage.cx - boxWidth / 2,
    y: mm.stage.cy - boxHeight / 2,
    width: boxWidth, height: boxHeight, cells: CELLS, columns: 3, gap: 28,
    theme: theme, progress: helpers.easeOutCubic(local)
  });
  mm.text.title(ctx, 'One timeline, every surface', {
    x: mm.stage.cx, y: mm.stage.cy - boxHeight * 0.85, size: 58, color: theme.textMuted, align: 'center'
  });
}
module.exports = { render };
`;

const SAAS_SCENE_3 = `const theme = require('../theme.js');

function render(api) {
  const { ctx, mm, t, local, params, helpers } = api;
  const accent = params.accent || theme.accent;
  mm.bg.gradient(ctx, { from: theme.bgSecondary, to: theme.bgPrimary, angle: 45 });
  mm.bg.particles(ctx, { count: 30, seed: 21, speed: 0.5, style: 'confetti', time: t, color: accent });
  const pop = mm.spring(local, { stiffness: 150, damping: 14 });
  mm.withCamera(ctx, { zoom: 1 + 0.06 * pop, shake: 0 }, function () {
    mm.text.title(ctx, 'Start creating today', {
      x: mm.stage.cx, y: mm.stage.cy - 20, size: 132, color: theme.textPrimary, align: 'center', weight: 700
    });
  });
  mm.text.badge(ctx, 'FREE · LOCAL · FAST', {
    x: mm.stage.cx, y: mm.stage.cy + 110, size: 36, color: theme.textPrimary, bg: accent
  });
  mm.ui.cursor(ctx, {
    x: mm.stage.cx + 210 * helpers.easeOutCubic(local), y: mm.stage.cy + 96,
    progress: helpers.appear(local, 0.45, 0.3), click: helpers.appear(local, 0.7, 0.2), size: 46, color: theme.textPrimary
  });
}
module.exports = { render };
`;

// ---------------------------------------------------------------------------
// Reel 2 — Developer CLI & Code Walkthrough
// ---------------------------------------------------------------------------

const CLI_SCENE_1 = `const theme = require('../theme.js');

const LINES = [
  '$ mitti render --reel launch.mp4',
  '  beat sheet .......... 5 scenes',
  '  design tokens ....... locked',
  '  scene scripts ....... 5 written',
  '  frame validator ..... 5/5 verified'
];

function render(api) {
  const { ctx, mm, t, local, helpers } = api;
  mm.bg.gradient(ctx, { from: theme.bgSecondary, to: theme.bgPrimary, angle: 200 });
  mm.bg.grid(ctx, { spacing: 64, scroll: t * 18, alpha: 0.14, color: theme.border });
  const width = mm.stage.width * 0.74;
  const height = mm.stage.height * 0.52;
  mm.ui.terminal(ctx, {
    x: mm.stage.cx - width / 2, y: mm.stage.cy - height / 2,
    width: width, height: height, title: 'zsh — mitti', lines: LINES,
    reveal: helpers.easeOutCubic(local), theme: theme
  });
  mm.text.title(ctx, 'Any model, one pipeline', {
    x: mm.stage.cx, y: mm.stage.cy + height * 0.75, size: 52, color: theme.textMuted, align: 'center'
  });
}
module.exports = { render };
`;

const CLI_SCENE_2 = `const theme = require('../theme.js');

const CODE = [
  'export function render(api) {',
  '  const { mm, ctx, t, progress } = api;',
  '  mm.bg.gradient(ctx, { from: theme.bgPrimary });',
  '  mm.text.kinetic(ctx, headline, {',
  '    x: mm.stage.cx, progress, size: 132',
  '  });',
  '  return mm.chart.bars(ctx, series);',
  '}'
].join('\\n');

function render(api) {
  const { ctx, mm, t, local, helpers } = api;
  mm.bg.gradient(ctx, { from: theme.bgPrimary, to: theme.bgSecondary, angle: 160 });
  const width = mm.stage.width * 0.68;
  const height = mm.stage.height * 0.56;
  mm.withCamera(ctx, { zoom: 1 + 0.05 * helpers.easeOutCubic(local), x: 0, y: 0 }, function () {
    mm.ui.codeWindow(ctx, {
      x: mm.stage.cx - width / 2, y: mm.stage.cy - height / 2,
      width: width, height: height, filename: 'scenes/scene1.js', language: 'javascript',
      code: CODE, reveal: helpers.easeOutCubic(local), startLine: 1, highlightLines: [3, 4], theme: theme
    });
  });
  mm.text.badge(ctx, 'LIVE CODE STUDIO', {
    x: mm.stage.cx, y: mm.stage.cy + height * 0.62, size: 30, color: theme.textPrimary, bg: theme.accent
  });
}
module.exports = { render };
`;

const CLI_SCENE_3 = `const theme = require('../theme.js');

function render(api) {
  const { ctx, mm, t, local, helpers } = api;
  mm.bg.gradient(ctx, { from: theme.bgSecondary, to: theme.bgPrimary, angle: 20 });
  const growth = helpers.easeOutCubic(local);
  mm.chart.bars(ctx, {
    x: mm.stage.cx - mm.stage.width * 0.28, y: mm.stage.cy - 60,
    width: mm.stage.width * 0.34, height: mm.stage.height * 0.36,
    labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], values: [12, 19, 15, 24, 31],
    progress: growth, unit: 'clips', theme: theme
  });
  mm.chart.ringProgress(ctx, {
    x: mm.stage.cx + mm.stage.width * 0.2, y: mm.stage.cy + 40, radius: 96,
    progress: growth, color: theme.accent, trackColor: theme.border, label: 'DONE', theme: theme
  });
  mm.text.title(ctx, 'Automated, then verified', {
    x: mm.stage.cx, y: mm.stage.cy - mm.stage.height * 0.3, size: 58, color: theme.textPrimary, align: 'center'
  });
}
module.exports = { render };
`;

// ---------------------------------------------------------------------------
// Reel 3 — Startup Metrics & Bento Showcase
// ---------------------------------------------------------------------------

const METRICS_SCENE_1 = `const theme = require('../theme.js');

function render(api) {
  const { ctx, mm, t, local, params } = api;
  mm.bg.gradient(ctx, { from: theme.bgPrimary, to: theme.bgSecondary, angle: 135 });
  mm.bg.grid(ctx, { spacing: 80, scroll: t * 12, alpha: 0.12, color: theme.border, dot: true });
  mm.text.title(ctx, params.headline || 'Numbers that moved', {
    x: mm.stage.cx, y: mm.stage.cy - 40, size: 96, color: theme.textPrimary, align: 'center'
  });
  mm.draw.lineWipe(ctx, {
    x: mm.stage.cx - 260, y: mm.stage.cy + 40, width: 520 * local, color: theme.accent, thickness: 8
  });
}
module.exports = { render };
`;

const METRICS_SCENE_2 = `const theme = require('../theme.js');

function render(api) {
  const { ctx, mm, t, local, params, helpers } = api;
  const accent = params.accent || theme.accent;
  mm.bg.gradient(ctx, { from: theme.bgSecondary, to: theme.bgPrimary, angle: 300 });
  const progress = helpers.easeOutCubic(local);
  mm.text.counter(ctx, {
    x: mm.stage.cx, y: mm.stage.cy - 120, from: 0, to: 128, progress: progress,
    suffix: '%', label: 'faster exports', size: 240, color: accent
  });
  mm.chart.sparkline(ctx, {
    x: mm.stage.cx - mm.stage.width * 0.3, y: mm.stage.cy + 60,
    width: mm.stage.width * 0.6, height: mm.stage.height * 0.22,
    values: [4, 9, 7, 14, 18, 16, 26, 31, 42], progress: progress, color: accent, theme: theme
  });
}
module.exports = { render };
`;

const METRICS_SCENE_3 = `const theme = require('../theme.js');

const CELLS = [
  { kicker: 'RETENTION', metric: '87%', subtitle: 'first 3 seconds' },
  { kicker: 'OUTPUT', metric: '148', subtitle: 'clips this week' },
  { kicker: 'REVIEW', metric: '2.1x', subtitle: 'faster approvals' },
  { kicker: 'COST', metric: '$0', subtitle: 'local rendering' }
];

function render(api) {
  const { ctx, mm, t, local, helpers } = api;
  mm.bg.gradient(ctx, { from: theme.bgPrimary, to: theme.bgSecondary, angle: 118 });
  const width = mm.stage.width * 0.78;
  const height = mm.stage.height * 0.4;
  mm.ui.bentoGrid(ctx, {
    x: mm.stage.cx - width / 2, y: mm.stage.cy - height / 2,
    width: width, height: height, cells: CELLS, columns: 4, gap: 24, theme: theme,
    progress: helpers.easeOutCubic(local)
  });
  mm.text.badge(ctx, 'MEASURED, NOT GUESSED', {
    x: mm.stage.cx, y: mm.stage.cy + height * 0.8, size: 30, color: theme.textPrimary, bg: theme.accent
  });
}
module.exports = { render };
`;

// ---------------------------------------------------------------------------
// Reel 4 — Kinetic Manifesto
// ---------------------------------------------------------------------------

const MANIFESTO_SCENE_1 = `const theme = require('../theme.js');

function render(api) {
  const { ctx, mm, t, local, params, helpers } = api;
  mm.bg.gradient(ctx, { from: theme.bgSecondary, to: theme.bgPrimary, angle: 70 });
  mm.bg.particles(ctx, { count: 38, seed: 5, speed: 0.28, style: 'dust', time: t, color: theme.accentBright });
  mm.withCamera(ctx, { zoom: 1 + 0.1 * helpers.easeOutCubic(local) }, function () {
    const wordProgress = mm.stagger(local, 0, 4, { step: 0.14, stagger: 0.12 });
    mm.text.kinetic(ctx, params.headline || 'MAKE IT MOVE', {
      x: mm.stage.cx, y: mm.stage.cy, size: 176, color: theme.textPrimary,
      progress: wordProgress, mode: 'word', align: 'center'
    });
  });
  mm.draw.glowCircle(ctx, mm.stage.cx, mm.stage.cy, 420 * local, theme.accent, { alpha: 0.18 });
}
module.exports = { render };
`;

const MANIFESTO_SCENE_2 = `const theme = require('../theme.js');

const WORDS = ['CUT', 'ARRANGE', 'ANIMATE', 'EXPORT'];

function render(api) {
  const { ctx, mm, t, local, helpers } = api;
  mm.bg.gradient(ctx, { from: theme.bgPrimary, to: theme.bgSecondary, angle: 250 });
  mm.bg.grid(ctx, { spacing: 56, scroll: -t * 20, alpha: 0.18, color: theme.border });
  WORDS.forEach(function (word, index) {
    const p = helpers.appear(local, index * 0.16, 0.4) * helpers.leave(local, 0.86 + index * 0.02, 0.14);
    mm.text.title(ctx, word, {
      x: mm.stage.cx + (index - 1.5) * mm.stage.width * 0.18,
      y: mm.stage.cy + 40 - 60 * p,
      size: 64, color: index === 1 ? theme.accent : theme.textPrimary, align: 'center', alpha: p
    });
  });
  mm.draw.lineWipe(ctx, {
    x: mm.stage.cx - 420, y: mm.stage.cy + 150, width: 840 * helpers.easeOutCubic(local),
    color: theme.accent, thickness: 4
  });
}
module.exports = { render };
`;

const MANIFESTO_SCENE_3 = `const theme = require('../theme.js');

function render(api) {
  const { ctx, mm, t, local, helpers } = api;
  mm.bg.gradient(ctx, { from: theme.bgSecondary, to: theme.bgPrimary, angle: 320 });
  mm.bg.particles(ctx, { count: 26, seed: 33, speed: 0.6, style: 'confetti', time: t, color: theme.accent });
  const pop = mm.spring(local, { stiffness: 140, damping: 15 });
  mm.withCamera(ctx, { zoom: 1 + 0.08 * pop, shake: 0 }, function () {
    mm.text.title(ctx, 'Your turn', {
      x: mm.stage.cx, y: mm.stage.cy - 30, size: 172, color: theme.textPrimary, align: 'center'
    });
  });
  mm.text.badge(ctx, 'OPEN THE AI REEL STUDIO', {
    x: mm.stage.cx, y: mm.stage.cy + 120, size: 32, color: theme.textPrimary, bg: theme.accent
  });
  mm.ui.cursor(ctx, {
    x: mm.stage.cx + 260 * helpers.easeOutCubic(local), y: mm.stage.cy + 104,
    progress: helpers.appear(local, 0.4, 0.3), click: helpers.appear(local, 0.66, 0.2), size: 48, color: theme.textPrimary
  });
}
module.exports = { render };
`;

// ---------------------------------------------------------------------------
// Mode 1 variant (hand-written Scene DSL spec, shared by the showcases below)
// ---------------------------------------------------------------------------

/**
 * A compact, real SceneSpec: background + grid + kinetic headline + bento row.
 * Used as the `buildSceneSpec()` variant so the gallery can demonstrate Mode 1
 * producing the same kind of reel declaratively.
 */
function showcaseSceneSpec(headline: string, metrics: Array<{ kicker: string; metric: string; subtitle: string }>): MotionSceneSpec {
  return {
    version: 1,
    title: headline,
    theme: {
      bgPrimary: '#0f0e0d',
      bgSecondary: '#12100e',
      surface: '#1b1816',
      border: '#2e2925',
      textPrimary: '#f3ede4',
      textMuted: '#a89e93',
      accent: '#ff6a1a',
      accentBright: '#f0a077',
      fontDisplay: 'Bricolage Grotesque',
      fontBody: 'Bricolage Grotesque',
      fontMono: 'JetBrains Mono',
    },
    camera: {
      zoom: [
        { t: 0, v: 1.04 },
        { t: 3, v: 1, ease: 'easeOut' },
      ],
      y: [
        { t: 0, v: 0.01 },
        { t: 6, v: -0.01, ease: 'easeInOut' },
      ],
    },
    layers: [
      { id: 'bg', kind: 'background', start: 0, duration: 6, props: { variant: 'linear', angle: 118 } },
      { id: 'grid', kind: 'gridBackground', start: 0, duration: 6, opacity: 0.5, props: { spacing: 72, scrollSpeed: 0.4, dot: true } },
      {
        id: 'headline',
        kind: 'kineticText',
        start: 0.1,
        duration: 5.4,
        y: -0.3,
        width: 0.8,
        enter: { type: 'springPop', duration: 0.6, stagger: 0.1, stiffness: 150, damping: 16 },
        exit: { type: 'fade', duration: 0.4 },
        props: { text: headline, size: 104, mode: 'word', reveal: 'springPop', align: 'center', karaoke: true },
      },
      ...metrics.slice(0, 3).map((cell, index) => ({
        id: `card-${index + 1}`,
        kind: 'bentoCard' as const,
        start: 0.3 + index * 0.15,
        duration: 5 - index * 0.15,
        x: -0.28 + index * 0.28,
        y: 0.08,
        width: 0.26,
        height: 0.32,
        enter: { type: 'springPop' as const, duration: 0.6, delay: index * 0.09, stiffness: 150, damping: 16 },
        exit: { type: 'fade' as const, duration: 0.4 },
        props: { ...cell, progress: 0.35 + index * 0.2, sparkline: [3, 5, 4, 7, 6, 9] },
      })),
      {
        id: 'badge',
        kind: 'badge',
        start: 1.1,
        duration: 4.4,
        y: 0.3,
        enter: { type: 'slideUp', duration: 0.5 },
        exit: { type: 'fade', duration: 0.4 },
        props: { text: 'MITTIMOTION', variant: 'pill' },
      },
    ],
    paramSchema: [ACCENT_PARAM, HEADLINE_PARAM],
  };
}

/** Export the hand-written spec for tests/tools without going through a preset. */
export function showcaseSceneSpecForPreset(id: string): MotionSceneSpec | undefined {
  const preset = PROGRAMMATIC_PRESETS.find((entry) => entry.id === id);
  if (!preset?.buildSceneSpec) return undefined;
  return preset.buildSceneSpec().sceneSpec;
}

// ---------------------------------------------------------------------------
// The four reels
// ---------------------------------------------------------------------------

export const PROGRAMMATIC_PRESETS: ProgrammaticPreset[] = [
  {
    id: 'saas-launch',
    title: 'SaaS Product Launch Reel',
    description: 'Kinetic hook, bento feature grid and a camera-push call to action — the classic 15s launch.',
    engine: 'code-sdk',
    durationSec: 15,
    build() {
      const module = buildModule({
        title: 'SaaS Product Launch Reel',
        durationSec: 15,
        scenes: [
          { title: 'Hook', code: SAAS_SCENE_1 },
          { title: 'Feature bento', code: SAAS_SCENE_2 },
          { title: 'Call to action', code: SAAS_SCENE_3 },
        ],
        params: [HEADLINE_PARAM, ACCENT_PARAM, INTENSITY_PARAM],
      });
      return clipFrom(module, { headline: 'SHIP FASTER', accent: '#ff6a1a', intensity: 1 });
    },
    buildSceneSpec() {
      return {
        templateId: CUSTOM_SCENE_TEMPLATE_ID,
        params: { headline: 'SHIP FASTER' },
        in: 'easeOut',
        out: 'easeIn',
        sceneSpec: showcaseSceneSpec('SHIP FASTER', [
          { kicker: 'EXPORT', metric: '60 fps', subtitle: 'frame-accurate' },
          { kicker: 'SETUP', metric: '0 keys', subtitle: 'local first' },
          { kicker: 'COST', metric: '$0', subtitle: 'no subscription' },
        ]),
      };
    },
  },
  {
    id: 'cli-walkthrough',
    title: 'Developer CLI & Code Walkthrough',
    description: 'A terminal types the render command, a code window highlights the script, then the metrics land.',
    engine: 'code-sdk',
    durationSec: 15,
    build() {
      const module = buildModule({
        title: 'Developer CLI & Code Walkthrough',
        durationSec: 15,
        scenes: [
          { title: 'Terminal', code: CLI_SCENE_1 },
          { title: 'Code window', code: CLI_SCENE_2 },
          { title: 'Verified output', code: CLI_SCENE_3 },
        ],
        params: [ACCENT_PARAM, INTENSITY_PARAM],
      });
      return clipFrom(module, { accent: '#ff6a1a', intensity: 1 });
    },
  },
  {
    id: 'metrics-bento',
    title: 'Startup Metrics & Bento Showcase',
    description: 'A counting headline, an animated sparkline and a four-up bento grid of proof points.',
    engine: 'code-sdk',
    durationSec: 12,
    build() {
      const module = buildModule({
        title: 'Startup Metrics & Bento Showcase',
        durationSec: 12,
        scenes: [
          { title: 'Headline', code: METRICS_SCENE_1 },
          { title: 'The number', code: METRICS_SCENE_2 },
          { title: 'Proof points', code: METRICS_SCENE_3 },
        ],
        params: [HEADLINE_PARAM, ACCENT_PARAM],
      });
      return clipFrom(module, { headline: 'Numbers that moved', accent: '#ff6a1a' });
    },
    buildSceneSpec() {
      return {
        templateId: CUSTOM_SCENE_TEMPLATE_ID,
        params: { headline: 'Numbers that moved' },
        in: 'easeOut',
        out: 'easeIn',
        sceneSpec: showcaseSceneSpec('NUMBERS THAT MOVED', [
          { kicker: 'RETENTION', metric: '87%', subtitle: 'first 3 seconds' },
          { kicker: 'OUTPUT', metric: '148', subtitle: 'clips this week' },
          { kicker: 'REVIEW', metric: '2.1x', subtitle: 'faster approvals' },
        ]),
      };
    },
  },
  {
    id: 'kinetic-manifesto',
    title: 'Kinetic Manifesto Reel',
    description: 'Statement typography, a word-by-word grid beat and a closing prompt to start creating.',
    engine: 'code-sdk',
    durationSec: 12,
    build() {
      const module = buildModule({
        title: 'Kinetic Manifesto Reel',
        durationSec: 12,
        scenes: [
          { title: 'Statement', code: MANIFESTO_SCENE_1 },
          { title: 'The method', code: MANIFESTO_SCENE_2 },
          { title: 'Your turn', code: MANIFESTO_SCENE_3 },
        ],
        params: [HEADLINE_PARAM, ACCENT_PARAM, INTENSITY_PARAM],
      });
      return clipFrom(module, { headline: 'MAKE IT MOVE', accent: '#ff6a1a', intensity: 1 });
    },
  },
];

/** Look up one preset by id. */
export function getProgrammaticPreset(id: string): ProgrammaticPreset | undefined {
  return PROGRAMMATIC_PRESETS.find((preset) => preset.id === id);
}
