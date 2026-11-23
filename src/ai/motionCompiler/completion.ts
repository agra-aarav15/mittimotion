/**
 * Provider-agnostic completion used by every compiler stage.
 *
 * The compiler never talks to a specific vendor: it asks this module for one
 * JSON-ish answer and this module routes the request through whatever the user
 * configured — DeepSeek / Gemini / OpenRouter / any OpenAI-compatible endpoint,
 * a local Ollama server, or a desktop CLI bridge (`claude`, `codex`, `gemini`,
 * `aider`, `llm`, `aichat`, custom). That is what makes the 4-stage compiler
 * "any model": the stages only care about the text that comes back.
 *
 * Routing is the same ranking the planner uses (`resolveTaskRouting(..., 'planner')`),
 * and a candidate without a usable credential is skipped rather than aborting
 * the whole run, so one unkeyed provider can never block a configured CLI.
 */
import { providerNeedsKey, resolveTaskRouting } from '../catalog';
import { AiError, isAbortLike, truncate } from '../errors';
import { getProviderKey } from '../keys';
import { getAdapter } from '../providers';
import { providerStore } from '../store';
import type { ChatChunk, ChatMessage, ProviderAdapter, ProviderConfig } from '../types';
import type { MotionCompletion, MotionCompletionRequest } from './types';

export interface AnyProviderCompletionOptions {
  /** Provider list; defaults to the app-wide store. */
  providers?: () => ProviderConfig[];
  getAdapter?: (id: ProviderConfig['adapter']) => ProviderAdapter;
  getKey?: (provider: ProviderConfig) => Promise<string | null>;
  /** Called with a "label · model" summary whenever a candidate answers. */
  onProvider?: (summary: string) => void;
}

function messageFor(error: unknown): string {
  if (error instanceof AiError) return error.userMessage;
  if (error instanceof Error) return truncate(error.message, 300);
  return truncate(String(error), 300);
}

/**
 * Build a completion that tries every configured provider in routing order.
 *
 * Failures are accumulated: the first candidate that answers wins, and only
 * when *every* candidate fails does the caller see an error — with each
 * provider's reason attached, so the UI can show something actionable.
 */
export function createAnyProviderCompletion(options: AnyProviderCompletionOptions = {}): MotionCompletion {
  const providersOf = options.providers ?? (() => providerStore.ordered());
  const adapterOf = options.getAdapter ?? getAdapter;
  const keyOf = options.getKey ?? getProviderKey;

  return async (request: MotionCompletionRequest): Promise<string> => {
    if (request.signal?.aborted) throw new AiError('aborted');
    const providers = providersOf();
    const candidates = resolveTaskRouting(providers, 'planner', {});
    if (candidates.length === 0) {
      throw new AiError('config', 'No AI provider is configured. Add one in Settings → AI Providers, or use the built-in starter reels.');
    }

    const messages: ChatMessage[] = [
      { role: 'system', content: request.system },
      { role: 'user', content: request.user },
    ];
    const failures: string[] = [];

    for (const candidate of candidates) {
      const provider = candidate.provider;
      const model = candidate.model;
      if (request.signal?.aborted) throw new AiError('aborted');

      let key: string | null = null;
      if (providerNeedsKey(provider)) {
        try {
          const stored = await keyOf(provider);
          key = stored?.trim() ? stored.trim() : null;
        } catch {
          key = null;
        }
        if (!key) {
          failures.push(`${provider.label}: no API key saved`);
          continue;
        }
      }

      try {
        const adapter = adapterOf(provider.adapter);
        let text = '';
        const stream = adapter.chat(
          {
            providerId: provider.id,
            model: model.id,
            messages,
            temperature: 0.4,
            maxTokens: request.maxTokens ?? 4_096,
            json: request.json !== false,
            signal: request.signal,
          },
          key ?? '',
        ) as AsyncIterable<ChatChunk>;

        for await (const chunk of stream) {
          if (chunk.type === 'text') {
            text += chunk.text;
          } else if (chunk.type === 'error') {
            throw new AiError(chunk.retryable ? 'server' : 'invalid', chunk.error, {
              providerId: provider.id,
              model: model.id,
            });
          }
        }

        if (!text.trim()) {
          failures.push(`${provider.label} (${model.id}): empty response`);
          continue;
        }
        options.onProvider?.(`${provider.label} · ${model.id}`);
        return text;
      } catch (error) {
        if (request.signal?.aborted || isAbortLike(error)) throw new AiError('aborted');
        failures.push(`${provider.label} (${model.id}): ${messageFor(error)}`);
      }
    }

    const detail = failures.slice(0, 4).join(' | ');
    throw new AiError(
      'server',
      `Every configured AI provider failed. ${detail || 'No provider could be reached.'}`,
      { detail },
    );
  };
}

/** Shared default instance used when the caller does not inject one. */
export const anyProviderCompletion: MotionCompletion = createAnyProviderCompletion();
