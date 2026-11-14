/**
 * Access to the OS platform bridge for the AI layer.
 *
 * The real bridge (src/platform) is owned by platform-shell and is injected by
 * app composition with `setAiPlatform(platform)`. Until it exists (web dev,
 * unit tests) a small fetch/localStorage fallback keeps the AI layer usable.
 *
 * Secrets: only API keys are ever stored here, under refs like
 * `mittimotion.ai.apiKey.<providerId>`. ProviderConfig stores the ref, never
 * the key. With the bridge the key lives in the OS secret store (Electron
 * safeStorage, Android EncryptedSharedPreferences); the web fallback is
 * localStorage and is clearly labelled as development-only.
 */
import type { CliCapability, HttpRequestSpec, HttpResponse, PlatformBridge } from '../platform/types';
import { AiError, toAiError } from './errors';

/** One SSE event as decoded by a streaming-capable bridge. */
export interface AiPlatformStreamEvent {
  event?: string;
  data: string;
}

/**
 * Optional, duck-typed extension a bridge may implement so AI chat can stream
 * in the desktop/mobile shells (the base PlatformBridge.http() returns the
 * whole response at once). Checked for at runtime; not part of the contract.
 */
export interface AiPlatformStreamResponse {
  status: number;
  /** bridges may or may not repeat the status check; derived from status when absent */
  ok?: boolean;
  headers: Record<string, string>;
  events: AsyncIterable<AiPlatformStreamEvent>;
}

/** Optional, duck-typed multipart upload support (STT endpoints need it). */
export interface AiPlatformFormPart {
  name: string;
  /** plain text field */
  value?: string;
  /** binary part */
  bytes?: ArrayBuffer;
  mime?: string;
  filename?: string;
}

export interface AiPlatformFormRequest {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  form: AiPlatformFormPart[];
  signal?: AbortSignal;
}

/**
 * The slice of PlatformBridge the AI layer depends on, plus optional extras.
 * PlatformBridge is structurally assignable to this, so app composition can
 * simply call `setAiPlatform(platform)`.
 */
export interface AiPlatform {
  info?: { os?: string; isDesktop?: boolean; isMobile?: boolean };
  http(request: HttpRequestSpec): Promise<HttpResponse>;
  getSecret(ref: string): Promise<string | null>;
  setSecret(ref: string, value: string): Promise<void>;
  deleteSecret(ref: string): Promise<void>;
  /** optional preference store; falls back to localStorage */
  getPreference?(key: string): Promise<string | null>;
  setPreference?(key: string, value: string): Promise<void>;
  /** optional live streaming support */
  httpSse?(request: HttpRequestSpec): Promise<AiPlatformStreamResponse>;
  /** optional multipart upload support */
  httpForm?(request: AiPlatformFormRequest): Promise<HttpResponse>;
  /** optional local CLI execution (desktop builds only) */
  cli?: CliCapability;
}

export type AiPlatformSource = 'bridge' | 'web-fallback';

/** localStorage key prefix for the web-dev fallback secret store. */
const DEV_SECRET_PREFIX = 'mittimotion.ai.dev.secret.';
const PREFERENCE_PREFIX = 'mittimotion.ai.prefs.';
const DEV_SECRET_WARNING =
  'Development fallback: API keys are kept in browser localStorage on this platform. ' +
  'Install the desktop or Android build for OS-level secret storage.';

let injected: AiPlatform | null = null;

/** Called once by app composition with the real platform bridge. */
export function setAiPlatform(platform: AiPlatform | null): void {
  injected = platform;
}

/**
 * The shape `src/platform`'s bridge actually has. Declared here (structurally)
 * so the AI layer never imports the concrete bridge classes and stays testable.
 * The one real difference from `AiPlatform` is multipart: the bridge takes a
 * DOM `FormData`, the AI layer describes parts. {@link toAiPlatform} bridges it.
 */
export interface BridgeLike {
  info?: { os?: string; isDesktop?: boolean; isMobile?: boolean };
  http(request: HttpRequestSpec): Promise<HttpResponse>;
  getSecret(ref: string): Promise<string | null>;
  setSecret(ref: string, value: string): Promise<void>;
  deleteSecret(ref: string): Promise<void>;
  cli?: CliCapability;
  getPreference?(key: string): Promise<string | null>;
  setPreference?(key: string, value: string): Promise<void>;
  httpSse?(request: HttpRequestSpec): Promise<{
    status: number;
    ok?: boolean;
    headers: Record<string, string>;
    events: AsyncIterable<{ event?: string; data: string }>;
  }>;
  httpForm?(spec: {
    url: string;
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    form: FormData;
    signal?: AbortSignal;
  }): Promise<HttpResponse>;
}

/** Build one multipart body from the AI layer's part descriptions. */
function partsToFormData(parts: AiPlatformFormPart[]): FormData {
  const form = new FormData();
  for (const part of parts) {
    if (part.bytes) {
      form.append(
        part.name,
        new Blob([part.bytes], { type: part.mime ?? 'application/octet-stream' }),
        part.filename ?? part.name,
      );
    } else {
      form.append(part.name, part.value ?? '');
    }
  }
  return form;
}

/**
 * Adapt the OS bridge to the AI layer's slice of it. Use this in app bootstrap:
 * `setAiPlatform(toAiPlatform(platform))`.
 */
export function toAiPlatform(bridge: BridgeLike): AiPlatform {
  const adapted: AiPlatform = {
    ...(bridge.info ? { info: bridge.info } : {}),
    http: (request) => bridge.http(request),
    getSecret: (ref) => bridge.getSecret(ref),
    setSecret: (ref, value) => bridge.setSecret(ref, value),
    deleteSecret: (ref) => bridge.deleteSecret(ref),
  };
  if (bridge.cli) adapted.cli = bridge.cli;
  if (bridge.getPreference) adapted.getPreference = (key) => bridge.getPreference!(key);
  if (bridge.setPreference) adapted.setPreference = (key, value) => bridge.setPreference!(key, value);
  if (bridge.httpSse) adapted.httpSse = (request) => bridge.httpSse!(request);
  if (bridge.httpForm) {
    adapted.httpForm = (request) =>
      bridge.httpForm!({
        url: request.url,
        method: request.method,
        headers: request.headers,
        form: partsToFormData(request.form),
        ...(request.signal ? { signal: request.signal } : {}),
      });
  }
  return adapted;
}

export function getAiPlatformSource(): AiPlatformSource {
  return injected ? 'bridge' : 'web-fallback';
}

/** True when the OS bridge is in use (keys therefore in OS secret storage). */
export function hasAiPlatformBridge(): boolean {
  return injected !== null;
}

/** The active platform: the injected bridge, or the web-dev fallback. */
export function getAiPlatform(): AiPlatform {
  return injected ?? webFallback;
}

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

const memorySecrets = new Map<string, string>();
const memoryPreferences = new Map<string, string>();

/**
 * Minimal fetch/localStorage implementation used only when no bridge has been
 * injected (browser dev server, unit tests). Honest about its limits: keys are
 * not encrypted here, and cross-origin provider calls are subject to browser
 * CORS rules.
 */
function createWebFallback(): AiPlatform {
  return {
    info: { os: 'web', isDesktop: false, isMobile: false },
    http: async (request: HttpRequestSpec): Promise<HttpResponse> => {
      try {
        const response = await fetch(request.url, {
          method: request.method,
          headers: request.headers,
          body: request.json === undefined ? undefined : JSON.stringify(request.json),
          signal: request.signal,
        });
        const text = await response.text();
        const headers: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          headers[key] = value;
        });
        return { status: response.status, ok: response.ok, headers, text };
      } catch (error) {
        throw toAiError(error, 'network', { detail: 'web fetch failed' });
      }
    },
    getSecret: async (ref: string): Promise<string | null> => {
      const ls = storage();
      if (!ls) return memorySecrets.get(ref) ?? null;
      try {
        return ls.getItem(DEV_SECRET_PREFIX + ref);
      } catch {
        return memorySecrets.get(ref) ?? null;
      }
    },
    setSecret: async (ref: string, value: string): Promise<void> => {
      const ls = storage();
      if (!ls) {
        memorySecrets.set(ref, value);
        return;
      }
      try {
        ls.setItem(DEV_SECRET_PREFIX + ref, value);
      } catch (error) {
        throw new AiError('config', 'Could not save the API key in this browser.', {
          detail: error instanceof Error ? error.message : undefined,
        });
      }
    },
    deleteSecret: async (ref: string): Promise<void> => {
      memorySecrets.delete(ref);
      const ls = storage();
      if (!ls) return;
      try {
        ls.removeItem(DEV_SECRET_PREFIX + ref);
      } catch {
        /* nothing sensible to do */
      }
    },
    getPreference: async (key: string): Promise<string | null> => {
      const ls = storage();
      if (!ls) return memoryPreferences.get(key) ?? null;
      try {
        return ls.getItem(PREFERENCE_PREFIX + key);
      } catch {
        return memoryPreferences.get(key) ?? null;
      }
    },
    setPreference: async (key: string, value: string): Promise<void> => {
      const ls = storage();
      if (!ls) {
        memoryPreferences.set(key, value);
        return;
      }
      try {
        ls.setItem(PREFERENCE_PREFIX + key, value);
      } catch {
        memoryPreferences.set(key, value);
      }
    },
    httpForm: async (request: AiPlatformFormRequest): Promise<HttpResponse> => {
      try {
        const form = new FormData();
        for (const part of request.form) {
          if (part.bytes) {
            form.append(part.name, new Blob([part.bytes], { type: part.mime ?? 'application/octet-stream' }), part.filename ?? part.name);
          } else {
            form.append(part.name, part.value ?? '');
          }
        }
        const response = await fetch(request.url, {
          method: request.method,
          headers: request.headers,
          body: form,
          signal: request.signal,
        });
        const text = await response.text();
        const headers: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          headers[key] = value;
        });
        return { status: response.status, ok: response.ok, headers, text };
      } catch (error) {
        throw toAiError(error, 'network', { detail: 'multipart upload failed' });
      }
    },
  };
}

const webFallback: AiPlatform = createWebFallback();

/** Human-readable storage description for the settings screen. */
export function describeKeyStorage(): { source: AiPlatformSource; label: string; warning?: string } {
  if (injected) {
    return { source: 'bridge', label: 'OS secret store' };
  }
  return { source: 'web-fallback', label: 'Browser development storage', warning: DEV_SECRET_WARNING };
}

export const KEY_STORAGE_DEV_WARNING = DEV_SECRET_WARNING;

/**
 * The active platform's local-CLI capability, or `null` when this runtime cannot
 * spawn processes (browser tab, Android). Never a stub: callers must show the
 * real reason from `cli.cliReason` instead of pretending a run happened.
 */
export function getCliCapability(): CliCapability | null {
  const cli = injected?.cli;
  if (!cli || !cli.canRunCli) return null;
  return cli;
}

/** Plain-language reason why CLIs are unavailable here (empty when they are). */
export function cliUnavailableReason(): string {
  const cli = injected?.cli;
  if (cli?.canRunCli) return '';
  return cli?.cliReason || 'CLI providers need the desktop build — a browser tab cannot run local commands.';
}

// ---- preference helpers ---------------------------------------------------

export async function readPreference(key: string): Promise<string | null> {
  const platform = getAiPlatform();
  if (platform.getPreference) {
    try {
      return await platform.getPreference(key);
    } catch {
      /* fall through to storage */
    }
  }
  const ls = storage();
  if (!ls) return memoryPreferences.get(key) ?? null;
  try {
    return ls.getItem(PREFERENCE_PREFIX + key);
  } catch {
    return memoryPreferences.get(key) ?? null;
  }
}

export async function writePreference(key: string, value: string): Promise<void> {
  const platform = getAiPlatform();
  if (platform.setPreference) {
    try {
      await platform.setPreference(key, value);
      return;
    } catch {
      /* fall through to storage */
    }
  }
  const ls = storage();
  if (!ls) {
    memoryPreferences.set(key, value);
    return;
  }
  try {
    ls.setItem(PREFERENCE_PREFIX + key, value);
  } catch {
    memoryPreferences.set(key, value);
  }
}

/** For tests: forget injected bridge and in-memory fallback state. */
export function resetAiPlatformForTests(): void {
  injected = null;
  memorySecrets.clear();
  memoryPreferences.clear();
  const ls = storage();
  if (ls) {
    try {
      const doomed: string[] = [];
      for (let i = 0; i < ls.length; i += 1) {
        const key = ls.key(i);
        if (key && (key.startsWith(DEV_SECRET_PREFIX) || key.startsWith(PREFERENCE_PREFIX))) doomed.push(key);
      }
      for (const key of doomed) ls.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

/** Convenience type guard for app composition. */
export function isPlatformBridgeLike(value: unknown): value is AiPlatform {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.http === 'function' &&
    typeof record.getSecret === 'function' &&
    typeof record.setSecret === 'function' &&
    typeof record.deleteSecret === 'function'
  );
}

export type { PlatformBridge };
