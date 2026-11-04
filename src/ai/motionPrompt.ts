/**
 * "Add a lower third with my name at 0:04" → a validated MotionInstance + a
 * real `add_motion` EditOp.
 *
 * The AI is only allowed to choose from the real motion template registry and
 * real template parameters. This module parses the user's phrase, picks a
 * template that actually exists, fills/clamps params from the template metadata,
 * and returns an honest warning list when it cannot know something (for example
 * the user said "my name" but no name was given).
 */
import type { AddMotionOp, EaseName, MotionInstance, Project } from '../core/types';
import type { MotionCategory, MotionParam, MotionRegistry, MotionTemplate } from '../motion/types';
import { AiError } from './errors';
import type { PromptMotionTemplate } from './prompt';

let injectedRegistry: MotionRegistry | null = null;

/** App composition (or a settings screen) provides the real motion registry once. */
export function setMotionRegistry(registry: MotionRegistry | null): void {
  injectedRegistry = registry;
}

export function getMotionRegistry(): MotionRegistry | null {
  return injectedRegistry;
}

// ---------------------------------------------------------------------------
// Phrase parsing
// ---------------------------------------------------------------------------

/** Parse `0:04`, `1:02.5`, `at 4`, `@4s` into seconds. Returns null when absent. */
export function parseTimecode(text: string): number | null {
  const phrase = text.trim();
  const mmss = /(?:^|[\s@])at\s+(\d{1,3}):(\d{1,2}(?:\.\d+)?)/i.exec(phrase) ?? /(?:^|\s)(\d{1,3}):(\d{1,2}(?:\.\d+)?)(?:\s|$)/.exec(phrase);
  if (mmss) {
    const minutes = Number(mmss[1]);
    const seconds = Number(mmss[2]);
    if (Number.isFinite(minutes) && Number.isFinite(seconds) && seconds < 60) {
      return Math.round((minutes * 60 + seconds) * 1000) / 1000;
    }
  }
  const atSeconds = /(?:^|\s)(?:at|@)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|seconds?)?(?:\s|$)/i.exec(phrase);
  if (atSeconds) {
    const value = Number(atSeconds[1]);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

/** Parse a duration phrase: `for 3 seconds`, `duration 2.5s`. */
export function parseDurationPhrase(text: string): number | null {
  const match = /(?:for|lasting|duration)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\b/i.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function extractQuotedText(phrase: string): string | null {
  const patterns = [/"([^"]{1,120})"/, /'([^']{1,120})'/, /“([^”]{1,120})”/];
  for (const pattern of patterns) {
    const match = pattern.exec(phrase);
    if (match && match[1].trim()) return match[1].trim();
  }
  return null;
}

/** Pull the text the user wants shown, or null when they did not say. */
export function extractMotionText(phrase: string): string | null {
  const quoted = extractQuotedText(phrase);
  if (quoted) return quoted;
  const saying = /(?:saying|that says|reading|with text|text reading|text)\s*[:\-]?\s+(.+)$/i.exec(phrase);
  if (saying) {
    const candidate = stripTimingFragments(saying[1]);
    if (candidate.length > 0) return candidate;
  }
  const named = /(?:with\s+(?:my|the)\s+name|name)\s*[:\-]?\s+([A-Za-z][A-Za-z .'’-]{0,60})/i.exec(phrase);
  if (named) {
    const candidate = stripTimingFragments(named[1]);
    if (candidate.length > 0 && !/^(at|for|on|in)$/i.test(candidate)) return candidate;
  }
  return null;
}

function stripTimingFragments(text: string): string {
  return text
    .replace(/\b(?:at|@)\s*\d{1,3}:\d{1,2}(?:\.\d+)?\b/gi, '')
    .replace(/\b(?:at|@)\s*\d+(?:\.\d+)?\s*(?:s|sec|seconds?)?\b/gi, '')
    .replace(/\bfor\s+\d+(?:\.\d+)?\s*(?:s|sec|seconds?)\b/gi, '')
    // The capture can grab a dangling preposition ("…name at"); drop it.
    .replace(/\s+\b(?:at|for|on|in|with)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[.,;]+$/g, '')
    .trim();
}

export interface MotionIntent {
  category?: MotionCategory;
  /** preferred template ids in priority order */
  templateIds: string[];
  /** why this intent was chosen (for warnings/debug UI) */
  matched: string;
}

const INTENT_RULES: { pattern: RegExp; category: MotionCategory; templateIds: string[]; matched: string }[] = [
  { pattern: /lower[\s-]?third|lower[\s-]?3rd|name\s?bar|name\s?tag/i, category: 'lower-third', templateIds: ['lower-third', 'nameplate'], matched: 'lower third' },
  { pattern: /nameplate|name\s?plate|name\s?card/i, category: 'lower-third', templateIds: ['nameplate', 'lower-third'], matched: 'nameplate' },
  { pattern: /subtitle|caption\s?bar/i, category: 'caption', templateIds: ['subtitle-bar'], matched: 'subtitle bar' },
  { pattern: /quote|testimonial/i, category: 'title', templateIds: ['quote-card', 'kinetic-title'], matched: 'quote card' },
  { pattern: /stat|counter|metric|number\s?counter|data/i, category: 'data', templateIds: ['stat-counter'], matched: 'stat counter' },
  { pattern: /chapter|section\s?marker|part\s?\d/i, category: 'title', templateIds: ['chapter-marker'], matched: 'chapter marker' },
  { pattern: /end\s?card|outro|subscribe|cta/i, category: 'end-card', templateIds: ['end-card', 'cta-subscribe'], matched: 'end card' },
  { pattern: /callout|arrow|point\s?at/i, category: 'callout', templateIds: ['callout-arrow', 'cursor-highlight'], matched: 'callout' },
  { pattern: /cursor|highlight\s?(?:circle|spot)|spotlight/i, category: 'callout', templateIds: ['cursor-highlight', 'callout-arrow'], matched: 'cursor highlight' },
  { pattern: /progress\s?bar/i, category: 'data', templateIds: ['progress-bar'], matched: 'progress bar' },
  { pattern: /logo|watermark|bug/i, category: 'overlay', templateIds: ['logo-bug'], matched: 'logo bug' },
  { pattern: /freeze|zoom\s?callout/i, category: 'callout', templateIds: ['freeze-zoom-callout'], matched: 'freeze zoom callout' },
  { pattern: /flash|beat\s?flash|whip/i, category: 'transition', templateIds: ['beat-flash'], matched: 'beat flash' },
  { pattern: /kinetic|title\s?card|opening\s?title|title/i, category: 'title', templateIds: ['kinetic-title'], matched: 'title' },
];

/** Detect the motion intent of a phrase (category + preferred real template ids). */
export function detectMotionIntent(phrase: string): MotionIntent {
  for (const rule of INTENT_RULES) {
    if (rule.pattern.test(phrase)) {
      return { category: rule.category, templateIds: rule.templateIds, matched: rule.matched };
    }
  }
  return { templateIds: [], matched: 'unspecified motion graphic' };
}

// ---------------------------------------------------------------------------
// Template + params
// ---------------------------------------------------------------------------

function findTemplate(registry: MotionRegistry, intent: MotionIntent, phrase: string): MotionTemplate {
  for (const id of intent.templateIds) {
    const found = registry.get(id);
    if (found) return found;
  }
  // Category fallback to the nearest available template of the intended kind.
  if (intent.category) {
    const sameCategory = registry.list().filter((template) => template.category === intent.category);
    if (sameCategory.length > 0) return sameCategory[0];
  }
  // Generic "add a motion graphic" with no category: use the first title template.
  const titles = registry.list().filter((template) => template.category === 'title');
  if (titles.length > 0 && intent.templateIds.length === 0) return titles[0];
  const available = registry.list().map((template) => template.id);
  throw new AiError(
    'unsupported',
    available.length > 0
      ? `I could not match "${truncatePhrase(phrase)}" to a motion template. Available templates: ${available.slice(0, 20).join(', ')}.`
      : 'No motion templates are available in this build.',
  );
}

function truncatePhrase(phrase: string): string {
  const clean = phrase.trim();
  return clean.length > 60 ? `${clean.slice(0, 57)}…` : clean;
}

function coerceParam(param: MotionParam, value: string | number | boolean, warnings: string[]): string | number | boolean {
  if (param.type === 'number') {
    const numeric = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(numeric)) {
      warnings.push(`Ignored "${String(value)}" for ${param.key}: it is not a number.`);
      return param.default;
    }
    let result = numeric;
    if (param.min !== undefined) result = Math.max(param.min, result);
    if (param.max !== undefined) result = Math.min(param.max, result);
    if (result !== numeric) warnings.push(`Clamped ${param.key} to the template range (${result}).`);
    return result;
  }
  if (param.type === 'boolean') {
    if (typeof value === 'boolean') return value;
    const normalized = String(value).toLowerCase();
    if (['true', 'yes', 'on'].includes(normalized)) return true;
    if (['false', 'no', 'off'].includes(normalized)) return false;
    warnings.push(`Ignored "${String(value)}" for ${param.key}: expected true/false.`);
    return param.default;
  }
  if (param.type === 'select' && param.options && param.options.length > 0) {
    const text = String(value);
    if (param.options.includes(text)) return text;
    warnings.push(`"${text}" is not an option for ${param.key}; kept the default "${String(param.default)}".`);
    return param.default;
  }
  return String(value);
}

/** Fill missing params from template defaults, then coerce user-provided ones. */
export function buildMotionParams(
  template: MotionTemplate,
  phrase: string,
  explicit: Record<string, string | number | boolean> = {},
  warnings: string[] = [],
): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {};
  for (const param of template.params) params[param.key] = param.default;

  const wantsText = /text|title|name|saying|label|caption/i.test(phrase);
  const text = explicit.text ?? (wantsText ? extractMotionText(phrase) : null);
  if (text !== null && text !== undefined && text !== '') {
    const textParam = template.params.find((param) => param.key === 'text' || param.type === 'text');
    if (textParam) params[textParam.key] = coerceParam(textParam, text, warnings);
    else warnings.push('This template has no text parameter; the requested text was ignored.');
  } else if (template.params.some((param) => param.type === 'text')) {
    warnings.push('No display text was found in the request — the template default is used; edit it before applying.');
  }

  for (const [key, value] of Object.entries(explicit)) {
    if (key === 'text' && text !== null && text !== undefined && text !== '') continue;
    const param = template.params.find((entry) => entry.key === key);
    if (!param) {
      warnings.push(`"${key}" is not a parameter of template "${template.id}"; ignored.`);
      continue;
    }
    params[key] = coerceParam(param, value, warnings);
  }

  // Gentle position wording support: only when the template exposes such a param.
  const positionParam = template.params.find(
    (param) => /^(position|align|placement|corner)$/i.test(param.key) && param.type === 'select' && param.options?.length,
  );
  if (positionParam?.options) {
    const options = positionParam.options;
    const hint = /top/i.test(phrase)
      ? options.find((option) => /top/i.test(option))
      : /bottom/i.test(phrase)
        ? options.find((option) => /bottom/i.test(option))
        : /center|middle/i.test(phrase)
          ? options.find((option) => /center|middle/i.test(option))
          : undefined;
    if (hint) params[positionParam.key] = hint;
  }

  return params;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export interface MotionPhraseOptions {
  /** registry override; falls back to the injected singleton */
  registry?: MotionRegistry;
  /** project used to pick the overlay track id */
  project?: Project;
  /** timeline position to use when the phrase has no time (usually the playhead) */
  defaultTime?: number;
  /** explicit param overrides (inspector values) */
  params?: Record<string, string | number | boolean>;
  /** explicit track id override */
  trackId?: string;
  /** explicit duration override in seconds */
  duration?: number;
}

export interface MotionPhraseResult {
  instance: MotionInstance;
  op: AddMotionOp;
  warnings: string[];
  templateId: string;
  templateName: string;
  matchedIntent: string;
  /** parsed phrase time, if any */
  phraseTime: number | null;
}

function resolveRegistry(options: MotionPhraseOptions): MotionRegistry {
  const registry = options.registry ?? injectedRegistry;
  if (!registry) {
    throw new AiError(
      'config',
      'Motion templates are not loaded yet. Open the Motion studio once (or wire setMotionRegistry in the app) and try again.',
    );
  }
  return registry;
}

/**
 * Turn a phrase like "add a lower third with my name at 0:04" into a validated
 * MotionInstance and an `add_motion` EditOp for the real template registry.
 */
export function motionPhraseToOp(phrase: string, options: MotionPhraseOptions = {}): MotionPhraseResult {
  const clean = phrase.trim();
  if (!clean) throw new AiError('invalid', 'Describe the motion graphic you want to add.');
  const registry = resolveRegistry(options);
  const warnings: string[] = [];
  const intent = detectMotionIntent(clean);
  const template = findTemplate(registry, intent, clean);

  const phraseTime = parseTimecode(clean);
  const start = Math.max(0, options.defaultTime ?? 0);
  const explicitDuration = options.duration ?? parseDurationPhrase(clean) ?? template.defaultDuration;
  const duration = Math.max(template.minDuration, Math.min(template.maxDuration, explicitDuration));
  if (duration !== explicitDuration) {
    warnings.push(
      `Duration clamped to the "${template.id}" range (${template.minDuration}-${template.maxDuration}s).`,
    );
  }

  const params = buildMotionParams(template, clean, options.params ?? {}, warnings);
  const easeIn: EaseName = 'easeOut';
  const easeOut: EaseName = 'easeIn';
  const instance: MotionInstance = { templateId: template.id, params, in: easeIn, out: easeOut };

  let trackId = options.trackId;
  if (!trackId && options.project) {
    const overlay = options.project.tracks.find((track) => track.kind === 'overlay');
    trackId = overlay?.id;
  }

  if (phraseTime === null) {
    warnings.push(
      options.defaultTime !== undefined
        ? `No time was given in the phrase; placed at ${options.defaultTime}s.`
        : 'No time was given in the phrase; placed at the start of the timeline.',
    );
  }

  const op: AddMotionOp = {
    op: 'add_motion',
    templateId: template.id,
    start: phraseTime ?? start,
    duration: Math.round(duration * 1000) / 1000,
    params,
    ...(trackId ? { trackId } : {}),
  };

  if (intent.matched !== template.name && intent.matched !== 'unspecified motion graphic') {
    warnings.push(`Matched "${intent.matched}" to the "${template.name}" template.`);
  }

  return {
    instance,
    op,
    warnings,
    templateId: template.id,
    templateName: template.name,
    matchedIntent: intent.matched,
    phraseTime,
  };
}

// ---------------------------------------------------------------------------
// Planner/chat integration helpers
// ---------------------------------------------------------------------------

/** Compact metadata for the AI prompt (planner only sees real templates). */
export function motionTemplatesForPrompt(registry: MotionRegistry | null | undefined): PromptMotionTemplate[] {
  if (!registry) return [];
  return registry.list().map((template) => ({
    id: template.id,
    name: template.name,
    category: template.category,
    description: template.description,
    defaultDuration: template.defaultDuration,
    minDuration: template.minDuration,
    maxDuration: template.maxDuration,
    params: template.params,
  }));
}

/** Human-readable catalog for a chat prompt ("what motion templates exist?"). */
export function formatMotionCatalogForChat(registry: MotionRegistry | null | undefined): string {
  const templates = motionTemplatesForPrompt(registry);
  if (templates.length === 0) return 'No motion templates are available in this build.';
  return templates
    .map((template) => `- ${template.id} (${template.category}) — ${template.description}`)
    .join('\n');
}
