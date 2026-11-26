/**
 * Public contract of the 4-stage Any-Model Motion Reel Compiler.
 *
 * The compiler turns one prompt into a multi-scene reel that renders through the
 * normal compositor path (MotionDrawer -> Compositor), so preview, thumbnails
 * and the MP4/WebM exporter all agree pixel for pixel.
 *
 * Why four stages: big monolith generations fail on smaller/local/CLI models.
 * Decomposing into (1) beat sheet -> (2) shared theme -> (3) one focused scene
 * at a time -> (4) automated headless frame verification with a bounded repair
 * loop, and finally a deterministic Scene-DSL fallback, means *any* configured
 * model (DeepSeek, Gemini, OpenRouter, Ollama, Claude Code/Codex/Aider/Gemini
 * CLI/custom CLI) still produces a complete, crash-free reel.
 *
 * This module is types + the frozen entry point only; the stages live in
 * ./beatPlanner, ./themeGenerator, ./sceneGenerator and ./validator.
 */
import type {
  AddMotionOp,
  MotionComponentHtml,
  MotionInstance,
  MotionSceneSpec,
  MotionSceneTheme,
  MotionScriptModule,
} from '../../core/types';
import type { MotionBlueprintId } from './blueprints';

/** Target aspect of the reel. */
export type MotionReelAspect = '9:16' | '16:9' | '1:1';

/** What the user asked for: let the compiler decide, or force one engine. */
export type MotionEngineChoice = 'auto' | 'code-sdk' | 'scene-dsl' | 'component-svg';

/** Which engine actually produced a scene. */
export type MotionEngineUsed = 'code-sdk' | 'scene-dsl' | 'component-svg';

/** Scene archetypes the beat planner may choose from. */
export type MotionSceneArchetype =
  | 'kinetic-hook'
  | 'product-bento'
  | 'code-walkthrough'
  | 'metrics-chart'
  | 'architecture-flow'
  | 'cta-outro';

export const MOTION_SCENE_ARCHETYPES: readonly MotionSceneArchetype[] = [
  'kinetic-hook',
  'product-bento',
  'code-walkthrough',
  'metrics-chart',
  'architecture-flow',
  'cta-outro',
];

/** Ordered stages, for progress UI. */
export type MotionCompilerStage =
  | 'beat-sheet'
  | 'theme'
  | 'scenes'
  | 'validate'
  | 'repair'
  | 'done';

export interface MotionCompilerProgress {
  stage: MotionCompilerStage;
  /** Human-readable detail, e.g. "Writing scene scripts (2/5)". */
  detail?: string;
  /** Overall progress 0..1. */
  progress: number;
  /** Stage-local progress 0..1 (scenes written / scenes total). */
  stageProgress?: number;
}

/** One scene of the beat sheet (Stage 1 output). */
export interface MotionBeatScene {
  id: string;
  title: string;
  /** Seconds from the start of the reel. */
  start: number;
  /** Seconds. */
  duration: number;
  /** One line describing what the viewer sees. */
  visualHook: string;
  sceneArchetype: MotionSceneArchetype;
  /** Optional caption/narration line for the scene. */
  narrationCaption?: string;
  /** Optional engine hint from the director ("component-svg" for Mode 3 SVG/HTML). */
  preferredEngine?: MotionEngineUsed;
}

/** Art direction Stage 1 commits to, before Stage 2 expands it. */
export interface MotionBeatPalette {
  bgPrimary: string;
  bgSecondary: string;
  surface: string;
  textPrimary: string;
  textMuted: string;
  accent: string;
  accentBright: string;
}

export interface MotionBeatTypography {
  display: string;
  body: string;
  mono: string;
}

/** Stage 1 output: the director's beat sheet. */
export interface MotionBeatSheet {
  title: string;
  logline: string;
  blueprintId?: MotionBlueprintId;
  palette: MotionBeatPalette;
  typography: MotionBeatTypography;
  scenes: MotionBeatScene[];
}

/** Timeline context, so a reel can also be layered onto existing footage. */
export interface MotionReelContext {
  hasFootage?: boolean;
  existingDurationSec?: number;
  mediaLabels?: string[];
  /** Free-form extra context for the planner (project title, transcript, ...). */
  notes?: string;
}

export interface MotionReelRequest {
  prompt: string;
  durationSec: number;
  aspect: MotionReelAspect;
  engine?: MotionEngineChoice;
  blueprintId?: MotionBlueprintId;
  context?: MotionReelContext;
  onProgress?: (progress: MotionCompilerProgress) => void;
  signal?: AbortSignal;
}

/** One compiled scene, with the engine that produced it and its verdict. */
export interface MotionCompilerScene {
  id: string;
  title: string;
  start: number;
  duration: number;
  engine: MotionEngineUsed;
  archetype: MotionSceneArchetype;
  /** Mode 1 payload (scene-dsl scenes). */
  sceneSpec?: MotionSceneSpec;
  /** Mode 2 payload (code-sdk scenes; includes theme.js + helpers.js). */
  scriptModule?: MotionScriptModule;
  /** Mode 3 payload (custom-component-svg HTML/SVG capture). */
  componentHtml?: MotionComponentHtml;
  /** True when the scene passed the 5-frame validator as generated/repaired. */
  verified: boolean;
  /** How many repair turns were spent on this scene. */
  repairAttempts: number;
  /** Human-readable diagnostics (empty when clean). */
  diagnostics: string[];
  /** True when the deterministic DSL fallback produced this scene. */
  fallback: boolean;
}

export interface MotionCompilerResult {
  ok: boolean;
  title: string;
  theme: MotionSceneTheme;
  /** The engine used for the reel as a whole (per-scene may differ). */
  engine: MotionEngineUsed;
  beatSheet: MotionBeatSheet;
  scenes: MotionCompilerScene[];
  /** Ready to apply: one motion clip per scene, sequential, single track. */
  ops: AddMotionOp[];
  warnings: string[];
  /** How many scenes came from the deterministic DSL fallback. */
  fallbackScenes: number;
  /** Which provider/model answered Stage 1..3 ("local fallback" when none). */
  providerSummary: string;
}

/** A single-shot completion request handed to the active provider. */
export interface MotionCompletionRequest {
  system: string;
  user: string;
  json?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
}

/** Provider-agnostic completion. Must throw AiError on failure, never fake. */
export type MotionCompletion = (request: MotionCompletionRequest) => Promise<string>;

/** Frame renderer seam: the production default goes through MotionDrawer. */
export type MotionFrameRenderer = (input: {
  ctx: CanvasRenderingContext2D;
  instance: MotionInstance;
  localTime: number;
  duration: number;
  width: number;
  height: number;
}) => void;

export interface MotionCompilerDeps {
  /** Defaults to any configured provider (see ./completion). */
  complete?: MotionCompletion;
  /** Defaults to MotionDrawer (the real compositor path). */
  render?: MotionFrameRenderer;
  onProgress?: (progress: MotionCompilerProgress) => void;
  signal?: AbortSignal;
  /** Repair turns per scene; clamped to 0..2, default 2. */
  maxRepairAttempts?: number;
}

/** Stage 4 sample points, as a fraction of the scene duration. */
export const VALIDATOR_SAMPLE_PROGRESS: readonly number[] = [0.05, 0.25, 0.5, 0.75, 0.95];

/** Number of frames sampled per scene by the headless validator. */
export const VALIDATOR_FRAME_COUNT = VALIDATOR_SAMPLE_PROGRESS.length;
