/**
 * Deterministic skill selector.
 *
 * Purity is a feature, not a style choice: the same request must inject the same skills
 * on every run and on every machine, so nothing here reads the clock, randomness, the
 * environment or the project. It receives the message, the tool names the planner is
 * about to call, and a catalog, and returns a ranked selection.
 *
 * Ranking is tiered on purpose:
 *   1. an explicit `@skill-name` mention (or the bare slug) hard-selects the skill;
 *   2. otherwise, trigger-phrase hits in the description are the primary signal;
 *   3. tool overlap only orders skills that already matched by phrasing - on its own it
 *      would pull in every skill that touches `add_motion_scene`, which is most of them.
 * Alphabetical order breaks remaining ties so a catalog reorder cannot change the output.
 */
import { SKILLS, type SkillRecord } from './index';
import { estimateTokens } from './types';

/** Hard ceiling on injected skills per request. Attention, not prompt size, sets it. */
export const MAX_SELECTED_SKILLS = 2;

/** Default ceiling for the injected skill text, in estimated tokens. */
export const DEFAULT_SKILL_TOKEN_BUDGET = 4_000;

/** Weight of one trigger-phrase hit vs one tool-overlap hit. */
const TRIGGER_HIT_WEIGHT = 100;
const TOOL_HIT_WEIGHT = 10;

export interface SkillSelectionRequest {
  message: string;
  /** Tool names the deterministic planner is about to call, for tie-breaking. */
  plannedTools?: readonly string[];
  maxSkills?: number;
  budgetTokens?: number;
  catalog?: readonly SkillRecord[];
}

export interface SkillSelectionEntry {
  skill: SkillRecord;
  /** True when the user named the skill instead of describing the task. */
  explicit: boolean;
  triggerHits: readonly string[];
  toolHits: readonly string[];
  /** Trigger hits and tool hits combined; see the weights above. */
  score: number;
}

export interface SkillSelection {
  entries: readonly SkillSelectionEntry[];
  /** Rendered skill text ready to append to a system prompt ('' when nothing matched). */
  injectedText: string;
  /** Estimated tokens of `injectedText`. */
  tokens: number;
  /** `@mentions` found in the message, in message order. */
  mentions: readonly string[];
  /** Mentions that name no known skill. */
  unknownMentions: readonly string[];
  /** Skills that matched but lost to the cap or the budget. */
  dropped: readonly string[];
  /** True when at least one match was dropped. */
  truncated: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Lowercase, punctuation to single spaces: the form trigger phrases are compared in. */
export function normalizePhrase(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Heading for the injected block. Kept here so `selectSkills` and `renderSkillBlock` agree. */
const SKILL_BLOCK_HEADER = [
  '## Selected directing skills',
  'Taste and verification guidance for this request. These never override the contracts above.',
].join('\n');

/** Render one skill for prompt injection. */
export function renderSkillForPrompt(skill: SkillRecord): string {
  const lines = [
    `### Skill: ${skill.name} (v${skill.version})`,
    `Applies when the request sounds like: ${skill.triggers.join(' | ')}`,
    '',
    skill.body,
  ];
  if (skill.linkedReferences.length > 0) {
    lines.push('', `Deeper material: ${skill.linkedReferences.join(', ')} (load one with load_skill).`);
  }
  return lines.join('\n');
}

/** Render several skills as one prompt block, used for the injection and for tests. */
export function renderSkillBlock(skills: readonly SkillRecord[]): string {
  if (skills.length === 0) return '';
  return [SKILL_BLOCK_HEADER, '', skills.map(renderSkillForPrompt).join('\n\n')].join('\n');
}

/** `@slug` mentions in message order (duplicates removed). */
export function extractMentions(message: string): string[] {
  const found: string[] = [];
  const pattern = /@([a-z0-9][a-z0-9-]*)/gi;
  let match = pattern.exec(message);
  while (match) {
    const mention = match[1].toLowerCase();
    if (!found.includes(mention)) found.push(mention);
    match = pattern.exec(message);
  }
  return found;
}

/** Position of a skill's first explicit mention, or -1 when it was not named. */
function explicitIndex(message: string, skill: SkillRecord): number {
  const lower = message.toLowerCase();
  const pattern = new RegExp(`(^|[^a-z0-9-])(@?${escapeRegExp(skill.slug)})($|[^a-z0-9-])`);
  const match = pattern.exec(lower);
  return match ? match.index : -1;
}

function triggerHits(message: string, skill: SkillRecord): string[] {
  const normalized = normalizePhrase(message);
  if (!normalized) return [];
  return skill.triggers.filter((trigger) => {
    const phrase = normalizePhrase(trigger);
    return phrase.length > 0 && normalized.includes(phrase);
  });
}

function toolHits(plannedTools: readonly string[], skill: SkillRecord): string[] {
  if (plannedTools.length === 0 || skill.tools.length === 0) return [];
  const planned = new Set(plannedTools);
  return skill.tools.filter((tool) => planned.has(tool));
}

function byScoreThenName(a: SkillSelectionEntry, b: SkillSelectionEntry): number {
  if (a.score !== b.score) return b.score - a.score;
  // Locale-free comparison so the order cannot depend on the host locale.
  return a.skill.name < b.skill.name ? -1 : a.skill.name > b.skill.name ? 1 : 0;
}

export function selectSkills(request: SkillSelectionRequest): SkillSelection {
  const catalog = request.catalog ?? SKILLS;
  const message = request.message ?? '';
  const plannedTools = request.plannedTools ?? [];
  const cap = Math.max(0, Math.min(MAX_SELECTED_SKILLS, request.maxSkills ?? MAX_SELECTED_SKILLS));
  const budget = Math.max(0, request.budgetTokens ?? DEFAULT_SKILL_TOKEN_BUDGET);

  const mentions = extractMentions(message);
  const unknownMentions = mentions.filter((mention) => !catalog.some((skill) => skill.slug === mention));

  const explicitEntries: SkillSelectionEntry[] = [];
  const scoredEntries: SkillSelectionEntry[] = [];

  for (const skill of catalog) {
    const mentionIndex = explicitIndex(message, skill);
    const hits = triggerHits(message, skill);
    const tools = toolHits(plannedTools, skill);
    const entry: SkillSelectionEntry = {
      skill,
      explicit: mentionIndex >= 0,
      triggerHits: hits,
      toolHits: tools,
      score: hits.length * TRIGGER_HIT_WEIGHT + tools.length * TOOL_HIT_WEIGHT,
    };
    if (entry.explicit) {
      explicitEntries.push(entry);
    } else if (hits.length > 0) {
      scoredEntries.push(entry);
    }
  }

  // Explicit mentions keep message order; the rest rank by score, then by name.
  explicitEntries.sort((a, b) => explicitIndex(message, a.skill) - explicitIndex(message, b.skill));
  scoredEntries.sort(byScoreThenName);

  const ranked: SkillSelectionEntry[] = [...explicitEntries, ...scoredEntries];
  const entries: SkillSelectionEntry[] = [];
  const dropped: string[] = [];

  for (const entry of ranked) {
    if (entries.length >= cap) {
      dropped.push(entry.skill.name);
      continue;
    }
    // Budget the exact text that will be injected, heading included, so the guard and the
    // prompt can never disagree about what fit.
    const candidate = renderSkillBlock([...entries.map((selected) => selected.skill), entry.skill]);
    if (estimateTokens(candidate) > budget) {
      dropped.push(entry.skill.name);
      continue;
    }
    entries.push(entry);
  }

  const injectedText = renderSkillBlock(entries.map((entry) => entry.skill));

  return {
    entries,
    injectedText,
    tokens: estimateTokens(injectedText),
    mentions,
    unknownMentions,
    dropped,
    truncated: dropped.length > 0,
  };
}
