import { afterEach, describe, expect, it } from 'vitest';
import {
  buildMotionParams,
  detectMotionIntent,
  extractMotionText,
  formatMotionCatalogForChat,
  motionPhraseToOp,
  motionTemplatesForPrompt,
  parseDurationPhrase,
  parseTimecode,
  setMotionRegistry,
} from '../motionPrompt';
import { isAiError } from '../errors';
import { makeMotionRegistry, makeMotionTemplates, makeProject } from './testUtils';

afterEach(() => {
  setMotionRegistry(null);
});

describe('phrase parsing', () => {
  it('parses timecodes', () => {
    expect(parseTimecode('add a lower third at 0:04')).toBe(4);
    expect(parseTimecode('title at 1:02.5 please')).toBe(62.5);
    expect(parseTimecode('put it at 12 seconds')).toBe(12);
    expect(parseTimecode('@7s')).toBe(7);
    expect(parseTimecode('no timing here')).toBeNull();
  });

  it('parses durations', () => {
    expect(parseDurationPhrase('for 3 seconds at 0:04')).toBe(3);
    expect(parseDurationPhrase('duration 2.5s')).toBe(2.5);
    expect(parseDurationPhrase('at 0:04')).toBeNull();
  });

  it('extracts display text from quotes and speech verbs', () => {
    expect(extractMotionText('add a lower third saying "Aarav Sharma" at 0:04')).toBe('Aarav Sharma');
    expect(extractMotionText('title that says The Cutting Room at 0:02')).toBe('The Cutting Room');
    expect(extractMotionText('lower third with my name Aarav at 0:04')).toBe('Aarav');
    expect(extractMotionText('add a lower third at 0:04')).toBeNull();
  });

  it('detects intents against the real template ids', () => {
    expect(detectMotionIntent('add a lower third')).toMatchObject({
      category: 'lower-third',
      templateIds: ['lower-third', 'nameplate'],
    });
    expect(detectMotionIntent('show a nameplate').templateIds[0]).toBe('nameplate');
    expect(detectMotionIntent('add a stat counter').templateIds[0]).toBe('stat-counter');
    expect(detectMotionIntent('insert a quote card').templateIds[0]).toBe('quote-card');
    expect(detectMotionIntent('add a subscribe end card').templateIds).toContain('end-card');
    expect(detectMotionIntent('put a logo bug').templateIds[0]).toBe('logo-bug');
    expect(detectMotionIntent('make a flash').templateIds[0]).toBe('beat-flash');
    expect(detectMotionIntent('something vague').templateIds).toEqual([]);
  });
});

describe('motionPhraseToOp', () => {
  it('turns the example phrase into a real add_motion op', () => {
    const result = motionPhraseToOp('add a lower third with my name at 0:04', {
      registry: makeMotionRegistry(),
      project: makeProject(),
    });
    expect(result.templateId).toBe('lower-third');
    expect(result.instance.templateId).toBe('lower-third');
    expect(result.op.op).toBe('add_motion');
    expect(result.op.start).toBe(4);
    expect(result.op.duration).toBe(3);
    expect(result.op.trackId).toBe('overlay');
    expect(result.instance.params.text).toBe('Your Name');
    expect(result.instance.in).toBe('easeOut');
    expect(result.instance.out).toBe('easeIn');
    // Honest: no name was given, so the default is kept and the user is warned.
    expect(result.warnings.join(' ')).toContain('No display text was found');
  });

  it('uses quoted text, explicit duration and position wording', () => {
    const result = motionPhraseToOp('add a lower third at the top saying "Aarav Sharma" at 0:04 for 5 seconds', {
      registry: makeMotionRegistry(),
      project: makeProject(),
    });
    expect(result.op.start).toBe(4);
    expect(result.op.duration).toBe(5);
    expect(result.instance.params.text).toBe('Aarav Sharma');
    expect(result.instance.params.position).toBe('top-left');
  });

  it('clamps duration to the template range and warns', () => {
    const result = motionPhraseToOp('add a kinetic title at 0:02 for 999 seconds', {
      registry: makeMotionRegistry(),
    });
    expect(result.op.duration).toBe(8);
    expect(result.warnings.join(' ')).toContain('clamped');
  });

  it('clamps numeric params and rejects unknown params', () => {
    const result = motionPhraseToOp('add a kinetic title at 0:02', {
      registry: makeMotionRegistry(),
      params: { size: 9999, nope: true },
    });
    expect(result.instance.params.size).toBe(300);
    expect(result.warnings.join(' ')).toContain('not a parameter');
  });

  it('falls back to the start of the timeline when no time is given', () => {
    const result = motionPhraseToOp('add a lower third', { registry: makeMotionRegistry(), defaultTime: 6 });
    expect(result.op.start).toBe(6);
    expect(result.warnings.join(' ')).toContain('No time');
    const atStart = motionPhraseToOp('add a lower third', { registry: makeMotionRegistry() });
    expect(atStart.op.start).toBe(0);
  });

  it('throws an honest unsupported error when the registry cannot serve the phrase', () => {
    try {
      motionPhraseToOp('add a lower third at 0:04', { registry: makeMotionRegistry([]) });
      expect.unreachable();
    } catch (error) {
      expect(isAiError(error) && error.kind === 'unsupported').toBe(true);
    }
    const onlyLowerThird = makeMotionRegistry(makeMotionTemplates().filter((template) => template.id === 'lower-third'));
    try {
      motionPhraseToOp('add a kinetic title at 0:02', { registry: onlyLowerThird });
      expect.unreachable();
    } catch (error) {
      expect(isAiError(error) && error.kind === 'unsupported' && error.message.includes('lower-third')).toBe(true);
    }
  });

  it('requires a registry instead of inventing a template', () => {
    try {
      motionPhraseToOp('add a lower third at 0:04');
      expect.unreachable();
    } catch (error) {
      expect(isAiError(error) && error.kind === 'config').toBe(true);
    }
  });

  it('uses the injected registry singleton', () => {
    const registry = makeMotionRegistry();
    setMotionRegistry(registry);
    const result = motionPhraseToOp('add a lower third at 0:01');
    expect(result.templateId).toBe('lower-third');
  });
});

describe('motion template metadata for prompts', () => {
  it('maps the registry to prompt summaries with duration ranges', () => {
    const templates = motionTemplatesForPrompt(makeMotionRegistry());
    expect(templates.map((template) => template.id)).toEqual(['lower-third', 'kinetic-title']);
    expect(templates[0].minDuration).toBe(1.5);
    expect(templates[0].maxDuration).toBe(10);
    expect(motionTemplatesForPrompt(null)).toEqual([]);
  });

  it('formats a chat-readable catalog', () => {
    const text = formatMotionCatalogForChat(makeMotionRegistry());
    expect(text).toContain('lower-third');
    expect(text).toContain('kinetic-title');
    expect(formatMotionCatalogForChat(null)).toContain('No motion templates');
  });

  it('builds params from defaults with type coercion', () => {
    const template = makeMotionTemplates()[0];
    const params = buildMotionParams(template, 'lower third', { size: 500 }, []);
    expect(params.text).toBe('Your Name');
    expect(params.size).toBe(200);
  });
});
