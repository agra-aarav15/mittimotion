/**
 * Offline AI Director fallback suite (docs/WORK-DEEPSEEK-V3.md §Task 5.1).
 *
 * Proves the no-key path is genuinely local: `planOfflineDirector` must resolve
 * a schema-valid `EditPlan` with `fetch` stubbed to throw (so any network access
 * fails the test), and must degrade to an empty-but-valid plan on an empty bin.
 *
 * NOTE on the schema contract: `parseEditPlan` returns a discriminated union
 * with `.ok` (`{ ok: true; plan } | { ok: false; issues }`) — see
 * src/core/schema.ts. The spec prose's `.success` does not exist.
 */
import { describe, expect, it, vi } from 'vitest';
import { planOfflineDirector } from '@/ui/editor/panels/aiDirectorOffline';
import { parseEditPlan } from '@/core/schema';
import { createClip, createDefaultProject } from '@/core/project';
import type { Project } from '@/core/types';
import { TEST_MEDIA } from '@/core/__tests__/testUtils';

/** A real 12s video asset on V1 — the shape the Director is given in practice. */
function videoProject(): Project {
  const project = createDefaultProject('Offline director');
  project.media = [{ ...TEST_MEDIA }];
  project.clips = [
    createClip({
      id: 'clip-v1',
      trackId: 'video',
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 0,
      duration: 6,
    }),
  ];
  return project;
}

/** Stubs `fetch` so any network access in the offline path fails loudly. */
function forbidNetwork() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('network access attempted by the offline planner');
  });
}

describe('planOfflineDirector', () => {
  it('resolves a schema-valid plan for video + "30s energetic reel" with zero network access', async () => {
    const fetchSpy = forbidNetwork();

    const result = await planOfflineDirector(videoProject(), '30s energetic reel', { analyze: false });

    expect(fetchSpy).not.toHaveBeenCalled();
    const parsed = parseEditPlan(result.plan);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.plan.planVersion).toBe(1);
      expect(Array.isArray(parsed.plan.ops)).toBe(true);
      // The local Film Grammar actually planned something for real footage.
      expect(parsed.plan.ops.length).toBeGreaterThan(0);
    }
    expect(result.summary.length).toBeGreaterThan(0);
    expect(result.styleId.length).toBeGreaterThan(0);
    expect(Array.isArray(result.beats)).toBe(true);
    expect(Array.isArray(result.notes)).toBe(true);
    expect(result.notes.length).toBeGreaterThan(0);
  });

  it('resolves with default options (analyze omitted) without decoding audio or calling out', async () => {
    const fetchSpy = forbidNetwork();

    const result = await planOfflineDirector(videoProject(), '30s energetic reel');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(parseEditPlan(result.plan).ok).toBe(true);
  });

  it('resolves an empty-but-valid plan with ops: [] when the bin has no visual media', async () => {
    const fetchSpy = forbidNetwork();
    const project = createDefaultProject('Empty bin');
    project.media = [];
    project.clips = [];

    const result = await planOfflineDirector(project, '30s energetic reel', { analyze: false });

    expect(fetchSpy).not.toHaveBeenCalled();
    const parsed = parseEditPlan(result.plan);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.plan.planVersion).toBe(1);
      expect(parsed.plan.ops).toEqual([]);
    }
    expect(result.beats).toEqual([]);
    expect(result.notes.length).toBeGreaterThan(0);
    expect(result.summary.length).toBeGreaterThan(0);
  });

  it('never throws for an empty or hostile prompt', async () => {
    const fetchSpy = forbidNetwork();
    const project = videoProject();

    await expect(planOfflineDirector(project, '', { analyze: false })).resolves.toBeTruthy();
    await expect(planOfflineDirector(project, '   ', { analyze: false })).resolves.toBeTruthy();
    // A non-string prompt must degrade, not explode (defensive contract).
    await expect(
      planOfflineDirector(project, undefined as unknown as string, { analyze: false }),
    ).resolves.toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('cuts an image-only project without throwing and emits image clips', async () => {
    const fetchSpy = forbidNetwork();
    const project = createDefaultProject('Still montage');
    project.media = [
      {
        id: 'still-1',
        kind: 'image',
        name: 'Still 01',
        fileName: 'still-01.jpg',
        duration: 0,
        width: 1920,
        height: 1080,
        importedAt: Date.now(),
      },
    ];
    project.clips = [];

    const result = await planOfflineDirector(project, 'warm travel montage', { analyze: false });

    expect(fetchSpy).not.toHaveBeenCalled();
    const parsed = parseEditPlan(result.plan);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.plan.ops.length).toBeGreaterThan(0);
      const imageClips = parsed.plan.ops.filter((op) => op.op === 'add_clip' && op.kind === 'image');
      expect(imageClips.length).toBeGreaterThan(0);
      // A still has no in-point.
      for (const clip of imageClips) {
        if (clip.op === 'add_clip') expect(clip.in).toBe(0);
      }
    }
    expect(result.notes.some((note) => /could not plan|error/i.test(note))).toBe(false);
  });

  it('cuts a mixed video + image project with both clip kinds', async () => {
    const fetchSpy = forbidNetwork();
    const project = createDefaultProject('Mixed montage');
    project.media = [
      { ...TEST_MEDIA },
      {
        id: 'still-1',
        kind: 'image',
        name: 'Still 01',
        fileName: 'still-01.jpg',
        duration: 0,
        width: 1920,
        height: 1080,
        importedAt: Date.now(),
      },
    ];
    project.clips = [];

    const result = await planOfflineDirector(project, 'warm travel montage', { analyze: false });

    expect(fetchSpy).not.toHaveBeenCalled();
    const parsed = parseEditPlan(result.plan);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.plan.ops.length).toBeGreaterThan(0);
      const clips = parsed.plan.ops.filter((op) => op.op === 'add_clip');
      expect(clips.some((op) => op.op === 'add_clip' && op.kind === 'video')).toBe(true);
      expect(clips.some((op) => op.op === 'add_clip' && op.kind === 'image')).toBe(true);
    }
  });
});
