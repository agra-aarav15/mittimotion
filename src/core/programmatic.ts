/**
 * Total normalisation for the programmatic motion payloads (Mode 1 Scene Graph
 * DSL and Mode 2 Code-Script SDK).
 *
 * Everything an LLM, a hand-edited project file or a test can produce flows
 * through `sanitiseSceneSpec` / `sanitiseScriptModule` before it is stored on a
 * clip. Both functions are **total**: they never throw, they always return
 * either a fully populated, bounded payload or `undefined`, and every number is
 * finite, every string is length-capped and every enum is whitelisted. A
 * generated reel therefore can never crash the compositor or freeze the editor
 * because a model emitted `NaN`, a 40MB source file or an unknown layer kind.
 *
 * The renderers still treat their payload as untrusted (see
 * src/motion/sceneDsl and src/motion/codeSdk); this module is the storage-side
 * contract that keeps bad data out of the project in the first place.
 */
import {
  CUSTOM_COMPONENT_TEMPLATE_ID,
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  type MotionCameraKey,
  type MotionCameraTrack,
  type MotionComponentHtml,
  type MotionParamSchema,
  type MotionParamType,
  type MotionSceneEnter,
  type MotionSceneEnterType,
  type MotionSceneExit,
  type MotionSceneExitType,
  type MotionSceneLayer,
  type MotionSceneLayerKind,
  type MotionSceneSpec,
  type MotionSceneTheme,
  type MotionScriptFile,
  type MotionScriptFileRole,
  type MotionScriptModule,
} from './types';

export const MOTION_PARAM_TYPES: readonly MotionParamType[] = [
  'text',
  'number',
  'color',
  'boolean',
  'select',
];

export const SCENE_LAYER_KINDS: readonly MotionSceneLayerKind[] = [
  'background',
  'gridBackground',
  'particleField',
  'kineticText',
  'bentoCard',
  'codeBlock',
  'terminalWindow',
  'barChart',
  'lineChart',
  'counter',
  'badge',
  'vectorShape',
  'arrowCallout',
  'deviceMockup',
  'cursorClick',
];

export const SCENE_ENTER_TYPES: readonly MotionSceneEnterType[] = [
  'springPop',
  'slideUp',
  'slideDown',
  'slideLeft',
  'slideRight',
  'wipe',
  'typewriter',
  'blurIn',
  'fade',
];

export const SCENE_EXIT_TYPES: readonly MotionSceneExitType[] = [
  'fade',
  'slideDown',
  'slideUp',
  'scaleOut',
];

export const SCRIPT_FILE_ROLES: readonly MotionScriptFileRole[] = [
  'theme',
  'helpers',
  'scene',
  'entry',
];

const CAMERA_EASES = new Set(['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring', 'hold']);

/** Bounds. Generous for real reels, useless for a denial-of-service payload. */
export const MAX_SCENE_LAYERS = 200;
export const MAX_SCRIPT_FILES = 64;
export const MAX_SCENE_SECONDS = 600;
export const MAX_SOURCE_CHARS = 200_000;
export const MAX_TOTAL_SOURCE_CHARS = 800_000;
export const MAX_PARAM_SCHEMA_ENTRIES = 64;
export const MAX_STRING_CHARS = 4_000;
export const MAX_TITLE_CHARS = 200;
export const MAX_PROPS_KEYS = 64;

const SCENE_KIND_SET = new Set<string>(SCENE_LAYER_KINDS);
const ENTER_SET = new Set<string>(SCENE_ENTER_TYPES);
const EXIT_SET = new Set<string>(SCENE_EXIT_TYPES);
const ROLE_SET = new Set<string>(SCRIPT_FILE_ROLES);
const PARAM_TYPE_SET = new Set<string>(MOTION_PARAM_TYPES);

/** The warm basalt / ivory / terracotta house palette. */
export const DEFAULT_SCENE_THEME: MotionSceneTheme = {
  bgPrimary: '#0f0e0d',
  bgSecondary: '#12100e',
  surface: '#1b1816',
  border: '#2e2925',
  textPrimary: '#f3ede4',
  textMuted: '#a89e93',
  accent: '#ff6a1a',
  accentBright: '#f0a077',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return numeric < min ? min : numeric > max ? max : numeric;
}

function optNum(value: unknown, min: number, max: number): number | undefined {
  if (value === undefined || value === null) return undefined;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return undefined;
  return numeric < min ? min : numeric > max ? max : numeric;
}

function str(value: unknown, fallback: string, max = MAX_STRING_CHARS): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(/\u0000/g, '');
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** A CSS-ish colour: short, no control characters. Falls back when unusable. */
function color(value: unknown, fallback: string): string {
  const text = str(value, '', 64).trim();
  if (!text) return fallback;
  return /^[#a-zA-Z0-9(),.%\s-]+$/.test(text) ? text : fallback;
}

function title(value: unknown, fallback: string): string {
  const text = str(value, '', MAX_TITLE_CHARS).trim();
  return text || fallback;
}

/** Primitive bag: numbers are made finite, strings/booleans are kept as-is. */
function primeBag(value: unknown, maxKeys = MAX_PROPS_KEYS): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!isRecord(value)) return out;
  let kept = 0;
  for (const [key, entry] of Object.entries(value)) {
    if (kept >= maxKeys) break;
    const cleanKey = str(key, '', 120);
    if (!cleanKey) continue;
    if (typeof entry === 'boolean') {
      out[cleanKey] = entry;
    } else if (typeof entry === 'number') {
      if (Number.isFinite(entry)) out[cleanKey] = entry;
    } else if (typeof entry === 'string') {
      out[cleanKey] = entry.length > MAX_STRING_CHARS ? entry.slice(0, MAX_STRING_CHARS) : entry;
    } else {
      continue;
    }
    kept += 1;
  }
  return out;
}

/** Free-form layer props: primitives are kept, nested objects/arrays dropped. */
function propBag(value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isRecord(value)) return out;
  let kept = 0;
  for (const [key, entry] of Object.entries(value)) {
    if (kept >= MAX_PROPS_KEYS) break;
    const cleanKey = str(key, '', 120);
    if (!cleanKey || cleanKey === '__proto__' || cleanKey === 'constructor') continue;
    if (typeof entry === 'boolean') {
      out[cleanKey] = entry;
    } else if (typeof entry === 'number') {
      if (Number.isFinite(entry)) out[cleanKey] = entry;
    } else if (typeof entry === 'string') {
      out[cleanKey] = entry.length > MAX_STRING_CHARS ? entry.slice(0, MAX_STRING_CHARS) : entry;
    } else if (Array.isArray(entry)) {
      // Arrays are common in layer props (rows, series, words, waypoints).
      const list = entry
        .slice(0, 128)
        .map((item) => scalarise(item))
        .filter((item) => item !== undefined);
      out[cleanKey] = list;
    } else if (isRecord(entry)) {
      out[cleanKey] = primeBag(entry, 24);
    } else {
      continue;
    }
    kept += 1;
  }
  return out;
}

/** Keep only JSON-safe primitives (used inside prop arrays). */
function scalarise(value: unknown): string | number | boolean | Record<string, string | number | boolean> | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    return value.length > MAX_STRING_CHARS ? value.slice(0, MAX_STRING_CHARS) : value;
  }
  if (isRecord(value)) return primeBag(value, 24);
  return undefined;
}

// ---------------------------------------------------------------------------
// parameter schema
// ---------------------------------------------------------------------------

export function sanitiseParamSchema(raw: unknown): MotionParamSchema[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MotionParamSchema[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= MAX_PARAM_SCHEMA_ENTRIES) break;
    if (!isRecord(entry)) continue;
    const key = str(entry.key, '', 120).trim();
    if (!key || seen.has(key) || key === '__proto__') continue;
    const type = typeof entry.type === 'string' && PARAM_TYPE_SET.has(entry.type)
      ? (entry.type as MotionParamType)
      : 'text';
    const fallbackDefault: string | number | boolean =
      type === 'number' ? 0 : type === 'boolean' ? false : '';
    let value: string | number | boolean = fallbackDefault;
    if (typeof entry.default === 'boolean') value = entry.default;
    else if (typeof entry.default === 'number') value = Number.isFinite(entry.default) ? entry.default : 0;
    else if (typeof entry.default === 'string') value = entry.default.slice(0, MAX_STRING_CHARS);
    if (type === 'number' && typeof value !== 'number') value = 0;
    if (type === 'boolean' && typeof value !== 'boolean') value = false;
    if ((type === 'text' || type === 'color' || type === 'select') && typeof value !== 'string') {
      value = String(value);
    }
    const param: MotionParamSchema = {
      key,
      label: str(entry.label, key, MAX_TITLE_CHARS) || key,
      type,
      default: value,
    };
    const min = optNum(entry.min, -1e9, 1e9);
    const max = optNum(entry.max, -1e9, 1e9);
    const step = optNum(entry.step, 0, 1e9);
    if (min !== undefined) param.min = min;
    if (max !== undefined && (min === undefined || max >= min)) param.max = max;
    if (step !== undefined && step > 0) param.step = step;
    if (Array.isArray(entry.options)) {
      const options = entry.options
        .slice(0, 64)
        .map((option) => str(option, '', MAX_TITLE_CHARS))
        .filter((option) => option.length > 0);
      if (options.length > 0) param.options = options;
    }
    if (param.type === 'select' && (!param.options || param.options.length === 0)) {
      param.type = 'text';
    }
    if (param.type === 'select' && typeof param.default === 'string' && param.options && !param.options.includes(param.default)) {
      param.default = param.options[0];
    }
    seen.add(key);
    out.push(param);
  }
  return out.length > 0 ? out : undefined;
}

/** Declared parameter keys of a spec/module (empty when it declares none). */
export function paramSchemaKeys(schema: MotionParamSchema[] | undefined): string[] {
  return schema ? schema.map((entry) => entry.key) : [];
}

/** Parameter defaults as a primitive bag. */
export function paramSchemaDefaults(schema: MotionParamSchema[] | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const entry of schema ?? []) out[entry.key] = entry.default;
  return out;
}

// ---------------------------------------------------------------------------
// Mode 1: MotionSceneSpec
// ---------------------------------------------------------------------------

export function sanitiseSceneTheme(raw: unknown): MotionSceneTheme {
  if (!isRecord(raw)) return { ...DEFAULT_SCENE_THEME };
  return {
    bgPrimary: color(raw.bgPrimary, DEFAULT_SCENE_THEME.bgPrimary),
    bgSecondary: color(raw.bgSecondary, DEFAULT_SCENE_THEME.bgSecondary),
    surface: color(raw.surface, DEFAULT_SCENE_THEME.surface),
    border: color(raw.border, DEFAULT_SCENE_THEME.border),
    textPrimary: color(raw.textPrimary, DEFAULT_SCENE_THEME.textPrimary),
    textMuted: color(raw.textMuted, DEFAULT_SCENE_THEME.textMuted),
    accent: color(raw.accent, DEFAULT_SCENE_THEME.accent),
    accentBright: color(raw.accentBright, DEFAULT_SCENE_THEME.accentBright),
    ...(typeof raw.fontDisplay === 'string' ? { fontDisplay: str(raw.fontDisplay, '', 200) } : {}),
    ...(typeof raw.fontBody === 'string' ? { fontBody: str(raw.fontBody, '', 200) } : {}),
    ...(typeof raw.fontMono === 'string' ? { fontMono: str(raw.fontMono, '', 200) } : {}),
  };
}

function sanitiseCameraKeys(raw: unknown): MotionCameraKey[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MotionCameraKey[] = [];
  for (const entry of raw) {
    if (out.length >= 128) break;
    if (!isRecord(entry)) continue;
    const t = optNum(entry.t, 0, MAX_SCENE_SECONDS);
    const v = optNum(entry.v, -1e6, 1e6);
    if (t === undefined || v === undefined) continue;
    const key: MotionCameraKey = { t, v };
    if (typeof entry.ease === 'string' && CAMERA_EASES.has(entry.ease)) {
      key.ease = entry.ease as MotionCameraKey['ease'];
    }
    out.push(key);
  }
  if (out.length === 0) return undefined;
  out.sort((a, b) => a.t - b.t);
  return out;
}

export function sanitiseCameraTrack(raw: unknown): MotionCameraTrack | undefined {
  if (!isRecord(raw)) return undefined;
  const track: MotionCameraTrack = {};
  const zoom = sanitiseCameraKeys(raw.zoom);
  const x = sanitiseCameraKeys(raw.x);
  const y = sanitiseCameraKeys(raw.y);
  const rotation = sanitiseCameraKeys(raw.rotation);
  if (zoom) track.zoom = zoom;
  if (x) track.x = x;
  if (y) track.y = y;
  if (rotation) track.rotation = rotation;
  if (isRecord(raw.shake)) {
    const shake = raw.shake;
    const intensity = optNum(shake.intensity, 0, 1e5);
    if (intensity !== undefined && intensity > 0) {
      track.shake = {
        intensity,
        ...(optNum(shake.frequency, 0, 1e4) !== undefined ? { frequency: optNum(shake.frequency, 0, 1e4)! } : {}),
        ...(optNum(shake.start, 0, MAX_SCENE_SECONDS) !== undefined ? { start: optNum(shake.start, 0, MAX_SCENE_SECONDS)! } : {}),
        ...(optNum(shake.end, 0, MAX_SCENE_SECONDS) !== undefined ? { end: optNum(shake.end, 0, MAX_SCENE_SECONDS)! } : {}),
      };
    }
  }
  return Object.keys(track).length > 0 ? track : undefined;
}

function sanitiseEnter(raw: unknown): MotionSceneEnter | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.type !== 'string' || !ENTER_SET.has(raw.type)) return undefined;
  const enter: MotionSceneEnter = { type: raw.type as MotionSceneEnterType };
  const duration = optNum(raw.duration, 0, 60);
  const delay = optNum(raw.delay, 0, 600);
  const stagger = optNum(raw.stagger, 0, 10);
  const stiffness = optNum(raw.stiffness, 1, 1e5);
  const damping = optNum(raw.damping, 0.01, 1e5);
  const mass = optNum(raw.mass, 0.01, 1e4);
  if (duration !== undefined) enter.duration = duration;
  if (delay !== undefined) enter.delay = delay;
  if (stagger !== undefined) enter.stagger = stagger;
  if (stiffness !== undefined) enter.stiffness = stiffness;
  if (damping !== undefined) enter.damping = damping;
  if (mass !== undefined) enter.mass = mass;
  return enter;
}

function sanitiseExit(raw: unknown): MotionSceneExit | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.type !== 'string' || !EXIT_SET.has(raw.type)) return undefined;
  const exit: MotionSceneExit = { type: raw.type as MotionSceneExitType };
  const duration = optNum(raw.duration, 0, 60);
  if (duration !== undefined) exit.duration = duration;
  return exit;
}

export function sanitiseSceneLayer(raw: unknown, index: number): MotionSceneLayer | null {
  if (!isRecord(raw)) return null;
  const kind = typeof raw.kind === 'string' && SCENE_KIND_SET.has(raw.kind)
    ? (raw.kind as MotionSceneLayerKind)
    : null;
  if (!kind) return null;
  const start = optNum(raw.start, 0, MAX_SCENE_SECONDS) ?? 0;
  // A zero-length layer would be invisible; the plan's contract is seconds > 0.
  const duration = optNum(raw.duration, 0.01, MAX_SCENE_SECONDS) ?? 1;
  const layer: MotionSceneLayer = {
    id: str(raw.id, `${kind}-${index + 1}`, 120).trim() || `${kind}-${index + 1}`,
    kind,
    start,
    duration: duration > 0 ? duration : 0.01,
    props: propBag(raw.props),
  };
  const x = optNum(raw.x, -100, 100);
  const y = optNum(raw.y, -100, 100);
  const width = optNum(raw.width, 0, 100);
  const height = optNum(raw.height, 0, 100);
  const scale = optNum(raw.scale, 0, 1e4);
  const rotation = optNum(raw.rotation, -1e6, 1e6);
  const opacity = optNum(raw.opacity, 0, 1);
  if (x !== undefined) layer.x = x;
  if (y !== undefined) layer.y = y;
  if (width !== undefined) layer.width = width;
  if (height !== undefined) layer.height = height;
  if (scale !== undefined) layer.scale = scale;
  if (rotation !== undefined) layer.rotation = rotation;
  if (opacity !== undefined) layer.opacity = opacity;
  const enter = sanitiseEnter(raw.enter);
  const exit = sanitiseExit(raw.exit);
  if (enter) layer.enter = enter;
  if (exit) layer.exit = exit;
  return layer;
}

/**
 * Mode 1 payload. Returns `undefined` when the input cannot be a scene at all
 * (not an object, or it has no usable layer), so callers can fall back safely.
 */
export function sanitiseSceneSpec(raw: unknown): MotionSceneSpec | undefined {
  if (!isRecord(raw)) return undefined;
  const layers: MotionSceneLayer[] = [];
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : [];
  for (let index = 0; index < rawLayers.length && layers.length < MAX_SCENE_LAYERS; index += 1) {
    const layer = sanitiseSceneLayer(rawLayers[index], index);
    if (layer) layers.push(layer);
  }
  if (layers.length === 0) return undefined;
  const spec: MotionSceneSpec = {
    version: 1,
    title: title(raw.title, 'Untitled scene'),
    theme: sanitiseSceneTheme(raw.theme),
    layers,
  };
  const camera = sanitiseCameraTrack(raw.camera);
  if (camera) spec.camera = camera;
  const paramSchema = sanitiseParamSchema(raw.paramSchema);
  if (paramSchema) spec.paramSchema = paramSchema;
  return spec;
}

/** Structural test used where a boolean is all that is needed. */
export function isMotionSceneSpec(value: unknown): value is MotionSceneSpec {
  return sanitiseSceneSpec(value) !== undefined;
}

// ---------------------------------------------------------------------------
// Mode 2: MotionScriptModule
// ---------------------------------------------------------------------------

function normaliseScriptPath(raw: unknown): string {
  const text = str(raw, '', 240).replace(/\\/g, '/').trim();
  // Strip any traversal so a module can never address outside its own bundle.
  const cleaned = text.replace(/^\.?\//, '').replace(/\.\.(\/|$)/g, '');
  return cleaned.slice(0, 200);
}

export function sanitiseScriptFile(raw: unknown): MotionScriptFile | null {
  if (!isRecord(raw)) return null;
  const path = normaliseScriptPath(raw.path);
  if (!path) return null;
  const role = typeof raw.role === 'string' && ROLE_SET.has(raw.role)
    ? (raw.role as MotionScriptFileRole)
    : path.endsWith('.js')
      ? 'scene'
      : 'helpers';
  const code = typeof raw.code === 'string'
    ? raw.code.slice(0, MAX_SOURCE_CHARS)
    : '';
  return { path, role, code };
}

/** Mode 2 payload. Returns `undefined` when there is no usable entry file. */
export function sanitiseScriptModule(raw: unknown): MotionScriptModule | undefined {
  if (!isRecord(raw)) return undefined;
  const files: MotionScriptFile[] = [];
  const seen = new Set<string>();
  const rawFiles = Array.isArray(raw.files) ? raw.files : [];
  let totalChars = 0;
  for (const entry of rawFiles) {
    if (files.length >= MAX_SCRIPT_FILES) break;
    const file = sanitiseScriptFile(entry);
    if (!file || seen.has(file.path)) continue;
    if (totalChars + file.code.length > MAX_TOTAL_SOURCE_CHARS) break;
    totalChars += file.code.length;
    seen.add(file.path);
    files.push(file);
  }
  if (files.length === 0) return undefined;
  const requestedEntry = normaliseScriptPath(raw.entry);
  const entry = requestedEntry && seen.has(requestedEntry)
    ? requestedEntry
    : files.find((file) => file.role === 'entry')?.path ?? files[files.length - 1].path;
  const module: MotionScriptModule = {
    version: 1,
    title: title(raw.title, 'Untitled script'),
    entry,
    files,
  };
  const paramSchema = sanitiseParamSchema(raw.paramSchema);
  if (paramSchema) module.paramSchema = paramSchema;
  if (Array.isArray(raw.scenes)) {
    const scenes: MotionScriptModule['scenes'] = [];
    for (const entryScene of raw.scenes) {
      if (scenes.length >= MAX_SCENE_LAYERS) break;
      if (!isRecord(entryScene)) continue;
      const id = str(entryScene.id, '', 120).trim();
      if (!id) continue;
      const start = optNum(entryScene.start, 0, MAX_SCENE_SECONDS) ?? 0;
      const duration = optNum(entryScene.duration, 0.01, MAX_SCENE_SECONDS) ?? 1;
      scenes.push({
        id,
        title: title(entryScene.title, id),
        start,
        duration: duration > 0 ? duration : 0.01,
      });
    }
    if (scenes.length > 0) module.scenes = scenes;
  }
  return module;
}

/** Structural test used where a boolean is all that is needed. */
export function isMotionScriptModule(value: unknown): value is MotionScriptModule {
  return sanitiseScriptModule(value) !== undefined;
}

/** Sanitise Mode 3 HTML/SVG component capture payloads. */
export function sanitiseComponentHtml(raw: unknown): MotionComponentHtml | undefined {
  if (!isRecord(raw)) return undefined;
  const html = typeof raw.html === 'string' ? raw.html.slice(0, MAX_TOTAL_SOURCE_CHARS) : '';
  if (!html.trim()) return undefined;
  const css = typeof raw.css === 'string' ? raw.css.slice(0, 120_000) : undefined;
  const width = optNum(raw.width, 64, 4096);
  const height = optNum(raw.height, 64, 4096);
  const paramSchema = sanitiseParamSchema(raw.paramSchema);
  return {
    version: 1,
    title: title(raw.title, 'Custom Component'),
    html,
    ...(css ? { css } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(paramSchema ? { paramSchema } : {}),
  };
}

/** True when `templateId` selects one of the programmatic engines. */
export function isProgrammaticTemplateId(templateId: unknown): boolean {
  return (
    templateId === CUSTOM_SCENE_TEMPLATE_ID ||
    templateId === CUSTOM_SCRIPT_TEMPLATE_ID ||
    templateId === CUSTOM_COMPONENT_TEMPLATE_ID
  );
}
