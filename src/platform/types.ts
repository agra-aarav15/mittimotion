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

// ---------------------------------------------------------------------------
// Optional media tools: FFmpeg / ffprobe / yt-dlp
//
// These binaries are never bundled. The desktop bridge detects what is installed,
// probes what it can actually do, and reports honest three-state capabilities:
// `available`, `missing` or `unknown`. `unknown` must never be read as `missing`:
// a feature is only hidden from the UI when the probe proved it absent.
// ---------------------------------------------------------------------------

export type MediaToolId = 'ffmpeg' | 'ffprobe' | 'yt-dlp';
export type MediaToolState = 'available' | 'missing' | 'unknown';
export type MediaToolOrigin = 'bundled' | 'configured' | 'path';

/** One resolved binary. `path` is absolute; `version` is the first version token. */
export interface MediaToolBinary {
  id: MediaToolId;
  state: MediaToolState;
  path: string | null;
  origin: MediaToolOrigin | null;
  version: string | null;
  /** Why a configured path was rejected, or why a version check failed. */
  note?: string;
}

/**
 * Capability features the export builders depend on. Encoder families are
 * grouped exactly as the FFmpeg `-encoders` list spells them.
 */
export interface MediaToolFeatures {
  libx264: MediaToolState;
  libx265: MediaToolState;
  libsvtav1: MediaToolState;
  nvenc: MediaToolState;
  qsv: MediaToolState;
  videotoolbox: MediaToolState;
  subtitles: MediaToolState;
  loudnorm: MediaToolState;
  xfade: MediaToolState;
  zscale: MediaToolState;
}

export type MediaToolFeature = keyof MediaToolFeatures;

/** Which concrete encoder/filter names proved a grouped feature. */
export type MediaToolFeatureMembers = Partial<Record<MediaToolFeature, string[]>>;

export interface MediaToolsProbe {
  /** Epoch ms of this probe (cached results are reused for a few minutes). */
  checkedAt: number;
  ffmpeg: MediaToolBinary;
  ffprobe: MediaToolBinary;
  ytDlp: MediaToolBinary;
  features: MediaToolFeatures;
  featureMembers: MediaToolFeatureMembers;
  /** Plain-language next step; empty when the required tools are usable. */
  hint: string;
}

export interface MediaToolRunRequest {
  /** Tool id, mapped to a resolved binary inside the main process. Never a path. */
  tool: MediaToolId;
  /** Complete argument vector. The bridge never runs a shell, so each item is one argv token. */
  args: string[];
  /** Correlates progress events and cancel requests. */
  jobId?: string;
  /** Absolute output file the job is expected to produce (informational). */
  expectedOutput?: string;
  /** Probed media duration used to turn FFmpeg's out_time into a percentage. */
  durationSec?: number | null;
  /** milliseconds; defaults to 2 hours, hard max 4 hours */
  timeoutMs?: number;
}

export interface MediaToolProgress {
  jobId: string;
  /** 0..1, or null when the job carries no duration to divide by. */
  fraction: number | null;
  /** 0..100, or null alongside a null fraction. */
  percent: number | null;
  outTimeSec: number | null;
  speed: number | null;
  frame: number | null;
  fps: number | null;
  at: number;
}

export interface MediaToolRunResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
  durationMs: number;
}

/** Optional on PlatformBridge. Absent/false => this platform cannot run media binaries. */
export interface MediaToolsCapability {
  canUseMediaTools: boolean;
  /** plain-language reason when canUseMediaTools is false */
  reason?: string;
  /** Fast check: resolves binaries and reuses a cached capability probe when fresh. */
  status(): Promise<MediaToolsProbe>;
  /** Runs the version/encoder/filter probes (cached for a few minutes). */
  probe(): Promise<MediaToolsProbe>;
  run(
    request: MediaToolRunRequest,
    onProgress?: (progress: MediaToolProgress) => void,
  ): Promise<MediaToolRunResult>;
  /** Kill a running job's process tree; false when the id is unknown. */
  cancel(jobId: string): Promise<boolean>;
  /** Subscribe to progress for one job id; returns an unsubscribe function. */
  onProgress(jobId: string, handler: (progress: MediaToolProgress) => void): () => void;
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

  // ---- optional media binaries (desktop only; absent elsewhere)
  mediaTools?: MediaToolsCapability;

  // ---- misc
  revealFile(path: string): Promise<void>;
  setDirty?(dirty: boolean): void;
}

/** Shown by every bridge that cannot spawn processes. */
export const CLI_UNAVAILABLE_REASON =
  'CLI providers need the desktop build — a browser tab cannot run local commands.';

/** Shown by every bridge that cannot run FFmpeg or yt-dlp. */
export const MEDIA_TOOLS_UNAVAILABLE_REASON =
  'FFmpeg and URL import need the desktop build — a browser tab or Android app cannot run local media binaries.';

declare global {
  interface Window {
    mitti?: {
      platform: string;
      version: string;
      invoke: (channel: string, payload?: unknown) => Promise<unknown>;
    };
  }
}
