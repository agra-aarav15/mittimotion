/**
 * Speech-to-text adapters and routing.
 *
 * Supported today:
 *  - OpenAI-compatible Whisper endpoints (OpenAI, Groq, any compatible server):
 *    multipart POST /audio/transcriptions with verbose JSON + word timestamps.
 *    Needs the optional bridge `httpForm` on desktop; works with fetch in web.
 *  - Gemini: inline audio through generateContent (works through the base JSON
 *    bridge). Gemini does not return native word alignment, so its timestamps
 *    are labelled as model-estimated.
 *
 * Transcription is honest about transport limits: no fake segments, no guessing
 * when the upload path is unavailable.
 */
import type { CaptionCue, CaptionWord } from '../../core/types';
import type { ProviderConfig, ProviderStore, TranscriptionSegment } from '../types';
import { AiError, extractProviderMessage, isAiError } from '../errors';
import { httpMultipart, httpRequest } from '../http';
import { providerNeedsKey, resolveTaskRouting } from '../catalog';
import { getProviderKey } from '../keys';
import { providerStore } from '../store';
import { extractJsonObject } from '../../core/schema';
import { endpointUrl, requireBaseUrl } from '../providers/util';
import {
  PAUSE_SEGMENTED_TAG,
  decodeWavPcm,
  segmentSpeechRegionsFromPcm,
  transcribeWithLocalWhisper,
  type LocalWhisperOptions,
} from './localWhisper';

export interface SttRequest {
  /** compressed audio bytes or WAV from `encodeWavPcm` */
  audio: ArrayBuffer;
  mimeType: string;
  filename?: string;
  language?: string;
  signal?: AbortSignal;
}

export interface TranscriptionResult {
  segments: TranscriptionSegment[];
  providerId: string;
  model: string;
  warnings: string[];
}

export interface TranscriptionDeps {
  store: Pick<ProviderStore, 'ordered'>;
  getKey: (provider: ProviderConfig) => Promise<string | null>;
}

const MAX_INLINE_AUDIO_BYTES = 15 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Byte helpers (no Node Buffer: this runs in the browser/Electron renderer)
// ---------------------------------------------------------------------------

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64-encode bytes without a Node Buffer dependency. */
export function bytesToBase64(bytes: Uint8Array): string {
  let output = '';
  const chunkSize = 3 * 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const end = Math.min(bytes.length, offset + chunkSize);
    for (let index = offset; index < end; index += 3) {
      const byte1 = bytes[index];
      const byte2 = index + 1 < end ? bytes[index + 1] : 0;
      const byte3 = index + 2 < end ? bytes[index + 2] : 0;
      const triple = (byte1 << 16) | (byte2 << 8) | byte3;
      output += BASE64_ALPHABET[(triple >> 18) & 63];
      output += BASE64_ALPHABET[(triple >> 12) & 63];
      output += index + 1 < end ? BASE64_ALPHABET[(triple >> 6) & 63] : '=';
      output += index + 2 < end ? BASE64_ALPHABET[triple & 63] : '=';
    }
  }
  return output;
}

/** Encode PCM channels as a 16-bit mono/stereo WAV (for Whisper uploads). */
export function encodeWavPcm(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  if (channels.length === 0) throw new AiError('invalid', 'No audio channels to encode.');
  const channelCount = Math.min(2, channels.length);
  const frameCount = Math.min(...channels.map((channel) => channel.length));
  const bytesPerSample = 2;
  const dataSize = frameCount * channelCount * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * bytesPerSample, true);
  view.setUint16(32, channelCount * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let frame = 0; frame < frameCount; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channels[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return buffer;
}

function extensionForMime(mimeType: string): string {
  const mime = mimeType.toLowerCase();
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'm4a';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg') || mime.includes('opus')) return 'ogg';
  return 'audio';
}

// ---------------------------------------------------------------------------
// Segment parsing / validation
// ---------------------------------------------------------------------------

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function sanitizeWord(value: unknown): { start: number; end: number; text: string } | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const start = typeof record.start === 'number' ? record.start : typeof record.from === 'number' ? record.from : NaN;
  const end = typeof record.end === 'number' ? record.end : typeof record.to === 'number' ? record.to : NaN;
  const text = typeof record.text === 'string' ? record.text : typeof record.word === 'string' ? record.word : '';
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text.trim()) return null;
  return { start: round3(start), end: round3(end), text: text.trim() };
}

/** Validate/sort provider transcript segments; drops malformed entries. */
export function normalizeSegments(value: unknown): TranscriptionSegment[] {
  const rawList = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { segments?: unknown }).segments)
      ? ((value as { segments: unknown[] }).segments as unknown[])
      : [];
  const segments: TranscriptionSegment[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const start = typeof record.start === 'number' ? record.start : NaN;
    const end = typeof record.end === 'number' ? record.end : NaN;
    const rawText = typeof record.text === 'string' ? record.text : typeof record.content === 'string' ? record.content : '';
    const text = rawText.trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) continue;
    const words = Array.isArray(record.words)
      ? (record.words.map(sanitizeWord).filter((word): word is { start: number; end: number; text: string } => word !== null))
      : undefined;
    segments.push({
      start: round3(Math.max(0, start)),
      end: round3(end),
      text,
      ...(words && words.length > 0 ? { words } : {}),
    });
  }
  return segments.sort((a, b) => a.start - b.start);
}

/** When a provider returns only text, keep it but say timing is estimated. */
function textOnlySegments(text: string): TranscriptionSegment[] {
  const clean = text.trim();
  if (!clean) return [];
  const words = clean.split(/\s+/).filter(Boolean);
  const estimatedSeconds = Math.max(1, words.length / 2.6);
  return [{ start: 0, end: round3(estimatedSeconds), text: clean }];
}

// ---------------------------------------------------------------------------
// Provider calls
// ---------------------------------------------------------------------------

interface ParsedTranscription {
  segments: TranscriptionSegment[];
  warnings: string[];
}

function parseWhisperResponse(rawText: string): ParsedTranscription {
  let payload: unknown;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return { segments: textOnlySegments(rawText), warnings: ['The provider returned plain text without timing; timings are estimated.'] };
  }
  const segments = normalizeSegments(payload);
  if (segments.length > 0) return { segments, warnings: [] };
  const text = payload && typeof payload === 'object' ? (payload as { text?: unknown }).text : undefined;
  if (typeof text === 'string' && text.trim()) {
    return {
      segments: textOnlySegments(text),
      warnings: ['The provider returned text without segment timing; timings are estimated.'],
    };
  }
  throw new AiError('invalid', 'The transcription provider returned no usable segments.');
}

async function transcribeWhisperStyle(
  provider: ProviderConfig,
  model: string,
  key: string,
  request: SttRequest,
): Promise<ParsedTranscription> {
  const baseUrl = requireBaseUrl(provider);
  const extension = extensionForMime(request.mimeType);
  const headers: Record<string, string> = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  const response = await httpMultipart({
    url: endpointUrl(baseUrl, '/audio/transcriptions'),
    headers: { ...headers, ...(provider.extraHeaders ?? {}) },
    parts: [
      {
        name: 'file',
        bytes: request.audio,
        mime: request.mimeType || 'audio/wav',
        filename: request.filename ?? `audio.${extension}`,
      },
      { name: 'model', value: model },
      { name: 'response_format', value: 'verbose_json' },
      { name: 'timestamp_granularities[]', value: 'segment' },
      { name: 'timestamp_granularities[]', value: 'word' },
      ...(request.language ? [{ name: 'language', value: request.language }] : []),
    ],
    signal: request.signal,
    providerId: provider.id,
  });
  if (!response.ok) {
    throw new AiError(
      response.status === 401 || response.status === 403
        ? 'auth'
        : response.status === 429
          ? 'rate-limit'
          : response.status >= 500
            ? 'server'
            : 'invalid',
      extractProviderMessage(response.text) ?? `The transcription request failed (HTTP ${response.status}).`,
      { status: response.status, providerId: provider.id, model },
    );
  }
  return parseWhisperResponse(response.text);
}

async function transcribeGemini(
  provider: ProviderConfig,
  model: string,
  key: string,
  request: SttRequest,
): Promise<ParsedTranscription> {
  if (request.audio.byteLength > MAX_INLINE_AUDIO_BYTES) {
    throw new AiError(
      'unsupported',
      'This audio is too large to transcribe inline with Gemini (15 MB limit). Use a Whisper provider or split the audio.',
      { providerId: provider.id, model },
    );
  }
  const baseUrl = (provider.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const cleanModel = model.replace(/^models\//, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers['x-goog-api-key'] = key;
  const prompt =
    'Transcribe the attached audio. Reply with ONE JSON object: ' +
    '{"segments":[{"start":0.0,"end":1.2,"text":"...","words":[{"start":0.0,"end":0.3,"text":"..."}]}]}. ' +
    'Times are seconds from the start of the audio. Do not invent speech that is not there.';
  const response = await httpRequest({
    url: `${baseUrl}/models/${cleanModel}:generateContent`,
    method: 'POST',
    headers: { ...headers, ...(provider.extraHeaders ?? {}) },
    json: {
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType: request.mimeType || 'audio/wav', data: bytesToBase64(new Uint8Array(request.audio)) } },
          ],
        },
      ],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    },
    signal: request.signal,
    providerId: provider.id,
    timeoutMs: 180_000,
  });
  if (!response.ok) {
    throw new AiError(
      response.status === 401 || response.status === 403
        ? 'auth'
        : response.status === 429
          ? 'rate-limit'
          : 'invalid',
      extractProviderMessage(response.text) ?? `Gemini transcription failed (HTTP ${response.status}).`,
      { status: response.status, providerId: provider.id, model },
    );
  }
  let text = '';
  try {
    const payload = JSON.parse(response.text) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    text = (payload.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('');
  } catch {
    throw new AiError('invalid', 'Gemini returned an unreadable transcription response.', {
      providerId: provider.id,
      model,
    });
  }
  const parsed = extractJsonObject(text);
  if (parsed === null) {
    return {
      segments: textOnlySegments(text),
      warnings: ['Gemini returned text without JSON timing; timings are estimated.'],
    };
  }
  const segments = normalizeSegments(parsed);
  if (segments.length === 0) {
    throw new AiError('invalid', 'Gemini returned no usable transcription segments.', { providerId: provider.id, model });
  }
  return { segments, warnings: ['Gemini does not return native word alignment; its timestamps are model-estimated.'] };
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

export type Transcriber = (request: SttRequest) => Promise<TranscriptionResult>;

export function createTranscriber(deps: Partial<TranscriptionDeps> = {}): Transcriber {
  const store = deps.store ?? providerStore;
  const readKey = deps.getKey ?? getProviderKey;

  return async (request: SttRequest): Promise<TranscriptionResult> => {
    const candidates = resolveTaskRouting(store.ordered(), 'transcription', { requireAudio: true });
    if (candidates.length === 0) {
      throw new AiError(
        'config',
        'No speech-to-text model is configured. Add a Whisper-capable provider (OpenAI/Groq) or a Gemini key.',
      );
    }

    const warnings: string[] = [];
    const failures: string[] = [];
    for (const candidate of candidates) {
      if (request.signal?.aborted) throw new AiError('aborted');
      const provider = candidate.provider;
      const model = candidate.model.id;
      let key = '';
      if (providerNeedsKey(provider)) {
        const stored = await readKey(provider).catch(() => null);
        const trimmed = stored?.trim() ?? '';
        if (!trimmed) {
          warnings.push(`${provider.label}: no API key saved for transcription — skipped.`);
          continue;
        }
        key = trimmed;
      }
      try {
        if (provider.adapter === 'gemini') {
          const parsed = await transcribeGemini(provider, model, key, request);
          return { segments: parsed.segments, providerId: provider.id, model, warnings: [...warnings, ...parsed.warnings] };
        }
        if (provider.adapter === 'openai-compatible') {
          const parsed = await transcribeWhisperStyle(provider, model, key, request);
          return { segments: parsed.segments, providerId: provider.id, model, warnings: [...warnings, ...parsed.warnings] };
        }
        warnings.push(`${provider.label}: this adapter cannot transcribe audio — skipped.`);
      } catch (error) {
        const aiError = isAiError(error) ? error : new AiError('network', 'Transcription request failed.');
        if (aiError.kind === 'aborted') throw aiError;
        failures.push(`${provider.label}: ${aiError.userMessage}`);
        warnings.push(...failures.filter((message) => message.startsWith(`${provider.label}:`)));
      }
    }

    throw new AiError('network', `Transcription failed on every configured provider. ${failures[0] ?? ''}`.trim(), {
      retryable: true,
      detail: failures.join(' | '),
    });
  };
}

/**
 * Interpolate per-word timestamps across `[start, end]` weighted by word length
 * when a provider (or manual text) lacks native word alignment.
 */
function interpolateWords(segment: TranscriptionSegment): CaptionWord[] {
  if (segment.words && segment.words.length > 0) {
    return segment.words
      .filter((w) => w.end > w.start && w.text.trim().length > 0)
      .map((w) => ({
        start: round3(Math.max(0, w.start)),
        end: round3(w.end),
        text: w.text.trim(),
      }));
  }
  const tokens = segment.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalSpan = Math.max(0.05, segment.end - segment.start);
  const weights = tokens.map((tok) => Math.max(1, tok.replace(/[^\w]/g, '').length) + 1.5);
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const words: CaptionWord[] = [];
  let cursor = segment.start;
  for (let i = 0; i < tokens.length; i += 1) {
    const share = (weights[i] / totalWeight) * totalSpan;
    const end = i === tokens.length - 1 ? segment.end : Math.min(segment.end, cursor + share);
    words.push({
      start: round3(Math.max(0, cursor)),
      end: round3(Math.max(cursor + 0.01, end)),
      text: tokens[i],
    });
    cursor = end;
  }
  return words;
}

/**
 * Split transcription segments into crisp 2–4 word viral `CaptionCue[]` chunks
 * with per-word timestamps for Hormozi / Bounce / Karaoke caption animations.
 * Passing `maxWords <= 0` or `Infinity` preserves one cue per segment while still
 * populating per-word timestamps.
 */
export function splitSegmentsIntoViralChunks(
  segments: TranscriptionSegment[],
  maxWords = 3,
): CaptionCue[] {
  const cues: CaptionCue[] = [];
  const limit = Number.isFinite(maxWords) && maxWords > 0 ? Math.max(1, Math.floor(maxWords)) : Infinity;

  for (const seg of segments) {
    const clean = seg.text.trim();
    if (!clean || seg.end <= seg.start) continue;

    // Keep acoustic placeholder tags intact as a single editable cue.
    if (clean.includes(PAUSE_SEGMENTED_TAG)) {
      cues.push({
        start: round3(Math.max(0, seg.start)),
        end: round3(seg.end),
        text: clean,
      });
      continue;
    }

    const words = interpolateWords(seg);
    if (words.length === 0) continue;

    if (!Number.isFinite(limit) || words.length <= limit) {
      cues.push({
        start: words[0].start,
        end: words[words.length - 1].end,
        text: words.map((w) => w.text).join(' '),
        words,
      });
      continue;
    }

    let bucket: CaptionWord[] = [];
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      bucket.push(word);
      const endsSentence = /[.!?]$/.test(word.text);
      const reachedLimit = bucket.length >= limit;
      const shouldFlush = reachedLimit || (endsSentence && bucket.length >= 2) || i === words.length - 1;
      if (shouldFlush) {
        cues.push({
          start: bucket[0].start,
          end: bucket[bucket.length - 1].end,
          text: bucket.map((w) => w.text).join(' '),
          words: bucket,
        });
        bucket = [];
      }
    }
  }

  return cues;
}

/**
 * Multi-provider STT helper: tries configured cloud Whisper/Gemini providers first,
 * and falls back seamlessly to local Whisper / acoustic pause-segmentation when
 * no cloud provider is configured or reachable.
 */
export async function transcribeAudioWithFallback(
  request: SttRequest,
  deps: Partial<TranscriptionDeps> & {
    localOptions?: LocalWhisperOptions;
    allowLocalFallback?: boolean;
  } = {},
): Promise<TranscriptionResult> {
  const store = deps.store ?? providerStore;
  const candidates = resolveTaskRouting(store.ordered(), 'transcription', { requireAudio: true });
  const cloudWarnings: string[] = [];

  if (candidates.length > 0) {
    try {
      return await createTranscriber(deps)(request);
    } catch (error) {
      if (isAiError(error) && error.kind === 'aborted') throw error;
      if (deps.allowLocalFallback === false) throw error;
      cloudWarnings.push(
        error instanceof Error ? error.message : 'Cloud transcription failed; falling back to local Whisper.',
      );
    }
  }

  if (deps.allowLocalFallback === false) {
    throw new AiError(
      'config',
      'No speech-to-text model is configured. Add a Whisper-capable provider (OpenAI/Groq) or a Gemini key.',
    );
  }

  const local = await transcribeWithLocalWhisper(request, deps.localOptions);
  return {
    segments: local.segments,
    providerId: local.providerId,
    model: local.model,
    warnings: [...cloudWarnings, ...local.warnings],
  };
}

/** Analyze free-form provider JSON segments (exported for tests). */
export {
  parseWhisperResponse,
  transcribeWithLocalWhisper,
  segmentSpeechRegionsFromPcm,
  decodeWavPcm,
  PAUSE_SEGMENTED_TAG,
};
