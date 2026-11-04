import { afterEach, describe, expect, it } from 'vitest';
import { resetAiPlatformForTests, setAiPlatform } from '../platform';
import { createAnthropicAdapter } from '../providers/anthropic';
import { createGeminiAdapter } from '../providers/gemini';
import { createOpenAICompatibleAdapter } from '../providers/openaiCompatible';
import { isAiError } from '../errors';
import type { ChatChunk } from '../types';
import { createFakePlatform, FAKE_MESSAGES, jsonResponse, makeProvider, sseResponse, textResponse } from './testUtils';

afterEach(() => {
  resetAiPlatformForTests();
});

async function collect(iterable: AsyncIterable<ChatChunk>): Promise<ChatChunk[]> {
  const chunks: ChatChunk[] = [];
  for await (const chunk of iterable) chunks.push(chunk);
  return chunks;
}

function joinText(chunks: ChatChunk[]): string {
  return chunks
    .filter((chunk): chunk is Extract<ChatChunk, { type: 'text' }> => chunk.type === 'text')
    .map((chunk) => chunk.text)
    .join('');
}

function lastDone(chunks: ChatChunk[]): Extract<ChatChunk, { type: 'done' }> | undefined {
  return chunks.filter((chunk): chunk is Extract<ChatChunk, { type: 'done' }> => chunk.type === 'done').pop();
}

describe('OpenAI-compatible adapter', () => {
  it('posts to /chat/completions with auth header, JSON mode and images (key never in URL)', async () => {
    const fake = createFakePlatform({
      http: async () =>
        sseResponse([
          { choices: [{ delta: { content: '{"plan' } }] },
          { choices: [{ delta: { content: 'Version":1}' } }], usage: { prompt_tokens: 11, completion_tokens: 7 } },
          '[DONE]',
        ]),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'openrouter', adapter: 'openai-compatible', baseUrl: 'https://openrouter.example/api/v1' });
    const adapter = createOpenAICompatibleAdapter(() => provider);

    const chunks = await collect(
      adapter.chat(
        {
          providerId: 'openrouter',
          model: 'test-model',
          messages: [
            { role: 'system', content: 'You plan edits.' },
            {
              role: 'user',
              content: 'What is here?',
              images: [{ mimeType: 'image/jpeg', data: 'aGVsbG8=' }],
            },
          ],
          json: true,
          temperature: 0.2,
          maxTokens: 128,
        },
        'sk-live-test-1234567890',
      ),
    );

    expect(fake.requests).toHaveLength(1);
    const request = fake.requests[0];
    expect(request.url).toBe('https://openrouter.example/api/v1/chat/completions');
    expect(request.url).not.toContain('sk-live-test-1234567890');
    expect(request.headers.Authorization).toBe('Bearer sk-live-test-1234567890');
    const body = request.json as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'test-model', stream: true, temperature: 0.2, max_tokens: 128 });
    expect(body.response_format).toEqual({ type: 'json_object' });
    const messages = body.messages as { role: string; content: unknown }[];
    expect(messages[0]).toEqual({ role: 'system', content: 'You plan edits.' });
    expect(messages[1].role).toBe('user');
    expect(messages[1].content).toEqual([
      { type: 'text', text: 'What is here?' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' } },
    ]);

    expect(joinText(chunks)).toBe('{"planVersion":1}');
    expect(lastDone(chunks)?.usage).toEqual({ inputTokens: 11, outputTokens: 7 });
  });

  it('parses a non-streamed JSON completion when the provider ignores stream mode', async () => {
    const fake = createFakePlatform({
      http: async () => jsonResponse({ choices: [{ message: { content: 'plain answer' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'local', baseUrl: 'http://127.0.0.1:11434/v1', adapter: 'openai-compatible' });
    const adapter = createOpenAICompatibleAdapter(() => provider);
    const chunks = await collect(
      adapter.chat({ providerId: 'local', model: 'test-model', messages: FAKE_MESSAGES }, ''),
    );
    expect(joinText(chunks)).toBe('plain answer');
    expect(lastDone(chunks)?.usage).toEqual({ inputTokens: 3, outputTokens: 2 });
    // Local runtimes need no key: no Authorization header is sent.
    expect(fake.requests[0].headers.Authorization).toBeUndefined();
  });

  it('maps HTTP auth failures to typed auth errors without leaking the key', async () => {
    const fake = createFakePlatform({
      http: async () => jsonResponse({ error: { message: 'Incorrect API key provided: sk-live-1234567890abcdef' } }, 401),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'openai', baseUrl: 'https://api.openai.example/v1' });
    const adapter = createOpenAICompatibleAdapter(() => provider);
    await expect(
      collect(adapter.chat({ providerId: 'openai', model: 'test-model', messages: FAKE_MESSAGES }, 'sk-live-1234567890abcdef')),
    ).rejects.toSatisfy((error: unknown) => {
      expect(isAiError(error)).toBe(true);
      if (!isAiError(error)) return false;
      expect(error.kind).toBe('auth');
      expect(error.status).toBe(401);
      expect(error.message).not.toContain('sk-live-1234567890abcdef');
      return true;
    });
  });

  it('lists models via GET /models and marks free ids', async () => {
    const fake = createFakePlatform({
      http: async () =>
        jsonResponse({
          data: [{ id: 'test-model' }, { id: 'acme/free-model:free' }],
        }),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'openrouter', baseUrl: 'https://openrouter.example/api/v1' });
    const adapter = createOpenAICompatibleAdapter(() => provider);
    const models = await adapter.listModels!(provider, 'sk-key-1234567890');
    expect(fake.requests[0]).toMatchObject({ url: 'https://openrouter.example/api/v1/models', method: 'GET' });
    expect(models.map((model) => model.id)).toEqual(['test-model', 'acme/free-model:free']);
    expect(models[1].free).toBe(true);
    expect(models[0].capabilities.context).toBeGreaterThan(0);
  });

  it('testKey reports failure details instead of throwing', async () => {
    const fake = createFakePlatform({ http: async () => jsonResponse({ error: { message: 'bad key' } }, 401) });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'groq', baseUrl: 'https://api.groq.example/openai/v1' });
    const adapter = createOpenAICompatibleAdapter(() => provider);
    const result = await adapter.testKey!(provider, 'sk-nope-1234567890');
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('bad key');
  });
});

describe('Gemini adapter', () => {
  it('builds systemInstruction + inline images and streams candidates', async () => {
    const fake = createFakePlatform({
      http: async () =>
        sseResponse([
          { candidates: [{ content: { parts: [{ text: 'Hello ' }] } }] },
          { candidates: [{ content: { parts: [{ text: 'world' }] } }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4 } },
        ]),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({
      id: 'gemini',
      adapter: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    });
    const adapter = createGeminiAdapter(() => provider);
    const chunks = await collect(
      adapter.chat(
        {
          providerId: 'gemini',
          model: 'gemini-2.5-flash',
          messages: [
            { role: 'system', content: 'You plan edits.' },
            { role: 'user', content: 'Look at this', images: [{ mimeType: 'image/png', data: 'AAAA' }] },
          ],
          json: true,
          temperature: 0.1,
          maxTokens: 256,
        },
        'AIzaSyTEST-abcdefghijklmnop',
      ),
    );

    expect(fake.requests).toHaveLength(1);
    const request = fake.requests[0];
    expect(request.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
    );
    expect(request.url).not.toContain('AIzaSyTEST-abcdefghijklmnop');
    expect(request.headers['x-goog-api-key']).toBe('AIzaSyTEST-abcdefghijklmnop');
    const body = request.json as Record<string, unknown>;
    expect((body.systemInstruction as { parts: { text: string }[] }).parts[0].text).toContain('You plan edits.');
    expect((body.generationConfig as Record<string, unknown>).responseMimeType).toBe('application/json');
    const contents = body.contents as { role: string; parts: Record<string, unknown>[] }[];
    expect(contents[0].role).toBe('user');
    expect(contents[0].parts[0]).toEqual({ text: 'Look at this' });
    expect(contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'image/png', data: 'AAAA' } });

    expect(joinText(chunks)).toBe('Hello world');
    expect(lastDone(chunks)?.usage).toEqual({ inputTokens: 9, outputTokens: 4 });
  });

  it('parses a non-SSE JSON array body (some proxies ignore alt=sse)', async () => {
    const fake = createFakePlatform({
      http: async () =>
        jsonResponse([
          { candidates: [{ content: { parts: [{ text: 'part one ' }] } }] },
          { candidates: [{ content: { parts: [{ text: 'part two' }] } }] },
        ]),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'gemini', adapter: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' });
    const adapter = createGeminiAdapter(() => provider);
    const chunks = await collect(adapter.chat({ providerId: 'gemini', model: 'gemini-2.5-flash', messages: FAKE_MESSAGES }, 'key-1234567890'));
    expect(joinText(chunks)).toBe('part one part two');
  });

  it('reports blocked/empty responses as typed invalid errors', async () => {
    const fake = createFakePlatform({
      http: async () => jsonResponse({ candidates: [{ finishReason: 'SAFETY' }], promptFeedback: { blockReason: 'SAFETY' } }),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'gemini', adapter: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' });
    const adapter = createGeminiAdapter(() => provider);
    await expect(
      collect(adapter.chat({ providerId: 'gemini', model: 'gemini-2.5-flash', messages: FAKE_MESSAGES }, 'key-1234567890')),
    ).rejects.toSatisfy((error: unknown) => isAiError(error) && error.kind === 'invalid' && error.message.includes('SAFETY'));
  });
});

describe('Anthropic adapter', () => {
  it('sends max_tokens + system + image blocks and parses SSE events', async () => {
    const body = [
      'event: message_start',
      'data: {"type":"message_start","message":{"usage":{"input_tokens":21}}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi "}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"there"}}',
      '',
      'event: message_delta',
      'data: {"type":"message_delta","usage":{"output_tokens":5}}',
      '',
      '',
    ].join('\n');
    const fake = createFakePlatform({ http: async () => textResponse(body) });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'anthropic', adapter: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' });
    const adapter = createAnthropicAdapter(() => provider);
    const chunks = await collect(
      adapter.chat(
        {
          providerId: 'anthropic',
          model: 'claude-sonnet-4-5',
          messages: [
            { role: 'system', content: 'You plan edits.' },
            { role: 'user', content: 'Look', images: [{ mimeType: 'image/jpeg', data: 'BBBB' }] },
          ],
          json: true,
        },
        'sk-ant-test-1234567890',
      ),
    );

    const request = fake.requests[0];
    expect(request.url).toBe('https://api.anthropic.com/v1/messages');
    expect(request.headers['x-api-key']).toBe('sk-ant-test-1234567890');
    expect(request.headers['anthropic-version']).toBe('2023-06-01');
    const payload = request.json as Record<string, unknown>;
    expect(payload.max_tokens).toBe(4096);
    expect(typeof payload.system).toBe('string');
    expect(payload.system).toContain('You plan edits.');
    expect(payload.system).toContain('JSON object only');
    const messages = payload.messages as { role: string; content: unknown }[];
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toEqual([
      { type: 'text', text: 'Look' },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' } },
    ]);
    // The model id is a request field, not part of the endpoint.
    expect(payload.model).toBe('claude-sonnet-4-5');

    expect(joinText(chunks)).toBe('Hi there');
    expect(lastDone(chunks)?.usage).toEqual({ inputTokens: 21, outputTokens: 5 });
  });

  it('maps streaming error events to typed errors', async () => {
    const body = ['event: error', 'data: {"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}', '', ''].join('\n');
    const fake = createFakePlatform({ http: async () => textResponse(body) });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'anthropic', adapter: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' });
    const adapter = createAnthropicAdapter(() => provider);
    await expect(
      collect(adapter.chat({ providerId: 'anthropic', model: 'claude-sonnet-4-5', messages: FAKE_MESSAGES }, 'sk-ant-1234567890')),
    ).rejects.toSatisfy((error: unknown) => isAiError(error) && error.kind === 'rate-limit' && error.retryable);
  });

  it('parses a non-streamed JSON body and lists models', async () => {
    const fake = createFakePlatform({
      http: async (request) => {
        if (request.url.includes('/models')) {
          return jsonResponse({ data: [{ id: 'claude-sonnet-4-5', display_name: 'Claude Sonnet 4.5' }] });
        }
        return jsonResponse({ content: [{ type: 'text', text: 'non stream' }], usage: { input_tokens: 2, output_tokens: 3 } });
      },
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'anthropic', adapter: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' });
    const adapter = createAnthropicAdapter(() => provider);
    const chunks = await collect(adapter.chat({ providerId: 'anthropic', model: 'claude-sonnet-4-5', messages: FAKE_MESSAGES }, 'sk-ant-x'));
    expect(joinText(chunks)).toBe('non stream');
    const models = await adapter.listModels!(provider, 'sk-ant-x');
    expect(models[0].label).toBe('Claude Sonnet 4.5');
  });
});
