/**
 * The single platform bridge entry point. App code imports `getPlatform()` / `platform`
 * from here; nothing else should touch `window.mitti`, Capacitor globals or web APIs.
 *
 * Detection is synchronous and safe in plain Node (unit tests): the bridge is created
 * lazily on first use, so importing this module never touches the DOM.
 */
import type { AppPlatform, PlatformCapabilities } from './extras';
import { detectShell, getElectronBridge, isCapacitorNative, type ShellKind } from './detect';
import { buildCapabilities } from './detect';
import { ElectronPlatform } from './electron';
import { CapacitorPlatform } from './capacitor';
import { WebPlatform } from './web';

export type { ShellKind } from './detect';
export type {
  AppPlatform,
  HttpFormSpec,
  PlatformCapabilities,
  PlatformExtras,
  SecretStorageKind,
  SseEvent,
  SseResult,
} from './extras';
export type {
  Filter,
  HttpRequestSpec,
  HttpResponse,
  MediaToolBinary,
  MediaToolFeature,
  MediaToolFeatures,
  MediaToolFeatureMembers,
  MediaToolId,
  MediaToolOrigin,
  MediaToolProgress,
  MediaToolRunRequest,
  MediaToolRunResult,
  MediaToolState,
  MediaToolsCapability,
  MediaToolsProbe,
  PickedFile,
  PlatformBridge,
  PlatformInfo,
  PlatformOS,
} from './types';
export { CLI_UNAVAILABLE_REASON, MEDIA_TOOLS_UNAVAILABLE_REASON } from './types';
export {
  createUnavailableMediaTools,
  isMediaToolId,
  unavailableMediaToolsProbe,
} from './mediaTools';

let cachedBridge: AppPlatform | null = null;

/** Builds a fresh bridge for the detected shell (exported for tests / explicit wiring). */
export function createPlatform(): AppPlatform {
  switch (detectShell()) {
    case 'electron':
      return new ElectronPlatform();
    case 'capacitor':
      return new CapacitorPlatform();
    default:
      return new WebPlatform();
  }
}

/** Lazy singleton: the one way app code should reach the OS. */
export function getPlatform(): AppPlatform {
  if (!cachedBridge) cachedBridge = createPlatform();
  return cachedBridge;
}

/**
 * Test seam: inject a mock/stub bridge (pass null to reset). App bootstrap may also use
 * this to wire an explicit bridge, though `getPlatform()` already covers normal startup.
 */
export function setPlatformOverride(bridge: AppPlatform | null): void {
  cachedBridge = bridge;
}

export function resetPlatform(): void {
  cachedBridge = null;
}

/**
 * Honest capability matrix for the UI (labels degraded web mode, missing streaming, etc.).
 * Cheap to call: derived from the current bridge + shell.
 */
export function getPlatformCapabilities(): PlatformCapabilities {
  return buildCapabilities(getPlatform());
}

/** True when running inside a real native shell (Electron or Capacitor WebView). */
export function isNativeShell(): boolean {
  return detectShell() === 'electron' || isCapacitorNative();
}

/**
 * Convenience singleton with the same surface as `getPlatform()`.
 *
 * A lazy Proxy is used so `import { platform } from '@/platform'` is safe everywhere and
 * still resolves to the correct bridge at first property access (methods bound to it).
 */
export const platform: AppPlatform = new Proxy({} as AppPlatform, {
  get(_target, property) {
    const bridge = getPlatform() as unknown as Record<PropertyKey, unknown>;
    const value = bridge[property];
    return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(bridge) : value;
  },
  has(_target, property) {
    return property in (getPlatform() as unknown as Record<PropertyKey, unknown>);
  },
});

/** The shell currently detected, without building the bridge. */
export function currentShell(): ShellKind {
  return detectShell();
}

/** True when a preload bridge object exists (Electron loaded its preload correctly). */
export function hasElectronBridge(): boolean {
  return getElectronBridge() !== null;
}
