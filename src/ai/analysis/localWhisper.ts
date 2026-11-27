/**
 * Local Offline Whisper STT + Acoustic Speech-Region Segmentation Fallback.
 *
 * Engines, tried in order:
 *   (a) Electron bridge (`window.mittiDesktop`) or local Whisper HTTP server
 *       (`http://127.0.0.1:8000/v1/audio/transcriptions`, faster-whisper / whisper.cpp).
 *       Those servers own their model choice; this module only sends the
 *       word-timestamp request fields.
 *   (b) Browser WebGPU/WASM `@huggingface/transformers` ASR pipeline loaded lazily
 *       only when a transcription is actually requested (never bundled eagerly, so
 *       Vite builds and offline tests succeed without heavy ONNX assets). The
 *       `WHISPER_TIERS` ladder below decides which checkpoint it loads.
 *   (c) Honest Acoustic Speech-Region Phrase Segmentation (`segmentSpeechRegionsFromPcm`)
 *       when no Whisper binary or model is available, clearly tagged with
 *       `[Pause-segmented — edit text or connect Whisper]`.
 *
 * Upgrade path (documented here so the next change has a target):
 *   - transformers.js with int8 weights and batched decoding is the intended
 *     default in-browser engine. Batching is what makes the bigger tiers usable
 *     on a GPU without paying per-30s-window overhead; quantised weights are
 *     what keep them inside consumer memory. The pipeline call below still
 *     leaves quantisation and batching to the runtime defaults, so wiring
 *     `dtype: 'q8'` plus batched decoding is the next step, not yet done.
 *   - faster-whisper (`word_timestamps=True`) and whisper.cpp (`-ml 1`) are
 *     optional sidecars for users who already run them. Nothing here installs,
 *     starts, or bundles either one.
 *   - Weights are never downloaded by this module. A model loads only when the
 *     user starts a transcription, never on import, app start, or project open.
 *     No model files live in this repository, so a first run without a browser
 *     cache or sidecar falls through to the acoustic segmentation above instead
 *     of silently pulling bytes. That is the local-first promise: a download is
 *     always the result of an explicit user action.
 *
 * Word timing is an optional engine capability, not a guarantee.
 * `LocalWhisperResult.wordTiming` says whether real per-word stamps came back;
 * when it reports `segment`, caption callers keep using segment timing.
 * `LocalWhisperResult.words` is the flat (start, end, word) list when one exists.
 */
import { AiError } from '../errors';
import type { TranscriptionSegment } from '../types';
import { dbToLinear } from '../autocut/offlineSilenceCut';

export const DEFAULT_LOCAL_WHISPER_URL = 'http://127.0.0.1:8000/v1/audio/transcriptions';
export const DEFAULT_LOCAL_WHISPER_MODEL = 'whisper-1';
/** Last-resort ONNX build, used only when the chosen tier has no browser conversion. */
export const DEFAULT_WASM_WHISPER_MODEL = 'onnx-community/whisper-tiny.en';
export const PAUSE_SEGMENTED_TAG = '[Pause-segmented — edit text or connect Whisper]';

// ---------------------------------------------------------------------------
// Model ladder
// ---------------------------------------------------------------------------

export type WhisperTierId =
  | 'tiny'
  | 'base'
  | 'small'
  | 'medium'
  | 'large-v3'
  | 'turbo'
  | 'distil-large-v3';

export type DeviceGpuClass = 'none' | 'integrated' | 'discrete';

export interface DeviceCapabilityHint {
  gpu: DeviceGpuClass;
  /**
   * Memory the model may use, in GB: VRAM on a discrete card, shared memory
   * otherwise. Leave it undefined when the platform does not report it; the
   * picker then uses a per-class default instead of guessing a number.
   */
  availableMemoryGb?: number;
}

export interface WhisperTier {
  id: WhisperTierId;
  label: string;
  /** Encoder + decoder weights, in millions of parameters. */
  parametersM: number;
  /** Working set for the weights plus decoder state, in GB. */
  approxMemoryGb: number;
  /** Real-time factor on a mid-range machine: 4 means four minutes of audio per minute. */
  speedXRealtime: number;
  /** What a transcript looks like at this size. */
  accuracy: string;
  englishOnly: boolean;
  /** Whether the checkpoint can emit word-level timings at all. */
  wordTimestamps: boolean;
  /** transformers.js ONNX repo; absent when no conversion is wired up here. */
  browserModelId?: string;
  /** English build of the same size, used only when the request language is English. */
  browserModelIdEn?: string;
  /** One line of context a model picker can show next to the tier. */
  note: string;
}

/**
 * The local ladder, small to large. Figures are published order-of-magnitude
 * numbers from faster-whisper / whisper.cpp guidance, not measurements taken on
 * this machine: they exist so the picker can be conservative, not to promise a
 * benchmark. distil-large-v3 has no published footprint, so its number is scaled
 * from the shared encoder/decoder parameter count.
 *
 * `wordTimestamps` describes the checkpoint; an engine still has to opt in
 * (`word_timestamps=True` in faster-whisper, `-ml 1` in whisper.cpp), and
 * callers must handle its absence — see `LocalWhisperResult.wordTiming`.
 */
export const WHISPER_TIERS: readonly WhisperTier[] = [
  {
    id: 'tiny',
    label: 'Whisper tiny',
    parametersM: 39,
    approxMemoryGb: 1,
    speedXRealtime: 10,
    accuracy: 'Lowest. Works for clean close-mic speech; drops quiet words and names.',
    englishOnly: false,
    wordTimestamps: true,
    browserModelId: 'onnx-community/whisper-tiny',
    browserModelIdEn: 'onnx-community/whisper-tiny.en',
    note: 'The English build is clearly better than multilingual tiny for English audio.',
  },
  {
    id: 'base',
    label: 'Whisper base',
    parametersM: 74,
    approxMemoryGb: 1,
    speedXRealtime: 7,
    accuracy: 'Modest. Usable for clear speech; stumbles on accents and crosstalk.',
    englishOnly: false,
    wordTimestamps: true,
    browserModelId: 'onnx-community/whisper-base',
    browserModelIdEn: 'onnx-community/whisper-base.en',
    note: 'The last tier where the English build is worth preferring; both stay under 1 GB.',
  },
  {
    id: 'small',
    label: 'Whisper small',
    parametersM: 244,
    approxMemoryGb: 2,
    speedXRealtime: 4,
    accuracy: 'Good. The usual floor for captions you would publish.',
    englishOnly: false,
    wordTimestamps: true,
    browserModelId: 'onnx-community/whisper-small',
    note: 'Still roughly realtime on CPU; the default for a WebGPU device without a memory hint.',
  },
  {
    id: 'medium',
    label: 'Whisper medium',
    parametersM: 769,
    approxMemoryGb: 5,
    speedXRealtime: 2,
    accuracy: 'Very good. Handles accents and noisy rooms; slower than realtime on CPU.',
    englishOnly: false,
    wordTimestamps: true,
    browserModelId: 'onnx-community/whisper-medium',
    note: 'Wants a GPU to stay comfortable; the conservative default on a discrete card with no memory hint.',
  },
  {
    id: 'large-v3',
    label: 'Whisper large-v3',
    parametersM: 1550,
    approxMemoryGb: 10,
    speedXRealtime: 1,
    accuracy: 'Best. Reference quality; needs a discrete GPU with room for it.',
    englishOnly: false,
    wordTimestamps: true,
    browserModelId: 'onnx-community/whisper-large-v3',
    note: 'About 10 GB. The ladder only offers it when that much memory is reported.',
  },
  {
    id: 'turbo',
    label: 'Whisper turbo',
    parametersM: 809,
    approxMemoryGb: 6,
    speedXRealtime: 8,
    accuracy: 'Near large-v3 for speech. Optimised large-v3 decoder with minimal accuracy loss.',
    englishOnly: false,
    wordTimestamps: true,
    browserModelId: 'onnx-community/whisper-large-v3-turbo',
    note: 'Multilingual but not trained for translation; use large-v3 when translating.',
  },
  {
    id: 'distil-large-v3',
    label: 'Distil large-v3',
    parametersM: 756,
    approxMemoryGb: 5.5,
    speedXRealtime: 6.3,
    accuracy: 'Near large-v3 for English. Decoder-only distillation keeps word timings usable.',
    englishOnly: true,
    wordTimestamps: true,
    note: 'English only and about 6.3x faster than large-v3; run it through the faster-whisper or whisper.cpp sidecar (no verified in-browser ONNX build is wired up here).',
  },
];

const TIER_BY_ID: ReadonlyMap<WhisperTierId, WhisperTier> = new Map(
  WHISPER_TIERS.map((tier) => [tier.id, tier]),
);

export function getWhisperTier(id: WhisperTierId): WhisperTier {
  const tier = TIER_BY_ID.get(id);
  if (!tier) throw new AiError('config', `Unknown local Whisper tier: ${id}`);
  return tier;
}

export type WhisperTierSelectionCause =
  | 'device-ceiling'
  | 'memory-limit'
  | 'no-memory-hint';

export interface WhisperTierSelection {
  tier: WhisperTier;
  cause: WhisperTierSelectionCause;
  /** Plain sentence a picker can show; says what the choice was traded against. */
  reason: string;
  /** Highest tier this device class allows, whatever the memory figure. */
  ceilingTierId: WhisperTierId;
  availableMemoryGb?: number;
}

export interface WhisperTierPickOptions {
  /** Only consider tiers the calling engine can load (the browser engine sets this). */
  requireBrowserBuild?: boolean;
  /** Skip tiers without word-timestamp support, for karaoke captions. */
  requireWordTimestamps?: boolean;
}

interface LadderRung {
  tierId: WhisperTierId;
  /** Model footprint plus runtime headroom, in GB. */
  minMemoryGb: number;
}

/**
 * Runtime headroom on top of the model footprint: the audio buffers, the ONNX
 * session, and the rest of the app need room too, so a 10 GB model is not asked
 * to fit in a 10 GB budget.
 */
const MEMORY_HEADROOM_GB = 2;

/** Rungs are ordered highest quality first, so the first one that fits wins. */
const DEVICE_LADDERS: Record<
  DeviceGpuClass,
  {
    rungs: readonly LadderRung[];
    withoutMemoryHint: WhisperTierId;
    rationale: string;
  }
> = {
  none: {
    rungs: [
      { tierId: 'small', minMemoryGb: 2 + MEMORY_HEADROOM_GB },
      { tierId: 'base', minMemoryGb: 1 + MEMORY_HEADROOM_GB },
      { tierId: 'tiny', minMemoryGb: 0 },
    ],
    withoutMemoryHint: 'base',
    rationale: 'CPU/WASM inference only stays near realtime up to small',
  },
  integrated: {
    rungs: [
      { tierId: 'medium', minMemoryGb: 5 + MEMORY_HEADROOM_GB },
      { tierId: 'small', minMemoryGb: 2 + MEMORY_HEADROOM_GB },
      { tierId: 'base', minMemoryGb: 1 + MEMORY_HEADROOM_GB },
      { tierId: 'tiny', minMemoryGb: 0 },
    ],
    withoutMemoryHint: 'small',
    rationale: 'an integrated GPU shares system memory, so medium is the practical ceiling',
  },
  discrete: {
    // distil-large-v3 sits above medium because it beats medium on English
    // accuracy at a similar footprint; it stays below turbo, which is
    // multilingual and needs only a little more memory.
    rungs: [
      { tierId: 'large-v3', minMemoryGb: 10 + MEMORY_HEADROOM_GB },
      { tierId: 'turbo', minMemoryGb: 6 + MEMORY_HEADROOM_GB },
      { tierId: 'distil-large-v3', minMemoryGb: 5.5 + MEMORY_HEADROOM_GB },
      { tierId: 'medium', minMemoryGb: 5 + MEMORY_HEADROOM_GB },
      { tierId: 'small', minMemoryGb: 2 + MEMORY_HEADROOM_GB },
      { tierId: 'base', minMemoryGb: 1 + MEMORY_HEADROOM_GB },
      { tierId: 'tiny', minMemoryGb: 0 },
    ],
    withoutMemoryHint: 'medium',
    rationale: 'dedicated VRAM makes large-v3 and turbo viable when there is room for them',
  },
};

function describeGpuClass(gpu: DeviceGpuClass): string {
  if (gpu === 'discrete') return 'a discrete GPU';
  if (gpu === 'integrated') return 'an integrated GPU';
  return 'no GPU';
}

function matchesPickOptions(tier: WhisperTier, options: WhisperTierPickOptions): boolean {
  if (options.requireWordTimestamps && !tier.wordTimestamps) return false;
  if (options.requireBrowserBuild && !tier.browserModelId) return false;
  return true;
}

/**
 * Choose a tier from a device capability hint. This is deliberately conservative:
 * a device class alone caps the ladder, and a reported memory figure can only
 * lower the choice, never raise it above the class ceiling. The reason string
 * always names the constraint that stopped the ladder.
 */
export function pickWhisperTier(
  hint: DeviceCapabilityHint,
  options: WhisperTierPickOptions = {},
): WhisperTierSelection {
  const device = DEVICE_LADDERS[hint.gpu] ?? DEVICE_LADDERS.none;
  const rungs = device.rungs.filter((rung) => matchesPickOptions(getWhisperTier(rung.tierId), options));
  const ceilingTierId = rungs[0]?.tierId ?? 'tiny';
  const deviceText = describeGpuClass(hint.gpu);
  const reportedMemory = hint.availableMemoryGb;

  if (
    typeof reportedMemory !== 'number' ||
    !Number.isFinite(reportedMemory) ||
    reportedMemory <= 0
  ) {
    const defaultId = rungs.some((rung) => rung.tierId === device.withoutMemoryHint)
      ? device.withoutMemoryHint
      : ceilingTierId;
    const tier = getWhisperTier(defaultId);
    return {
      tier,
      cause: 'no-memory-hint',
      ceilingTierId,
      reason: `${tier.label} is the default for ${deviceText} when available memory is not reported.`,
    };
  }

  const fittingIndex = rungs.findIndex((rung) => rung.minMemoryGb <= reportedMemory);
  // No rung fits: report the smallest one rather than pretending the top rung is safe.
  const index = fittingIndex >= 0 ? fittingIndex : Math.max(0, rungs.length - 1);
  const chosenRung = rungs[index] ?? { tierId: 'tiny', minMemoryGb: 0 };
  const tier = getWhisperTier(chosenRung.tierId);
  const higherRung = rungs[index - 1];

  if (!higherRung) {
    return {
      tier,
      cause: 'device-ceiling',
      ceilingTierId,
      availableMemoryGb: reportedMemory,
      reason: `${tier.label} is the highest tier offered for ${deviceText} with ${reportedMemory} GB available: ${device.rationale}.`,
    };
  }

  return {
    tier,
    cause: 'memory-limit',
    ceilingTierId,
    availableMemoryGb: reportedMemory,
    reason: `${tier.label} fits ${deviceText} with ${reportedMemory} GB available; ${getWhisperTier(higherRung.tierId).label} would need about ${higherRung.minMemoryGb} GB with runtime headroom.`,
  };
}

/**
 * Best-effort hint from browser globals. WebGPU cannot distinguish an integrated
 * adapter from a discrete one without an adapter-info call, so a WebGPU build is
 * read as `integrated` (the conservative reading). `navigator.deviceMemory` is
 * ignored on purpose: it is Chrome-only and capped at 8, so on a 64 GB machine it
 * would report 8 and talk the picker into a bigger model than the device can hold.
 */
function defaultDeviceHint(): DeviceCapabilityHint {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { gpu?: unknown })
      : undefined;
  return { gpu: nav?.gpu ? 'integrated' : 'none' };
}

interface ResolvedTier {
  tier: WhisperTier;
  reason: string;
}

/**
 * Tier used by the in-browser engine, where this module really does pick the
 * checkpoint. Explicit `tier` wins; an explicit `model` bypasses the ladder
 * entirely (the caller already picked), and that is reported as such instead of
 * claiming a tier that was never used.
 */
function resolveBrowserTier(hint: DeviceCapabilityHint, options: LocalWhisperOptions): ResolvedTier {
  if (options.tier) {
    const explicit = getWhisperTier(options.tier);
    if (explicit.browserModelId) {
      return { tier: explicit, reason: `${explicit.label} was requested explicitly.` };
    }
    const fallback = pickWhisperTier(hint, { requireBrowserBuild: true });
    return {
      tier: fallback.tier,
      reason: `${explicit.label} has no verified in-browser ONNX build here, so the browser engine runs ${fallback.tier.label}. ${fallback.reason}`,
    };
  }
  const selection = pickWhisperTier(hint, { requireBrowserBuild: true });
  return { tier: selection.tier, reason: selection.reason };
}

function isEnglishRequest(language: string | undefined): boolean {
  return typeof language === 'string' && language.toLowerCase().startsWith('en');
}

export interface LocalWhisperAudioInput {
  audio: ArrayBuffer;
  mimeType: string;
  filename?: string;
  language?: string;
  signal?: AbortSignal;
}

export interface LocalWhisperProgress {
  stage: 'probing' | 'loading-model' | 'transcribing' | 'segmenting' | 'done';
  message: string;
  progress?: number;
}

export interface MittiDesktopWhisperBridge {
  transcribeAudio?: (input: {
    audio: ArrayBuffer;
    mimeType: string;
    filename?: string;
    language?: string;
    model?: string;
  }) => Promise<unknown>;
  whisper?: {
    transcribe?: (input: {
      audio: ArrayBuffer;
      mimeType: string;
      filename?: string;
      language?: string;
      model?: string;
    }) => Promise<unknown>;
  };
}

export interface LocalWhisperOptions {
  /** Override local Whisper OpenAI-compatible HTTP endpoint. */
  endpointUrl?: string;
  /** Explicit model id; overrides the browser ladder and is passed to local HTTP Whisper. */
  model?: string;
  /** Device hint the browser engine uses to pick a tier (ignored when `tier` is set). */
  device?: DeviceCapabilityHint;
  /** Force a tier for the browser engine instead of picking one from `device`. */
  tier?: WhisperTierId;
  /** Try local Whisper HTTP endpoint (default true). */
  enableHttpBridge?: boolean;
  /** Try browser @huggingface/transformers WASM/WebGPU pipeline (default true). */
  enableBrowserWasm?: boolean;
  /** Optional pre-decoded PCM channels to skip re-decoding. */
  pcm?: { channels: Float32Array[]; sampleRate: number };
  /** Acoustic VAD silence threshold in dBFS (default -38). */
  silenceThresholdDb?: number;
  /** Minimum pause length separating phrases in seconds (default 0.32). */
  minSilenceSec?: number;
  /** Minimum speech region length in seconds (default 0.25). */
  minRegionSec?: number;
  /** Maximum phrase length before splitting at local energy dips (default 4.0). */
  maxRegionSec?: number;
  /** Padding around detected speech regions in seconds (default 0.06). */
  paddingSec?: number;
  onProgress?: (event: LocalWhisperProgress) => void;
  /** Test/custom hook for loading `@huggingface/transformers`. */
  loadTransformers?: () => Promise<TransformersLikeModule>;
  /** Test/custom hook for `fetch`. */
  fetchFn?: typeof fetch;
  /** Test/custom hook for desktop bridge (`window.mittiDesktop`). */
  desktopBridge?: MittiDesktopWhisperBridge | null;
}

/** One word as the engine timed it. */
export interface LocalWhisperWord {
  start: number;
  end: number;
  word: string;
  /** Index into `segments`, so a caption can find the owning cue. */
  segmentIndex: number;
}

export interface LocalWhisperResult {
  segments: TranscriptionSegment[];
  providerId: string;
  model: string;
  warnings: string[];
  /**
   * Flat per-word timings, present only when the active engine returned them.
   * Absent means the engine gave sentence timing only; caption code then uses
   * `segments` and interpolates if it needs word-level animation.
   */
  words?: LocalWhisperWord[];
  /** Timing granularity a caller can rely on for this result. */
  wordTiming: 'word' | 'segment';
  /** Tier the in-browser engine ran. Absent on bridge/server paths, which choose their own model. */
  tier?: WhisperTierId;
  /** Why that tier was picked. Absent whenever `tier` is absent. */
  tierReason?: string;
}

/** Engine output before word timing is summarised from its segments. */
type EngineTranscript = Omit<LocalWhisperResult, 'words' | 'wordTiming'>;

/**
 * Summarise per-segment words into the flat list captions can read directly.
 * Segment words are the source of truth; the flat list never invents timing, so
 * an engine without word stamps yields an empty list here and callers see
 * `wordTiming: 'segment'`.
 */
function collectWordTimings(segments: TranscriptionSegment[]): LocalWhisperWord[] {
  const words: LocalWhisperWord[] = [];
  segments.forEach((segment, segmentIndex) => {
    for (const word of segment.words ?? []) {
      words.push({ start: word.start, end: word.end, word: word.text, segmentIndex });
    }
  });
  return words.sort((a, b) => a.start - b.start);
}

function withWordTiming(result: EngineTranscript): LocalWhisperResult {
  const words = collectWordTimings(result.segments);
  if (words.length > 0) return { ...result, words, wordTiming: 'word' };
  // The bridge and server transports ask for word granularity, so a missing
  // per-segment word list there is worth telling the user about. The in-browser
  // pipeline returns one chunk per word instead, so its segments are already
  // word-level and a note would be misleading.
  const warnings =
    result.providerId === 'local-whisper-desktop' || result.providerId === 'local-whisper-http'
      ? [
          ...result.warnings,
          `${result.model} returned no per-segment word timings; captions will use segment timing.`,
        ]
      : result.warnings;
  return { ...result, warnings, wordTiming: 'segment' };
}

export interface TransformersLikeModule {
  pipeline: (
    task: string,
    model: string,
    options?: Record<string, unknown>,
  ) => Promise<(audio: Float32Array, options?: Record<string, unknown>) => Promise<unknown>>;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

type SegmentWord = { start: number; end: number; text: string };

/** Validate word-timestamp entries from either Whisper word shape (`text` or `word`). */
function sanitizeWordList(value: unknown): SegmentWord[] {
  if (!Array.isArray(value)) return [];
  const words: SegmentWord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const start = typeof record.start === 'number' ? record.start : NaN;
    const end = typeof record.end === 'number' ? record.end : NaN;
    const text =
      typeof record.text === 'string'
        ? record.text
        : typeof record.word === 'string'
          ? record.word
          : '';
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text.trim()) continue;
    words.push({ start: round3(Math.max(0, start)), end: round3(end), text: text.trim() });
  }
  return words;
}

/**
 * OpenAI-compatible verbose JSON can carry a single flat `words` array at the
 * root while `segments` only have sentence timing. Move those words into the
 * segment their midpoint falls in, so both the flat result and the caption
 * splitter get real per-word timing instead of discarding it.
 */
function attachRootWords(segments: TranscriptionSegment[], payload: unknown): void {
  if (!payload || typeof payload !== 'object') return;
  if (segments.some((segment) => (segment.words?.length ?? 0) > 0)) return;
  const rootWords = sanitizeWordList((payload as { words?: unknown }).words);
  for (const word of rootWords) {
    const midpoint = (word.start + word.end) / 2;
    const owner =
      segments.find((segment) => midpoint >= segment.start && midpoint < segment.end) ??
      segments.find((segment) => word.start >= segment.start && word.start < segment.end);
    if (!owner) continue;
    (owner.words ??= []).push(word);
  }
}

function sanitizeLocalSegments(payload: unknown): TranscriptionSegment[] {
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { segments?: unknown }).segments)
      ? ((payload as { segments: unknown[] }).segments as unknown[])
      : payload && typeof payload === 'object' && Array.isArray((payload as { chunks?: unknown }).chunks)
        ? ((payload as { chunks: unknown[] }).chunks as unknown[])
        : [];

  const segments: TranscriptionSegment[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const timestamp = Array.isArray(rec.timestamp) ? rec.timestamp : null;
    const start =
      typeof rec.start === 'number'
        ? rec.start
        : timestamp && typeof timestamp[0] === 'number'
          ? timestamp[0]
          : NaN;
    const end =
      typeof rec.end === 'number'
        ? rec.end
        : timestamp && typeof timestamp[1] === 'number'
          ? timestamp[1]
          : Number.isFinite(start)
            ? start + 0.5
            : NaN;
    const rawText =
      typeof rec.text === 'string'
        ? rec.text
        : typeof rec.content === 'string'
          ? rec.content
          : '';
    const text = rawText.trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) continue;

    const words = sanitizeWordList(rec.words);

    segments.push({
      start: round3(Math.max(0, start)),
      end: round3(end),
      text,
      ...(words.length > 0 ? { words } : {}),
    });
  }

  if (segments.length > 0) {
    const ordered = segments.sort((a, b) => a.start - b.start);
    attachRootWords(ordered, payload);
    return ordered;
  }

  if (payload && typeof payload === 'object' && typeof (payload as { text?: unknown }).text === 'string') {
    const text = ((payload as { text: string }).text).trim();
    if (text) {
      const words = text.split(/\s+/).filter(Boolean);
      return [{ start: 0, end: round3(Math.max(1, words.length / 2.6)), text }];
    }
  }

  return [];
}

/**
 * Pure JS WAV PCM decoder (supports 16-bit PCM, 8-bit PCM, and 32-bit float WAV).
 * Returns null when the buffer is not a standard RIFF/WAVE payload.
 */
export function decodeWavPcm(buffer: ArrayBuffer): { channels: Float32Array[]; sampleRate: number } | null {
  if (!buffer || buffer.byteLength < 44) return null;
  const view = new DataView(buffer);
  const ascii = (offset: number, len: number): string => {
    let out = '';
    for (let i = 0; i < len; i += 1) out += String.fromCharCode(view.getUint8(offset + i));
    return out;
  };
  if (ascii(0, 4) !== 'RIFF' || ascii(8, 4) !== 'WAVE') return null;

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = ascii(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;
    if (chunkId === 'fmt ' && chunkSize >= 16 && payloadOffset + 16 <= buffer.byteLength) {
      audioFormat = view.getUint16(payloadOffset, true);
      numChannels = Math.max(1, view.getUint16(payloadOffset + 2, true));
      sampleRate = view.getUint32(payloadOffset + 4, true);
      bitsPerSample = view.getUint16(payloadOffset + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = payloadOffset;
      dataSize = Math.min(chunkSize, buffer.byteLength - payloadOffset);
      break;
    }
    offset = payloadOffset + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0 || sampleRate <= 0) return null;
  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const frameSize = numChannels * bytesPerSample;
  const frameCount = Math.floor(dataSize / frameSize);
  if (frameCount <= 0) return null;

  const channels = Array.from({ length: numChannels }, () => new Float32Array(frameCount));
  let cursor = dataOffset;
  for (let frame = 0; frame < frameCount; frame += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      if (audioFormat === 3 && bitsPerSample === 32) {
        channels[ch][frame] = view.getFloat32(cursor, true);
      } else if (bitsPerSample === 16) {
        channels[ch][frame] = view.getInt16(cursor, true) / 32768;
      } else if (bitsPerSample === 8) {
        channels[ch][frame] = (view.getUint8(cursor) - 128) / 128;
      } else {
        return null;
      }
      cursor += bytesPerSample;
    }
  }
  return { channels, sampleRate };
}

function mixToMono(channels: Float32Array[], length: number): Float32Array {
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(length);
  for (const ch of channels) {
    const limit = Math.min(length, ch.length);
    for (let i = 0; i < limit; i += 1) mono[i] += ch[i];
  }
  for (let i = 0; i < length; i += 1) mono[i] /= channels.length;
  return mono;
}

/** Downsample mono PCM linearly to 16kHz for Whisper WASM inference. */
function resampleMonoTo16k(mono: Float32Array, sampleRate: number): Float32Array {
  if (sampleRate === 16000) return mono;
  const targetRate = 16000;
  const outLength = Math.max(1, Math.round((mono.length * targetRate) / sampleRate));
  const out = new Float32Array(outLength);
  const ratio = sampleRate / targetRate;
  for (let i = 0; i < outLength; i += 1) {
    const src = i * ratio;
    const i0 = Math.floor(src);
    const i1 = Math.min(mono.length - 1, i0 + 1);
    const frac = src - i0;
    out[i] = mono[i0] * (1 - frac) + mono[i1] * frac;
  }
  return out;
}

/**
 * Pure acoustic Speech-Region Phrase Segmentation fallback (`segmentSpeechRegionsFromPcm`).
 * Finds spoken energy regions above `silenceThresholdDb` and emits honest timed
 * segments tagged with `[Pause-segmented — edit text or connect Whisper]`.
 */
export function segmentSpeechRegionsFromPcm(
  channels: Float32Array[],
  sampleRate: number,
  options: Pick<
    LocalWhisperOptions,
    'silenceThresholdDb' | 'minSilenceSec' | 'minRegionSec' | 'maxRegionSec' | 'paddingSec'
  > = {},
): TranscriptionSegment[] {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || channels.length === 0 || channels[0].length === 0) {
    return [];
  }

  const silenceThresholdDb = options.silenceThresholdDb ?? -38;
  const minSilenceSec = Math.max(0.08, options.minSilenceSec ?? 0.32);
  const minRegionSec = Math.max(0.1, options.minRegionSec ?? 0.25);
  const maxRegionSec = Math.max(1.0, options.maxRegionSec ?? 4.0);
  const paddingSec = Math.max(0, options.paddingSec ?? 0.06);

  const length = Math.min(...channels.map((ch) => ch.length));
  const duration = length / sampleRate;
  const mono = mixToMono(channels, length);
  const hopSec = 0.01;
  const hop = Math.max(1, Math.round(hopSec * sampleRate));
  const win = Math.max(hop, Math.round(0.04 * sampleRate));
  const frameCount = Math.max(1, Math.floor((length - win) / hop) + 1);

  const threshold = dbToLinear(silenceThresholdDb);
  const rms = new Float32Array(frameCount);
  for (let frame = 0; frame < frameCount; frame += 1) {
    const from = frame * hop;
    const to = Math.min(length, from + win);
    let sum = 0;
    for (let i = from; i < to; i += 1) sum += mono[i] * mono[i];
    rms[frame] = Math.sqrt(sum / Math.max(1, to - from));
  }

  // Find active regions; bridge brief silence dips shorter than minSilenceSec
  const activeMask = new Uint8Array(frameCount);
  for (let f = 0; f < frameCount; f += 1) {
    activeMask[f] = rms[f] > threshold ? 1 : 0;
  }

  const minSilenceFrames = Math.max(1, Math.round(minSilenceSec / hopSec));
  let silentRun = 0;
  let silentStart = -1;
  for (let f = 0; f < frameCount; f += 1) {
    if (activeMask[f] === 0) {
      if (silentStart === -1) silentStart = f;
      silentRun += 1;
    } else {
      if (silentStart !== -1 && silentStart > 0 && silentRun < minSilenceFrames) {
        for (let k = silentStart; k < f; k += 1) activeMask[k] = 1;
      }
      silentStart = -1;
      silentRun = 0;
    }
  }

  const rawRegions: Array<{ start: number; end: number }> = [];
  let regionStart: number | null = null;
  for (let f = 0; f < frameCount; f += 1) {
    const time = (f * hop) / sampleRate;
    if (activeMask[f] === 1 && regionStart === null) {
      regionStart = time;
    } else if (activeMask[f] === 0 && regionStart !== null) {
      if (time - regionStart >= minRegionSec) {
        rawRegions.push({
          start: Math.max(0, regionStart - paddingSec),
          end: Math.min(duration, time + paddingSec),
        });
      }
      regionStart = null;
    }
  }
  if (regionStart !== null && duration - regionStart >= minRegionSec) {
    rawRegions.push({
      start: Math.max(0, regionStart - paddingSec),
      end: round3(duration),
    });
  }

  // Merge regions that overlap after padding
  const merged: Array<{ start: number; end: number }> = [];
  for (const r of rawRegions) {
    const prev = merged[merged.length - 1];
    if (prev && r.start <= prev.end) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }

  // Split overly long continuous speech blocks near local RMS dips every ~maxRegionSec
  const segments: TranscriptionSegment[] = [];
  for (const region of merged) {
    let cursor = region.start;
    while (region.end - cursor > maxRegionSec + 0.4) {
      const target = cursor + maxRegionSec;
      const searchStart = Math.max(cursor + minRegionSec, target - 0.8);
      const searchEnd = Math.min(region.end - minRegionSec, target + 0.4);
      let splitAt = target;
      let lowestRms = Number.POSITIVE_INFINITY;
      const fStart = Math.max(0, Math.floor(searchStart / hopSec));
      const fEnd = Math.min(frameCount - 1, Math.floor(searchEnd / hopSec));
      for (let f = fStart; f <= fEnd; f += 1) {
        if (rms[f] < lowestRms) {
          lowestRms = rms[f];
          splitAt = (f * hop) / sampleRate;
        }
      }
      segments.push({
        start: round3(cursor),
        end: round3(splitAt),
        text: PAUSE_SEGMENTED_TAG,
      });
      cursor = splitAt;
    }
    if (region.end - cursor >= minRegionSec) {
      segments.push({
        start: round3(cursor),
        end: round3(region.end),
        text: PAUSE_SEGMENTED_TAG,
      });
    }
  }

  return segments;
}

async function decodeBytesToPcm(
  audio: ArrayBuffer,
  pcmOption?: { channels: Float32Array[]; sampleRate: number },
): Promise<{ channels: Float32Array[]; sampleRate: number } | null> {
  if (pcmOption && pcmOption.channels.length > 0 && pcmOption.sampleRate > 0) {
    return pcmOption;
  }
  const wav = decodeWavPcm(audio);
  if (wav) return wav;
  if (typeof OfflineAudioContext !== 'undefined') {
    try {
      const ctx = new OfflineAudioContext(1, 1, 48_000);
      const decoded = await ctx.decodeAudioData(audio.slice(0));
      const channels: Float32Array[] = [];
      for (let c = 0; c < decoded.numberOfChannels; c += 1) {
        channels.push(decoded.getChannelData(c));
      }
      return { channels, sampleRate: decoded.sampleRate };
    } catch {
      return null;
    }
  }
  return null;
}

function resolveDesktopBridge(
  explicit?: MittiDesktopWhisperBridge | null,
): MittiDesktopWhisperBridge | null {
  if (explicit !== undefined) return explicit;
  const g = globalThis as { window?: { mittiDesktop?: MittiDesktopWhisperBridge } };
  return g.window?.mittiDesktop ?? null;
}

async function tryDesktopBridge(
  request: LocalWhisperAudioInput,
  model: string,
  bridge: MittiDesktopWhisperBridge | null,
): Promise<EngineTranscript | null> {
  if (!bridge) return null;
  const fn = bridge.transcribeAudio ?? bridge.whisper?.transcribe;
  if (typeof fn !== 'function') return null;

  const raw = await fn({
    audio: request.audio,
    mimeType: request.mimeType,
    filename: request.filename,
    language: request.language,
    model,
  });
  const segments = sanitizeLocalSegments(raw);
  if (segments.length === 0) return null;
  return {
    segments,
    providerId: 'local-whisper-desktop',
    model,
    warnings: [],
  };
}

async function tryLocalHttpWhisper(
  request: LocalWhisperAudioInput,
  endpointUrl: string,
  model: string,
  fetchFn: typeof fetch,
): Promise<EngineTranscript | null> {
  const form = new FormData();
  const blob = new Blob([request.audio], { type: request.mimeType || 'audio/wav' });
  form.append('file', blob, request.filename ?? 'audio.wav');
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');
  form.append('timestamp_granularities[]', 'word');
  if (request.language) form.append('language', request.language);

  const response = await fetchFn(endpointUrl, {
    method: 'POST',
    body: form,
    signal: request.signal,
  });
  if (!response.ok) return null;
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const segments = sanitizeLocalSegments(parsed);
  if (segments.length === 0) return null;
  return {
    segments,
    providerId: 'local-whisper-http',
    model,
    warnings: [],
  };
}

async function tryBrowserWasmWhisper(
  request: LocalWhisperAudioInput,
  options: LocalWhisperOptions,
  warnings: string[],
): Promise<EngineTranscript | null> {
  if (options.enableBrowserWasm === false) return null;
  const load =
    options.loadTransformers ??
    (async (): Promise<TransformersLikeModule> => {
      const pkg = '@huggingface/transformers';
      return (await import(/* @vite-ignore */ pkg)) as TransformersLikeModule;
    });

  let transformers: TransformersLikeModule;
  try {
    transformers = await load();
  } catch {
    warnings.push('Browser Whisper runtime (@huggingface/transformers) is not installed.');
    return null;
  }
  if (!transformers || typeof transformers.pipeline !== 'function') return null;

  const pcm = await decodeBytesToPcm(request.audio, options.pcm);
  if (!pcm) return null;

  const hint = options.device ?? defaultDeviceHint();
  const hasWebGpu = hint.gpu !== 'none';

  // An explicit model id means the caller already chose; only report a tier when
  // the ladder is what actually produced the checkpoint.
  let modelId: string;
  let tier: WhisperTier | undefined;
  let tierReason: string | undefined;
  if (options.model && options.model !== DEFAULT_LOCAL_WHISPER_MODEL) {
    modelId = options.model;
    tierReason = 'The caller supplied an explicit model id, so the tier ladder was not consulted.';
  } else {
    const resolved = resolveBrowserTier(hint, options);
    tier = resolved.tier;
    tierReason = resolved.reason;
    modelId =
      isEnglishRequest(request.language) && tier.browserModelIdEn
        ? tier.browserModelIdEn
        : tier.browserModelId ?? DEFAULT_WASM_WHISPER_MODEL;
  }

  options.onProgress?.({
    stage: 'loading-model',
    message: `Loading local Whisper model (${modelId})…`,
    progress: 0.25,
  });

  const asr = await transformers.pipeline('automatic-speech-recognition', modelId, {
    device: hasWebGpu ? 'webgpu' : 'wasm',
    progress_callback: (info: { progress?: number; status?: string }) => {
      if (typeof info?.progress === 'number') {
        options.onProgress?.({
          stage: 'loading-model',
          message: `Loading ${modelId} (${Math.round(info.progress)}%)`,
          progress: 0.2 + Math.min(0.4, (info.progress / 100) * 0.4),
        });
      }
    },
  });

  if (request.signal?.aborted) throw new AiError('aborted');

  options.onProgress?.({
    stage: 'transcribing',
    message: 'Running local Whisper speech recognition…',
    progress: 0.7,
  });

  const mono = mixToMono(pcm.channels, Math.min(...pcm.channels.map((c) => c.length)));
  const audio16k = resampleMonoTo16k(mono, pcm.sampleRate);
  const raw = await asr(audio16k, {
    return_timestamps: 'word',
    chunk_length_s: 30,
    stride_length_s: 5,
    ...(request.language ? { language: request.language } : {}),
  });

  const segments = sanitizeLocalSegments(raw);
  if (segments.length === 0) return null;

  options.onProgress?.({ stage: 'done', message: 'Local Whisper transcription complete', progress: 1 });
  return {
    segments,
    providerId: 'local-whisper-wasm',
    model: modelId,
    warnings,
    ...(tier ? { tier: tier.id } : {}),
    ...(tierReason ? { tierReason } : {}),
  };
}

/**
 * Transcribe audio locally without requiring a cloud API key:
 *  1. Electron `window.mittiDesktop` Whisper bridge (when present)
 *  2. Local Whisper HTTP server (`http://127.0.0.1:8000/v1/audio/transcriptions`)
 *  3. Browser WASM/WebGPU `@huggingface/transformers` pipeline (lazy-loaded)
 *  4. Honest Acoustic Speech-Region Phrase Segmentation fallback
 *
 * The result reports whether real word timings came back (`wordTiming`) and,
 * for the browser engine, which tier the ladder chose and why. Nothing here
 * downloads a model until this function is called.
 */
export async function transcribeWithLocalWhisper(
  request: LocalWhisperAudioInput,
  options: LocalWhisperOptions = {},
): Promise<LocalWhisperResult> {
  if (request.signal?.aborted) throw new AiError('aborted');
  const warnings: string[] = [];
  const model = options.model ?? DEFAULT_LOCAL_WHISPER_MODEL;

  options.onProgress?.({
    stage: 'probing',
    message: 'Checking local Whisper desktop / server…',
    progress: 0.1,
  });

  // (a1) Electron desktop bridge
  try {
    const desktopResult = await tryDesktopBridge(
      request,
      model,
      resolveDesktopBridge(options.desktopBridge),
    );
    if (desktopResult) {
      options.onProgress?.({ stage: 'done', message: 'Transcribed via desktop Whisper', progress: 1 });
      return withWordTiming(desktopResult);
    }
  } catch (error) {
    warnings.push(
      `Desktop Whisper bridge failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (request.signal?.aborted) throw new AiError('aborted');

  // (a2) Local Whisper HTTP endpoint (faster-whisper / whisper.cpp)
  if (options.enableHttpBridge !== false && typeof (options.fetchFn ?? globalThis.fetch) === 'function') {
    const endpoint = options.endpointUrl ?? DEFAULT_LOCAL_WHISPER_URL;
    const fetchImpl = options.fetchFn ?? globalThis.fetch;
    try {
      const httpResult = await tryLocalHttpWhisper(request, endpoint, model, fetchImpl);
      if (httpResult) {
        options.onProgress?.({ stage: 'done', message: 'Transcribed via local Whisper server', progress: 1 });
        return withWordTiming(httpResult);
      }
    } catch {
      warnings.push(`No local Whisper server reachable at ${endpoint}.`);
    }
  }

  if (request.signal?.aborted) throw new AiError('aborted');

  // (b) Browser WASM/WebGPU @huggingface/transformers
  try {
    const wasmResult = await tryBrowserWasmWhisper(request, options, warnings);
    if (wasmResult) return withWordTiming(wasmResult);
  } catch (error) {
    if (error instanceof AiError && error.kind === 'aborted') throw error;
    warnings.push(
      `Browser WASM Whisper unavailable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (request.signal?.aborted) throw new AiError('aborted');

  // (c) Honest Acoustic Speech-Region Phrase Segmentation fallback
  options.onProgress?.({
    stage: 'segmenting',
    message: 'Segmenting spoken pauses acoustically…',
    progress: 0.8,
  });

  const pcm = await decodeBytesToPcm(request.audio, options.pcm);
  if (!pcm) {
    throw new AiError(
      'unsupported',
      'Could not decode audio bytes locally and no Whisper endpoint was reachable.',
    );
  }

  const segments = segmentSpeechRegionsFromPcm(pcm.channels, pcm.sampleRate, options);
  warnings.push(
    segments.length > 0
      ? 'No local Whisper binary/model was available; created timed speech cues via acoustic pause segmentation. Edit text or connect Whisper.'
      : 'No spoken speech regions detected above the silence threshold.',
  );

  options.onProgress?.({ stage: 'done', message: 'Acoustic phrase segmentation complete', progress: 1 });

  return withWordTiming({
    segments,
    providerId: 'offline-acoustic-vad',
    model: 'acoustic-vad',
    warnings,
  });
}
