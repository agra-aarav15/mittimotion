/**
 * Web (browser dev / deployed PWA) bridge.
 *
 * Honest limits:
 *  - Media handles are object URLs: they die on page reload, so a saved project cannot
 *    re-open its media after a reload in pure web mode. Desktop/Android keep real handles.
 *  - "Save" uses the File System Access API when the browser has it (Chromium); otherwise
 *    it falls back to a download and `canSaveFiles` is false.
 *  - Secrets (API keys) use localStorage and are DEV-ONLY. Never rely on this for a real
 *    install; the UI marks it via PlatformCapabilities.secretStorage = 'localstorage-dev-only'.
 */
import type {
  CliCapability,
  CliRunResult,
  Filter,
  HttpResponse,
  HttpRequestSpec,
  MediaToolsCapability,
  PickedFile,
  PlatformInfo,
} from './types';
import { CLI_UNAVAILABLE_REASON } from './types';
import { createUnavailableMediaTools } from './mediaTools';
import type { AppPlatform, HttpFormSpec, SseResult } from './extras';
import { detectWebCodecs } from './detect';
import { parseSseStream } from './sse';
import { APP_VERSION } from './version';

type FilePickerType = { description?: string; accept: Record<string, string[]> };

interface FilePickerWindow {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: FilePickerType[];
    excludeAcceptAllOption?: boolean;
  }) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: FilePickerType[];
  }) => Promise<FileSystemFileHandle>;
}

const SECRET_PREFIX = 'mitti.dev.secret.';
const PREF_PREFIX = 'mitti.pref.';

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
  json: 'application/json',
};

function mimeForName(name: string, fallback = 'application/octet-stream'): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? fallback;
}

function toAccept(filters?: Filter[]): string {
  if (!filters?.length) return '';
  return filters
    .flatMap((f) => f.extensions.map((ext) => `.${ext.replace(/^\./, '')}`))
    .join(',');
}

function toPickerTypes(filters?: Filter[]): FilePickerType[] | undefined {
  if (!filters?.length) return undefined;
  return filters.map((f) => ({
    description: f.name,
    accept: Object.fromEntries(
      f.extensions.map((ext) => {
        const clean = ext.replace(/^\./, '');
        return [mimeForName(`file.${clean}`), [`.${clean}`]];
      }),
    ),
  }));
}

function pickerWindow(): FilePickerWindow {
  return window as unknown as FilePickerWindow;
}

function isMobileWeb(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua)) return true;
  return (navigator.maxTouchPoints ?? 0) > 1 && Math.min(screen.width, screen.height) < 820;
}

function localStorageBestEffort(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function pickViaInput(filters: Filter[] | undefined, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    const accept = toAccept(filters);
    if (accept) input.accept = accept;
    input.style.position = 'fixed';
    input.style.left = '-10000px';
    document.body.appendChild(input);
    const cleanup = () => input.remove();
    input.addEventListener('change', () => {
      const files = input.files ? Array.from(input.files) : [];
      cleanup();
      resolve(files);
    });
    input.addEventListener('cancel', () => {
      cleanup();
      resolve([]);
    });
    input.click();
  });
}

export class WebPlatform implements AppPlatform {
  readonly rawPlatform = 'web';
  readonly info: PlatformInfo;
  /** Non-secret runtime note surfaced by the UI: keys are not protected in web mode. */
  readonly devOnlySecrets = true;

  /**
   * A browser tab cannot start a local process. This is reported honestly so the
   * CLI provider form renders a calm explanation instead of a dead button.
   */
  readonly cli: CliCapability = {
    canRunCli: false,
    cliReason: CLI_UNAVAILABLE_REASON,
    runCli: async (): Promise<CliRunResult> => {
      throw new Error(CLI_UNAVAILABLE_REASON);
    },
    pingCli: async (): Promise<CliRunResult> => {
      throw new Error(CLI_UNAVAILABLE_REASON);
    },
  };

  /** FFmpeg / yt-dlp cannot run in a browser tab; every call resolves inertly. */
  readonly mediaTools: MediaToolsCapability = createUnavailableMediaTools();

  private syntheticCounter = 0;
  private readonly saveHandles = new Map<string, FileSystemFileHandle>();
  private readonly openFiles = new Map<string, File>();
  private readonly textStore = new Map<string, string>();
  private readonly memorySecrets = new Map<string, string>();
  private readonly memoryPrefs = new Map<string, string>();

  constructor() {
    this.info = {
      os: 'web',
      isDesktop: false,
      isMobile: isMobileWeb(),
      appVersion: APP_VERSION,
      webCodecs: detectWebCodecs(),
    };
  }

  private syntheticPath(name: string): string {
    this.syntheticCounter += 1;
    return `webfs:${this.syntheticCounter}:${name}`;
  }

  async pickMediaFiles(filters?: Filter[]): Promise<PickedFile[]> {
    const types = toPickerTypes(filters);
    let files: File[] = [];
    if (types && typeof pickerWindow().showOpenFilePicker === 'function') {
      try {
        const handles = await pickerWindow().showOpenFilePicker!({ multiple: true, types });
        files = await Promise.all(handles.map((handle) => handle.getFile()));
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') return [];
        throw error;
      }
    } else {
      files = await pickViaInput(filters, true);
    }
    return files.map((file) => ({
      handle: URL.createObjectURL(file),
      name: file.name,
      size: file.size,
      mime: file.type || mimeForName(file.name),
    }));
  }

  mediaUrl(handle: string): string {
    // Handles are already object URLs in web mode.
    if (handle.startsWith('blob:') || handle.startsWith('data:')) return handle;
    return handle;
  }

  async readBytes(handle: string): Promise<ArrayBuffer> {
    const file = this.openFiles.get(handle);
    if (file) return file.arrayBuffer();
    const response = await fetch(handle);
    if (!response.ok) throw new Error(`readBytes failed (${response.status})`);
    return response.arrayBuffer();
  }

  async pickSavePath(defaultName: string): Promise<string | null> {
    if (typeof pickerWindow().showSaveFilePicker === 'function') {
      try {
        const handle = await pickerWindow().showSaveFilePicker!({ suggestedName: defaultName });
        const filePath = this.syntheticPath(handle.name || defaultName);
        this.saveHandles.set(filePath, handle);
        return filePath;
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') return null;
        throw error;
      }
    }
    // No File System Access API: hand back a download-only handle.
    return `webfs-download:${defaultName}`;
  }

  async pickOpenPath(filters?: Filter[]): Promise<string | null> {
    const types = toPickerTypes(filters);
    let file: File | undefined;
    if (types && typeof pickerWindow().showOpenFilePicker === 'function') {
      try {
        const handles = await pickerWindow().showOpenFilePicker!({ multiple: false, types });
        file = handles[0] ? await handles[0].getFile() : undefined;
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') return null;
        throw error;
      }
    } else {
      const files = await pickViaInput(filters, false);
      file = files[0];
    }
    if (!file) return null;
    const filePath = this.syntheticPath(file.name);
    this.openFiles.set(filePath, file);
    return filePath;
  }

  async writeTextFile(filePath: string, text: string): Promise<void> {
    const handle = this.saveHandles.get(filePath);
    if (handle) {
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      return;
    }
    this.textStore.set(filePath, text);
    const name = filePath.startsWith('webfs-download:')
      ? filePath.slice('webfs-download:'.length)
      : filePath.split(':').pop() || 'project.mitti.json';
    download(name, new Blob([text], { type: 'application/json' }));
  }

  async readTextFile(filePath: string): Promise<string> {
    const file = this.openFiles.get(filePath);
    if (file) return file.text();
    const stored = this.textStore.get(filePath);
    if (stored !== undefined) return stored;
    throw new Error('This file was opened before a page reload; reopen it (web mode has no path handles).');
  }

  async saveExport(defaultName: string, blob: Blob): Promise<string | null> {
    if (typeof pickerWindow().showSaveFilePicker === 'function') {
      try {
        const handle = await pickerWindow().showSaveFilePicker!({ suggestedName: defaultName });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return handle.name || defaultName;
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') return null;
        throw error;
      }
    }
    download(defaultName, blob);
    return defaultName;
  }

  /** Browsers cannot reveal a file in the OS file manager; UI gates this on canRevealFiles. */
  async revealFile(): Promise<void> {
    // Intentionally a no-op: PlatformCapabilities.canRevealFiles is false in web mode.
  }

  async getSecret(ref: string): Promise<string | null> {
    const store = localStorageBestEffort();
    if (store) {
      try {
        return store.getItem(SECRET_PREFIX + ref);
      } catch {
        /* fall through to memory */
      }
    }
    return this.memorySecrets.get(ref) ?? null;
  }

  async setSecret(ref: string, value: string): Promise<void> {
    const store = localStorageBestEffort();
    this.memorySecrets.set(ref, value);
    if (!store) return;
    try {
      store.setItem(SECRET_PREFIX + ref, value);
    } catch {
      /* quota/private mode: memory only */
    }
  }

  async deleteSecret(ref: string): Promise<void> {
    this.memorySecrets.delete(ref);
    const store = localStorageBestEffort();
    try {
      store?.removeItem(SECRET_PREFIX + ref);
    } catch {
      /* ignore */
    }
  }

  async getPreference(key: string): Promise<string | null> {
    const store = localStorageBestEffort();
    try {
      return store?.getItem(PREF_PREFIX + key) ?? this.memoryPrefs.get(key) ?? null;
    } catch {
      return this.memoryPrefs.get(key) ?? null;
    }
  }

  async setPreference(key: string, value: string): Promise<void> {
    this.memoryPrefs.set(key, value);
    try {
      localStorageBestEffort()?.setItem(PREF_PREFIX + key, value);
    } catch {
      /* memory only */
    }
  }

  async http(request: HttpRequestSpec): Promise<HttpResponse> {
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.json !== undefined ? JSON.stringify(request.json) : undefined,
        signal: request.signal,
      });
      const text = await response.text();
      return { status: response.status, ok: response.ok, headers: headersToRecord(response.headers), text };
    } catch (error) {
      return {
        status: 0,
        ok: false,
        headers: {},
        text: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async httpSse(request: HttpRequestSpec): Promise<SseResult> {
    const response = await fetch(request.url, {
      method: request.method,
      headers: { accept: 'text/event-stream', ...request.headers },
      body: request.json !== undefined ? JSON.stringify(request.json) : undefined,
      signal: request.signal,
    });
    return {
      status: response.status,
      ok: response.ok,
      headers: headersToRecord(response.headers),
      events: response.ok ? parseSseStream(response.body) : parseSseStream(null),
    };
  }

  async httpForm(spec: HttpFormSpec): Promise<HttpResponse> {
    try {
      const response = await fetch(spec.url, {
        method: spec.method,
        headers: spec.headers,
        body: spec.form,
        signal: spec.signal,
      });
      const text = await response.text();
      return { status: response.status, ok: response.ok, headers: headersToRecord(response.headers), text };
    } catch (error) {
      return {
        status: 0,
        ok: false,
        headers: {},
        text: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
