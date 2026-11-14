/**
 * Tests for the Inspector-facing store actions and the EditOp label switch.
 *
 * These actions carry the fields `update_clip` deliberately does not guard
 * (grade, mask, chroma, blend, speed ramp) plus the track mixer, so they get
 * their own coverage rather than riding on the command tests.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { disposePlaybackClock, labelForOp, useEditorStore } from '../store';
import { createClip, createDefaultProject } from '../project';
import { DEFAULT_TRACK_AUDIO, type Project } from '../types';

const CLIP_ID = 'clip-base';

function buildProject(): Project {
  const project = createDefaultProject('Inspector store test');
  project.media = [
    {
      id: 'media-video',
      kind: 'video',
      name: 'Fixture',
      fileName: 'fixture.mp4',
      duration: 20,
      importedAt: 1_700_000_000_000,
    },
  ];
  project.clips = [
    createClip({
      id: CLIP_ID,
      trackId: 'video',
      kind: 'video',
      mediaId: 'media-video',
      start: 0,
      duration: 6,
    }),
  ];
  return project;
}

function state() {
  return useEditorStore.getState();
}

function clip() {
  return state().project.clips.find((item) => item.id === CLIP_ID)!;
}

function historyLabels(): string[] {
  return state().history.entries.map((entry) => entry.label);
}

beforeEach(() => {
  disposePlaybackClock();
  state().reset(buildProject());
});

afterEach(() => {
  disposePlaybackClock();
});

describe('labelForOp', () => {
  it('names every one of the 13 new EditOps in English', () => {
    expect(labelForOp({ op: 'apply_grade', clipId: CLIP_ID, grade: { exposure: 0.2 } })).toBe('Apply colour grade');
    expect(labelForOp({ op: 'add_effect', clipId: CLIP_ID, effectId: 'glow' })).toBe('Add glow effect');
    expect(labelForOp({ op: 'remove_effect', clipId: CLIP_ID, effectId: 'vhs' })).toBe('Remove vhs effect');
    expect(
      labelForOp({
        op: 'set_mask',
        clipId: CLIP_ID,
        mask: {
          shape: 'rect',
          x: 0.5,
          y: 0.5,
          w: 0.5,
          h: 0.5,
          feather: 0,
          roundness: 0,
          rotation: 0,
          angle: 0,
          invert: false,
        },
      }),
    ).toBe('Set mask');
    expect(labelForOp({ op: 'set_mask', clipId: CLIP_ID, mask: null })).toBe('Clear mask');
    expect(
      labelForOp({
        op: 'set_chroma',
        clipId: CLIP_ID,
        chroma: {
          enabled: true,
          color: 'green',
          custom: '#3ac14a',
          tolerance: 0.3,
          softness: 0.1,
          spill: 0.2,
          choke: 0,
        },
      }),
    ).toBe('Set chroma key');
    expect(labelForOp({ op: 'set_chroma', clipId: CLIP_ID, chroma: null })).toBe('Clear chroma key');
    expect(labelForOp({ op: 'set_blend', clipId: CLIP_ID, blend: 'screen' })).toBe('Blend mode: screen');
    expect(
      labelForOp({ op: 'set_speed_ramp', clipId: CLIP_ID, points: [{ t: 0, v: 1 }, { t: 2, v: 0.3 }] }),
    ).toBe('Set speed ramp');
    expect(labelForOp({ op: 'set_speed_ramp', clipId: CLIP_ID, points: null })).toBe('Clear speed ramp');
    expect(labelForOp({ op: 'add_title', titleId: 'lower-third', start: 0, duration: 3 })).toBe('Add title');
    expect(labelForOp({ op: 'add_shape', shape: { kind: 'rect' }, start: 0, duration: 2 })).toBe('Add shape');
    expect(labelForOp({ op: 'split_screen', layoutId: 'two-up', clipIds: [CLIP_ID] })).toBe('Split screen');
    expect(labelForOp({ op: 'set_track_audio', trackId: 'audio', audio: { volume: 0.5 } })).toBe('Track mixer');
    expect(labelForOp({ op: 'apply_vibe', vibeId: 'hype' })).toBe('Apply vibe');
  });

  it('keeps the classic op labels readable', () => {
    expect(labelForOp({ op: 'split_clip', clipId: CLIP_ID, at: 1 })).toBe('Split clip');
    expect(labelForOp({ op: 'set_audio', clipId: CLIP_ID, volume: 0.5 })).toBe('Set audio');
    expect(
      labelForOp({ op: 'add_clip', trackId: 'video', kind: 'text', start: 0, duration: 2 }),
    ).toBe('Add text clip');
  });
});

describe('setClipGrade', () => {
  it('merges a patch and clamps it into the accepted range', () => {
    expect(state().setClipGrade(CLIP_ID, { exposure: 2, contrast: -3 })).toBe(true);
    const grade = clip().grade!;
    expect(grade.exposure).toBe(1);
    expect(grade.contrast).toBe(0.25);
  });

  it('merges colour wheels onto the stored triple', () => {
    state().setClipGrade(CLIP_ID, { lift: { r: 1.1, g: 1, b: 1 } });
    state().setClipGrade(CLIP_ID, { lift: { r: 1.1, g: 1, b: 0.9 } });
    expect(clip().grade!.lift).toEqual({ r: 1.1, g: 1, b: 0.9 });
  });

  it('is a no-op when nothing changes and one step when it does', () => {
    state().setClipGrade(CLIP_ID, { saturation: 1.2 });
    const depth = state().history.index;
    expect(state().setClipGrade(CLIP_ID, { saturation: 1.2 })).toBe(false);
    expect(state().history.index).toBe(depth);
    expect(historyLabels().at(-1)).toBe('Colour grade');
  });

  it('rejects a missing clip without touching the history', () => {
    expect(state().setClipGrade('nope', { exposure: 0.5 })).toBe(false);
    expect(state().history.index).toBe(-1);
  });

  it('clears the whole grade with null and leaves the other fields alone', () => {
    state().setClipBlend(CLIP_ID, 'screen');
    state().setClipGrade(CLIP_ID, { exposure: 0.4, contrast: 1.2 });
    expect(state().setClipGrade(CLIP_ID, null)).toBe(true);
    expect(clip().grade).toBeUndefined();
    expect(clip().blend).toBe('screen');
    expect(historyLabels().at(-1)).toBe('Reset colour grade');
    // Clearing an already-neutral clip is not a step.
    expect(state().setClipGrade(CLIP_ID, null)).toBe(false);
  });
});

describe('setClipMask / setClipChroma / setClipBlend', () => {
  it('stores a clamped mask and clears it again', () => {
    expect(
      state().setClipMask(CLIP_ID, {
        shape: 'ellipse',
        x: 0.25,
        y: 0.75,
        w: 4,
        h: 0.5,
        feather: 2,
        roundness: 0,
        rotation: 30,
        angle: 0,
        invert: true,
      }),
    ).toBe(true);
    const mask = clip().mask!;
    expect(mask.shape).toBe('ellipse');
    expect(mask.w).toBe(1);
    expect(mask.feather).toBe(1);
    expect(mask.x).toBe(0.25);
    expect(historyLabels().at(-1)).toBe('Set mask');

    expect(state().setClipMask(CLIP_ID, null)).toBe(true);
    expect(clip().mask).toBeNull();
    expect(historyLabels().at(-1)).toBe('Clear mask');
  });

  it('stores and clears a chroma key', () => {
    expect(
      state().setClipChroma(CLIP_ID, {
        enabled: true,
        color: 'blue',
        custom: '#2f6bd8',
        tolerance: 0.5,
        softness: 0.2,
        spill: 0.1,
        choke: 0.05,
      }),
    ).toBe(true);
    expect(clip().chroma!.color).toBe('blue');
    expect(state().setClipChroma(CLIP_ID, null)).toBe(true);
    expect(clip().chroma).toBeNull();
  });

  it('stores a non-normal blend mode and drops it when set back to normal', () => {
    expect(state().setClipBlend(CLIP_ID, 'screen')).toBe(true);
    expect(clip().blend).toBe('screen');
    expect(historyLabels().at(-1)).toBe('Blend: screen');
    expect(state().setClipBlend(CLIP_ID, 'normal')).toBe(true);
    expect(clip().blend).toBeUndefined();
  });

  it('leaves the model alone when the blend mode is already normal', () => {
    expect(state().setClipBlend(CLIP_ID, 'normal')).toBe(false);
    expect(state().history.index).toBe(-1);
  });
});

describe('setClipSpeedRamp', () => {
  it('sorts, clamps and stores ramp points', () => {
    expect(
      state().setClipSpeedRamp(CLIP_ID, [
        { t: 5, v: 2 },
        { t: 0, v: 1 },
        { t: 99, v: 500 },
      ]),
    ).toBe(true);
    const points = clip().speedRamp!.points;
    expect(points.map((point) => point.t)).toEqual([0, 5, 6]);
    expect(points[2].v).toBe(10);
    expect(historyLabels().at(-1)).toBe('Set speed ramp');
  });

  it('clears the ramp with null and ignores a single point', () => {
    state().setClipSpeedRamp(CLIP_ID, [
      { t: 0, v: 1 },
      { t: 3, v: 0.3 },
    ]);
    expect(state().setClipSpeedRamp(CLIP_ID, null)).toBe(true);
    expect(clip().speedRamp).toBeNull();
    expect(historyLabels().at(-1)).toBe('Clear speed ramp');
    expect(state().setClipSpeedRamp(CLIP_ID, [{ t: 0, v: 1 }])).toBe(false);
  });
});

describe('updateTrackAudio', () => {
  it('merges mixer values onto the neutral mixer and clamps them', () => {
    expect(state().updateTrackAudio('audio', { volume: 1.4, pan: -3, denoise: 9, duck: true })).toBe(true);
    const audio = state().project.tracks.find((track) => track.id === 'audio')!.audio!;
    expect(audio.volume).toBe(1.4);
    expect(audio.pan).toBe(-1);
    expect(audio.denoise).toBe(1);
    expect(audio.duck).toBe(true);
    expect(audio.eqLow).toBe(DEFAULT_TRACK_AUDIO.eqLow);
    expect(historyLabels().at(-1)).toBe('Track mixer');
  });

  it('keeps duck amount and release when only the EQ changes', () => {
    state().updateTrackAudio('audio', { duckAmount: 0.4, duckRelease: 1.5 });
    state().updateTrackAudio('audio', { eqMid: -0.5 });
    const audio = state().project.tracks.find((track) => track.id === 'audio')!.audio!;
    expect(audio.duckAmount).toBe(0.4);
    expect(audio.duckRelease).toBe(1.5);
    expect(audio.eqMid).toBe(-0.5);
  });

  it('is a no-op for an unknown track and for an unchanged patch', () => {
    expect(state().updateTrackAudio('missing', { volume: 0.5 })).toBe(false);
    state().updateTrackAudio('audio', { pan: 0.5 });
    const depth = state().history.index;
    expect(state().updateTrackAudio('audio', { pan: 0.5 })).toBe(false);
    expect(state().history.index).toBe(depth);
  });
});

describe('undo round-trip for the new actions', () => {
  it('restores the previous clip fields in one step each', () => {
    state().setClipGrade(CLIP_ID, { exposure: 0.4 });
    state().setClipBlend(CLIP_ID, 'multiply');
    state().setClipMask(CLIP_ID, {
      shape: 'rect',
      x: 0.5,
      y: 0.5,
      w: 0.4,
      h: 0.4,
      feather: 0.1,
      roundness: 0,
      rotation: 0,
      angle: 0,
      invert: false,
    });

    expect(state().undo()).toBe(true);
    expect(clip().mask ?? null).toBeNull();
    expect(clip().blend).toBe('multiply');
    expect(clip().grade!.exposure).toBe(0.4);

    expect(state().undo()).toBe(true);
    expect(clip().blend).toBeUndefined();
    expect(clip().grade!.exposure).toBe(0.4);

    expect(state().undo()).toBe(true);
    expect(clip().grade).toBeUndefined();

    expect(state().redo()).toBe(true);
    expect(clip().grade!.exposure).toBe(0.4);
  });
});
