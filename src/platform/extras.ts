/**
 * Optional bridge surfaces that sit on top of the frozen `PlatformBridge` contract.
 *
 * These are deliberately OPTIONAL: `src/platform/types.ts` is Lead-owned and must not be
 * edited, so consumers (e.g. src/ai) duck-type them and fall back honestly when absent:
 *   - `httpSse`   -> live token streaming (Electron + web; buffered on Android)
 *   - `httpForm`  -> multipart upload (Electron + web; Gemini-style JSON on Android)
 *   - preferences -> small non-secret settings persistence (never keys)
 */
import type { HttpResponse, HttpRequestSpec } from './types';

export interface SseEvent {
  /** SSE `event:` field when the server sends one */
  event?: string;
  /** joined `data:` lines (never includes the leading "data: ") */
  data: string;
}

export interface SseResult {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  events: AsyncIterable<SseEvent>;
}

/** Multipart spec: `form` is a real DOM FormData built by the caller. */
export interface HttpFormSpec {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  form: FormData;
  signal?: AbortSignal;
}

export type SecretStorageKind = 'os-encrypted' | 'app-preferences' | 'localstorage-dev-only';

/** Extra runtime facts for honest capability labels in the UI. */
export interface PlatformCapabilities {
  shell: 'electron' | 'capacitor' | 'web';
  isDesktop: boolean;
  isMobile: boolean;
  webCodecs: boolean;
  canPickMedia: boolean;
  canSaveFiles: boolean;
  canRevealFiles: boolean;
  /** true when httpSse is available on this shell */
  httpStreaming: boolean;
  /** true when multipart (httpForm) is available on this shell */
  httpMultipart: boolean;
  secretStorage: SecretStorageKind;
  mediaProtocol: 'mitti-media' | 'capacitor-file' | 'blob-url';
  /** set when the OS is outside the shipped targets (e.g. macOS dev machine) */
  unsupportedPlatform?: string;
}

export interface PlatformExtras {
  /** Raw OS string behind info.os (e.g. 'darwin' on an unsupported dev machine). */
  readonly rawPlatform?: string;
  /**
   * Crash-safe autosave directory exposed by the desktop shell (Electron only).
   * `null`/absent on web and mobile; src/core/persist.ts falls back to localStorage.
   */
  readonly autosaveDir?: string | null;
  /** True when running from a packaged desktop build (Electron only). */
  readonly isPackaged?: boolean;
  /** SSE streaming; when present, prefer it over buffered http() for chat */
  httpSse?(spec: HttpRequestSpec): Promise<SseResult>;
  /** multipart POST (OpenAI/Groq Whisper transcription) */
  httpForm?(spec: HttpFormSpec): Promise<HttpResponse>;
  /** small non-secret preferences; keys must never be stored here */
  getPreference?(key: string): Promise<string | null>;
  setPreference?(key: string, value: string): Promise<void>;
  /** menu / app-level events from the shell (Electron menu actions) */
  onMenuAction?(handler: (action: string) => void): () => void;
}

/** The bridge the app uses: the frozen contract plus optional extras. */
export type AppPlatform = import('./types').PlatformBridge & PlatformExtras;
