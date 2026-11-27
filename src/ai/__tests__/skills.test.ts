/**
 * Skill library contract.
 *
 * Covers the four moving parts that must not drift: the hand-written frontmatter parser,
 * the schema validation (which fails loudly instead of dropping a skill), the pure
 * selector (cap, budget, deterministic ranking), and the agent/MCP surface that ships the
 * same files.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_TOOL_SPECS, executeAgentTool } from '../agent/tools';
import { runConversationalAgentTurn } from '../agent/loop';
import { SKILLS, buildSkillIndex, getSkill, loadSkillReference } from '../skills';
import {
  DEFAULT_SKILL_TOKEN_BUDGET,
  MAX_SELECTED_SKILLS,
  renderSkillBlock,
  renderSkillForPrompt,
  selectSkills,
} from '../skills/selector';
import {
  SKILL_MAX_BYTES,
  estimateTokens,
  parseFrontmatter,
  parseSkillMarkdown,
  splitTriggers,
  utf8Bytes,
  type SkillRecord,
} from '../skills/types';
import type { Project } from '../../core/types';

const skillsDir = fileURLToPath(new URL('../../../skills/', import.meta.url));

const SKILL_BODY = [
  '# Sample',
  '',
  'A body long enough to satisfy the minimum body size rule, and specific enough to render.',
].join('\n');

function skillFile(options: {
  name?: string;
  description?: string;
  version?: string;
  tools?: string;
  extra?: string;
  body?: string;
} = {}): string {
  const name = options.name ?? 'sample-skill';
  const description =
    options.description ??
    ['|', '  make the widget snap', '  the widget feels slow', '  speed the widget up'].join('\n');
  const version = options.version ?? '1';
  const tools = options.tools === undefined ? 'tools: update_clips, add_motion_scene' : `tools: ${options.tools}`;
  return [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    `version: ${version}`,
    ...(tools === 'tools: ' ? [] : [tools]),
    ...(options.extra ? [options.extra] : []),
    '---',
    '',
    options.body ?? SKILL_BODY,
    '',
  ].join('\n');
}

/** Minimal in-memory skill for selector tests; keeps cases readable and independent. */
function record(
  name: string,
  triggers: string[],
  tools: string[] = [],
  body = 'Body text long enough to render and to be counted by the prompt budget.',
): SkillRecord {
  return {
    name,
    slug: name,
    version: '1',
    description: triggers.join('\n'),
    triggers,
    tools,
    body,
    bodyBytes: utf8Bytes(body),
    linkedReferences: [],
  };
}

function project(): Project {
  return {
    id: 'p1',
    name: 'Skills test',
    version: 1,
    settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48_000, background: '#000000' },
    tracks: [],
    clips: [],
    media: [],
    markers: [],
    captions: [],
    createdAt: 0,
    updatedAt: 0,
  } as unknown as Project;
}

function toolContext() {
  return { draftProject: project(), playhead: 0, selectedClipIds: [] };
}

const diskSlugs = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(skillsDir, entry.name, 'SKILL.md')))
  .map((entry) => entry.name)
  .sort();

describe('frontmatter parsing', () => {
  it('reads name, version, tools and a literal description block', () => {
    const result = parseSkillMarkdown(skillFile(), 'sample-skill');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skill.name).toBe('sample-skill');
    expect(result.skill.version).toBe('1');
    expect(result.skill.tools).toEqual(['update_clips', 'add_motion_scene']);
    expect(result.skill.triggers).toEqual(['make the widget snap', 'the widget feels slow', 'speed the widget up']);
    expect(result.skill.body.startsWith('# Sample')).toBe(true);
    expect(result.skill.bodyBytes).toBe(utf8Bytes(result.skill.body));
  });

  it('strips one level of block indentation and ignores blank lines and comments', () => {
    const raw = [
      '---',
      '# a comment about the skill',
      'name: sample-skill',
      'description: |',
      '    first phrasing here',
      '    second phrasing here',
      '',
      '    third phrasing here',
      'version: 2',
      '---',
      '',
      SKILL_BODY,
    ].join('\n');
    const parsed = parseFrontmatter(raw);
    expect(parsed.ok).toBe(true);
    expect(parsed.data.description).toBe('first phrasing here\nsecond phrasing here\n\nthird phrasing here');
    expect(splitTriggers(parsed.data.description)).toEqual([
      'first phrasing here',
      'second phrasing here',
      'third phrasing here',
    ]);
  });

  it('unquotes inline scalars and folds ">" blocks', () => {
    const quoted = parseFrontmatter('---\nname: "quoted-skill"\nversion: \'1.0\'\n---\n\nbody\n');
    expect(quoted.data.name).toBe('quoted-skill');
    expect(quoted.data.version).toBe('1.0');

    const folded = parseFrontmatter('---\ndescription: >\n  one phrasing here\n  and another one\nversion: 1\n---\n\nbody\n');
    expect(folded.data.description).toBe('one phrasing here and another one');
  });

  it('handles CRLF line endings', () => {
    const raw = skillFile().replace(/\n/g, '\r\n');
    const result = parseSkillMarkdown(raw, 'sample-skill');
    expect(result.ok).toBe(true);
  });

  it('reports a missing opening delimiter', () => {
    const parsed = parseFrontmatter('name: sample-skill\nversion: 1\n');
    expect(parsed.ok).toBe(false);
    expect(parsed.errors.join(' ')).toContain('must open with a "---" line');
  });

  it('reports a missing closing delimiter', () => {
    const parsed = parseFrontmatter('---\nname: sample-skill\nversion: 1\n\nbody without a close\n');
    expect(parsed.ok).toBe(false);
    expect(parsed.errors.join(' ')).toContain('missing closing "---"');
  });

  it('reports a line that is not key: value', () => {
    const parsed = parseFrontmatter('---\nname: sample-skill\njust some prose\nversion: 1\n---\n\nbody\n');
    expect(parsed.ok).toBe(false);
    expect(parsed.errors.join(' ')).toContain('is not "key: value"');
  });

  it('reports duplicate keys', () => {
    const parsed = parseFrontmatter('---\nname: sample-skill\nname: other-skill\nversion: 1\n---\n\nbody\n');
    expect(parsed.ok).toBe(false);
    expect(parsed.errors.join(' ')).toContain('duplicate key "name"');
  });
});

describe('schema validation', () => {
  it('rejects an unknown frontmatter key', () => {
    const result = parseSkillMarkdown(skillFile({ extra: 'colour: red' }), 'sample-skill');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(' ')).toContain('unknown key "colour"');
  });

  it('rejects a name that disagrees with its directory', () => {
    const result = parseSkillMarkdown(skillFile({ name: 'other-skill' }), 'sample-skill');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(' ')).toContain('does not match its directory "sample-skill"');
  });

  it('rejects a description with fewer than three trigger phrasings', () => {
    const result = parseSkillMarkdown(
      skillFile({ description: ['|', '  only one phrasing here', '  and a second one'].join('\n') }),
      'sample-skill',
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(' ')).toContain('at least 3 trigger phrasings');
  });

  it('rejects a malformed version and a malformed tool name', () => {
    const badVersion = parseSkillMarkdown(skillFile({ version: 'latest' }), 'sample-skill');
    expect(badVersion.ok).toBe(false);

    const badTool = parseSkillMarkdown(skillFile({ tools: 'Update-Clips' }), 'sample-skill');
    expect(badTool.ok).toBe(false);
    if (badTool.ok) return;
    expect(badTool.errors.join(' ')).toContain('snake_case agent tool name');
  });

  it('rejects a body over the per-file size limit with an explicit number', () => {
    const result = parseSkillMarkdown(skillFile({ body: 'x'.repeat(SKILL_MAX_BYTES) }), 'sample-skill');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(' ')).toContain(`over the ${SKILL_MAX_BYTES}-byte per-file limit`);
  });

  it('reports every problem from the index build instead of dropping entries silently', () => {
    const built = buildSkillIndex(
      {
        '../../../skills/sample-skill/SKILL.md': skillFile(),
        '../../../skills/broken-skill/SKILL.md': skillFile({ name: 'broken-skill', extra: 'colour: red' }),
        '../../../skills/not-a-skill/SKILL.md': 'no frontmatter at all',
      },
      [],
    );
    expect(built.skills.map((skill) => skill.name)).toEqual(['sample-skill']);
    expect(built.problems.length).toBeGreaterThanOrEqual(2);
    expect(built.problems.join(' ')).toContain('broken-skill');
    expect(built.problems.join(' ')).toContain('not-a-skill');
  });

  it('reports a body that links a reference file which does not exist', () => {
    const built = buildSkillIndex(
      {
        '../../../skills/sample-skill/SKILL.md': skillFile({
          body: `${SKILL_BODY}\n\nSee [guide](references/missing-guide.md) for detail.`,
        }),
      },
      [],
    );
    expect(built.problems.join(' ')).toContain('references/missing-guide.md');
  });
});

describe('shipped catalog', () => {
  it('loads every SKILL.md on disk through the build-time glob', () => {
    expect(diskSlugs.length).toBeGreaterThanOrEqual(8);
    expect(SKILLS.map((skill) => skill.name)).toEqual(diskSlugs);
  });

  it('keeps every SKILL.md under the 6 KB limit on disk', () => {
    for (const slug of diskSlugs) {
      const raw = readFileSync(join(skillsDir, slug, 'SKILL.md'), 'utf8');
      expect(utf8Bytes(raw), `${slug}/SKILL.md is ${utf8Bytes(raw)} bytes`).toBeLessThanOrEqual(SKILL_MAX_BYTES);
    }
    for (const skill of SKILLS) {
      expect(skill.bodyBytes, `${skill.name} body`).toBeLessThanOrEqual(SKILL_MAX_BYTES);
    }
  });

  it('names only tools that exist in the agent registry', () => {
    const known = new Set(AGENT_TOOL_SPECS.map((spec) => spec.name));
    for (const skill of SKILLS) {
      for (const tool of skill.tools) {
        expect(known.has(tool as (typeof AGENT_TOOL_SPECS)[number]['name']), `${skill.name} -> ${tool}`).toBe(true);
      }
    }
  });

  it('resolves every reference a body links', async () => {
    for (const skill of SKILLS) {
      for (const reference of skill.linkedReferences) {
        const text = await loadSkillReference(skill.name, reference);
        expect(text, `${skill.name} -> ${reference}`).toBeTruthy();
      }
    }
  });

  it('is indexed by the README', () => {
    const readme = readFileSync(join(skillsDir, 'README.md'), 'utf8');
    for (const skill of SKILLS) {
      expect(readme, `README is missing ${skill.name}`).toContain(skill.name);
    }
  });

  it('looks skills up from mentions, spaced names and slugs', () => {
    expect(getSkill('@vertical-safe-area')?.name).toBe('vertical-safe-area');
    expect(getSkill('Vertical Safe Area')?.name).toBe('vertical-safe-area');
    expect(getSkill('motion_timing_and_easing')?.name).toBe('motion-timing-and-easing');
    expect(getSkill('no-such-skill')).toBeUndefined();
  });
});

describe('selector', () => {
  it('is deterministic for the same input and a reordered catalog', () => {
    const request = {
      message: 'make the motion feel snappier and cut this to the beat',
      plannedTools: ['update_clips', 'cut_silences'],
    };
    const first = selectSkills(request);
    const second = selectSkills({ ...request, catalog: [...SKILLS].reverse() });
    expect(second.entries.map((entry) => entry.skill.name)).toEqual(first.entries.map((entry) => entry.skill.name));
    expect(second.injectedText).toBe(first.injectedText);
    expect(second.tokens).toBe(first.tokens);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('hard-selects an explicit @mention even with no trigger hit', () => {
    const selection = selectSkills({ message: 'use @data-to-chart on this please', catalog: SKILLS });
    expect(selection.entries.map((entry) => entry.skill.name)).toEqual(['data-to-chart']);
    expect(selection.entries[0].explicit).toBe(true);
    expect(selection.unknownMentions).toEqual([]);
  });

  it('hard-selects a bare skill name written in the request', () => {
    const selection = selectSkills({ message: 'apply data-to-chart here', catalog: SKILLS });
    expect(selection.entries[0]?.skill.name).toBe('data-to-chart');
  });

  it('caps selection at two skills and reports the drop', () => {
    const selection = selectSkills({
      message: 'make the motion feel snappier, cut this to the beat and the captions drift behind the audio',
      catalog: SKILLS,
    });
    expect(selection.entries.length).toBe(MAX_SELECTED_SKILLS);
    expect(selection.dropped.length).toBeGreaterThan(0);
    expect(selection.truncated).toBe(true);
    expect(selection.entries.length + selection.dropped.length).toBeGreaterThanOrEqual(3);
  });

  it('never exceeds the hard cap even when a larger cap is requested', () => {
    const selection = selectSkills({ message: 'make the motion feel snappier', maxSkills: 5, catalog: SKILLS });
    expect(selection.entries.length).toBeLessThanOrEqual(MAX_SELECTED_SKILLS);
  });

  it('uses tool overlap to order skills that already matched by phrasing', () => {
    const alpha = record('alpha-skill', ['make the widget snap'], ['update_clips']);
    const beta = record('beta-skill', ['make the widget snap'], []);
    const selection = selectSkills({
      message: 'make the widget snap',
      plannedTools: ['update_clips'],
      catalog: [beta, alpha],
    });
    expect(selection.entries.map((entry) => entry.skill.name)).toEqual(['alpha-skill', 'beta-skill']);
    expect(selection.entries[0].toolHits).toEqual(['update_clips']);
    expect(selection.entries[1].toolHits).toEqual([]);
  });

  it('does not select a skill on tool overlap alone', () => {
    const gamma = record('gamma-skill', ['something else entirely'], ['add_motion_scene']);
    const selection = selectSkills({ message: 'unrelated request', plannedTools: ['add_motion_scene'], catalog: [gamma] });
    expect(selection.entries).toEqual([]);
    expect(selection.injectedText).toBe('');
  });

  it('breaks remaining ties alphabetically', () => {
    const zeta = record('zeta-skill', ['make the widget snap'], ['update_clips']);
    const alpha = record('alpha-skill', ['make the widget snap'], ['update_clips']);
    const selection = selectSkills({
      message: 'make the widget snap',
      plannedTools: ['update_clips'],
      catalog: [zeta, alpha],
    });
    expect(selection.entries.map((entry) => entry.skill.name)).toEqual(['alpha-skill', 'zeta-skill']);
  });

  it('keeps the injected text inside the token budget', () => {
    const big = record('big-skill', ['make the widget snap'], [], 'x'.repeat(20_000));
    const small = record('small-skill', ['make the widget snap'], [], 'short body');
    const selection = selectSkills({ message: 'make the widget snap', budgetTokens: 100, catalog: [big, small] });
    expect(selection.entries.map((entry) => entry.skill.name)).toEqual(['small-skill']);
    expect(selection.dropped).toContain('big-skill');
    expect(selection.tokens).toBeLessThanOrEqual(100);
  });

  it('injects both skills of a two-skill selection inside the default budget', () => {
    const selection = selectSkills({
      message: 'make the motion feel snappier and cut this to the beat',
      plannedTools: ['update_clips'],
    });
    expect(selection.entries.length).toBe(2);
    expect(selection.tokens).toBeLessThanOrEqual(DEFAULT_SKILL_TOKEN_BUDGET);
    expect(selection.tokens).toBe(estimateTokens(selection.injectedText));
  });

  it('returns nothing when no phrasing matches', () => {
    const selection = selectSkills({ message: 'hello there, how are you', catalog: SKILLS });
    expect(selection.entries).toEqual([]);
    expect(selection.tokens).toBe(0);
    expect(selection.truncated).toBe(false);
  });

  it('records an unknown mention without selecting anything', () => {
    const selection = selectSkills({ message: 'use @no-such-skill please', catalog: SKILLS });
    expect(selection.mentions).toEqual(['no-such-skill']);
    expect(selection.unknownMentions).toEqual(['no-such-skill']);
    expect(selection.entries).toEqual([]);
  });

  it('renders the trigger list, the body and the linked references', () => {
    const skill: SkillRecord = { ...record('sample-skill', ['make the widget snap']), linkedReferences: ['references/guide.md'] };
    const rendered = renderSkillForPrompt(skill);
    expect(rendered).toContain('### Skill: sample-skill');
    expect(rendered).toContain('make the widget snap');
    expect(rendered).toContain('references/guide.md');

    const block = renderSkillBlock([skill]);
    expect(block).toContain('## Selected directing skills');
    expect(renderSkillBlock([])).toBe('');
  });
});

describe('agent integration', () => {
  beforeEach(() => {
    // The loop logs the injected skills on purpose; keep the test output readable.
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });

  it('registers a load_skill tool for explicitly requested skills', () => {
    expect(AGENT_TOOL_SPECS.some((spec) => spec.name === 'load_skill')).toBe(true);
  });

  it('lists the library, loads a skill and loads a linked reference', async () => {
    const listing = await executeAgentTool('load_skill', {}, toolContext());
    expect(listing.output.ok).toBe(true);
    expect(listing.output.summary).toContain(`${SKILLS.length} skill(s)`);

    const loaded = await executeAgentTool('load_skill', { name: '@motion-timing-and-easing' }, toolContext());
    expect(loaded.output.ok).toBe(true);
    expect(String(loaded.output.data?.body)).toContain('## Duration bands');
    expect(loaded.output.data?.references).toEqual(['references/easing-catalog.md']);

    const reference = await executeAgentTool(
      'load_skill',
      { name: 'motion-timing-and-easing', reference: 'easing-catalog' },
      toolContext(),
    );
    expect(reference.output.ok, reference.output.summary).toBe(true);
    expect(String(reference.output.data?.body)).toContain('Spring to curve mapping');

    const missing = await executeAgentTool('load_skill', { name: 'no-such-skill' }, toolContext());
    expect(missing.output.ok).toBe(false);
    expect(missing.output.summary).toContain('Unknown skill');

    const badReference = await executeAgentTool('load_skill', { name: 'data-to-chart', reference: 'nope' }, toolContext());
    expect(badReference.output.ok).toBe(false);
  });

  it('injects the selected skills after the tool contract and reports them', async () => {
    let system = '';
    const result = await runConversationalAgentTurn({
      project: project(),
      userMessage: 'make the motion feel snappier',
      complete: async (request) => {
        system = request.system;
        return JSON.stringify({ finalResponse: 'Ready to review.' });
      },
    });

    expect(system).toContain('## Selected directing skills');
    expect(system).toContain('### Skill: motion-timing-and-easing');
    // Taste must never outrank the contract: the skill block comes after the rules.
    expect(system.indexOf('## Selected directing skills')).toBeGreaterThan(system.indexOf('Rules:'));
    expect(result.injectedSkills).toEqual(['motion-timing-and-easing']);
  });

  it('injects nothing for a request no skill describes', async () => {
    let system = '';
    const result = await runConversationalAgentTurn({
      project: project(),
      userMessage: 'hello there, how are you',
      complete: async (request) => {
        system = request.system;
        return JSON.stringify({ finalResponse: 'Hi.' });
      },
    });
    expect(system).not.toContain('## Selected directing skills');
    expect(result.injectedSkills).toEqual([]);
  });

  it('feeds a skill the model pulled with load_skill into the next step', async () => {
    let call = 0;
    let secondUserPrompt = '';
    const result = await runConversationalAgentTurn({
      project: project(),
      userMessage: 'chart the growth rate from these numbers',
      complete: async (request) => {
        call += 1;
        if (call === 1) {
          return JSON.stringify({ toolCalls: [{ name: 'load_skill', args: { name: 'data-to-chart' } }] });
        }
        secondUserPrompt = request.user;
        return JSON.stringify({ finalResponse: 'Loaded the chart guidance.' });
      },
    });

    expect(result.toolCalls.some((execution) => execution.name === 'load_skill' && execution.ok)).toBe(true);
    // The loaded body reaches the model in full, not through the 1500-character data slice.
    expect(secondUserPrompt).toContain('Declare the series once as an array of exact values');
  });
});
