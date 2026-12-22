/**
 * The planning engine.
 *
 * Flow: resolve routed planner model(s) → build the EditPlan prompt →
 * stream the completion → extract JSON → zod-validate (`parseEditPlan`) →
 * semantic repair against the project → up to 2 repair turns feeding the
 * validation issues back → fail over to the next provider.
 *
 * The model can only ever return an EditPlan. Anything that does not validate
 * is dropped with a warning; nothing is invented to fill gaps.
 */
import type { EditPlan, Project } from '../core/types';
import { extractJsonObject, parseEditPlan } from '../core/schema';
import type {
  ChatChunk,
  ChatMessage,
  PlanContext,
  PlanResult,
  ProviderAdapter,
  ProviderAdapterId,
  ProviderConfig,
  ProviderStore,
} from './types';
import { AiError, isAiError, PlanFailedError, toAiError, truncate } from './errors';
import { providerNeedsKey, resolveTaskRouting, type RoutingCandidate } from './catalog';
import { MAX_PLAN_OPS, buildPlannerMessages, buildRepairMessages, totalTokenEstimate, type PlannerPromptOptions, type PromptMotionTemplate } from './prompt';
import { validatePlanAgainstProject } from './planValidate';
import { getAdapter } from './providers';
import { getProviderKey } from './keys';
import { providerStore } from './store';
import { getSkill } from './skills';

/**
 * House directing rules every edit is planned against. Loaded from the skill
 * library so the same text the agent sees is the text the planner sees. A
 * missing skill degrades to '' rather than failing the plan.
 */
export function plannerDirectingRules(): string {
  const skill = getSkill('reel-motion-rules');
  if (!skill) return '';
  return ['HOUSE DIRECTING RULES (read before choosing any op):', skill.body].join('\n');
}

/** Per-route time budget: a hung route falls through to the next candidate. */
export const DEFAULT_ROUTE_TIMEOUT_MS = 90_000;

/** Abort as soon as either input aborts; removes its listener when it fires. */
function mergeAbortSignals(a: AbortSignal, b: AbortSignal): AbortSignal {
  if (a.aborted || b.aborted) {
    const pre = new AbortController();
    pre.abort();
    return pre.signal;
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  a.addEventListener('abort', onAbort, { once: true });
  b.addEventListener('abort', onAbort, { once: true });
  controller.signal.addEventListener(
    'abort',
    () => {
      a.removeEventListener('abort', onAbort);
      b.removeEventListener('abort', onAbort);
    },
    { once: true },
  );
  return controller.signal;
}

export interface PlannerProgress {
  providerId: string;
  model: string;
  phase: 'plan' | 'repair';
  attempt: number;
  /** characters of model output received so far */
  chars: number;
}

export interface PlannerOptions {
  /** extra repair turns after the first invalid answer (default 2) */
  maxRepairAttempts?: number;
  temperature?: number;
  /** input context budget before frames/long context are trimmed */
  maxContextTokens?: number;
  maxOutputTokens?: number;
  maxPlanOps?: number;
  maxClips?: number;
  /** per-route time budget in ms; a hung route falls through (default 90s) */
  routeTimeoutMs?: number;
  motionTemplates?: PromptMotionTemplate[];
  styleIds?: string[];
  onProgress?: (progress: PlannerProgress) => void;
}

export interface PlannerDeps {
  store: Pick<ProviderStore, 'ordered' | 'get'>;
  getAdapter: (id: ProviderAdapterId) => ProviderAdapter;
  getKey: (provider: ProviderConfig) => Promise<string | null>;
  /** override routing (tests / advanced UI) */
  getCandidates?: (requireVision: boolean) => RoutingCandidate[];
}

export interface Planner {
  plan(ctx: PlanContext, signal?: AbortSignal): Promise<PlanResult>;
}

export interface PlanContextInput {
  project: Project;
  prompt: string;
  mode: PlanContext['mode'];
  mediaAnalysis?: PlanContext['mediaAnalysis'];
  candidates?: PlanContext['candidates'];
  frames?: PlanContext['frames'];
  selectedClipIds?: string[];
  maxClips?: number;
  targetDuration?: number;
}

/** Build a PlanContext from app state. Trims the brief and keeps ids as given. */
export function buildPlanContext(input: PlanContextInput): PlanContext {
  return {
    project: input.project,
    prompt: input.prompt.trim(),
    mode: input.mode,
    ...(input.mediaAnalysis ? { mediaAnalysis: input.mediaAnalysis } : {}),
    ...(input.candidates ? { candidates: input.candidates } : {}),
    ...(input.frames && input.frames.length > 0 ? { frames: input.frames } : {}),
    ...(input.selectedClipIds && input.selectedClipIds.length > 0 ? { selectedClipIds: input.selectedClipIds } : {}),
    ...(input.maxClips !== undefined ? { maxClips: input.maxClips } : {}),
    ...(input.targetDuration !== undefined ? { targetDuration: input.targetDuration } : {}),
  };
}

function mergeUsage(
  total: { inputTokens?: number; outputTokens?: number } | undefined,
  next: { inputTokens?: number; outputTokens?: number } | undefined,
): { inputTokens?: number; outputTokens?: number } | undefined {
  if (!next) return total;
  if (!total) return { ...next };
  const inputTokens = (total.inputTokens ?? 0) + (next.inputTokens ?? 0);
  const outputTokens = (total.outputTokens ?? 0) + (next.outputTokens ?? 0);
  return {
    ...(total.inputTokens !== undefined || next.inputTokens !== undefined ? { inputTokens } : {}),
    ...(total.outputTokens !== undefined || next.outputTokens !== undefined ? { outputTokens } : {}),
  };
}

/**
 * Keep the request inside the model context window. Images are dropped first
 * (they are the most expensive), then the user context is truncated.
 */
function fitMessagesToBudget(
  messages: ChatMessage[],
  maxContextTokens: number,
): { messages: ChatMessage[]; warnings: string[] } {
  const warnings: string[] = [];
  let current = messages;
  if (totalTokenEstimate(current) <= maxContextTokens) return { messages: current, warnings };

  let droppedImages = 0;
  current = current.map((message) => {
    if (!message.images || message.images.length === 0) return message;
    droppedImages += message.images.length;
    return {
      ...message,
      images: undefined,
      content: `${message.content}\n\n[${message.images.length} sampled frame(s) omitted to fit the model context window.]`,
    };
  });
  if (droppedImages > 0) {
    warnings.push(`Omitted ${droppedImages} sampled frame(s) to fit the model context window.`);
  }
  if (totalTokenEstimate(current) <= maxContextTokens) return { messages: current, warnings };

  // Hard truncate the largest message contents proportionally.
  const estimated = totalTokenEstimate(current);
  const ratio = maxContextTokens / Math.max(1, estimated);
  let truncated = false;
  current = current.map((message) => {
    const maxChars = Math.max(2_000, Math.floor(message.content.length * ratio));
    if (message.content.length <= maxChars) return message;
    truncated = true;
    return { ...message, content: `${message.content.slice(0, maxChars)}\n\n[context truncated to fit the model window]` };
  });
  if (truncated) warnings.push('The planning context was truncated to fit the model context window.');
  return { messages: current, warnings };
}

interface CompletionResult {
  text: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export function createPlanner(deps: Partial<PlannerDeps> = {}, options: PlannerOptions = {}): Planner {
  const resolvedDeps: PlannerDeps = {
    store: deps.store ?? providerStore,
    getAdapter: deps.getAdapter ?? getAdapter,
    getKey: deps.getKey ?? getProviderKey,
    getCandidates: deps.getCandidates,
  };
  const maxRepairAttempts = Math.max(0, options.maxRepairAttempts ?? 2);
  const temperature = options.temperature ?? 0.2;
  const maxContextTokens = options.maxContextTokens ?? 100_000;

  /**
   * Providers that can actually run, in the order they should be tried.
   *
   * Keyless CLI / local rows come first so a default unkeyed gemini/openrouter
   * entry can never shadow a configured CLI or local provider. Key-requiring
   * rows keep their configured order (an unkeyed one still surfaces its own auth
   * error rather than being silently dropped). `authenticated` is the same list
   * minus rows with no usable key, for vision routing.
   */
  async function resolvePool(): Promise<{ pool: ProviderConfig[]; authenticated: ProviderConfig[] }> {
    const ordered = resolvedDeps.store.ordered();
    const keyless: ProviderConfig[] = [];
    const keyRequired: ProviderConfig[] = [];
    const authenticated: ProviderConfig[] = [];
    for (const provider of ordered) {
      if (!providerNeedsKey(provider)) {
        keyless.push(provider);
        authenticated.push(provider);
        continue;
      }
      let hasKey = false;
      try {
        hasKey = ((await resolvedDeps.getKey(provider)) ?? '').trim().length > 0;
      } catch {
        hasKey = false;
      }
      keyRequired.push(provider);
      if (hasKey) authenticated.push(provider);
    }
    return { pool: [...keyless, ...keyRequired], authenticated };
  }

  async function resolveCandidates(framesAttached: boolean, warnings: string[]): Promise<{ candidates: RoutingCandidate[]; framesAttached: boolean }> {
    if (resolvedDeps.getCandidates) {
      return { candidates: resolvedDeps.getCandidates(framesAttached), framesAttached };
    }
    const { pool, authenticated } = await resolvePool();
    if (framesAttached) {
      // Only providers that can really authenticate may be asked for vision; an
      // unkeyed cloud row would otherwise fail with a misleading auth error.
      const vision = resolveTaskRouting(authenticated, 'planner', { requireVision: true });
      if (vision.length > 0) return { candidates: vision, framesAttached: true };
      warnings.push('No vision-capable planner model is available; sampled frames were ignored.');
      return { candidates: resolveTaskRouting(pool, 'planner', {}), framesAttached: false };
    }
    return { candidates: resolveTaskRouting(pool, 'planner', {}), framesAttached };
  }

  async function resolveKey(provider: ProviderConfig): Promise<string | null> {
    const stored = await resolvedDeps.getKey(provider);
    const trimmed = stored?.trim() ?? '';
    if (!providerNeedsKey(provider)) return trimmed;
    return trimmed.length > 0 ? trimmed : null;
  }

  async function collectCompletion(
    adapter: ProviderAdapter,
    provider: ProviderConfig,
    modelId: string,
    messages: ChatMessage[],
    key: string,
    signal: AbortSignal | undefined,
    phase: 'plan' | 'repair',
    attempt: number,
    maxOutputTokens: number,
  ): Promise<CompletionResult> {
    let text = '';
    let usage: { inputTokens?: number; outputTokens?: number } | undefined;
    const request = {
      providerId: provider.id,
      model: modelId,
      messages,
      temperature,
      maxTokens: maxOutputTokens,
      json: true,
      signal,
    };
    try {
      for await (const chunk of adapter.chat(request, key) as AsyncIterable<ChatChunk>) {
        if (chunk.type === 'text') {
          text += chunk.text;
          options.onProgress?.({ providerId: provider.id, model: modelId, phase, attempt, chars: text.length });
        } else if (chunk.type === 'done') {
          usage = mergeUsage(usage, chunk.usage);
        } else if (chunk.type === 'error') {
          throw new AiError(chunk.retryable ? 'server' : 'invalid', chunk.error, {
            providerId: provider.id,
            model: modelId,
            retryable: chunk.retryable,
          });
        }
      }
    } catch (error) {
      throw toAiError(error, 'network', { providerId: provider.id, model: modelId });
    }
    if (!text.trim()) {
      throw new AiError('invalid', 'The planning model returned an empty response.', {
        providerId: provider.id,
        model: modelId,
      });
    }
    return { text, usage };
  }

  async function attemptCandidate(
    ctx: PlanContext,
    candidate: RoutingCandidate,
    framesAttached: boolean,
    promptOptions: PlannerPromptOptions,
    warnings: string[],
    signal: AbortSignal | undefined,
  ): Promise<PlanResult> {
    const provider = candidate.provider;
    const model = candidate.model;
    const adapter = resolvedDeps.getAdapter(provider.adapter);

    const key = await resolveKey(provider);
    if (key === null) {
      throw new AiError('auth', `No API key saved for ${provider.label}.`, {
        providerId: provider.id,
        model: model.id,
        retryable: false,
      });
    }

    const planningCtx: PlanContext = framesAttached ? ctx : { ...ctx, frames: undefined };
    const baseMessages = buildPlannerMessages(planningCtx, promptOptions);
    const fitted = fitMessagesToBudget(baseMessages, maxContextTokens);
    warnings.push(...fitted.warnings);

    const maxOutputTokens = Math.min(
      options.maxOutputTokens ?? 8_192,
      model.capabilities.maxOutput || 8_192,
    );
    const requestMessages: ChatMessage[] = fitted.messages;

    let completion = await collectCompletion(adapter, provider, model.id, requestMessages, key, signal, 'plan', 0, maxOutputTokens);
    let usage = completion.usage;

    for (let attempt = 0; attempt <= maxRepairAttempts; attempt += 1) {
      if (signal?.aborted) throw new AiError('aborted');

      const raw = completion.text;
      const parsedJson = extractJsonObject(raw);
      let issues: string[];

      if (parsedJson === null) {
        issues = ['The response contained no JSON object. Return exactly one EditPlan JSON object.'];
      } else {
        const parsed = parseEditPlan(parsedJson);
        if (parsed.ok) {
          const validated = validatePlanAgainstProject(parsed.plan, {
            project: ctx.project,
            maxClips: ctx.maxClips ?? options.maxClips,
            maxPlanOps: options.maxPlanOps ?? MAX_PLAN_OPS,
            motionTemplates: options.motionTemplates,
            styleIds: options.styleIds,
            targetDuration: ctx.targetDuration,
          });
          warnings.push(...validated.warnings);
          const plan = validated.plan;
          const questions = plan.questions ?? [];

          if (plan.ops.length > 0 || questions.length > 0) {
            if ((plan.warnings?.length ?? 0) > 0) {
              warnings.push(...(plan.warnings ?? []).map((warning) => `Model warning: ${warning}`));
            }
            const finalWarnings = [...warnings];
            if (validated.warnings.length > 0) {
              finalWarnings.unshift(...validated.warnings.map((warning) => `Repaired: ${warning}`));
            }
            return {
              plan,
              providerId: provider.id,
              model: model.id,
              ...(usage ? { usage } : {}),
              warnings: finalWarnings,
            };
          }
          issues = ['The plan had no ops and no questions. Return EditPlan ops that edit the timeline, or ask questions if blocked.'];
        } else {
          issues = parsed.issues;
        }
      }

      if (attempt >= maxRepairAttempts) {
        throw new AiError(
          'invalid',
          `The model did not return a valid EditPlan after ${maxRepairAttempts + 1} attempt(s).`,
          {
            providerId: provider.id,
            model: model.id,
            detail: issues.slice(0, 6).join(' | '),
          },
        );
      }

      warnings.push(
        `Repairing plan from ${provider.label} (${attempt + 1}/${maxRepairAttempts}): ${truncate(issues[0] ?? 'invalid output', 160)}`,
      );
      const repairMessages = buildRepairMessages(planningCtx, promptOptions, raw, issues);
      const repairFitted = fitMessagesToBudget(repairMessages, maxContextTokens);
      warnings.push(...repairFitted.warnings);
      completion = await collectCompletion(
        adapter,
        provider,
        model.id,
        repairFitted.messages,
        key,
        signal,
        'repair',
        attempt + 1,
        maxOutputTokens,
      );
      usage = mergeUsage(usage, completion.usage);
    }

    /* unreachable */
    throw new AiError('invalid', 'Planning failed.', { providerId: provider.id, model: model.id });
  }

  return {
    async plan(ctx: PlanContext, signal?: AbortSignal): Promise<PlanResult> {
      if (signal?.aborted) throw new AiError('aborted');
      const warnings: string[] = [];
      const routeTimeoutMs = Math.max(5_000, options.routeTimeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS);
      const requestedFrames = (ctx.frames?.length ?? 0) > 0;
      const { candidates, framesAttached } = await resolveCandidates(requestedFrames, warnings);

      const promptOptions: PlannerPromptOptions = {
        mode: ctx.mode,
        maxClips: ctx.maxClips ?? options.maxClips,
        maxPlanOps: options.maxPlanOps ?? MAX_PLAN_OPS,
        motionTemplates: options.motionTemplates,
        styleIds: options.styleIds,
        targetDuration: ctx.targetDuration,
        // Every edit is planned against the house motion rules (Part 1, rule 3).
        extraInstructions: plannerDirectingRules(),
      };

      const attempts: { providerId: string; model: string; error: AiError }[] = [];
      for (const candidate of candidates) {
        if (signal?.aborted) throw new AiError('aborted');
        // A hung route must fall through, not stall the whole plan. The outer
        // signal still wins: a user cancel is never reported as a timeout.
        const routeController = new AbortController();
        const routeTimer = setTimeout(() => routeController.abort(), routeTimeoutMs);
        const routeSignal = signal
          ? mergeAbortSignals(signal, routeController.signal)
          : routeController.signal;
        try {
          return await attemptCandidate(ctx, candidate, framesAttached, promptOptions, warnings, routeSignal);
        } catch (error) {
          if (signal?.aborted) throw new AiError('aborted');
          const timedOut = routeController.signal.aborted;
          const aiError = timedOut
            ? new AiError('network', `${candidate.provider.label} (${candidate.model.id}) did not answer within ${Math.round(routeTimeoutMs / 1000)}s.`, {
                providerId: candidate.provider.id,
                model: candidate.model.id,
                retryable: true,
              })
            : isAiError(error)
              ? error
              : toAiError(error, 'network', { providerId: candidate.provider.id });
          attempts.push({ providerId: candidate.provider.id, model: candidate.model.id, error: aiError });
          warnings.push(`${candidate.provider.label} (${candidate.model.id}): ${aiError.userMessage}`);
        } finally {
          clearTimeout(routeTimer);
        }
      }

      throw new PlanFailedError(attempts, warnings);
    },
  };
}

/** App-wide planner used by the agent runtime. */
export const planner: Planner = createPlanner();

/** One-shot helper for callers that do not need the runtime instance. */
export async function planEdit(ctx: PlanContext, signal?: AbortSignal): Promise<PlanResult> {
  return planner.plan(ctx, signal);
}
