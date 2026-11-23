/**
 * Deterministic CommonJS-lite in-memory bundler + sandbox for Mode 2 scripts.
 *
 * A `MotionScriptModule` is a tiny multi-file JavaScript program
 * (`theme.js`, `helpers.js`, `scenes/sceneN.js`, `masterComposition.js`) written
 * by a model or a human. This module turns it into frames:
 *
 *   - **Compile once per content hash.** Every file is compiled with
 *     `new Function(...)` and the compiled wrappers are cached under a hash of
 *     the whole bundle, so a 60 fps preview never re-parses source on a frame.
 *   - **Module resolution inside the bundle only.** `require('./theme.js')`,
 *     `require('../theme')` and `require('scenes/scene1.js')` resolve against the
 *     bundle's own file map; there is no filesystem access.
 *   - **Shadowed globals.** `window`, `document`, `globalThis`, `fetch`,
 *     `XMLHttpRequest`, `WebSocket`, `Function`, `eval`, `importScripts`,
 *     `process`, `electron`, `localStorage`, `indexedDB` and friends are bound to
 *     `undefined` for the whole bundle, the user source runs in strict mode with
 *     `this === undefined`, and `Math.random` throws so a script cannot become
 *     non-deterministic.
 *   - **Frame containment.** The context handed to the script counts draw calls
 *     (hard cap) and replaces `NaN`/`Infinity` numeric arguments with `0`, so a
 *     runaway loop or a bad lerp can never freeze the UI or corrupt the
 *     compositor. Every violation becomes a diagnostic.
 *   - **Total.** `runScriptModule` returns a structured result and never throws;
 *     compile errors, missing modules and runtime exceptions are all recorded
 *     through `./diagnostics`.
 *
 * This is a guardrail for generated code, not a security boundary against a
 * determined attacker: in-process JavaScript cannot be fully isolated. It is
 * exactly as strong as the plan requires — a broken script draws nothing and
 * reports why, and the editor keeps running.
 */
import type { MotionParamSchema, MotionScriptModule } from '../../core/types';
import { sanitiseParamSchema } from '../../core/programmatic';
import {
  beginScriptModule,
  getScriptDiagnostics,
  recordScriptDiagnostic,
  type ScriptDiagnostic,
} from './diagnostics';
import type { MotionSdk } from './sdk';

// ---------------------------------------------------------------------------
// public contract
// ---------------------------------------------------------------------------

/** Hard per-frame draw-operation cap (the plan's 5 000). */
export const MAX_SCRIPT_DRAW_OPS = 5_000;

/** Maximum compiled bundles kept in memory (LRU-ish: oldest evicted first). */
export const MAX_COMPILED_BUNDLES = 24;

/** Names bound to `undefined` for the whole bundle. */
export const SCRIPT_BLOCKED_GLOBALS: readonly string[] = [
  'window',
  'document',
  'globalThis',
  'self',
  'top',
  'parent',
  'frames',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'Function',
  'eval',
  'importScripts',
  'process',
  'electron',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'navigator',
  'location',
  'history',
  'Worker',
  'SharedWorker',
  'postMessage',
  'alert',
  'confirm',
  'prompt',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'queueMicrotask',
];

/** The typed api object every script receives. */
export interface ScriptApi {
  ctx: CanvasRenderingContext2D;
  /** seconds since the clip start */
  t: number;
  duration: number;
  /** t / duration, clamped to 0..1 */
  progress: number;
  frame: number;
  fps: number;
  /** design-space width/height (1920x1080, 1080x1920 or 1080x1080) */
  width: number;
  height: number;
  cx: number;
  cy: number;
  aspect: number;
  params: Record<string, string | number | boolean>;
  mm: MotionSdk;
  theme: Record<string, string | number | boolean>;
  helpers: Record<string, unknown>;
}

export interface ScriptRunResult {
  ok: boolean;
  /** true when the entry's render function was invoked without throwing */
  rendered: boolean;
  diagnostics: ScriptDiagnostic[];
  /** entry-module exports, so tests/tools can inspect extra named exports */
  exports: Record<string, unknown>;
  /** runtime-declared `params` schema, when the entry exported one */
  params?: MotionParamSchema[];
}

/** Thrown internally when a script exceeds the per-frame draw budget. */
export class ScriptBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScriptBudgetError';
  }
}

/** Thrown by `compileScriptModule` when a bundle cannot be compiled. */
export class ScriptCompileError extends Error {
  readonly file: string;
  readonly line?: number;

  constructor(file: string, message: string, line?: number) {
    super(message);
    this.name = 'ScriptCompileError';
    this.file = file;
    if (line !== undefined) this.line = line;
  }
}

type ScriptExports = Record<string, unknown>;
interface ScriptModuleObject {
  exports: ScriptExports;
}
type ScriptRequire = (request: string) => unknown;
type CompiledFn = (
  exports: ScriptExports,
  module: ScriptModuleObject,
  require: ScriptRequire,
  mm: MotionSdk,
  math: Math,
) => unknown;

export interface CompiledScriptFile {
  path: string;
  fn: CompiledFn;
  /** number of generated-body lines before the user's first line */
  lineOffset: number;
}

export interface CompiledScriptModule {
  key: string;
  entry: string;
  files: Map<string, CompiledScriptFile>;
}

// ---------------------------------------------------------------------------
// hashing + path helpers
// ---------------------------------------------------------------------------

/** Fast FNV-1a hash of the whole bundle (paths + source), used as cache key. */
export function scriptModuleKey(module: MotionScriptModule): string {
  let hash = 0x811c9dc5;
  const feed = (text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
  };
  feed(module.title ?? '');
  feed('\u0000');
  feed(module.entry ?? '');
  for (const file of module.files ?? []) {
    feed('\u0000');
    feed(file.path);
    feed('\u0001');
    feed(file.code);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function normaliseBundlePath(raw: string): string {
  const text = String(raw ?? '').replace(/\\/g, '/').trim();
  const parts: string[] = [];
  for (const segment of text.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join('/');
}

function dirname(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

function joinPath(base: string, relative: string): string {
  return normaliseBundlePath(base ? `${base}/${relative}` : relative);
}

function resolveRequest(
  files: Map<string, CompiledScriptFile>,
  fromPath: string,
  request: string,
): string | null {
  const raw = typeof request === 'string' ? request : '';
  if (!raw) return null;
  const relative = raw.startsWith('./') || raw.startsWith('../');
  const primary = relative ? joinPath(dirname(fromPath), raw) : normaliseBundlePath(raw);
  const candidates: string[] = [];
  const push = (base: string): void => {
    if (!base) return;
    candidates.push(base);
    if (!/\.[a-z0-9]+$/i.test(base)) candidates.push(`${base}.js`, `${base}/index.js`);
  };
  push(primary);
  // Forgiving fallback: models routinely write `require('./theme.js')` from a
  // nested scene even though the shared file sits at the bundle root (the SDK
  // contract itself shows that form), so a relative miss retries root-relative
  // before failing.
  if (relative) push(normaliseBundlePath(raw));
  for (const candidate of candidates) {
    if (files.has(candidate)) return candidate;
  }
  return null;
}

// ---------------------------------------------------------------------------
// ES export -> CommonJS transform (only used when a file fails to compile)
// ---------------------------------------------------------------------------

/**
 * Rewrite `export` statements into `exports.*` assignments. Tried only after a
 * plain CommonJS compile fails, so valid CommonJS source is never rewritten.
 */
export function transformEsmExports(source: string): string {
  let out = source;
  out = out.replace(
    /\bexport\s+default\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)/g,
    (_match, asyncKeyword: string | undefined, name: string) =>
      `exports.default = ${asyncKeyword ?? ''}function ${name}`,
  );
  out = out.replace(/\bexport\s+default\s+/g, 'exports.default = ');
  out = out.replace(
    /\bexport\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)/g,
    (_match, asyncKeyword: string | undefined, name: string) =>
      `exports.${name} = ${asyncKeyword ?? ''}function ${name}`,
  );
  out = out.replace(
    /\bexport\s+class\s+([A-Za-z_$][\w$]*)/g,
    (_match, name: string) => `exports.${name} = class ${name}`,
  );
  out = out.replace(
    /\bexport\s+(const|let|var)\s+([A-Za-z_$][\w$]*)/g,
    (_match, _kind: string, name: string) => `exports.${name}`,
  );
  out = out.replace(/\bexport\s*\{([^}]*)\}\s*;?/g, (_match, body: string) => {
    const parts = body
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const alias = entry.split(/\s+as\s+/);
        const local = alias[0].trim();
        const exported = (alias[1] ?? alias[0]).trim();
        return local && exported ? `exports.${exported} = ${local};` : '';
      })
      .filter(Boolean);
    return parts.join(' ');
  });
  return out;
}

// ---------------------------------------------------------------------------
// compilation
// ---------------------------------------------------------------------------

/** `Math` without `random`, so scripts stay deterministic. */
export const SCRIPT_SAFE_MATH: Math = Object.freeze(
  Object.assign(Object.create(Math) as Math, {
    random: () => {
      throw new Error('Math.random() is not available in the motion sandbox - use mm.rng(seed)');
    },
  }),
);

const compiledBundles = new Map<string, CompiledScriptModule>();

/** Drop every cached bundle (tests, or after a hot-reload of the engine). */
export function clearScriptModuleCache(): void {
  compiledBundles.clear();
}

function compileFile(key: string, path: string, source: string): CompiledScriptFile {
  const sourceUrl = `mitti-script://${key}/${path}`;
  const build = (code: string): CompiledFn => {
    // Outer function: sloppy mode so `eval`/`arguments` can be shadowed by name;
    // inner function: strict mode so `this` is undefined and undeclared writes
    // throw instead of leaking globals.
    const body = `return (function(){\n"use strict";\n${code}\n}).call(undefined);\n//# sourceURL=${sourceUrl}`;
    const params = ['exports', 'module', 'require', 'mm', 'Math', ...SCRIPT_BLOCKED_GLOBALS];
    // eslint-disable-next-line no-new-func -- the sandbox contract requires it
    const compiled = new Function(...params, body);
    return compiled as unknown as CompiledFn;
  };

  let fn: CompiledFn;
  try {
    fn = build(source);
  } catch (error) {
    // A file that only fails because it uses ES module syntax gets one rewrite.
    const message = error instanceof Error ? error.message : String(error);
    if (/export|import/i.test(message)) {
      try {
        fn = build(transformEsmExports(source));
      } catch (retryError) {
        const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
        throw new ScriptCompileError(path, retryMessage);
      }
    } else {
      throw new ScriptCompileError(path, message);
    }
  }
  return { path, fn, lineOffset: 2 };
}

/**
 * Compile (or reuse) the bundle for `module`. Throws `ScriptCompileError` when a
 * file cannot be compiled; `runScriptModule` converts that into a diagnostic.
 */
export function compileScriptModule(module: MotionScriptModule): CompiledScriptModule {
  const key = scriptModuleKey(module);
  const cached = compiledBundles.get(key);
  if (cached) return cached;

  const files = new Map<string, CompiledScriptFile>();
  for (const file of module.files ?? []) {
    const path = normaliseBundlePath(file.path);
    if (!path || files.has(path)) continue;
    files.set(path, compileFile(key, path, typeof file.code === 'string' ? file.code : ''));
  }
  const entryPath = normaliseBundlePath(module.entry);
  const entry = files.has(entryPath)
    ? entryPath
    : [...files.keys()].find((path) => path.endsWith('masterComposition.js')) ?? [...files.keys()][0] ?? '';
  if (!entry) throw new ScriptCompileError(normaliseBundlePath(module.entry) || '<module>', 'the module has no files');

  const compiled: CompiledScriptModule = { key, entry, files };
  compiledBundles.set(key, compiled);
  while (compiledBundles.size > MAX_COMPILED_BUNDLES) {
    const oldest = compiledBundles.keys().next();
    if (oldest.done) break;
    compiledBundles.delete(oldest.value);
  }
  return compiled;
}

// ---------------------------------------------------------------------------
// framed context guards
// ---------------------------------------------------------------------------

const NUMERIC_STYLE_PROPS = new Set([
  'globalAlpha',
  'lineWidth',
  'lineDashOffset',
  'miterLimit',
  'shadowBlur',
  'shadowOffsetX',
  'shadowOffsetY',
]);

interface GuardState {
  ops: number;
  reported: Set<string>;
  activeFile: () => string;
}

function reportOnce(state: GuardState, kind: 'nan' | 'budget', file: string, message: string): void {
  const fingerprint = `${kind}\u0000${file}\u0000${message}`;
  if (state.reported.has(fingerprint)) return;
  state.reported.add(fingerprint);
  recordScriptDiagnostic({ kind, file, message });
}

function sanitiseNumber(state: GuardState, file: string, label: string, value: number): number {
  if (Number.isFinite(value)) return value;
  reportOnce(state, 'nan', file, `${label} received ${String(value)}; used 0 instead`);
  return 0;
}

function sanitiseArg(state: GuardState, file: string, name: string, index: number, arg: unknown): unknown {
  if (typeof arg === 'number') return sanitiseNumber(state, file, `${name} arg[${index}]`, arg);
  if (Array.isArray(arg)) {
    return arg.map((entry) => (typeof entry === 'number' ? sanitiseNumber(state, file, `${name} arg[${index}]`, entry) : entry));
  }
  return arg;
}

/**
 * Wrap a context with the per-frame draw-op cap and the NaN/Infinity guard.
 *
 * Every read and write is forwarded with the REAL context as the receiver
 * (`Reflect.get/set(target, property, target)`), never the Proxy. Native
 * `CanvasRenderingContext2D` accessors — `fillStyle`, `font`, `globalAlpha`,
 * `canvas`, … — perform a brand check on their receiver, so forwarding them with
 * the Proxy as `this` throws `TypeError: Illegal invocation` in a real browser,
 * Electron renderer and Android WebView (the software canvas used by the Node
 * tests cannot catch this because its plain class methods accept any receiver).
 * Method calls are wrapped with the operation budget and applied to the same
 * real context, so a script can never detach `this` either.
 */
function createGuardedContext(ctx: CanvasRenderingContext2D, state: GuardState): CanvasRenderingContext2D {
  const cache = new Map<string, unknown>();
  return new Proxy(ctx as unknown as Record<string | symbol, unknown>, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== 'function') return value;
      if (typeof property !== 'string') return value;
      const cached = cache.get(property);
      if (cached) return cached;
      const wrapper = (...args: unknown[]): unknown => {
        state.ops += 1;
        if (state.ops > MAX_SCRIPT_DRAW_OPS) {
          throw new ScriptBudgetError(
            `exceeded the ${MAX_SCRIPT_DRAW_OPS} draw-operation budget for one frame`,
          );
        }
        const file = state.activeFile();
        const safeArgs = args.map((arg, index) => sanitiseArg(state, file, property, index, arg));
        return Reflect.apply(value as (...inner: unknown[]) => unknown, target, safeArgs);
      };
      cache.set(property, wrapper);
      return wrapper;
    },
    set(target, property, value) {
      if (typeof property === 'string' && NUMERIC_STYLE_PROPS.has(property) && typeof value === 'number') {
        const file = state.activeFile();
        return Reflect.set(target, property, sanitiseNumber(state, file, property, value), target);
      }
      return Reflect.set(target, property, value, target);
    },
  }) as unknown as CanvasRenderingContext2D;
}

// ---------------------------------------------------------------------------
// execution
// ---------------------------------------------------------------------------

/** Best-effort file/line recovery from a V8 stack trace. */
export function parseScriptStack(
  stack: string | undefined,
  fallbackFile: string,
): { file: string; line?: number } {
  if (typeof stack === 'string') {
    const match = /mitti-script:\/\/[^/]+\/([^\s:)]+)(?::(\d+))?(?::(\d+))?/.exec(stack);
    if (match) {
      const rawLine = match[2] ? Number.parseInt(match[2], 10) : Number.NaN;
      const line = Number.isFinite(rawLine) ? Math.max(1, rawLine - 2) : undefined;
      return line === undefined ? { file: match[1] } : { file: match[1], line };
    }
  }
  return { file: fallbackFile };
}

function isRenderFunction(value: unknown): value is (api: ScriptApi) => unknown {
  return typeof value === 'function';
}

function isRenderSceneFunction(
  value: unknown,
): value is (ctx: CanvasRenderingContext2D, api: ScriptApi) => unknown {
  return typeof value === 'function';
}

/**
 * Execute one frame of `module`.
 *
 * Never throws: the result reports whether the entry rendered and what went
 * wrong, and the diagnostics store always carries the detail.
 */
export function runScriptModule(module: MotionScriptModule, api: ScriptApi): ScriptRunResult {
  let compiled: CompiledScriptModule;
  try {
    compiled = compileScriptModule(module);
  } catch (error) {
    const file = error instanceof ScriptCompileError ? error.file : '<module>';
    const message = error instanceof Error ? error.message : String(error);
    recordScriptDiagnostic({ kind: 'compile', file, message });
    return { ok: false, rendered: false, diagnostics: getScriptDiagnostics(), exports: {} };
  }

  beginScriptModule(compiled.key);

  const guardState: GuardState = {
    ops: 0,
    reported: new Set<string>(),
    activeFile: () => compiled.entry || '<module>',
  };
  const guardedCtx = createGuardedContext(api.ctx, guardState);
  const instances = new Map<string, ScriptExports>();

  const load = (path: string): ScriptExports => {
    const existing = instances.get(path);
    if (existing) return existing;
    const file = compiled.files.get(path);
    if (!file) throw new Error(`Cannot find module '${path}' in this bundle`);
    const moduleObject: ScriptModuleObject = { exports: {} };
    instances.set(path, moduleObject.exports);
    const previousActive = guardState.activeFile;
    guardState.activeFile = () => path;
    try {
      const requireFrom: ScriptRequire = (request: string) => {
        const resolved = resolveRequest(compiled.files, path, request);
        if (!resolved) throw new Error(`Cannot find module '${request}' from '${path}'`);
        return load(resolved);
      };
      file.fn(moduleObject.exports, moduleObject, requireFrom, api.mm, SCRIPT_SAFE_MATH);
    } finally {
      guardState.activeFile = previousActive;
    }
    instances.set(path, moduleObject.exports);
    return moduleObject.exports;
  };

  const fallbackFile = compiled.entry || '<module>';
  try {
    const entryExports = load(compiled.entry);
    guardState.activeFile = () => compiled.entry;
    const apiForScript: ScriptApi = { ...api, ctx: guardedCtx };
    const render = entryExports.render;
    const renderScene = entryExports.renderScene;
    const defaultExport = entryExports.default;
    const defaultRender =
      typeof defaultExport === 'object' && defaultExport !== null
        ? (defaultExport as Record<string, unknown>).render
        : defaultExport;

    if (isRenderFunction(render)) {
      render(apiForScript);
    } else if (isRenderSceneFunction(renderScene)) {
      renderScene(guardedCtx, apiForScript);
    } else if (isRenderFunction(defaultRender)) {
      defaultRender(apiForScript);
    } else {
      recordScriptDiagnostic({
        kind: 'compile',
        file: compiled.entry,
        message: 'the entry module must export render(api) or renderScene(ctx, api)',
      });
      return {
        ok: false,
        rendered: false,
        diagnostics: getScriptDiagnostics(),
        exports: entryExports,
        ...paramsFrom(entryExports),
      };
    }
  } catch (error) {
    if (error instanceof ScriptBudgetError) {
      recordScriptDiagnostic({ kind: 'budget', file: compiled.entry, message: error.message });
    } else {
      const message = error instanceof Error ? error.message : String(error);
      const located = error instanceof Error ? parseScriptStack(error.stack, compiled.entry) : { file: fallbackFile };
      recordScriptDiagnostic({
        kind: 'runtime',
        file: located.file,
        message,
        ...(located.line !== undefined ? { line: located.line } : {}),
      });
    }
    return {
      ok: false,
      rendered: false,
      diagnostics: getScriptDiagnostics(),
      exports: {},
      ...paramsFrom(instances.get(compiled.entry) ?? {}),
    };
  }

  return {
    ok: true,
    rendered: true,
    diagnostics: getScriptDiagnostics(),
    exports: instances.get(compiled.entry) ?? {},
    ...paramsFrom(instances.get(compiled.entry) ?? {}),
  };
}

function paramsFrom(exportsObject: ScriptExports): { params?: MotionParamSchema[] } {
  const schema = sanitiseParamSchema(exportsObject.params);
  return schema ? { params: schema } : {};
}
