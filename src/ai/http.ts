/**
 * HTTP transport for the AI layer.
 *
 * Every provider request goes through here so that:
 *  - the OS platform bridge is preferred (CORS-free in Electron/Android),
 *  - a plain fetch fallback keeps the web dev build working,
 *  - SSE responses are parsed incrementally when the transport allows it,
 *  - requests are always abortable and failures are typed (`AiError`).
 *
 * Key material is only ever placed in request headers by the adapters; this
 * module never logs, echoes, or puts a key in a URL.
 */
import type { HttpResponse } from '../platform/types';
import { AiError, isAbortLike, toAiError } from './errors';
import { getAiPlatform, hasAiPlatformBridge } from './platform';

export interface AiHttpRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  /** JSON body; serialized by the transport */
  json?: unknown;
  signal?: AbortSignal;
  /** time budget for the whole request; streaming uses first-byte budget */
  timeoutMs?: number;
  /** only used to make error messages actionable */
  providerId?: string;
}

export interface AiHttpResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  text: string;
}

export interface RawSseEvent {
  event?: string;
  data: string;
}

export interface AiStreamResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  /** live = chunks arrive as produced; buffered = whole body was already read */
  mode: 'live' | 'buffered';
  events: AsyncIterable<RawSseEvent>;
  /** complete body text in buffered mode (SSE text or plain JSON) */
  rawText?: string;
}

const DEFAULT_TIMEOUT_MS = 180_000;

interface LinkedAbort {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
}

/** Combine a caller signal with a timeout into one abortable signal. */
export function linkTimeout(signal: AbortSignal | undefined, timeoutMs: number | undefined): LinkedAbort {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer =
    timeoutMs && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    },
  };
}

function wrapTransportError(error: unknown, linked: LinkedAbort, providerId: string | undefined): AiError {
  if (isAbortLike(error) || linked.signal.aborted) {
    if (linked.timedOut()) {
      return new AiError('network', 'The provider took too long to answer — try again or pick a faster model.', {
        providerId,
        detail: 'request timeout',
      });
    }
    return new AiError('aborted', undefined, { providerId });
  }
  return toAiError(error, 'network', { providerId });
}

function headerRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

/** Incremental SSE parser (works for live chunks and for one buffered body). */
export function createSseParser(): { push(chunk: string): RawSseEvent[]; flush(): RawSseEvent[] } {
  let buffer = '';
  let eventName: string | undefined;
  let dataLines: string[] = [];

  const dispatch = (): RawSseEvent | null => {
    if (dataLines.length === 0) {
      eventName = undefined;
      return null;
    }
    const event: RawSseEvent = { data: dataLines.join('\n') };
    if (eventName !== undefined) event.event = eventName;
    eventName = undefined;
    dataLines = [];
    return event;
  };

  const processLine = (line: string): RawSseEvent | null => {
    if (line === '') return dispatch();
    if (line.startsWith(':')) return null; // comment / keep-alive
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') dataLines.push(value);
    else if (field === 'event') eventName = value;
    return null;
  };

  return {
    push(chunk: string): RawSseEvent[] {
      buffer += chunk;
      const events: RawSseEvent[] = [];
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        let line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        const event = processLine(line);
        if (event) events.push(event);
        newline = buffer.indexOf('\n');
      }
      return events;
    },
    flush(): RawSseEvent[] {
      const events: RawSseEvent[] = [];
      if (buffer.length > 0) {
        let line = buffer;
        buffer = '';
        if (line.endsWith('\r')) line = line.slice(0, -1);
        const event = processLine(line);
        if (event) events.push(event);
      }
      const last = dispatch();
      if (last) events.push(last);
      return events;
    },
  };
}

/** Parse a complete SSE body (used by the buffered transport path and tests). */
export function parseSseText(text: string): RawSseEvent[] {
  const parser = createSseParser();
  return [...parser.push(text), ...parser.flush()];
}

/** Parse one SSE data payload as JSON; returns null for `[DONE]`/blanks/garbage. */
export function parseSseDataJson<T = unknown>(event: RawSseEvent): T | null {
  const data = event.data.trim();
  if (!data || data === '[DONE]') return null;
  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}

function emptyEvents(): AsyncIterable<RawSseEvent> {
  return (async function* () {
    /* no events */
  })();
}
/** Non-streaming JSON/text request. Resolves for any HTTP status; throws only on transport failure. */
export async function httpRequest(request: AiHttpRequest): Promise<AiHttpResponse> {
  const platform = getAiPlatform();
  const linked = linkTimeout(request.signal, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response: HttpResponse = await platform.http({
      url: request.url,
      method: request.method ?? 'POST',
      headers: request.headers ?? {},
      json: request.json,
      signal: linked.signal,
    });
    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers ?? {},
      text: response.text ?? '',
    };
  } catch (error) {
    throw wrapTransportError(error, linked, request.providerId);
  } finally {
    linked.cleanup();
  }
}

interface FetchLikeResponse {
  ok: boolean;
  status: number;
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}

/**
 * Open a streaming (SSE) request.
 *
 * Transport preference:
 *  1. optional bridge `httpSse` (Electron/Web live streaming),
 *  2. buffered bridge `http` (Android; body parsed into SSE events after it lands),
 *  3. plain fetch with live ReadableStream (browser dev).
 */
export async function openSse(request: AiHttpRequest): Promise<AiStreamResponse> {
  const platform = getAiPlatform();
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (platform.httpSse) {
    const linked = linkTimeout(request.signal, timeoutMs);
    try {
      const stream = await platform.httpSse({
        url: request.url,
        method: request.method ?? 'POST',
        headers: request.headers ?? {},
        json: request.json,
        signal: linked.signal,
      });
      linked.cleanup();
      const streamOk = stream.ok ?? (stream.status >= 200 && stream.status < 300);
      if (!streamOk) {
        let rawText = '';
        for await (const event of stream.events) rawText += `${event.data}\n`;
        // Some bridges (the web bridge, and Electron on a plain-JSON error) drop the
        // response body when streaming: `httpSse` only forwards SSE frames, and providers
        // answer failures with un-framed JSON. Re-read the failed request once through the
        // buffered transport so provider errors stay classifiable (e.g. Gemini answers a
        // rejected key with HTTP 400 + API_KEY_INVALID, which must map to kind 'auth').
        if (!rawText.trim() && stream.status >= 400 && !linked.signal.aborted) {
          try {
            const recovered = await platform.http({
              url: request.url,
              method: request.method ?? 'POST',
              headers: request.headers ?? {},
              json: request.json,
              signal: linked.signal,
            });
            if (recovered.text) rawText = recovered.text;
          } catch {
            /* keep the empty body: classification falls back to the status */
          }
        }
        return {
          status: stream.status,
          ok: false,
          headers: stream.headers ?? {},
          mode: 'buffered',
          events: emptyEvents(),
          rawText,
        };
      }
      const events = (async function* () {
        // Bridge failures mid-stream surface as thrown values; map them.
        try {
          for await (const event of stream.events) yield event;
        } catch (error) {
          throw toAiError(error, 'network', { providerId: request.providerId });
        }
      })();
      return { status: stream.status, ok: true, headers: stream.headers ?? {}, mode: 'live', events };
    } catch (error) {
      linked.cleanup();
      throw wrapTransportError(error, linked, request.providerId);
    }
  }

  if (!platform.httpSse && hasAiPlatformBridge()) {
    // Buffered bridge (base contract): full body, then SSE events.
    const response = await httpRequest(request);
    if (!response.ok) {
      return {
        status: response.status,
        ok: false,
        headers: response.headers,
        mode: 'buffered',
        events: emptyEvents(),
        rawText: response.text,
      };
    }
    const rawText = response.text;
    const parsed = parseSseText(rawText);
    const events = (async function* () {
      for (const event of parsed) yield event;
    })();
    return { status: response.status, ok: true, headers: response.headers, mode: 'buffered', events, rawText };
  }

  // Fetch with true streaming (web dev).
  const linked = linkTimeout(request.signal, timeoutMs);
  let response: FetchLikeResponse;
  try {
    response = (await fetch(request.url, {
      method: request.method ?? 'POST',
      headers: request.headers ?? {},
      body: request.json === undefined ? undefined : JSON.stringify(request.json),
      signal: linked.signal,
    })) as FetchLikeResponse;
  } catch (error) {
    linked.cleanup();
    throw wrapTransportError(error, linked, request.providerId);
  }

  const headers = headerRecord(response.headers);
  if (!response.ok) {
    const rawText = await response.text().catch(() => '');
    linked.cleanup();
    return { status: response.status, ok: false, headers, mode: 'buffered', events: emptyEvents(), rawText };
  }

  if (!response.body) {
    const rawText = await response.text().catch(() => '');
    linked.cleanup();
    const parsed = parseSseText(rawText);
    const events = (async function* () {
      for (const event of parsed) yield event;
    })();
    return { status: response.status, ok: true, headers, mode: 'buffered', events, rawText };
  }

  // Some compatible providers ignore `stream: true` and answer with plain JSON.
  // Read it whole so the adapter can parse a non-streamed completion.
  const contentType = (headers['content-type'] ?? '').toLowerCase();
  if (contentType.includes('application/json') && !contentType.includes('event-stream')) {
    const rawText = await response.text().catch(() => '');
    linked.cleanup();
    const parsed = parseSseText(rawText);
    const events = (async function* () {
      for (const event of parsed) yield event;
    })();
    return { status: response.status, ok: true, headers, mode: 'buffered', events, rawText };
  }

  const body = response.body;
  const events = (async function* () {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const parser = createSseParser();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          for (const event of parser.push(decoder.decode(value, { stream: true }))) yield event;
        }
      }
      for (const event of parser.flush()) yield event;
    } catch (error) {
      throw wrapTransportError(error, linked, request.providerId);
    } finally {
      linked.cleanup();
      try {
        reader.releaseLock();
      } catch {
        /* already released */
      }
    }
  })();

  return { status: response.status, ok: true, headers, mode: 'live', events };
}

// ---- multipart (speech-to-text uploads) -----------------------------------

export interface AiMultipartPart {
  name: string;
  value?: string;
  bytes?: ArrayBuffer;
  mime?: string;
  filename?: string;
}

export interface AiMultipartRequest {
  url: string;
  headers?: Record<string, string>;
  parts: AiMultipartPart[];
  signal?: AbortSignal;
  timeoutMs?: number;
  providerId?: string;
}

/**
 * Upload a multipart body (Whisper-style audio transcription).
 * The base bridge contract cannot carry binary bodies, so this requires the
 * optional `httpForm` bridge extension or the web fetch fallback.
 */
export async function httpMultipart(request: AiMultipartRequest): Promise<AiHttpResponse> {
  const platform = getAiPlatform();
  const linked = linkTimeout(request.signal, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    if (!platform.httpForm) {
      throw new AiError(
        'unsupported',
        'This platform bridge cannot upload audio files yet, so Whisper-style transcription is unavailable here. ' +
          'Use a Gemini key for transcription, or update the desktop/mobile app.',
        { providerId: request.providerId },
      );
    }
    const response = await platform.httpForm({
      url: request.url,
      method: 'POST',
      headers: request.headers ?? {},
      form: request.parts.map((part) => ({
        name: part.name,
        value: part.value,
        bytes: part.bytes,
        mime: part.mime,
        filename: part.filename,
      })),
      signal: linked.signal,
    });
    return { status: response.status, ok: response.ok, headers: response.headers ?? {}, text: response.text ?? '' };
  } catch (error) {
    throw wrapTransportError(error, linked, request.providerId);
  } finally {
    linked.cleanup();
  }
}
