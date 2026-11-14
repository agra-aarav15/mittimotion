/**
 * AutoCut contracts.
 *
 * AutoCut is chat-directed editing for a long source: the user writes "cut me a
 * 60s reel of the best parts" and the engine returns a validated EditPlan that
 * the UI applies in one undoable step.
 *
 * The public shape is frozen for the UI. If a field has to change, change it
 * here and tell the UI — do not add parallel shapes.
 */
import type { EditPlan } from '../../core/types';
import type { MediaAnalysis, MomentCandidate } from '../types';

/** Everything the user can ask for. */
export interface AutoCutRequest {
  /** the free-text instruction, e.g. "cut me a 60s reel of the punchiest bits" */
  instruction: string;
  /** seconds; parsed from the instruction when omitted */
  targetDurationSec?: number;
  /** free-text style hint ("cinematic", "punchy", "talking head") */
  styleHint?: string;
  /** provider id to route through; undefined = normal failover order */
  provider?: string;
  /** want burned-in captions? parsed from the instruction when omitted */
  captions?: boolean;
  aspect?: '16:9' | '9:16' | '1:1';
  /** override the dossier token budget (defaults to DEFAULT_DOSSIER_TOKEN_BUDGET) */
  tokenBudget?: number;
}

/** What the engine managed to learn about the source, before it asks the model. */
export interface AutoCutAnalysis {
  duration: number;
  transcript?: MediaAnalysis['transcript'];
  shots: number[];
  audioEvents: { time: number; kind: 'silence' | 'peak'; strength: number }[];
  moments: MomentCandidate[];
  /** analysis layers that were unavailable, in plain language */
  warnings: string[];
}

/** Constraints parsed out of the instruction (no model involved). */
export interface AutoCutConstraints {
  targetDurationSec?: number;
  style?: 'punchy' | 'cinematic' | 'talking-head' | 'documentary' | 'unknown';
  captions: boolean;
  aspect?: '16:9' | '9:16' | '1:1';
  /** the instruction with the constraint phrases left in place (models read intent) */
  instruction: string;
}

export type AutoCutFailureKind = 'no-provider' | 'no-media' | 'invalid-plan' | 'aborted' | 'provider-error';

/**
 * A failed run. Always carries a sentence a person can act on — AutoCut must
 * never fail silently and must never invent an edit.
 */
export interface AutoCutFailure {
  ok: false;
  kind: AutoCutFailureKind;
  /** shown to the user verbatim */
  message: string;
  /** what to do about it, when there is something to do */
  action?: { label: string; target: 'settings-providers' | 'import-media' | 'editor' };
  /** provider/model detail for the expandable "what happened" line */
  detail?: string;
  warnings: string[];
}

export interface AutoCutSuccess {
  ok: true;
  plan: EditPlan;
  /** one short paragraph explaining the shape of the cut */
  rationale: string;
  warnings: string[];
  usedProvider: string;
  usedModel: string;
  /** sum of the clip durations in the returned plan, in seconds */
  estimatedOutputSec: number;
  /** the analysis that produced the plan, so the UI can show what it knew */
  analysis: AutoCutAnalysis;
  constraints: AutoCutConstraints;
}

export type AutoCutResult = AutoCutSuccess | AutoCutFailure;

/** Progress the UI can render honestly (each value is a real stage, not a timer). */
export type AutoCutStage = 'analysing' | 'transcribing' | 'scoring' | 'thinking' | 'done';

export interface AutoCutProgressEvent {
  stage: AutoCutStage;
  message: string;
  /** 0..1, coarse but real */
  progress: number;
}

/** The source the cut is about. */
export interface AutoCutSource {
  assetId: string;
  name: string;
  /** seconds */
  duration: number;
}

/**
 * Everything the engine needs from the outside. Injected so the whole pipeline
 * is unit-testable with no DOM, no network and no store.
 */
export interface AutoCutRuntime {
  /** analyse the source; may return fewer layers than were asked for */
  analyse: (source: AutoCutSource) => Promise<AutoCutAnalysis>;
  /** run the planner; resolves with a validated plan or throws */
  plan: (input: {
    prompt: string;
    dossier: string;
    constraints: AutoCutConstraints;
    provider?: string;
    signal?: AbortSignal;
  }) => Promise<{ plan: EditPlan; providerId: string; model: string; warnings: string[] }>;
  /** true when at least one provider is configured and usable */
  hasProvider: () => Promise<boolean>;
  onProgress?: (event: AutoCutProgressEvent) => void;
  signal?: AbortSignal;
}

/** Token budget for the compressed dossier (the model's input). */
export const DEFAULT_DOSSIER_TOKEN_BUDGET = 6000;