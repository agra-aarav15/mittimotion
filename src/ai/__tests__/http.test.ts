import { afterEach, describe, expect, it } from 'vitest';
import { resetAiPlatformForTests, setAiPlatform } from '../platform';
import { createSseParser, httpRequest, openSse, parseSseDataJson, parseSseText } from '../http';
import { AiError, classifyHttpStatus, isAiError, redactSecrets, httpStatusError } from '../errors';
import { createGeminiAdapter } from '../providers/gemini';
import {
  createFakePlatform,
  FAKE_MESSAGES,
  jsonBodyResponse,
  jsonResponse,
  makeProvider,
  responseFromSseBody,
  sseBody,
  stubFetch,
  textResponse,
} from './testUtils';

afterEach(() => {
  resetAiPlatformForTests();
});

/** Drain a provider stream so the thrown error can be inspected. */
async function captureStreamError(run: () => AsyncIterable<unknown>): Promise<unknown> {
  try {
    for await (const chunk of run()) {
      void chunk;
    }
    return null;
  } catch (error) {
    return error;
  }
}

/** Google's real answer for a rejected key: HTTP 400 + INVALID_ARGUMENT. */
const GEMINI_INVALID_ARGUMENT_BODY = JSON.stringify({
  error: {
    code: 400,
    message: 'API key not valid. Please pass a valid API key.',
    status: 'INVALID_ARGUMENT',
  },
});
/** The literal API_KEY_INVALID variant seen on some Gemini endpoints. */
const GEMINI_API_KEY_INVALID_BODY = JSON.stringify({
  error: { code: 400, message: 'API key not valid', status: 'API_KEY_INVALID' },
});

/** A streaming bridge that drops the response body on failures (web + Electron). */
function droppedBodyStream(): AsyncIterable<{ data: string }> {
  return (async function* () {
    /* the real bridges yield no events for a non-2xx answer */
  })();
}

describe('SSE parsing', () => {
  it('parses split chunks, multiline data and events incrementally', () => {
    const parser = createSseParser();
    const first = parser.push('event: message\ndata: {"a":1}\n\ndata: {"b"');
    expect(first).toHaveLength(1);
    expect(first[0]).toEqual({ event: 'message', data: '{"a":1}' });
    const second = parser.push(':2}\n\n');
    expect(second).toEqual([{ data: '{"b":2}' }]);
    expect(parser.flush()).toEqual([]);
  });

  it('flushes a trailing event without a blank line', () => {
    const parser = createSseParser();
    expect(parser.push('data: {"x":1}')).toEqual([]);
    expect(parser.flush()).toEqual([{ data: '{"x":1}' }]);
  });

  it('ignores comments and keeps [DONE] as unparseable JSON', () => {
    const events = parseSseText(': keep-alive\n\ndata: [DONE]\n\n');
    expect(events).toHaveLength(1);
    expect(parseSseDataJson(events[0])).toBeNull();
  });

  it('survives CRLF line endings', () => {
    const events = parseSseText('data: {"ok":true}\r\n\r\n');
    expect(events).toEqual([{ data: '{"ok":true}' }]);
  });
});

describe('httpRequest via the platform bridge', () => {
  it('sends the request through the bridge and returns the body', async () => {
    const fake = createFakePlatform({ http: async () => textResponse('hello', 200, 'text/plain') });
    setAiPlatform(fake.platform);
    const response = await httpRequest({
      url: 'https://example.test/v1/chat',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      json: { hello: 'world' },
      providerId: 'p1',
    });
    expect(response).toEqual({ status: 200, ok: true, headers: { 'content-type': 'text/plain' }, text: 'hello' });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({
      url: 'https://example.test/v1/chat',
      method: 'POST',
      json: { hello: 'world' },
    });
  });

  it('maps transport failures to typed network errors', async () => {
    const fake = createFakePlatform({
      http: async () => {
        throw new TypeError('fetch failed');
      },
    });
    setAiPlatform(fake.platform);
    await expect(httpRequest({ url: 'https://example.test', providerId: 'p1' })).rejects.toSatisfy(
      (error: unknown) => isAiError(error) && error.kind === 'network',
    );
  });

  it('maps an AbortError to an aborted error', async () => {
    const fake = createFakePlatform({
      http: async () => {
        throw Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
      },
    });
    setAiPlatform(fake.platform);
    await expect(httpRequest({ url: 'https://example.test' })).rejects.toSatisfy(
      (error: unknown) => isAiError(error) && error.kind === 'aborted',
    );
  });
});

describe('openSse', () => {
  it('parses a buffered bridge SSE body into events', async () => {
    const body = sseBody([{ choices: [{ delta: { content: 'hi' } }] }, '[DONE]']);
    const fake = createFakePlatform({ http: async () => textResponse(body) });
    setAiPlatform(fake.platform);
    const stream = await openSse({ url: 'https://example.test/stream', json: { stream: true } });
    expect(stream.ok).toBe(true);
    expect(stream.mode).toBe('buffered');
    const events: string[] = [];
    for await (const event of stream.events) events.push(event.data);
    expect(events).toHaveLength(2);
    expect(JSON.parse(events[0])).toMatchObject({ choices: [{ delta: { content: 'hi' } }] });
    expect(events[1]).toBe('[DONE]');
    expect(stream.rawText).toBe(body);
  });

  it('returns the provider error body for non-2xx bridge responses', async () => {
    const fake = createFakePlatform({ http: async () => jsonResponse({ error: { message: 'invalid key' } }, 401) });
    setAiPlatform(fake.platform);
    const stream = await openSse({ url: 'https://example.test/stream' });
    expect(stream.ok).toBe(false);
    expect(stream.status).toBe(401);
    expect(stream.rawText).toContain('invalid key');
  });

  it('streams live SSE chunks from fetch when no bridge is injected', async () => {
    resetAiPlatformForTests();
    const restore = stubFetch(async () => responseFromSseBody(sseBody([{ a: 1 }, { a: 2 }, '[DONE]'])));
    try {
      const stream = await openSse({ url: 'https://example.test/stream' });
      expect(stream.mode).toBe('live');
      const payloads: string[] = [];
      for await (const event of stream.events) payloads.push(event.data);
      expect(payloads).toHaveLength(3);
      expect(payloads[2]).toBe('[DONE]');
    } finally {
      restore();
    }
  });

  it('treats a plain JSON 200 answer as buffered (providers that ignore stream mode)', async () => {
    resetAiPlatformForTests();
    const restore = stubFetch(async () => jsonBodyResponse({ choices: [{ message: { content: 'plain' } }] }));
    try {
      const stream = await openSse({ url: 'https://example.test/stream' });
      expect(stream.mode).toBe('buffered');
      expect(stream.rawText).toContain('plain');
      const events: string[] = [];
      for await (const event of stream.events) events.push(event.data);
      expect(events).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it('turns a fetch abort into an aborted AiError', async () => {
    resetAiPlatformForTests();
    const restore = stubFetch(async () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });
    try {
      await expect(openSse({ url: 'https://example.test/stream' })).rejects.toSatisfy(
        (error: unknown) => isAiError(error) && error.kind === 'aborted',
      );
    } finally {
      restore();
    }
  });
});

describe('secret redaction', () => {
  it('never leaves key material in errors or messages', () => {
    const redacted = redactSecrets(
      'Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz AIzaSyD-abcdefghijklmnopqrstuvwx gsk_abcdefghijklmnop',
    );
    expect(redacted).not.toContain('sk-abcdefghijklmnopqrstuvwxyz');
    expect(redacted).not.toContain('AIzaSyD-abcdefghijklmnopqrstuvwx');
    expect(redacted).not.toContain('gsk_abcdefghijklmnop');
    expect(redacted).toContain('[redacted]');
  });

  it('redacts key material echoed by a provider in an HTTP error body', () => {
    const error = httpStatusError(401, 'p1', '{"error":{"message":"bad key sk-live-1234567890abcdef"}}');
    expect(error.kind).toBe('auth');
    expect(error.message).not.toContain('sk-live-1234567890abcdef');
    expect(isAiError(error)).toBe(true);
  });

  it('keeps user-facing messages free of raw key material', () => {
    const error = new AiError('auth', 'bad key sk-1234567890abcdefg');
    expect(error.userMessage).not.toContain('sk-1234567890abcdefg');
  });
});

describe('HTTP 400 key rejection (Gemini INVALID_ARGUMENT)', () => {
  it('classifies a Gemini INVALID_ARGUMENT 400 as an auth error', () => {
    const error = httpStatusError(400, 'gemini', GEMINI_INVALID_ARGUMENT_BODY);
    expect(error.kind).toBe('auth');
    expect(error.status).toBe(400);
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('API key not valid');
  });

  it('classifies the literal API_KEY_INVALID variant and other key-rejection phrasings as auth', () => {
    expect(httpStatusError(400, 'gemini', GEMINI_API_KEY_INVALID_BODY).kind).toBe('auth');
    expect(classifyHttpStatus(400, 'API_KEY_INVALID')).toBe('auth');
    expect(classifyHttpStatus(400, '{"error":{"status":"API_KEY_NOT_VALID"}}')).toBe('auth');
    expect(classifyHttpStatus(400, 'The API key has expired.')).toBe('auth');
  });

  it('keeps generic 400 bodies invalid and leaves every other status unchanged', () => {
    const generic = JSON.stringify({
      error: { code: 400, message: 'Invalid JSON payload received. Unknown name "foo".', status: 'INVALID_ARGUMENT' },
    });
    expect(httpStatusError(400, 'gemini', generic).kind).toBe('invalid');
    expect(httpStatusError(400, 'gemini', 'Bad Request').kind).toBe('invalid');
    expect(httpStatusError(400, 'gemini', undefined).kind).toBe('invalid');
    // Single-argument callers behave exactly as before.
    expect(classifyHttpStatus(400)).toBe('invalid');
    expect(classifyHttpStatus(401)).toBe('auth');
    expect(classifyHttpStatus(403)).toBe('auth');
    expect(classifyHttpStatus(408)).toBe('network');
    expect(classifyHttpStatus(422)).toBe('invalid');
    expect(classifyHttpStatus(429)).toBe('rate-limit');
    expect(classifyHttpStatus(500)).toBe('server');
  });

  it('surfaces a rejected Gemini key from the adapter as auth without leaking the key', async () => {
    const fake = createFakePlatform({ http: async () => jsonResponse(GEMINI_INVALID_ARGUMENT_BODY, 400) });
    setAiPlatform(fake.platform);
    const provider = makeProvider({
      id: 'gemini',
      adapter: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    });
    const adapter = createGeminiAdapter(() => provider);
    const key = 'AIzaSyTEST-abcdefghijklmnop';

    const error = await captureStreamError(() =>
      adapter.chat({ providerId: 'gemini', model: 'gemini-2.5-flash', messages: FAKE_MESSAGES }, key),
    );

    expect(isAiError(error)).toBe(true);
    expect(isAiError(error) && error.kind).toBe('auth');
    expect(isAiError(error) && error.message).not.toContain(key);
    expect(isAiError(error) && error.message).not.toContain('AIzaSyTEST');
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0].url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
    );
    expect(fake.requests[0].url).not.toContain(key);
    expect(fake.requests[0].headers['x-goog-api-key']).toBe(key);
  });
});

describe('streaming bridge that drops the failed body', () => {
  it('recovers the provider body through the buffered transport for a non-2xx stream', async () => {
    const fake = createFakePlatform({
      httpSse: async () => ({ status: 400, ok: false, headers: {}, events: droppedBodyStream() }),
      http: async () => jsonResponse(GEMINI_INVALID_ARGUMENT_BODY, 400),
    });
    setAiPlatform(fake.platform);

    const stream = await openSse({ url: 'https://example.test/stream', json: { contents: [] } });

    expect(stream.ok).toBe(false);
    expect(stream.status).toBe(400);
    expect(stream.mode).toBe('buffered');
    expect(stream.rawText).toContain('API key not valid');
    // The failed stream is not recorded by the fake bridge; exactly one recovery
    // request goes through the buffered transport.
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ url: 'https://example.test/stream', method: 'POST', json: { contents: [] } });
  });

  it('never re-reads a successful stream', async () => {
    const events = (async function* () {
      yield { data: '{"ok":true}' };
    })();
    const fake = createFakePlatform({
      httpSse: async () => ({ status: 200, ok: true, headers: {}, events }),
      http: async () => {
        throw new Error('buffered transport must not be used for a 2xx stream');
      },
    });
    setAiPlatform(fake.platform);

    const stream = await openSse({ url: 'https://example.test/stream' });
    expect(stream.ok).toBe(true);
    const payloads: string[] = [];
    for await (const event of stream.events) payloads.push(event.data);
    expect(payloads).toEqual(['{"ok":true}']);
    expect(fake.requests).toHaveLength(0);
  });

  it('classifies a Gemini rejected key as auth when the streaming bridge drops the body', async () => {
    const fake = createFakePlatform({
      httpSse: async () => ({ status: 400, ok: false, headers: {}, events: droppedBodyStream() }),
      http: async () => jsonResponse(GEMINI_INVALID_ARGUMENT_BODY, 400),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({
      id: 'gemini',
      adapter: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    });
    const adapter = createGeminiAdapter(() => provider);
    const key = 'AIzaSyTEST-abcdefghijklmnop';

    const error = await captureStreamError(() =>
      adapter.chat({ providerId: 'gemini', model: 'gemini-2.5-flash', messages: FAKE_MESSAGES }, key),
    );

    expect(isAiError(error)).toBe(true);
    expect(isAiError(error) && error.kind).toBe('auth');
    expect(isAiError(error) && error.message).not.toContain(key);
    // Single recorded request = the error-body recovery through the buffered transport.
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0].method).toBe('POST');
    expect(fake.requests[0].json).toBeDefined();
  });
});
