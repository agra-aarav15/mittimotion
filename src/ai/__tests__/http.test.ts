import { afterEach, describe, expect, it } from 'vitest';
import { resetAiPlatformForTests, setAiPlatform } from '../platform';
import { createSseParser, httpRequest, openSse, parseSseDataJson, parseSseText } from '../http';
import { AiError, isAiError, redactSecrets, httpStatusError } from '../errors';
import { createFakePlatform, jsonBodyResponse, jsonResponse, responseFromSseBody, sseBody, stubFetch, textResponse } from './testUtils';

afterEach(() => {
  resetAiPlatformForTests();
});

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
