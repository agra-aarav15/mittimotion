/**
 * Runtime shell detection. Pure, synchronous, DOM-safe (importable from tests/Node).
 *
 * Contract values come from src/platform/types.ts (Lead-owned); this module only decides
 * WHICH shell we are running in and what that shell can honestly do.
 */
import type { PlatformOS } from './types';
import type { PlatformCapabilities, SecretStorageKind } from './extras';
import type { AppPlatform } from './extras';

export type ShellKind = 'electron' | 'capacitor' | 'web';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  convertFileSrc?: (path: string, protocol?: string) => string;
}

interface ElectronMittiGlobal {
  platform?: string;
  version?: string;
  invoke?: (channel: string, payload?: unknown) => Promise<unknown>;
}

function win(): (Window & typeof globalThis) | null {
  return typeof window === 'undefined' ? null : (window as Window & typeof globalThis);
}

export function getElectronBridge(): ElectronMittiGlobal | null {
  const w = win();
  if (!w) return null;
  const mitti = (w as unknown as { mitti?: ElectronMittiGlobal }).mitti;
  return mitti && typeof mitti.invoke === 'function' ? mitti : null;
}

export function getCapacitorGlobal(): CapacitorGlobal | null {
  const w = win();
  if (!w) return null;
  const cap = (w as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap ?? null;
}

/** True inside a native Capacitor WebView (Android today; never true in a plain browser). */
export function isCapacitorNative(): boolean {
  const cap = getCapacitorGlobal();
  if (!cap) return false;
  if (typeof cap.isNativePlatform === 'function') return cap.isNativePlatform();
  return typeof cap.getPlatform === 'function' && cap.getPlatform() !== 'web';
}

export function detectShell(): ShellKind {
  if (getElectronBridge()) return 'electron';
  if (isCapacitorNative()) return 'capacitor';
  return 'web';
}

export function detectWebCodecs(): boolean {
  const w = win() as (Window & { VideoEncoder?: unknown; VideoDecoder?: unknown }) | null;
  return !!w && typeof w.VideoEncoder === 'function' && typeof w.VideoDecoder === 'function';
}

/** Maps Node's `process.platform` (and Capacitor's platform name) onto the contract union. */
export function mapOs(rawPlatform: string | undefined): PlatformOS {
  const p = (rawPlatform || '').toLowerCase();
  if (p === 'win32' || p === 'windows') return 'windows';
  if (p === 'android') return 'android';
  // Shipped desktop targets are Windows + Linux; a macOS dev machine still runs the
  // Electron shell, but capability labels must not pretend it is a release target.
  return 'linux';
}

/** True when the OS string is outside the shipped targets (macOS/other). */
export function unsupportedOs(rawPlatform: string | undefined): string | undefined {
  const p = (rawPlatform || '').toLowerCase();
  if (p === 'darwin' || p === 'mac' || p === 'macos') return 'darwin';
  if (!p) return undefined;
  if (p === 'win32' || p === 'windows' || p === 'linux' || p === 'android' || p === 'web') return undefined;
  return p;
}

function hasFileSystemAccessPick(): boolean {
  const w = win() as (Window & { showOpenFilePicker?: unknown }) | null;
  return !!w && typeof (w as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker === 'function';
}

function hasFileSystemAccessSave(): boolean {
  const w = win() as (Window & { showSaveFilePicker?: unknown }) | null;
  return !!w && typeof (w as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
}

function secretStorageFor(shell: ShellKind): SecretStorageKind {
  if (shell === 'electron') return 'os-encrypted';
  if (shell === 'capacitor') return 'app-preferences';
  return 'localstorage-dev-only';
}

/**
 * Builds the honest capability matrix for a shell + live bridge instance.
 * `bridge` is used to report whether optional streaming/multipart are actually wired.
 */
export function buildCapabilities(bridge: AppPlatform, shell: ShellKind = detectShell()): PlatformCapabilities {
  const mediaProtocol =
    shell === 'electron' ? 'mitti-media' : shell === 'capacitor' ? 'capacitor-file' : 'blob-url';
  return {
    shell,
    isDesktop: bridge.info.isDesktop,
    isMobile: bridge.info.isMobile,
    webCodecs: bridge.info.webCodecs,
    canPickMedia: shell === 'electron' || shell === 'capacitor' ? true : hasFileSystemAccessPick(),
    canSaveFiles: shell === 'electron' || shell === 'capacitor' ? true : hasFileSystemAccessSave(),
    canRevealFiles: shell === 'electron',
    httpStreaming: typeof bridge.httpSse === 'function',
    httpMultipart: typeof bridge.httpForm === 'function',
    secretStorage: secretStorageFor(shell),
    mediaProtocol,
    ...(unsupportedOs(bridge.info.os === 'linux' ? undefined : undefined) ? {} : {}),
  };
}
