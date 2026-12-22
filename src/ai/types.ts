/**
 * AI layer contract: providers, capabilities, agent runtime, analysis.
 * Owned by ai-layer (src/ai). Models may only produce EditPlan objects.
 */
import type { EditPlan, Project } from '../core/types';

export type ProviderAdapterId =
  | 'openai-compatible'
  | 'gemini'
  | 'anthropic'
  /** Any locally installed AI CLI, run through the desktop shell's spawn bridge. */
  | 'cli';

export interface ModelCapabilities {
  /** can accept image inputs */
  vision?: boolean;
  /** can accept short video inputs directly */
  video?: boolean;
  /** can accept audio inputs */
  audio?: boolean;
  /** reliable structured JSON output */
  json?: boolean;
  /** tool/function calling */
  tools?: boolean;
  /** context window in tokens */
  context?: number;
  /** max output tokens */
  maxOutput?: number;
}

export interface ModelInfo {
  id: string;
  label: string;
  capabilities: ModelCapabilities;
  free?: boolean;
  notes?: string;
}

export interface TaskRouting {
  /** builds EditPlans */
  planner?: string;
  /** analyses images / frames */
  vision?: string;
  /** cheap/fast helper calls */
  fast?: string;
  /** speech-to-text */
  transcription?: string;
  /** image generation */
  image?: string;
  /** video generation */
  videoGen?: string;
}

/**
 * Settings for a provider whose "API" is a locally installed CLI command.
 * Stored on ProviderConfig.cli; the desktop bridge runs the actual process.
 */
export interface CliProviderOptions {
  /** executable only, e.g. "claude". Never shell syntax. */
  command: string;
  /** argument vector; may contain the literal token "{prompt}" */
  args: string[];
  /** how the prompt reaches the process */
  promptMode: 'stdin' | 'arg';
  /** dig the outermost JSON object out of stdout (CLIs often print banners) */
  extractJson: boolean;
  /** seconds; the desktop bridge clamps this to 600 */
  timeoutSec: number;
}

export interface ProviderConfig {
  id: string;
  label: string;
  adapter: ProviderAdapterId;
  /** base URL, no trailing slash */
  baseUrl: string;
  /** key into the platform secret store; never the key itself */
  apiKeyRef: string;
  models: ModelInfo[];
  taskRouting: TaskRouting;
  /**
   * Extra planner models on this provider, tried after `taskRouting.planner`
   * before moving on to the next provider. Free-pool routes use this so a dead
   * route falls through to the next one instead of ending the run.
   */
  plannerFallbacks?: string[];
  /** failover order, lower = tried first */
  order: number;
  enabled: boolean;
  extraHeaders?: Record<string, string>;
  /** present only when adapter === 'cli' */
  cli?: CliProviderOptions;
}

export interface ImagePart {
  mimeType: string;
  /** raw base64, no data: prefix */
  data: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: ImagePart[];
}

export interface ChatRequest {
  providerId: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** ask the adapter to constrain output to JSON */
  json?: boolean;
  /** JSON-schema hint when the provider supports structured output */
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
}

export type ChatChunk =
  | { type: 'text'; text: string }
  | { type: 'done'; usage?: { inputTokens?: number; outputTokens?: number } }
  | { type: 'error'; error: string; retryable?: boolean };

export interface ProviderAdapter {
  id: ProviderAdapterId;
  /** streamed completion */
  chat(req: ChatRequest, key: string): AsyncIterable<ChatChunk>;
  /** optional model listing; adapters that support /models implement it */
  listModels?(provider: ProviderConfig, key: string): Promise<ModelInfo[]>;
  /** cheap connectivity check */
  testKey?(provider: ProviderConfig, key: string): Promise<{ ok: boolean; detail: string; kind?: string; models?: ModelInfo[] }>;
}

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
  words?: { start: number; end: number; text: string }[];
}

export interface ShotAnalysis {
  /** shot boundaries in source seconds */
  shots: number[];
  /** per-second motion energy 0..1 */
  motion: number[];
  duration: number;
}

export interface AudioAnalysis {
  /** beat times in source seconds */
  beats: number[];
  /** per-second loudness 0..1 */
  loudness: number[];
  /** silent ranges in source seconds */
  silence: { start: number; end: number }[];
}

export interface MediaAnalysis {
  shots?: ShotAnalysis;
  audio?: AudioAnalysis;
  transcript?: TranscriptionSegment[];
  /** 0..1 confidence / coverage notes */
  notes?: string[];
}

export interface MomentCandidate {
  start: number;
  duration: number;
  score: number;
  reason: string;
  title?: string;
}

/** Everything the planner knows about the edit. */
export interface PlanContext {
  project: Project;
  prompt: string;
  mode: 'auto-clips' | 'auto-edit' | 're-edit' | 'chat';
  mediaAnalysis?: MediaAnalysis;
  candidates?: MomentCandidate[];
  /** base64 JPEG frames for vision models */
  frames?: { time: number; image: ImagePart }[];
  selectedClipIds?: string[];
  /** hard caps from the user settings */
  maxClips?: number;
  targetDuration?: number;
}

export interface PlanResult {
  plan: EditPlan;
  providerId: string;
  model: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  /** issues found during validation, already repaired if possible */
  warnings: string[];
}

export interface AgentRuntime {
  plan(ctx: PlanContext, signal?: AbortSignal): Promise<PlanResult>;
  chat(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<ChatChunk>;
}

export interface ProviderStore {
  list(): ProviderConfig[];
  get(id: string): ProviderConfig | undefined;
  save(provider: ProviderConfig): Promise<void>;
  remove(id: string): Promise<void>;
  /** failover-ordered, enabled providers */
  ordered(): ProviderConfig[];
}
