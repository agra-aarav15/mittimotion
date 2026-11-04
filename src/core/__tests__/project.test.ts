import { describe, expect, it } from 'vitest';
import {
  clipsAtTime,
  clipsOnTrack,
  createClip,
  createDefaultProject,
  createEmptyProject,
  createSampleProject,
  defaultTrackIdForKind,
  findFreeStart,
  newId,
  normaliseSettings,
  projectDuration,
  serializeProject,
  trackAcceptsClipKind,
  trackById,
  clipById,
  mediaById,
} from '../project';
import { safeParseProject } from '../schema';
import { DEFAULT_CAPTION_STYLE, DEFAULT_SETTINGS, DEFAULT_TEXT_STYLE, DEFAULT_TRACKS } from '../types';
import { buildTestProject, TEST_MEDIA, TRACK_IDS } from './testUtils';

describe('project factories', () => {
  it('creates an empty project with no tracks', () => {
    const project = createEmptyProject('Hollow');
    expect(project.schemaVersion).toBe(2);
    expect(project.name).toBe('Hollow');
    expect(project.tracks).toHaveLength(0);
    expect(project.clips).toHaveLength(0);
    expect(project.media).toHaveLength(0);
    expect(project.settings).toEqual(DEFAULT_SETTINGS);
    expect(project.createdAt).toBeGreaterThan(0);
  });

  it('creates a default project with the four contract tracks', () => {
    const project = createDefaultProject();
    expect(project.tracks.map((track) => track.id)).toEqual(DEFAULT_TRACKS.map((track) => track.id));
    // cloning means editing one project never leaks into the shared defaults
    project.tracks[0].name = 'changed';
    expect(DEFAULT_TRACKS[0].name).not.toBe('changed');
  });

  it('creates a sample project that validates against the zod schema', () => {
    const sample = createSampleProject();
    expect(sample.clips.length).toBeGreaterThan(0);
    expect(sample.meta?.sample).toBe(true);
    const parsed = safeParseProject(sample);
    expect(parsed.ok).toBe(true);
  });

  it('normalises out-of-range settings', () => {
    const settings = normaliseSettings({ width: -10, height: 99999, fps: 0, sampleRate: 1, background: '' });
    expect(settings.width).toBe(16);
    expect(settings.height).toBe(8192);
    expect(settings.fps).toBe(1);
    expect(settings.sampleRate).toBe(8000);
    expect(settings.background).toBe('#000000');
  });

  it('creates clips with defaults and partial text styles completed', () => {
    const clip = createClip({
      trackId: TRACK_IDS.overlay,
      kind: 'text',
      start: 1,
      duration: 2,
      text: { text: 'hi', fontSize: 200, uppercase: true },
    });
    expect(clip.text?.fontFamily).toBe(DEFAULT_TEXT_STYLE.fontFamily);
    expect(clip.text?.text).toBe('hi');
    expect(clip.text?.fontSize).toBe(200);
    expect(clip.text?.uppercase).toBe(true);
    expect(clip.transform).toEqual({ x: 0, y: 0, scale: 1, rotation: 0 });
    expect(clip.transitionIn).toBeNull();

    const caption = createClip({ trackId: TRACK_IDS.caption, kind: 'caption', start: 0, duration: 1 });
    expect(caption.caption?.style).toEqual(DEFAULT_CAPTION_STYLE);
    expect(caption.caption?.cues).toEqual([]);
  });

  it('clamps invalid clip input instead of producing a broken model', () => {
    const clip = createClip({ trackId: TRACK_IDS.video, kind: 'shape', start: -5, duration: 0, speed: 0 });
    expect(clip.start).toBe(0);
    expect(clip.duration).toBeGreaterThanOrEqual(0.05);
    expect(clip.speed).toBeGreaterThanOrEqual(0.1);
  });
});

describe('id generation', () => {
  it('generates unique prefixed ids', () => {
    const ids = new Set(Array.from({ length: 500 }, () => newId('clip')));
    expect(ids.size).toBe(500);
    for (const id of ids) expect(id.startsWith('clip_')).toBe(true);
  });

  it('falls back to timestamp + counter + random when randomUUID is absent', () => {
    const first = newId('clip', { now: () => 1234, random: () => 0.5 });
    const second = newId('clip', { now: () => 1234, random: () => 0.5 });
    expect(first.startsWith('clip_')).toBe(true);
    expect(second.startsWith('clip_')).toBe(true);
    expect(first).not.toBe(second); // counter keeps it unique
  });

  it('uses an injected randomUUID when provided', () => {
    expect(newId('track', { randomUUID: () => 'fixed-uuid' })).toBe('track_fixed-uuid');
  });
});

describe('lookups', () => {
  it('finds clips, tracks and media', () => {
    const project = buildTestProject();
    expect(clipById(project, 'clip-base')?.kind).toBe('video');
    expect(clipById(project, 'nope')).toBeUndefined();
    expect(trackById(project, TRACK_IDS.video)?.kind).toBe('video');
    expect(mediaById(project, TEST_MEDIA.id)?.duration).toBe(12);
  });

  it('orders clips at a time bottom-to-top (video, overlay, caption)', () => {
    const project = buildTestProject();
    project.clips.push(
      createClip({ id: 'clip-text', trackId: TRACK_IDS.overlay, kind: 'text', start: 0, duration: 8 }),
      createClip({ id: 'clip-caption', trackId: TRACK_IDS.caption, kind: 'caption', start: 0, duration: 8 }),
    );
    expect(clipsAtTime(project, 1).map((clip) => clip.id)).toEqual([
      'clip-base',
      'clip-text',
      'clip-caption',
    ]);
    // half-open interval: the clip is gone at its exact end
    expect(clipsAtTime(project, 6).map((clip) => clip.id)).toEqual(['clip-text', 'clip-caption']);
    expect(clipsAtTime(project, 100)).toHaveLength(0);
  });

  it('lists clips on a track ordered by start', () => {
    const project = buildTestProject();
    project.clips.push(
      createClip({ trackId: TRACK_IDS.video, kind: 'image', mediaId: 'media-video', start: 8, duration: 1 }),
      createClip({ trackId: TRACK_IDS.video, kind: 'image', mediaId: 'media-video', start: 7, duration: 1 }),
    );
    expect(clipsOnTrack(project, TRACK_IDS.video).map((clip) => clip.start)).toEqual([0, 7, 8]);
  });

  it('computes project duration from the last clip end', () => {
    expect(projectDuration(createEmptyProject())).toBe(0);
    expect(projectDuration(buildTestProject())).toBe(6);
    const project = buildTestProject();
    project.clips.push(createClip({ trackId: TRACK_IDS.overlay, kind: 'text', start: 10, duration: 2.5 }));
    expect(projectDuration(project)).toBe(12.5);
  });
});

describe('track compatibility + free space', () => {
  it('knows which tracks accept which clip kinds', () => {
    expect(trackAcceptsClipKind('video', 'video')).toBe(true);
    expect(trackAcceptsClipKind('overlay', 'video')).toBe(true);
    expect(trackAcceptsClipKind('video', 'text')).toBe(false);
    expect(trackAcceptsClipKind('text', 'text')).toBe(true);
    expect(trackAcceptsClipKind('audio', 'video')).toBe(false);
    expect(trackAcceptsClipKind('caption', 'caption')).toBe(true);
  });

  it('finds a default track for every clip kind', () => {
    const project = createDefaultProject();
    expect(defaultTrackIdForKind(project, 'video')).toBe(TRACK_IDS.video);
    expect(defaultTrackIdForKind(project, 'caption')).toBe(TRACK_IDS.caption);
    expect(defaultTrackIdForKind(project, 'text')).toBe(TRACK_IDS.overlay);
    expect(defaultTrackIdForKind(createEmptyProject(), 'video')).toBeUndefined();
  });

  it('pushes an insert past occupied space', () => {
    const project = buildTestProject(); // clip 0..6 on video
    expect(findFreeStart(project, TRACK_IDS.video, 2, 2)).toBe(6);
    expect(findFreeStart(project, TRACK_IDS.video, 6, 2)).toBe(6);
    expect(findFreeStart(project, TRACK_IDS.video, 7, 2)).toBe(7);
    expect(findFreeStart(project, TRACK_IDS.video, 2, 2, 'clip-base')).toBe(2);
  });
});

describe('serialization', () => {
  it('round-trips through JSON', () => {
    const project = buildTestProject();
    const restored = JSON.parse(serializeProject(project)) as unknown;
    const parsed = safeParseProject(restored);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.project).toEqual(project);
  });
});
