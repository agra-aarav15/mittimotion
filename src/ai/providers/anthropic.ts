/**
 * Anthropic adapter (Messages API v1).
 *
 * `POST {baseUrl}/messages` with SSE streaming. Anthropic requires `max_tokens`,
 * takes the system prompt as a top-level `system` string, and has no native
 * JSON mode — JSON output is requested through the system prompt. The key goes
 * in the `x-api-key` header only.
 */
import type { ChatChunk, ChatMessage, ChatRequest, ModelInfo, ProviderAdapter, ProviderConfig } from '../types';
import { AiError, extractProviderMessage } from '../errors';
import { httpRequest, openSse, parseSseDataJson } from '../http';
import { inferModelCapabilities } from '../catalog';
import { endpointUrl, getProviderOrThrow, mergeModelList, testKeyViaListModels, withHeaders, type ProviderResolver } from './util';

export const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com/v1';
export const ANTHROPIC_VERSION = '2023-06-01';

interface AnthropicContentBlock {
  type: string;
  text?: string;
  source?: { type: 'base64'; media_type: string; data: string };
}

interface AnthropicResponse {
  content?: AnthropicContentBlock[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { type?: string; message?: string };
}

interface AnthropicStreamEvent {
  type?: string;
  message?: { usage?: { input_tokens?: number; output_tokens?: number } };
  usage?: { input_tokens?: number; output_tokens?: number };
  delta?: { type?: string; text?: string; stop_reason?: string };
  error?: { type?: string; message?: string };
}

function anthropicBaseUrl(provider: ProviderConfig): string {
  return (provider.baseUrl || ANTHROPIC_DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
}

function buildHeaders(provider: ProviderConfig, key: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': ANTHROPIC_VERSION,
    // Required only for direct browser fetch; ignored by the bridge path.
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  if (key) headers['x-api-key'] = key;
  return withHeaders(headers, provider);
}

interface AnthropicMessageBody {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

function buildBody(messages: ChatMessage[], req: ChatRequest): Record<string, unknown> {
  const systemTexts: string[] = [];
  const converted: AnthropicMessageBody[] = [];

  for (const message of messages) {
    if (message.role === 'system') {
      if (message.content.trim()) systemTexts.push(message.content.trim());
      continue;
    }
    const images = message.images ?? [];
    if (message.role === 'assistant') {
      converted.push({
        role: 'assistant',
        content:
          images.length > 0
            ? `${message.content}\n[${images.length} image(s) supplied with the user message]`
            : message.content,
      });
      continue;
    }
    if (images.length === 0) {
      converted.push({ role: 'user', content: message.content });
      continue;
    }
    const blocks: AnthropicContentBlock[] = [];
    if (message.content) blocks.push({ type: 'text', text: message.content });
    for (const image of images) {
      blocks.push({
        type: 'image',
        source: { type: 'base64', media_type: image.mimeType, data: image.data },
      });
    }
    converted.push({ role: 'user', content: blocks });
  }

  if (converted.length === 0) converted.push({ role: 'user', content: 'Continue.' });
  if (req.json) {
    systemTexts.push('Respond with a single valid JSON object only. No markdown fences, no commentary.');
  }

  const body: Record<string, unknown> = {
    model: req.model,
    // Required by the Messages API; our planner sets a sensible cap.
    max_tokens: req.maxTokens ?? 4_096,
    messages: converted,
    stream: true,
  };
  if (systemTexts.length > 0) body.system = systemTexts.join('\n\n');
  if (req.temperature !== undefined) body.temperature = req.temperature;
  return body;
}

function classifyAnthropicStreamError(type: string | undefined, message: string | undefined, providerId: string): AiError {
  const detail = message ?? 'Anthropic reported an error mid-stream.';
  if (type === 'rate_limit_error') return new AiError('rate-limit', detail, { providerId });
  if (type === 'authentication_error' || type === 'permission_error') return new AiError('auth', detail, { providerId });
  if (type === 'overloaded_error' || type === 'api_error') return new AiError('server', detail, { providerId });
  if (type === 'not_found_error') return new AiError('invalid', detail, { providerId });
  return new AiError('server', detail, { providerId });
}

function parseFullBody(rawText: string, providerId: string, model: string): { text: string; usage?: { inputTokens?: number; outputTokens?: number } } {
  let payload: AnthropicResponse;
  try {
    payload = JSON.parse(rawText) as AnthropicResponse;
  } catch {
    throw new AiError('invalid', 'Anthropic returned a response that was not valid JSON.', { providerId, model });
  }
  if (payload.error) {
    throw new AiError('server', payload.error.message ?? 'Anthropic returned an error.', { providerId, model });
  }
  const text = (payload.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text ?? '')
    .join('');
  return {
    text,
    usage: payload.usage
      ? {
          ...(typeof payload.usage.input_tokens === 'number' ? { inputTokens: payload.usage.input_tokens } : {}),
          ...(typeof payload.usage.output_tokens === 'number' ? { outputTokens: payload.usage.output_tokens } : {}),
        }
      : undefined,
  };
}

export function createAnthropicAdapter(resolveProvider?: ProviderResolver): ProviderAdapter {
  const adapter: ProviderAdapter = {
    id: 'anthropic',

    async *chat(req: ChatRequest, key: string): AsyncIterable<ChatChunk> {
      const provider = getProviderOrThrow(resolveProvider, req.providerId);
      const baseUrl = anthropicBaseUrl(provider);
      const stream = await openSse({
        url: endpointUrl(baseUrl, '/messages'),
        method: 'POST',
        headers: buildHeaders(provider, key),
        json: buildBody(req.messages, req),
        signal: req.signal,
        providerId: provider.id,
      });
      if (!stream.ok) {
        const parsed = (() => {
          try {
            return JSON.parse(stream.rawText ?? '') as AnthropicResponse;
          } catch {
            return null;
          }
        })();
        const status = stream.status;
        const kind = status === 429 ? 'rate-limit' : status === 401 || status === 403 ? 'auth' : status >= 500 ? 'server' : 'invalid';
        throw new AiError(kind, parsed?.error?.message ?? extractProviderMessage(stream.rawText) ?? `Anthropic rejected the request (HTTP ${status}).`, {
          status,
          providerId: provider.id,
          model: req.model,
        });
      }

      let usage: { inputTokens?: number; outputTokens?: number } | undefined;
      let text = '';
      let sawPayload = false;

      for await (const event of stream.events) {
        const chunk = parseSseDataJson<AnthropicStreamEvent>(event);
        if (!chunk) continue;
        sawPayload = true;
        const type = chunk.type ?? event.event;
        if (type === 'error') {
          throw classifyAnthropicStreamError(chunk.error?.type, chunk.error?.message, provider.id);
        }
        if (type === 'message_start' && chunk.message?.usage) {
          usage = {
            ...usage,
            ...(typeof chunk.message.usage.input_tokens === 'number'
              ? { inputTokens: chunk.message.usage.input_tokens }
              : {}),
          };
        }
        if (type === 'content_block_delta' && chunk.delta?.type === 'text_delta' && typeof chunk.delta.text === 'string') {
          text += chunk.delta.text;
          if (chunk.delta.text) yield { type: 'text', text: chunk.delta.text };
        }
        if (type === 'message_delta' && chunk.usage) {
          usage = {
            ...usage,
            ...(typeof chunk.usage.output_tokens === 'number' ? { outputTokens: chunk.usage.output_tokens } : {}),
          };
        }
      }

      if (!sawPayload && stream.rawText) {
        const full = parseFullBody(stream.rawText, provider.id, req.model);
        text = full.text;
        usage = full.usage ?? usage;
        if (full.text) yield { type: 'text', text: full.text };
      }

      if (!text) {
        throw new AiError('invalid', 'Anthropic returned an empty response.', { providerId: provider.id, model: req.model });
      }
      yield { type: 'done', usage };
    },

    async listModels(provider: ProviderConfig, key: string): Promise<ModelInfo[]> {
      const baseUrl = anthropicBaseUrl(provider);
      const headers: Record<string, string> = { 'anthropic-version': ANTHROPIC_VERSION };
      if (key) headers['x-api-key'] = key;
      const response = await httpRequest({
        url: endpointUrl(baseUrl, '/models?limit=1000'),
        method: 'GET',
        headers: withHeaders(headers, provider),
        providerId: provider.id,
        timeoutMs: 30_000,
      });
      if (!response.ok) {
        throw new AiError('auth', extractProviderMessage(response.text) ?? `Anthropic rejected the request (HTTP ${response.status}).`, {
          status: response.status,
          providerId: provider.id,
        });
      }
      let payload: { data?: { id?: string; display_name?: string }[] };
      try {
        payload = JSON.parse(response.text) as typeof payload;
      } catch {
        throw new AiError('invalid', 'Anthropic returned an unreadable model list.', { providerId: provider.id });
      }
      const displayNames = new Map<string, string>();
      const ids: string[] = [];
      for (const entry of payload.data ?? []) {
        if (typeof entry.id !== 'string' || !entry.id) continue;
        ids.push(entry.id);
        if (entry.display_name) displayNames.set(entry.id, entry.display_name);
      }
      return mergeModelList(provider, ids).map((model) => {
        const displayName = displayNames.get(model.id);
        return displayName ? { ...model, label: displayName } : model;
      });
    },
  };

  adapter.testKey = (provider: ProviderConfig, key: string) => testKeyViaListModels(adapter, provider, key);
  return adapter;
}
