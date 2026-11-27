/**
 * Capacitor (Android) bridge.
 *
 * - Media import / project open: custom native `MediaImport` plugin (SAF picker, copies the
 *   picked content:// URI into the app files dir, returns {handle,name,size,mime}).
 * - Export save: blob is streamed to the app cache in base64 chunks, then the native plugin
 *   copies it into MediaStore Downloads (no storage permission needed on API 30+); the
 *   system share sheet is the fallback.
 * - Secrets: @capacitor/preferences (app-private SharedPreferences; NOT hardware-encrypted —
 *   surfaces as secretStorage: 'app-preferences' so the UI can label it honestly).
 * - HTTP: CapacitorHttp (native, CORS-free). No SSE/multipart on this shell.
 */
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Preferences } from '@capacitor/preferences';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  CliCapability,
  CliRunResult,
  Filter,
  HttpResponse,
  HttpRequestSpec,
  MediaToolsCapability,
  PlatformInfo,
} from './types';
import { CLI_UNAVAILABLE_REASON } from './types';
import { createUnavailableMediaTools } from './mediaTools';
import type { AppPlatform } from './extras';
import { detectWebCodecs } from './detect';
import { filtersToMimeTypes, mimeForName } from './mime';
import { APP_VERSION } from './version';
import type { PickedFile } from './types';

interface MediaImportFile {
  handle: string;
  name: string;
  size: number;
  mime: string;
  local?: boolean;
}

interface MediaImportPlugin {
  openFiles(options: { mimeTypes?: string[] }): Promise<{ files: MediaImportFile[] }>;
  saveExport(options: {
    sourcePath: string;
    name: string;
    mime: string;
  }): Promise<{ uri: string; name: string; location: string }>;
  reveal(options: { uri: string }): Promise<{ opened: boolean }>;
}

const MediaImport = registerPlugin<MediaImportPlugin>('MediaImport');

const PROJECT_FILTER: Filter[] = [{ name: 'MittiMotion project', extensions: ['json'] }];
const EXPORT_MIME = 'video/mp4';
/** Binary bytes per writeFile/appendFile call; base64 payload stays ~4 MiB per bridge call. */
const EXPORT_CHUNK_BYTES = 3 * 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x2000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...Array.from(bytes.subarray(offset, offset + chunk)));
  }
  return btoa(binary);
}

function safeFileName(name: string): string {
  return name.replace(/[^\w.\-]+/g, '_') || 'export.mp4';
}

function headersToRecord(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) out[key.toLowerCase()] = String(value);
  return out;
}

export class CapacitorPlatform implements AppPlatform {
  readonly rawPlatform = 'android';
  readonly info: PlatformInfo;
  /** Non-secret mobile runtime note: Preferences are sandboxed but not encrypted. */
  readonly devOnlySecrets = false;

  /** An Android app sandbox cannot launch arbitrary local binaries. */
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

  /** The Android sandbox cannot execute FFmpeg or yt-dlp; calls stay inert. */
  readonly mediaTools: MediaToolsCapability = createUnavailableMediaTools();

  constructor() {
    this.info = {
      os: 'android',
      isDesktop: false,
      isMobile: true,
      appVersion: APP_VERSION,
      webCodecs: detectWebCodecs(),
    };
    void this.refreshInfo();
  }

  private async refreshInfo(): Promise<void> {
    try {
      const native = await App.getInfo();
      if (native?.version) this.info.appVersion = native.version;
    } catch {
      /* keep package.json fallback */
    }
  }

  private isAndroid(): boolean {
    return Capacitor.isNativePlatform();
  }

  // ---- media import -------------------------------------------------------

  async pickMediaFiles(filters?: Filter[]): Promise<PickedFile[]> {
    if (!this.isAndroid()) {
      throw new Error('Media picker is unavailable outside the Android app shell.');
    }
    const mimeTypes = filtersToMimeTypes(filters);
    const result = await MediaImport.openFiles(mimeTypes ? { mimeTypes } : {});
    const files = Array.isArray(result?.files) ? result.files : [];
    return files.map((file) => ({
      handle: file.handle,
      name: file.name,
      size: file.size,
      mime: file.mime || mimeForName(file.name),
      local: true,
    }));
  }

  mediaUrl(handle: string): string {
    // Native injects convertFileSrc into the Capacitor global; it serves app-dir files
    // through the local webview server (https://localhost/_capacitor_file_/...).
    return Capacitor.convertFileSrc(handle);
  }

  async readBytes(handle: string): Promise<ArrayBuffer> {
    const response = await fetch(this.mediaUrl(handle));
    if (!response.ok) throw new Error(`Could not read file (${response.status})`);
    return response.arrayBuffer();
  }

  // ---- project files ------------------------------------------------------

  /** Android has no OS save dialog: project files live in the app Documents dir. */
  async pickSavePath(defaultName: string): Promise<string | null> {
    return `projects/${safeFileName(defaultName)}`;
  }

  async pickOpenPath(filters?: Filter[]): Promise<string | null> {
    if (!this.isAndroid()) return null;
    const mimeTypes = filtersToMimeTypes(filters?.length ? filters : PROJECT_FILTER);
    const result = await MediaImport.openFiles(mimeTypes ? { mimeTypes } : {});
    const first = Array.isArray(result?.files) ? result.files[0] : undefined;
    return first?.handle ?? null;
  }

  async writeTextFile(filePath: string, text: string): Promise<void> {
    const isAbsolute = filePath.startsWith('/') || filePath.startsWith('file://');
    if (isAbsolute) {
      // Absolute app-files paths can only be written via the native plugin; project saves
      // always use the relative "projects/..." path returned by pickSavePath.
      throw new Error('Absolute paths are read-only through the Capacitor bridge.');
    }
    await Filesystem.writeFile({
      path: filePath,
      data: text,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  }

  async readTextFile(filePath: string): Promise<string> {
    if (filePath.startsWith('/') || filePath.startsWith('file://')) {
      const response = await fetch(this.mediaUrl(filePath));
      if (!response.ok) throw new Error(`Could not read file (${response.status})`);
      return response.text();
    }
    const file = await Filesystem.readFile({
      path: filePath,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
    });
    // Capacitor 7 types readFile data as string | Blob depending on encoding.
    if (typeof file.data === 'string') return file.data;
    return await file.data.text();
  }

  // ---- export -------------------------------------------------------------

  async saveExport(defaultName: string, blob: Blob): Promise<string | null> {
    const name = safeFileName(defaultName);
    const dir = 'exports';
    const path = `${dir}/${name}`;
    await Filesystem.mkdir({ path: dir, directory: Directory.Cache, recursive: true }).catch(() => undefined);
    let written = false;
    for (let offset = 0; offset < blob.size; offset += EXPORT_CHUNK_BYTES) {
      const slice = blob.slice(offset, Math.min(offset + EXPORT_CHUNK_BYTES, blob.size));
      const base64 = bytesToBase64(new Uint8Array(await slice.arrayBuffer()));
      if (!written) {
        await Filesystem.writeFile({ path, data: base64, directory: Directory.Cache, recursive: true });
        written = true;
      } else {
        await Filesystem.appendFile({ path, data: base64, directory: Directory.Cache });
      }
    }
    if (!written) {
      await Filesystem.writeFile({ path, data: '', directory: Directory.Cache, recursive: true });
    }
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
    try {
      const saved = await MediaImport.saveExport({
        sourcePath: uri,
        name,
        mime: mimeForName(name, EXPORT_MIME),
      });
      return saved?.uri || uri;
    } catch {
      // Fallback: hand the file to the system share sheet (user picks Files/Drive/etc).
      await Share.share({
        title: 'MittiMotion export',
        text: name,
        files: [uri],
        dialogTitle: 'Save or share export',
      });
      return uri;
    }
  }

  // ---- secrets ------------------------------------------------------------

  async getSecret(ref: string): Promise<string | null> {
    const { value } = await Preferences.get({ key: `secret:${ref}` });
    return value ?? null;
  }

  async setSecret(ref: string, value: string): Promise<void> {
    await Preferences.set({ key: `secret:${ref}`, value });
  }

  async deleteSecret(ref: string): Promise<void> {
    await Preferences.remove({ key: `secret:${ref}` });
  }

  // ---- preferences (non-secret) ------------------------------------------

  async getPreference(key: string): Promise<string | null> {
    const { value } = await Preferences.get({ key: `pref:${key}` });
    return value ?? null;
  }

  async setPreference(key: string, value: string): Promise<void> {
    await Preferences.set({ key: `pref:${key}`, value });
  }

  // ---- http ---------------------------------------------------------------

  async http(request: HttpRequestSpec): Promise<HttpResponse> {
    if (request.signal?.aborted) throw new DOMException('Request aborted', 'AbortError');
    try {
      const response = await CapacitorHttp.request({
        url: request.url,
        method: request.method,
        headers: request.headers,
        data: request.method === 'GET' ? undefined : request.json,
        responseType: 'text',
        // CapacitorHttp passes through any extra options; keep timeouts generous for LLMs.
        connectTimeout: 30_000,
        readTimeout: 180_000,
      });
      const data = response.data as unknown;
      const text = typeof data === 'string' ? data : JSON.stringify(data ?? '');
      return {
        status: response.status,
        ok: response.status >= 200 && response.status < 300,
        headers: headersToRecord(response.headers as Record<string, string> | undefined),
        text,
      };
    } catch (error) {
      return {
        status: 0,
        ok: false,
        headers: {},
        text: error instanceof Error ? error.message : String(error),
      };
    }
  }

  // ---- misc ---------------------------------------------------------------

  async revealFile(uriOrPath: string): Promise<void> {
    try {
      await MediaImport.reveal({ uri: uriOrPath });
    } catch {
      // Android has no file-manager reveal; the UI labels this via canRevealFiles.
    }
  }
}
