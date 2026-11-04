/**
 * OpenAI-compatible adapter.
 *
 * One adapter covers OpenRouter, Groq, DeepSeek, Together, Fireworks, Cerebras,
 * Mistral, OpenAI itself, Ollama, LM Studio and any custom base URL that speaks
 * `POST {baseUrl}/chat/completions` with SSE streaming and (optionally)
 * `response_format: { type: 'json_object' }`.
 *
 * The API key goes in the `Authorization` header only. It is never put in a
 * URL, never logged and never echoed into error messages.
 */
import type { ChatChunk, ChatMessage, ChatRequest, ModelInfo, ProviderAdapter, ProviderConfig } from '../types';
import { AiError, extractProviderMessage } from '../errors';
import { openSse, parseSseDataJson } from '../http';
import { endpointUrl, fetchModelList, getProviderOrThrow, mapUsage, requireBaseUrl, statusError, testKeyViaListModels, withHeaders, type ProviderResolver } from './util';

interface OpenAiTextPart {
  type: 'text';
  text: string;
}

interface OpenAiImagePart {
  type: 'image_url';
  image_url: { url: string };
}

type OpenAiContent = string | Array<OpenAiTextPart | OpenAiImagePart>;

interface OpenAiDelta {
  content?: string | Array<{ type?: string; text?: string }> | null;
  role?: string;
}

interface OpenAiStreamChunk {
  choices?: {
    delta?: OpenAiDelta;
    finish_reason?: string | null;
  }[];
  usage?: unknown;
  error?: { message?: string; type?: string; code?: string | number };
}

interface OpenAiFullResponse {
  choices?: { message?: { content?: string | null } }[];
  usage?: unknown;
  error?: { message?: string };
}

function toOpenAiMessages(messages: ChatMessage[]): { role: string; content: OpenAiContent }[] {
  return messages.map((message) => {
    const images = message.images ?? [];
    if (images.length === 0) return { role: message.role, content: message.content };
    if (message.role !== 'user') {
      // Image inputs only make sense on user turns; keep the transcript valid.
      return {
        role: message.role,
        content: `${message.content}\n[${images.length} image(s) provided with the user message]`,
      };
    }
    const parts: Array<OpenAiTextPart | OpenAiImagePart> = [];
    if (message.content) parts.push({ type: 'text', text: message.content });
    for (const image of images) {
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${image.mimeType};base64,${image.data}` },
      });
    }
    return { role: 'user', content: parts };
  });
}

function deltaText(delta: OpenAiDelta | undefined): string {
  if (!delta || !delta.content) return '';
  if (typeof delta.content === 'string') return delta.content;
  if (Array.isArray(delta.content)) {
    return delta.content.map((part) => (typeof part.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

function parseFullOpenAiResponse(rawText: string, providerId: string, model: string): { text: string; usage?: { inputTokens?: number; outputTokens?: number } } {
  let payload: OpenAiFullResponse;
  try {
    payload = JSON.parse(rawText) as OpenAiFullResponse;
  } catch {
    throw new AiError('invalid', 'The provider returned a response that was not valid JSON.', { providerId, model });
  }
  if (payload.error) {
    throw new AiError('server', extractProviderMessage(rawText) ?? 'The provider returned an error.', { providerId, model });
  }
  const text = payload.choices?.[0]?.message?.content ?? '';
  if (!text) {
    throw new AiError('invalid', 'The model returned an empty response.', { providerId, model, retryable: false });
  }
  return { text, usage: mapUsage(payload.usage) };
}

function buildHeaders(provider: ProviderConfig, key: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  return withHeaders(headers, provider);
}

export function createOpenAICompatibleAdapter(resolveProvider?: ProviderResolver): ProviderAdapter {
  const adapter: ProviderAdapter = {
    id: 'openai-compatible',

    async *chat(req: ChatRequest, key: string): AsyncIterable<ChatChunk> {
      const provider = getProviderOrThrow(resolveProvider, req.providerId);
      const baseUrl = requireBaseUrl(provider);
      const body: Record<string, unknown> = {
        model: req.model,
        messages: toOpenAiMessages(req.messages),
        stream: true,
      };
      if (req.temperature !== undefined) body.temperature = req.temperature;
      if (req.maxTokens !== undefined) body.max_tokens = req.maxTokens;
      // JSON mode is requested explicitly; the schema itself is carried by the
      // prompt because support for `json_schema` is uneven across providers.
      if (req.json) body.response_format = { type: 'json_object' };

      const stream = await openSse({
        url: endpointUrl(baseUrl, '/chat/completions'),
        method: 'POST',
        headers: buildHeaders(provider, key),
        json: body,
        signal: req.signal,
        providerId: provider.id,
      });
      if (!stream.ok) throw statusError(provider, stream.status, stream.rawText, req.model);

      let usage: { inputTokens?: number; outputTokens?: number } | undefined;
      let sawPayload = false;

      for await (const event of stream.events) {
        const data = event.data.trim();
        if (!data) continue;
        if (data === '[DONE]') break;
        const parsed = parseSseDataJson<OpenAiStreamChunk>(event);
        if (!parsed) continue;
        sawPayload = true;
        if (parsed.error) {
          throw new AiError('server', extractProviderMessage(event.data) ?? 'The provider reported an error mid-stream.', {
            providerId: provider.id,
            model: req.model,
          });
        }
        const text = deltaText(parsed.choices?.[0]?.delta);
        if (text) yield { type: 'text', text };
        const chunkUsage = mapUsage(parsed.usage);
        if (chunkUsage) usage = { ...usage, ...chunkUsage };
      }

      // Buffered transport when the provider ignored streaming mode.
      if (!sawPayload && stream.rawText) {
        const full = parseFullOpenAiResponse(stream.rawText, provider.id, req.model);
        if (full.text) yield { type: 'text', text: full.text };
        usage = full.usage ?? usage;
      }

      yield { type: 'done', usage };
    },

    async listModels(provider: ProviderConfig, key: string): Promise<ModelInfo[]> {
      const baseUrl = requireBaseUrl(provider);
      const headers: Record<string, string> = {};
      if (key) headers.Authorization = `Bearer ${key}`;
      return fetchModelList(provider, endpointUrl(baseUrl, '/models'), withHeaders(headers, provider));
    },
  };

  adapter.testKey = (provider: ProviderConfig, key: string) => testKeyViaListModels(adapter, provider, key);
  return adapter;
}
