/**
 * Platform bridge contract: the only place the app talks to the OS.
 * Implemented by src/platform/{electron,capacitor,web}.ts (platform-shell owns).
 */
export type PlatformOS = 'windows' | 'linux' | 'android' | 'web';

export interface PlatformInfo {
  os: PlatformOS;
  isDesktop: boolean;
  isMobile: boolean;
  appVersion: string;
  /** WebCodecs available for export in this runtime */
  webCodecs: boolean;
}

export interface PickedFile {
  /** opaque handle: absolute path on desktop, app-storage key on android, object URL on web */
  handle: string;
  name: string;
  size: number;
  mime: string;
  /** true when the file lives in the app sandbox (android) */
  local?: boolean;
}

export interface Filter {
  name: string;
  extensions: string[];
}

export interface HttpRequestSpec {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  json?: unknown;
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  text: string;
}

/**
 * One invocation of a local CLI as an AI provider (see docs/BRIEF-2026.md §2D).
 * Frozen shape — the AI layer's `cli` adapter and the Electron bridge both
 * depend on it, so change it only in one place, deliberately.
 */
export interface CliRunRequest {
  /** executable only, e.g. "claude", "gemini", "ollama". No shell syntax. */
  command: string;
  /** argument vector. May contain the literal token "{prompt}". */
  args: string[];
  /** how the prompt reaches the process */
  promptMode: 'stdin' | 'arg';
  /** the prompt text itself */
  prompt: string;
  /** working directory; defaults to the app's cwd */
  cwd?: string;
  /** milliseconds; defaults to 120_000, hard max 600_000 */
  timeoutMs?: number;
  /** cancels the run; the Electron bridge strips it before IPC (not cloneable) */
  signal?: AbortSignal;
  /** renderer-supplied id so the shell can terminate the spawned process on abort */
  runId?: string;
}

export interface CliRunResult {
  ok: boolean;
  /** exit code, or null when killed/timed out */
  code: number | null;
  stdout: string;
  stderr: string;
  /** true when the timeout or an abort killed it */
  timedOut: boolean;
  /** wall clock milliseconds */
  durationMs: number;
}

/** Optional on PlatformBridge. Absent/false => this platform cannot run CLIs. */
export interface CliCapability {
  canRunCli: boolean;
  /** plain-language reason when canRunCli is false */
  cliReason?: string;
  runCli(request: CliRunRequest): Promise<CliRunResult>;
  /** run a harmless version probe to prove the CLI exists */
  pingCli(command: string, pingArgs?: string[]): Promise<CliRunResult>;
}

export interface PlatformBridge {
  info: PlatformInfo;

  // ---- media import (video/audio/images)
  pickMediaFiles(filters?: Filter[]): Promise<PickedFile[]>;
  /** open a read stream URL for <video>/<audio>/decode */
  mediaUrl(handle: string): string;
  /** read whole file bytes (small assets, images) */
  readBytes(handle: string): Promise<ArrayBuffer>;

  // ---- project files
  pickSavePath(defaultName: string): Promise<string | null>;
  pickOpenPath(filters?: Filter[]): Promise<string | null>;
  writeTextFile(path: string, text: string): Promise<void>;
  readTextFile(path: string): Promise<string>;

  // ---- export
  saveExport(defaultName: string, blob: Blob): Promise<string | null>;

  // ---- secrets (API keys)
  getSecret(ref: string): Promise<string | null>;
  setSecret(ref: string, value: string): Promise<void>;
  deleteSecret(ref: string): Promise<void>;

  // ---- network (CORS-free AI calls)
  http(request: HttpRequestSpec): Promise<HttpResponse>;

  // ---- local AI CLIs (desktop only; absent elsewhere)
  cli?: CliCapability;

  // ---- misc
  revealFile(path: string): Promise<void>;
  setDirty?(dirty: boolean): void;
}

/** Shown by every bridge that cannot spawn processes. */
export const CLI_UNAVAILABLE_REASON =
  'CLI providers need the desktop build — a browser tab cannot run local commands.';

declare global {
  interface Window {
    mitti?: {
      platform: string;
      version: string;
      invoke: (channel: string, payload?: unknown) => Promise<unknown>;
    };
  }
}
