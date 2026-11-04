/**
 * Google Gemini adapter (generativelanguage v1beta).
 *
 * Uses `models/{model}:streamGenerateContent?alt=sse` with `alt=sse`, system
 * instructions, image/audio inline parts and `responseMimeType:
 * application/json` for structured planning. The key travels in the
 * `x-goog-api-key` header — never in the URL — so it cannot leak through logs
 * or error strings.
 */
import type { ChatChunk, ChatMessage, ChatRequest, ModelInfo, ProviderAdapter, ProviderConfig } from '../types';
import { AiError, extractProviderMessage } from '../errors';
import { httpRequest, openSse, parseSseDataJson } from '../http';
import { isFreeModelId } from '../catalog';
import { endpointUrl, getProviderOrThrow, mergeModelList, statusError, testKeyViaListModels, withHeaders, type ProviderResolver } from './util';

export const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiCandidate {
  content?: { parts?: GeminiPart[]; role?: string };
  finishReason?: string;
}

interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

interface GeminiChunk {
  candidates?: GeminiCandidate[];
  usageMetadata?: GeminiUsageMetadata;
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
  error?: { message?: string; status?: string; code?: number };
}

function stripModelPrefix(modelId: string): string {
  return modelId.trim().replace(/^models\//i, '');
}

function geminiBaseUrl(provider: ProviderConfig): string {
  return (provider.baseUrl || GEMINI_DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
}

function buildHeaders(provider: ProviderConfig, key: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers['x-goog-api-key'] = key;
  return withHeaders(headers, provider);
}

function buildBody(messages: ChatMessage[], req: ChatRequest): Record<string, unknown> {
  const systemTexts: string[] = [];
  const contents: GeminiContent[] = [];

  const append = (role: 'user' | 'model', parts: GeminiPart[]) => {
    if (parts.length === 0) return;
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts.push(...parts);
      return;
    }
    contents.push({ role, parts });
  };

  for (const message of messages) {
    if (message.role === 'system') {
      if (message.content.trim()) systemTexts.push(message.content.trim());
      continue;
    }
    const role: 'user' | 'model' = message.role === 'assistant' ? 'model' : 'user';
    const parts: GeminiPart[] = [];
    if (message.content) parts.push({ text: message.content });
    if (message.images && message.images.length > 0) {
      if (role === 'model') {
        parts.push({ text: `[${message.images.length} image(s) supplied with the user message]` });
      } else {
        for (const image of message.images) {
          parts.push({ inlineData: { mimeType: image.mimeType, data: image.data } });
        }
      }
    }
    append(role, parts);
  }

  if (contents.length === 0) append('user', [{ text: 'Continue.' }]);
  if (req.json) {
    systemTexts.push('Respond with a single valid JSON object only. No markdown fences, no commentary.');
  }

  const generationConfig: Record<string, unknown> = {};
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
  if (req.maxTokens !== undefined) generationConfig.maxOutputTokens = req.maxTokens;
  if (req.json) generationConfig.responseMimeType = 'application/json';

  const body: Record<string, unknown> = { contents };
  if (systemTexts.length > 0) body.systemInstruction = { parts: [{ text: systemTexts.join('\n\n') }] };
  if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;
  return body;
}

interface ParsedGeminiResponse {
  text: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  blockReason?: string;
}

function collectFromChunk(chunk: GeminiChunk, parsed: ParsedGeminiResponse): void {
  if (chunk.error) {
    throw new AiError('server', extractProviderMessage(JSON.stringify(chunk)) ?? 'Gemini returned an error.', {
      providerId: 'gemini',
    });
  }
  const candidate = chunk.candidates?.[0];
  for (const part of candidate?.content?.parts ?? []) {
    if (typeof part.text === 'string' && part.text.length > 0) parsed.text += part.text;
  }
  if (chunk.usageMetadata) {
    const input = chunk.usageMetadata.promptTokenCount;
    const output = chunk.usageMetadata.candidatesTokenCount;
    if (typeof input === 'number' || typeof output === 'number') {
      parsed.usage = {
        ...(typeof input === 'number' ? { inputTokens: input } : {}),
        ...(typeof output === 'number' ? { outputTokens: output } : {}),
      };
    }
  }
  const blockReason = chunk.promptFeedback?.blockReason;
  if (blockReason) parsed.blockReason = blockReason;
  if (!candidate?.content && candidate?.finishReason && candidate.finishReason !== 'STOP') {
    parsed.blockReason = parsed.blockReason ?? candidate.finishReason;
  }
}

/** Gemini sometimes answers a streaming request with one JSON body or an array of chunks. */
function parseFullBody(rawText: string, providerId: string, model: string): ParsedGeminiResponse {
  const trimmed = rawText.trim();
  const parsed: ParsedGeminiResponse = { text: '' };
  try {
    if (trimmed.startsWith('[')) {
      const chunks = JSON.parse(trimmed) as GeminiChunk[];
      for (const chunk of chunks) collectFromChunk(chunk, parsed);
    } else {
      collectFromChunk(JSON.parse(trimmed) as GeminiChunk, parsed);
    }
  } catch (error) {
    if (error instanceof AiError) throw error;
    throw new AiError('invalid', 'Gemini returned a response that was not valid JSON.', { providerId, model });
  }
  return parsed;
}

function emptyResponseError(providerId: string, model: string, parsed: ParsedGeminiResponse): AiError {
  if (parsed.blockReason) {
    return new AiError('invalid', `Gemini blocked this request (${parsed.blockReason}). Try a different prompt or media.`, {
      providerId,
      model,
    });
  }
  return new AiError('invalid', 'Gemini returned an empty response.', { providerId, model });
}

export function createGeminiAdapter(resolveProvider?: ProviderResolver): ProviderAdapter {
  const adapter: ProviderAdapter = {
    id: 'gemini',

    async *chat(req: ChatRequest, key: string): AsyncIterable<ChatChunk> {
      const provider = getProviderOrThrow(resolveProvider, req.providerId);
      const baseUrl = geminiBaseUrl(provider);
      const model = stripModelPrefix(req.model);
      if (!model) throw new AiError('config', 'Choose a Gemini model first.', { providerId: provider.id });
      const url = `${baseUrl}/models/${model}:streamGenerateContent?alt=sse`;

      const stream = await openSse({
        url,
        method: 'POST',
        headers: buildHeaders(provider, key),
        json: buildBody(req.messages, req),
        signal: req.signal,
        providerId: provider.id,
      });
      if (!stream.ok) {
        throw statusError(provider, stream.status, stream.rawText, model);
      }

      const parsed: ParsedGeminiResponse = { text: '' };
      let sawPayload = false;
      for await (const event of stream.events) {
        if (!event.data.trim()) continue;
        const chunk = parseSseDataJson<GeminiChunk>(event);
        if (!chunk) continue;
        sawPayload = true;
        const before = parsed.text.length;
        collectFromChunk(chunk, parsed);
        const delta = parsed.text.slice(before);
        if (delta) yield { type: 'text', text: delta };
      }

      if (!sawPayload && stream.rawText) {
        const full = parseFullBody(stream.rawText, provider.id, model);
        if (full.text) yield { type: 'text', text: full.text };
        parsed.text = full.text;
        parsed.usage = full.usage;
        parsed.blockReason = full.blockReason;
      }

      if (!parsed.text) throw emptyResponseError(provider.id, model, parsed);
      yield { type: 'done', usage: parsed.usage };
    },

    async listModels(provider: ProviderConfig, key: string): Promise<ModelInfo[]> {
      const baseUrl = geminiBaseUrl(provider);
      const response = await httpRequest({
        url: endpointUrl(baseUrl, '/models?pageSize=1000'),
        method: 'GET',
        headers: buildHeaders(provider, key),
        providerId: provider.id,
        timeoutMs: 30_000,
      });
      if (!response.ok) {
        throw new AiError('auth', extractProviderMessage(response.text) ?? `Gemini rejected the request (HTTP ${response.status}).`, {
          status: response.status,
          providerId: provider.id,
        });
      }
      let payload: { models?: { name?: string; displayName?: string; supportedGenerationMethods?: string[] }[] };
      try {
        payload = JSON.parse(response.text) as typeof payload;
      } catch {
        throw new AiError('invalid', 'Gemini returned an unreadable model list.', { providerId: provider.id });
      }
      const entries = (payload.models ?? []).filter((entry) => {
        const methods = entry.supportedGenerationMethods;
        if (!Array.isArray(methods) || methods.length === 0) return true;
        return methods.includes('generateContent');
      });
      const displayNames = new Map<string, string>();
      const ids: string[] = [];
      for (const entry of entries) {
        const name = entry.name?.replace(/^models\//, '') ?? '';
        if (!name) continue;
        ids.push(name);
        if (entry.displayName) displayNames.set(name, entry.displayName);
      }
      const merged = mergeModelList(provider, ids);
      return merged.map((model) => {
        const displayName = displayNames.get(model.id);
        if (!displayName) return model;
        return { ...model, label: displayName };
      });
    },
  };

  adapter.testKey = (provider: ProviderConfig, key: string) => testKeyViaListModels(adapter, provider, key);
  return adapter;
}

/** Gemini free-tier models are marked free in the catalog; helper for list refreshes. */
export function geminiModelIsFree(modelId: string): boolean {
  const id = modelId.toLowerCase();
  return isFreeModelId(id) || /gemini-2\.5-flash|gemini-2\.0-flash/.test(id);
}
