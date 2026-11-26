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
import { parseInstruction, describeConstraints } from './instruction';
import { compressAnalysis, estimateTokens } from './compress';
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

  const warnings = [...analysis.warnings, ...planned.warnings, ...(planned.plan.warnings ?? [])];
  const estimatedOutputSec = estimatePlanDuration(planned.plan);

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
    message: `Plan ready — ${planned.plan.ops.length} operations, ${estimatedOutputSec}s of output`,
    progress: 1,
  });

  return {
    ok: true,
    plan: planned.plan,
    rationale: planned.plan.summary?.trim() || 'The model returned an edit plan but no summary.',
    warnings,
    usedProvider: planned.providerId,
    usedModel: planned.model,
    estimatedOutputSec,
    analysis,
    constraints,
  };
}