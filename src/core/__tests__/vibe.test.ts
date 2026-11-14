import { describe, expect, it } from 'vitest';
import type { VibeDef } from '../catalog/types';
import type { Project } from '../types';
import { nearestBeat, paceSequence, planVibe, scaleGrade, vibeTargetClips } from '../vibe';
import { emptyTestProject, TRACK_IDS, withClip } from './testUtils';

const VIBE: VibeDef = {
  id: 'test-vibe',
  name: 'Test Vibe',
  tagline: 'a fixture',
  keywords: ['test'],
  grade: { temperature: 0.4, contrast: 1.2, saturation: 1.1 },
  look: 'teal-ember',
  transition: { type: 'fade', duration: 0.5 },
  titleId: 'opener-bold',
  captionPreset: 'clean',
  effects: [{ effectId: 'grain', amount: 0.3 }],
  pacing: { cutMin: 1.5, cutMax: 3, beatSync: false },
};

function projectWithClips(): Project {
  let project = emptyTestProject();
  project = withClip(project, { kind: 'video', trackId: TRACK_IDS.video, mediaId: 'm1', start: 0, duration: 6 });
  project = withClip(project, { kind: 'video', trackId: TRACK_IDS.video, mediaId: 'm1', start: 6, duration: 6 });
  project = withClip(project, { kind: 'video', trackId: TRACK_IDS.video, mediaId: 'm1', start: 12, duration: 6 });
  return project;
}

describe('vibe grade scaling', () => {
  it('leaves values untouched at full intensity and neutral at zero', () => {
    const full = scaleGrade(VIBE.grade, 1);
    expect(full.temperature).toBeCloseTo(0.4, 6);
    expect(full.contrast).toBeCloseTo(1.2, 6);

    const off = scaleGrade(VIBE.grade, 0);
    expect(off.temperature).toBeCloseTo(0, 6);
    expect(off.contrast).toBeCloseTo(1, 6);
    expect(off.saturation).toBeCloseTo(1, 6);
  });

  it('halves the distance from neutral at half intensity', () => {
    const half = scaleGrade(VIBE.grade, 0.5);
    expect(half.temperature).toBeCloseTo(0.2, 6);
    expect(half.contrast).toBeCloseTo(1.1, 6);
    expect(half.saturation).toBeCloseTo(1.05, 6);
  });

  it('scales the colour wheel triples towards neutral', () => {
    const half = scaleGrade({ lift: { r: 1.2, g: 0.8, b: 1 } }, 0.5);
    expect(half.lift?.r).toBeCloseTo(1.1, 6);
    expect(half.lift?.g).toBeCloseTo(0.9, 6);
    expect(half.lift?.b).toBeCloseTo(1, 6);
  });

  it('keeps the look id through any intensity', () => {
    expect(scaleGrade({ look: 'vhs' }, 0.25).look).toBe('vhs');
  });
});

describe('beat helpers', () => {
  it('finds the nearest beat inside tolerance', () => {
    expect(nearestBeat([0.5, 1.0, 1.5], 1.42, 0.25)).toBe(1.5);
    expect(nearestBeat([0.5, 1.0], 3, 0.25)).toBeNull();
    expect(nearestBeat([], 1)).toBeNull();
  });

  it('snaps pacing to beats when the vibe asks for it', () => {
    const clips = [
      { id: 'a', start: 0, duration: 6, in: 0 },
      { id: 'b', start: 6, duration: 6, in: 0 },
      { id: 'c', start: 12, duration: 6, in: 0 },
    ];
    const syncVibe: VibeDef = { ...VIBE, pacing: { cutMin: 2, cutMax: 3, beatSync: true } };
    const result = paceSequence(clips, syncVibe, { beats: [0, 2.4, 5.1, 7.6, 10.2] });
    expect(result.snappedToBeats).toBe(true);
    // every clip boundary that could snap sits on a beat
    for (const item of result.layout) {
      const onBeat = [0, 2.4, 5.1, 7.6, 10.2].some((beat) => Math.abs(beat - item.start) < 1e-6);
      expect(onBeat).toBe(true);
    }
  });
});

describe('paceSequence', () => {
  it('never exceeds the vibe cut length and never outlives the source', () => {
    const result = paceSequence(
      [
        { id: 'a', start: 0, duration: 9, in: 0 },
        { id: 'b', start: 9, duration: 0.4, in: 0 },
      ],
      VIBE,
      {},
    );
    expect(result.layout[0].duration).toBeLessThanOrEqual(VIBE.pacing.cutMax);
    expect(result.layout[0].duration).toBeGreaterThanOrEqual(VIBE.pacing.cutMin);
    // a clip shorter than the minimum keeps its own length
    expect(result.layout[1].duration).toBeCloseTo(0.4, 6);
  });

  it('lays clips back to back from the anchor without gaps', () => {
    const result = paceSequence(
      [
        { id: 'a', start: 4, duration: 9, in: 0 },
        { id: 'b', start: 20, duration: 9, in: 0 },
      ],
      VIBE,
      {},
    );
    expect(result.layout[0].start).toBe(4);
    expect(result.layout[1].start).toBeCloseTo(4 + result.layout[0].duration, 6);
  });
});

describe('planVibe', () => {
  it('emits grade, effect, transition, pacing and title ops for a real project', () => {
    const project = projectWithClips();
    const { plan, orderedClipIds, pacing } = planVibe(project, VIBE);

    expect(orderedClipIds).toHaveLength(3);
    expect(pacing.cutCount).toBe(3);

    const kinds = plan.ops.map((op) => op.op);
    expect(kinds.filter((kind) => kind === 'apply_grade')).toHaveLength(3);
    expect(kinds.filter((kind) => kind === 'add_effect')).toHaveLength(3);
    // two cuts => two incoming transitions
    expect(kinds.filter((kind) => kind === 'set_transition')).toHaveLength(2);
    expect(kinds).toContain('add_title');
    expect(plan.summary).toContain('Test Vibe');
  });

  it('applies the look it was authored with and honours intensity', () => {
    const project = projectWithClips();
    const { plan } = planVibe(project, VIBE, { intensity: 0.5 });
    const gradeOp = plan.ops.find((op) => op.op === 'apply_grade');
    expect(gradeOp).toBeDefined();
    if (gradeOp?.op !== 'apply_grade') throw new Error('expected a grade op');
    expect(gradeOp.grade.look).toBe('teal-ember');
    expect(gradeOp.grade.temperature).toBeCloseTo(0.2, 6);
    expect(plan.warnings?.some((warning) => warning.includes('50%'))).toBe(true);
  });

  it('ducks the chosen music bed and warns when there is none', () => {
    let project = projectWithClips();
    project = withClip(project, {
      kind: 'audio',
      trackId: TRACK_IDS.audio,
      mediaId: 'm-audio',
      start: 0,
      duration: 18,
    });

    const silent = planVibe(project, VIBE).plan;
    expect(silent.warnings?.some((w) => w.includes('No music clip'))).toBe(true);

    const music = project.clips.find((clip) => clip.kind === 'audio');
    if (!music) throw new Error('fixture has no audio clip');
    const ducked = planVibe(project, VIBE, { musicClipId: music.id }).plan;
    expect(ducked.ops.some((op) => op.op === 'set_track_audio')).toBe(true);
    expect(ducked.ops.some((op) => op.op === 'set_audio')).toBe(true);
  });

  it('refuses to invent an edit when there is nothing visual to restyle', () => {
    const { plan, orderedClipIds } = planVibe(emptyTestProject(), VIBE);
    expect(plan.ops).toHaveLength(0);
    expect(orderedClipIds).toHaveLength(0);
    expect(plan.warnings?.[0]).toMatch(/no video|nothing/i);
  });

  it('keeps the user titles when asked, and skips them otherwise', () => {
    const project = projectWithClips();
    expect(planVibe(project, VIBE, { keepTitles: true }).plan.ops.some((op) => op.op === 'add_title')).toBe(false);
    expect(planVibe(project, VIBE).plan.ops.some((op) => op.op === 'add_title')).toBe(true);
  });

  it('targets only the clips it was given', () => {
    const project = projectWithClips();
    const visual = vibeTargetClips(project);
    const { orderedClipIds } = planVibe(project, VIBE, { clipIds: [visual[1].id] });
    expect(orderedClipIds).toEqual([visual[1].id]);
  });
});
