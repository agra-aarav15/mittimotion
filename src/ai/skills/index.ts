/**
 * Build-time skill index.
 *
 * The markdown is pulled in by Vite `?raw` globs, so the skills ship as plain strings in
 * the web bundle, the Android bundle and the Electron renderer with no fs, no fetch and
 * no markdown/YAML dependency at runtime.
 *
 * Bodies are eager (the selector needs the text to score and inject) while
 * `references/*.md` stay lazy: they become separate chunks and are only fetched when a
 * selected skill's body links one. The MCP server reads the same files from disk through
 * `electron/skills.mjs`.
 */
import {
  SkillLoadError,
  parseSkillMarkdown,
  type SkillRecord,
} from './types';

const SKILL_MODULES = import.meta.glob<string>('../../../skills/*/SKILL.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const REFERENCE_MODULES = import.meta.glob<string>('../../../skills/*/references/*.md', {
  query: '?raw',
  import: 'default',
});

/** Glob keys always use forward slashes, including on Windows. */
function moduleKey(slug: string, reference: string): string {
  return `../../../skills/${slug}/${reference}`;
}

function slugFromModulePath(path: string): string | null {
  const match = /(?:^|\/)([^/]+)\/SKILL\.md$/.exec(path.replace(/\\/g, '/'));
  return match ? match[1] : null;
}

export interface SkillIndexBuild {
  skills: readonly SkillRecord[];
  problems: readonly string[];
}

/**
 * Pure index builder, exported so a test can feed it a deliberately broken skill and see
 * the schema rejection instead of a silently dropped entry.
 *
 * `references` are the glob keys of the available reference files; pass them to also
 * validate that every `references/x.md` link in a body resolves.
 */
export function buildSkillIndex(
  modules: Record<string, string>,
  references?: readonly string[],
): SkillIndexBuild {
  const problems: string[] = [];
  const skills: SkillRecord[] = [];
  const seen = new Set<string>();
  const paths = Object.keys(modules).sort();

  for (const path of paths) {
    const slug = slugFromModulePath(path);
    const raw = modules[path];
    if (!slug) {
      problems.push(`${path}: expected a "<slug>/SKILL.md" path.`);
      continue;
    }
    if (typeof raw !== 'string') {
      problems.push(`${path}: expected the raw markdown string (query "?raw" + import "default").`);
      continue;
    }
    const result = parseSkillMarkdown(raw, slug);
    if (!result.ok) {
      for (const error of result.errors) problems.push(`${slug}: ${error}`);
      continue;
    }
    if (seen.has(result.skill.name)) {
      problems.push(`${slug}: duplicate skill name "${result.skill.name}".`);
      continue;
    }
    seen.add(result.skill.name);
    skills.push(result.skill);
  }

  if (references) {
    const available = new Set(references);
    for (const skill of skills) {
      for (const link of skill.linkedReferences) {
        if (!available.has(moduleKey(skill.slug, link))) {
          problems.push(`${skill.slug}: body links "${link}" but no such reference file exists.`);
        }
      }
    }
  }

  skills.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { skills, problems };
}

const built = buildSkillIndex(SKILL_MODULES, Object.keys(REFERENCE_MODULES));

// A malformed skill is a build-time bug: fail at import rather than shipping a library
// that silently lost an entry.
if (built.problems.length > 0) {
  throw new SkillLoadError(built.problems);
}

/** Every skill, sorted by name. */
export const SKILLS: readonly SkillRecord[] = built.skills;

const SKILL_INDEX: ReadonlyMap<string, SkillRecord> = new Map(SKILLS.map((skill) => [skill.name, skill]));

/** Normalise user/model input to the canonical slug form. */
export function normalizeSkillName(value: string): string {
  return value
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
}

/** Look up one skill by name, slug, `@mention`, or spaced phrasing. */
export function getSkill(name: string): SkillRecord | undefined {
  return SKILL_INDEX.get(normalizeSkillName(name));
}

export function listSkills(): readonly SkillRecord[] {
  return SKILLS;
}

export function hasSkill(name: string): boolean {
  return SKILL_INDEX.has(normalizeSkillName(name));
}

/** The `references/x.md` paths a skill's body is allowed to pull in. */
export function listSkillReferences(skill: SkillRecord): readonly string[] {
  return skill.linkedReferences;
}

export function hasSkillReference(slug: string, reference: string): boolean {
  const skill = getSkill(slug);
  if (!skill) return false;
  return skill.linkedReferences.includes(normalizeReferencePath(reference));
}

function normalizeReferencePath(reference: string): string {
  const clean = reference.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const file = clean.startsWith('references/') ? clean.slice('references/'.length) : clean;
  // Accept both `easing-catalog` and `references/easing-catalog.md`.
  return `references/${/\.md$/i.test(file) ? file : `${file}.md`}`;
}

/**
 * Load one reference file on demand (lazy chunk).
 *
 * Only paths the body already links are loadable: a fabricated or traversing path never
 * matches the glob keys, which keeps the loader from becoming a file-read primitive.
 */
export async function loadSkillReference(slug: string, reference: string): Promise<string | null> {
  const skill = getSkill(slug);
  if (!skill) return null;
  const path = normalizeReferencePath(reference);
  if (!skill.linkedReferences.includes(path)) return null;
  const loader = REFERENCE_MODULES[moduleKey(skill.slug, path)];
  if (!loader) return null;
  return await loader();
}

/** One-line-per-skill listing used by the `load_skill` tool when no name is given. */
export function skillLibraryLines(): string[] {
  return SKILLS.map((skill) => `${skill.name} (v${skill.version}): ${skill.triggers.join('; ')}`);
}

export * from './types';
