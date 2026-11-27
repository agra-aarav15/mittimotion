/**
 * Electron desktop bridge. Talks to the OS only through `window.mitti.invoke(...)`
 * (see electron/main.mjs + electron/preload.cjs). The contract is src/platform/types.ts;
 * this file adds optional streaming/multipart/preference extras from ./extras.ts.
 */
import type {
  CliCapability,
  CliRunRequest,
  CliRunResult,
  Filter,
  HttpResponse,
  HttpRequestSpec,
  MediaToolProgress,
  MediaToolsCapability,
  MediaToolsProbe,
  MediaToolRunRequest,
  MediaToolRunResult,
  PickedFile,
  PlatformInfo,
} from './types';
import type { AppPlatform, HttpFormSpec, SseEvent, SseResult } from './extras';
import type { ExportOutputOps } from '../export/ffmpegOutput';
import { detectWebCodecs, mapOs, unsupportedOs } from './detect';
import { createSseParser } from './sse';
import { APP_VERSION } from './version';

interface StreamMessage {
  id?: string;
  kind?: 'meta' | 'chunk' | 'error';
  status?: number;
  ok?: boolean;
  headers?: Record<string, string>;
  chunk?: string;
  error?: string;
}

interface ElectronMitti {
  platform: string;
  version: string;
  autosaveDir?: string;
  isPackaged?: boolean;
  invoke: (channel: string, payload?: unknown) => Promise<unknown>;
  invokeStream?: (
    channel: string,
    payload: unknown,
    onEvent: (message: StreamMessage) => void,
  ) => Promise<unknown>;
  on?: (channel: string, handler: (payload: unknown) => void) => () => void;
  /** Optional preload convenience surface; the generic invoke/on path still works. */
  mediaTools?: {
    status?: () => Promise<unknown>;
    probe?: () => Promise<unknown>;
    run?: (request: MediaToolRunRequest) => Promise<unknown>;
    cancel?: (jobId: string) => Promise<unknown>;
    onProgress?: (jobId: string, handler: (progress: MediaToolProgress) => void) => () => void;
  };
}

interface PlatformInfoPayload {
  platform: string;
  version: string;
  userData: string;
  autosaveDir: string;
  isPackaged: boolean;
}

interface FileStat {
  size: number;
  mime: string;
  name: string;
}

const MEDIA_EXTENSIONS = [
  'mp4',
  'm4v',
  'mov',
  'webm',
  'mkv',
  'mp3',
  'm4a',
  'aac',
  'wav',
  'ogg',
  'flac',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
];

const MEDIA_FILTER: Filter[] = [{ name: 'Media', extensions: MEDIA_EXTENSIONS }];
const PROJECT_FILTER: Filter[] = [{ name: 'MittiMotion project', extensions: ['json', 'mitti.json'] }];
const EXPORT_FILTER: Filter[] = [
  { name: 'MP4 video', extensions: ['mp4'] },
  { name: 'WebM video', extensions: ['webm'] },
  { name: 'M4A audio', extensions: ['m4a'] },
];

/** Native save dialogs default to the first filter, so surface the one matching the file. */
function orderedExportFilters(defaultName: string): Filter[] {
  const dot = defaultName.lastIndexOf('.');
  if (dot < 0) return EXPORT_FILTER;
  const ext = defaultName.slice(dot + 1).toLowerCase();
  if (ext !== 'mp4' && ext !== 'webm' && ext !== 'm4a') return EXPORT_FILTER;
  const matching = EXPORT_FILTER.filter((filter) => filter.extensions.includes(ext));
  if (matching.length === 0) return EXPORT_FILTER;
  return [...matching, ...EXPORT_FILTER.filter((filter) => !filter.extensions.includes(ext))];
}

const MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function mimeForName(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function basename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function asHttpResponse(raw: unknown): HttpResponse {
  if (!raw || typeof raw !== 'object') {
    return { status: 0, ok: false, headers: {}, text: 'bridge returned no response' };
  }
  const value = raw as Partial<HttpResponse> & { error?: unknown };
  const status = typeof value.status === 'number' ? value.status : 0;
  const errorText = typeof value.error === 'string' ? value.error : 'bridge request failed';
  return {
    status,
    ok: value.ok === true,
    headers: value.headers && typeof value.headers === 'object' ? value.headers : {},
    text: typeof value.text === 'string' ? value.text : status === 0 ? errorText : '',
  };
}

function escapeMultipartName(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r|\n/g, ' ');
}

export class ElectronPlatform implements AppPlatform {
  readonly rawPlatform: string;
  readonly info: PlatformInfo;
  /** Crash-safe autosave directory exposed by the main process (created on demand). */
  autosaveDir: string | null = null;
  /** True only in a packaged desktop build; refreshed from platform:info. */
  isPackaged = false;

  /**
   * Local CLI providers. The desktop shell is the only place that can spawn a
   * process, so this is the only bridge where `canRunCli` is true. All argument
   * validation, timeouts and output caps live in electron/main.mjs.
   */
  readonly cli: CliCapability = {
    canRunCli: true,
    runCli: (request: CliRunRequest) => {
      const runId = request.runId ?? `cli-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      if (request.signal?.aborted) {
        throw new DOMException('CLI run aborted', 'AbortError');
      }
      const onAbort = (): void => {
        void this.invoke('cli:abort', runId).catch(() => undefined);
      };
      request.signal?.addEventListener('abort', onAbort, { once: true });
      // AbortSignal is not structured-cloneable over Electron IPC, so it is stripped.
      return this.invoke<CliRunResult>('cli:run', { ...request, signal: undefined, runId }).finally(() => {
        request.signal?.removeEventListener('abort', onAbort);
      });
    },
    pingCli: (command: string, pingArgs?: string[]) =>
      this.invoke<CliRunResult>('cli:ping', { command, args: pingArgs ?? ['--version'] }),
  };

  /**
   * Optional FFmpeg / ffprobe / yt-dlp bridge. The binaries are detected at
   * runtime in electron/mediaTools.mjs; this class only forwards argv, progress
   * events and cancels. No executable path ever comes from the renderer.
   */
  readonly mediaTools: MediaToolsCapability;

  private readonly mitti: ElectronMitti;

  constructor() {
    const mitti = (window as unknown as { mitti?: ElectronMitti }).mitti;
    if (!mitti) throw new Error('ElectronPlatform constructed outside the Electron shell');
    this.mitti = mitti;
    this.rawPlatform = mitti.platform || 'win32';
    this.isPackaged = Boolean(mitti.isPackaged);
    this.autosaveDir = mitti.autosaveDir || null;
    this.info = {
      os: mapOs(this.rawPlatform),
      isDesktop: true,
      isMobile: false,
      appVersion: mitti.version || APP_VERSION,
      webCodecs: detectWebCodecs(),
    };
    this.mediaTools = this.createMediaToolsBridge();
    void this.refreshInfo();
  }

  /**
   * Wraps the narrow preload surface. Progress is delivered on a separate
   * renderer event channel and filtered by job id, so the final invoke result
   * stays structured-cloneable and cancel can be sent mid-run.
   */
  private createMediaToolsBridge(): MediaToolsCapability {
    const desktop = this.mitti.mediaTools;
    const subscribe = (
      jobId: string,
      handler: (progress: MediaToolProgress) => void,
    ): (() => void) => {
      if (typeof desktop?.onProgress === 'function') return desktop.onProgress(jobId, handler);
      if (typeof this.mitti.on !== 'function') return () => undefined;
      return this.mitti.on('mediaTools:progress', (payload) => {
        const progress = payload as MediaToolProgress | null;
        if (progress && typeof progress === 'object' && progress.jobId === jobId) handler(progress);
      });
    };
    return {
      canUseMediaTools: true,
      status: async () =>
        (desktop?.status ? await desktop.status() : await this.invoke('mediaTools:status')) as MediaToolsProbe,
      probe: async () =>
        (desktop?.probe ? await desktop.probe() : await this.invoke('mediaTools:probe')) as MediaToolsProbe,
      run: async (request: MediaToolRunRequest, onProgress?: (progress: MediaToolProgress) => void) => {
        const jobId = request.jobId ?? `media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const unsubscribe = onProgress ? subscribe(jobId, onProgress) : () => undefined;
        try {
          const payload = { ...request, jobId };
          const result = desktop?.run
            ? await desktop.run(payload)
            : await this.invoke('mediaTools:run', payload);
          return result as MediaToolRunResult;
        } finally {
          unsubscribe();
        }
      },
      cancel: async (jobId: string) => {
        const result = desktop?.cancel
          ? await desktop.cancel(jobId)
          : await this.invoke('mediaTools:cancel', jobId);
        return result === true;
      },
      onProgress: subscribe,
    };
  }

  private async refreshInfo(): Promise<void> {
    try {
      const payload = (await this.invoke('platform:info')) as PlatformInfoPayload;
      if (payload && typeof payload === 'object') {
        this.info.appVersion = payload.version || this.info.appVersion;
        this.info.os = mapOs(payload.platform);
        this.autosaveDir = payload.autosaveDir || null;
        this.isPackaged = Boolean(payload.isPackaged);
        if (unsupportedOs(payload.platform)) {
          // Desktop shell on an unshipped OS (e.g. macOS dev machine): label honestly.
          this.info.isDesktop = true;
        }
      }
    } catch {
      /* keep synchronous fallbacks */
    }
  }

  private invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
    return this.mitti.invoke(channel, payload) as Promise<T>;
  }

  private async statPath(filePath: string): Promise<FileStat> {
    try {
      const stat = await this.invoke<FileStat>('fs:stat', filePath);
      if (stat && typeof stat.size === 'number') return stat;
    } catch {
      /* fall through to name-based guesses */
    }
    return { size: 0, mime: mimeForName(filePath), name: basename(filePath) };
  }

  // ---- media import -------------------------------------------------------

  async pickMediaFiles(filters?: Filter[]): Promise<PickedFile[]> {
    const chosen = await this.invoke<string[]>('dialog:open-files', {
      filters: filters?.length ? filters : MEDIA_FILTER,
      multi: true,
    });
    if (!Array.isArray(chosen) || chosen.length === 0) return [];
    return Promise.all(
      chosen.map(async (filePath) => {
        const stat = await this.statPath(filePath);
        return {
          handle: filePath,
          name: stat.name || basename(filePath),
          size: stat.size,
          mime: stat.mime || mimeForName(filePath),
        } satisfies PickedFile;
      }),
    );
  }

  /**
   * Synchronous by contract: builds the custom-protocol URL directly. The query-param
   * form survives Chromium URL canonicalisation on every OS (see main.mjs handler).
   */
  mediaUrl(handle: string): string {
    return `mitti-media://file/?p=${encodeURIComponent(handle)}`;
  }

  async readBytes(handle: string): Promise<ArrayBuffer> {
    const raw = await this.invoke<ArrayBuffer | Uint8Array>('fs:read-binary', handle);
    if (raw instanceof ArrayBuffer) return raw;
    if (ArrayBuffer.isView(raw)) {
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
    }
    throw new Error('fs:read-binary returned an unexpected payload');
  }

  // ---- project files ------------------------------------------------------

  async pickSavePath(defaultName: string): Promise<string | null> {
    const chosen = await this.invoke<string | null>('dialog:save-path', {
      defaultName,
      filters: PROJECT_FILTER,
    });
    return chosen || null;
  }

  async pickOpenPath(filters?: Filter[]): Promise<string | null> {
    const chosen = await this.invoke<string | null>('dialog:open-path', {
      filters: filters?.length ? filters : PROJECT_FILTER,
    });
    return chosen || null;
  }

  async writeTextFile(filePath: string, text: string): Promise<void> {
    await this.invoke('fs:write-text', { path: filePath, text });
  }

  async readTextFile(filePath: string): Promise<string> {
    return this.invoke<string>('fs:read-text', filePath);
  }

  /**
   * Raw byte write to an app-authorized path (the FFmpeg export pass stages its
   * built-in render next to the destination). Returns false when the path was
   * never authorized, so callers can fall back instead of throwing.
   */
  async writeBinaryFile(filePath: string, bytes: ArrayBuffer): Promise<boolean> {
    try {
      await this.invoke('fs:write-binary', { path: filePath, data: bytes });
      return true;
    } catch {
      // Not authorized, or the volume refused the write: the caller decides.
      return false;
    }
  }

  /**
   * Desktop-only tail of the FFmpeg export: pick a destination plus its session
   * temp sibling, then rename the finished temp file onto it. Absent on web and
   * Android, where `platform.mediaTools` is inert anyway.
   */
  readonly exportOutput: ExportOutputOps = {
    chooseOutputPath: async (defaultName, token) => {
      const chosen = await this.invoke<{ path: string; tempPath: string } | null>(
        'export:choose-output-path',
        { defaultName, token },
      );
      if (!chosen || typeof chosen.path !== 'string' || typeof chosen.tempPath !== 'string') return null;
      return { path: chosen.path, tempPath: chosen.tempPath };
    },
    commitOutput: async (path, tempPath, token) => {
      await this.invoke('export:commit-output', { path, tempPath, token });
    },
    discardOutput: async (tempPath) => {
      const removed = await this.invoke('export:discard-output', tempPath);
      return removed === true;
    },
    writeBytes: (filePath, bytes) => this.writeBinaryFile(filePath, bytes),
    writeText: async (filePath, text) => {
      try {
        await this.writeTextFile(filePath, text);
        return true;
      } catch {
        return false;
      }
    },
  };

  // ---- export -------------------------------------------------------------

  async saveExport(defaultName: string, blob: Blob): Promise<string | null> {
    const data = await blob.arrayBuffer();
    const saved = await this.invoke<string | null>('dialog:save-binary', {
      defaultName,
      filters: orderedExportFilters(defaultName),
      data,
    });
    return saved || null;
  }

  // ---- secrets ------------------------------------------------------------

  async getSecret(ref: string): Promise<string | null> {
    return (await this.invoke<string | null>('secret:get', ref)) ?? null;
  }

  async setSecret(ref: string, value: string): Promise<void> {
    await this.invoke('secret:set', { ref, value });
  }

  async deleteSecret(ref: string): Promise<void> {
    await this.invoke('secret:delete', ref);
  }

  // ---- preferences (non-secret) ------------------------------------------

  async getPreference(key: string): Promise<string | null> {
    return (await this.invoke<string | null>('prefs:get', key)) ?? null;
  }

  async setPreference(key: string, value: string): Promise<void> {
    await this.invoke('prefs:set', { key, value });
  }

  // ---- http ---------------------------------------------------------------

  async http(request: HttpRequestSpec): Promise<HttpResponse> {
    const requestId = `http-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const onAbort = (): void => {
      void this.invoke('http:abort', requestId).catch(() => undefined);
    };
    if (request.signal?.aborted) throw new DOMException('Request aborted', 'AbortError');
    request.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const raw = await this.invoke('http:request', {
        requestId,
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: request.json,
      });
      return asHttpResponse(raw);
    } finally {
      request.signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Streamed chat: main-process net.fetch reads the response body and forwards decoded
   * SSE chunks over IPC; this bridge parses them into an async iterable.
   */
  async httpSse(request: HttpRequestSpec): Promise<SseResult> {
    if (!this.mitti.invokeStream) {
      throw new Error('this build has no streaming bridge; use buffered http()');
    }
    const streamId = `sse-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const chunks: string[] = [];
    let state: 'open' | 'done' | 'error' = 'open';
    let failure: Error | null = null;
    interface SseMeta {
      status: number;
      ok: boolean;
      headers: Record<string, string>;
    }
    const waiters: Array<() => void> = [];
    const wake = (): void => {
      const pending = waiters.splice(0, waiters.length);
      for (const resolve of pending) resolve();
    };
    let metaResolve: ((value: SseMeta) => void) | null = null;
    let metaReject: ((error: Error) => void) | null = null;
    const metaPromise = new Promise<SseMeta>((resolve, reject) => {
      metaResolve = resolve;
      metaReject = reject;
    });

    const onAbort = (): void => {
      void this.invoke('http:sse-abort', streamId).catch(() => undefined);
    };
    if (request.signal?.aborted) throw new DOMException('Request aborted', 'AbortError');
    request.signal?.addEventListener('abort', onAbort, { once: true });

    void this.mitti
      .invokeStream(
        'http:sse',
        {
          streamId,
          url: request.url,
          method: request.method,
          headers: request.headers,
          body: request.json,
        },
        (message) => {
          if (!message) return;
          if (message.kind === 'meta') {
            const resolved: SseMeta = {
              status: typeof message.status === 'number' ? message.status : 0,
              ok: message.ok === true,
              headers: message.headers ?? {},
            };
            metaResolve?.(resolved);
          } else if (message.kind === 'chunk') {
            if (typeof message.chunk === 'string' && message.chunk.length > 0) chunks.push(message.chunk);
            wake();
          } else if (message.kind === 'error') {
            failure = new Error(message.error || 'stream failed');
            state = 'error';
            metaReject?.(failure);
            wake();
          }
        },
      )
      .then(() => {
        state = 'done';
        wake();
      })
      .catch((error: unknown) => {
        failure = error instanceof Error ? error : new Error(String(error));
        state = 'error';
        metaReject?.(failure);
        wake();
      });

    const resolvedMeta = await metaPromise;
    const parser = createSseParser();
    const events: AsyncIterable<SseEvent> = {
      [Symbol.asyncIterator]: async function* streamEvents() {
        try {
          for (;;) {
            if (chunks.length > 0) {
              const chunk = chunks.shift() as string;
              for (const event of parser.push(chunk)) yield event;
              continue;
            }
            if (state === 'done') {
              for (const event of parser.flush()) yield event;
              return;
            }
            if (state === 'error') {
              for (const event of parser.flush()) yield event;
              throw failure;
            }
            await new Promise<void>((resolve) => waiters.push(resolve));
          }
        } finally {
          request.signal?.removeEventListener('abort', onAbort);
          if (state === 'open') onAbort();
        }
      },
    };
    return { status: resolvedMeta.status, ok: resolvedMeta.ok, headers: resolvedMeta.headers, events };
  }

  /** Multipart POST (Whisper-style audio upload) built into a single request body. */
  async httpForm(spec: HttpFormSpec): Promise<HttpResponse> {
    const boundary = `----MittiBoundary${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
    const encoder = new TextEncoder();
    const parts: BlobPart[] = [];
    for (const [name, value] of spec.form.entries()) {
      if (typeof value === 'string') {
        parts.push(
          encoder.encode(
            `--${boundary}\r\nContent-Disposition: form-data; name="${escapeMultipartName(name)}"\r\n\r\n${value}\r\n`,
          ),
        );
      } else {
        const file = value as File;
        const bytes = new Uint8Array(await file.arrayBuffer());
        parts.push(
          encoder.encode(
            `--${boundary}\r\nContent-Disposition: form-data; name="${escapeMultipartName(name)}"; filename="${escapeMultipartName(file.name)}"\r\nContent-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`,
          ),
          bytes,
          encoder.encode('\r\n'),
        );
      }
    }
    parts.push(encoder.encode(`--${boundary}--\r\n`));
    const bodyBytes = await new Blob(parts).arrayBuffer();
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(spec.headers ?? {})) {
      if (key.toLowerCase() !== 'content-type') headers[key] = value;
    }
    headers['Content-Type'] = `multipart/form-data; boundary=${boundary}`;
    const raw = await this.invoke('http:request', {
      url: spec.url,
      method: spec.method,
      headers,
      bodyBytes,
    });
    return asHttpResponse(raw);
  }

  // ---- misc ---------------------------------------------------------------

  async revealFile(filePath: string): Promise<void> {
    await this.invoke('shell:reveal', filePath);
  }

  setDirty(dirty: boolean): void {
    void this.invoke('window:dirty', dirty).catch(() => undefined);
  }

  /** Shell menu actions (File: Open/Import/Save/Export, etc.) from electron/main.mjs. */
  onMenuAction(handler: (action: string) => void): () => void {
    if (typeof this.mitti.on !== 'function') return () => undefined;
    return this.mitti.on('app:menu', (payload) => {
      if (typeof payload === 'string') handler(payload);
    });
  }
}
