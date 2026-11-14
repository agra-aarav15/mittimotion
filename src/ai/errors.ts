/**
 * Typed AI errors. Every provider failure is classified so the UI can tell the
 * truth ("key rejected", "rate limited", "no connection") and the planner can
 * decide whether failover is worth trying.
 *
 * Key material must never appear in any message that leaves this layer. Every
 * detail string is passed through `redactSecrets` before it is attached.
 */

export type AiErrorKind =
  | 'auth' // missing / rejected key
  | 'invalid' // bad request, unknown model, unparseable output
  | 'rate-limit' // 429 / quota
  | 'network' // connection, DNS, CORS, timeout
  | 'server' // provider 5xx
  | 'aborted' // caller cancelled
  | 'unsupported' // feature not available through the current transport
  | 'config'; // nothing configured / invalid local config

const KIND_DEFAULT_MESSAGE: Record<AiErrorKind, string> = {
  auth: 'The provider rejected this API key.',
  invalid: 'The provider rejected the request.',
  'rate-limit': 'The provider is rate limiting requests. Try again shortly.',
  network: 'Could not reach the provider. Check the connection and base URL.',
  server: 'The provider had a server error. Try again in a moment.',
  aborted: 'Cancelled.',
  unsupported: 'This provider does not support that request here.',
  config: 'The AI provider is not configured yet.',
};

/** Kinds where moving to the next provider in the failover list can help. */
const RETRYABLE_KINDS: ReadonlySet<AiErrorKind> = new Set<AiErrorKind>([
  'rate-limit',
  'network',
  'server',
]);

export interface AiErrorOptions {
  status?: number;
  providerId?: string;
  model?: string;
  /** extra, already redacted, technical context (never a key) */
  detail?: string;
  retryable?: boolean;
  cause?: unknown;
}

export class AiError extends Error {
  readonly kind: AiErrorKind;
  readonly status?: number;
  readonly providerId?: string;
  readonly model?: string;
  readonly detail?: string;
  readonly retryable: boolean;

  constructor(kind: AiErrorKind, message?: string, options: AiErrorOptions = {}) {
    super(redactSecrets(message || KIND_DEFAULT_MESSAGE[kind]));
    this.name = 'AiError';
    this.kind = kind;
    this.status = options.status;
    this.providerId = options.providerId;
    this.model = options.model;
    this.detail = options.detail === undefined ? undefined : redactSecrets(truncate(options.detail, 600));
    this.retryable = options.retryable ?? RETRYABLE_KINDS.has(kind);
    if (options.cause !== undefined) {
      // Not passed to the Error constructor: `cause` is ES2022 and typed as
      // unknown, but keeping it explicit here avoids accidental logging paths.
      Object.defineProperty(this, 'cause', { value: options.cause, enumerable: false, writable: false });
    }
  }

  /** Plain sentence safe to show a user. Never contains key material. */
  get userMessage(): string {
    return this.message;
  }
}

export function isAiError(value: unknown): value is AiError {
  return value instanceof AiError;
}

/** Wrap any thrown value in an AiError without leaking secrets. */
export function toAiError(value: unknown, fallback: AiErrorKind = 'network', options: AiErrorOptions = {}): AiError {
  if (isAiError(value)) return value;
  // AbortError from fetch / DOMException from an aborted request.
  if (isAbortLike(value)) return new AiError('aborted', undefined, options);
  const message = value instanceof Error ? value.message : typeof value === 'string' ? value : 'Unknown provider error';
  return new AiError(fallback, message || undefined, options);
}

export function isAbortLike(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const name = (value as { name?: unknown }).name;
  const code = (value as { code?: unknown }).code;
  const message = (value as { message?: unknown }).message;
  return (
    name === 'AbortError' ||
    code === 20 || // DOMException.ABORT_ERR
    (typeof message === 'string' && /aborted|abort/i.test(message) && (name === 'AbortError' || name === 'DOMException'))
  );
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AiError('aborted');
}

/**
 * Bodies that mean "the key itself was rejected" even when the provider answers
 * with HTTP 400. Google Gemini uses `400 INVALID_ARGUMENT` (or the literal
 * `API_KEY_INVALID`) for a bad key, where OpenAI-compatible providers use 401.
 *
 * Detection normalizes underscores/hyphens/whitespace to spaces first, so
 * `API_KEY_INVALID`, `API_KEY_NOT_VALID` and "API key not valid." all match. The
 * last rule is deliberately bounded: "api key" must be followed by a rejection
 * word within a short window, so a generic 400 ("Invalid JSON payload received")
 * is never misread as an auth failure.
 */
const KEY_REJECTION_PHRASES: readonly string[] = [
  'api key invalid',
  'api key not valid',
  'invalid api key',
];

/** True when a provider body reports that the API key itself was rejected. */
function isKeyRejectionBody(body: string | undefined): boolean {
  if (!body) return false;
  const normalized = body.toLowerCase().replace(/[_\s-]+/g, ' ');
  if (KEY_REJECTION_PHRASES.some((phrase) => normalized.includes(phrase))) return true;
  return /\bapi key\b[^.]{0,48}\b(invalid|not valid|expired|revoked|rejected|deactivated|disabled)\b/.test(
    normalized,
  );
}

/**
 * Map an HTTP status to the error kind the UI cares about.
 *
 * `body` is optional and only consulted for HTTP 400: Gemini reports an invalid
 * key as `400 INVALID_ARGUMENT` rather than 401, and the UI must still fall back
 * to the offline Film Grammar plan instead of dead-ending on an error box. Every
 * other status keeps its existing classification, and single-argument callers
 * behave exactly as before.
 */
export function classifyHttpStatus(status: number, body?: string): AiErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate-limit';
  if (status >= 500) return 'server';
  if (status === 408) return 'network';
  if (status === 400 && isKeyRejectionBody(body)) return 'auth';
  return 'invalid';
}

/**
 * Build an AiError from a provider HTTP failure. `body` is the provider's
 * response text; it may echo request headers in rare cases, so it is always
 * redacted and truncated. The body also decides whether an HTTP 400 is really a
 * rejected-key response (see {@link classifyHttpStatus}).
 */
export function httpStatusError(
  status: number,
  providerId: string,
  body: string | undefined,
  options: { model?: string; hint?: string } = {},
): AiError {
  const kind = classifyHttpStatus(status, body);
  const clean = redactSecrets(truncate(extractProviderMessage(body) ?? '', 400));
  const base = options.hint || KIND_DEFAULT_MESSAGE[kind];
  const statusNote = status ? ` (HTTP ${status})` : '';
  const message = clean ? `${base}${statusNote}: ${clean}` : `${base}${statusNote}`;
  return new AiError(kind, message, { status, providerId, model: options.model, detail: clean });
}

/**
 * Pull the human-readable message out of the common provider error envelopes:
 * OpenAI `{error:{message}}`, Anthropic `{error:{message}}`, Gemini
 * `{error:{message}}`, and OpenRouter variants. Falls back to raw text.
 */
export function extractProviderMessage(body: string | undefined): string | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      // OpenAI / Gemini / Anthropic shape
      const error = record.error;
      if (typeof error === 'string') return error;
      if (error && typeof error === 'object') {
        const message = (error as Record<string, unknown>).message;
        if (typeof message === 'string') return message;
      }
      // OpenRouter sometimes returns {message}
      if (typeof record.message === 'string') return record.message;
      // OpenAI streaming error event
      const data = record.data;
      if (data && typeof data === 'object') {
        const inner = (data as Record<string, unknown>).error;
        if (inner && typeof inner === 'object') {
          const message = (inner as Record<string, unknown>).message;
          if (typeof message === 'string') return message;
        }
      }
    }
  } catch {
    /* not JSON — fall through to the raw text */
  }
  return trimmed;
}

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g, // Anthropic
  /\bsk-[A-Za-z0-9_-]{12,}/g, // OpenAI / compatible
  /\bgsk_[A-Za-z0-9_-]{8,}/g, // Groq
  /\bAIza[0-9A-Za-z_-]{16,}/g, // Google API keys
  /\bxox[baprs]-[A-Za-z0-9-]{8,}/g, // Slack-style (defensive)
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /(["']?(?:api[_-]?key|apiKey|access[_-]?token|authorization)["']?\s*[:=]\s*["']?)([^"',\s}]{8,})/gi,
];

/**
 * Strip anything that looks like an API key from text before it is stored,
 * shown, or thrown. This is the last line of defence around provider output.
 */
export function redactSecrets(text: string): string {
  if (!text) return text;
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: string) => {
      if (/^bearer/i.test(match)) return 'Bearer [redacted]';
      if (prefix) return `${prefix}[redacted]`;
      return '[redacted]';
    });
  }
  return out;
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

/** Reported to the planner/UI when every candidate provider failed. */
export class PlanFailedError extends AiError {
  readonly attempts: { providerId: string; model: string; error: AiError }[];
  /** per-provider issues collected on the way (missing keys, repairs, ...) */
  readonly warnings: string[];

  constructor(attempts: { providerId: string; model: string; error: AiError }[], warnings: string[] = []) {
    const first = attempts[0]?.error;
    const summary = attempts.length
      ? attempts.map((a) => `${a.providerId}: ${a.error.kind}`).join(', ')
      : 'no providers configured';
    super(first?.kind ?? 'config', `Could not get an edit plan — ${summary}.`, {
      providerId: first?.providerId,
      retryable: attempts.some((a) => a.error.retryable),
    });
    this.name = 'PlanFailedError';
    this.attempts = attempts;
    this.warnings = warnings;
  }
}
