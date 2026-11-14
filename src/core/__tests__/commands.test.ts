import { describe, expect, it } from 'vitest';
import {
  applyEditOp,
  applySplitScreenTransform,
  applyTransaction,
  applyVibeToProject,
  normaliseClip,
  normaliseGrade,
  removeTrackCascade,
  revertApplyResult,
  revertPatches,
  splitClipDataForTest,
  type ApplyResult,
} from '../commands';
import { VIBES } from '../catalog/vibes';
import { findLayout } from '../catalog/layouts';
import { findTitle } from '../catalog/titles';
import { clipsOnTrack, createClip, createDefaultProject, trackById } from '../project';
import { resolveAnimatedValue } from '../keyframes';
import { parseProject } from '../schema';
import { DEFAULT_SHAPE, resolveGrade } from '../types';
import type { Clip, EditOp, Project, ShapeStyle } from '../types';
import { buildTestProject, emptyTestProject, TEST_MEDIA, TRACK_IDS } from './testUtils';

/** Apply one op and confirm apply -> revert returns the exact input project. */
function applyAndRevert(project: Project, op: EditOp): ApplyResult {
  const result = applyEditOp(project, op);
  expect(result.changed).toBe(true);
  const reverted = revertApplyResult(result.project, result);
  expect(reverted).toEqual(project);
  return result;
}

/** Find a clip by kind for assertions. */
function clipsOfKind(project: Project, kind: Clip['kind']): Clip[] {
  return project.clips.filter((clip) => clip.kind === kind);
}

describe('every EditOp applies and reverts exactly', () => {
  it('add_clip (video)', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, {
      op: 'add_clip',
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 7,
      duration: 2,
      in: 1,
    });
    expect(result.createdClipIds).toHaveLength(1);
    expect(result.project.clips).toHaveLength(2);
  });

  it('add_clip (text with partial style)', () => {
    const project = buildTestProject();
    applyAndRevert(project, {
      op: 'add_clip',
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 1,
      duration: 2,
      text: { text: 'Hello', fontSize: 140 },
      label: 'Title',
    });
  });

  it('update_clip', () => {
    const project = buildTestProject();
    applyAndRevert(project, {
      op: 'update_clip',
      clipId: 'clip-base',
      props: { opacity: 0.4, transform: { x: 20, y: -10, scale: 1.2, rotation: 5 } },
    });
  });

  it('remove_clip', () => {
    const project = buildTestProject();
    applyAndRevert(project, { op: 'remove_clip', clipId: 'clip-base' });
  });

  it('move_clip', () => {
    const project = buildTestProject();
    applyAndRevert(project, { op: 'move_clip', clipId: 'clip-base', start: 7 });
  });

  it('split_clip', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, { op: 'split_clip', clipId: 'clip-base', at: 2 });
    expect(result.createdClipIds).toHaveLength(1);
    const clips = clipsOnTrack(result.project, TRACK_IDS.video);
    expect(clips).toHaveLength(2);
    expect(clips[0].start).toBe(0);
    expect(clips[0].duration).toBe(2);
    expect(clips[1].start).toBe(2);
    expect(clips[1].duration).toBe(4);
    expect(clips[1].in).toBeCloseTo(2, 6);
  });

  it('set_transition', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, {
      op: 'set_transition',
      clipId: 'clip-base',
      edge: 'in',
      transition: { type: 'fade', duration: 0.5 },
    });
    expect(clipsOfKind(result.project, 'video')[0].transitionIn).toEqual({ type: 'fade', duration: 0.5 });
  });

  it('add_motion', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, {
      op: 'add_motion',
      templateId: 'lower-third',
      start: 7,
      duration: 3,
      params: { text: 'Name', accent: true },
      trackId: TRACK_IDS.overlay,
    });
    expect(result.createdClipIds).toHaveLength(1);
    const motion = clipsOfKind(result.project, 'motion')[0];
    expect(motion.motion?.templateId).toBe('lower-third');
    expect(motion.motion?.params).toEqual({ text: 'Name', accent: true });
  });

  it('add_captions', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, {
      op: 'add_captions',
      cues: [
        { start: 1, end: 2.5, text: 'First line' },
        { start: 2.5, end: 4, text: 'Second line' },
      ],
      style: { fontSize: 72 },
    });
    expect(result.createdClipIds).toHaveLength(1);
    const caption = clipsOfKind(result.project, 'caption')[0];
    expect(caption.caption?.cues).toHaveLength(2);
    expect(caption.caption?.style.fontSize).toBe(72);
  });

  it('set_audio', () => {
    const project = buildTestProject();
    applyAndRevert(project, {
      op: 'set_audio',
      clipId: 'clip-base',
      volume: 0.25,
      muted: true,
    });
  });

  it('apply_style', () => {
    const project = buildTestProject();
    applyAndRevert(project, { op: 'apply_style', styleId: 'punchy-cuts', options: { intensity: 2 } });
  });

  it('add_track', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, { op: 'add_track', kind: 'text', name: 'Titles' });
    expect(result.createdTrackIds).toHaveLength(1);
    expect(result.project.tracks.map((track) => track.kind)).toContain('text');
  });

  it('set_project_settings', () => {
    const project = buildTestProject();
    applyAndRevert(project, {
      op: 'set_project_settings',
      settings: { width: 1920, height: 1080, fps: 60 },
    });
  });
});

describe('guards', () => {
  it('rejects zero or negative durations', () => {
    const project = buildTestProject();
    const result = applyEditOp(project, {
      op: 'add_clip',
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 7,
      duration: 0,
    });
    expect(result.changed).toBe(false);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('rejects clips referencing missing media', () => {
    const project = buildTestProject();
    const result = applyEditOp(project, {
      op: 'add_clip',
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: 'missing-media',
      start: 7,
      duration: 2,
    });
    expect(result.changed).toBe(false);
    expect(result.warnings.join(' ')).toContain('media');
  });

  it('clamps negative starts to zero', () => {
    const project = emptyTestProject();
    const result = applyEditOp(project, {
      op: 'add_clip',
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: -5,
      duration: 2,
    });
    expect(result.changed).toBe(true);
    expect(result.project.clips[0].start).toBe(0);
  });

  it('pushes overlapping inserts to the next free slot', () => {
    const project = buildTestProject(); // clip 0..6
    const result = applyEditOp(project, {
      op: 'add_clip',
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 2,
      duration: 2,
    });
    expect(result.project.clips[1].start).toBe(6);
    expect(result.warnings.join(' ')).toContain('overlapping');
  });

  it('does not run media clips past the end of the source', () => {
    const project = emptyTestProject(); // TEST_MEDIA is 12s
    const result = applyEditOp(project, {
      op: 'add_clip',
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 0,
      duration: 30,
      in: 2,
    });
    expect(result.changed).toBe(true);
    expect(result.project.clips[0].duration).toBe(10); // 12 - 2
  });

  it('rejects edits on locked tracks', () => {
    const locked = buildTestProject();
    locked.tracks = locked.tracks.map((track) =>
      track.id === TRACK_IDS.video ? { ...track, locked: true } : track,
    );
    expect(applyEditOp(locked, { op: 'remove_clip', clipId: 'clip-base' }).changed).toBe(false);
    expect(
      applyEditOp(locked, { op: 'move_clip', clipId: 'clip-base', start: 8 }).changed,
    ).toBe(false);
  });

  it('raises a warning but still applies unknown-track fallbacks', () => {
    const project = buildTestProject();
    const result = applyEditOp(project, {
      op: 'add_clip',
      trackId: 'no-such-track',
      kind: 'text',
      start: 7,
      duration: 2,
      text: { text: 'fallback' },
    });
    expect(result.changed).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.project.clips.find((clip) => clip.kind === 'text')?.trackId).toBe(TRACK_IDS.overlay);
  });

  it('trims instead of overlapping the next clip', () => {
    const project = buildTestProject(); // base 0..6
    project.clips.push(
      createClip({ id: 'clip-next', trackId: TRACK_IDS.video, kind: 'shape', start: 8, duration: 2 }),
    );
    const result = applyEditOp(project, {
      op: 'update_clip',
      clipId: 'clip-base',
      props: { duration: 20 },
    });
    expect(result.changed).toBe(true);
    const base = result.project.clips.find((clip) => clip.id === 'clip-base');
    expect(base?.duration).toBe(8); // clamped to the next clip start
    expect(result.warnings.join(' ')).toContain('next clip');
  });

  it('allows trimming a short clip but never below the minimum duration', () => {
    const project = emptyTestProject();
    const added = applyEditOp(project, {
      op: 'add_clip',
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 0,
      duration: 3,
    });
    const id = added.createdClipIds[0];
    const trimmed = applyEditOp(added.project, {
      op: 'update_clip',
      clipId: id,
      props: { duration: 0 },
    });
    const clip = trimmed.project.clips.find((item) => item.id === id);
    expect(clip?.duration).toBeGreaterThanOrEqual(0.05);
  });

  it('rejects split times outside the clip or too close to a boundary', () => {
    const project = buildTestProject(); // clip 0..6
    for (const at of [-1, 0, 0.01, 5.99, 6, 8]) {
      const result = applyEditOp(project, { op: 'split_clip', clipId: 'clip-base', at });
      expect(result.changed, `split at ${at}`).toBe(false);
    }
  });

  it('splits keyframes so both halves keep animating', () => {
    const project = buildTestProject();
    project.clips[0] = normaliseClip({
      ...project.clips[0],
      keyframes: { x: [{ t: 0, v: 0 }, { t: 4, v: 100 }] },
    });
    const result = applyEditOp(project, { op: 'split_clip', clipId: 'clip-base', at: 2 });
    const [left, right] = clipsOnTrack(result.project, TRACK_IDS.video);
    expect(resolveAnimatedValue(left, 'x', 1)).toBeCloseTo(25, 4);
    expect(resolveAnimatedValue(right, 'x', 1)).toBeCloseTo(75, 4); // original t=3
  });

  it('splits caption cues across the cut', () => {
    const project = buildTestProject();
    project.clips.push(
      createClip({
        id: 'clip-caption',
        trackId: TRACK_IDS.caption,
        kind: 'caption',
        start: 0,
        duration: 6,
        caption: {
          style: {
            preset: 'clean',
            fontSize: 64,
            color: '#fff',
            background: null,
            highlightColor: null,
            positionY: 0.8,
            uppercase: false,
          },
          cues: [
            { start: 0, end: 2, text: 'before' },
            { start: 2, end: 4, text: 'after' },
          ],
        },
      }),
    );
    const result = applyEditOp(project, { op: 'split_clip', clipId: 'clip-caption', at: 3 });
    const halves = clipsOnTrack(result.project, TRACK_IDS.caption).filter((clip) => clip.kind === 'caption');
    expect(halves).toHaveLength(2);
  });

  it('clamps oversized transitions to half the clip', () => {
    const project = buildTestProject(); // 6s clip
    const result = applyEditOp(project, {
      op: 'set_transition',
      clipId: 'clip-base',
      edge: 'in',
      transition: { type: 'zoom-in', duration: 100 },
    });
    expect(result.project.clips[0].transitionIn).toEqual({ type: 'zoom-in', duration: 3 });
  });

  it('treats a cut transition as no transition', () => {
    const project = buildTestProject();
    project.clips[0] = { ...project.clips[0], transitionIn: { type: 'fade', duration: 1 } };
    const result = applyEditOp(project, {
      op: 'set_transition',
      clipId: 'clip-base',
      edge: 'in',
      transition: { type: 'cut', duration: 1 },
    });
    expect(result.changed).toBe(true);
    expect(result.project.clips[0].transitionIn).toBeNull();
  });

  it('clamps project settings to sane bounds', () => {
    const project = buildTestProject();
    const result = applyEditOp(project, {
      op: 'set_project_settings',
      settings: { width: -100, fps: 1000 },
    });
    expect(result.project.settings.width).toBe(16);
    expect(result.project.settings.fps).toBe(240);
  });

  it('replaces overlapping captions instead of stacking them', () => {
    const project = buildTestProject();
    const first = applyEditOp(project, {
      op: 'add_captions',
      cues: [{ start: 1, end: 3, text: 'one' }],
    });
    const second = applyEditOp(first.project, {
      op: 'add_captions',
      cues: [{ start: 2, end: 4, text: 'two' }],
    });
    const captions = clipsOfKind(second.project, 'caption');
    expect(captions).toHaveLength(1);
    expect(captions[0].caption?.cues[0].text).toBe('two');
    // undo of the replacement brings the old caption clip back
    expect(revertApplyResult(second.project, second)).toEqual(first.project);
  });

  it('creates a caption track when the project has none', () => {
    const project = createDefaultProject();
    project.tracks = project.tracks.filter((track) => track.kind !== 'caption');
    const result = applyEditOp(project, {
      op: 'add_captions',
      cues: [{ start: 0, end: 2, text: 'hello' }],
    });
    expect(result.changed).toBe(true);
    expect(result.createdTrackIds).toHaveLength(1);
    expect(result.project.tracks.some((track) => track.kind === 'caption')).toBe(true);
    expect(revertApplyResult(result.project, result)).toEqual(project);
  });

  it('removes a track together with its clips (cascade)', () => {
    const project = buildTestProject();
    const added = applyEditOp(project, { op: 'add_track', kind: 'text' });
    const trackId = added.createdTrackIds[0];
    const withClip = applyEditOp(added.project, {
      op: 'add_clip',
      trackId,
      kind: 'text',
      start: 1,
      duration: 2,
      text: { text: 'on the new track' },
    });
    const trimmed = removeTrackCascade(withClip.project, trackId);
    expect(trackById(trimmed, trackId)).toBeUndefined();
    expect(trimmed.clips.some((clip) => clip.trackId === trackId)).toBe(false);
  });
});

describe('transactions', () => {
  it('applies ops as one unit and reports created ids', () => {
    const project = buildTestProject();
    const outcome = applyTransaction(project, [
      {
        op: 'add_clip',
        trackId: TRACK_IDS.overlay,
        kind: 'text',
        start: 7,
        duration: 2,
        text: { text: 'plan' },
      },
      { op: 'set_audio', clipId: 'clip-base', volume: 0.5 },
    ]);
    expect(outcome.changed).toBe(true);
    expect(outcome.createdClipIds).toHaveLength(1);
    expect(outcome.appliedOps).toHaveLength(2);
  });

  it('rolls back every op when one throws', () => {
    const project = buildTestProject();
    const evil = {
      op: 'remove_clip' as const,
      get clipId(): string {
        throw new Error('exploding op');
      },
    };
    const outcome = applyTransaction(project, [
      {
        op: 'add_clip',
        trackId: TRACK_IDS.overlay,
        kind: 'text',
        start: 7,
        duration: 2,
        text: { text: 'never lands' },
      },
      evil,
    ]);
    expect(outcome.changed).toBe(false);
    expect(outcome.project).toEqual(project);
    expect(outcome.warnings.join(' ')).toContain('rolled back');
  });

  it('does not create a transaction for no-op ops', () => {
    const project = buildTestProject();
    const outcome = applyTransaction(project, [
      { op: 'remove_clip', clipId: 'does-not-exist' },
      { op: 'split_clip', clipId: 'clip-base', at: 0 },
    ]);
    expect(outcome.changed).toBe(false);
    expect(outcome.project).toBe(project);
  });
});

describe('splitClipDataForTest helper', () => {
  it('exposes the split math for tests and future UI previews', () => {
    const clip = createClip({
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 1,
      duration: 4,
      in: 2,
      speed: 2,
      fadeOut: 0.5,
    });
    const { left, right } = splitClipDataForTest(clip, 1.5);
    expect(right.start).toBe(2.5);
    expect(right.duration).toBe(2.5);
    expect(right.in).toBeCloseTo(2 + 1.5 * 2, 6);
    expect(left.fadeOut).toBe(0);
    expect(right.fadeIn).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// new-model ops (grade, effects, keying, blend, speed ramp, title, shape,
// split screen, track mixer, vibes)
// ---------------------------------------------------------------------------

function clipIn(project: Project, clipId: string): Clip {
  const clip = project.clips.find((item) => item.id === clipId);
  if (!clip) throw new Error(`clip "${clipId}" not found`);
  return clip;
}

/** Two stacked 6s video clips, the standard fixture for layout ops. */
function twoClipProject(): Project {
  const project = buildTestProject(); // clip-base, 0..6 on the video track
  return {
    ...project,
    clips: [
      ...project.clips,
      createClip({
        id: 'clip-second',
        trackId: TRACK_IDS.video,
        kind: 'video',
        mediaId: TEST_MEDIA.id,
        start: 7,
        duration: 4,
      }),
    ],
  };
}

describe('apply_grade', () => {
  it('merges the grade onto the clip and reverts', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, {
      op: 'apply_grade',
      clipId: 'clip-base',
      grade: { contrast: 1.2, saturation: 0.8, look: 'teal-ember' },
    });
    expect(clipIn(result.project, 'clip-base').grade).toEqual({
      contrast: 1.2,
      saturation: 0.8,
      look: 'teal-ember',
    });
  });

  it('merges onto the existing grade by default and replaces it when asked', () => {
    const project = buildTestProject();
    const first = applyEditOp(project, {
      op: 'apply_grade',
      clipId: 'clip-base',
      grade: { contrast: 1.25 },
    });
    const merged = applyEditOp(first.project, {
      op: 'apply_grade',
      clipId: 'clip-base',
      grade: { saturation: 0.9 },
    });
    expect(clipIn(merged.project, 'clip-base').grade).toEqual({ contrast: 1.25, saturation: 0.9 });

    const replaced = applyEditOp(first.project, {
      op: 'apply_grade',
      clipId: 'clip-base',
      grade: { saturation: 0.5 },
      merge: false,
    });
    expect(clipIn(replaced.project, 'clip-base').grade).toEqual({ saturation: 0.5 });
  });

  it('clamps values to their documented ranges and drops unknown keys', () => {
    const project = buildTestProject();
    const result = applyEditOp(project, {
      op: 'apply_grade',
      clipId: 'clip-base',
      grade: { temperature: 4, hue: 900, vignette: 3, sharpen: -2, bogus: 1 } as never,
    });
    const grade = clipIn(result.project, 'clip-base').grade;
    expect(grade).toEqual({ temperature: 1, hue: 180, vignette: 1, sharpen: 0 });
  });

  it('rejects a grade with no known fields, a missing clip and a locked track', () => {
    const project = buildTestProject();
    expect(
      applyEditOp(project, { op: 'apply_grade', clipId: 'clip-base', grade: { nope: 1 } as never }).changed,
    ).toBe(false);
    expect(applyEditOp(project, { op: 'apply_grade', clipId: 'ghost', grade: { contrast: 1.1 } }).changed).toBe(
      false,
    );
    const locked = buildTestProject();
    locked.tracks = locked.tracks.map((track) =>
      track.id === TRACK_IDS.video ? { ...track, locked: true } : track,
    );
    expect(
      applyEditOp(locked, { op: 'apply_grade', clipId: 'clip-base', grade: { contrast: 1.1 } }).changed,
    ).toBe(false);
  });

  it('normaliseGrade matches resolveGrade semantics for known keys', () => {
    expect(normaliseGrade({ exposure: 0.4, tint: -0.5 })).toEqual({ exposure: 0.4, tint: -0.5 });
    expect(normaliseGrade({ lift: { r: 1.5 } } as never)).toEqual({ lift: { r: 1.5 } });
    expect(resolveGrade({ lift: { r: 1.5 } } as never).lift.g).toBe(1);
  });
});

describe('add_effect / remove_effect', () => {
  it('adds an effect instance and reverts', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, {
      op: 'add_effect',
      clipId: 'clip-base',
      effectId: 'blur',
      amount: 0.3,
      params: { radius: 12 },
    });
    const effects = clipIn(result.project, 'clip-base').effects ?? [];
    expect(effects).toHaveLength(1);
    expect(effects[0].effectId).toBe('blur');
    expect(effects[0].amount).toBe(0.3);
    expect(effects[0].params).toEqual({ radius: 12 });
    expect(effects[0].enabled).toBe(true);
    expect(effects[0].id.length).toBeGreaterThan(0);
  });

  it('replaces an existing instance of the same effect instead of stacking', () => {
    const project = buildTestProject();
    const first = applyEditOp(project, { op: 'add_effect', clipId: 'clip-base', effectId: 'glow' });
    const second = applyEditOp(first.project, {
      op: 'add_effect',
      clipId: 'clip-base',
      effectId: 'glow',
      amount: 0.9,
    });
    const effects = clipIn(second.project, 'clip-base').effects ?? [];
    expect(effects).toHaveLength(1);
    expect(effects[0].amount).toBe(0.9);
    expect(second.warnings.join(' ')).toContain('replaced');
    expect(revertApplyResult(second.project, second)).toEqual(first.project);
  });

  it('rejects unknown effect ids and missing clips', () => {
    const project = buildTestProject();
    expect(
      applyEditOp(project, { op: 'add_effect', clipId: 'clip-base', effectId: 'sparkle' as never }).changed,
    ).toBe(false);
    expect(applyEditOp(project, { op: 'add_effect', clipId: 'ghost', effectId: 'blur' }).changed).toBe(false);
  });

  it('removes every instance of an effect id and reverts', () => {
    const project = buildTestProject();
    const withEffects = applyEditOp(project, { op: 'add_effect', clipId: 'clip-base', effectId: 'grain' });
    const both = applyEditOp(withEffects.project, { op: 'add_effect', clipId: 'clip-base', effectId: 'vhs' });
    const result = applyEditOp(both.project, { op: 'remove_effect', clipId: 'clip-base', effectId: 'grain' });
    expect(result.changed).toBe(true);
    const effects = clipIn(result.project, 'clip-base').effects ?? [];
    expect(effects.map((effect) => effect.effectId)).toEqual(['vhs']);
    expect(revertApplyResult(result.project, result)).toEqual(both.project);
  });

  it('reports a no-op when the effect is not on the clip', () => {
    const project = buildTestProject();
    const result = applyEditOp(project, { op: 'remove_effect', clipId: 'clip-base', effectId: 'grain' });
    expect(result.changed).toBe(false);
    expect(result.warnings.join(' ')).toContain('no "grain" instance');
  });
});

describe('set_mask / set_chroma / set_blend', () => {
  it('sets and clears a mask, and reverts each step', () => {
    const project = buildTestProject();
    const set = applyAndRevert(project, {
      op: 'set_mask',
      clipId: 'clip-base',
      mask: {
        shape: 'ellipse',
        x: 0.5,
        y: 0.5,
        w: 0.6,
        h: 0.4,
        feather: 0.2,
        roundness: 0,
        rotation: 0,
        angle: 0,
        invert: false,
      },
    });
    expect(clipIn(set.project, 'clip-base').mask?.shape).toBe('ellipse');
    const cleared = applyEditOp(set.project, { op: 'set_mask', clipId: 'clip-base', mask: null });
    expect(cleared.changed).toBe(true);
    expect(clipIn(cleared.project, 'clip-base').mask ?? null).toBeNull();
    expect(revertApplyResult(cleared.project, cleared)).toEqual(set.project);
  });

  it('clamps mask geometry into the frame', () => {
    const project = buildTestProject();
    const result = applyEditOp(project, {
      op: 'set_mask',
      clipId: 'clip-base',
      mask: {
        shape: 'triangle' as const,
        x: 2,
        y: -1,
        w: 5,
        h: 0.25,
        feather: 3,
        roundness: -4,
        rotation: 90,
        angle: 0,
        invert: true,
      },
    });
    const mask = clipIn(result.project, 'clip-base').mask;
    expect(mask).toMatchObject({ x: 1, y: 0, w: 1, h: 0.25, feather: 1, roundness: 0, invert: true });
  });

  it('rejects a mask body that is not an object', () => {
    const project = buildTestProject();
    const result = applyEditOp(project, { op: 'set_mask', clipId: 'clip-base', mask: 'round' as never });
    expect(result.changed).toBe(false);
    expect(result.warnings.join(' ')).toContain('mask');
  });

  it('sets and clears a chroma key with clamped thresholds', () => {
    const project = buildTestProject();
    const set = applyAndRevert(project, {
      op: 'set_chroma',
      clipId: 'clip-base',
      chroma: {
        enabled: true,
        color: 'green',
        custom: '#00b140',
        tolerance: 4,
        softness: -1,
        spill: 0.3,
        choke: 0.1,
      },
    });
    const chroma = clipIn(set.project, 'clip-base').chroma;
    expect(chroma).toMatchObject({ color: 'green', tolerance: 1, softness: 0, spill: 0.3, choke: 0.1 });
    const cleared = applyEditOp(set.project, { op: 'set_chroma', clipId: 'clip-base', chroma: null });
    expect(cleared.changed).toBe(true);
    expect(revertApplyResult(cleared.project, cleared)).toEqual(set.project);
  });

  it('sets a blend mode, rejects an unknown one and no-ops on the current mode', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, { op: 'set_blend', clipId: 'clip-base', blend: 'screen' });
    expect(clipIn(result.project, 'clip-base').blend).toBe('screen');
    expect(applyEditOp(project, { op: 'set_blend', clipId: 'clip-base', blend: 'dissolve' as never }).changed).toBe(
      false,
    );
    expect(applyEditOp(project, { op: 'set_blend', clipId: 'clip-base', blend: 'normal' }).changed).toBe(false);
  });
});

describe('set_speed_ramp', () => {
  it('sorts points, clamps t to the clip and keeps speed as the fallback', () => {
    const project = buildTestProject(); // clip-base is 6s at speed 1
    const result = applyAndRevert(project, {
      op: 'set_speed_ramp',
      clipId: 'clip-base',
      points: [
        { t: 4, v: 0.5, ease: 'easeOut' },
        { t: 0, v: 2 },
        { t: 99, v: 3 },
      ],
    });
    const clip = clipIn(result.project, 'clip-base');
    expect(clip.speedRamp?.points.map((point) => point.t)).toEqual([0, 4, 6]);
    expect(clip.speedRamp?.points.map((point) => point.v)).toEqual([2, 0.5, 3]);
    expect(clip.speed).toBe(1);
  });

  it('rejects points that have no usable t/v and clears a ramp with null', () => {
    const project = buildTestProject();
    for (const points of [
      [{ t: -1, v: 1 }],
      [{ t: 1, v: 0 }],
      [{ t: 1, v: -2 }],
      [],
      [{ t: Number.NaN, v: 1 }],
    ]) {
      const result = applyEditOp(project, { op: 'set_speed_ramp', clipId: 'clip-base', points });
      expect(result.changed, JSON.stringify(points)).toBe(false);
      expect(result.warnings.length).toBeGreaterThan(0);
    }

    const set = applyEditOp(project, {
      op: 'set_speed_ramp',
      clipId: 'clip-base',
      points: [{ t: 0, v: 1 }, { t: 3, v: 2 }],
    });
    const cleared = applyEditOp(set.project, { op: 'set_speed_ramp', clipId: 'clip-base', points: null });
    expect(cleared.changed).toBe(true);
    expect(clipIn(cleared.project, 'clip-base').speedRamp ?? null).toBeNull();
    expect(revertApplyResult(cleared.project, cleared)).toEqual(set.project);
  });
});

describe('add_title / add_shape', () => {
  it('inserts a text clip on the overlay track styled by the title template', () => {
    const project = emptyTestProject();
    const result = applyAndRevert(project, {
      op: 'add_title',
      titleId: 'bold-slam',
      start: 1,
      duration: 2.5,
      text: 'WE BUILD IN PUBLIC',
    });
    expect(result.createdClipIds).toHaveLength(1);
    const clip = clipsOfKind(result.project, 'text')[0];
    const template = findTitle('bold-slam');
    expect(template).toBeDefined();
    expect(clip.trackId).toBe(TRACK_IDS.overlay);
    expect(clip.label).toBe('bold-slam');
    expect(clip.text?.text).toBe('WE BUILD IN PUBLIC');
    // The catalog template owns the type style: a title never lands generic.
    expect(clip.text?.fontSize).toBe(template?.textStyle.fontSize);
    expect(clip.start).toBe(1);
    expect(clip.duration).toBe(2.5);
  });

  it('rejects a title without an id or with a bad duration', () => {
    const project = emptyTestProject();
    expect(applyEditOp(project, { op: 'add_title', titleId: '', start: 0, duration: 2 }).changed).toBe(false);
    expect(
      applyEditOp(project, { op: 'add_title', titleId: 'cold-open', start: 0, duration: 0 }).changed,
    ).toBe(false);
  });

  it('inserts a shape clip with ShapeStyle defaults merged from the op', () => {
    const project = emptyTestProject();
    const result = applyAndRevert(project, {
      op: 'add_shape',
      shape: { kind: 'ellipse', fill: '#ff0000' },
      start: 2,
      duration: 3,
      transform: { x: 40, y: -20, scale: 0.5, rotation: 10 },
      label: 'Blob',
    });
    expect(result.createdClipIds).toHaveLength(1);
    const clip = clipsOfKind(result.project, 'shape')[0];
    expect(clip.shape).toMatchObject({ kind: 'ellipse', fill: '#ff0000', stroke: null, radius: 0.12, progress: 1 });
    expect(clip.transform).toMatchObject({ x: 40, y: -20, scale: 0.5, rotation: 10 });
    expect(clip.label).toBe('Blob');
  });

  it('clamps shape style values and rejects a non-object shape', () => {
    const project = emptyTestProject();
    const result = applyEditOp(project, {
      op: 'add_shape',
      shape: { kind: 'progress' as ShapeStyle['kind'], progress: 4, radius: -1, drawOn: 900 },
      start: 0,
      duration: 1,
    });
    const shape = clipsOfKind(result.project, 'shape')[0].shape;
    expect(shape).toMatchObject({ kind: 'progress', progress: 1, radius: 0, drawOn: 60 });
    expect(applyEditOp(project, { op: 'add_shape', shape: 'rect' as never, start: 0, duration: 1 }).changed).toBe(
      false,
    );
  });
});

describe('split_screen', () => {
  it('tiles the clips with the layout geometry and reverts', () => {
    const project = twoClipProject();
    const result = applyAndRevert(project, {
      op: 'split_screen',
      layoutId: 'side-by-side',
      clipIds: ['clip-base', 'clip-second'],
    });
    const layout = findLayout('side-by-side');
    expect(layout).toBeDefined();
    const left = clipIn(result.project, 'clip-base');
    const right = clipIn(result.project, 'clip-second');
    expect(left.transform.scale).toBe(0.49);
    expect(right.transform.scale).toBe(0.49);
    expect(left.transform.x).toBeCloseTo((0.245 - 0.5) * project.settings.width, 4);
    expect(right.transform.x).toBeCloseTo((0.755 - 0.5) * project.settings.width, 4);
    // Each slot is inset on one axis, so each clip is cropped to its own rect.
    expect(left.mask).toMatchObject({ shape: 'rect', x: 0.245, y: 0.5, w: 0.49, h: 1 });
    expect(right.mask).toMatchObject({ shape: 'rect', x: 0.755, y: 0.5, w: 0.49, h: 1 });
    // Time is never touched.
    expect(left.start).toBe(0);
    expect(right.start).toBe(7);
    expect(result.warnings.join(' ')).not.toContain('unknown layout');
  });

  it('gives pip insets a rect mask so the picture cannot bleed', () => {
    const project = twoClipProject();
    const result = applyEditOp(project, {
      op: 'split_screen',
      layoutId: 'pip-corner',
      clipIds: ['clip-base', 'clip-second'],
    });
    const inset = clipIn(result.project, 'clip-second');
    const layout = findLayout('pip-corner');
    const rect = layout?.rects[1];
    expect(rect).toBeDefined();
    expect(inset.mask).toMatchObject({
      shape: 'rect',
      x: (rect?.x ?? 0) + (rect?.w ?? 0) / 2,
      y: (rect?.y ?? 0) + (rect?.h ?? 0) / 2,
      w: rect?.w,
      h: rect?.h,
      invert: false,
    });
    expect(clipIn(result.project, 'clip-base').mask ?? null).toBeNull();
  });

  it('falls back to built-in geometry for an unknown layout', () => {
    const project = twoClipProject();
    const result = applyEditOp(project, {
      op: 'split_screen',
      layoutId: 'not-a-layout',
      clipIds: ['clip-base'],
    });
    expect(result.changed).toBe(true);
    expect(result.warnings.join(' ')).toContain('unknown layout');
    expect(clipIn(result.project, 'clip-base').transform.scale).toBe(0.49);
  });

  it('rejects an empty clip list and warns about missing clips', () => {
    const project = twoClipProject();
    expect(applyEditOp(project, { op: 'split_screen', layoutId: 'side-by-side', clipIds: [] }).changed).toBe(false);
    const result = applyEditOp(project, {
      op: 'split_screen',
      layoutId: 'side-by-side',
      clipIds: ['ghost', 'clip-second'],
    });
    expect(result.changed).toBe(true);
    expect(result.warnings.join(' ')).toContain('"ghost" not found');
    expect(clipIn(result.project, 'clip-base').transform.scale).toBe(1);
  });

  it('never moves clips in time and says so when a window is passed', () => {
    const project = twoClipProject();
    const result = applyEditOp(project, {
      op: 'split_screen',
      layoutId: 'stacked-pair',
      clipIds: ['clip-base', 'clip-second'],
      start: 12,
      duration: 2,
    });
    expect(result.warnings.join(' ')).toContain('never moves clips in time');
    expect(clipIn(result.project, 'clip-base').start).toBe(0);
    expect(clipIn(result.project, 'clip-second').start).toBe(7);
  });

  it('exposes the pure transform helper for previews', () => {
    const layout = findLayout('side-by-side');
    if (!layout) throw new Error('layout catalog is missing side-by-side');
    const patches = applySplitScreenTransform(layout, ['a', 'b'], { width: 1000, height: 1000 });
    expect(patches).toHaveLength(2);
    expect(patches[0].patch.transform?.x).toBeCloseTo(-255, 4);
    expect(patches[1].patch.transform?.x).toBeCloseTo(255, 4);
    // Every slot is inset either horizontally or vertically, so both get a mask.
    expect(patches[0].patch.mask).toMatchObject({ shape: 'rect', w: 0.49, h: 1 });
    expect(patches[1].patch.mask).toMatchObject({ shape: 'rect', x: 0.755, w: 0.49, h: 1 });
  });
});

describe('set_track_audio', () => {
  it('merges clamped mixer values into the track and reverts', () => {
    const project = buildTestProject();
    const result = applyAndRevert(project, {
      op: 'set_track_audio',
      trackId: TRACK_IDS.video,
      audio: { volume: 5, pan: -0.4, duck: true, duckAmount: 2 },
    });
    expect(trackById(result.project, TRACK_IDS.video)?.audio).toEqual({
      volume: 2,
      pan: -0.4,
      duck: true,
      duckAmount: 1,
    });
  });

  it('rejects a missing track and an unknown field only', () => {
    const project = buildTestProject();
    expect(
      applyEditOp(project, { op: 'set_track_audio', trackId: 'ghost', audio: { volume: 0.5 } }).changed,
    ).toBe(false);
    const nothing = applyEditOp(project, {
      op: 'set_track_audio',
      trackId: TRACK_IDS.video,
      audio: { bogus: 1 } as never,
    });
    expect(nothing.changed).toBe(false);
  });
});

describe('apply_vibe', () => {
  const vibe = VIBES.find((item) => item.id === 'dreamy-travel-film');

  it('applies the catalog vibe to every clip through applyEditOp', () => {
    if (!vibe) throw new Error('vibe catalog is missing dreamy-travel-film');
    const project = twoClipProject();
    const result = applyAndRevert(project, { op: 'apply_vibe', vibeId: vibe.id });
    const first = clipIn(result.project, 'clip-base');
    const second = clipIn(result.project, 'clip-second');
    expect(first.grade?.look).toBe(vibe.look);
    expect(first.grade?.contrast).toBeCloseTo(vibe.grade.contrast ?? 1, 6);
    expect((first.effects ?? []).map((effect) => effect.effectId)).toEqual(
      vibe.effects.map((effect) => effect.effectId),
    );
    // The first clip keeps its own entrance; the second cut gets the vibe transition.
    expect(first.transitionIn ?? null).toBeNull();
    expect(second.transitionIn?.type).toBe(vibe.transition.type);
  });

  it('rejects an unknown vibe id', () => {
    const result = applyEditOp(buildTestProject(), { op: 'apply_vibe', vibeId: 'not-a-vibe' });
    expect(result.changed).toBe(false);
    expect(result.warnings.join(' ')).toContain('not in the catalog');
  });

  it('scales effect amounts and grade with intensity', () => {
    if (!vibe) throw new Error('vibe catalog is missing dreamy-travel-film');
    const project = buildTestProject();
    const half = applyVibeToProject(project, vibe, { intensity: 0.5, keepTitles: true });
    const clip = half.project.clips.find((item) => item.id === 'clip-base');
    const glow = vibe.effects.find((effect) => effect.effectId === 'glow');
    const applied = clip?.effects?.find((effect) => effect.effectId === 'glow');
    expect(applied?.amount).toBeCloseTo((glow?.amount ?? 0) * 0.5, 6);
    expect(clip?.grade?.contrast).toBeCloseTo(1 + ((vibe.grade.contrast ?? 1) - 1) * 0.5, 6);
  });

  it('is a pure function: the input project is untouched', () => {
    if (!vibe) throw new Error('vibe catalog is missing dreamy-travel-film');
    const project = buildTestProject();
    const before = JSON.parse(JSON.stringify(project)) as Project;
    applyVibeToProject(project, vibe);
    expect(project).toEqual(before);
  });

  it('touches only the requested selection', () => {
    if (!vibe) throw new Error('vibe catalog is missing dreamy-travel-film');
    const project = twoClipProject();
    const applied = applyVibeToProject(project, vibe, {
      applyTo: 'selection',
      clipIds: ['clip-second'],
      keepTitles: true,
    });
    const first = applied.project.clips.find((item) => item.id === 'clip-base');
    const second = applied.project.clips.find((item) => item.id === 'clip-second');
    expect(first?.grade).toBeUndefined();
    expect(first?.effects).toBeUndefined();
    expect(second?.grade?.look).toBe(vibe.look);
  });

  it('re-times the cut when targetDurationSec is passed', () => {
    if (!vibe) throw new Error('vibe catalog is missing dreamy-travel-film');
    const before = buildTestProject();
    const applied = applyVibeToProject(before, vibe, { targetDurationSec: 15, keepTitles: true });
    const paced = applied.project.clips
      .filter((clip) => clip.kind === 'video' || clip.kind === 'image')
      .sort((a, b) => a.start - b.start);
    expect(paced.length).toBeGreaterThan(0);
    // Every cut now sits inside the vibe's pacing window instead of just warning.
    for (const clip of paced) {
      expect(clip.duration).toBeLessThanOrEqual(vibe.pacing.cutMax + 1e-6);
      expect(clip.duration).toBeGreaterThan(0);
    }
    expect(applied.warnings.join(' ')).not.toContain('not applied by this applier');
  });
});

// ---------------------------------------------------------------------------
// normaliseClip guards + load/save round trip
// ---------------------------------------------------------------------------

describe('normaliseClip guards the new fields', () => {
  it('clamps grade numbers, drops unknown effect ids and clamps 0..1 fields', () => {
    const base = createClip({ trackId: 't', kind: 'video', mediaId: TEST_MEDIA.id, start: 0, duration: 4 });
    const clip = normaliseClip({
      ...base,
      grade: { contrast: 9, hue: -900, temperature: 0.25, bogus: 3 } as never,
      effects: [
        { id: 'fx-1', effectId: 'nope' as never, enabled: true, amount: 0.5 },
        { id: 'fx-2', effectId: 'blur', enabled: true, amount: 4 },
      ],
      mask: { shape: 'star', x: -1, y: 3, w: 0.5, h: 8, feather: 2, roundness: 0.5, rotation: 0, angle: 0, invert: false },
      chroma: { enabled: true, color: 'custom', custom: '#123456', tolerance: 5, softness: 0.5, spill: -1, choke: 2 },
      blend: 'screen',
      shape: { kind: 'ring' } as ShapeStyle,
    });
    expect(clip.grade).toEqual({ contrast: 3, hue: -180, temperature: 0.25 });
    expect(clip.effects).toHaveLength(1);
    expect(clip.effects?.[0]).toMatchObject({ effectId: 'blur', amount: 1 });
    expect(clip.mask).toMatchObject({ x: 0, y: 1, w: 0.5, h: 1, feather: 1 });
    expect(clip.chroma).toMatchObject({ tolerance: 1, spill: 0, choke: 1, color: 'custom' });
    // `fill` falls back to the shared default; assert against the constant so a
    // palette change can never leave this expectation stale.
    expect(clip.shape).toMatchObject({ kind: 'ring', fill: DEFAULT_SHAPE.fill, progress: 1 });
  });

  it('drops a grade and an effect list that have nothing usable left', () => {
    const base = createClip({ trackId: 't', kind: 'video', start: 0, duration: 2 });
    const clip = normaliseClip({
      ...base,
      grade: { bogus: 1 } as never,
      effects: [{ id: 'x', effectId: 'not-real' as never, enabled: true, amount: 1 }],
    });
    expect(clip.grade).toBeUndefined();
    expect(clip.effects).toBeUndefined();
  });

  it('keeps speed-ramp points sorted and drops the ramp when nothing is usable', () => {
    const base = createClip({ trackId: 't', kind: 'video', start: 0, duration: 4 });
    const clip = normaliseClip({
      ...base,
      speedRamp: { points: [{ t: 2, v: 0.5 }, { t: 0, v: 2 }] },
    });
    expect(clip.speedRamp?.points.map((point) => point.t)).toEqual([0, 2]);

    const dropped = normaliseClip({ ...base, speedRamp: { points: [{ t: -1, v: 1 }] } });
    // A ramp that guards down to nothing normalises to "no ramp".
    expect(dropped.speedRamp).toBeNull();
  });

  it('survives serialize -> parse with every new field intact', () => {
    const base = createClip({ trackId: 't', kind: 'video', mediaId: TEST_MEDIA.id, start: 0, duration: 4 });
    const withNewFields = normaliseClip({
      ...base,
      grade: { contrast: 1.2, lift: { r: 1.1, g: 1, b: 0.9 }, look: 'teal-ember' },
      effects: [{ id: 'fx-1', effectId: 'glow', enabled: true, amount: 0.4, params: { radius: 8 } }],
      mask: { shape: 'rect', x: 0.5, y: 0.5, w: 0.8, h: 0.6, feather: 0.1, roundness: 0.2, rotation: 0, angle: 0, invert: false },
      chroma: { enabled: true, color: 'green', custom: '#00b140', tolerance: 0.4, softness: 0.2, spill: 0.1, choke: 0 },
      blend: 'multiply',
      speedRamp: { points: [{ t: 0, v: 1 }, { t: 2, v: 2 }] },
      shape: { kind: 'ellipse', fill: '#ffffff', stroke: '#000000', strokeWidth: 2, radius: 0.3, progress: 0.5, drawOn: 0.4 },
    });
    const project = { ...createDefaultProject('round trip'), clips: [withNewFields] };
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    const roundTripped = parsed.clips[0];
    expect(roundTripped.grade).toEqual(withNewFields.grade);
    expect(roundTripped.effects).toEqual(withNewFields.effects);
    expect(roundTripped.mask).toEqual(withNewFields.mask);
    expect(roundTripped.chroma).toEqual(withNewFields.chroma);
    expect(roundTripped.blend).toBe('multiply');
    expect(roundTripped.speedRamp).toEqual(withNewFields.speedRamp);
    expect(roundTripped.shape).toEqual(withNewFields.shape);
    expect(normaliseClip(roundTripped)).toEqual(roundTripped);
  });
});

// ---------------------------------------------------------------------------
// undo: every new op reverts through its inverse patches
// ---------------------------------------------------------------------------

describe('new ops revert through revertPatches', () => {
  it('reverts every new op exactly, one inverse patch list at a time', () => {
    const project = buildTestProject();
    const steps: EditOp[] = [
      {
        op: 'apply_grade',
        clipId: 'clip-base',
        grade: { contrast: 1.3, lift: { r: 1.1 }, look: 'punch-pop' } as never,
      },
      { op: 'add_effect', clipId: 'clip-base', effectId: 'grain', amount: 0.4 },
      { op: 'add_effect', clipId: 'clip-base', effectId: 'vhs', amount: 0.2 },
      { op: 'remove_effect', clipId: 'clip-base', effectId: 'grain' },
      {
        op: 'set_mask',
        clipId: 'clip-base',
        mask: { shape: 'rect', x: 0.5, y: 0.5, w: 1, h: 0.5, feather: 0, roundness: 0, rotation: 0, angle: 0, invert: false },
      },
      {
        op: 'set_chroma',
        clipId: 'clip-base',
        chroma: { enabled: true, color: 'blue', custom: '#0000ff', tolerance: 0.3, softness: 0.1, spill: 0.1, choke: 0 },
      },
      { op: 'set_blend', clipId: 'clip-base', blend: 'overlay' },
      { op: 'set_speed_ramp', clipId: 'clip-base', points: [{ t: 0, v: 1 }, { t: 4, v: 3 }] },
      { op: 'set_track_audio', trackId: TRACK_IDS.video, audio: { volume: 0.6, duck: true } },
      { op: 'add_title', titleId: 'cold-open', start: 8, duration: 2, text: 'One more take' },
      { op: 'add_shape', shape: { kind: 'ring' }, start: 12, duration: 2 },
      { op: 'split_screen', layoutId: 'side-by-side', clipIds: ['clip-base'] },
      { op: 'apply_vibe', vibeId: 'dreamy-travel-film' },
    ];

    let working = project;
    for (const op of steps) {
      const result = applyEditOp(working, op);
      expect(result.changed, op.op).toBe(true);
      expect(result.patches.length, op.op).toBeGreaterThan(0);
      // Revert this op on the project it produced: undo is an exact mirror.
      expect(revertPatches(result.project, result.patches), op.op).toEqual(working);
      working = result.project;
    }
    expect(working).not.toEqual(project);
  });

  it('reverts a whole batch back to the original project', () => {
    const project = buildTestProject();
    const outcome = applyTransaction(project, [
      { op: 'apply_grade', clipId: 'clip-base', grade: { saturation: 1.4 } },
      { op: 'add_effect', clipId: 'clip-base', effectId: 'bloom', amount: 0.7 },
      { op: 'add_title', titleId: 'manifesto', start: 7, duration: 3, text: 'Built local' },
      { op: 'set_track_audio', trackId: TRACK_IDS.audio, audio: { volume: 0.4 } },
      { op: 'apply_vibe', vibeId: 'vhs-home-video', options: { intensity: 0.6 } },
    ]);
    expect(outcome.changed).toBe(true);
    expect(outcome.appliedOps).toHaveLength(5);
    expect(revertPatches(outcome.project, outcome.patches)).toEqual(project);
  });
});
