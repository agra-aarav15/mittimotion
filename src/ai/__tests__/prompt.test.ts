import { describe, expect, it } from 'vitest';
import {
  buildPlannerContextText,
  buildPlannerMessages,
  buildPlannerSystemPrompt,
  buildRepairMessages,
  editPlanFormatReference,
  estimateMessageTokens,
  estimateTokens,
  projectDuration,
  serializeAnalysis,
  serializeProjectForPrompt,
  totalTokenEstimate,
} from '../prompt';
import { makeContext, makeProject, makePromptMotionTemplates } from './testUtils';
import type { Project } from '../../core/types';
import { DEFAULT_CLIP } from '../../core/types';

describe('planner system prompt', () => {
  it('states the EditPlan contract and the hard rules', () => {
    const prompt = buildPlannerSystemPrompt({ mode: 'auto-edit' });
    expect(prompt).toContain('planVersion');
    expect(prompt).toContain('add_clip');
    expect(prompt).toContain('add_captions');
    expect(prompt).toContain('update_clip');
    expect(prompt).toContain('Never output a project file');
    expect(prompt).toContain('9:16');
    expect(prompt).toContain('Do NOT emit `add_motion`');
    expect(prompt).toContain('Do NOT emit `apply_style`');
    expect(prompt).toContain('Never mention, request or repeat API keys');
  });

  it('lists the real motion templates and style ids when available', () => {
    const prompt = buildPlannerSystemPrompt({
      mode: 'auto-edit',
      motionTemplates: makePromptMotionTemplates(),
      styleIds: ['punchy', 'clean'],
      maxClips: 12,
      maxPlanOps: 40,
    });
    expect(prompt).toContain('templateId="lower-third"');
    expect(prompt).toContain('templateId="kinetic-title"');
    expect(prompt).toContain('params: text(');
    expect(prompt).toContain('STYLE PRESETS (only these ids): punchy, clean');
    expect(prompt).toContain('at most 12 clips');
    expect(prompt).toContain('at most 40 ops');
  });

  it('switches instructions per mode', () => {
    expect(buildPlannerSystemPrompt({ mode: 'auto-clips' })).toContain('MODE auto-clips');
    expect(buildPlannerSystemPrompt({ mode: 're-edit' })).toContain('MODE re-edit');
    expect(buildPlannerSystemPrompt({ mode: 'auto-edit' })).toContain('MODE auto-edit');
  });

  it('caps the op limit at the schema maximum', () => {
    const prompt = buildPlannerSystemPrompt({ mode: 'auto-edit', maxPlanOps: 999 });
    expect(prompt).toContain('at most 200 ops');
  });

  it('keeps the format reference in sync with the EditPlan schema', () => {
    const reference = editPlanFormatReference();
    expect(reference).toContain('"planVersion": 1');
    expect(reference).toContain('"summary"');
    expect(reference).toContain('"questions"');
    expect(reference).toContain('"warnings"');
    expect(reference).toContain('"ops"');
  });
});

describe('project serialization', () => {
  it('serializes ids and durations but never file paths/media internals', () => {
    const serialized = serializeProjectForPrompt(makeProject());
    expect(serialized.counts).toEqual({ media: 1, clips: 2, tracks: 4 });
    expect(serialized.media[0]).toMatchObject({ id: 'media-1', kind: 'video', duration: 10 });
    expect(serialized.tracks[0]).toMatchObject({ id: 'caption', kind: 'caption' });
    expect(serialized.clips[0]).toMatchObject({ id: 'clip-1', trackId: 'video', mediaId: 'media-1' });
    const text = JSON.stringify(serialized);
    expect(text).not.toContain('source.mp4');
    expect(text).not.toContain('fileName');
    expect(text).not.toContain('path');
  });

  it('bounds huge projects so the prompt cannot explode', () => {
    const clips = Array.from({ length: 500 }, (_, index) => ({
      ...DEFAULT_CLIP,
      id: `clip-${index}`,
      trackId: 'video',
      kind: 'video' as const,
      mediaId: 'media-1',
      start: index,
      duration: 1,
    }));
    const media = Array.from({ length: 300 }, (_, index) => ({
      id: `media-${index}`,
      kind: 'video' as const,
      name: `Clip ${index}`,
      fileName: `clip-${index}.mp4`,
      duration: 10,
      importedAt: 1,
    }));
    const serialized = serializeProjectForPrompt(makeProject({ clips, media }));
    expect(serialized.clips).toHaveLength(240);
    expect(serialized.media).toHaveLength(120);
    expect(serialized.counts).toEqual({ media: 300, clips: 500, tracks: 4 });
  });

  it('computes project duration from clip ends', () => {
    expect(projectDuration(makeProject())).toBe(5);
    const project: Project = makeProject({
      clips: [{ ...DEFAULT_CLIP, id: 'c', trackId: 'video', kind: 'video', mediaId: 'media-1', start: 3, duration: 4 }],
    });
    expect(projectDuration(project)).toBe(7);
  });
});

describe('planner context messages', () => {
  it('include the brief, mode, caps, project and honest frame note', () => {
    const ctx = makeContext({ prompt: '  Make a 15s vertical cut  ', mode: 'auto-edit', targetDuration: 15, maxClips: 8 });
    const text = buildPlannerContextText(ctx, { mode: 'auto-edit', maxClips: 8 });
    expect(text).toContain('Make a 15s vertical cut');
    expect(text).toContain('MODE: auto-edit');
    expect(text).toContain('max 8 clips');
    expect(text).toContain('"duration": 10');
    expect(text).toContain('FRAMES: none attached.');
    expect(text).toContain('Return the single EditPlan JSON object now.');
  });

  it('builds a system + user conversation and attaches frames as images', () => {
    const messages = buildPlannerMessages(
      makeContext({ frames: [{ time: 3, image: { mimeType: 'image/jpeg', data: 'AAAA' } }] }),
      { mode: 'auto-edit' },
    );
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('system');
    expect(messages[1].role).toBe('user');
    expect(messages[1].images).toEqual([{ mimeType: 'image/jpeg', data: 'AAAA' }]);
    expect(messages[1].content).toContain('1 sampled frame(s) attached');
  });

  it('serializes analysis artifacts and candidates compactly', () => {
    const analysisText = serializeAnalysis({
      shots: { shots: [0, 3.5], motion: [0.1, 0.9], duration: 10 },
      audio: { beats: [0.5, 1.0], loudness: [0.1, 0.8], silence: [{ start: 4, end: 6 }] },
      transcript: [{ start: 0, end: 2, text: 'hello world' }],
      notes: ['estimated beat grid'],
    });
    expect(analysisText).toContain('shot boundaries');
    expect(analysisText).toContain('hello world');
    expect(analysisText).toContain('estimated beat grid');
    expect(serializeAnalysis(undefined)).toBe('');
  });

  it('builds repair turns that include the previous answer and the issues', () => {
    const messages = buildRepairMessages(
      makeContext(),
      { mode: 'auto-edit' },
      '{"planVersion":1,"summary":"bad","ops":[]}',
      ['ops: Required', 'The plan had no ops'],
    );
    const repair = messages[messages.length - 1];
    expect(repair.content).toContain('VALIDATION ISSUES');
    expect(repair.content).toContain('ops: Required');
    expect(repair.content).toContain('previous answer');
    const assistant = messages[messages.length - 2];
    expect(assistant.role).toBe('assistant');
    expect(assistant.content).toContain('"planVersion":1');
  });
});

describe('token estimates', () => {
  it('approximates characters / 4 and counts image parts', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('a'.repeat(400))).toBe(100);
    expect(estimateMessageTokens({ role: 'user', content: 'abcd' })).toBe(1);
    expect(estimateMessageTokens({ role: 'user', content: '', images: [{ mimeType: 'image/jpeg', data: 'x' }] })).toBe(500);
    expect(totalTokenEstimate([{ role: 'user', content: 'abcd' }])).toBe(1);
  });
});
