/**
 * NLE ergonomics suite (docs/WORK-DEEPSEEK-V3.md §Task 5.1, cases 1 & 2).
 *
 * Covers the store's split-at-playhead and ripple-delete helpers end to end
 * through the real command path: selection/track priority, MIN_CLIP_DURATION
 * edge guards, locked-track behaviour, cross-track isolation, cumulative
 * gap shifts and single-step undo.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  disposePlaybackClock,
  getProject,
  rippleDeleteClip,
  rippleDeleteSelection,
  splitAtPlayhead,
  useEditorStore,
  type EditorState,
} from '../store';
import { createClip, createDefaultProject } from '../project';
import { MIN_CLIP_DURATION } from '../util';
import type { Clip, Project } from '../types';
import { TEST_MEDIA, TRACK_IDS } from './testUtils';

function state(): EditorState {
  return useEditorStore.getState();
}

function clipOn(id: string, trackId: string, start: number, duration: number): Clip {
  return createClip({
    id,
    trackId,
    kind: trackId === TRACK_IDS.audio ? 'audio' : 'video',
    mediaId: TEST_MEDIA.id,
    start,
    duration,
  });
}

/**
 * V1 (video):  [0,2] [2,5] [5,9] [10,12]   <- middle clip [2,5] is 3s long
 * V2 (overlay): [0,12]
 * A1 (audio):  [0,12]
 */
function nleProject(): Project {
  const project = createDefaultProject('NLE ergonomics');
  project.media = [{ ...TEST_MEDIA }];
  project.clips = [
    clipOn('v1-a', TRACK_IDS.video, 0, 2),
    clipOn('v1-b', TRACK_IDS.video, 2, 3),
    clipOn('v1-c', TRACK_IDS.video, 5, 4),
    clipOn('v1-d', TRACK_IDS.video, 10, 2),
    clipOn('v2-a', TRACK_IDS.overlay, 0, 12),
    clipOn('a1-a', TRACK_IDS.audio, 0, 12),
  ];
  return project;
}

/** Reset the store from a fixture, mirroring src/core/__tests__/store.test.ts. */
function resetTo(project: Project = nleProject()): void {
  disposePlaybackClock();
  state().reset(project);
}

/** Move the playhead through the real clock path (in-range values only). */
function seek(time: number): void {
  state().seek(time);
}

/** Force an out-of-range playhead: the clock clamps to project duration. */
function forcePlayhead(time: number): void {
  useEditorStore.setState({ playback: { time, playing: false } });
}

function clipsById(): Map<string, Clip> {
  return new Map(getProject().clips.map((clip) => [clip.id, clip]));
}

function clipsJson(): string {
  return JSON.stringify(getProject().clips);
}

function historyDepth(): number {
  return state().history.entries.length;
}

/** Lock a track in the fixture before it is loaded into the store. */
function withLockedTrack(project: Project, trackId: string): Project {
  project.tracks = project.tracks.map((track) => (track.id === trackId ? { ...track, locked: true } : track));
  return project;
}

beforeEach(() => {
  resetTo();
});

afterEach(() => {
  disposePlaybackClock();
});

describe('splitAtPlayhead', () => {
  it('splits the selected clip when the playhead is inside it and selects the right half', () => {
    state().selectClip('v1-c');
    seek(7);

    const created = state().splitAtPlayhead();

    expect(created).toHaveLength(1);
    expect(created[0]).not.toBe('v1-c');
    const clips = clipsById();
    expect(clips.get('v1-c')).toMatchObject({ start: 5, duration: 2 });
    const right = clips.get(created[0]);
    expect(right).toBeDefined();
    expect(right!.start).toBeCloseTo(7, 6);
    expect(right!.duration).toBeCloseTo(2, 6);
    expect(right!.trackId).toBe(TRACK_IDS.video);
    // Only the selected clip was cut: the overlay span stays intact.
    expect(clips.get('v2-a')).toMatchObject({ start: 0, duration: 12 });
    // The new right-hand clip becomes the selection.
    expect(state().selection).toEqual({ clipIds: [...created], trackId: TRACK_IDS.video });
    expect(state().history.entries[historyDepth() - 1]?.label).toBe('Split at playhead');
  });

  it('splits the topmost unlocked clip under the playhead when nothing is selected', () => {
    expect(state().selection.clipIds).toEqual([]);
    seek(1);

    const created = splitAtPlayhead();

    expect(created).toHaveLength(1);
    const clips = clipsById();
    // DEFAULT_TRACKS order is caption, overlay, video, audio: overlay is above video.
    const overlayRight = clips.get(created[0]);
    expect(overlayRight?.trackId).toBe(TRACK_IDS.overlay);
    expect(clips.get('v2-a')).toMatchObject({ start: 0, duration: 1 });
    expect(overlayRight!.start).toBeCloseTo(1, 6);
    // The video clip under the playhead was NOT touched.
    expect(clips.get('v1-a')).toMatchObject({ start: 0, duration: 2 });
    expect(clips.has('v1-a')).toBe(true);
    expect(getProject().clips).toHaveLength(7);
  });

  it('skips a locked track and falls through to the unlocked track below it', () => {
    resetTo(withLockedTrack(nleProject(), TRACK_IDS.overlay));
    expect(state().selection.clipIds).toEqual([]);
    seek(1);

    const created = state().splitAtPlayhead();

    expect(created).toHaveLength(1);
    const clips = clipsById();
    // Overlay is topmost but locked, so the video clip below is split instead.
    expect(clips.get('v2-a')).toMatchObject({ start: 0, duration: 12 });
    expect(clips.get('v1-a')).toMatchObject({ start: 0, duration: 1 });
    expect(clips.get(created[0])?.trackId).toBe(TRACK_IDS.video);
    expect(clips.get(created[0])!.start).toBeCloseTo(1, 6);
  });

  it('ignores a selected clip on a locked track and falls back to the topmost unlocked clip', () => {
    resetTo(withLockedTrack(nleProject(), TRACK_IDS.video));
    state().selectClip('v1-b');
    seek(3);

    const created = state().splitAtPlayhead();

    // v1-b is locked out; the overlay clip is the topmost unlocked clip spanning 3s.
    expect(created).toHaveLength(1);
    const clips = clipsById();
    expect(clips.get('v1-b')).toMatchObject({ start: 2, duration: 3 });
    expect(clips.get(created[0])?.trackId).toBe(TRACK_IDS.overlay);
    expect(clips.get(created[0])!.start).toBeCloseTo(3, 6);
  });

  it('returns [] and records no history entry when the playhead is outside every clip', () => {
    forcePlayhead(50);
    const before = clipsJson();

    expect(state().splitAtPlayhead()).toEqual([]);

    expect(clipsJson()).toBe(before);
    expect(historyDepth()).toBe(0);
    expect(state().history.index).toBe(-1);
  });

  it('returns [] and records no history entry too close to a clip edge', () => {
    forcePlayhead(MIN_CLIP_DURATION / 2);
    const before = clipsJson();

    expect(state().splitAtPlayhead()).toEqual([]);
    expect(clipsJson()).toBe(before);
    expect(historyDepth()).toBe(0);

    forcePlayhead(12 - MIN_CLIP_DURATION / 2);
    expect(splitAtPlayhead()).toEqual([]);
    expect(clipsJson()).toBe(before);
    expect(historyDepth()).toBe(0);
  });

  it('splits exactly at the MIN_CLIP_DURATION boundary (inclusive)', () => {
    state().selectClip('v1-a');
    seek(MIN_CLIP_DURATION);

    const created = state().splitAtPlayhead();

    expect(created).toHaveLength(1);
    const clips = clipsById();
    expect(clips.get('v1-a')!.duration).toBeCloseTo(MIN_CLIP_DURATION, 6);
    expect(clips.get(created[0])!.duration).toBeCloseTo(2 - MIN_CLIP_DURATION, 6);
  });

  it('restores the unsplit clip identically with a single undo()', () => {
    const before = clipsJson();
    state().selectClip('v1-c');
    seek(7);

    expect(state().splitAtPlayhead()).toHaveLength(1);
    expect(getProject().clips).toHaveLength(7);

    expect(state().undo()).toBe(true);
    expect(clipsJson()).toBe(before);
    expect(getProject().clips).toHaveLength(6);
  });
});

describe('rippleDeleteSelection / rippleDeleteClip', () => {
  it('pulls later clips on the same track left and leaves other tracks untouched', () => {
    state().selectClip('v1-b');

    const removed = state().rippleDeleteSelection();

    expect(removed).toBe(1);
    const clips = clipsById();
    expect(clips.has('v1-b')).toBe(false);
    expect(clips.get('v1-a')).toMatchObject({ start: 0, duration: 2 });
    // [5,9] -> [2,6] and [10,12] -> [7,9]: 3s pulled left.
    expect(clips.get('v1-c')!.start).toBeCloseTo(2, 6);
    expect(clips.get('v1-c')!.duration).toBeCloseTo(4, 6);
    expect(clips.get('v1-d')!.start).toBeCloseTo(7, 6);
    expect(clips.get('v1-d')!.duration).toBeCloseTo(2, 6);
    // V2 and A1 are different tracks: exact same start/duration.
    expect(clips.get('v2-a')).toMatchObject({ start: 0, duration: 12 });
    expect(clips.get('a1-a')).toMatchObject({ start: 0, duration: 12 });
    expect(state().selection.clipIds).toEqual([]);
  });

  it('accumulates shifts for a multi-clip ripple delete without collisions', () => {
    state().selectClip('v1-b');
    state().selectClip('v1-c', 'add');

    const removed = rippleDeleteSelection();

    expect(removed).toBe(2);
    const clips = clipsById();
    expect(clips.has('v1-b')).toBe(false);
    expect(clips.has('v1-c')).toBe(false);
    // 3s + 4s pulled left: [10,12] -> [3,5].
    expect(clips.get('v1-d')!.start).toBeCloseTo(3, 6);
    expect(clips.get('v1-d')!.duration).toBeCloseTo(2, 6);
    expect(clips.get('v1-a')).toMatchObject({ start: 0, duration: 2 });
    // No two surviving clips on V1 overlap.
    const v1 = getProject()
      .clips.filter((clip) => clip.trackId === TRACK_IDS.video)
      .sort((a, b) => a.start - b.start);
    for (let index = 1; index < v1.length; index += 1) {
      expect(v1[index].start).toBeGreaterThanOrEqual(v1[index - 1].start + v1[index - 1].duration - 1e-6);
    }
    expect(state().selection.clipIds).toEqual([]);
  });

  it('ignores locked tracks and records no history entry', () => {
    resetTo(withLockedTrack(nleProject(), TRACK_IDS.video));
    state().selectClip('v1-b');
    const before = clipsJson();

    expect(state().rippleDeleteSelection()).toBe(0);
    expect(rippleDeleteClip('v1-b')).toBe(false);
    expect(rippleDeleteSelection()).toBe(0);

    expect(clipsJson()).toBe(before);
    expect(clipsById().get('v1-c')!.start).toBe(5);
    expect(historyDepth()).toBe(0);
  });

  it('rippleDeleteClip removes one clip by id and clears the selection', () => {
    state().selectClip('v1-c');
    const before = clipsJson();

    expect(rippleDeleteClip('v1-b')).toBe(true);

    const clips = clipsById();
    expect(clips.has('v1-b')).toBe(false);
    expect(clips.get('v1-c')!.start).toBeCloseTo(2, 6);
    expect(clips.get('v1-d')!.start).toBeCloseTo(7, 6);
    expect(clipsJson()).not.toBe(before);
    expect(state().selection.clipIds).toEqual([]);
    expect(state().history.entries[historyDepth() - 1]?.label).toBe('Ripple delete');
  });

  it('reports nothing to delete for an unknown clip id', () => {
    expect(rippleDeleteClip('does-not-exist')).toBe(false);
    expect(historyDepth()).toBe(0);
  });

  it('restores deleted clips and every shifted position with a single undo()', () => {
    const before = clipsJson();
    state().selectClip('v1-b');

    expect(state().rippleDeleteSelection()).toBe(1);
    expect(clipsById().get('v1-c')!.start).toBeCloseTo(2, 6);
    expect(clipsJson()).not.toBe(before);

    expect(state().undo()).toBe(true);
    expect(clipsJson()).toBe(before);
    expect(clipsById().get('v1-c')!.start).toBe(5);
    expect(clipsById().get('v1-d')!.start).toBe(10);
  });
});
