/**
 * Agent runtime: turns a PlanContext into a validated PlanResult, and streams
 * chat replies. It owns the product-level policy:
 *  - per-mode prompt instructions (auto-clips / auto-edit / re-edit / chat),
 *  - hard caps (clips, ops, context tokens, chunk count),
 *  - long-source chunking with offset merging,
 *  - optional frame sampling for vision models,
 *  - honest progress + warnings; no fake progress or invented results.
 */
import type {
  AgentRuntime,
  ChatChunk,
  ChatMessage,
  ImagePart,
  PlanContext,
  PlanResult,
  ProviderAdapter,
  ProviderAdapterId,
  ProviderConfig,
  ProviderStore,
} from './types';
import type { EditPlan, Project } from '../core/types';
import type { MomentCandidate } from './types';
import { AiError, isAiError, PlanFailedError, toAiError } from './errors';
import { estimateUsageCost, providerNeedsKey, resolveTaskRouting, type RoutingCandidate } from './catalog';
import { MAX_PLAN_OPS, type PromptMotionTemplate } from './prompt';
import { buildPlanContext, createPlanner, planner as defaultPlanner, type Planner, type PlannerProgress } from './planner';
import { scoreMoments, selectMoments } from './moments';
import { snapPlanClipBoundaries } from './autocut';
import { getAdapter } from './providers';
import { getProviderKey } from './keys';
import { providerStore } from './store';

export interface AgentCaps {
  /** hard cap on clips one plan may add */
  maxClips: number;
  /** hard cap on ops one plan may carry */
  maxPlanOps: number;
  /** input context budget before frames/context are trimmed */
  maxInputTokens: number;
  /** output token budget per request */
  maxOutputTokens: number;
  /** max chunked planning passes for a long source */
  maxChunks: number;
  /** source seconds per chunked planning pass */
  chunkSeconds: number;
  /** sampled frames attached for vision planning */
  maxFrames: number;
}

export const DEFAULT_AGENT_CAPS: AgentCaps = {
  maxClips: 30,
  maxPlanOps: 120,
  maxInputTokens: 100_000,
  maxOutputTokens: 8_192,
  maxChunks: 12,
  chunkSeconds: 900,
  maxFrames: 6,
};

export type AgentPhase = 'analyzing' | 'sampling' | 'planning' | 'chunk' | 'chat';

export interface AgentProgress {
  phase: AgentPhase;
  detail?: string;
  chars?: number;
  /** present while planning */
  providerId?: string;
  model?: string;
  chunkIndex?: number;
  chunkCount?: number;
}

export interface AgentConfig {
  caps?: Partial<AgentCaps>;
  motionTemplates?: PromptMotionTemplate[];
  styleIds?: string[];
  planner?: Planner;
  store?: Pick<ProviderStore, 'ordered' | 'get'>;
  getAdapter?: (id: ProviderAdapterId) => ProviderAdapter;
  getKey?: (provider: ProviderConfig) => Promise<string | null>;
  /** app-injected frame sampler (needs the media layer); no dependency here */
  frameSampler?: (project: Project, times: number[]) => Promise<{ time: number; image: ImagePart }[]>;
  /**
   * Snap auto-clip source points onto spoken sentences when the analysis has
   * word timings (default true). Off leaves the model's numbers verbatim.
   */
  snapClipBoundaries?: boolean;
  onProgress?: (progress: AgentProgress) => void;
}

// ---------------------------------------------------------------------------
// Prompt builders per mode
// ---------------------------------------------------------------------------

/** Extra instructions appended to the base planner prompt for auto-clips. */
export function buildAutoClipsPrompt(ctx: PlanContext): string {
  const duration =
    ctx.targetDuration ??
    (ctx.mediaAnalysis?.shots?.duration ?? ctx.project.media.reduce((max, asset) => Math.max(max, asset.duration), 0));
  return [
    'AUTO-CLIPS TASK',
    'Pick the strongest moments from the candidate list/analysis and build a short-form edit.',
    'For each chosen moment: set add_clip.in = the moment start in SOURCE seconds, and add_clip.start = its position on the TIMELINE (start at 0 and append without gaps unless a gap is intentional).',
    `Source length is about ${Math.round(duration)}s.`,
    'Avoid dead air, false starts and mid-sentence cuts. Cut on beats or shot boundaries when provided.',
  ].join('\n');
}

/** Extra instructions for a full auto-edit. */
export function buildAutoEditPrompt(ctx: PlanContext): string {
  const assetLines = ctx.project.media
    .slice(0, 20)
    .map((asset) => `${asset.id} (${asset.kind}, ${Math.round(asset.duration)}s)`)
    .join(', ');
  return [
    'AUTO-EDIT TASK',
    `Build a complete vertical edit from these media items: ${assetLines || '(none — ask a question instead of inventing media)'}.`,
    'Order the story, cut dead air, keep the pacing tight, and use captions/titles/motion only where they help.',
  ].join('\n');
}

/** Extra instructions for a focused re-edit of the existing timeline. */
export function buildReEditPrompt(ctx: PlanContext): string {
  const selected = ctx.selectedClipIds ?? [];
  return [
    'RE-EDIT TASK',
    selected.length > 0
      ? `The user selected these clip ids — treat them as the target of the change: ${selected.join(', ')}. Apply the requested change surgically; do not restructure the edit.`
      : 'Apply the requested change surgically; do not restructure the edit.',
    'Use update_clip/move_clip/remove_clip/split_clip/set_transition/set_audio/add_motion as appropriate.',
    'Do not remove or rebuild clips the brief does not mention.',
  ].join('\n');
}

export function buildChatSystemPrompt(): string {
  return [
    'You are the editing assistant inside MittiMotion, a free local-first video editor.',
    'Be concise, concrete and honest. You cannot browse the web, generate footage, or guarantee results.',
    'When the user asks for a timeline change, reply with ONE EditPlan JSON object inside a ```json fence using the same schema the planner uses ' +
      '(planVersion, summary, ops[]). The app extracts and validates it; the user reviews before applying.',
    'Never request or repeat API keys. If something is not possible in this build, say so plainly.',
  ].join('\n');
}

export function prependChatSystem(messages: ChatMessage[]): ChatMessage[] {
  const systemIdx = messages.findIndex((message) => message.role === 'system');
  if (systemIdx >= 0) {
    if (messages[systemIdx].content.includes('editing assistant')) return messages;
    const next = [...messages];
    next[systemIdx] = {
      ...next[systemIdx],
      content: `${buildChatSystemPrompt()}\n\n${next[systemIdx].content}`,
    };
    return next;
  }
  return [{ role: 'system', content: buildChatSystemPrompt() }, ...messages];
}

// ---------------------------------------------------------------------------
// Long-source chunking helpers (pure, unit-tested)
// ---------------------------------------------------------------------------

export interface PlanWindow {
  index: number;
  start: number;
  end: number;
}

/** Split a source duration into planning windows, capped at maxChunks. */
export function chunkWindows(duration: number, chunkSeconds: number, maxChunks: number): PlanWindow[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const seconds = Math.max(30, chunkSeconds);
  const windows: PlanWindow[] = [];
  for (let start = 0; start < duration && windows.length < maxChunks; start += seconds) {
    windows.push({ index: windows.length, start, end: Math.min(duration, start + seconds) });
  }
  return windows;
}

/** Shift every timeline-time inside a plan by `offset` seconds. */
export function offsetPlan(plan: EditPlan, offset: number): EditPlan {
  if (offset === 0) return plan;
  const ops = plan.ops.map((op) => {
    switch (op.op) {
      case 'add_clip':
      case 'add_motion':
        return { ...op, start: Math.max(0, op.start + offset) };
      case 'move_clip':
        return { ...op, start: Math.max(0, op.start + offset) };
      case 'split_clip':
        return { ...op, at: Math.max(0, op.at + offset) };
      case 'add_captions':
        return {
          ...op,
          cues: op.cues.map((cue) => ({
            ...cue,
            start: Math.max(0, cue.start + offset),
            end: Math.max(0, cue.end + offset),
            ...(cue.words ? { words: cue.words.map((word) => ({ ...word, start: Math.max(0, word.start + offset), end: Math.max(0, word.end + offset) })) } : {}),
          })),
        };
      default:
        return op;
    }
  });
  return { ...plan, ops };
}

/** End time of the latest timeline element the plan introduces (best effort). */
export function planEndTime(plan: EditPlan): number {
  let end = 0;
  for (const op of plan.ops) {
    if (op.op === 'add_clip' || op.op === 'add_motion') end = Math.max(end, op.start + op.duration);
    else if (op.op === 'move_clip') end = Math.max(end, op.start);
    else if (op.op === 'add_captions') for (const cue of op.cues) end = Math.max(end, cue.end);
  }
  return end;
}

/** Merge chunk plans with timeline offsets and enforce the hard caps. */
export function mergeChunkPlans(
  plans: EditPlan[],
  caps: Pick<AgentCaps, 'maxClips' | 'maxPlanOps'>,
): { plan: EditPlan; warnings: string[] } {
  const warnings: string[] = [];
  const ops: EditPlan['ops'] = [];
  const questions: string[] = [];
  const modelWarnings: string[] = [];
  const summaries: string[] = [];
  let offset = 0;
  let addedClips = 0;
  let clipCapApplied = false;

  for (const chunkPlan of plans) {
    const shifted = offsetPlan(chunkPlan, offset);
    for (const op of shifted.ops) {
      if (op.op === 'add_clip') {
        if (addedClips >= caps.maxClips) {
          if (!clipCapApplied) {
            warnings.push(`Chunked plan exceeded the ${caps.maxClips}-clip cap; extra clips were dropped.`);
            clipCapApplied = true;
          }
          continue;
        }
        addedClips += 1;
      }
      ops.push(op);
    }
    offset = Math.max(offset, planEndTime(shifted));
    if (chunkPlan.summary) summaries.push(chunkPlan.summary.trim());
    questions.push(...(chunkPlan.questions ?? []));
    modelWarnings.push(...(chunkPlan.warnings ?? []));
  }

  const capped = ops.length > caps.maxPlanOps ? ops.slice(0, caps.maxPlanOps) : ops;
  if (ops.length > caps.maxPlanOps) {
    warnings.push(`Chunked plan had ${ops.length} ops; only the first ${caps.maxPlanOps} were kept.`);
  }

  return {
    plan: {
      planVersion: 1,
      summary: summaries.join(' ').trim() || 'AI edit plan',
      ops: capped,
      ...(questions.length > 0 ? { questions: questions.slice(0, 10) } : {}),
      ...(modelWarnings.length > 0 ? { warnings: modelWarnings.slice(0, 20) } : {}),
    },
    warnings,
  };
}

function mergeUsage(  total: { inputTokens?: number; outputTokens?: number } | undefined,
  next: { inputTokens?: number; outputTokens?: number } | undefined,
): { inputTokens?: number; outputTokens?: number } | undefined {
  if (!next) return total;
  if (!total) return { ...next };
  return {
    inputTokens: (total.inputTokens ?? 0) + (next.inputTokens ?? 0),
    outputTokens: (total.outputTokens ?? 0) + (next.outputTokens ?? 0),
  };
}

export interface PlanCostEstimate {
  inputTokensEstimate: number;
  /** only known after the call when the provider reports usage */
  usdEstimate: number | null;
  free: boolean;
  note: string;
}

/** Rough pre-flight token estimate for the planning request (context + output). */
export function estimatePlanRequestTokens(ctx: PlanContext, caps: AgentCaps): number {
  const analysisChars = ctx.mediaAnalysis ? JSON.stringify(ctx.mediaAnalysis).length : 0;
  const frames = (ctx.frames?.length ?? 0) * 500;
  const promptChars = ctx.prompt.length;
  const candidates = JSON.stringify(ctx.candidates ?? []).length;
  return Math.ceil((analysisChars + promptChars + candidates) / 4) + frames + caps.maxOutputTokens;
}

/** Cost estimate from the usage a provider reported. */
export function estimateResultCost(modelId: string, usage: PlanResult['usage']): { usd: number | null; free: boolean; note: string } {
  return estimateUsageCost(modelId, usage);
}

/** Choose evenly spaced times for frame sampling, avoiding the exact source ends. */
export function sampleTimesForProject(project: Project, maxFrames: number): number[] {
  const duration = project.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
  if (duration <= 0 || maxFrames <= 0) return [];
  const fractions = maxFrames === 1 ? [0.5] : Array.from({ length: maxFrames }, (_, index) => (index + 0.5) / maxFrames);
  return fractions.map((fraction) => Math.round(duration * fraction * 1000) / 1000);
}

function applyCaps(planResult: PlanResult, caps: AgentCaps): PlanResult {
  const warnings = [...planResult.warnings];
  let ops = planResult.plan.ops;
  if (ops.length > caps.maxPlanOps) {
    warnings.push(`Plan had ${ops.length} ops; trimmed to the ${caps.maxPlanOps}-op cap.`);
    ops = ops.slice(0, caps.maxPlanOps);
  }
  const clipCount = ops.filter((op) => op.op === 'add_clip').length;
  if (clipCount > caps.maxClips) {
    let seen = 0;
    ops = ops.filter((op) => {
      if (op.op !== 'add_clip') return true;
      seen += 1;
      return seen <= caps.maxClips;
    });
    warnings.push(`Plan added ${clipCount} clips; trimmed to the ${caps.maxClips}-clip cap.`);
  }
  if (ops === planResult.plan.ops) return { ...planResult, warnings };
  return { ...planResult, warnings, plan: { ...planResult.plan, ops } };
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

interface ResolvedAgentDeps {
  store: Pick<ProviderStore, 'ordered' | 'get'>;
  getAdapter: (id: ProviderAdapterId) => ProviderAdapter;
  getKey: (provider: ProviderConfig) => Promise<string | null>;
}

export class DefaultAgentRuntime implements AgentRuntime {
  readonly caps: AgentCaps;
  private readonly config: AgentConfig;
  private readonly deps: ResolvedAgentDeps;
  private readonly planner: Planner;

  constructor(config: AgentConfig = {}) {
    this.config = config;
    this.caps = { ...DEFAULT_AGENT_CAPS, ...(config.caps ?? {}) };
    this.deps = {
      store: config.store ?? providerStore,
      getAdapter: config.getAdapter ?? getAdapter,
      getKey: config.getKey ?? getProviderKey,
    };
    this.planner =
      config.planner ??
      createPlanner(this.deps, {
        maxClips: this.caps.maxClips,
        maxPlanOps: this.caps.maxPlanOps,
        maxContextTokens: this.caps.maxInputTokens,
        maxOutputTokens: this.caps.maxOutputTokens,
        motionTemplates: config.motionTemplates,
        styleIds: config.styleIds,
        onProgress: (progress: PlannerProgress) => {
          config.onProgress?.({
            phase: progress.phase === 'repair' ? 'planning' : 'planning',
            detail: progress.phase === 'repair' ? `repair ${progress.attempt}` : undefined,
            chars: progress.chars,
            providerId: progress.providerId,
            model: progress.model,
          });
        },
      });
  }

  // ---- planning ---------------------------------------------------------

  async plan(ctx: PlanContext, signal?: AbortSignal): Promise<PlanResult> {
    if (signal?.aborted) throw new AiError('aborted');
    this.emit({ phase: 'analyzing' });

    const modeInstructions =
      ctx.mode === 'auto-clips'
        ? buildAutoClipsPrompt(ctx)
        : ctx.mode === 'auto-edit'
          ? buildAutoEditPrompt(ctx)
          : ctx.mode === 're-edit'
            ? buildReEditPrompt(ctx)
            : '';

    const prepared = this.applyCapsToContext(ctx);
    const warnings: string[] = [...prepared.warnings];

    // Frame sampling only when the app injected a sampler and the caller did not.
    let planningCtx = prepared.ctx;
    if (!planningCtx.frames || planningCtx.frames.length === 0) {
      const sampled = await this.sampleFrames(planningCtx, warnings);
      if (sampled.length > 0) planningCtx = { ...planningCtx, frames: sampled };
    }

    const sourceDuration = this.estimateSourceDuration(planningCtx);
    const shouldChunk =
      planningCtx.mode === 'auto-clips' &&
      sourceDuration > this.caps.chunkSeconds &&
      this.hasAnalysisForChunking(planningCtx);

    if (shouldChunk) {
      const chunked = await this.planChunks(planningCtx, modeInstructions, warnings, signal);
      return this.snapPlannedClips(chunked, planningCtx);
    }

    this.emit({ phase: 'planning' });
    const result = await this.planner.plan(
      {
        ...planningCtx,
        maxClips: Math.min(planningCtx.maxClips ?? this.caps.maxClips, this.caps.maxClips),
      },
      signal,
    );
    return this.snapPlannedClips(applyCaps({ ...result, warnings: [...warnings, ...result.warnings] }, this.caps), planningCtx);
  }

  /**
   * The last pass over an auto-clips plan before the app applies it: clip edges
   * move onto spoken sentences when the transcript carries word timings. It is
   * deliberately a no-op for other modes (their plans are instructions about
   * existing clips) and when the analysis has no word timings.
   */
  private snapPlannedClips(result: PlanResult, ctx: PlanContext): PlanResult {
    if (this.config.snapClipBoundaries === false || ctx.mode !== 'auto-clips') return result;
    const snapped = snapPlanClipBoundaries(result.plan, ctx.mediaAnalysis?.transcript, {
      sourceDuration: this.estimateSourceDuration(ctx),
    });
    if (snapped.snappedCount === 0) return result;
    return { ...result, plan: snapped.plan };
  }

  private applyCapsToContext(ctx: PlanContext): { ctx: PlanContext; warnings: string[] } {
    const warnings: string[] = [];
    let maxClips = ctx.maxClips;
    if (maxClips !== undefined && maxClips > this.caps.maxClips) {
      warnings.push(`Requested clip cap ${maxClips} exceeds the hard cap; using ${this.caps.maxClips}.`);
      maxClips = this.caps.maxClips;
    }
    return { ctx: { ...ctx, ...(maxClips !== undefined ? { maxClips } : { maxClips: this.caps.maxClips }) }, warnings };
  }

  private async sampleFrames(ctx: PlanContext, warnings: string[]): Promise<{ time: number; image: ImagePart }[]> {
    if (!this.config.frameSampler) return [];
    const times = sampleTimesForProject(ctx.project, this.caps.maxFrames);
    if (times.length === 0) return [];
    this.emit({ phase: 'sampling', detail: `${times.length} frame(s)` });
    try {
      const frames = await this.config.frameSampler(ctx.project, times);
      return frames.slice(0, this.caps.maxFrames);
    } catch (error) {
      warnings.push(
        `Frame sampling failed (${error instanceof Error ? error.message : 'unknown error'}); planning without sampled frames.`,
      );
      return [];
    }
  }

  private estimateSourceDuration(ctx: PlanContext): number {
    const analyzed = ctx.mediaAnalysis?.shots?.duration;
    if (typeof analyzed === 'number' && analyzed > 0) return analyzed;
    return ctx.project.media.reduce((max, asset) => Math.max(max, asset.duration), 0);
  }

  private hasAnalysisForChunking(ctx: PlanContext): boolean {
    return Boolean(
      (ctx.candidates && ctx.candidates.length > 0) ||
        ctx.mediaAnalysis?.shots ||
        ctx.mediaAnalysis?.audio ||
        ctx.mediaAnalysis?.transcript,
    );
  }

  private candidatesForChunk(ctx: PlanContext): MomentCandidate[] {
    if (ctx.candidates && ctx.candidates.length > 0) return ctx.candidates;
    const scored = scoreMoments({
      analysis: ctx.mediaAnalysis,
      media: ctx.project.media,
    });
    return selectMoments(scored, {
      maxClips: this.caps.maxClips,
      ...(ctx.targetDuration !== undefined ? { targetDuration: ctx.targetDuration } : {}),
    });
  }

  private async planChunks(
    ctx: PlanContext,
    modeInstructions: string,
    warnings: string[],
    signal?: AbortSignal,
  ): Promise<PlanResult> {
    const sourceDuration = this.estimateSourceDuration(ctx);
    const windows = chunkWindows(sourceDuration, this.caps.chunkSeconds, this.caps.maxChunks);
    if (windows.length <= 1) {
      const result = await this.planner.plan(
        { ...ctx, maxClips: Math.min(ctx.maxClips ?? this.caps.maxClips, this.caps.maxClips) },
        signal,
      );
      return applyCaps({ ...result, warnings: [...warnings, ...result.warnings] }, this.caps);
    }

    const candidates = this.candidatesForChunk(ctx);
    if (candidates.length === 0) {
      warnings.push('Long source has no analysis-derived candidates; planning it in one pass can exceed the model context.');
      const result = await this.planner.plan(
        { ...ctx, maxClips: Math.min(ctx.maxClips ?? this.caps.maxClips, this.caps.maxClips) },
        signal,
      );
      return applyCaps({ ...result, warnings: [...warnings, ...result.warnings] }, this.caps);
    }

    warnings.push(
      `Long source (${Math.round(sourceDuration)}s): planning in ${windows.length} windows of up to ${this.caps.chunkSeconds}s.`,
    );
    const chunkPlans: EditPlan[] = [];
    let usage: PlanResult['usage'];
    let lastProviderId = '';
    let lastModel = '';
    const chunkAttempts: { providerId: string; model: string; error: AiError }[] = [];

    for (const window of windows) {
      if (signal?.aborted) throw new AiError('aborted');
      const windowCandidates = candidates.filter(
        (candidate) => candidate.start >= window.start && candidate.start < window.end,
      );
      if (windowCandidates.length === 0) continue;
      this.emit({
        phase: 'chunk',
        detail: `window ${window.start}-${window.end}s`,
        chunkIndex: window.index + 1,
        chunkCount: windows.length,
      });
      const windowCtx = buildPlanContext({
        project: ctx.project,
        prompt: ctx.prompt,
        mode: 'auto-clips',
        mediaAnalysis: ctx.mediaAnalysis,
        candidates: windowCandidates,
        frames: ctx.frames,
        maxClips: this.caps.maxClips,
        targetDuration: ctx.targetDuration,
      });
      const windowOffsets = [
        modeInstructions,
        `CHUNK WINDOW: source seconds ${Math.round(window.start)}-${Math.round(window.end)}. Only choose candidates inside this window.`,
        'Place the chosen clips sequentially on the timeline in the order you want them to play (start at 0 for this plan); the app concatenates chunks.',
      ].join('\n');
      try {
        const result = await this.planner.plan(
          {
            ...windowCtx,
            maxClips: Math.min(windowCtx.maxClips ?? this.caps.maxClips, this.caps.maxClips),
          },
          signal,
        );
        chunkPlans.push(result.plan);
        usage = mergeUsage(usage, result.usage);
        lastProviderId = result.providerId;
        lastModel = result.model;
        warnings.push(
          ...result.warnings.filter((warning) => !warning.startsWith('Repaired:')),
        );
      } catch (error) {
        const aiError = isAiError(error) ? error : toAiError(error, 'network');
        if (aiError.kind === 'aborted') throw aiError;
        chunkAttempts.push({ providerId: 'chunk', model: `${window.start}-${window.end}`, error: aiError });
        warnings.push(`Window ${Math.round(window.start)}-${Math.round(window.end)}s failed: ${aiError.userMessage}`);
      }
    }

    if (chunkPlans.length === 0) {
      throw new PlanFailedError(chunkAttempts, warnings);
    }

    const merged = mergeChunkPlans(chunkPlans, this.caps);
    return {
      plan: merged.plan,
      providerId: lastProviderId || 'unknown',
      model: lastModel || 'chunked',
      ...(usage ? { usage } : {}),
      warnings: [...warnings, ...merged.warnings],
    };
  }

  // ---- chat -------------------------------------------------------------

  async *chat(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<ChatChunk> {
    if (signal?.aborted) {
      yield { type: 'error', error: 'Cancelled.', retryable: false };
      return;
    }
    const prepared = prependChatSystem(messages);
    this.emit({ phase: 'chat' });

    const candidates = this.chatCandidates();
    if (candidates.length === 0) {
      yield { type: 'error', error: 'No AI provider is configured. Add a provider key in Settings → AI providers.', retryable: false };
      return;
    }

    let lastError = 'No provider answered.';
    for (const candidate of candidates) {
      if (signal?.aborted) {
        yield { type: 'error', error: 'Cancelled.', retryable: false };
        return;
      }
      let key: string | null = null;
      try {
        const stored = await this.deps.getKey(candidate.provider);
        const trimmed = stored?.trim() ?? '';
        if (providerNeedsKey(candidate.provider) && !trimmed) {
          lastError = `No API key saved for ${candidate.provider.label}.`;
          continue;
        }
        key = trimmed;
      } catch (error) {
        lastError = isAiError(error) ? error.userMessage : 'Could not read the stored API key.';
        continue;
      }

      const adapter = this.deps.getAdapter(candidate.provider.adapter);
      let committed = false;
      try {
        for await (const chunk of adapter.chat(
          {
            providerId: candidate.provider.id,
            model: candidate.model.id,
            messages: prepared,
            temperature: 0.5,
            maxTokens: Math.min(4_096, candidate.model.capabilities.maxOutput || 4_096),
            signal,
          },
          key,
        )) {
          if (chunk.type === 'text') {
            if (!chunk.text) continue;
            committed = true;
            yield chunk;
          } else if (chunk.type === 'done') {
            yield chunk;
            return;
          } else {
            // error chunk
            if (!committed) {
              lastError = chunk.error;
              break;
            }
            yield chunk;
            return;
          }
        }
        if (committed) return;
      } catch (error) {
        const aiError = isAiError(error) ? error : toAiError(error, 'network', { providerId: candidate.provider.id });
        if (aiError.kind === 'aborted') {
          yield { type: 'error', error: 'Cancelled.', retryable: false };
          return;
        }
        lastError = aiError.userMessage;
        if (committed) {
          yield { type: 'error', error: aiError.userMessage, retryable: aiError.retryable };
          return;
        }
      }
    }

    yield { type: 'error', error: lastError, retryable: true };
  }

  private chatCandidates(): RoutingCandidate[] {
    const fast = resolveTaskRouting(this.deps.store.ordered(), 'fast');
    if (fast.length > 0) return fast;
    return resolveTaskRouting(this.deps.store.ordered(), 'planner');
  }

  private emit(progress: AgentProgress): void {
    try {
      this.config.onProgress?.(progress);
    } catch {
      /* progress listeners must not break planning */
    }
  }
}

// ---------------------------------------------------------------------------
// Default runtime + app configuration seam
// ---------------------------------------------------------------------------

let configuredRuntime: AgentRuntime | null = null;

/** App composition calls this once with motion templates / frame sampler. */
export function configureAgentRuntime(config: AgentConfig): AgentRuntime {
  configuredRuntime = new DefaultAgentRuntime(config);
  return configuredRuntime;
}

/** The runtime UI hooks should use (configured one when present). */
export function getAgentRuntime(): AgentRuntime {
  return configuredRuntime ?? defaultAgentRuntime;
}

export function resetAgentRuntimeForTests(): void {
  configuredRuntime = null;
}

/** Default runtime using the app-wide planner, store and key store. */
export const defaultAgentRuntime: AgentRuntime = new DefaultAgentRuntime({ planner: defaultPlanner });
