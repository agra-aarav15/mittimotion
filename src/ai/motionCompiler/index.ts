/**
 * The 4-stage Any-Model Motion Reel Compiler.
 *
 *   Stage 1  beatPlanner     prompt            -> Beat Sheet
 *   Stage 2  themeGenerator  beat sheet        -> shared design tokens
 *   Stage 3  sceneGenerator  beat + theme      -> per-scene scripts / specs
 *   Stage 4  validator       5 sampled frames  -> repair loop -> DSL fallback
 *
 * The public entry point is {@link runMotionCompiler}. It always resolves with a
 * complete reel: every scene is either verified, repaired, or replaced by a
 * deterministic Scene-DSL scene, so "generate a reel" can never dead-end on a
 * weak local model, a missing CLI or a flaky network.
 */
import {
  CUSTOM_COMPONENT_TEMPLATE_ID,
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  type AddMotionOp,
  type MotionInstance,
} from '../../core/types';
import { paramSchemaDefaults } from '../../core/programmatic';
import { motionDrawer } from '../../motion/drawer';
import { AiError, isAiError } from '../errors';
import { planBeats } from './beatPlanner';
import { createAnyProviderCompletion } from './completion';
import { synthesiseComponentHtml, synthesiseSceneSpec } from './fallbackScenes';
import { designSpaceFor } from './prompts';
import {
  generateCodeScene,
  generateComponentScene,
  generateDslScene,
  repairScene,
  type GeneratedScene,
  type SceneGenerationInput,
} from './sceneGenerator';
import { generateTheme, helpersSourceFor } from './themeGenerator';
import { runValidationWithRepair, validateMotionInstance } from './validator';
import type {
  MotionCompilerDeps,
  MotionCompilerProgress,
  MotionCompilerResult,
  MotionCompilerScene,
  MotionEngineUsed,
  MotionReelAspect,
  MotionReelRequest,
} from './types';

export * from './types';
export * from './blueprints';
export { planBeats, normaliseBeatSheet } from './beatPlanner';
export { generateTheme, themeSourceFor, helpersSourceFor } from './themeGenerator';
export {
  generateCodeScene,
  generateComponentScene,
  generateDslScene,
  repairScene,
  ensureScriptScaffold,
  parseScriptAnswer,
  parseSpecAnswer,
  parseComponentAnswer,
  scenePathFor,
} from './sceneGenerator';
export { validateMotionInstance, runValidationWithRepair, summariseIssues, defaultMotionFrameRenderer } from './validator';
export type {
  MotionValidationIssue,
  MotionValidationIssueKind,
  MotionValidationFrame,
  MotionValidationReport,
  ValidateMotionInstanceOptions,
  ValidationRepairOutcome,
} from './validator';
export { createRecordingContext, recordFrame, estimateTextWidth } from './recordingCanvas';
export { createAnyProviderCompletion, anyProviderCompletion } from './completion';
export {
  synthesiseBeatSheet,
  synthesiseTheme,
  synthesiseSceneSpec,
  synthesiseComponentHtml,
  inferArchetypes,
  planSceneDurations,
  reelTitleFrom,
  createRng,
  hashSeed,
} from './fallbackScenes';
export {
  beatSheetSystemPrompt,
  beatSheetUserPrompt,
  themeSystemPrompt,
  themeUserPrompt,
  sceneScriptSystemPrompt,
  sceneScriptUserPrompt,
  sceneSpecSystemPrompt,
  sceneSpecUserPrompt,
  sceneComponentSystemPrompt,
  sceneComponentUserPrompt,
  repairSystemPrompt,
  repairUserPrompt,
  designSpaceFor,
  HOUSE_PALETTE,
  HOUSE_TYPOGRAPHY,
  SCENE_SPEC_CONTRACT,
  SCENE_LAYER_CONTRACT,
  SCRIPT_MODULE_CONTRACT,
  COMPONENT_HTML_CONTRACT,
} from './prompts';

/** Duration bounds for a compiled reel. */
export const MIN_REEL_SECONDS = 3;
export const MAX_REEL_SECONDS = 300;

const DEFAULT_BRIEF = 'A confident 15-second product launch reel with kinetic typography and bento metrics.';

function reportProgress(
  sink: ((progress: MotionCompilerProgress) => void) | undefined,
  stage: MotionCompilerProgress['stage'],
  progress: number,
  detail?: string,
  stageProgress?: number,
): void {
  if (!sink) return;
  try {
    sink({ stage, progress: Math.max(0, Math.min(1, progress)), detail, stageProgress });
  } catch {
    // A progress listener must never break a generation run.
  }
}

function instanceFor(candidate: GeneratedScene, title: string): MotionInstance | null {
  if (candidate.engine === 'code-sdk' && candidate.scriptModule) {
    return {
      templateId: CUSTOM_SCRIPT_TEMPLATE_ID,
      params: { ...paramSchemaDefaults(candidate.scriptModule.paramSchema), title },
      in: 'easeOut',
      out: 'easeIn',
      scriptModule: candidate.scriptModule,
    };
  }
  if (candidate.engine === 'component-svg' && candidate.componentHtml) {
    return {
      templateId: CUSTOM_COMPONENT_TEMPLATE_ID,
      params: { ...paramSchemaDefaults(candidate.componentHtml.paramSchema), title },
      in: 'easeOut',
      out: 'easeIn',
      componentHtml: candidate.componentHtml,
    };
  }
  if (candidate.sceneSpec) {
    return {
      templateId: CUSTOM_SCENE_TEMPLATE_ID,
      params: paramSchemaDefaults(candidate.sceneSpec.paramSchema),
      in: 'easeOut',
      out: 'easeIn',
      sceneSpec: candidate.sceneSpec,
    };
  }
  return null;
}

function opFor(candidate: GeneratedScene, scene: { start: number; duration: number; title: string }): AddMotionOp | null {
  if (candidate.engine === 'code-sdk' && candidate.scriptModule) {
    return {
      op: 'add_motion',
      templateId: CUSTOM_SCRIPT_TEMPLATE_ID,
      start: scene.start,
      duration: scene.duration,
      label: candidate.title || scene.title,
      params: { ...paramSchemaDefaults(candidate.scriptModule.paramSchema), title: scene.title },
      scriptModule: candidate.scriptModule,
    };
  }
  if (candidate.engine === 'component-svg' && candidate.componentHtml) {
    return {
      op: 'add_motion',
      templateId: CUSTOM_COMPONENT_TEMPLATE_ID,
      start: scene.start,
      duration: scene.duration,
      label: candidate.title || scene.title,
      params: { ...paramSchemaDefaults(candidate.componentHtml.paramSchema), title: scene.title },
      componentHtml: candidate.componentHtml,
    };
  }
  if (candidate.sceneSpec) {
    return {
      op: 'add_motion',
      templateId: CUSTOM_SCENE_TEMPLATE_ID,
      start: scene.start,
      duration: scene.duration,
      label: candidate.title || scene.title,
      params: paramSchemaDefaults(candidate.sceneSpec.paramSchema),
      sceneSpec: candidate.sceneSpec,
    };
  }
  return null;
}

/**
 * Compile a prompt into a multi-scene reel.
 *
 * Never rejects for content reasons: provider failures, unusable answers and
 * scenes that fail frame verification all degrade to the deterministic local
 * director/DSL, with the reason recorded in `warnings` and `diagnostics`.
 * It does reject on abort (`AiError('aborted')`) because the user asked to stop.
 */
export async function runMotionCompiler(
  request: MotionReelRequest,
  deps: MotionCompilerDeps = {},
): Promise<MotionCompilerResult> {
  const onProgress = deps.onProgress ?? request.onProgress;
  const signal = deps.signal ?? request.signal;
  const warnings: string[] = [];
  let providerSummary = 'local fallback';

  const complete =
    deps.complete ??
    createAnyProviderCompletion({
      onProvider: (summary) => {
        providerSummary = summary;
      },
    });

  const durationSec = Math.max(
    MIN_REEL_SECONDS,
    Math.min(MAX_REEL_SECONDS, Number.isFinite(request.durationSec) ? request.durationSec : 15),
  );
  const aspect: MotionReelAspect = request.aspect === '9:16' || request.aspect === '1:1' ? request.aspect : '16:9';
  const stage = designSpaceFor(aspect);
  const prompt = request.prompt.trim() || DEFAULT_BRIEF;
  if (!request.prompt.trim()) warnings.push('The prompt was empty; compiled a default 15s launch reel.');

  const normalisedRequest: MotionReelRequest = { ...request, prompt, durationSec, aspect };

  // ---- Stage 1 -----------------------------------------------------------
  reportProgress(onProgress, 'beat-sheet', 0.05, 'Stage 1: Beat Sheet');
  const beats = await planBeats(normalisedRequest, complete);
  warnings.push(...beats.warnings);
  if (beats.usedFallback && providerSummary === 'local fallback') providerSummary = 'local director';

  // ---- Stage 2 -----------------------------------------------------------
  reportProgress(onProgress, 'theme', 0.2, 'Stage 2: Design Tokens');
  const themeResult = await generateTheme(beats.beatSheet, aspect, complete, signal);
  warnings.push(...themeResult.warnings);
  const theme = themeResult.theme;

  // ---- engine choice -----------------------------------------------------
  const requestedEngine = request.engine ?? 'auto';
  const supportsComponentSvg = motionDrawer.has(CUSTOM_COMPONENT_TEMPLATE_ID);
  let primaryEngine: MotionEngineUsed =
    requestedEngine === 'scene-dsl'
      ? 'scene-dsl'
      : requestedEngine === 'component-svg'
        ? supportsComponentSvg
          ? 'component-svg'
          : 'scene-dsl'
        : 'code-sdk';
  if (requestedEngine === 'component-svg' && !supportsComponentSvg) {
    warnings.push('The Mode 3 SVG/HTML capture engine is not registered in this build; used Scene DSL instead.');
  }
  if (primaryEngine === 'code-sdk' && !motionDrawer.has(CUSTOM_SCRIPT_TEMPLATE_ID)) {
    warnings.push('The Code-SDK engine is not registered in this build; used the Scene DSL engine instead.');
    primaryEngine = 'scene-dsl';
  }
  if (requestedEngine === 'auto' && themeResult.usedFallback && beats.usedFallback) {
    // No model answered at all: the local rule-based director is the reliable path.
    primaryEngine = 'scene-dsl';
  }

  // ---- Stage 3 + 4 -------------------------------------------------------
  const scenes = beats.beatSheet.scenes;
  const compiled: MotionCompilerScene[] = [];
  const helpersJson = helpersSourceFor();

  for (let index = 0; index < scenes.length; index += 1) {
    if (signal?.aborted) throw new AiError('aborted');
    const scene = scenes[index];
    const sceneShare = 1 / Math.max(1, scenes.length);
    const base = 0.3 + sceneShare * index;
    reportProgress(
      onProgress,
      'scenes',
      base,
      `Stage 3: Writing Scene Scripts (${index + 1}/${scenes.length})`,
      index / Math.max(1, scenes.length),
    );

    const input: SceneGenerationInput = {
      scene,
      beat: beats.beatSheet,
      theme,
      aspect,
      index,
      count: scenes.length,
      themeJson: JSON.stringify(theme),
      helpersJson,
    };

    let candidate: GeneratedScene | null = null;
    const useComponentForScene =
      primaryEngine === 'component-svg' ||
      (requestedEngine === 'auto' &&
        scene.preferredEngine === 'component-svg' &&
        supportsComponentSvg &&
        !beats.usedFallback);
    if (useComponentForScene) {
      try {
        candidate = await generateComponentScene(input, complete, signal);
      } catch (error) {
        if (isAiError(error) && error.kind === 'aborted') throw error;
        warnings.push(`Scene ${index + 1} (Mode 3): ${error instanceof Error ? error.message : String(error)}`);
      }
    } else if (primaryEngine === 'code-sdk') {
      try {
        candidate = await generateCodeScene(input, complete, signal);
      } catch (error) {
        if (isAiError(error) && error.kind === 'aborted') throw error;
        warnings.push(`Scene ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!candidate && requestedEngine !== 'component-svg') {
      // The DSL engine always gets a turn before the local fallback: it is the
      // most reliable thing a small model can produce.
      try {
        candidate = await generateDslScene(input, complete, signal);
      } catch (error) {
        if (isAiError(error) && error.kind === 'aborted') throw error;
        warnings.push(`Scene ${index + 1} (DSL): ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const diagnostics: string[] = [];
    let resolved: MotionCompilerScene;

    if (!candidate) {
      if (requestedEngine === 'component-svg' && supportsComponentSvg) {
        const componentHtml = synthesiseComponentHtml({
          scene,
          theme,
          aspect,
          blueprintId: beats.beatSheet.blueprintId,
        });
        compiled.push({
          id: scene.id,
          title: componentHtml.title,
          start: scene.start,
          duration: scene.duration,
          engine: 'component-svg',
          archetype: scene.sceneArchetype,
          componentHtml,
          verified: true,
          repairAttempts: 0,
          diagnostics: ['Generated locally with Mode 3 SVG/HTML fallback.'],
          fallback: true,
        });
        continue;
      }
      const fallbackSpec = synthesiseSceneSpec({
        scene,
        theme,
        aspect,
        index,
        blueprintId: beats.beatSheet.blueprintId,
      });
      const fallbackCandidate: GeneratedScene = { engine: 'scene-dsl', title: fallbackSpec.title, sceneSpec: fallbackSpec };
      const instance = instanceFor(fallbackCandidate, scene.title);
      const report = instance
        ? validateMotionInstance(instance, { duration: scene.duration, width: stage.width, height: stage.height })
        : null;
      diagnostics.push(
        report && report.ok
          ? 'Generated locally with the built-in Scene DSL (no model answer was usable).'
          : report?.diagnostics || 'Generated locally with the built-in Scene DSL.',
      );
      resolved = {
        id: scene.id,
        title: fallbackSpec.title,
        start: scene.start,
        duration: scene.duration,
        engine: 'scene-dsl',
        archetype: scene.sceneArchetype,
        sceneSpec: fallbackSpec,
        verified: report?.ok ?? false,
        repairAttempts: 0,
        diagnostics,
        fallback: true,
      };
      compiled.push(resolved);
      continue;
    }

    // Stage 4: validate the generated scene, repair up to twice, then fall back.
    reportProgress(
      onProgress,
      'validate',
      base + sceneShare * 0.6,
      `Stage 4: Frame Verification & Self-Repair (${index + 1}/${scenes.length})`,
      index / Math.max(1, scenes.length),
    );
    const maxRepairAttempts = deps.maxRepairAttempts === undefined ? 2 : Math.max(0, Math.min(2, deps.maxRepairAttempts));
    const outcome = await runValidationWithRepair<GeneratedScene>(
      candidate,
      (value) => instanceFor(value, scene.title),
      {
        duration: scene.duration,
        width: stage.width,
        height: stage.height,
        ...(deps.render ? { render: deps.render } : {}),
      },
      async (report, attempt, current) => {
        reportProgress(
          onProgress,
          'repair',
          base + sceneShare * 0.75,
          `Stage 4: Self-repair attempt ${attempt} for scene ${index + 1}`,
          index / Math.max(1, scenes.length),
        );
        try {
          return await repairScene(input, current.engine, current, report, complete, signal);
        } catch (error) {
          if (isAiError(error) && error.kind === 'aborted') throw error;
          return null;
        }
      },
      maxRepairAttempts,
    );

    if (outcome.report.diagnostics) diagnostics.push(outcome.report.diagnostics);
    if (outcome.attempts > 0) {
      warnings.push(
        outcome.repaired
          ? `Scene ${index + 1} needed ${outcome.attempts} repair turn(s).`
          : `Scene ${index + 1} failed verification after ${outcome.attempts} repair turn(s); used the Scene-DSL fallback.`,
      );
    }

    if (outcome.report.ok) {
      const value = outcome.value;
      compiled.push({
        id: scene.id,
        title: value.title || scene.title,
        start: scene.start,
        duration: scene.duration,
        engine: value.engine,
        archetype: scene.sceneArchetype,
        ...(value.sceneSpec ? { sceneSpec: value.sceneSpec } : {}),
        ...(value.scriptModule ? { scriptModule: value.scriptModule } : {}),
        ...(value.componentHtml ? { componentHtml: value.componentHtml } : {}),
        verified: true,
        repairAttempts: outcome.attempts,
        diagnostics,
        fallback: false,
      });
      continue;
    }

    // Deterministic last resort: the user still gets a working scene.
    const fallbackSpec = synthesiseSceneSpec({
      scene,
      theme,
      aspect,
      index,
      blueprintId: beats.beatSheet.blueprintId,
    });
    const fallbackCandidate: GeneratedScene = { engine: 'scene-dsl', title: fallbackSpec.title, sceneSpec: fallbackSpec };
    const fallbackInstance = instanceFor(fallbackCandidate, scene.title);
    const fallbackReport = fallbackInstance
      ? validateMotionInstance(fallbackInstance, { duration: scene.duration, width: stage.width, height: stage.height })
      : null;
    if (fallbackReport && !fallbackReport.ok) {
      diagnostics.push(`Fallback scene verification: ${fallbackReport.diagnostics}`);
    }
    compiled.push({
      id: scene.id,
      title: fallbackSpec.title,
      start: scene.start,
      duration: scene.duration,
      engine: 'scene-dsl',
      archetype: scene.sceneArchetype,
      sceneSpec: fallbackSpec,
      verified: fallbackReport?.ok ?? false,
      repairAttempts: outcome.attempts,
      diagnostics,
      fallback: true,
    });
  }

  const ops: AddMotionOp[] = [];
  for (const scene of compiled) {
    const candidate: GeneratedScene =
      scene.engine === 'code-sdk' && scene.scriptModule
        ? { engine: 'code-sdk', title: scene.title, scriptModule: scene.scriptModule }
        : scene.engine === 'component-svg' && scene.componentHtml
          ? { engine: 'component-svg', title: scene.title, componentHtml: scene.componentHtml }
          : { engine: 'scene-dsl', title: scene.title, sceneSpec: scene.sceneSpec };
    const op = opFor(candidate, { start: scene.start, duration: scene.duration, title: scene.title });
    if (op) ops.push(op);
  }

  const fallbackScenes = compiled.filter((scene) => scene.fallback).length;
  reportProgress(onProgress, 'done', 1, `Stage 4: Verified ${compiled.length - fallbackScenes}/${compiled.length} scenes`);

  return {
    ok: compiled.length > 0 && ops.length === compiled.length,
    title: beats.beatSheet.title,
    theme,
    engine: primaryEngine,
    beatSheet: beats.beatSheet,
    scenes: compiled,
    ops,
    warnings,
    fallbackScenes,
    providerSummary,
  };
}
