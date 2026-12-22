/**
 * Provider presets, curated free models, capability inference and task routing.
 *
 * Honesty rules baked in here:
 *  - `free` is only set where the provider genuinely offers free usage (free
 *    tier or `:free` model variant). Every free entry carries a note about its
 *    real limits because free limits change.
 *  - Model ids are hints, not promises. Providers rotate them; the UI can
 *    always refresh from `listModels()` and the user can override the id.
 *  - Local runtimes (Ollama / LM Studio) need no key at all.
 */
import type {
  CliProviderOptions,
  ModelCapabilities,
  ModelInfo,
  ProviderAdapterId,
  ProviderConfig,
  ProviderStore,
  TaskRouting,
} from './types';
import { keyRefFor } from './secretRefs';

export type RoutingTask = keyof TaskRouting;

export const ROUTING_TASKS: RoutingTask[] = ['planner', 'vision', 'fast', 'transcription', 'image', 'videoGen'];

export const ROUTING_TASK_LABELS: Record<RoutingTask, string> = {
  planner: 'Edit planning',
  vision: 'Frame / image analysis',
  fast: 'Fast helper calls',
  transcription: 'Speech to text',
  image: 'Image generation',
  videoGen: 'Video generation',
};

export const ADAPTER_LABELS: Record<ProviderAdapterId, string> = {
  'openai-compatible': 'OpenAI-compatible',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic',
  cli: 'Local CLI command',
};

// ---------------------------------------------------------------------------
// Capability inference
// ---------------------------------------------------------------------------

interface KnownModel {
  vision?: boolean;
  audio?: boolean;
  video?: boolean;
  json?: boolean;
  tools?: boolean;
  context?: number;
  maxOutput?: number;
}

/**
 * Known context windows / modalities for common model families, matched as
 * substrings of the model id. Unlisted models get conservative defaults so the
 * UI never promises more context than a provider will accept.
 */
const KNOWN_MODELS: { match: RegExp; caps: KnownModel; label?: string }[] = [
  // Local free-pool routes (see the `local-free-pool` preset). Listed first so
  // model ids are not caught by a generic gpt-4* row.
  { match: /gpt-6\.3-astra|gpt-6\.2-sol|gpt-6\.2-astra|gpt-6-luna/i, caps: { vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 } },
  { match: /gemini-4-(helium|hydrogen|neon|argon)|gemini-helium/i, caps: { vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 } },
  { match: /deepseek-v4\.1-flash/i, caps: { vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 } },
  { match: /gemini-2\.5-pro/i, caps: { vision: true, video: true, json: true, tools: true, context: 1_048_576, maxOutput: 65_536 } },
  { match: /gemini-2\.5-flash-lite/i, caps: { vision: true, video: true, json: true, tools: true, context: 1_048_576, maxOutput: 65_536 } },
  { match: /gemini-2\.5-flash/i, caps: { vision: true, video: true, json: true, tools: true, context: 1_048_576, maxOutput: 65_536 } },
  { match: /gemini-2\.0-flash/i, caps: { vision: true, video: true, json: true, tools: true, context: 1_048_576, maxOutput: 8_192 } },
  { match: /gemini/i, caps: { vision: true, json: true, tools: true, context: 1_048_576, maxOutput: 8_192 } },
  { match: /claude-(sonnet|haiku|opus)-4/i, caps: { vision: true, json: true, tools: true, context: 200_000, maxOutput: 8_192 } },
  { match: /claude-(sonnet|haiku|opus)-3/i, caps: { vision: true, json: true, tools: true, context: 200_000, maxOutput: 8_192 } },
  { match: /claude/i, caps: { vision: true, json: true, tools: true, context: 200_000, maxOutput: 8_192 } },
  { match: /gpt-4\.1-mini/i, caps: { vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 } },
  { match: /gpt-4\.1/i, caps: { vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 } },
  { match: /gpt-4o-mini/i, caps: { vision: true, json: true, tools: true, context: 128_000, maxOutput: 16_384 } },
  { match: /gpt-4o/i, caps: { vision: true, json: true, tools: true, context: 128_000, maxOutput: 16_384 } },
  { match: /whisper|transcribe|parakeet|distil-whisper/i, caps: { audio: true, json: false, context: 0, maxOutput: 0 } },
  { match: /deepseek-reasoner|deepseek-r1/i, caps: { json: true, context: 65_536, maxOutput: 32_768 } },
  { match: /deepseek/i, caps: { json: true, context: 65_536, maxOutput: 8_192 } },
  { match: /llama-4-(scout|maverick)|llama4/i, caps: { vision: true, json: true, context: 131_072, maxOutput: 8_192 } },
  { match: /llama-3\.3|llama-3\.1/i, caps: { json: true, context: 131_072, maxOutput: 8_192 } },
  { match: /mixtral|mistral-small|mistral-large|open-mistral/i, caps: { json: true, context: 32_768, maxOutput: 8_192 } },
  { match: /pixtral/i, caps: { vision: true, json: true, context: 128_000, maxOutput: 8_192 } },
  { match: /qwen/i, caps: { vision: /vl|vision/i.test('qwen'), json: true, context: 131_072, maxOutput: 8_192 } },
  { match: /gemma-?3/i, caps: { vision: true, json: true, context: 128_000, maxOutput: 8_192 } },
  { match: /gemma/i, caps: { json: true, context: 8_192, maxOutput: 4_096 } },
  { match: /llava|moondream|internvl|minicpm-v|phi-.*vision/i, caps: { vision: true, json: true, context: 32_768, maxOutput: 4_096 } },
  { match: /phi-4/i, caps: { json: true, context: 16_384, maxOutput: 4_096 } },
  { match: /cerebras|llama3\.1-8b|llama-3\.1-8b/i, caps: { json: true, context: 32_768, maxOutput: 8_192 } },
];

const CONSERVATIVE_CAPS: ModelCapabilities = {
  json: true,
  context: 32_768,
  maxOutput: 4_096,
};

/** Heuristic capability flags for a model id, used when a provider does not report them. */
export function inferModelCapabilities(modelId: string): ModelCapabilities {
  const id = modelId.toLowerCase();
  if (/whisper|transcribe|speech|stt/i.test(id)) {
    return { audio: true, json: false };
  }
  const known = KNOWN_MODELS.find((entry) => entry.match.test(modelId));
  if (!known) {
    // Generic vision hints for custom/local models.
    const vision = /vision|llava|vl[-:]|multimodal|4o|gemini|claude/i.test(id);
    return { ...CONSERVATIVE_CAPS, ...(vision ? { vision: true } : {}) };
  }
  return { ...CONSERVATIVE_CAPS, ...known.caps };
}

/** True when a model id is a free variant / free-tier endpoint. */
export function isFreeModelId(modelId: string): boolean {
  const id = modelId.toLowerCase();
  return id.endsWith(':free') || /[-_/]free\b/.test(id) || id.includes('-free');
}

/** Build a ModelInfo when a provider only reports an id. */
export function modelInfoFromId(modelId: string, overrides: Partial<ModelInfo> = {}): ModelInfo {
  const free = overrides.free ?? isFreeModelId(modelId);
  return {
    id: modelId,
    label: overrides.label ?? (free ? `${modelId} (free)` : modelId),
    capabilities: { ...inferModelCapabilities(modelId), ...(overrides.capabilities ?? {}) },
    ...(free ? { free: true } : {}),
    ...(overrides.notes ? { notes: overrides.notes } : {}),
  };
}

// ---------------------------------------------------------------------------
// Provider presets
// ---------------------------------------------------------------------------

export interface ProviderPreset {
  /** stable id used for `ProviderConfig.id` and the secret ref */
  id: string;
  label: string;
  adapter: ProviderAdapterId;
  /** empty for the custom preset; user must fill it */
  baseUrl: string;
  /** whether a key is required; local runtimes do not need one */
  requiresKey: boolean;
  local?: boolean;
  /** where the user gets a key (shown in settings) */
  keyUrl?: string;
  /** honest free-tier description; undefined = no free tier */
  freeTier?: string;
  notes?: string;
  defaultModels: ModelInfo[];
  defaultTaskRouting: TaskRouting;
  /**
   * Extra models tried after `defaultTaskRouting.planner`, in order. Only the
   * rows that can do the task are used, so a dead route falls through to the
   * next one instead of ending the run.
   */
  plannerFallbacks?: string[];
  /** present only for CLI-backed presets */
  cli?: CliProviderOptions;
}

const cap = (caps: ModelCapabilities): ModelCapabilities => caps;

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    // The free pool this build was verified against: a local OpenAI-compatible
    // gateway that fronts the free model routes (GPT-6.3 Astra, GPT-6.2 Sol,
    // DeepSeek v4.1 Flash, GPT-6 Luna, Gemini 4 Helium). No key, nothing leaves
    // the machine. Planner order is enforced through `plannerFallbacks` so a
    // dead or credit-limited route falls through automatically.
    id: 'local-free-pool',
    label: 'Local free pool',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:20128/v1',
    requiresKey: false,
    local: true,
    freeTier: 'Free — routes through the local gateway; no API key and no per-token billing.',
    notes: 'The default free pool. Planner order: Astra -> Sol -> DeepSeek -> Luna.',
    defaultModels: [
      {
        id: 'openrouter/openai/gpt-6.3-astra',
        label: 'GPT-6.3 Astra (free pool)',
        free: true,
        notes: 'Primary planner route.',
        capabilities: cap({ vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 }),
      },
      {
        id: 'openrouter/openai/gpt-6.2-sol',
        label: 'GPT-6.2 Sol (free pool)',
        free: true,
        notes: 'Second planner route.',
        capabilities: cap({ vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 }),
      },
      {
        id: 'oc/deepseek-v4.1-flash-free',
        label: 'DeepSeek v4.1 Flash (free pool)',
        free: true,
        notes: 'Third planner route; fast and free.',
        capabilities: cap({ vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 }),
      },
      {
        id: 'cx/gpt-6-luna',
        label: 'GPT-6 Luna (free pool)',
        free: true,
        notes: 'Fourth planner route; Codex gateway fallback.',
        capabilities: cap({ vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 }),
      },
      {
        id: 'gemini/gemini-4-helium',
        label: 'Gemini 4 Helium (free pool)',
        free: true,
        notes: 'Vision helper route.',
        capabilities: cap({ vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 }),
      },
    ],
    defaultTaskRouting: {
      planner: 'openrouter/openai/gpt-6.3-astra',
      vision: 'gemini/gemini-4-helium',
      fast: 'oc/deepseek-v4.1-flash-free',
    },
    plannerFallbacks: ['openrouter/openai/gpt-6.2-sol', 'oc/deepseek-v4.1-flash-free', 'cx/gpt-6-luna'],
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    adapter: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    freeTier: 'Free tier available in Google AI Studio (rate limited; limits change).',
    notes: 'Free tier is the recommended keyless-cost start. Video/audio understanding is native.',
    defaultModels: [
      {
        id: 'gemini-2.5-flash',
        label: 'Gemini 2.5 Flash',
        free: true,
        notes: 'Free tier, rate limited.',
        capabilities: cap({ vision: true, video: true, json: true, tools: true, context: 1_048_576, maxOutput: 65_536 }),
      },
      {
        id: 'gemini-2.5-flash-lite',
        label: 'Gemini 2.5 Flash Lite',
        free: true,
        notes: 'Fast and cheap; good for helper calls.',
        capabilities: cap({ vision: true, json: true, tools: true, context: 1_048_576, maxOutput: 65_536 }),
      },
      {
        id: 'gemini-2.5-pro',
        label: 'Gemini 2.5 Pro',
        notes: 'Highest quality; small free allowance.',
        capabilities: cap({ vision: true, video: true, json: true, tools: true, context: 1_048_576, maxOutput: 65_536 }),
      },
      {
        id: 'gemini-2.0-flash',
        label: 'Gemini 2.0 Flash',
        free: true,
        capabilities: cap({ vision: true, video: true, json: true, tools: true, context: 1_048_576, maxOutput: 8_192 }),
      },
    ],
    defaultTaskRouting: {
      planner: 'gemini-2.5-flash',
      vision: 'gemini-2.5-flash',
      fast: 'gemini-2.5-flash-lite',
      transcription: 'gemini-2.5-flash',
    },
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    adapter: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresKey: true,
    keyUrl: 'https://openrouter.ai/keys',
    freeTier: 'Many models with a `:free` suffix run at no cost (rate limited; ids rotate).',
    notes: 'One key for many families. Refresh models from the provider list when a :free id expires.',
    defaultModels: [
      {
        id: 'deepseek/deepseek-chat-v3-0324:free',
        label: 'DeepSeek Chat v3 (free)',
        free: true,
        notes: 'Free variant; may be rotated by OpenRouter.',
        capabilities: cap({ json: true, context: 163_840, maxOutput: 8_192 }),
      },
      {
        id: 'meta-llama/llama-3.3-70b-instruct:free',
        label: 'Llama 3.3 70B (free)',
        free: true,
        capabilities: cap({ json: true, context: 65_536, maxOutput: 8_192 }),
      },
      {
        id: 'qwen/qwen-2.5-72b-instruct:free',
        label: 'Qwen 2.5 72B (free)',
        free: true,
        capabilities: cap({ json: true, context: 32_768, maxOutput: 8_192 }),
      },
      {
        id: 'google/gemini-2.0-flash-exp:free',
        label: 'Gemini 2.0 Flash Exp (free)',
        free: true,
        notes: 'Vision-capable free variant when available.',
        capabilities: cap({ vision: true, json: true, context: 1_048_576, maxOutput: 8_192 }),
      },
      {
        id: 'mistralai/mistral-small-3.1-24b-instruct:free',
        label: 'Mistral Small 3.1 24B (free)',
        free: true,
        capabilities: cap({ json: true, context: 128_000, maxOutput: 8_192 }),
      },
      {
        id: 'microsoft/phi-4-reasoning:free',
        label: 'Phi-4 Reasoning (free)',
        free: true,
        capabilities: cap({ json: true, context: 32_768, maxOutput: 8_192 }),
      },
    ],
    defaultTaskRouting: {
      planner: 'deepseek/deepseek-chat-v3-0324:free',
      vision: 'google/gemini-2.0-flash-exp:free',
      fast: 'meta-llama/llama-3.3-70b-instruct:free',
    },
  },
  {
    id: 'groq',
    label: 'Groq',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    requiresKey: true,
    keyUrl: 'https://console.groq.com/keys',
    freeTier: 'Free tier with per-minute/per-day rate limits.',
    notes: 'Fastest free-ish inference; good for re-edits and captions. Whisper endpoints for STT.',
    defaultModels: [
      {
        id: 'llama-3.3-70b-versatile',
        label: 'Llama 3.3 70B',
        free: true,
        notes: 'Free tier, rate limited.',
        capabilities: cap({ json: true, context: 131_072, maxOutput: 32_768 }),
      },
      {
        id: 'llama-3.1-8b-instant',
        label: 'Llama 3.1 8B Instant',
        free: true,
        capabilities: cap({ json: true, context: 131_072, maxOutput: 8_192 }),
      },
      {
        id: 'meta-llama/llama-4-scout-17b-16e-instruct',
        label: 'Llama 4 Scout (vision)',
        free: true,
        capabilities: cap({ vision: true, json: true, context: 131_072, maxOutput: 8_192 }),
      },
      {
        id: 'whisper-large-v3-turbo',
        label: 'Whisper Large v3 Turbo',
        free: true,
        notes: 'Speech to text with word timestamps.',
        capabilities: cap({ audio: true, json: false }),
      },
    ],
    defaultTaskRouting: {
      planner: 'llama-3.3-70b-versatile',
      vision: 'meta-llama/llama-4-scout-17b-16e-instruct',
      fast: 'llama-3.1-8b-instant',
      transcription: 'whisper-large-v3-turbo',
    },
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.cerebras.ai/v1',
    requiresKey: true,
    keyUrl: 'https://cloud.cerebras.ai/',
    freeTier: 'Free tier with rate limits on select models.',
    defaultModels: [
      {
        id: 'llama-3.3-70b',
        label: 'Llama 3.3 70B',
        free: true,
        notes: 'Free tier, rate limited.',
        capabilities: cap({ json: true, context: 32_768, maxOutput: 8_192 }),
      },
      {
        id: 'llama3.1-8b',
        label: 'Llama 3.1 8B',
        free: true,
        capabilities: cap({ json: true, context: 32_768, maxOutput: 8_192 }),
      },
    ],
    defaultTaskRouting: { planner: 'llama-3.3-70b', fast: 'llama3.1-8b' },
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresKey: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
    notes: 'Paid but inexpensive. No free tier.',
    defaultModels: [
      {
        id: 'deepseek-chat',
        label: 'DeepSeek Chat',
        capabilities: cap({ json: true, context: 65_536, maxOutput: 8_192 }),
      },
      {
        id: 'deepseek-reasoner',
        label: 'DeepSeek Reasoner',
        capabilities: cap({ json: true, context: 65_536, maxOutput: 32_768 }),
      },
    ],
    defaultTaskRouting: { planner: 'deepseek-chat', fast: 'deepseek-chat' },
  },
  {
    id: 'openai',
    label: 'OpenAI',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    requiresKey: true,
    keyUrl: 'https://platform.openai.com/api-keys',
    notes: 'Paid. No free API tier.',
    defaultModels: [
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o mini',
        capabilities: cap({ vision: true, json: true, tools: true, context: 128_000, maxOutput: 16_384 }),
      },
      {
        id: 'gpt-4.1-mini',
        label: 'GPT-4.1 mini',
        capabilities: cap({ vision: true, json: true, tools: true, context: 1_000_000, maxOutput: 32_768 }),
      },
      {
        id: 'whisper-1',
        label: 'Whisper (speech to text)',
        capabilities: cap({ audio: true, json: false }),
      },
    ],
    defaultTaskRouting: { planner: 'gpt-4o-mini', vision: 'gpt-4o-mini', fast: 'gpt-4o-mini', transcription: 'whisper-1' },
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    adapter: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    requiresKey: true,
    keyUrl: 'https://console.anthropic.com/settings/keys',
    notes: 'Paid. No free API tier.',
    defaultModels: [
      {
        id: 'claude-sonnet-4-5',
        label: 'Claude Sonnet 4.5',
        capabilities: cap({ vision: true, json: true, tools: true, context: 200_000, maxOutput: 8_192 }),
      },
      {
        id: 'claude-haiku-4-5',
        label: 'Claude Haiku 4.5',
        capabilities: cap({ vision: true, json: true, tools: true, context: 200_000, maxOutput: 8_192 }),
      },
    ],
    defaultTaskRouting: { planner: 'claude-sonnet-4-5', vision: 'claude-sonnet-4-5', fast: 'claude-haiku-4-5' },
  },
  {
    id: 'together',
    label: 'Together AI',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.together.xyz/v1',
    requiresKey: true,
    keyUrl: 'https://api.together.ai/settings/api-keys',
    freeTier: 'Some `-Free` model endpoints are free, rate limited.',
    defaultModels: [
      {
        id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
        label: 'Llama 3.3 70B Turbo (free)',
        free: true,
        notes: 'Free endpoint on Together.',
        capabilities: cap({ json: true, context: 131_072, maxOutput: 8_192 }),
      },
      {
        id: 'meta-llama/Llama-Vision-Free',
        label: 'Llama Vision (free)',
        free: true,
        capabilities: cap({ vision: true, json: true, context: 131_072, maxOutput: 8_192 }),
      },
    ],
    defaultTaskRouting: {
      planner: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
      vision: 'meta-llama/Llama-Vision-Free',
      fast: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
    },
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    requiresKey: true,
    keyUrl: 'https://fireworks.ai/account/api-keys',
    defaultModels: [
      {
        id: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
        label: 'Llama 3.3 70B Instruct',
        capabilities: cap({ json: true, context: 131_072, maxOutput: 8_192 }),
      },
    ],
    defaultTaskRouting: { planner: 'accounts/fireworks/models/llama-v3p3-70b-instruct' },
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    requiresKey: true,
    keyUrl: 'https://console.mistral.ai/api-keys/',
    defaultModels: [
      {
        id: 'mistral-small-latest',
        label: 'Mistral Small',
        capabilities: cap({ json: true, context: 128_000, maxOutput: 8_192 }),
      },
      {
        id: 'open-mistral-nemo',
        label: 'Mistral Nemo',
        capabilities: cap({ json: true, context: 128_000, maxOutput: 8_192 }),
      },
    ],
    defaultTaskRouting: { planner: 'mistral-small-latest', fast: 'open-mistral-nemo' },
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    requiresKey: false,
    local: true,
    notes: 'No key. Models must be pulled first (`ollama pull llama3.2`). Nothing leaves this device.',
    defaultModels: [
      { id: 'llama3.2', label: 'Llama 3.2 (local)', capabilities: cap({ json: true, context: 32_768, maxOutput: 4_096 }) },
      { id: 'qwen2.5', label: 'Qwen 2.5 (local)', capabilities: cap({ json: true, context: 32_768, maxOutput: 4_096 }) },
      { id: 'llava', label: 'LLaVA (local vision)', capabilities: cap({ vision: true, json: true, context: 4_096, maxOutput: 2_048 }) },
    ],
    defaultTaskRouting: { planner: 'llama3.2', vision: 'llava', fast: 'llama3.2' },
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    requiresKey: false,
    local: true,
    notes: 'No key. Load a model in LM Studio first; "Refresh models" lists what is loaded.',
    defaultModels: [],
    defaultTaskRouting: {},
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-compatible',
    adapter: 'openai-compatible',
    baseUrl: '',
    requiresKey: false,
    notes: 'Any server that speaks the OpenAI chat-completions API (self-hosted vLLM, LiteLLM, a proxy...).',
    defaultModels: [],
    defaultTaskRouting: {},
  },

  // ---- local CLI providers -------------------------------------------------
  // These have no HTTP API at all: MittiMotion runs the installed binary. They
  // only work in the desktop build (see docs/BRIEF-2026.md §2D) and cost nothing
  // per token — the CLI uses whatever account it is already signed in to.
  {
    id: 'cli-claude',
    label: 'Claude Code CLI',
    adapter: 'cli',
    baseUrl: '',
    requiresKey: false,
    local: true,
    freeTier: 'No per-token cost to MittiMotion: the CLI uses your existing Claude subscription or key.',
    notes: 'Needs the Claude Code CLI on your PATH. The prompt is passed as the -p argument.',
    defaultModels: [{ id: 'claude-cli', label: 'Claude Code (default model)', capabilities: cap({ json: true, tools: true, context: 200_000 }) }],
    defaultTaskRouting: { planner: 'claude-cli', fast: 'claude-cli' },
    cli: { command: 'claude', args: ['-p', '{prompt}'], promptMode: 'arg', extractJson: true, timeoutSec: 120 },
  },
  {
    id: 'cli-gemini',
    label: 'Gemini CLI',
    adapter: 'cli',
    baseUrl: '',
    requiresKey: false,
    local: true,
    freeTier: 'Google offers a generous free tier through the Gemini CLI sign-in.',
    notes: 'Needs the Gemini CLI on your PATH. The prompt is passed as the -p argument.',
    defaultModels: [{ id: 'gemini-cli', label: 'Gemini CLI (default model)', capabilities: cap({ vision: true, json: true, tools: true, context: 1_048_576 }) }],
    defaultTaskRouting: { planner: 'gemini-cli', fast: 'gemini-cli' },
    cli: { command: 'gemini', args: ['-p', '{prompt}'], promptMode: 'arg', extractJson: true, timeoutSec: 120 },
  },
  {
    id: 'cli-codex',
    label: 'Codex CLI',
    adapter: 'cli',
    baseUrl: '',
    requiresKey: false,
    local: true,
    notes: 'Needs the Codex CLI on your PATH. Uses `codex exec` for a one-shot, non-interactive run.',
    defaultModels: [{ id: 'codex-cli', label: 'Codex CLI (default model)', capabilities: cap({ json: true, context: 200_000 }) }],
    defaultTaskRouting: { planner: 'codex-cli' },
    cli: { command: 'codex', args: ['exec', '{prompt}'], promptMode: 'arg', extractJson: true, timeoutSec: 180 },
  },
  {
    id: 'cli-ollama',
    label: 'Ollama (local models)',
    adapter: 'cli',
    baseUrl: '',
    requiresKey: false,
    local: true,
    freeTier: 'Fully free and fully offline — the model runs on this machine.',
    notes: 'Runs `ollama run <model>` and sends the prompt on standard input. Set the model in the args.',
    defaultModels: [{ id: 'ollama-cli', label: 'Ollama model', capabilities: cap({ json: true, context: 32_768 }) }],
    defaultTaskRouting: { planner: 'ollama-cli', fast: 'ollama-cli' },
    cli: { command: 'ollama', args: ['run', 'llama3.2'], promptMode: 'stdin', extractJson: true, timeoutSec: 300 },
  },
  {
    id: 'cli-llm',
    label: 'Simon Willison’s llm',
    adapter: 'cli',
    baseUrl: '',
    requiresKey: false,
    local: true,
    notes: 'The `llm` command with whichever model plugins you have installed.',
    defaultModels: [{ id: 'llm-cli', label: 'llm (default model)', capabilities: cap({ json: true, context: 128_000 }) }],
    defaultTaskRouting: { planner: 'llm-cli' },
    cli: { command: 'llm', args: ['{prompt}'], promptMode: 'arg', extractJson: true, timeoutSec: 120 },
  },
  {
    id: 'cli-aichat',
    label: 'aichat',
    adapter: 'cli',
    baseUrl: '',
    requiresKey: false,
    local: true,
    notes: 'The `aichat` CLI with your configured provider and model.',
    defaultModels: [{ id: 'aichat-cli', label: 'aichat (default model)', capabilities: cap({ json: true, context: 128_000 }) }],
    defaultTaskRouting: { planner: 'aichat-cli' },
    cli: { command: 'aichat', args: ['{prompt}'], promptMode: 'arg', extractJson: true, timeoutSec: 120 },
  },
  {
    id: 'cli-custom',
    label: 'Custom CLI command',
    adapter: 'cli',
    baseUrl: '',
    requiresKey: false,
    local: true,
    notes: 'Any executable on your PATH. Use the {prompt} token to place the prompt in the arguments, or send it on stdin.',
    // A blank custom command still needs one routable model, otherwise
    // `canPlan`/`aiReady` stay false and the AI Director falls back to offline
    // grammar even though the user just configured a CLI.
    defaultModels: [
      {
        id: 'cli-default',
        label: 'Default CLI model',
        capabilities: { json: true, vision: false, context: 128_000 },
      },
    ],
    defaultTaskRouting: { planner: 'cli-default', fast: 'cli-default' },
    cli: { command: '', args: [], promptMode: 'stdin', extractJson: true, timeoutSec: 120 },
  },
];

export function getPreset(presetId: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === presetId);
}

/** Presets a fresh install starts with: one free-tier provider + one free-model aggregator. */
export const DEFAULT_PRESET_IDS = ['local-free-pool', 'gemini', 'openrouter'] as const;

// ---------------------------------------------------------------------------
// Free models
// ---------------------------------------------------------------------------

export interface FreeModelEntry {
  providerPresetId: string;
  providerLabel: string;
  adapter: ProviderAdapterId;
  baseUrl: string;
  model: ModelInfo;
  /** honest limit note for the UI */
  note: string;
}

/** Every curated free model across presets, for the "free models" list in settings. */
export function listFreeModels(): FreeModelEntry[] {
  const entries: FreeModelEntry[] = [];
  for (const preset of PROVIDER_PRESETS) {
    for (const model of preset.defaultModels) {
      if (!model.free) continue;
      entries.push({
        providerPresetId: preset.id,
        providerLabel: preset.label,
        adapter: preset.adapter,
        baseUrl: preset.baseUrl,
        model,
        note: model.notes ?? preset.freeTier ?? 'Free, subject to provider rate limits.',
      });
    }
  }
  return entries;
}

/** Free models that can build edits (JSON-capable, chat-capable). */
export function listFreePlannerModels(): FreeModelEntry[] {
  return listFreeModels().filter((entry) => entry.model.capabilities.audio !== true);
}

/** Free models that can look at sampled frames. */
export function listFreeVisionModels(): FreeModelEntry[] {
  return listFreeModels().filter((entry) => entry.model.capabilities.vision === true);
}

/** Free models that can transcribe speech. */
export function listFreeTranscriptionModels(): FreeModelEntry[] {
  return listFreeModels().filter((entry) => entry.model.capabilities.audio === true);
}

// ---------------------------------------------------------------------------
// Provider config factory / validation
// ---------------------------------------------------------------------------

const ADAPTER_IDS: ProviderAdapterId[] = ['openai-compatible', 'gemini', 'anthropic', 'cli'];

export function isAdapterId(value: unknown): value is ProviderAdapterId {
  return typeof value === 'string' && (ADAPTER_IDS as string[]).includes(value);
}

function cloneModel(model: ModelInfo): ModelInfo {
  return {
    id: model.id,
    label: model.label,
    capabilities: { ...model.capabilities },
    ...(model.free ? { free: true } : {}),
    ...(model.notes ? { notes: model.notes } : {}),
  };
}

function cloneRouting(routing: TaskRouting): TaskRouting {
  const clone: TaskRouting = {};
  for (const task of ROUTING_TASKS) {
    const value = routing[task];
    if (typeof value === 'string' && value.trim()) clone[task] = value.trim();
  }
  return clone;
}

/** Trim, dedupe and cap the planner fallback list. Empty -> undefined. */
function cloneFallbacks(list: readonly string[] | undefined): string[] | undefined {
  if (!list || list.length === 0) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
    if (out.length >= 8) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Build a ProviderConfig from a preset. No secret value is ever placed in the
 * result — only the secret ref.
 */
export function createProviderConfig(presetId: string, overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  const preset = getPreset(presetId);
  if (!preset) throw new Error(`Unknown provider preset: ${presetId}`);
  const id = (overrides.id ?? preset.id).trim();
  if (!id) throw new Error('Provider id cannot be empty');
  return {
    id,
    label: overrides.label ?? preset.label,
    adapter: overrides.adapter ?? preset.adapter,
    baseUrl: (overrides.baseUrl ?? preset.baseUrl).replace(/\/+$/, ''),
    apiKeyRef: overrides.apiKeyRef ?? keyRefFor(id),
    models: (overrides.models ?? preset.defaultModels).map(cloneModel),
    taskRouting: cloneRouting(overrides.taskRouting ?? preset.defaultTaskRouting),
    ...(cloneFallbacks(overrides.plannerFallbacks ?? preset.plannerFallbacks) ? { plannerFallbacks: cloneFallbacks(overrides.plannerFallbacks ?? preset.plannerFallbacks)! } : {}),
    order: overrides.order ?? 0,
    enabled: overrides.enabled ?? true,
    ...(overrides.extraHeaders ? { extraHeaders: { ...overrides.extraHeaders } } : {}),
    ...(overrides.cli ?? preset.cli
      ? { cli: { ...(overrides.cli ?? preset.cli)!, args: [...((overrides.cli ?? preset.cli)!.args ?? [])] } }
      : {}),
  };
}

/** Presets that run a local CLI rather than calling an HTTP API. */
export function isCliPreset(presetId: string): boolean {
  return getPreset(presetId)?.adapter === 'cli';
}

/** The CLI presets, in the order the "Add CLI provider" picker shows them. */
export function getCliPresets(): ProviderPreset[] {
  return PROVIDER_PRESETS.filter((preset) => preset.adapter === 'cli');
}

/** Fresh-install providers: Gemini (free tier) + OpenRouter (:free models), no keys. */
export function createDefaultProviderConfigs(): ProviderConfig[] {
  return DEFAULT_PRESET_IDS.map((presetId, index) => createProviderConfig(presetId, { order: index }));
}

function sanitizeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function sanitizeHeaderRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === 'string' && key.trim()) out[key.trim()] = raw;
  }
  return Object.keys(out).length ? out : undefined;
}

function sanitizeModel(value: unknown): ModelInfo | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const id = sanitizeString(record.id).trim();
  if (!id) return null;
  const label = sanitizeString(record.label, id) || id;
  const rawCaps = record.capabilities && typeof record.capabilities === 'object' ? (record.capabilities as Record<string, unknown>) : {};
  const capabilities: ModelCapabilities = { ...inferModelCapabilities(id) };
  if (typeof rawCaps.vision === 'boolean') capabilities.vision = rawCaps.vision;
  if (typeof rawCaps.video === 'boolean') capabilities.video = rawCaps.video;
  if (typeof rawCaps.audio === 'boolean') capabilities.audio = rawCaps.audio;
  if (typeof rawCaps.json === 'boolean') capabilities.json = rawCaps.json;
  if (typeof rawCaps.tools === 'boolean') capabilities.tools = rawCaps.tools;
  if (typeof rawCaps.context === 'number' && rawCaps.context > 0) capabilities.context = rawCaps.context;
  if (typeof rawCaps.maxOutput === 'number' && rawCaps.maxOutput > 0) capabilities.maxOutput = rawCaps.maxOutput;
  const model: ModelInfo = { id, label, capabilities };
  if (record.free === true) model.free = true;
  const notes = sanitizeString(record.notes).trim();
  if (notes) model.notes = notes;
  return model;
}

function sanitizeTaskRouting(value: unknown): TaskRouting {
  const routing: TaskRouting = {};
  if (!value || typeof value !== 'object') return routing;
  const record = value as Record<string, unknown>;
  for (const task of ROUTING_TASKS) {
    const model = sanitizeString(record[task]).trim();
    if (model) routing[task] = model;
  }
  return routing;
}

/**
 * Validate untrusted persisted provider config (localStorage/preferences can be
 * hand-edited). Drops key material if a project somehow contains it and returns
 * null when the config is unusable.
 */
export function sanitizeProviderConfig(value: unknown, fallbackOrder = 0): ProviderConfig | null {
  if (!value || typeof value !== 'object') return null;
  const record = { ...(value as Record<string, unknown>) };
  // Defence in depth: never keep raw secrets in provider config.
  delete record.apiKey;
  delete record.key;
  delete record.secret;
  delete record.token;
  delete record.password;

  const id = sanitizeString(record.id).trim();
  const adapter = record.adapter;
  if (!id || !isAdapterId(adapter)) return null;

  const baseUrl = sanitizeString(record.baseUrl)
    .trim()
    .replace(/\/+$/, '');
  const models = Array.isArray(record.models)
    ? record.models.map(sanitizeModel).filter((model): model is ModelInfo => model !== null)
    : [];
  const orderRaw = typeof record.order === 'number' && Number.isFinite(record.order) ? record.order : fallbackOrder;
  const apiKeyRef = sanitizeString(record.apiKeyRef).trim() || keyRefFor(id);

  const fallbacks = cloneFallbacks(
    Array.isArray(record.plannerFallbacks)
      ? record.plannerFallbacks.filter((entry): entry is string => typeof entry === 'string')
      : undefined,
  );

  return {
    id,
    label: sanitizeString(record.label, id) || id,
    adapter,
    baseUrl,
    apiKeyRef,
    models,
    taskRouting: sanitizeTaskRouting(record.taskRouting),
    ...(fallbacks ? { plannerFallbacks: fallbacks } : {}),
    order: orderRaw,
    enabled: record.enabled !== false,
    ...(sanitizeHeaderRecord(record.extraHeaders) ? { extraHeaders: sanitizeHeaderRecord(record.extraHeaders) } : {}),
    ...(sanitizeCliOptions(record.cli) ? { cli: sanitizeCliOptions(record.cli) } : {}),
  };
}

/**
 * Validate a persisted CLI provider block. A command that contains shell
 * metacharacters is dropped rather than stored: the bridge spawns without a
 * shell, so such a command could never work and must not be queued up as one.
 */
export function sanitizeCliOptions(value: unknown): CliProviderOptions | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const command = sanitizeString(record.command).trim();
  if (!command) return undefined;
  const args = Array.isArray(record.args)
    ? record.args.filter((arg): arg is string => typeof arg === 'string').slice(0, 64)
    : [];
  const promptMode = record.promptMode === 'arg' ? 'arg' : 'stdin';
  const timeoutRaw = typeof record.timeoutSec === 'number' && Number.isFinite(record.timeoutSec) ? record.timeoutSec : 120;
  return {
    command,
    args,
    promptMode,
    extractJson: record.extractJson !== false,
    timeoutSec: Math.min(Math.max(Math.round(timeoutRaw), 5), 600),
  };
}

// ---------------------------------------------------------------------------
// Model overrides (user-editable capability flags)
// ---------------------------------------------------------------------------

export interface ModelOverride {
  modelId: string;
  label?: string;
  free?: boolean;
  capabilities?: Partial<ModelCapabilities>;
}

/** Apply user capability overrides on top of a provider's model list. */
export function applyModelOverrides(models: ModelInfo[], overrides: ModelOverride[]): ModelInfo[] {
  if (overrides.length === 0) return models;
  return models.map((model) => {
    const override = overrides.find((entry) => entry.modelId === model.id);
    if (!override) return model;
    return {
      ...model,
      ...(override.label ? { label: override.label } : {}),
      ...(override.free !== undefined ? { free: override.free } : {}),
      capabilities: { ...model.capabilities, ...(override.capabilities ?? {}) },
    };
  });
}

// ---------------------------------------------------------------------------
// Task routing
// ---------------------------------------------------------------------------

export interface RoutingCandidate {
  provider: ProviderConfig;
  model: ModelInfo;
  task: RoutingTask;
  order: number;
  score: number;
  reasons: string[];
  /** true when provider.taskRouting explicitly named this model */
  configured: boolean;
}

export interface RoutingOptions {
  /** only models with vision capability qualify */
  requireVision?: boolean;
  /** only speech-to-text models qualify */
  requireAudio?: boolean;
  /** prefer free/local models when quality is otherwise comparable */
  preferFree?: boolean;
  excludeProviderIds?: string[];
  /** allow picking a model when the provider has no explicit routing (default true) */
  allowHeuristic?: boolean;
}

export function modelSupportsTask(model: ModelInfo, task: RoutingTask, options: RoutingOptions = {}): boolean {
  if (task === 'transcription' || options.requireAudio) {
    // Whisper-style ids are audio even if the provider forgot to flag them.
    const looksAudio = model.capabilities.audio === true || /whisper|transcribe|stt/i.test(model.id);
    if (!looksAudio) return false;
    if (task === 'transcription' || options.requireAudio) return true;
  }
  if (task === 'vision' || options.requireVision) {
    return model.capabilities.vision === true;
  }
  if (task === 'image' || task === 'videoGen') {
    return false; // no image/video generation endpoints are wired in this build
  }
  return model.capabilities.audio !== true; // don't route chat tasks to a whisper model
}

function scoreCandidate(base: number, provider: ProviderConfig, model: ModelInfo, options: RoutingOptions): number {
  let score = base;
  if (model.free) score += options.preferFree === false ? 0 : 15;
  if (isLocalBaseUrl(provider.baseUrl)) score += 5;
  if (provider.taskRouting.planner === model.id) score += 2;
  return score;
}

export function isLocalBaseUrl(baseUrl: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/i.test(baseUrl);
}

/**
 * Resolve the failover-ordered candidates for a task.
 *
 * Provider `order` wins (that is the user's explicit priority); the score only
 * breaks ties and marks free/local picks. Providers whose routed model cannot
 * do the task are skipped rather than mis-used, and a heuristic pick within the
 * same provider is the fallback when routing was not configured.
 */
export function resolveTaskRouting(
  providers: ProviderConfig[],
  task: RoutingTask,
  options: RoutingOptions = {},
): RoutingCandidate[] {
  const excluded = new Set(options.excludeProviderIds ?? []);
  const candidates: RoutingCandidate[] = [];
  const orderedProviders = [...providers].filter((provider) => provider.enabled && !excluded.has(provider.id)).sort((a, b) => a.order - b.order);

  for (const provider of orderedProviders) {
    const routedId = provider.taskRouting[task];
    const reasons: string[] = [];
    const seenModels = new Set<string>();
    let routedWorks = false;

    if (routedId) {
      const routedModel = provider.models.find((model) => model.id === routedId) ?? modelInfoFromId(routedId);
      if (modelSupportsTask(routedModel, task, options)) {
        routedWorks = true;
        seenModels.add(routedId);
        candidates.push({
          provider,
          model: routedModel,
          task,
          order: provider.order,
          // Fallback routes within the provider rank just below the routed one
          // but above any other provider's heuristics.
          score: scoreCandidate(100, provider, routedModel, options),
          reasons: [`routed by provider setting (${routedId})`],
          configured: true,
        });
      } else {
        reasons.push(`routed model "${routedId}" cannot do ${task}`);
      }
    }

    // Ordered planner fallbacks: every usable one becomes a real candidate so a
    // dead route is skipped by the planner loop instead of ending the run.
    if ((task === 'planner' || task === 'vision' || task === 'fast') && provider.plannerFallbacks) {
      for (const fallbackId of provider.plannerFallbacks) {
        if (seenModels.has(fallbackId)) continue;
        const fallbackModel = provider.models.find((model) => model.id === fallbackId) ?? modelInfoFromId(fallbackId);
        if (!modelSupportsTask(fallbackModel, task, options)) continue;
        seenModels.add(fallbackId);
        candidates.push({
          provider,
          model: fallbackModel,
          task,
          order: provider.order,
          score: scoreCandidate(routedWorks ? 95 : 100, provider, fallbackModel, options),
          reasons: [`planner fallback for ${provider.label} (${fallbackId})`],
          configured: true,
        });
      }
    }

    if (options.allowHeuristic === false) continue;
    if (routedWorks || seenModels.size > 0) continue;

    const ranked = provider.models
      .filter((model) => modelSupportsTask(model, task, options))
      .map((model) => ({ model, score: scoreCandidate(60, provider, model, options) }))
      .sort((a, b) => b.score - a.score);
    const best = ranked[0];
    if (best) {
      candidates.push({
        provider,
        model: best.model,
        task,
        order: provider.order,
        score: best.score,
        reasons: [...reasons, 'auto-picked from provider model list'],
        configured: false,
      });
    }
  }

  return candidates.sort((a, b) => a.order - b.order || b.score - a.score);
}

/** Convenience overload that reads the ordered provider list from a store. */
export function resolveRoutingFromStore(
  store: Pick<ProviderStore, 'ordered'>,
  task: RoutingTask,
  options: RoutingOptions = {},
): RoutingCandidate[] {
  return resolveTaskRouting(store.ordered(), task, options);
}

/**
 * True when a provider needs an API key before it can be used.
 *
 * Keyless by construction:
 *  - `cli` providers run an installed binary that is already signed in;
 *  - local runtimes (Ollama / LM Studio) and loopback endpoints;
 *  - presets explicitly marked `requiresKey: false` (e.g. the custom
 *    OpenAI-compatible preset pointed at a self-hosted, keyless server).
 * Everything else is assumed to need a stored key.
 */
export function providerNeedsKey(provider: ProviderConfig): boolean {
  if (provider.adapter === 'cli') return false;
  if (isLocalBaseUrl(provider.baseUrl)) return false;
  const preset = getPreset(provider.id);
  return preset ? preset.requiresKey : true;
}

// ---------------------------------------------------------------------------
// Cost estimates
// ---------------------------------------------------------------------------

/** USD per 1M tokens, approximate and clearly labelled as an estimate. */
const PRICING_PER_MILLION: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4o': { input: 2.5, output: 10 },
  'claude-sonnet-4': { input: 3, output: 15 },
  'claude-haiku-4': { input: 1, output: 5 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4 },
  'gemini-2.5-pro': { input: 1.25, output: 10 },
  'deepseek-chat': { input: 0.27, output: 1.1 },
  'deepseek-reasoner': { input: 0.55, output: 2.19 },
  'mistral-small': { input: 0.2, output: 0.6 },
};

export interface CostEstimate {
  /** USD, null when usage or pricing is unknown */
  usd: number | null;
  free: boolean;
  note: string;
}

/** Rough cost of one call; usage comes from the provider when it reports it. */
export function estimateUsageCost(
  modelId: string,
  usage: { inputTokens?: number; outputTokens?: number } | undefined,
): CostEstimate {
  const free = isFreeModelId(modelId) || /:free\b|-free\b/i.test(modelId);
  if (free) return { usd: 0, free: true, note: 'Free model — subject to provider rate limits.' };
  if (!usage || (usage.inputTokens === undefined && usage.outputTokens === undefined)) {
    return { usd: null, free: false, note: 'Provider did not report token usage.' };
  }
  const id = modelId.toLowerCase();
  const key = Object.keys(PRICING_PER_MILLION).find((candidate) => id.includes(candidate));
  if (!key) return { usd: null, free: false, note: 'No bundled price for this model.' };
  const pricing = PRICING_PER_MILLION[key];
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  const usd = (input / 1_000_000) * pricing.input + (output / 1_000_000) * pricing.output;
  return { usd, free: false, note: 'Estimate only — check the provider dashboard for exact billing.' };
}

export function formatUsd(usd: number | null): string {
  if (usd === null) return '—';
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return `<$0.01`;
  return `$${usd.toFixed(2)}`;
}
