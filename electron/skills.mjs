/**
 * Skill library loader for the Electron main process.
 *
 * The renderer loads the same markdown at build time through Vite `?raw` globs
 * (`src/ai/skills`). Main cannot reach that bundle, so this module parses the same files
 * from disk with the same hand-written frontmatter rules and exposes them to the MCP
 * server as prompts. Keep the schema identical to `src/ai/skills/types.ts`: the smoke test
 * and the unit test both run these files through their own parser, so a divergence shows
 * up as a failed check rather than a silently different library.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Hard limit for one SKILL.md file. */
export const SKILL_MAX_BYTES = 6_144;
export const MIN_TRIGGER_COUNT = 3;
export const MIN_TRIGGER_LENGTH = 4;
export const MAX_TRIGGER_LENGTH = 200;
export const SKILL_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const SKILL_VERSION_PATTERN = /^\d+(?:\.\d+){0,2}$/;
export const SKILL_TOOL_PATTERN = /^[a-z][a-z0-9_]*$/;
export const MAX_SKILL_TOOLS = 12;
export const MIN_BODY_BYTES = 40;
export const SKILL_REQUIRED_KEYS = ['name', 'description', 'version'];
export const SKILL_ALLOWED_KEYS = ['name', 'description', 'version', 'tools'];
export const REFERENCE_PATH_PATTERN = /references\/([A-Za-z0-9][A-Za-z0-9._-]*\.md)/g;

/** The repository `skills/` directory, resolved from this file (works inside asar). */
export const SKILLS_DIR = fileURLToPath(new URL('../skills/', import.meta.url));

function hasOwn(record, key) {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function assembleBlock(collected, literal) {
  let start = 0;
  let end = collected.length;
  while (start < end && collected[start].trim() === '') start += 1;
  while (end > start && collected[end - 1].trim() === '') end -= 1;
  const block = collected.slice(start, end);
  if (block.length === 0) return '';

  let indent = Number.POSITIVE_INFINITY;
  for (const line of block) {
    if (line.trim() === '') continue;
    const leading = /^[ \t]*/.exec(line)[0].length;
    if (leading < indent) indent = leading;
  }
  const stripped = block.map((line) => (line.trim() === '' ? '' : line.slice(indent)));
  if (literal) return stripped.join('\n');

  const paragraphs = [];
  let current = [];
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

/** Parse `---` delimited frontmatter. Returns every problem it finds. */
export function parseFrontmatter(raw) {
  const errors = [];
  const text = String(raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');

  let index = 0;
  while (index < lines.length && lines[index].trim() === '') index += 1;
  if (index >= lines.length || lines[index].trim() !== '---') {
    return { ok: false, data: {}, body: '', errors: ['frontmatter: SKILL.md must open with a "---" line.'] };
  }
  index += 1;

  const data = {};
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
    let value;

    if (blockMatch) {
      const literal = blockMatch[1] === '|';
      const collected = [];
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

export function splitTriggers(description) {
  return description
    .split('\n')
    .map((line) => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter((line) => line.length > 0);
}

export function extractReferenceLinks(body) {
  const found = new Set();
  const pattern = new RegExp(REFERENCE_PATH_PATTERN.source, 'g');
  let match = pattern.exec(body);
  while (match) {
    found.add(`references/${match[1]}`);
    match = pattern.exec(body);
  }
  return [...found].sort();
}

/** Parse and validate one SKILL.md, mirroring `parseSkillMarkdown` on the TS side. */
export function parseSkillMarkdown(raw, slug) {
  const errors = [];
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

  const rawBytes = Buffer.byteLength(String(raw), 'utf8');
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

  const tools = [];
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
  const bodyBytes = Buffer.byteLength(body, 'utf8');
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

/**
 * Read every `skills/<slug>/SKILL.md` next to the app.
 *
 * A missing directory is reported as a problem instead of throwing: a packaged build that
 * shipped without `skills/**` still serves tools, just with no prompts.
 */
export function loadSkillsFromDir(dir = SKILLS_DIR) {
  const skills = [];
  const problems = [];
  if (!existsSync(dir)) {
    return { skills, problems: [`skills directory not found at ${dir}.`] };
  }
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const slug of entries) {
    const file = join(dir, slug, 'SKILL.md');
    if (!existsSync(file)) continue;
    const result = parseSkillMarkdown(readFileSync(file, 'utf8'), slug);
    if (!result.ok) {
      for (const error of result.errors) problems.push(`${slug}: ${error}`);
      continue;
    }
    for (const link of result.skill.linkedReferences) {
      if (!existsSync(join(dir, slug, link))) {
        problems.push(`${slug}: body links "${link}" but no such reference file exists.`);
      }
    }
    skills.push(result.skill);
  }

  skills.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { skills, problems };
}

/** Normalise `easing-catalog` / `references/x.md` to the canonical body link form. */
export function normalizeReferencePath(reference) {
  const clean = String(reference).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const file = clean.startsWith('references/') ? clean.slice('references/'.length) : clean;
  // Accept both `easing-catalog` and `references/easing-catalog.md`.
  return `references/${/\.md$/i.test(file) ? file : `${file}.md`}`;
}

/** Read one reference file, but only when the skill's body already links it. */
export function readSkillReference(skill, reference, dir = SKILLS_DIR) {
  const path = normalizeReferencePath(reference);
  if (!skill.linkedReferences.includes(path)) return null;
  const file = join(dir, skill.slug, path);
  if (!existsSync(file)) return null;
  return readFileSync(file, 'utf8');
}

export function listSkillReferences(skill, dir = SKILLS_DIR) {
  return skill.linkedReferences.map((path) => {
    const file = join(dir, skill.slug, path);
    return { path, available: existsSync(file) };
  });
}

/**
 * Render one skill as the text an MCP client receives from `prompts/get`.
 * Same shape as `renderSkillForPrompt` on the TS side so an agent cannot tell which
 * transport it came through.
 */
export function renderSkillPrompt(skill, options = {}) {
  const lines = [
    `### Skill: ${skill.name} (v${skill.version})`,
    `Applies when the request sounds like: ${skill.triggers.join(' | ')}`,
    '',
    skill.body,
  ];
  if (skill.linkedReferences.length > 0) {
    lines.push('', `Deeper material: ${skill.linkedReferences.join(', ')} (request one with the reference argument).`);
  }
  if (options.context) {
    lines.push('', `Project context supplied by the client: ${String(options.context).slice(0, 2_000)}`);
  }
  if (options.reference && options.referenceText) {
    lines.push('', `## Reference: ${options.reference}`, '', options.referenceText.trim());
  }
  return lines.join('\n');
}