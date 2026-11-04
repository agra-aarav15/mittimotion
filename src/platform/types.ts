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

  // ---- misc
  revealFile(path: string): Promise<void>;
  setDirty?(dirty: boolean): void;
}

declare global {
  interface Window {
    mitti?: {
      platform: string;
      version: string;
      invoke: (channel: string, payload?: unknown) => Promise<unknown>;
    };
  }
}
