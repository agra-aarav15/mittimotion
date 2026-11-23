/**
 * Motion instance validation / repair.
 *
 * AI plans, project files and hand-edited JSON all flow through this module
 * before drawing. It is total: `validateMotionInstance(raw)` always returns a
 * drawable instance plus a list of human-readable issues. It never throws on
 * bad input.
 *
 * Rules:
 *  - unknown templateId -> nearest category default (or the safest default
 *    title) with a warning, never a crash;
 *  - params are coerced to their declared type and clamped to declared
 *    ranges; select values must be one of their options;
 *  - unknown params are dropped; non-primitive style values are dropped;
 *  - in/out default to easeOut/easeIn when missing or invalid.
 */
import { CUSTOM_SCENE_TEMPLATE_ID, CUSTOM_SCRIPT_TEMPLATE_ID, type MotionInstance } from '../core/types';
import { sanitiseSceneSpec, sanitiseScriptModule } from '../core/programmatic';
import type { EaseName, MotionCategory, MotionParam, MotionRegistry, MotionTemplate, MotionValidationIssue } from './types';
import { clamp, EASE_NAMES } from './anim';
import {
  coerceParamValue,
  DEFAULT_EASE_IN,
  DEFAULT_EASE_OUT,
  isCssColor,
  paramDefaults,
  type MotionParamValue,
} from './values';
import { motionRegistry } from './registry';

/** The fallback when no template id can be resolved at all. */
export const FALLBACK_TEMPLATE_ID = 'kinetic-title';

/** Max number of free-form style overrides kept on an instance. */
const MAX_STYLE_KEYS = 24;

export interface ValidateMotionOptions {
  /** Override for tests / alternate registries. */
  registry?: Pick<MotionRegistry, 'list' | 'get' | 'has'>;
}

export interface ValidateMotionResult {
  /** repaired, always drawable instance */
  instance: MotionInstance;
  issues: MotionValidationIssue[];
  /** flat warning strings, convenient for an AI repair loop */
  warnings: string[];
  /** true when no repair was needed */
  ok: boolean;
}

export interface MotionDurationRange {
  min: number;
  max: number;
  default: number;
}

type RegistryLike = Pick<MotionRegistry, 'list' | 'get' | 'has'>;

const EASE_SET = new Set<string>(EASE_NAMES);

function registryOf(options?: ValidateMotionOptions): RegistryLike {
  return options?.registry ?? motionRegistry;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2);
}

/** Known colloquial / plural / old names for templates. */
const TEMPLATE_ALIASES: Record<string, string> = {
  counter: 'stat-counter',
  counters: 'stat-counter',
  stats: 'stat-counter',
  'stat': 'stat-counter',
  'stat-counter': 'stat-counter',
  subtitle: 'subtitle-bar',
  subtitles: 'subtitle-bar',
  subs: 'subtitle-bar',
  captions: 'subtitle-bar',
  caption: 'subtitle-bar',
  'lower-third': 'lower-third',
  lowerthird: 'lower-third',
  'lower third': 'lower-third',
  l3: 'lower-third',
  name: 'nameplate',
  nametag: 'nameplate',
  'name-tag': 'nameplate',
  title: 'kinetic-title',
  headline: 'kinetic-title',
  kinetic: 'kinetic-title',
  quote: 'quote-card',
  quotation: 'quote-card',
  chapter: 'chapter-marker',
  divider: 'chapter-marker',
  end: 'end-card',
  outro: 'end-card',
  endcard: 'end-card',
  'end-card': 'end-card',
  cta: 'cta-subscribe',
  subscribe: 'cta-subscribe',
  button: 'cta-subscribe',
  arrow: 'callout-arrow',
  callout: 'callout-arrow',
  highlight: 'cursor-highlight',
  cursor: 'cursor-highlight',
  reticle: 'cursor-highlight',
  progress: 'progress-bar',
  bar: 'progress-bar',
  logo: 'logo-bug',
  bug: 'logo-bug',
  watermark: 'logo-bug',
  beat: 'beat-flash',
  flash: 'beat-flash',
  freeze: 'freeze-zoom-callout',
  zoom: 'freeze-zoom-callout',
};

/** Category vocabulary for "unknown template -> nearest category default". */
const CATEGORY_HINTS: { tokens: string[]; category: MotionCategory }[] = [
  { tokens: ['lower', 'third', 'l3', 'nameplate', 'name', 'role', 'byline'], category: 'lower-third' },
  { tokens: ['caption', 'subtitle', 'sub', 'cc', 'speaker'], category: 'caption' },
  { tokens: ['callout', 'arrow', 'highlight', 'cursor', 'reticle', 'freeze', 'zoom', 'focus'], category: 'callout' },
  { tokens: ['stat', 'data', 'counter', 'metric', 'number', 'progress', 'bar'], category: 'data' },
  { tokens: ['end', 'outro', 'closing', 'thanks'], category: 'end-card' },
  { tokens: ['overlay', 'logo', 'bug', 'cta', 'subscribe', 'watermark', 'button'], category: 'overlay' },
  { tokens: ['transition', 'beat', 'flash', 'cut'], category: 'transition' },
  { tokens: ['title', 'headline', 'quote', 'chapter', 'kinetic', 'divider'], category: 'title' },
];

interface ResolvedTemplate {
  template: MotionTemplate;
  repaired: boolean;
  message?: string;
}

function pickCategoryDefault(registry: RegistryLike, category: MotionCategory): MotionTemplate | undefined {
  return registry.list().find((template) => template.category === category);
}

function pickTokenMatch(registry: RegistryLike, tokens: string[]): MotionTemplate | undefined {
  if (tokens.length === 0) return undefined;
  let best: MotionTemplate | undefined;
  let bestScore = 0;
  for (const template of registry.list()) {
    const haystack = new Set([
      ...tokenize(template.id),
      ...tokenize(template.name),
      ...tokenize(template.category),
    ]);
    let score = 0;
    for (const token of tokens) {
      if (haystack.has(token)) score += 2;
      else if ([...haystack].some((word) => word.startsWith(token) || token.startsWith(word))) score += 1;
    }
    if (score > bestScore) {
      best = template;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : undefined;
}

/**
 * Resolve a requested template id to an existing template. Unknown ids are
 * mapped by alias, then by category vocabulary, then by token similarity, and
 * finally to the safest default (a title). Never returns undefined.
 */
export function resolveMotionTemplate(
  requestedId: string,
  options?: ValidateMotionOptions,
): ResolvedTemplate {
  const registry = registryOf(options);
  const requested = String(requestedId ?? '').trim();
  const exact = registry.get(requested);
  if (exact) return { template: exact, repaired: false };

  const lowered = requested.toLowerCase();
  const alias = TEMPLATE_ALIASES[lowered];
  if (alias) {
    const template = registry.get(alias);
    if (template) {
      return {
        template,
        repaired: true,
        message: `unknown template "${requested}"; using "${template.id}"`,
      };
    }
  }

  const tokens = tokenize(requested);
  for (const hint of CATEGORY_HINTS) {
    if (tokens.some((token) => hint.tokens.includes(token))) {
      const categoryDefault = pickCategoryDefault(registry, hint.category);
      if (categoryDefault) {
        return {
          template: categoryDefault,
          repaired: true,
          message: `unknown template "${requested}"; using ${hint.category} default "${categoryDefault.id}"`,
        };
      }
    }
  }

  const tokenMatch = pickTokenMatch(registry, tokens);
  if (tokenMatch) {
    return {
      template: tokenMatch,
      repaired: true,
      message: `unknown template "${requested}"; using closest match "${tokenMatch.id}"`,
    };
  }

  const fallback = registry.get(FALLBACK_TEMPLATE_ID) ?? registry.list()[0];
  if (!fallback) throw new Error('Motion registry is empty; no template can be used as a fallback.');
  return {
    template: fallback,
    repaired: true,
    message: `unknown template "${requested}"; using safest default "${fallback.id}"`,
  };
}

function formatValue(value: MotionParamValue): string {
  return JSON.stringify(value);
}

function repairParam(param: MotionParam, raw: unknown): { value: MotionParamValue; issue?: MotionValidationIssue } {
  const path = `params.${param.key}`;
  if (raw === undefined || raw === null) {
    return { value: coerceParamValue(param, undefined) };
  }
  const value = coerceParamValue(param, raw);
  switch (param.type) {
    case 'text': {
      if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') {
        return { value, issue: { path, message: `expected text, got ${typeof raw}; using default ${formatValue(value)}` } };
      }
      if (String(raw) !== String(value)) {
        return { value, issue: { path, message: `text was cleaned/truncated; using ${formatValue(value)}` } };
      }
      return { value };
    }
    case 'number': {
      const numeric = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(numeric)) {
        return { value, issue: { path, message: `expected a number, got ${formatValue(String(raw))}; using ${value}` } };
      }
      if (numeric !== value) {
        return { value, issue: { path, message: `clamped/snapped ${numeric} to ${value}` } };
      }
      return { value };
    }
    case 'boolean': {
      if (typeof raw !== 'boolean') {
        const normalised = coerceParamValue(param, raw);
        return { value, issue: { path, message: `expected true/false; using ${String(normalised)}` } };
      }
      return { value };
    }
    case 'select': {
      const options = param.options ?? [];
      if (options.includes(String(raw))) return { value };
      return {
        value,
        issue: {
          path,
          message: `"${String(raw)}" is not one of ${options.join('|')}; using ${formatValue(value)}`,
        },
      };
    }
    case 'color': {
      if (typeof raw === 'string' && isCssColor(raw)) return { value };
      return { value, issue: { path, message: `invalid colour ${formatValue(String(raw))}; using ${formatValue(value)}` } };
    }
    default:
      return { value };
  }
}

function parseEase(value: unknown, fallback: EaseName, path: string): { value: EaseName; issue?: MotionValidationIssue } {
  if (typeof value === 'string' && EASE_SET.has(value)) return { value: value as EaseName };
  if (value === undefined || value === null) return { value: fallback };
  return { value: fallback, issue: { path, message: `unknown easing ${formatValue(String(value))}; using "${fallback}"` } };
}

function repairStyle(
  raw: unknown,
  issues: MotionValidationIssue[],
): Record<string, string | number | boolean> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) {
    issues.push({ path: 'style', message: 'style must be an object; ignored' });
    return undefined;
  }
  const style: Record<string, string | number | boolean> = {};
  let kept = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (kept >= MAX_STYLE_KEYS) {
      issues.push({ path: `style.${key}`, message: `more than ${MAX_STYLE_KEYS} style overrides; dropped` });
      continue;
    }
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        issues.push({ path: `style.${key}`, message: 'style value is not finite; dropped' });
        continue;
      }
      style[key] = value;
      kept += 1;
    } else {
      issues.push({ path: `style.${key}`, message: 'style values must be string/number/boolean; dropped' });
    }
  }
  return Object.keys(style).length > 0 ? style : undefined;
}

/**
 * Validate and repair a partial/unknown MotionInstance. Never throws for bad
 * input shape; the returned instance is always drawable.
 */
export function validateMotionInstance(
  raw: unknown,
  options?: ValidateMotionOptions,
): ValidateMotionResult {
  const issues: MotionValidationIssue[] = [];
  const registry = registryOf(options);
  const fallbackTemplate = registry.get(FALLBACK_TEMPLATE_ID) ?? registry.list()[0];
  if (!fallbackTemplate) throw new Error('Motion registry is empty; cannot validate.');

  if (!isRecord(raw)) {
    issues.push({ path: '', message: 'motion instance must be an object; using defaults' });
    return finalise(defaultMotionInstance(fallbackTemplate.id, options), issues);
  }

  const rawTemplateId = raw.templateId;
  // The two programmatic engines carry their own payload and their own
  // parameter schema, so they validate against that instead of a built-in
  // template declaration.
  if (rawTemplateId === CUSTOM_SCENE_TEMPLATE_ID || rawTemplateId === CUSTOM_SCRIPT_TEMPLATE_ID) {
    return validateProgrammaticInstance(rawTemplateId, raw, issues, options);
  }
  let template: MotionTemplate;
  if (typeof rawTemplateId === 'string' && rawTemplateId.trim()) {
    const resolved = resolveMotionTemplate(rawTemplateId, options);
    template = resolved.template;
    if (resolved.repaired && resolved.message) {
      issues.push({ path: 'templateId', message: resolved.message });
    }
  } else {
    template = fallbackTemplate;
    issues.push({
      path: 'templateId',
      message: `missing templateId; using "${template.id}"`,
    });
  }

  const rawParams = isRecord(raw.params) ? raw.params : {};
  if (raw.params !== undefined && !isRecord(raw.params)) {
    issues.push({ path: 'params', message: 'params must be an object; using template defaults' });
  }
  const declared = new Map(template.params.map((param) => [param.key, param]));
  const params: Record<string, MotionParamValue> = {};
  for (const [key, value] of Object.entries(rawParams)) {
    if (!declared.has(key)) {
      issues.push({ path: `params.${key}`, message: `unknown param removed (template is "${template.id}")` });
    }
  }
  for (const param of template.params) {
    const rawValue = Object.prototype.hasOwnProperty.call(rawParams, param.key)
      ? rawParams[param.key]
      : undefined;
    const repaired = repairParam(param, rawValue);
    if (repaired.issue) issues.push(repaired.issue);
    params[param.key] = repaired.value;
  }

  const inResult = parseEase(raw.in, DEFAULT_EASE_IN, 'in');
  if (inResult.issue) issues.push(inResult.issue);
  const outResult = parseEase(raw.out, DEFAULT_EASE_OUT, 'out');
  if (outResult.issue) issues.push(outResult.issue);

  const style = repairStyle(raw.style, issues);

  const instance: MotionInstance = {
    templateId: template.id,
    params,
    in: inResult.value,
    out: outResult.value,
  };
  if (style) instance.style = style;
  return finalise(instance, issues);
}

/** Max free-form params kept on a programmatic instance beyond the declared schema. */
const MAX_PROGRAMMATIC_PARAMS = 64;

/**
 * Mode 1 ('custom-scene-dsl') and Mode 2 ('custom-code-script') instances.
 *
 * Their drawable payload declares which parameters the Inspector may edit; any
 * extra primitive param is kept as well, because a generated script or scene is
 * free to read keys it invented. A custom instance with no usable payload is not
 * drawable at all, so it degrades to the safest built-in template with an
 * explicit issue instead of rendering an empty frame.
 */
function validateProgrammaticInstance(
  templateId: string,
  raw: Record<string, unknown>,
  issues: MotionValidationIssue[],
  options?: ValidateMotionOptions,
): ValidateMotionResult {
  const isScene = templateId === CUSTOM_SCENE_TEMPLATE_ID;
  const payloadPath = isScene ? 'sceneSpec' : 'scriptModule';
  const sceneSpec = isScene ? sanitiseSceneSpec(raw.sceneSpec) : undefined;
  const scriptModule = isScene ? undefined : sanitiseScriptModule(raw.scriptModule);
  const payload = sceneSpec ?? scriptModule;

  const inResult = parseEase(raw.in, DEFAULT_EASE_IN, 'in');
  const outResult = parseEase(raw.out, DEFAULT_EASE_OUT, 'out');
  const style = repairStyle(raw.style, issues);

  if (!payload) {
    issues.push({
      path: payloadPath,
      message: `"${templateId}" needs a valid ${payloadPath}; using the safest built-in template instead`,
    });
    const fallback = validateMotionInstance(
      {
        templateId: FALLBACK_TEMPLATE_ID,
        params: isRecord(raw.params) ? (raw.params as MotionInstance['params']) : {},
        in: inResult.value,
        out: outResult.value,
        ...(style ? { style } : {}),
      },
      options,
    );
    return finalise(fallback.instance, [...issues, ...fallback.issues]);
  }

  const rawParams = isRecord(raw.params) ? raw.params : {};
  const params: Record<string, MotionParamValue> = {};
  const declaredKeys = new Set<string>();
  for (const param of payload.paramSchema ?? []) {
    declaredKeys.add(param.key);
    const repaired = repairParam(param, rawParams[param.key]);
    if (repaired.issue) issues.push(repaired.issue);
    params[param.key] = repaired.value;
  }
  let extras = 0;
  for (const [key, value] of Object.entries(rawParams)) {
    if (declaredKeys.has(key)) continue;
    if (typeof value === 'string') {
      // kept as-is
    } else if (typeof value === 'boolean') {
      // kept as-is
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      // kept as-is
    } else {
      continue;
    }
    if (extras >= MAX_PROGRAMMATIC_PARAMS) {
      issues.push({
        path: `params.${key}`,
        message: `programmatic clips keep at most ${MAX_PROGRAMMATIC_PARAMS} undeclared params; dropped`,
      });
      continue;
    }
    params[key] = value as MotionParamValue;
    extras += 1;
  }

  const instance: MotionInstance = {
    templateId,
    params,
    in: inResult.value,
    out: outResult.value,
  };
  if (style) instance.style = style;
  if (sceneSpec) instance.sceneSpec = sceneSpec;
  if (scriptModule) instance.scriptModule = scriptModule;
  return finalise(instance, issues);
}

function finalise(instance: MotionInstance, issues: MotionValidationIssue[]): ValidateMotionResult {
  return {
    instance,
    issues,
    warnings: issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)),
    ok: issues.length === 0,
  };
}

/** Fully-populated defaults for a template (params at their declared defaults). */
export function defaultMotionInstance(
  templateId: string,
  options?: ValidateMotionOptions,
): MotionInstance {
  const { template } = resolveMotionTemplate(templateId, options);
  return {
    templateId: template.id,
    params: paramDefaults(template.params),
    in: DEFAULT_EASE_IN,
    out: DEFAULT_EASE_OUT,
  };
}

/** Create a repaired instance from `templateId` + a partial instance. */
export function createMotionInstance(
  templateId: string,
  overrides: Partial<Omit<MotionInstance, 'templateId'>> = {},
  options?: ValidateMotionOptions,
): ValidateMotionResult {
  return validateMotionInstance({ ...overrides, templateId }, options);
}

/** Clamp a requested duration to the template's declared range. */
export function clampMotionDuration(templateId: string, seconds: number): number {
  const { template } = resolveMotionTemplate(templateId);
  const numeric = Number(seconds);
  const fallback = template.defaultDuration;
  if (!Number.isFinite(numeric)) return fallback;
  return clamp(numeric, template.minDuration, template.maxDuration);
}

/** Duration contract for a template (for the UI sliders and the AI planner). */
export function motionDurationRange(templateId: string): MotionDurationRange {
  const { template } = resolveMotionTemplate(templateId);
  return {
    min: template.minDuration,
    max: template.maxDuration,
    default: template.defaultDuration,
  };
}

/** Repair just a params bag for a template (used by partial edit ops). */
export function repairMotionParams(
  templateId: string,
  rawParams: unknown,
  options?: ValidateMotionOptions,
): { params: Record<string, MotionParamValue>; issues: MotionValidationIssue[] } {
  const result = validateMotionInstance(
    { templateId, params: isRecord(rawParams) ? rawParams : {} },
    options,
  );
  return { params: result.instance.params, issues: result.issues };
}
