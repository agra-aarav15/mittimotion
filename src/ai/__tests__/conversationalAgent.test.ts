/**
 * Conversational agent contract.
 *
 * Two things must hold on every provider (or none at all):
 *   1. Tool calls run against a DRAFT — the live project object is never mutated.
 *   2. An explicit command still does the right thing offline, and the reply says
 *      that it ran locally instead of implying a model did the work.
 */
import { describe, expect, it } from 'vitest';
import { planDeterministicTools, runConversationalAgentTurn } from '../../ai/agent/loop';
import { DEFAULT_CAPTION_STYLE, DEFAULT_TRACKS, type Project } from '../../core/types';

function project(): Project {
  return {
    id: 'p1',
    name: 'Agent test',
    version: 1,
    settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48_000, background: '#000000' },
    tracks: DEFAULT_TRACKS.map((track) => ({ ...track })),
    clips: [
      {
        id: 'clip-1',
        trackId: 'video',
        kind: 'video',
        mediaId: 'media-1',
        start: 0,
        duration: 12,
        in: 0,
        speed: 1,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        opacity: 1,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
        label: 'Take 1',
      },
    ],
    media: [
      {
        id: 'media-1',
        kind: 'video',
        name: 'take-1.mp4',
        fileName: 'take-1.mp4',
        duration: 12,
        width: 1920,
        height: 1080,
        hasAudio: true,
        importedAt: 0,
      },
    ],
    markers: [],
    captions: [],
    createdAt: 0,
    updatedAt: 0,
  } as unknown as Project;
}

/** A completion stub that always answers with the same JSON turn. */
const stubComplete = (payload: unknown) => async () => JSON.stringify(payload);

describe('deterministic tool planner', () => {
  it('always inspects the timeline first', () => {
    const steps = planDeterministicTools('hello there', project());
    expect(steps[0].name).toBe('inspect_timeline');
  });

  it('recognises a silence-removal request', () => {
    const steps = planDeterministicTools('remove the silences and tighten this up', project());
    expect(steps.map((step) => step.name)).toContain('cut_silences');
  });

  it('recognises a motion reel request and keeps the requested duration', () => {
    const steps = planDeterministicTools('add a 20s launch reel at the end', project());
    const motion = steps.find((step) => step.name === 'add_motion_scene');
    expect(motion, JSON.stringify(steps)).toBeTruthy();
    expect(motion?.args.durationSec).toBe(20);
  });

  it('recognises caption and colour requests', () => {
    const names = planDeterministicTools('add captions and apply a warm look', project()).map((step) => step.name);
    expect(names).toContain('add_captions');
    expect(names).toContain('apply_color_look');
  });
});

describe('conversational turn', () => {
  it('executes a model-declared tool call on a draft and returns replayable ops', async () => {
    const live = project();
    const snapshot = JSON.stringify(live);
    const result = await runConversationalAgentTurn({
      project: live,
      userMessage: 'Add captions for the intro line.',
      complete: stubComplete({
        toolCalls: [{ name: 'add_captions', args: { text: 'Welcome to the studio. This is MittiMotion.' } }],
        finalResponse: 'Added the caption cues.',
      }),
    });

    expect(result.assistantMessage).toBe('Added the caption cues.');
    expect(result.toolCalls.map((call) => call.name)).toContain('add_captions');
    expect(result.ops.length).toBeGreaterThan(0);
    expect(result.draftProject).not.toBe(live);
    // The live project must come back untouched: the UI applies ops on purpose.
    expect(JSON.stringify(live)).toBe(snapshot);
  });

  it('falls back to the deterministic tools when the model answers with prose', async () => {
    const result = await runConversationalAgentTurn({
      project: project(),
      userMessage: 'remove the silences',
      complete: stubComplete('Sure! I will get right on that.'),
    });
    expect(result.offlineFallback).toBe(true);
    expect(result.toolCalls.map((call) => call.name)).toContain('cut_silences');
    expect(result.assistantMessage.length).toBeGreaterThan(0);
  });

  it('degrades to deterministic tools when the provider throws', async () => {
    const result = await runConversationalAgentTurn({
      project: project(),
      userMessage: 'add captions',
      complete: async () => {
        throw new Error('no key configured');
      },
    });
    expect(result.offlineFallback).toBe(true);
    expect(result.providerSummary).toMatch(/offline/);
    expect(result.toolCalls.length).toBeGreaterThan(0);
  });

  it('rejects an unknown tool name instead of guessing', async () => {
    const result = await runConversationalAgentTurn({
      project: project(),
      userMessage: 'do something clever',
      complete: stubComplete({ toolCalls: [{ name: 'delete_everything', args: {} }] }),
    });
    // The turn is unusable, so it degrades to the deterministic planner.
    expect(result.offlineFallback).toBe(true);
    expect(result.toolCalls.map((call) => String(call.name))).not.toContain('delete_everything');
  });

  it('honours a default caption style import (sanity: fixture matches the contract)', () => {
    expect(DEFAULT_CAPTION_STYLE.preset).toBe('clean');
  });
});
