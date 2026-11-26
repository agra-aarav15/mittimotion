/**
 * The deterministic local fallbacks that make the compiler unbreakable.
 *
 * When the model is unavailable (no key, offline, CLI missing) or when a scene
 * still fails verification after its repair turns — the classic 3B-local-model
 * case — the compiler must still deliver a complete, good-looking, crash-free
 * reel. Everything here is pure, seeded and dependency-free, so it is both the
 * safety net and a usable product on its own (the 4 starter showcases are built
 * on the same layer vocabulary).
 *
 * The generated specs use exactly the layer/props vocabulary from ./prompts.ts,
 * so a fallback scene is indistinguishable from a model-written one to the
 * renderer, the Inspector and Code Studio.
 */
import type {
  MotionCameraTrack,
  MotionComponentHtml,
  MotionSceneLayer,
  MotionSceneSpec,
  MotionSceneTheme,
} from '../../core/types';
import {
  getMotionBlueprint,
  matchMotionBlueprint,
  type MotionBlueprintId,
} from './blueprints';
import { designSpaceFor } from './prompts';
import type {
  MotionBeatScene,
  MotionBeatSheet,
  MotionReelAspect,
  MotionReelRequest,
  MotionSceneArchetype,
} from './types';

/** Deterministic hash so ids and jitter are stable across runs. */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32: tiny, fast, deterministic. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ARCHETYPE_KEYWORDS: Array<{ archetype: MotionSceneArchetype; pattern: RegExp }> = [
  { archetype: 'code-walkthrough', pattern: /\b(code|coding|cli|terminal|sdk|api|developer|dev|deploy|javascript|python|typescript|command)\b/i },
  { archetype: 'metrics-chart', pattern: /\b(metric|metrics|growth|revenue|data|analytics|chart|kpi|mrr|conversion|benchmark)\b/i },
  { archetype: 'architecture-flow', pattern: /\b(architecture|system|pipeline|flow|workflow|infrastructure|stack|integration)\b/i },
  { archetype: 'product-bento', pattern: /\b(feature|features|product|app|ui|dashboard|bento)\b/i },
  { archetype: 'cta-outro', pattern: /\b(cta|sign ?up|subscribe|download|install|outro|join|start|free)\b/i },
];

/** Which archetypes the brief suggests, in priority order (deterministic). */
export function inferArchetypes(prompt: string): MotionSceneArchetype[] {
  const found: MotionSceneArchetype[] = [];
  for (const entry of ARCHETYPE_KEYWORDS) {
    if (entry.pattern.test(prompt) && !found.includes(entry.archetype)) found.push(entry.archetype);
  }
  const defaults: MotionSceneArchetype[] = [
    'kinetic-hook',
    'product-bento',
    'metrics-chart',
    'architecture-flow',
    'cta-outro',
  ];
  for (const archetype of defaults) {
    if (!found.includes(archetype)) found.push(archetype);
  }
  // The hook always opens, the outro always closes.
  return ['kinetic-hook', ...found.filter((entry) => entry !== 'kinetic-hook' && entry !== 'cta-outro'), 'cta-outro'];
}

/** Short, human title from the brief. */
export function reelTitleFrom(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Untitled motion reel';
  const first = clean.split(/[.!?]/)[0] ?? clean;
  const words = first.split(' ').slice(0, 7).join(' ');
  return words.length > 2 ? words : 'Untitled motion reel';
}

/** Split `total` into `count` contiguous scenes, the hook getting less time. */
export function planSceneDurations(total: number, count: number): number[] {
  const safeTotal = Number.isFinite(total) && total > 2 ? total : 15;
  const safeCount = Math.max(1, Math.min(7, Math.floor(count)));
  const weights: number[] = [];
  for (let index = 0; index < safeCount; index += 1) {
    if (index === 0) weights.push(0.75);
    else if (index === safeCount - 1) weights.push(0.9);
    else weights.push(1);
  }
  const weightSum = weights.reduce((sum, value) => sum + value, 0);
  const durations = weights.map((weight) => Math.round(((safeTotal * weight) / weightSum) * 10) / 10);
  // Absorb rounding drift into the longest scene so the sum is exact.
  const drift = Math.round((safeTotal - durations.reduce((sum, value) => sum + value, 0)) * 10) / 10;
  if (drift !== 0) {
    const longest = durations.indexOf(Math.max(...durations));
    durations[longest] = Math.round((durations[longest] + drift) * 10) / 10;
  }
  return durations.map((duration) => Math.max(0.5, duration));
}

/** A complete, deterministic beat sheet — used when no model can answer. */
export function synthesiseBeatSheet(request: MotionReelRequest): MotionBeatSheet {
  const prompt = request.prompt.trim();
  const bp = request.blueprintId ? getMotionBlueprint(request.blueprintId) : matchMotionBlueprint(prompt);
  const title = reelTitleFrom(prompt);
  const archetypes = inferArchetypes(prompt);
  const count = Math.max(3, Math.min(6, Math.round((request.durationSec || 15) / 5)));
  const durations = planSceneDurations(request.durationSec, count);
  const scenes: MotionBeatScene[] = [];
  let start = 0;
  const hookText = title.toUpperCase();
  for (let index = 0; index < durations.length; index += 1) {
    const archetype = archetypes[index % archetypes.length];
    const duration = durations[index];
    scenes.push({
      id: `scene-${index + 1}`,
      title: sceneTitleFor(archetype, index, count, title),
      start: Math.round(start * 100) / 100,
      duration,
      visualHook: sceneHookFor(archetype, hookText),
      sceneArchetype: archetype,
    });
    start += duration;
  }
  return {
    title,
    logline: prompt ? prompt.slice(0, 180) : `${title} — ${bp.tagline}`,
    blueprintId: bp.id,
    palette: {
      bgPrimary: bp.palette.bgPrimary,
      bgSecondary: bp.palette.bgSecondary,
      surface: bp.palette.surface,
      textPrimary: bp.palette.textPrimary,
      textMuted: bp.palette.textMuted,
      accent: bp.palette.accent,
      accentBright: bp.palette.accentBright,
    },
    typography: {
      display: bp.typography.display,
      body: bp.typography.body,
      mono: bp.typography.mono,
    },
    scenes,
  };
}

function sceneTitleFor(archetype: MotionSceneArchetype, index: number, count: number, title: string): string {
  switch (archetype) {
    case 'kinetic-hook':
      return `${title} — hook`;
    case 'product-bento':
      return 'Feature bento';
    case 'code-walkthrough':
      return 'Code walkthrough';
    case 'metrics-chart':
      return 'Metrics that matter';
    case 'architecture-flow':
      return 'How it fits together';
    case 'cta-outro':
      return index === count - 1 ? 'Call to action' : 'Payoff';
    default:
      return `Scene ${index + 1}`;
  }
}

function sceneHookFor(archetype: MotionSceneArchetype, hookText: string): string {
  switch (archetype) {
    case 'kinetic-hook':
      return `"${hookText}" snaps in word by word over a drifting grid, then the camera pushes in.`;
    case 'product-bento':
      return 'Three bento metric cards pop in on a spring stagger while the camera drifts.';
    case 'code-walkthrough':
      return 'A terminal types a command, then a syntax-highlighted code window reveals line by line.';
    case 'metrics-chart':
      return 'Bars grow on a spring while a counter ticks to its final value.';
    case 'architecture-flow':
      return 'Nodes fade in and arrows draw between them, tracing the flow left to right.';
    case 'cta-outro':
      return 'The headline holds, a badge lands, and the camera settles for the call to action.';
    default:
      return 'A layered motion beat.';
  }
}

/** Expand a beat palette into the full theme token set. */
export function synthesiseTheme(beat: MotionBeatSheet): MotionSceneTheme {
  const bp = getMotionBlueprint(beat.blueprintId);
  return {
    bgPrimary: beat.palette.bgPrimary,
    bgSecondary: beat.palette.bgSecondary,
    surface: beat.palette.surface,
    border: bp.palette.border || '#2e2925',
    textPrimary: beat.palette.textPrimary,
    textMuted: beat.palette.textMuted,
    accent: beat.palette.accent,
    accentBright: beat.palette.accentBright,
    fontDisplay: beat.typography.display,
    fontBody: beat.typography.body,
    fontMono: beat.typography.mono,
  };
}

// ---------------------------------------------------------------------------
// Local scene synthesis (per archetype)
// ---------------------------------------------------------------------------

interface LayerDraft {
  kind: MotionSceneLayer['kind'];
  start: number;
  duration: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  opacity?: number;
  enter?: MotionSceneLayer['enter'];
  exit?: MotionSceneLayer['exit'];
  props: Record<string, unknown>;
}

function layer(draft: LayerDraft, index: number): MotionSceneLayer {
  return {
    id: `${draft.kind}-${index + 1}`,
    kind: draft.kind,
    start: Math.max(0, Math.round(draft.start * 100) / 100),
    duration: Math.max(0.1, Math.round(draft.duration * 100) / 100),
    ...(draft.x !== undefined ? { x: draft.x } : {}),
    ...(draft.y !== undefined ? { y: draft.y } : {}),
    ...(draft.width !== undefined ? { width: draft.width } : {}),
    ...(draft.height !== undefined ? { height: draft.height } : {}),
    ...(draft.opacity !== undefined ? { opacity: draft.opacity } : {}),
    ...(draft.enter ? { enter: draft.enter } : {}),
    ...(draft.exit ? { exit: draft.exit } : {}),
    props: draft.props,
  };
}

function cameraFor(
  archetype: MotionSceneArchetype,
  duration: number,
  motionProfile: 'energetic' | 'steady' | 'minimal' = 'energetic',
): MotionCameraTrack {
  const mid = Math.round((duration / 2) * 100) / 100;
  const end = Math.round(duration * 100) / 100;
  if (motionProfile === 'minimal') {
    return {
      zoom: [
        { t: 0, v: 1 },
        { t: end, v: 1.03, ease: 'easeOut' },
      ],
    };
  }
  const zoomBoost = motionProfile === 'energetic' ? 1.12 : 1.05;
  switch (archetype) {
    case 'kinetic-hook':
      return {
        zoom: [
          { t: 0, v: 1.06 },
          { t: mid, v: 1, ease: 'easeOut' },
          { t: end, v: zoomBoost, ease: 'easeInOut' },
        ],
        y: [
          { t: 0, v: 0.01 },
          { t: end, v: -0.01, ease: 'easeInOut' },
        ],
      };
    case 'code-walkthrough':
      return {
        zoom: [
          { t: 0, v: 1 },
          { t: mid, v: 1.05, ease: 'easeInOut' },
          { t: end, v: 1.02 },
        ],
        x: [
          { t: 0, v: 0.01 },
          { t: end, v: -0.01, ease: 'easeInOut' },
        ],
      };
    case 'metrics-chart':
      return {
        zoom: [
          { t: 0, v: 1.02 },
          { t: end, v: 1, ease: 'easeOut' },
        ],
      };
    case 'cta-outro':
      return {
        zoom: [
          { t: 0, v: 1 },
          { t: end, v: 1.08, ease: 'easeInOut' },
        ],
        ...(motionProfile === 'energetic'
          ? { shake: { intensity: 0.0015, frequency: 3, start: 0, end: 0.4 } }
          : {}),
      };
    default:
      return {
        zoom: [
          { t: 0, v: 1.03 },
          { t: end, v: 1, ease: 'easeOut' },
        ],
      };
  }
}

/** The deterministic Scene-DSL scene used when a model scene cannot be trusted. */
export function synthesiseSceneSpec(input: {
  scene: MotionBeatScene;
  theme: MotionSceneTheme;
  aspect: MotionReelAspect;
  index?: number;
  blueprintId?: MotionBlueprintId;
}): MotionSceneSpec {
  const { scene, theme, aspect } = input;
  const bp = getMotionBlueprint(input.blueprintId);
  const stage = designSpaceFor(aspect);
  const minDim = Math.min(stage.width, stage.height);
  const safeWidth = Math.round(bp.layout.maxContentWidthFrac * 100) / 100;
  const displaySize = Math.round(minDim * bp.typography.headlineSizeFrac);
  const subSize = Math.max(40, Math.round(displaySize / Math.max(2.2, bp.typography.scaleRatio * 0.55)));
  const enterType: NonNullable<MotionSceneLayer['enter']>['type'] =
    bp.pacing.preferredEase === 'cubicOut'
      ? 'blurIn'
      : bp.pacing.preferredEase === 'expoOut'
        ? 'slideUp'
        : 'springPop';
  const duration = Math.max(0.5, scene.duration);
  const seed = hashSeed(`${scene.id}:${scene.title}:${scene.sceneArchetype}`);
  const rng = createRng(seed);
  const drafts: LayerDraft[] = [];
  const enter = (type: NonNullable<MotionSceneLayer['enter']>['type'], extra: Partial<NonNullable<MotionSceneLayer['enter']>> = {}): MotionSceneLayer['enter'] => ({
    type,
    duration: bp.pacing.enterDurationSec,
    stiffness: 150,
    damping: 16,
    ...extra,
  });
  const exitFade: MotionSceneLayer['exit'] = { type: 'fade', duration: bp.pacing.exitDurationSec };
  const headline = scene.narrationCaption?.trim() || scene.title;
  const hook = scene.visualHook.replace(/^"|"$/g, '');

  // Every scene opens with its own full-frame background so a blank project
  // still renders a real frame.
  drafts.push({
    kind: 'background',
    start: 0,
    duration,
    props: { variant: scene.sceneArchetype === 'cta-outro' ? 'radial' : 'linear', angle: 118 },
  });

  // Atmospheric structural layer tuned to the selected MotionSites blueprint.
  if (
    scene.sceneArchetype === 'code-walkthrough' ||
    scene.sceneArchetype === 'architecture-flow' ||
    bp.preferredPrimitives.bg.includes('mm.bg.dotGrid')
  ) {
    drafts.push({
      kind: 'gridBackground',
      start: 0,
      duration,
      opacity: 0.45,
      props: {
        spacing: 64,
        perspective: scene.sceneArchetype === 'architecture-flow' ? 'perspective' : 'flat',
        scrollSpeed: 0.35,
        dot: bp.preferredPrimitives.bg.includes('mm.bg.dotGrid'),
      },
    });
  }
  if (scene.sceneArchetype === 'kinetic-hook' || scene.sceneArchetype === 'cta-outro') {
    drafts.push({
      kind: 'particleField',
      start: 0,
      duration,
      opacity: 0.65,
      props: { count: 42, style: scene.sceneArchetype === 'cta-outro' ? 'confetti' : 'dust', speed: 0.35, seed: seed % 9973 },
    });
  }

  switch (scene.sceneArchetype) {
    case 'kinetic-hook': {
      drafts.push({
        kind: 'vectorShape',
        start: 0.05,
        duration: Math.max(0.8, duration - 0.3),
        x: 0,
        y: -0.22,
        width: 0.18,
        height: 0.008,
        enter: enter('wipe', { duration: 0.4 }),
        exit: exitFade,
        props: { shape: 'rect', fill: 'accent', stroke: false },
      });
      drafts.push({
        kind: 'kineticText',
        start: 0.1,
        duration: Math.max(1, duration - 0.5),
        y: -0.04,
        width: safeWidth,
        enter: enter(enterType, { stagger: 0.09 }),
        exit: exitFade,
        props: { text: headline.toUpperCase(), size: Math.max(76, Math.min(144, displaySize)), mode: 'word', reveal: enterType === 'blurIn' ? 'slideUp' : enterType, align: 'center', karaoke: true },
      });
      drafts.push({
        kind: 'badge',
        start: 0.75,
        duration: Math.max(0.8, duration - 1.15),
        y: 0.18,
        enter: enter('slideUp', { delay: 0.12 }),
        exit: exitFade,
        props: { text: bp.name.toUpperCase().slice(0, 18), variant: 'pill' },
      });
      break;
    }
    case 'product-bento': {
      drafts.push({
        kind: 'kineticText',
        start: 0.05,
        duration: Math.max(1, duration * 0.45),
        y: -0.3,
        width: safeWidth,
        enter: enter('slideUp'),
        exit: exitFade,
        props: { text: headline, size: Math.max(58, Math.min(92, subSize)), mode: 'word', reveal: 'slideUp', align: 'center' },
      });
      const cells = [
        { kicker: 'SPEED', metric: `${(2.4 + rng() * 1.6).toFixed(1)}x`, subtitle: 'faster exports' },
        { kicker: 'SHOTS', metric: `${Math.round(40 + rng() * 160)}`, subtitle: 'auto-arranged' },
        { kicker: 'COST', metric: '$0', subtitle: 'local-first' },
      ];
      cells.forEach((cell, index) => {
        drafts.push({
          kind: 'bentoCard',
          start: 0.25 + index * 0.18,
          duration: Math.max(1, duration - 0.85 - index * 0.18),
          x: -0.28 + index * 0.28,
          y: 0.06,
          width: 0.25,
          height: 0.34,
          enter: enter('springPop', { delay: index * 0.09, stagger: 0.09 }),
          exit: exitFade,
          props: { ...cell, icon: 'spark', progress: 0.35 + index * 0.2, sparkline: [3, 5, 4, 7, 6, 9].map((v) => v + Math.round(rng() * 2)) },
        });
      });
      break;
    }
    case 'code-walkthrough': {
      drafts.push({
        kind: 'terminalWindow',
        start: 0.1,
        duration: Math.max(1, duration * 0.52),
        y: -0.16,
        width: Math.min(0.74, safeWidth),
        height: 0.34,
        enter: enter('slideLeft'),
        exit: exitFade,
        props: {
          title: 'zsh — mitti',
          prompt: '$',
          lines: ['mitti render --reel launch.mp4', '✓ beat sheet  ✓ theme  ✓ 5 scenes', '✓ verified @ 60fps · 0 errors'],
          reveal: 'lines',
          cursor: true,
        },
      });
      drafts.push({
        kind: 'codeBlock',
        start: 0.8,
        duration: Math.max(1, duration - 1.2),
        y: 0.2,
        width: Math.min(0.76, safeWidth),
        height: 0.4,
        enter: enter('slideUp'),
        exit: exitFade,
        props: {
          filename: 'scenes/scene1.js',
          language: 'javascript',
          code: [
            'function render(api) {',
            '  const { ctx, mm, t, progress } = api;',
            '  mm.bg.gradient(ctx, { from: theme.bgPrimary, to: theme.bgSecondary });',
            '  mm.text.kinetic(ctx, headline, { progress, size: 96 });',
            '}',
          ].join('\n'),
          reveal: 'lines',
          highlightLines: [2, 3],
        },
      });
      break;
    }
    case 'metrics-chart': {
      drafts.push({
        kind: 'kineticText',
        start: 0.05,
        duration: Math.max(0.8, duration * 0.4),
        y: -0.32,
        width: safeWidth,
        enter: enter('slideUp'),
        exit: exitFade,
        props: { text: headline, size: Math.max(56, Math.min(86, subSize)), mode: 'word', reveal: 'slideUp', align: 'center' },
      });
      drafts.push({
        kind: 'barChart',
        start: 0.28,
        duration: Math.max(1, duration - 0.9),
        x: -0.2,
        y: 0.1,
        width: 0.5,
        height: 0.4,
        enter: enter('springPop'),
        exit: exitFade,
        props: {
          title: 'Weekly output',
          labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          values: [12, 19, 15, 24, 31].map((value) => value + Math.round(rng() * 4)),
          unit: 'clips',
        },
      });
      drafts.push({
        kind: 'counter',
        start: 0.45,
        duration: Math.max(1, duration - 1.1),
        x: 0.26,
        y: 0.06,
        enter: enter('slideUp'),
        exit: exitFade,
        props: { from: 0, to: 128, prefix: '', suffix: '%', label: 'faster than last quarter', decimals: 0, size: 148 },
      });
      break;
    }
    case 'architecture-flow': {
      drafts.push({
        kind: 'kineticText',
        start: 0.05,
        duration: Math.max(0.8, duration * 0.35),
        y: -0.34,
        width: safeWidth,
        enter: enter('slideUp'),
        exit: exitFade,
        props: { text: headline, size: Math.max(54, Math.min(82, subSize)), mode: 'word', reveal: 'slideUp', align: 'center' },
      });
      const nodes = ['Capture', 'Arrange', 'Render'];
      nodes.forEach((label, index) => {
        drafts.push({
          kind: 'vectorShape',
          start: 0.2 + index * 0.2,
          duration: Math.max(1, duration - 0.75 - index * 0.2),
          x: -0.3 + index * 0.3,
          y: 0.04,
          width: 0.17,
          height: 0.24,
          enter: enter('springPop', { delay: index * 0.1 }),
          exit: exitFade,
          props: { shape: 'rect', fill: index === 1 ? 'accent' : 'surface', stroke: true },
        });
        drafts.push({
          kind: 'kineticText',
          start: 0.3 + index * 0.2,
          duration: Math.max(0.8, duration - 0.9 - index * 0.2),
          x: -0.3 + index * 0.3,
          y: 0.04,
          enter: enter('fade'),
          exit: exitFade,
          props: { text: label.toUpperCase(), size: 38, mode: 'line', reveal: 'fade', align: 'center', karaoke: false },
        });
        if (index < nodes.length - 1) {
          drafts.push({
            kind: 'arrowCallout',
            start: 0.3 + index * 0.2,
            duration: Math.max(0.8, duration - 0.9 - index * 0.2),
            enter: enter('wipe'),
            exit: exitFade,
            props: { from: { x: -0.2 + index * 0.3, y: 0.04 }, to: { x: -0.11 + index * 0.3, y: 0.04 }, curve: 0.1 },
          });
        }
      });
      break;
    }
    case 'cta-outro':
    default: {
      drafts.push({
        kind: 'kineticText',
        start: 0.05,
        duration: Math.max(1, duration - 0.4),
        y: -0.02,
        width: safeWidth,
        enter: enter(enterType, { stagger: 0.1 }),
        exit: exitFade,
        props: { text: (scene.narrationCaption || 'Start creating today').toUpperCase(), size: Math.max(72, Math.min(126, displaySize)), mode: 'word', reveal: 'springPop', align: 'center', karaoke: true },
      });
      drafts.push({
        kind: 'badge',
        start: 0.75,
        duration: Math.max(0.9, duration - 1.15),
        y: 0.18,
        enter: enter('slideUp'),
        exit: exitFade,
        props: { text: 'MITTIMOTION', variant: 'solid' },
      });
      drafts.push({
        kind: 'cursorClick',
        start: 0.85,
        duration: Math.max(0.9, duration - 1.15),
        enter: enter('fade'),
        exit: exitFade,
        props: {
          waypoints: [
            { x: -0.12, y: 0.32, t: 0 },
            { x: 0, y: 0.18, t: 0.6 },
          ],
          clickAt: 0.8,
        },
      });
      break;
    }
  }

  // Keep a stable, readable trace of the hook on the last layer's props so the
  // Inspector shows what the scene is about without adding a layer kind.
  if (drafts.length > 0 && hook) {
    const target = drafts[drafts.length - 1];
    target.props = { ...target.props, note: hook.slice(0, 160) };
  }

  return {
    version: 1,
    title: scene.title,
    theme,
    camera: cameraFor(scene.sceneArchetype, duration, bp.pacing.cameraMotion),
    layers: drafts.map((draft, index) => layer(draft, index)),
    paramSchema: [
      { key: 'accent', label: 'Accent', type: 'color', default: theme.accent },
      { key: 'intensity', label: 'Motion intensity', type: 'number', default: 1, min: 0.2, max: 2, step: 0.05 },
    ],
  };
}

/**
 * Deterministic Mode 3 fallback scene: a single self-contained SVG document.
 *
 * The render path has no browser (`src/motion/svgCanvas.ts`), so this emits pure
 * SVG with `{{progress}}` placeholders rather than HTML/CSS: the same document
 * paints identically in preview, thumbnails and the MP4 export.
 */
export function synthesiseComponentHtml(input: {
  scene: MotionBeatScene;
  theme: MotionSceneTheme;
  aspect: MotionReelAspect;
  blueprintId?: MotionBlueprintId;
}): MotionComponentHtml {
  const stage = designSpaceFor(input.aspect);
  const bp = getMotionBlueprint(input.blueprintId);
  const width = stage.width;
  const height = stage.height;
  const title = input.scene.title.replace(/[<>&"]/g, '');
  const hook = input.scene.visualHook.replace(/[<>&"]/g, '').slice(0, 110);
  const margin = Math.round(width * 0.08);
  const titleSize = Math.round(width * 0.075);
  const kickerSize = Math.round(width * 0.026);
  const subSize = Math.round(width * 0.03);

  // Wrap the title on word boundaries so a long scene title cannot run off-frame.
  const words = title.split(/\s+/).filter(Boolean);
  const perLine = Math.max(1, Math.floor((width - margin * 2) / (titleSize * 0.56)));
  const lines: string[] = [];
  for (let index = 0; index < words.length; index += perLine) {
    lines.push(words.slice(index, index + perLine).join(' '));
  }
  const titleLines = lines.slice(0, 4);
  const blockHeight = titleLines.length * titleSize * 1.12;
  const centreY = height * 0.5;
  const titleTop = centreY - blockHeight / 2 + titleSize * 0.8;

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    '  <defs>',
    '    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
    `      <stop offset="0" stop-color="${input.theme.bgPrimary}"/>`,
    `      <stop offset="1" stop-color="${input.theme.bgSecondary}"/>`,
    '    </linearGradient>',
    '  </defs>',
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="url(#bg)"/>`,
    `  <rect x="${margin}" y="${margin}" width="${width - margin * 2}" height="2" fill="${input.theme.border}" opacity="{{progress}}"/>`,
    `  <text x="${margin}" y="${Math.round(centreY - blockHeight / 2 - kickerSize * 1.4)}" font-family="'JetBrains Mono', monospace" font-size="${kickerSize}" font-weight="600" letter-spacing="${Math.round(kickerSize * 0.18)}" fill="{{accent}}" opacity="{{progress}}">${bp.name.toUpperCase()}</text>`,
    ...titleLines.map(
      (line, index) =>
        `  <text x="${width / 2}" y="${Math.round(titleTop + index * titleSize * 1.12)}" text-anchor="middle" font-family="'Bricolage Grotesque', sans-serif" font-size="${titleSize}" font-weight="700" fill="${input.theme.textPrimary}" opacity="{{progress}}">${line}</text>`,
    ),
    `  <rect x="${margin}" y="${Math.round(centreY + blockHeight / 2 + subSize * 0.9)}" width="${width - margin * 2}" height="3" rx="1.5" fill="{{accent}}" opacity="{{progress}}"/>`,
    `  <text x="${width / 2}" y="${Math.round(centreY + blockHeight / 2 + subSize * 2.6)}" text-anchor="middle" font-family="'Bricolage Grotesque', sans-serif" font-size="${subSize}" fill="${input.theme.textMuted}" opacity="{{progress}}">${hook}</text>`,
    `  <circle cx="${width - margin}" cy="${height - margin}" r="${Math.round(width * 0.035)}" fill="${input.theme.accentBright}" opacity="{{progress}}"/>`,
    '</svg>',
  ].join('\n');

  return {
    version: 1,
    title: input.scene.title,
    html: svg,
    width,
    height,
    // Only controls that genuinely change the drawing are exposed: the accent
    // is substituted into the document, so editing it repaints the scene.
    paramSchema: [
      { key: 'accent', label: 'Accent', type: 'color', default: input.theme.accent },
    ],
  };
}
