/**
 * Skill frontmatter parsing + schema validation.
 *
 * A skill is a markdown file whose frontmatter holds the always-loaded surface:
 * `name`, `description` (a literal list of the user phrasings that trigger it),
 * `version`, and an optional `tools` list used for planner-overlap scoring. The body
 * carries taste and verification guidance only.
 *
 * The parser is hand-written on purpose: the supported YAML subset is tiny and fixed,
 * so a dependency would add supply-chain surface for no expressive gain, and a strict
 * parser can reject unknown keys instead of ignoring a typo.
 *
 * Everything here is pure - no fs, no network, no environment reads - so the same
 * records are produced in the browser bundle, the Android bundle and tests.
 */

/** Hard limit for one SKILL.md file. The loader fails loudly above it. */
export const SKILL_MAX_BYTES = 6_144;

/** Minimum number of trigger phrasings a description must carry. */
export const MIN_TRIGGER_COUNT = 3;

/** Per-trigger length bounds, in characters. */
export const MIN_TRIGGER_LENGTH = 4;
export const MAX_TRIGGER_LENGTH = 200;

/** Directory-name / frontmatter-name shape: lowercase words joined by single hyphens. */
export const SKILL_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** `1`, `1.0`, `1.0.0` - deliberately stricter than a free-form string. */
export const SKILL_VERSION_PATTERN = /^\d+(?:\.\d+){0,2}$/;

/** Agent tool names are snake_case. */
export const SKILL_TOOL_PATTERN = /^[a-z][a-z0-9_]*$/;

export const MAX_SKILL_TOOLS = 12;

/** A body shorter than this is a stub, not a skill. */
export const MIN_BODY_BYTES = 40;

/** Markdown links of the form `references/<file>.md` are the only reference protocol. */
export const REFERENCE_PATH_PATTERN = /references\/([A-Za-z0-9][A-Za-z0-9._-]*\.md)/g;

export const SKILL_REQUIRED_KEYS: readonly string[] = ['name', 'description', 'version'];
export const SKILL_ALLOWED_KEYS: readonly string[] = ['name', 'description', 'version', 'tools'];

/** One selectable skill, already validated. */
export interface SkillRecord {
  /** Frontmatter `name`; always equal to the directory slug. */
  name: string;
  /** Directory name the file was loaded from. */
  slug: string;
  /** Normalised version string, e.g. "1" or "1.0.0". */
  version: string;
  /** Raw description block, one trigger phrasing per line. */
  description: string;
  /** Description split into individual trigger phrasings. */
  triggers: readonly string[];
  /** Agent tool names this skill pairs with (may be empty). */
  tools: readonly string[];
  /** Markdown below the frontmatter. */
  body: string;
  /** UTF-8 size of `body`, for the prompt budget. */
  bodyBytes: number;
  /** `references/<file>.md` paths the body links, deduped and sorted. */
  linkedReferences: readonly string[];
}

export type SkillParseResult =
  | { ok: true; skill: SkillRecord }
  | { ok: false; errors: readonly string[] };

export interface FrontmatterParseResult {
  ok: boolean;
  data: Record<string, string>;
  body: string;
  errors: readonly string[];
}

/** UTF-8 byte length. TextEncoder exists in every runtime this code ships to. */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Deterministic, deliberately crude prompt-cost estimate: four characters per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Split a description block into trigger phrasings, tolerating a leading `-`/`*`. */
export function splitTriggers(description: string): string[] {
  return description
    .split('\n')
    .map((line) => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter((line) => line.length > 0);
}

/** Absolute link paths (`references/x.md`) the body mentions, sorted for stability. */
export function extractReferenceLinks(body: string): string[] {
  const found = new Set<string>();
  // The regex is global; exec in a loop keeps this free of lastIndex surprises when
  // callers share the module-level pattern.
  const pattern = new RegExp(REFERENCE_PATH_PATTERN.source, 'g');
  let match = pattern.exec(body);
  while (match) {
    found.add(`references/${match[1]}`);
    match = pattern.exec(body);
  }
  return [...found].sort();
}

function hasOwn(record: Record<string, string>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/**
 * Re-assemble a YAML block scalar.
 *
 * `|` keeps line breaks, `>` folds consecutive lines into one and keeps blank lines as
 * paragraph breaks. Trailing blank lines are dropped in both cases, so `|-` and `|+`
 * behave like `|` here; the caller always trims.
 */
function assembleBlock(collected: readonly string[], literal: boolean): string {
  let start = 0;
  let end = collected.length;
  while (start < end && collected[start].trim() === '') start += 1;
  while (end > start && collected[end - 1].trim() === '') end -= 1;
  const block = collected.slice(start, end);
  if (block.length === 0) return '';

  let indent = Number.POSITIVE_INFINITY;
  for (const line of block) {
    if (line.trim() === '') continue;
    const leading = /^[ \t]*/.exec(line)?.[0].length ?? 0;
    if (leading < indent) indent = leading;
  }
  const stripped = block.map((line) => (line.trim() === '' ? '' : line.slice(indent)));

  if (literal) return stripped.join('\n');
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const line of stripped) {
    if (line === '') {
      if (current.length > 0) {
        paragraphs.push(current.join(' '));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) paragraphs.push(current.join(' '));
  return paragraphs.join('\n');
}

/**
 * Parse the `---` delimited frontmatter. Returns every problem it finds instead of the
 * first, because a skill author usually has more than one typo at a time.
 */
export function parseFrontmatter(raw: string): FrontmatterParseResult {
  const errors: string[] = [];
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');

  let index = 0;
  while (index < lines.length && lines[index].trim() === '') index += 1;
  if (index >= lines.length || lines[index].trim() !== '---') {
    return {
      ok: false,
      data: {},
      body: '',
      errors: ['frontmatter: SKILL.md must open with a "---" line.'],
    };
  }
  index += 1;

  const data: Record<string, string> = {};
  let closed = false;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === '---') {
      index += 1;
      closed = true;
      break;
    }
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      index += 1;
      continue;
    }
    const match = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/.exec(line);
    if (!match) {
      errors.push(`frontmatter: line ${index + 1} is not "key: value" (got "${line.trim().slice(0, 48)}").`);
      index += 1;
      continue;
    }
    const key = match[1];
    const rest = match[2];
    const blockMatch = /^\s*([|>])[-+]?\s*$/.exec(rest);
    let value: string;

    if (blockMatch) {
      const literal = blockMatch[1] === '|';
      const collected: string[] = [];
      index += 1;
      while (index < lines.length && lines[index].trim() !== '---') {
        const blockLine = lines[index];
        if (blockLine.trim() === '') {
          collected.push('');
          index += 1;
          continue;
        }
        // A dedented line ends the block scalar; the outer loop resumes there.
        if (!/^[ \t]/.test(blockLine)) break;
        collected.push(blockLine);
        index += 1;
      }
      value = assembleBlock(collected, literal);
    } else {
      value = rest.trim();
      const quoted =
        value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")));
      if (quoted) value = value.slice(1, -1);
      index += 1;
    }

    if (hasOwn(data, key)) {
      errors.push(`frontmatter: duplicate key "${key}".`);
      continue;
    }
    data[key] = value;
  }

  if (!closed) {
    errors.push('frontmatter: missing closing "---" line.');
    return { ok: false, data, body: '', errors };
  }

  const body = lines.slice(index).join('\n').trim();
  return { ok: errors.length === 0, data, body, errors };
}

/**
 * Parse and validate one SKILL.md.
 *
 * `slug` is the directory name; it must equal the frontmatter `name` so a renamed folder
 * cannot silently desynchronise the selector's explicit-mention path from the file.
 */
export function parseSkillMarkdown(raw: string, slug: string): SkillParseResult {
  const errors: string[] = [];
  const parsed = parseFrontmatter(raw);
  errors.push(...parsed.errors);
  const data = parsed.data;

  for (const key of Object.keys(data)) {
    if (!SKILL_ALLOWED_KEYS.includes(key)) {
      errors.push(`frontmatter: unknown key "${key}" (allowed: ${SKILL_ALLOWED_KEYS.join(', ')}).`);
    }
  }
  for (const key of SKILL_REQUIRED_KEYS) {
    if (!hasOwn(data, key)) errors.push(`frontmatter: missing required key "${key}".`);
  }

  const rawBytes = utf8Bytes(raw);
  if (rawBytes > SKILL_MAX_BYTES) {
    errors.push(`SKILL.md is ${rawBytes} bytes, over the ${SKILL_MAX_BYTES}-byte per-file limit.`);
  }

  const name = data.name ?? '';
  if (name && !SKILL_NAME_PATTERN.test(name)) {
    errors.push(`frontmatter: name "${name}" must be lowercase words joined by single hyphens.`);
  }
  if (name && name !== slug) {
    errors.push(`frontmatter: name "${name}" does not match its directory "${slug}".`);
  }

  const version = data.version ?? '';
  if (version && !SKILL_VERSION_PATTERN.test(version)) {
    errors.push(`frontmatter: version "${version}" must be digits with up to two dot groups.`);
  }

  const description = data.description ?? '';
  const triggers = splitTriggers(description);
  if (description) {
    if (triggers.length < MIN_TRIGGER_COUNT) {
      errors.push(
        `frontmatter: description needs at least ${MIN_TRIGGER_COUNT} trigger phrasings, one per line (found ${triggers.length}).`,
      );
    }
    for (const trigger of triggers) {
      if (trigger.length < MIN_TRIGGER_LENGTH || trigger.length > MAX_TRIGGER_LENGTH) {
        errors.push(
          `frontmatter: trigger "${trigger.slice(0, 48)}" must be ${MIN_TRIGGER_LENGTH}-${MAX_TRIGGER_LENGTH} characters.`,
        );
      }
    }
  }

  const tools: string[] = [];
  if (hasOwn(data, 'tools')) {
    for (const candidate of (data.tools ?? '').split(',')) {
      const tool = candidate.trim();
      if (!tool) continue;
      if (!SKILL_TOOL_PATTERN.test(tool)) {
        errors.push(`frontmatter: tool "${tool}" must be a snake_case agent tool name.`);
        continue;
      }
      if (!tools.includes(tool)) tools.push(tool);
    }
    if (tools.length > MAX_SKILL_TOOLS) {
      errors.push(`frontmatter: at most ${MAX_SKILL_TOOLS} tools, found ${tools.length}.`);
    }
  }

  const body = parsed.body;
  const bodyBytes = utf8Bytes(body);
  if (bodyBytes < MIN_BODY_BYTES) {
    errors.push(`body is ${bodyBytes} bytes; a skill body needs at least ${MIN_BODY_BYTES}.`);
  }
  if (bodyBytes > SKILL_MAX_BYTES) {
    errors.push(`body is ${bodyBytes} bytes, over the ${SKILL_MAX_BYTES}-byte limit.`);
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    skill: {
      name,
      slug,
      version,
      description,
      triggers,
      tools,
      body,
      bodyBytes,
      linkedReferences: extractReferenceLinks(body),
    },
  };
}

/** Thrown by the eager index build so a broken skill cannot ship silently. */
export class SkillLoadError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Skill library failed to load:\n- ${problems.join('\n- ')}`);
    this.name = 'SkillLoadError';
    this.problems = problems;
  }
}
