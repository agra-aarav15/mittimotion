import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HISTORY_LIMIT,
  disposePlaybackClock,
  getPlayback,
  getProject,
  getSelection,
  selectHistorySummary,
  setPlaybackClock,
  subscribeAutosave,
  useEditorStore,
} from '../store';
import { createDefaultProject, createClip, projectDuration } from '../project';
import type { PlaybackClock } from '../renderer';
import type { EditPlan, MediaAsset, Project } from '../types';
import {
  buildTestProject,
  emptyTestProject,
  TEST_IMAGE,
  TEST_MEDIA,
  TRACK_IDS,
} from './testUtils';

function state() {
  return useEditorStore.getState();
}

function reset(project: Project = buildTestProject()) {
  disposePlaybackClock();
  useEditorStore.getState().reset(project);
}

beforeEach(() => {
  reset();
});

afterEach(() => {
  disposePlaybackClock();
  vi.useRealTimers();
});

describe('store lifecycle', () => {
  it('starts from a reset project with no history', () => {
    expect(getProject().name).toBe('Test project');
    expect(getSelection()).toEqual({ clipIds: [], trackId: null });
    expect(state().history.index).toBe(-1);
    expect(state().history.limit).toBeGreaterThanOrEqual(100);
    expect(DEFAULT_HISTORY_LIMIT).toBeGreaterThanOrEqual(100);
  });

  it('creates a new default project and clears history', () => {
    state().addTrack('text');
    expect(state().history.index).toBe(0);
    state().newProject('Fresh');
    expect(getProject().name).toBe('Fresh');
    expect(getProject().tracks).toHaveLength(4);
    expect(state().history.index).toBe(-1);
    expect(state().dirty).toBe(false);
  });

  it('tracks dirty state and markSaved', () => {
    state().addClip({
      op: 'add_clip',
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 7,
      duration: 1,
      text: { text: 'new' },
    });
    expect(state().dirty).toBe(true);
    state().markSaved(1234);
    expect(state().dirty).toBe(false);
    expect(state().lastSavedAt).toBe(1234);
  });
});

describe('clip actions + undo/redo', () => {
  it('adds a clip, undoes and redoes it', () => {
    const id = state().addClip({
      op: 'add_clip',
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 7,
      duration: 2,
      text: { text: 'hello' },
    });
    expect(id).toBeTruthy();
    expect(getProject().clips).toHaveLength(2);
    expect(state().undo()).toBe(true);
    expect(getProject().clips).toHaveLength(1);
    expect(state().redo()).toBe(true);
    expect(getProject().clips).toHaveLength(2);
    expect(state().redo()).toBe(false);
  });

  it('trims start and end', () => {
    expect(state().trimClip('clip-base', 'end', 4)).toBe(true);
    expect(getProject().clips[0].duration).toBe(4);
    expect(state().trimClip('clip-base', 'start', 1)).toBe(true);
    const clip = getProject().clips[0];
    expect(clip.start).toBe(1);
    expect(clip.duration).toBe(3);
    expect(clip.in).toBeCloseTo(1, 6);
    state().undo();
    state().undo();
    expect(getProject().clips[0].start).toBe(0);
    expect(getProject().clips[0].duration).toBe(6);
  });

  it('splits and moves the new half', () => {
    const rightId = state().splitClip('clip-base', 2);
    expect(rightId).toBeTruthy();
    expect(getProject().clips).toHaveLength(2);
    expect(state().moveClip(rightId!, 8)).toBe(true);
    const right = getProject().clips.find((clip) => clip.id === rightId);
    expect(right?.start).toBe(8);
    state().undo();
    expect(state().undo()).toBe(true);
    expect(getProject().clips).toHaveLength(1);
  });

  it('duplicates a clip after itself', () => {
    const copyId = state().duplicateClip('clip-base');
    expect(copyId).toBeTruthy();
    const copy = getProject().clips.find((clip) => clip.id === copyId);
    expect(copy?.start).toBe(6);
    expect(copy?.duration).toBe(6);
    expect(state().undo()).toBe(true);
    expect(getProject().clips).toHaveLength(1);
  });

  it('deletes a batch of clips as one undo step', () => {
    state().addClip({
      op: 'add_clip',
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 7,
      duration: 1,
      text: { text: 'a' },
    });
    const textId = getProject().clips[1].id;
    expect(state().deleteClips(['clip-base', textId])).toBe(2);
    expect(getProject().clips).toHaveLength(0);
    expect(state().undo()).toBe(true);
    expect(getProject().clips).toHaveLength(2);
  });

  it('deletes the selection and clears it', () => {
    state().selectClip('clip-base');
    expect(getSelection().clipIds).toEqual(['clip-base']);
    expect(state().deleteSelection()).toBe(1);
    expect(getProject().clips).toHaveLength(0);
    expect(getSelection().clipIds).toEqual([]);
  });

  it('updates clip props and transitions', () => {
    expect(state().setClipProps('clip-base', { opacity: 0.3 })).toBe(true);
    expect(getProject().clips[0].opacity).toBe(0.3);
    expect(state().setTransition('clip-base', 'out', { type: 'wipe-left', duration: 1 })).toBe(true);
    expect(getProject().clips[0].transitionOut).toEqual({ type: 'wipe-left', duration: 1 });
    expect(state().setAudio('clip-base', { volume: 0.2, muted: true })).toBe(true);
    expect(getProject().clips[0].volume).toBe(0.2);
    expect(getProject().clips[0].muted).toBe(true);
  });

  it('inserts a fully specified clip and selects it', () => {
    const id = state().insertClip({
      trackId: TRACK_IDS.video,
      kind: 'video',
      mediaId: TEST_MEDIA.id,
      start: 8,
      duration: 2,
      opacity: 0.8,
    });
    expect(id).toBeTruthy();
    expect(getSelection().clipIds).toEqual([id]);
    expect(getProject().clips.find((clip) => clip.id === id)?.opacity).toBe(0.8);
  });
});

describe('history limits', () => {
  it('holds at least 100 undo steps and replays them', () => {
    const steps = 110;
    for (let index = 0; index < steps; index += 1) {
      state().setClipProps('clip-base', { opacity: 0.1 + index * 0.001 });
    }
    expect(state().history.index + 1).toBe(steps);
    const expected = 0.1 + (steps - 1) * 0.001;
    expect(getProject().clips[0].opacity).toBeCloseTo(expected, 5);
    for (let index = 0; index < steps; index += 1) expect(state().undo()).toBe(true);
    expect(state().undo()).toBe(false);
    expect(getProject().clips[0].opacity).toBe(1);
    for (let index = 0; index < steps; index += 1) expect(state().redo()).toBe(true);
    expect(getProject().clips[0].opacity).toBeCloseTo(expected, 5);
  });

  it('drops the oldest steps when the limit is lowered', () => {
    state().setHistoryLimit(5);
    for (let index = 0; index < 8; index += 1) {
      state().setClipProps('clip-base', { opacity: 0.2 + index * 0.01 });
    }
    expect(state().history.entries).toHaveLength(5);
    let undos = 0;
    while (state().undo()) undos += 1;
    expect(undos).toBe(5);
  });

  it('clears history on demand', () => {
    state().setClipProps('clip-base', { opacity: 0.5 });
    state().clearHistory();
    expect(state().history.index).toBe(-1);
    expect(state().undo()).toBe(false);
  });
});

describe('tracks, media and settings', () => {
  it('adds and removes tracks (cascade) with undo', () => {
    const trackId = state().addTrack('text', 'Titles');
    expect(trackId).toBeTruthy();
    state().addClip({
      op: 'add_clip',
      trackId: trackId!,
      kind: 'text',
      start: 1,
      duration: 2,
      text: { text: 'title' },
    });
    expect(getProject().clips.some((clip) => clip.trackId === trackId)).toBe(true);
    expect(state().removeTrack(trackId!)).toBe(true);
    expect(getProject().tracks.some((track) => track.id === trackId)).toBe(false);
    expect(getProject().clips.some((clip) => clip.trackId === trackId)).toBe(false);
    expect(state().undo()).toBe(true);
    expect(getProject().tracks.some((track) => track.id === trackId)).toBe(true);
    expect(getProject().clips.some((clip) => clip.trackId === trackId)).toBe(true);
  });

  it('updates track flags', () => {
    expect(state().setTrackState(TRACK_IDS.video, { muted: true, hidden: true, name: 'Main' })).toBe(true);
    const track = getProject().tracks.find((item) => item.id === TRACK_IDS.video);
    expect(track?.muted).toBe(true);
    expect(track?.hidden).toBe(true);
    expect(track?.name).toBe('Main');
  });

  it('adds media and builds a clip from it', () => {
    state().addMedia({ ...TEST_IMAGE });
    expect(getProject().media).toHaveLength(2);
    const clipId = state().addMediaClip(TEST_IMAGE.id, 8);
    expect(clipId).toBeTruthy();
    const clip = getProject().clips.find((item) => item.id === clipId);
    expect(clip?.kind).toBe('image');
    expect(clip?.mediaId).toBe(TEST_IMAGE.id);
    expect(clip?.start).toBe(8);
    expect(clip?.duration).toBe(5);
    state().undo();
    expect(getProject().clips).toHaveLength(1);
  });

  it('removes media and cascades to its clips with full undo', () => {
    expect(state().removeMedia(TEST_MEDIA.id)).toBe(true);
    expect(getProject().media).toHaveLength(0);
    expect(getProject().clips).toHaveLength(0);
    expect(state().undo()).toBe(true);
    expect(getProject().media).toHaveLength(1);
    expect(getProject().clips).toHaveLength(1);
  });

  it('clamps project settings', () => {
    expect(state().setProjectSettings({ width: 1920, height: 1080, fps: 60 })).toBe(true);
    expect(getProject().settings.width).toBe(1920);
    expect(getProject().settings.fps).toBe(60);
    state().setProjectSettings({ width: -5 });
    expect(getProject().settings.width).toBe(16);
  });
});

describe('applyEditPlan', () => {
  const plan: EditPlan = {
    planVersion: 1,
    summary: 'Tighten the opening',
    ops: [
      { op: 'update_clip', clipId: 'clip-base', props: { opacity: 0.6 } },
      {
        op: 'add_clip',
        trackId: TRACK_IDS.overlay,
        kind: 'text',
        start: 7,
        duration: 2,
        text: { text: 'AI title' },
      },
    ],
  };

  it('applies a valid plan as exactly one undo step', () => {
    const result = state().applyEditPlan(plan);
    expect(result.ok).toBe(true);
    expect(result.changed).toBe(true);
    expect(result.createdClipIds).toHaveLength(1);
    expect(getProject().clips).toHaveLength(2);
    expect(getProject().clips[0].opacity).toBe(0.6);
    expect(state().history.index).toBe(0);
    expect(state().undo()).toBe(true);
    expect(getProject().clips).toHaveLength(1);
    expect(getProject().clips[0].opacity).toBe(1);
  });

  it('rejects malformed plans without touching the project', () => {
    const before = getProject();
    const result = state().applyEditPlan({ planVersion: 99, ops: 'nope' });
    expect(result.ok).toBe(false);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(getProject()).toBe(before);
    expect(state().history.index).toBe(-1);
  });

  it('reports per-op warnings for missing clip ids and still applies the rest', () => {
    const result = state().applyEditPlan({
      planVersion: 1,
      summary: 'Partially stale plan',
      ops: [
        { op: 'remove_clip', clipId: 'ghost-clip' },
        {
          op: 'add_clip',
          trackId: TRACK_IDS.overlay,
          kind: 'text',
          start: 7,
          duration: 1,
          text: { text: 'still lands' },
        },
      ],
    });
    expect(result.ok).toBe(true);
    expect(result.changed).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(getProject().clips).toHaveLength(2);
  });

  it('exposes typed batch ops as one transaction', () => {
    const result = state().applyOps('Batch', [
      { op: 'set_audio', clipId: 'clip-base', volume: 0.1 },
      { op: 'set_transition', clipId: 'clip-base', edge: 'in', transition: { type: 'fade', duration: 0.5 } },
    ]);
    expect(result.changed).toBe(true);
    expect(state().history.index).toBe(0);
    expect(state().undo()).toBe(true);
    expect(getProject().clips[0].volume).toBe(1);
  });
});

describe('save / load', () => {
  it('round-trips through toJSON / fromJSON', () => {
    state().addClip({
      op: 'add_clip',
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 7,
      duration: 1,
      text: { text: 'persisted' },
    });
    const json = state().toJSON();
    reset(emptyTestProject());
    expect(getProject().clips).toHaveLength(0);
    const loaded = state().fromJSON(json);
    expect(loaded.ok).toBe(true);
    expect(getProject().clips).toHaveLength(2);
    expect(getProject().name).toBe('Test project');
    expect(state().history.index).toBe(-1);
    expect(state().dirty).toBe(false);
  });

  it('reports invalid JSON and invalid project documents', () => {
    expect(state().fromJSON('{ nope').ok).toBe(false);
    const invalid = state().fromJSON(JSON.stringify({ schemaVersion: 1 }));
    expect(invalid.ok).toBe(false);
    expect(invalid.issues.length).toBeGreaterThan(0);
    expect(getProject().clips).toHaveLength(1); // unchanged
  });
});

describe('timeline ui + selection', () => {
  it('clamps zoom and scroll', () => {
    state().setZoom(9999);
    expect(state().ui.zoom).toBe(800);
    state().setZoom(0);
    expect(state().ui.zoom).toBe(4);
    state().setScroll(-10);
    expect(state().ui.scroll).toBe(0);
    state().setActiveScreen('editor');
    expect(state().ui.activeScreen).toBe('editor');
  });

  it('supports replace/add/toggle selection modes', () => {
    const secondId = state().addClip({
      op: 'add_clip',
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 7,
      duration: 1,
      text: { text: 'b' },
    })!;
    state().selectClip('clip-base');
    state().selectClip(secondId, 'add');
    expect(getSelection().clipIds).toHaveLength(2);
    state().selectClip(secondId, 'toggle');
    expect(getSelection().clipIds).toEqual(['clip-base']);
    state().selectClip(secondId, 'toggle');
    expect(getSelection().clipIds).toHaveLength(2);
    state().selectClip('ghost');
    expect(getSelection().clipIds).toHaveLength(2);
  });
});

describe('transport wiring', () => {
  class FakeClock implements PlaybackClock {
    time = 0;
    playing = false;
    calls: string[] = [];
    play(): void {
      this.calls.push('play');
      this.playing = true;
    }
    pause(): void {
      this.calls.push('pause');
      this.playing = false;
    }
    seek(time: number): void {
      this.calls.push(`seek:${time}`);
      this.time = time;
    }
    stepFrames(frames: number): void {
      this.calls.push(`step:${frames}`);
    }
    subscribe(): () => void {
      return () => undefined;
    }
    dispose(): void {
      this.calls.push('dispose');
    }
  }

  it('routes play/pause/seek/stepFrame through the injected clock', () => {
    const clock = new FakeClock();
    setPlaybackClock(clock);
    state().play();
    state().pause();
    state().seek(2.5);
    state().stepFrame(2);
    expect(clock.calls).toEqual(['play', 'pause', 'seek:2.5', 'step:2']);
    expect(getPlayback().time).toBe(0); // fake clock does not push state
    setPlaybackClock(null);
  });

  it('clamps the playhead when the project gets shorter', () => {
    state().seek(5);
    state().deleteClip('clip-base');
    expect(getPlayback().time).toBeLessThanOrEqual(projectDuration(getProject()));
  });
});

describe('autosave hooks', () => {
  it('debounces project changes and marks the store clean', async () => {
    vi.useFakeTimers();
    const savedProjects: Project[] = [];
    const jsonSeen: string[] = [];
    const handle = subscribeAutosave({
      debounceMs: 50,
      onSave: (project, json) => {
        savedProjects.push(project);
        jsonSeen.push(json);
      },
    });
    state().addClip({
      op: 'add_clip',
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 7,
      duration: 1,
      text: { text: 'autosave' },
    });
    expect(savedProjects).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60);
    await Promise.resolve();
    expect(savedProjects).toHaveLength(1);
    expect(savedProjects[0].clips).toHaveLength(2);
    expect(JSON.parse(jsonSeen[0]).clips).toHaveLength(2);
    expect(state().dirty).toBe(false);
    handle.dispose();
  });

  it('flush saves immediately and is a no-op when clean', async () => {
    const savedProjects: Project[] = [];
    const handle = subscribeAutosave({
      debounceMs: 1000,
      onSave: (project) => {
        savedProjects.push(project);
      },
    });
    state().addClip({
      op: 'add_clip',
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 7,
      duration: 1,
      text: { text: 'flush me' },
    });
    await handle.flush();
    expect(savedProjects).toHaveLength(1);
    await handle.flush();
    expect(savedProjects).toHaveLength(1);
    handle.dispose();
  });
});

describe('selectors', () => {
  it('summarises undo state', () => {
    state().setClipProps('clip-base', { opacity: 0.5 });
    const summary = selectHistorySummary(state());
    expect(summary.canUndo).toBe(true);
    expect(summary.canRedo).toBe(false);
    expect(summary.undoLabel).toBe('Edit clip');
    expect(summary.depth).toBe(1);
  });

  it('finds clips through the project', () => {
    expect(getProject().clips.some((clip) => clip.id === 'clip-base')).toBe(true);
    // createClip helper still builds valid clips for UI previews
    const preview = createClip({ trackId: TRACK_IDS.video, kind: 'shape' });
    expect(preview.kind).toBe('shape');
    expect(createDefaultProject().tracks).toHaveLength(4);
  });
});
