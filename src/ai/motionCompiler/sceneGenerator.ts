/**
 * Stage 3 — Focused per-scene generation.
 *
 * One scene at a time, one small prompt at a time: that is the difference
 * between a 70B model producing a monolithic 600-line composition that fails,
 * and any model producing 60–140 line scenes that work. Two engines are
 * supported and the caller picks (or `auto` picks code-sdk, with a per-scene
 * DSL fallback when a scene cannot be verified):
 *
 *   - `code-sdk`:  a multi-file JavaScript bundle (theme.js, helpers.js,
 *                  scenes/sceneK.js, masterComposition.js) that runs on the
 *                  frozen `mm` SDK through the Code-SDK runner.
 *   - `scene-dsl`: a declarative MotionSceneSpec JSON object.
 *
 * Both results are normalised with the same total sanitisers the command layer
 * uses, so a partially-wrong model answer still yields a drawable scene.
 */
import { sanitiseComponentHtml, sanitiseSceneSpec, sanitiseScriptModule } from '../../core/programmatic';
import { extractJsonObject } from '../../core/schema';
import type {
  MotionComponentHtml,
  MotionSceneSpec,
  MotionSceneTheme,
  MotionScriptFile,
  MotionScriptModule,
} from '../../core/types';
import { isAiError } from '../errors';
import { helpersSourceFor, themeSourceFor } from './themeGenerator';
import {
  sceneComponentSystemPrompt,
  sceneComponentUserPrompt,
  sceneScriptSystemPrompt,
  sceneScriptUserPrompt,
  sceneSpecSystemPrompt,
  sceneSpecUserPrompt,
} from './prompts';
import type {
  MotionBeatScene,
  MotionBeatSheet,
  MotionCompletion,
  MotionEngineUsed,
  MotionReelAspect,
} from './types';

export interface SceneGenerationInput {
  scene: MotionBeatScene;
  beat: MotionBeatSheet;
  theme: MotionSceneTheme;
  aspect: MotionReelAspect;
  index: number;
  count: number;
  /** Serialised theme tokens sent to the model (already generated in Stage 2). */
  themeJson: string;
  /** The shared helpers source, echoed to the model so it reuses them. */
  helpersJson?: string;
}

export interface GeneratedScene {
  engine: MotionEngineUsed;
  title: string;
  sceneSpec?: MotionSceneSpec;
  scriptModule?: MotionScriptModule;
  componentHtml?: MotionComponentHtml;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Scene file path the prompt asks for (`scenes/scene1.js`, ...). */
export function scenePathFor(index: number): string {
  return `scenes/scene${index + 1}.js`;
}

/**
 * Guarantee that a generated bundle is complete and self-consistent:
 * `theme.js` and `helpers.js` exist with OUR tokens/utilities (a model that
 * paraphrased them would desynchronise the Inspector), the scene file exists,
 * and there is a runnable entry file.
 */
export function ensureScriptScaffold(
  module: MotionScriptModule,
  theme: MotionSceneTheme,
  index: number,
): MotionScriptModule {
  const files: MotionScriptFile[] = [];
  const byPath = new Map(module.files.map((file) => [file.path, file] as const));

  const themeFile = byPath.get('theme.js');
  files.push({ path: 'theme.js', role: 'theme', code: themeSourceFor(theme) });
  void themeFile;

  const helpersFile = byPath.get('helpers.js');
  files.push({ path: 'helpers.js', role: 'helpers', code: helpersSourceFor() });
  void helpersFile;

  const scenePath = scenePathFor(index);
  const sceneFile = byPath.get(scenePath) ?? module.files.find((file) => file.role === 'scene');
  if (sceneFile) {
    files.push({ ...sceneFile, path: scenePath, role: 'scene' });
  } else {
    // A bundle with no scene file cannot render: emit a minimal, honest scene
    // that at least shows the title, rather than an empty frame.
    files.push({
      path: scenePath,
      role: 'scene',
      code: [
        'const theme = require("./theme.js");',
        'const helpers = require("./helpers.js");',
        'function render(api) {',
        '  const { ctx, mm, t, duration, params } = api;',
        '  mm.bg.gradient(ctx, { from: theme.bgPrimary, to: theme.bgSecondary, angle: 118 });',
        '  mm.text.title(ctx, params.title || "Scene", {',
        '    x: mm.stage.cx, y: mm.stage.cy, size: 120, color: theme.textPrimary, align: "center"',
        '  });',
        '  mm.draw.lineWipe(ctx, { x: 0, y: mm.stage.cy + 90, width: mm.stage.width * Math.min(1, t / duration), height: 6, color: theme.accent });',
        '}',
        'module.exports = { render };',
        '',
      ].join('\n'),
    });
  }

  const entryFile = module.files.find((file) => file.role === 'entry' && file.path !== scenePath);
  files.push({
    path: module.entry && module.entry !== scenePath ? module.entry : 'masterComposition.js',
    role: 'entry',
    code: entryFile && entryFile.code.trim().length > 0
      ? entryFile.code
      : [
          `const scene = require("./${scenePath}");`,
          'const theme = require("./theme.js");',
          'const helpers = require("./helpers.js");',
          'function render(api) {',
          '  return scene.render({ ...api, theme, helpers });',
          '}',
          'module.exports = { render };',
          '',
        ].join('\n'),
  });

  return {
    version: 1,
    title: module.title,
    entry: files[files.length - 1].path,
    files,
    ...(module.paramSchema ? { paramSchema: module.paramSchema } : {}),
    scenes: [
      {
        id: `scene-${index + 1}`,
        title: module.title,
        start: 0,
        duration: 0,
      },
    ],
  };
}

/** Parse one model answer into a script module (never throws). */
export function parseScriptAnswer(raw: string): MotionScriptModule | null {
  const parsed = extractJsonObject(raw);
  if (!isRecord(parsed)) return null;
  // Accept either a bare module or { module: {...} } / { scriptModule: {...} }.
  const candidate = isRecord(parsed.module)
    ? parsed.module
    : isRecord(parsed.scriptModule)
      ? parsed.scriptModule
      : parsed;
  return sanitiseScriptModule(candidate) ?? null;
}

/** Parse one model answer into a scene spec (never throws). */
export function parseSpecAnswer(raw: string): MotionSceneSpec | null {
  const parsed = extractJsonObject(raw);
  if (!isRecord(parsed)) return null;
  const candidate = isRecord(parsed.sceneSpec)
    ? parsed.sceneSpec
    : isRecord(parsed.scene)
      ? parsed.scene
      : parsed;
  return sanitiseSceneSpec(candidate) ?? null;
}

/** Parse one model answer into a Mode 3 HTML/SVG component (never throws). */
export function parseComponentAnswer(raw: string): MotionComponentHtml | null {
  const parsed = extractJsonObject(raw);
  if (!isRecord(parsed)) return null;
  const candidate = isRecord(parsed.componentHtml)
    ? parsed.componentHtml
    : isRecord(parsed.component)
      ? parsed.component
      : parsed;
  return sanitiseComponentHtml(candidate) ?? null;
}

/** Stage 3 (Mode 3 — SVG/HTML Component Capture). */
export async function generateComponentScene(
  input: SceneGenerationInput,
  complete: MotionCompletion,
  signal?: AbortSignal,
): Promise<GeneratedScene | null> {
  const raw = await complete({
    system: sceneComponentSystemPrompt(),
    user: sceneComponentUserPrompt({
      scene: input.scene,
      beat: input.beat,
      aspect: input.aspect,
      sceneIndex: input.index,
      sceneCount: input.count,
    }),
    json: true,
    maxTokens: 3_000,
    signal,
  });
  const componentHtml = parseComponentAnswer(raw);
  if (!componentHtml) return null;
  return {
    engine: 'component-svg',
    title: componentHtml.title || input.scene.title,
    componentHtml,
  };
}

/**
 * Stage 3 (Mode 2). Returns `null` when the answer is unusable, which is the
 * caller's signal to fall back to the DSL scene for this scene only.
 */
export async function generateCodeScene(
  input: SceneGenerationInput,
  complete: MotionCompletion,
  signal?: AbortSignal,
): Promise<GeneratedScene | null> {
  const raw = await complete({
    system: sceneScriptSystemPrompt(),
    user: sceneScriptUserPrompt({
      scene: input.scene,
      beat: input.beat,
      aspect: input.aspect,
      themeJson: input.themeJson,
      helpersJson: input.helpersJson,
      sceneIndex: input.index,
      sceneCount: input.count,
    }),
    json: true,
    maxTokens: 3_500,
    signal,
  });
  const module = parseScriptAnswer(raw);
  if (!module) return null;
  const scaffolded = ensureScriptScaffold(module, input.theme, input.index);
  return {
    engine: 'code-sdk',
    title: scaffolded.title || input.scene.title,
    scriptModule: scaffolded,
  };
}

/** Stage 3 (Mode 1). */
export async function generateDslScene(
  input: SceneGenerationInput,
  complete: MotionCompletion,
  signal?: AbortSignal,
): Promise<GeneratedScene | null> {
  const raw = await complete({
    system: sceneSpecSystemPrompt(),
    user: sceneSpecUserPrompt({
      scene: input.scene,
      beat: input.beat,
      aspect: input.aspect,
      sceneIndex: input.index,
      sceneCount: input.count,
    }),
    json: true,
    maxTokens: 3_000,
    signal,
  });
  const spec = parseSpecAnswer(raw);
  if (!spec) return null;
  return { engine: 'scene-dsl', title: spec.title || input.scene.title, sceneSpec: spec };
}

/**
 * Re-prompt for one broken scene. Only this scene's payload and the exact
 * diagnostics travel to the provider — which is the whole point of the staged
 * design (and what makes repair cheap enough for small models).
 */
export async function repairScene(
  input: SceneGenerationInput,
  engine: MotionEngineUsed,
  previous: GeneratedScene,
  diagnostics: string,
  complete: MotionCompletion,
  signal?: AbortSignal,
): Promise<GeneratedScene | null> {
  const previousJson =
    engine === 'code-sdk' && previous.scriptModule
      ? JSON.stringify(previous.scriptModule).slice(0, 12_000)
      : engine === 'component-svg' && previous.componentHtml
        ? JSON.stringify(previous.componentHtml).slice(0, 12_000)
        : JSON.stringify(previous.sceneSpec ?? {}).slice(0, 12_000);
  const system =
    engine === 'code-sdk'
      ? sceneScriptSystemPrompt()
      : engine === 'component-svg'
        ? sceneComponentSystemPrompt()
        : sceneSpecSystemPrompt();
  const user = [
    `Scene "${input.scene.title}" (${engine}) failed automated verification. Fix ONLY this scene.`,
    `Duration ${input.scene.duration}s, aspect ${input.aspect}.`,
    'Diagnostics:',
    diagnostics || '- (no detail)',
    'The scene that failed:',
    previousJson,
    'Return the complete corrected scene payload.',
  ].join('\n');
  const raw = await complete({ system, user, json: true, maxTokens: 3_500, signal });
  if (engine === 'code-sdk') {
    const module = parseScriptAnswer(raw);
    if (!module) return null;
    return { engine: 'code-sdk', title: module.title, scriptModule: ensureScriptScaffold(module, input.theme, input.index) };
  }
  if (engine === 'component-svg') {
    const componentHtml = parseComponentAnswer(raw);
    if (!componentHtml) return null;
    return { engine: 'component-svg', title: componentHtml.title, componentHtml };
  }
  const spec = parseSpecAnswer(raw);
  if (!spec) return null;
  return { engine: 'scene-dsl', title: spec.title, sceneSpec: spec };
}

/** True when the failure is an abort, which must always propagate. */
export function isAbortFailure(error: unknown): boolean {
  return isAiError(error) && error.kind === 'aborted';
}
