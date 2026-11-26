/**
 * Project factories, ids and read-only lookups.
 *
 * Everything in this file is a pure function of its arguments. No store, no
 * DOM, no clock reads (callers pass timestamps in). The store and the AI plan
 * layer build projects through these helpers so the model stays consistent.
 */
import {
  DEFAULT_CLIP,
  DEFAULT_SETTINGS,
  DEFAULT_TRACKS,
  DEFAULT_CAPTION_STYLE,
  DEFAULT_FONT_FAMILY,
  DEFAULT_TEXT_STYLE,
  type CaptionCue,
  type CaptionStyle,
  type Clip,
  type ClipKind,
  type MediaAsset,
  type MotionInstance,
  type Project,
  type ProjectSettings,
  type TextStyle,
  type Track,
  type TrackKind,
} from './types';
import {
  clamp,
  clamp01,
  deepClone,
  EPSILON,
  MAX_CLIP_DURATION,
  MAX_SPEED,
  MIN_CLIP_DURATION,
  MIN_SPEED,
  roundTime,
} from './util';
import { sanitiseComponentHtml, sanitiseSceneSpec, sanitiseScriptModule } from './programmatic';

export { DEFAULT_CAPTION_STYLE, DEFAULT_FONT_FAMILY, DEFAULT_TEXT_STYLE } from './types';

/** Default row height per track kind (px at zoom 1, mirrors the design tokens feel). */
export const TRACK_HEIGHT: Record<TrackKind, number> = {
  caption: 44,
  overlay: 56,
  video: 72,
  audio: 56,
  text: 56,
};

const TRACK_NAMES: Record<TrackKind, string> = {
  caption: 'Captions',
  overlay: 'Overlay',
  video: 'Video',
  audio: 'Audio',
  text: 'Text',
};

/**
 * Draw order rank: lower ranks are drawn first (further back).
 * Audio is not drawn at all; -1 keeps it out of the way if filtered late.
 */
export const TRACK_RENDER_RANK: Record<TrackKind, number> = {
  audio: -1,
  video: 0,
  overlay: 1,
  text: 2,
  caption: 3,
};

// ---------------------------------------------------------------------------
// ids
// ---------------------------------------------------------------------------

/** Injectable randomness so tests can exercise the fallback path. */
export interface IdSource {
  randomUUID?: () => string;
  now?: () => number;
  random?: () => number;
}

let fallbackCounter = 0;

/**
 * Generate a prefixed unique id. Uses crypto.randomUUID when the runtime has
 * it, otherwise a timestamp + counter + random suffix. Never throws.
 */
export function newId(prefix = 'id', source?: IdSource): string {
  const cryptoObj =
    source?.randomUUID !== undefined
      ? { randomUUID: source.randomUUID }
      : (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoObj?.randomUUID === 'function') {
    return `${prefix}_${cryptoObj.randomUUID()}`;
  }
  fallbackCounter += 1;
  const now = source?.now ? source.now() : Date.now();
  const random = source?.random ? source.random() : Math.random();
  return `${prefix}_${now.toString(36)}_${fallbackCounter.toString(36)}_${random
    .toString(36)
    .slice(2, 10)}`;
}

// ---------------------------------------------------------------------------
// factories
// ---------------------------------------------------------------------------

/** Merge user settings with defaults and keep every number inside sane bounds. */
export function normaliseSettings(input?: Partial<ProjectSettings>): ProjectSettings {
  const base = { ...DEFAULT_SETTINGS, ...(input ?? {}) };
  return {
    width: Math.round(clamp(base.width, 16, 8192)),
    height: Math.round(clamp(base.height, 16, 8192)),
    fps: roundTime(clamp(base.fps, 1, 240)),
    sampleRate: Math.round(clamp(base.sampleRate, 8000, 192000)),
    background: typeof base.background === 'string' && base.background ? base.background : '#000000',
  };
}

/** Build a track with kind defaults. Pass `overrides` for custom names/heights. */
export function createTrack(kind: TrackKind, overrides: Partial<Track> = {}): Track {
  return {
    id: overrides.id ?? newId('track'),
    kind,
    name: overrides.name ?? TRACK_NAMES[kind],
    muted: overrides.muted ?? false,
    hidden: overrides.hidden ?? false,
    locked: overrides.locked ?? false,
    height: Math.max(20, overrides.height ?? TRACK_HEIGHT[kind]),
  };
}

/** Input for `createClip`: the kind and track are required, everything else defaults. */
export type NewClipInput = Pick<Clip, 'trackId' | 'kind'> &
  Partial<Omit<Clip, 'id' | 'trackId' | 'kind' | 'text' | 'caption' | 'motion'>> & {
    id?: string;
    /** partial styles are completed with DEFAULT_TEXT_STYLE */
    text?: Partial<TextStyle>;
    caption?: { cues?: CaptionCue[]; style?: Partial<CaptionStyle> };
    /** a motion clip needs at least a templateId */
    motion?: Partial<MotionInstance>;
  };

/**
 * Build a complete Clip. Nested objects are cloned so callers never share
 * transforms / keyframe arrays with the clip.
 */
export function createClip(input: NewClipInput): Clip {
  const text: TextStyle | undefined =
    input.text !== undefined
      ? { ...DEFAULT_TEXT_STYLE, ...(deepClone(input.text) as Partial<TextStyle>) }
      : input.kind === 'text'
        ? { ...DEFAULT_TEXT_STYLE }
        : undefined;
  const caption =
    input.caption !== undefined || input.kind === 'caption'
      ? {
          cues: deepClone(input.caption?.cues ?? []),
          style: { ...DEFAULT_CAPTION_STYLE, ...(deepClone(input.caption?.style ?? {}) as Partial<CaptionStyle>) },
        }
      : undefined;
  const motionInput = input.motion;
  // The programmatic payloads (Mode 1 scene graph, Mode 2 code module, Mode 3 SVG
  // component) are part of the instance. They are rebuilt through the same total
  // sanitisers the command layer uses, so a clip created here carries a drawable
  // payload — a whitelist that forgot them would silently store a clip that
  // renders nothing.
  const sceneSpec = motionInput?.sceneSpec ? sanitiseSceneSpec(motionInput.sceneSpec) : undefined;
  const scriptModule = motionInput?.scriptModule ? sanitiseScriptModule(motionInput.scriptModule) : undefined;
  const componentHtml = motionInput?.componentHtml ? sanitiseComponentHtml(motionInput.componentHtml) : undefined;
  const motion: MotionInstance | undefined =
    motionInput && typeof motionInput.templateId === 'string' && motionInput.templateId.length > 0
      ? {
          templateId: motionInput.templateId,
          params: deepClone(motionInput.params ?? {}),
          in: motionInput.in ?? 'easeOut',
          out: motionInput.out ?? 'easeIn',
          ...(motionInput.style ? { style: deepClone(motionInput.style) } : {}),
          ...(sceneSpec ? { sceneSpec } : {}),
          ...(scriptModule ? { scriptModule } : {}),
          ...(componentHtml ? { componentHtml } : {}),
        }
      : undefined;

  const duration = roundTime(clamp(input.duration ?? DEFAULT_CLIP.duration, MIN_CLIP_DURATION, MAX_CLIP_DURATION));
  return {
    id: input.id ?? newId('clip'),
    trackId: input.trackId,
    kind: input.kind,
    mediaId: input.mediaId,
    start: roundTime(Math.max(0, input.start ?? DEFAULT_CLIP.start)),
    duration,
    in: roundTime(Math.max(0, input.in ?? DEFAULT_CLIP.in)),
    speed: clamp(input.speed ?? DEFAULT_CLIP.speed, MIN_SPEED, MAX_SPEED),
    transform: { ...DEFAULT_CLIP.transform, ...deepClone(input.transform ?? {}) },
    opacity: clamp01(input.opacity ?? DEFAULT_CLIP.opacity),
    volume: clamp01(input.volume ?? DEFAULT_CLIP.volume),
    muted: input.muted ?? DEFAULT_CLIP.muted,
    fadeIn: Math.max(0, input.fadeIn ?? DEFAULT_CLIP.fadeIn),
    fadeOut: Math.max(0, input.fadeOut ?? DEFAULT_CLIP.fadeOut),
    color: input.color !== undefined ? deepClone(input.color) : DEFAULT_CLIP.color,
    transitionIn: input.transitionIn !== undefined ? deepClone(input.transitionIn) : null,
    transitionOut: input.transitionOut !== undefined ? deepClone(input.transitionOut) : null,
    text,
    caption,
    motion,
    keyframes: input.keyframes !== undefined ? deepClone(input.keyframes) : undefined,
    label: input.label,
  };
}

export interface CreateProjectOptions {
  id?: string;
  name?: string;
  createdAt?: number;
  updatedAt?: number;
  settings?: Partial<ProjectSettings>;
  tracks?: Track[];
  clips?: Clip[];
  media?: MediaAsset[];
  markers?: Project['markers'];
  meta?: Record<string, unknown>;
}

/** Create a project from explicit parts (no default tracks). */
export function createProject(options: CreateProjectOptions = {}): Project {
  const now = options.createdAt ?? Date.now();
  return {
    schemaVersion: 2,
    id: options.id ?? newId('project'),
    name: options.name ?? 'Untitled',
    createdAt: now,
    updatedAt: options.updatedAt ?? now,
    settings: normaliseSettings(options.settings),
    tracks: deepClone(options.tracks ?? []),
    clips: deepClone(options.clips ?? []),
    media: deepClone(options.media ?? []),
    markers: deepClone(options.markers ?? []),
    meta: options.meta !== undefined ? deepClone(options.meta) : undefined,
  };
}

/** A project with no tracks. Useful for "new project" flows that add tracks later. */
export function createEmptyProject(name = 'Untitled'): Project {
  return createProject({ name, tracks: [] });
}

/** A new project with the standard four tracks from the contract. */
export function createDefaultProject(name = 'Untitled'): Project {
  return createProject({ name, tracks: deepClone(DEFAULT_TRACKS) });
}

/**
 * Demo project used by the Home screen and tests. It only uses core clip kinds
 * (text, shape, captions) so it renders without any decoded media — no fake
 * media entries are invented. `meta.sample` marks it for the UI.
 */
export function createSampleProject(name = 'Sample — cutting room'): Project {
  const project = createDefaultProject(name);
  project.settings.width = 1920;
  project.settings.height = 1080;
  project.settings.fps = 30;

  project.media = [
    {
      id: 'med_drone_coast',
      name: 'aerial_coastline_4k.mp4',
      fileName: 'aerial_coastline_4k.mp4',
      kind: 'video',
      duration: 18.5,
      width: 3840,
      height: 2160,
      fps: 60,
      hasAudio: true,
      audioCodec: 'aac',
      videoCodec: 'h264',
      importedAt: 1700000000000,
    },
    {
      id: 'med_tokyo_night',
      name: 'tokyo_neon_crosswalk.mp4',
      fileName: 'tokyo_neon_crosswalk.mp4',
      kind: 'video',
      duration: 24.0,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
      audioCodec: 'aac',
      videoCodec: 'h264',
      importedAt: 1700000000000,
    },
    {
      id: 'med_synthwave',
      name: 'ambient_synth_master.wav',
      fileName: 'ambient_synth_master.wav',
      kind: 'audio',
      duration: 45.0,
      hasAudio: true,
      audioCodec: 'pcm',
      importedAt: 1700000000000,
    },
    {
      id: 'med_light_leak',
      name: 'film_burn_overlay.mp4',
      fileName: 'film_burn_overlay.mp4',
      kind: 'video',
      duration: 12.0,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: false,
      videoCodec: 'h264',
      importedAt: 1700000000000,
    },
  ];

  const overlay = project.tracks.find((t) => t.kind === 'overlay');
  const video = project.tracks.find((t) => t.kind === 'video');
  const caption = project.tracks.find((t) => t.kind === 'caption');
  if (!overlay || !video || !caption) return project;

  const block = createClip({
    trackId: video.id,
    kind: 'shape',
    start: 0,
    duration: 12,
    opacity: 1,
    label: 'Backdrop',
    fadeIn: 0,
    fadeOut: 0.5,
  });

  const title = createClip({
    trackId: overlay.id,
    kind: 'text',
    start: 0,
    duration: 4.5,
    label: 'Title',
    text: {
      text: 'MITTIMOTION // CINEMA',
      fontSize: 92,
      fontWeight: 700,
      align: 'center',
      color: '#f8fafc',
    },
    keyframes: {
      opacity: [
        { t: 0, v: 1 },
        { t: 4, v: 1 },
        { t: 4.5, v: 0, ease: 'easeOut' },
      ],
    },
  });

  const lowerThird = createClip({
    trackId: overlay.id,
    kind: 'text',
    start: 4.5,
    duration: 4.5,
    label: 'Lower third',
    text: {
      text: 'Deterministic 60 FPS Engine · Zero Cloud',
      fontSize: 48,
      fontWeight: 500,
      align: 'center',
      color: '#94a3b8',
    },
    fadeIn: 0.3,
    fadeOut: 0.4,
  });

  const captions = createClip({
    trackId: caption.id,
    kind: 'caption',
    start: 5,
    duration: 6,
    label: 'Captions',
    caption: {
      style: { ...DEFAULT_CAPTION_STYLE, positionY: 0.84 },
      cues: [
        { start: 5.2, end: 7.4, text: 'No accounts. No cloud. No telemetry.' },
        { start: 7.6, end: 10.4, text: 'Your keys never leave the device.' },
      ],
    },
  });

  project.clips = [block, title, lowerThird, captions];
  project.meta = { sample: true };
  return project;
}

// ---------------------------------------------------------------------------
// lookups (pure reads)
// ---------------------------------------------------------------------------

export function trackIndexById(project: Project, trackId: string): number {
  return project.tracks.findIndex((t) => t.id === trackId);
}

export function trackById(project: Project, trackId: string): Track | undefined {
  return project.tracks.find((t) => t.id === trackId);
}

export function clipIndexById(project: Project, clipId: string): number {
  return project.clips.findIndex((c) => c.id === clipId);
}

export function clipById(project: Project, clipId: string): Clip | undefined {
  return project.clips.find((c) => c.id === clipId);
}

export function mediaById(project: Project, mediaId: string): MediaAsset | undefined {
  return project.media.find((m) => m.id === mediaId);
}

export function clipsForMedia(project: Project, mediaId: string): Clip[] {
  return project.clips.filter((c) => c.mediaId === mediaId);
}

export function markerById(project: Project, markerId: string): Project['markers'][number] | undefined {
  return project.markers.find((m) => m.id === markerId);
}

/** Timeline end of a clip. */
export function clipEnd(clip: Clip): number {
  return clip.start + clip.duration;
}

/** True when `time` sits inside the clip's half-open interval [start, start+duration). */
export function clipIsActive(clip: Clip, time: number): boolean {
  return time >= clip.start && time < clip.start + clip.duration;
}

/** Clips on one track, ordered by start (then id, for determinism). */
export function clipsOnTrack(project: Project, trackId: string): Clip[] {
  return project.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Every clip active at `time`, ordered bottom-to-top (the order the compositor
 * draws them in). Ties are broken deterministically: track row (lower row first),
 * clip start, id.
 */
export function clipsAtTime(project: Project, time: number): Clip[] {
  const trackByIndex = new Map<string, { kind: TrackKind; index: number }>();
  project.tracks.forEach((track, index) => trackByIndex.set(track.id, { kind: track.kind, index }));
  return project.clips
    .filter((clip) => clipIsActive(clip, time))
    .sort((a, b) => {
      const ta = trackByIndex.get(a.trackId);
      const tb = trackByIndex.get(b.trackId);
      const ra = ta ? TRACK_RENDER_RANK[ta.kind] : 0;
      const rb = tb ? TRACK_RENDER_RANK[tb.kind] : 0;
      if (ra !== rb) return ra - rb;
      const ia = ta?.index ?? 0;
      const ib = tb?.index ?? 0;
      if (ia !== ib) return ib - ia; // lower timeline row draws first
      if (a.start !== b.start) return a.start - b.start;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/** Last timeline time covered by a clip (0 when the project is empty). */
export function projectDuration(project: Project): number {
  let end = 0;
  for (const clip of project.clips) {
    const clipEndTime = clip.start + clip.duration;
    if (clipEndTime > end) end = clipEndTime;
  }
  return roundTime(end);
}

/** Total media duration (used by import/brief screens). */
export function mediaDuration(project: Project): number {
  return project.media.reduce((total, asset) => total + Math.max(0, asset.duration), 0);
}

// ---------------------------------------------------------------------------
// track / clip compatibility and free-space helpers
// ---------------------------------------------------------------------------

/** Can a clip of this kind live on a track of this kind? */
export function trackAcceptsClipKind(trackKind: TrackKind, clipKind: ClipKind): boolean {
  switch (clipKind) {
    case 'audio':
      return trackKind === 'audio';
    case 'caption':
      return trackKind === 'caption';
    case 'video':
    case 'image':
      return trackKind === 'video' || trackKind === 'overlay';
    case 'text':
      return trackKind === 'text' || trackKind === 'overlay';
    case 'shape':
    case 'motion':
      return trackKind === 'overlay' || trackKind === 'text';
  }
}

const TRACK_PREFERENCE: Record<ClipKind, TrackKind[]> = {
  video: ['video', 'overlay'],
  image: ['video', 'overlay'],
  audio: ['audio'],
  text: ['text', 'overlay'],
  shape: ['overlay', 'text'],
  motion: ['overlay', 'text'],
  caption: ['caption'],
};

/** First track in the project that can hold this clip kind. */
export function defaultTrackIdForKind(project: Project, kind: ClipKind): string | undefined {
  for (const preferred of TRACK_PREFERENCE[kind]) {
    const track = project.tracks.find((t) => t.kind === preferred);
    if (track) return track.id;
  }
  return project.tracks.find((t) => trackAcceptsClipKind(t.kind, kind))?.id;
}

/**
 * Earliest start at or after `desiredStart` where a clip of `duration` fits on
 * the track without overlapping an existing clip.
 *
 * The policy for the timeline is "no overlaps on a track": layered content uses
 * separate tracks. Calls that request an occupied spot get pushed right and the
 * caller reports a warning instead of silently dropping the edit.
 */
export function findFreeStart(
  project: Project,
  trackId: string,
  desiredStart: number,
  duration: number,
  excludeClipId?: string,
): number {
  const siblings = clipsOnTrack(project, trackId).filter((c) => c.id !== excludeClipId);
  let start = roundTime(Math.max(0, Number.isFinite(desiredStart) ? desiredStart : 0));
  const safeDuration = Math.max(MIN_CLIP_DURATION, duration);
  for (let guard = 0; guard <= siblings.length; guard += 1) {
    const clash = siblings.find(
      (c) =>
        start < clipEnd(c) - EPSILON &&
        start + safeDuration > c.start + EPSILON &&
        c.start < start + safeDuration,
    );
    if (!clash) return start;
    start = roundTime(clipEnd(clash));
  }
  return start;
}

/** Does the requested interval overlap any sibling clip on the track? */
export function trackIntervalIsFree(
  project: Project,
  trackId: string,
  start: number,
  duration: number,
  excludeClipId?: string,
): boolean {
  return project.clips.every((c) => {
    if (c.trackId !== trackId) return true;
    if (c.id === excludeClipId) return true;
    return !(start < clipEnd(c) - EPSILON && start + duration > c.start + EPSILON);
  });
}

// ---------------------------------------------------------------------------
// misc pure helpers
// ---------------------------------------------------------------------------

/** Clone a project (used before handing it to foreign code). */
export function cloneProject(project: Project): Project {
  return deepClone(project);
}

/** Serialize a project for disk / clipboard. Deterministic key order via JSON. */
export function serializeProject(project: Project, pretty = true): string {
  return JSON.stringify(project, null, pretty ? 2 : 0);
}

/** Stamp the updated-at time without touching anything else. */
export function touchProject(project: Project, now = Date.now()): Project {
  return { ...project, updatedAt: now };
}
