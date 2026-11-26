/**
 * Local Offline Whisper STT + Acoustic Speech-Region Segmentation Fallback.
 *
 * Three-tier offline-first strategy:
 *   (a) Desktop bridge (`window.mittiDesktop`) or local Whisper HTTP server
 *       (`http://127.0.0.1:8000/v1/audio/transcriptions`, faster-whisper / whisper.cpp).
 *   (b) Browser WebGPU/WASM `@huggingface/transformers` ASR pipeline loaded lazily
 *       only when requested (never bundled eagerly, so Vite builds and offline tests
 *       succeed without installing heavy ONNX assets).
 *   (c) Honest Acoustic Speech-Region Phrase Segmentation (`segmentSpeechRegionsFromPcm`)
 *       when no Whisper binary or model is available, clearly tagged with
 *       `[Pause-segmented — edit text or connect Whisper]`.
 */
import { AiError } from '../errors';
import type { TranscriptionSegment } from '../types';
import { dbToLinear } from '../autocut/offlineSilenceCut';

export const DEFAULT_LOCAL_WHISPER_URL = 'http://127.0.0.1:8000/v1/audio/transcriptions';
export const DEFAULT_LOCAL_WHISPER_MODEL = 'whisper-1';
export const DEFAULT_WASM_WHISPER_MODEL = 'onnx-community/whisper-tiny.en';
export const PAUSE_SEGMENTED_TAG = '[Pause-segmented — edit text or connect Whisper]';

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
  /** Model id for local HTTP Whisper or browser WASM model. */
  model?: string;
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

export interface LocalWhisperResult {
  segments: TranscriptionSegment[];
  providerId: string;
  model: string;
  warnings: string[];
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

    const words = Array.isArray(rec.words)
      ? rec.words
          .map((w) => {
            if (!w || typeof w !== 'object') return null;
            const wr = w as Record<string, unknown>;
            const ws = typeof wr.start === 'number' ? wr.start : NaN;
            const we = typeof wr.end === 'number' ? wr.end : NaN;
            const wt = typeof wr.text === 'string' ? wr.text : typeof wr.word === 'string' ? wr.word : '';
            if (!Number.isFinite(ws) || !Number.isFinite(we) || we <= ws || !wt.trim()) return null;
            return { start: round3(Math.max(0, ws)), end: round3(we), text: wt.trim() };
          })
          .filter((w): w is { start: number; end: number; text: string } => w !== null)
      : undefined;

    segments.push({
      start: round3(Math.max(0, start)),
      end: round3(end),
      text,
      ...(words && words.length > 0 ? { words } : {}),
    });
  }

  if (segments.length > 0) return segments.sort((a, b) => a.start - b.start);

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
): Promise<LocalWhisperResult | null> {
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
): Promise<LocalWhisperResult | null> {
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
): Promise<LocalWhisperResult | null> {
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

  const modelId = options.model && options.model !== DEFAULT_LOCAL_WHISPER_MODEL
    ? options.model
    : DEFAULT_WASM_WHISPER_MODEL;

  const hasWebGpu =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as unknown as { gpu?: unknown }).gpu);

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
  };
}

/**
 * Transcribe audio locally without requiring a cloud API key:
 *  1. Electron `window.mittiDesktop` Whisper bridge (when present)
 *  2. Local Whisper HTTP server (`http://127.0.0.1:8000/v1/audio/transcriptions`)
 *  3. Browser WASM/WebGPU `@huggingface/transformers` pipeline (lazy-loaded)
 *  4. Honest Acoustic Speech-Region Phrase Segmentation fallback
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
      return desktopResult;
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
        return httpResult;
      }
    } catch {
      warnings.push(`No local Whisper server reachable at ${endpoint}.`);
    }
  }

  if (request.signal?.aborted) throw new AiError('aborted');

  // (b) Browser WASM/WebGPU @huggingface/transformers
  try {
    const wasmResult = await tryBrowserWasmWhisper(request, options, warnings);
    if (wasmResult) return wasmResult;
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

  return {
    segments,
    providerId: 'offline-acoustic-vad',
    model: 'acoustic-vad',
    warnings,
  };
}
