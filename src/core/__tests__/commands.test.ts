import { describe, expect, it } from 'vitest';
import {
  applyEditOp,
  applyTransaction,
  normaliseClip,
  removeTrackCascade,
  revertApplyResult,
  splitClipDataForTest,
  type ApplyResult,
} from '../commands';
import { clipsOnTrack, createClip, createDefaultProject, trackById } from '../project';
import { resolveAnimatedValue } from '../keyframes';
import type { Clip, EditOp, Project } from '../types';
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
