/**
 * AutoCut: chat-directed editing of a long source.
 *
 *   instruction -> constraints -> analysis -> compressed dossier -> validated
 *   EditPlan -> one undoable apply in the UI
 *
 * Design rules that this file enforces:
 *   - No provider means a structured, actionable failure. Never a fabricated cut.
 *   - Every progress step reported to the UI is a real stage that has actually
 *     started; there are no timers pretending to be work.
 *   - A plan that arrives empty, or that fails validation, is a failure — not a
 *     success with zero ops.
 *   - Everything is injected (analyse/plan/hasProvider), so this whole pipeline
 *     is unit-testable without a browser.
 */
import type { EditPlan, Project } from '../../core/types';
import type { TranscriptionSegment } from '../types';
import { parseInstruction, describeConstraints } from './instruction';
import { compressAnalysis, estimateTokens } from './compress';
import { SNAP_EXTEND_SEC, SNAP_PAD_SEC, snapBoundaries } from './boundarySnap';
import type {
  AutoCutAnalysis,
  AutoCutConstraints,
  AutoCutFailure,
  AutoCutProgressEvent,
  AutoCutRequest,
  AutoCutResult,
  AutoCutRuntime,
  AutoCutSource,
} from './types';

export * from './types';
export { parseInstruction, parseDuration, parseStyle, describeConstraints } from './instruction';
export { compressAnalysis, estimateTokens, sampleEvenly, timecode } from './compress';
export {
  buildOfflineSilenceCutPlan,
  dbToLinear,
  detectSilenceRunsFromPcm,
  type OfflineSilenceCutInput,
  type OfflineSilenceCutOptions,
  type OfflineSilenceCutResult,
  type OfflineSilenceCutSegment,
  type OfflineSilenceCutStats,
} from './offlineSilenceCut';
export { SNAP_EXTEND_SEC, SNAP_MAX_SEC, SNAP_MIN_SEC, SNAP_PAD_SEC, snapBoundaries } from './boundarySnap';
export type {
  BoundarySnapInput,
  BoundarySnapOptions,
  SnappedSpan,
  SpeechWord,
  StartSnap,
} from './boundarySnap';
export {
  analyzeIslands,
  percentileDb,
  VAD_CLICK_BRIDGE_SEC,
  VAD_EDGE_MIN_SEC,
  VAD_FLOOR_PERCENTILE,
  VAD_HOP_SEC,
  VAD_MIN_PAUSE_SEC,
  VAD_MIN_SOUND_SEC,
  VAD_MIN_SPEECH_SEC,
  VAD_PAD_SEC,
  VAD_SOUND_RISE_DB,
  VAD_SPEECH_OVER_FLOOR_DB,
  VAD_WINDOW_SEC,
} from './vad';
export type { PauseKind, SpeechIsland, SpeechPause, SpeechTake, VadOptions, VadResult } from './vad';
export {
  alignTakes,
  expandTakeToWordBoundaries,
  normalizeWord,
  pickBestTake,
  wordSimilarity,
} from './takes';
export type {
  ExpandedTake,
  TakeAlignment,
  TakeAlignmentOptions,
  TakeAttempt,
  TakeExpansionOptions,
  TakeWord,
} from './takes';

/** Opening line of the system prompt: the model's only job. */
const ROLE = [
  'You are the editor inside MittiMotion, a local-first video editor.',
  'You receive a compressed dossier describing a single long source video: its length, its shot boundaries,',
  'its transcript (when available), its audio energy, and a ranked list of candidate moments.',
  '',
  'Your job is to choose the moments worth keeping and return ONE edit plan.',
].join('\n');

const RULES = [
  'RULES',
  '1. Answer with a single JSON object only. No prose, no markdown fences, no explanation outside the JSON.',
  '2. Only use source times that appear in the dossier. Never invent timestamps.',
  '3. Prefer complete thoughts: cut between sentences, never mid-word.',
  '4. Respect the target length. Landing 10% over is better than landing 40% over.',
  '5. If the dossier has no transcript, cut on shot boundaries and audio energy instead.',
  '6. If the instruction is genuinely ambiguous, put your question in "questions" and return an empty ops list.',
  '7. Do not add motion graphics or captions unless CAPTIONS is "yes" or the instruction asks for them.',
].join('\n');

/** The exact plan shape the model must produce. Kept in one place, referenced by the prompt. */
export const AUTOCUT_PLAN_SHAPE = `{
  "planVersion": 1,
  "summary": "one sentence describing the edit",
  "questions": ["optional clarifying questions"],
  "warnings": ["optional notes for the user"],
  "ops": [
    { "op": "add_clip", "trackId": "<track id from the project>", "kind": "video", "mediaId": "<asset id>", "start": 0, "duration": 12.5, "in": <source seconds>, "out": <source seconds> }
  ]
}`;

/**
 * Build the planner prompt. Exported so the UI can show exactly what is being
 * sent (and so tests can assert the constraints actually reach the model).
 */
export function buildAutoCutPrompt(
  instruction: string,
  dossier: string,
  constraints: AutoCutConstraints,
  project: Project,
): string {
  const trackLines = project.tracks
    .map((track) => `- ${track.id} (${track.kind})${track.name ? ` "${track.name}"` : ''}`)
    .join('\n');
  const clipBudget = constraints.targetDurationSec
    ? Math.max(2, Math.min(40, Math.round(constraints.targetDurationSec / 3)))
    : 24;

  return [
    ROLE,
    '',
    RULES,
    '',
    'OUTPUT SHAPE',
    AUTOCUT_PLAN_SHAPE,
    '',
    'PROJECT TRACKS',
    trackLines || '- (none — create an overlay track if you need one)',
    '',
    'HARD LIMITS',
    `- At most ${clipBudget} add_clip operations.`,
    '- Use only the track ids listed above (or add_track first, then reference the new id).',
    '',
    'USER INSTRUCTION',
    instruction,
    '',
    'WHAT WE UNDERSTOOD',
    describeConstraints(constraints),
    '',
    'DOSSIER',
    dossier,
  ].join('\n');
}

/** Sum the durations of the clips a plan would add. */
export function estimatePlanDuration(plan: EditPlan): number {
  let total = 0;
  for (const op of plan.ops) {
    if (op.op !== 'add_clip') continue;
    const duration = typeof op.duration === 'number' && Number.isFinite(op.duration) ? op.duration : 0;
    total += Math.max(0, duration);
  }
  return Math.round(total * 10) / 10;
}

/** A plan is only usable when it actually changes the timeline. */
export function planHasOps(plan: EditPlan | null | undefined): plan is EditPlan {
  return Boolean(plan && Array.isArray(plan.ops) && plan.ops.length > 0);
}

// ---------------------------------------------------------------------------
// Sentence snapping
// ---------------------------------------------------------------------------

export interface SnapPlanClipBoundariesOptions {
  /** length of the source being cut; keeps a snapped span inside the media */
  sourceDuration?: number;
  /** turn the pass off without changing call sites (default true) */
  enabled?: boolean;
  /**
   * Hard cap on how far one boundary may move. The snapper limits its sentence
   * extension to 3s and adds a 300ms pad, so that is the whole budget; a larger
   * move means the word timings and the cut disagree and the cut is kept.
   */
  maxShiftSec?: number;
}

export interface SnapPlanClipBoundariesResult {
  plan: EditPlan;
  /** clips whose source window moved onto a sentence edge */
  snappedCount: number;
}

function hasWordTimings(transcript: TranscriptionSegment[] | undefined): boolean {
  return Boolean(transcript?.some((segment) => (segment.words?.length ?? 0) > 0));
}

/**
 * Move each planned clip's source window onto spoken sentence edges.
 *
 * Only the edges move: the model already chose which moments to keep, and
 * `add_clip.start` (the timeline position) is left alone. A clip whose timing
 * disagrees with the words by more than the snap budget keeps the model's
 * numbers, and a project without word timings returns the same plan object.
 */
export function snapPlanClipBoundaries(
  plan: EditPlan,
  transcript: TranscriptionSegment[] | undefined,
  options: SnapPlanClipBoundariesOptions = {},
): SnapPlanClipBoundariesResult {
  if (options.enabled === false || !hasWordTimings(transcript)) return { plan, snappedCount: 0 };
  const maxShiftSec = Math.max(0, options.maxShiftSec ?? SNAP_EXTEND_SEC + SNAP_PAD_SEC);

  let snappedCount = 0;
  const ops = plan.ops.map((op) => {
    if (op.op !== 'add_clip') return op;
    const sourceIn = typeof op.in === 'number' && Number.isFinite(op.in) ? op.in : null;
    if (sourceIn === null || !Number.isFinite(op.duration) || op.duration <= 0) return op;
    // `duration` is the timeline length; speed turns it into a source span.
    const speed = typeof op.speed === 'number' && Number.isFinite(op.speed) && op.speed > 0 ? op.speed : 1;
    const sourceOut = sourceIn + op.duration * speed;

    const snapped = snapBoundaries({
      start: sourceIn,
      end: sourceOut,
      transcript: transcript ?? [],
      ...(options.sourceDuration !== undefined ? { sourceDuration: options.sourceDuration } : {}),
    });
    if (!snapped.applied) return op;
    if (Math.abs(snapped.start - sourceIn) > maxShiftSec || Math.abs(snapped.end - sourceOut) > maxShiftSec) return op;

    const duration = Math.round((snapped.duration / speed) * 1000) / 1000;
    if (!(duration > 0)) return op;
    if (Math.abs(snapped.start - sourceIn) < 0.0005 && Math.abs(duration - op.duration) < 0.0005) return op;

    snappedCount += 1;
    return { ...op, in: snapped.start, duration };
  });

  if (snappedCount === 0) return { plan, snappedCount: 0 };
  return { plan: { ...plan, ops }, snappedCount };
}

function fail(
  kind: AutoCutFailure['kind'],
  message: string,
  extra: Partial<Omit<AutoCutFailure, 'ok' | 'kind' | 'message'>> = {},
): AutoCutFailure {
  return { ok: false, kind, message, warnings: [], ...extra };
}

function report(runtime: AutoCutRuntime, event: AutoCutProgressEvent): void {
  runtime.onProgress?.(event);
}

function aborted(signal: AbortSignal | undefined): boolean {
  return Boolean(signal?.aborted);
}

/**
 * Run AutoCut.
 *
 * `project` supplies the tracks and media ids the plan must reference; `source`
 * describes the long video being cut; `runtime` supplies the analyser, planner
 * and provider check.
 */
export async function runAutoCut(
  request: AutoCutRequest,
  project: Project,
  source: AutoCutSource,
  runtime: AutoCutRuntime,
): Promise<AutoCutResult> {
  const instruction = request.instruction.trim();

  // --- guards -------------------------------------------------------------
  if (!instruction) {
    return fail('invalid-plan', 'Describe the cut you want first — for example "cut me a 60s reel of the best parts".');
  }
  if (!source.duration || source.duration <= 0) {
    return fail('no-media', 'This source has no duration yet. Import the video, or let it finish loading, then try again.', {
      action: { label: 'Import media', target: 'import-media' },
    });
  }

  let providerReady = false;
  try {
    providerReady = await runtime.hasProvider();
  } catch {
    providerReady = false;
  }
  if (!providerReady) {
    return fail(
      'no-provider',
      'AutoCut needs an AI provider to choose the moments. Add a free one (Gemini or OpenRouter), or point it at a local CLI.',
      { action: { label: 'Add a provider', target: 'settings-providers' } },
    );
  }

  if (aborted(runtime.signal)) return fail('aborted', 'AutoCut was cancelled.');

  const constraints = parseInstruction(instruction, {
    targetDurationSec: request.targetDurationSec,
    styleHint: request.styleHint,
    captions: request.captions,
    aspect: request.aspect,
  });

  // --- analysis -----------------------------------------------------------
  report(runtime, { stage: 'analysing', message: `Reading ${source.name}`, progress: 0.12 });
  let analysis: AutoCutAnalysis;
  try {
    analysis = await runtime.analyse(source);
  } catch (error) {
    return fail('provider-error', 'Could not analyse the source video.', {
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  if (aborted(runtime.signal)) return fail('aborted', 'AutoCut was cancelled.');

  if (analysis.transcript) {
    report(runtime, {
      stage: 'transcribing',
      message: `Read ${analysis.transcript.length} spoken segments`,
      progress: 0.34,
    });
  }
  report(runtime, {
    stage: 'scoring',
    message: `Scored ${analysis.moments.length} candidate moments across ${analysis.shots.length} shots`,
    progress: 0.48,
  });

  const dossier = compressAnalysis(analysis, constraints, source.name, {
    tokenBudget: request.tokenBudget,
  });

  // --- planning -----------------------------------------------------------
  report(runtime, {
    stage: 'thinking',
    message: `Planning the cut (${estimateTokens(dossier).toLocaleString()} token brief)`,
    progress: 0.6,
  });

  const prompt = buildAutoCutPrompt(instruction, dossier, constraints, project);

  let planned: { plan: EditPlan; providerId: string; model: string; warnings: string[] };
  try {
    planned = await runtime.plan({
      prompt,
      dossier,
      constraints,
      provider: request.provider,
      signal: runtime.signal,
    });
  } catch (error) {
    if (aborted(runtime.signal)) return fail('aborted', 'AutoCut was cancelled.');
    const detail = error instanceof Error ? error.message : String(error);
    // A provider failure is almost always fixable in Settings (missing key,
    // wrong model, CLI not installed), so always offer the route there.
    return fail('provider-error', 'The model could not produce an edit plan.', {
      detail,
      action: { label: 'Check providers', target: 'settings-providers' },
      warnings: analysis.warnings,
    });
  }

  if (aborted(runtime.signal)) return fail('aborted', 'AutoCut was cancelled.');

  const returnedOps = Array.isArray(planned.plan?.ops) ? planned.plan.ops : [];
  if (returnedOps.length === 0) {
    const questions = planned.plan?.questions ?? [];
    if (questions.length > 0) {
      return fail('invalid-plan', `AutoCut needs one more detail before it can cut: ${questions.join(' ')}`, {
        warnings: analysis.warnings,
      });
    }
    return fail(
      'invalid-plan',
      'The model returned an empty edit plan, so nothing was applied. Try rephrasing the instruction with a target length.',
      { warnings: [...analysis.warnings, ...planned.warnings] },
    );
  }

  // Snapping is the one place the model's timing is corrected: the clips it
  // picked stay picked, their edges move onto spoken sentences. With no word
  // timings the plan is returned untouched, so nothing changes for silent media.
  const snappedPlan = snapPlanClipBoundaries(planned.plan, analysis.transcript, {
    sourceDuration: source.duration,
  });
  const warnings = [...analysis.warnings, ...planned.warnings, ...(snappedPlan.plan.warnings ?? [])];
  if (snappedPlan.snappedCount > 0) {
    warnings.push(
      `Aligned ${snappedPlan.snappedCount} ${snappedPlan.snappedCount === 1 ? 'clip' : 'clips'} to spoken sentence boundaries.`,
    );
  }
  const estimatedOutputSec = estimatePlanDuration(snappedPlan.plan);

  // A wildly off target is a warning, not a failure: the user can still undo.
  if (constraints.targetDurationSec && estimatedOutputSec > 0) {
    const ratio = estimatedOutputSec / constraints.targetDurationSec;
    if (ratio > 1.5 || ratio < 0.5) {
      warnings.push(
        `The plan runs ${estimatedOutputSec}s against a ${constraints.targetDurationSec}s target — adjust it after applying.`,
      );
    }
  }

  report(runtime, {
    stage: 'done',
    message: `Plan ready — ${snappedPlan.plan.ops.length} operations, ${estimatedOutputSec}s of output`,
    progress: 1,
  });

  return {
    ok: true,
    plan: snappedPlan.plan,
    rationale: planned.plan.summary?.trim() || 'The model returned an edit plan but no summary.',
    warnings,
    usedProvider: planned.providerId,
    usedModel: planned.model,
    estimatedOutputSec,
    analysis,
    constraints,
  };
}