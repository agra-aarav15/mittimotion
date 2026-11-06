/**
 * Immutable command layer.
 *
 * Every user action (and every AI edit plan) is turned into EditOps from
 * ./types.ts. `applyEditOp` returns a new project plus the inverse patches that
 * undo it; `applyTransaction` groups ops into one undoable unit and rolls back
 * atomically if one of them throws.
 *
 * The store keeps whole-project history snapshots (projects are small in M2),
 * but the inverse patches are the tested guarantee that apply and revert are
 * exact mirrors, and they are what the tests round-trip.
 *
 * Timeline policy:
 *  - clips on one track never overlap (layered content uses separate tracks);
 *    an edit that would overlap is pushed right / trimmed and a warning is
 *    returned instead of silently corrupting the timeline
 *  - locked tracks reject intrusive edits
 *  - audio/video clips cannot run past the end of their source media
 *  - transitions are edge effects clamped to half the clip duration
 */
import {
  DEFAULT_CAPTION_STYLE,
  DEFAULT_TEXT_STYLE,
  clipById,
  clipEnd,
  clipIndexById,
  clipsOnTrack,
  createClip,
  createTrack,
  defaultTrackIdForKind,
  findFreeStart,
  mediaById,
  newId,
  normaliseSettings,
  trackAcceptsClipKind,
  trackById,
  type NewClipInput,
} from './project';
import { normaliseKeyframes, splitKeyframes } from './keyframes';
import { clampTransition } from './transitions';
import type {
  AnimatableProp,
  CaptionCue,
  CaptionStyle,
  Clip,
  ClipKind,
  ColorAdjust,
  EditOp,
  EaseName,
  Keyframe,
  MediaAsset,
  MotionInstance,
  Project,
  ProjectSettings,
  TextStyle,
  Track,
  TrackKind,
  Transition,
  Transform,
} from './types';
import {
  clamp,
  clamp01,
  deepClone,
  deepEqual,
  EPSILON,
  MAX_CLIP_DURATION,
  MIN_CLIP_DURATION,
  roundTime,
  clampClipDuration,
  clampSpeed,
} from './util';

// ---------------------------------------------------------------------------
// undo patches
// ---------------------------------------------------------------------------

/** One reversible change to a project. Revert applies the list in reverse. */
export type InversePatch =
  | { type: 'deleteClip'; clipId: string }
  | { type: 'restoreClip'; clip: Clip; index: number }
  | { type: 'deleteTrack'; trackId: string }
  | { type: 'restoreTrack'; track: Track; index: number }
  | { type: 'restoreSettings'; settings: ProjectSettings }
  | { type: 'restoreMeta'; meta: Record<string, unknown> | undefined };

export interface ApplyResult {
  project: Project;
  /** true when the project actually changed */
  changed: boolean;
  patches: InversePatch[];
  warnings: string[];
  createdClipIds: string[];
  createdTrackIds: string[];
}

export interface TransactionOutcome {
  project: Project;
  changed: boolean;
  patches: InversePatch[];
  warnings: string[];
  createdClipIds: string[];
  createdTrackIds: string[];
  appliedOps: EditOp[];
}

function noChange(project: Project, warnings: string[] = []): ApplyResult {
  return {
    project,
    changed: false,
    patches: [],
    warnings,
    createdClipIds: [],
    createdTrackIds: [],
  };
}

function changed(project: Project, patches: InversePatch[], warnings: string[] = []): ApplyResult {
  return {
    project,
    changed: true,
    patches,
    warnings,
    createdClipIds: [],
    createdTrackIds: [],
  };
}

// ---------------------------------------------------------------------------
// small immutable project edits
// ---------------------------------------------------------------------------

function replaceClipInProject(project: Project, clip: Clip): Project {
  return { ...project, clips: project.clips.map((item) => (item.id === clip.id ? clip : item)) };
}

function appendClip(project: Project, clip: Clip): Project {
  return { ...project, clips: [...project.clips, clip] };
}

function insertClipAt(project: Project, clip: Clip, index: number): Project {
  const clips = [...project.clips];
  clips.splice(clamp(index, 0, clips.length), 0, clip);
  return { ...project, clips };
}

function withoutClip(project: Project, clipId: string): Project {
  return { ...project, clips: project.clips.filter((clip) => clip.id !== clipId) };
}

function appendTrack(project: Project, track: Track): Project {
  return { ...project, tracks: [...project.tracks, track] };
}

function withoutTrack(project: Project, trackId: string): Project {
  return {
    ...project,
    tracks: project.tracks.filter((track) => track.id !== trackId),
    clips: project.clips.filter((clip) => clip.trackId !== trackId),
  };
}

/** Restore a previously removed clip at its old array index. */
function restoreClipAt(project: Project, clip: Clip, index: number): Project {
  const clips = project.clips.filter((item) => item.id !== clip.id);
  clips.splice(clamp(index, 0, clips.length), 0, clip);
  return { ...project, clips };
}

/** Restore a previously removed track at its old array index. */
function restoreTrackAt(project: Project, track: Track, index: number): Project {
  const tracks = project.tracks.filter((item) => item.id !== track.id);
  tracks.splice(clamp(index, 0, tracks.length), 0, track);
  return { ...project, tracks };
}

// ---------------------------------------------------------------------------
// normalisation guards: the model must stay valid no matter who wrote the op
// ---------------------------------------------------------------------------

function normaliseTransform(transform: Partial<Transform> | undefined, base: Transform): Transform {
  const merged = { ...base, ...(transform ?? {}) };
  return {
    x: Number.isFinite(merged.x) ? merged.x : base.x,
    y: Number.isFinite(merged.y) ? merged.y : base.y,
    scale: clamp(Number.isFinite(merged.scale) ? merged.scale : base.scale, 0.01, 100),
    rotation: clamp(Number.isFinite(merged.rotation) ? merged.rotation : base.rotation, -100000, 100000),
  };
}

function normaliseColor(color: ColorAdjust | undefined, base: ColorAdjust | undefined): ColorAdjust | undefined {
  if (!color && !base) return undefined;
  const merged = { ...(base ?? { brightness: 1, contrast: 1, saturation: 1 }), ...(color ?? {}) };
  return {
    brightness: clamp(Number.isFinite(merged.brightness) ? merged.brightness : 1, 0, 3),
    contrast: clamp(Number.isFinite(merged.contrast) ? merged.contrast : 1, 0, 3),
    saturation: clamp(Number.isFinite(merged.saturation) ? merged.saturation : 1, 0, 3),
  };
}

function normaliseTextStyle(input: Partial<TextStyle> | undefined, base: TextStyle): TextStyle {
  const merged: TextStyle = { ...base, ...(input ?? {}) };
  const align = merged.align === 'left' || merged.align === 'right' ? merged.align : 'center';
  return {
    text: typeof merged.text === 'string' ? merged.text : base.text,
    fontFamily:
      typeof merged.fontFamily === 'string' && merged.fontFamily.trim() ? merged.fontFamily : base.fontFamily,
    fontSize: clamp(Number.isFinite(merged.fontSize) ? merged.fontSize : base.fontSize, 4, 1000),
    fontWeight: clamp(Number.isFinite(merged.fontWeight) ? merged.fontWeight : base.fontWeight, 100, 900),
    align,
    color: typeof merged.color === 'string' ? merged.color : base.color,
    lineHeight: clamp(Number.isFinite(merged.lineHeight) ? merged.lineHeight : base.lineHeight, 0.5, 4),
    letterSpacing: clamp(Number.isFinite(merged.letterSpacing) ? merged.letterSpacing : base.letterSpacing, -50, 200),
    background: typeof merged.background === 'string' ? merged.background : null,
    padding: clamp(Number.isFinite(merged.padding) ? merged.padding : base.padding, 0, 400),
    shadow: Boolean(merged.shadow),
    uppercase: Boolean(merged.uppercase),
  };
}

function normaliseCaptionStyle(input: Partial<CaptionStyle> | undefined, base: CaptionStyle): CaptionStyle {
  const merged: CaptionStyle = { ...base, ...(input ?? {}) };
  const presets = ['clean', 'bold', 'boxed', 'karaoke', 'minimal'] as const;
  const preset = (presets as readonly string[]).includes(merged.preset) ? merged.preset : base.preset;
  return {
    preset,
    fontSize: clamp(Number.isFinite(merged.fontSize) ? merged.fontSize : base.fontSize, 4, 1000),
    color: typeof merged.color === 'string' ? merged.color : base.color,
    background: typeof merged.background === 'string' ? merged.background : null,
    highlightColor: typeof merged.highlightColor === 'string' ? merged.highlightColor : null,
    positionY: clamp(Number.isFinite(merged.positionY) ? merged.positionY : base.positionY, 0, 1),
    uppercase: Boolean(merged.uppercase),
  };
}

function normaliseCues(cues: CaptionCue[] | undefined): CaptionCue[] {
  if (!Array.isArray(cues)) return [];
  const clean: CaptionCue[] = [];
  for (const cue of cues) {
    if (!cue || !Number.isFinite(cue.start) || !Number.isFinite(cue.end)) continue;
    const start = roundTime(Math.max(0, cue.start));
    const end = roundTime(Math.max(start, cue.end));
    if (end - start <= EPSILON) continue;
    const words = Array.isArray(cue.words)
      ? cue.words
          .filter((word) => word && Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start)
          .map((word) => ({
            start: roundTime(Math.max(0, word.start)),
            end: roundTime(Math.max(0, word.end)),
            text: typeof word.text === 'string' ? word.text : '',
          }))
          .filter((word) => word.text.length > 0)
          .sort((a, b) => a.start - b.start)
      : undefined;
    const text =
      typeof cue.text === 'string' && cue.text.length > 0
        ? cue.text
        : (words ?? []).map((word) => word.text).join(' ');
    clean.push({ start, end, text, ...(words && words.length > 0 ? { words } : {}) });
  }
  return clean.sort((a, b) => a.start - b.start);
}

const EASE_NAMES: EaseName[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring', 'hold'];

function normaliseMotion(
  motion: Partial<MotionInstance> | undefined,
  base?: MotionInstance,
): MotionInstance | undefined {
  if (!motion && !base) return undefined;
  const merged = {
    templateId: motion?.templateId ?? base?.templateId ?? '',
    params: { ...(base?.params ?? {}), ...(motion?.params ?? {}) },
    in: motion?.in ?? base?.in ?? 'easeOut',
    out: motion?.out ?? base?.out ?? 'easeIn',
    style: motion?.style !== undefined ? { ...(base?.style ?? {}), ...motion.style } : base?.style,
  };
  if (!merged.templateId) return undefined;
  const cleanParams: MotionInstance['params'] = {};
  for (const [key, value] of Object.entries(merged.params)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      cleanParams[key] = value;
    }
  }
  return {
    templateId: merged.templateId,
    params: cleanParams,
    in: EASE_NAMES.includes(merged.in) ? merged.in : 'easeOut',
    out: EASE_NAMES.includes(merged.out) ? merged.out : 'easeIn',
    ...(merged.style ? { style: { ...merged.style } } : {}),
  };
}

/** Apply every structural guard to a clip, returning a fresh object. */
export function normaliseClip(clip: Clip): Clip {
  const duration = clampClipDuration(clip.duration);
  const start = roundTime(clamp(clip.start, 0, MAX_CLIP_DURATION));
  const speed = clampSpeed(clip.speed);
  const inPoint = roundTime(Math.max(0, Number.isFinite(clip.in) ? clip.in : 0));

  let fadeIn = roundTime(clamp(Number.isFinite(clip.fadeIn) ? clip.fadeIn : 0, 0, duration));
  let fadeOut = roundTime(clamp(Number.isFinite(clip.fadeOut) ? clip.fadeOut : 0, 0, duration));
  // Fades can meet but must not cross in the middle of a very short clip.
  if (fadeIn + fadeOut > duration + EPSILON) {
    const scale = duration / (fadeIn + fadeOut);
    fadeIn = roundTime(fadeIn * scale);
    fadeOut = roundTime(fadeOut * scale);
  }

  const next: Clip = {
    ...clip,
    start,
    duration,
    in: inPoint,
    speed,
    transform: normaliseTransform(clip.transform, { x: 0, y: 0, scale: 1, rotation: 0 }),
    opacity: clamp01(Number.isFinite(clip.opacity) ? clip.opacity : 1),
    volume: clamp01(Number.isFinite(clip.volume) ? clip.volume : 1),
    muted: Boolean(clip.muted),
    fadeIn,
    fadeOut,
    color: normaliseColor(clip.color, undefined),
    transitionIn: clampTransition(duration, clip.transitionIn),
    transitionOut: clampTransition(duration, clip.transitionOut),
    keyframes: normaliseKeyframes(clip.keyframes),
  };

  if (clip.kind === 'text' || (clip.text !== undefined && next.text !== undefined)) {
    next.text = normaliseTextStyle(clip.text, DEFAULT_TEXT_STYLE);
  }
  if (clip.kind === 'caption' || clip.caption !== undefined) {
    const baseStyle = clip.caption?.style ?? DEFAULT_CAPTION_STYLE;
    next.caption = {
      cues: normaliseCues(clip.caption?.cues),
      style: normaliseCaptionStyle(baseStyle, DEFAULT_CAPTION_STYLE),
    };
  }
  if (clip.motion !== undefined || next.motion !== undefined) {
    const motion = normaliseMotion(clip.motion);
    if (motion) next.motion = motion;
    else delete next.motion;
  }
  if (typeof next.label !== 'string' || next.label.length === 0) delete next.label;
  return next;
}

// ---------------------------------------------------------------------------
// op helpers
// ---------------------------------------------------------------------------

interface TrackResolution {
  trackId?: string;
  warnings: string[];
  /** track created as a fallback, when the project had none */
  createdTrack?: Track;
}

/** Find the track an op should use, falling back to a sensible default. */
function resolveTrackForKind(
  project: Project,
  requestedTrackId: string | undefined,
  kind: ClipKind,
  allowCreate: false | TrackKind = false,
): TrackResolution {
  const requested = requestedTrackId ? trackById(project, requestedTrackId) : undefined;
  if (requested && trackAcceptsClipKind(requested.kind, kind)) {
    return { trackId: requested.id, warnings: [] };
  }
  const fallbackId = defaultTrackIdForKind(project, kind);
  if (fallbackId) {
    return {
      trackId: fallbackId,
      warnings: [
        requested
          ? `track "${requested.id}" cannot hold ${kind} clips; using "${fallbackId}"`
          : `no track provided for ${kind} clip; using "${fallbackId}"`,
      ],
    };
  }
  if (allowCreate !== false) {
    const track = createTrack(allowCreate);
    return {
      trackId: track.id,
      warnings: [`no ${allowCreate} track found for ${kind} clip; created one`],
      createdTrack: track,
    };
  }
  return { warnings: [`no track can hold a ${kind} clip`] };
}

function lockedTrackWarning(project: Project, trackId: string | undefined): string | null {
  if (!trackId) return null;
  const track = trackById(project, trackId);
  if (track?.locked) return `track "${track.name}" is locked`;
  return null;
}

interface MediaClamp {
  clip: Clip;
  warnings: string[];
  skip?: boolean;
}

/** Media clips may not run past the end of their source. */
function clampToMedia(project: Project, clip: Clip): MediaClamp {
  const warnings: string[] = [];
  if (!clip.mediaId) return { clip, warnings };
  const media = mediaById(project, clip.mediaId);
  if (!media) return { clip, warnings: [`media "${clip.mediaId}" not found`], skip: true };
  if (clip.kind !== 'video' && clip.kind !== 'audio') return { clip, warnings };
  if (media.duration <= EPSILON) return { clip, warnings };

  let inPoint = clip.in;
  const maxIn = Math.max(0, media.duration - MIN_CLIP_DURATION * clip.speed);
  if (inPoint > maxIn) {
    inPoint = roundTime(maxIn);
    warnings.push(`in-point clamped to the end of the source`);
  }
  const maxDuration = roundTime((media.duration - inPoint) / clip.speed);
  if (maxDuration < MIN_CLIP_DURATION) {
    return { clip, warnings: [...warnings, `source is shorter than the shortest clip`], skip: true };
  }
  let duration = clip.duration;
  if (duration > maxDuration) {
    duration = maxDuration;
    warnings.push(`clip trimmed to the end of the source media`);
  }
  return { clip: { ...clip, in: inPoint, duration: roundTime(duration) }, warnings };
}

/**
 * Keep a clip inside the empty space of its track. The previous clip's end and
 * the next clip's start are hard boundaries; the returned clip is either valid
 * or too short to keep (skip=true).
 */
function clampToNeighbours(
  project: Project,
  clip: Clip,
  original: Clip,
): { clip: Clip; warnings: string[]; skip?: boolean } {
  const warnings: string[] = [];
  const siblings = clipsOnTrack(project, clip.trackId).filter((item) => item.id !== clip.id);
  let start = clip.start;
  let end = clip.start + clip.duration;

  // Extending to the left cannot touch the previous clip.
  if (start < original.start - EPSILON) {
    const previousEnd = siblings.reduce((limit, sibling) => {
      if (sibling.start < original.start + EPSILON && clipEnd(sibling) > limit) return clipEnd(sibling);
      return limit;
    }, 0);
    if (start < previousEnd - EPSILON) {
      start = previousEnd;
      warnings.push('trim clamped to the previous clip');
    }
  }
  if (start < 0) {
    start = 0;
    warnings.push('clip clamped to the start of the timeline');
  }

  // The right edge cannot touch the next clip.
  const nextStart = siblings.reduce((limit, sibling) => {
    if (sibling.start >= start + EPSILON && sibling.start < limit) return sibling.start;
    return limit;
  }, Number.POSITIVE_INFINITY);
  if (Number.isFinite(nextStart) && end > nextStart - EPSILON) {
    end = nextStart;
    warnings.push('trim clamped to the next clip');
  }

  const duration = roundTime(end - start);
  if (duration < MIN_CLIP_DURATION) {
    return { clip, warnings: [...warnings, 'clip would be shorter than the minimum duration'], skip: true };
  }
  return { clip: { ...clip, start: roundTime(start), duration }, warnings };
}

/** Split caption cues at an absolute timeline time, clipping straddling cues. */
function splitCues(cues: CaptionCue[], at: number): { left: CaptionCue[]; right: CaptionCue[] } {
  const left: CaptionCue[] = [];
  const right: CaptionCue[] = [];
  for (const cue of cues) {
    if (cue.start < at - EPSILON) {
      const end = Math.min(cue.end, at);
      if (end > cue.start + EPSILON) {
        const words = cue.words?.filter((word) => word.start < at - EPSILON).map((word) => ({ ...word, end: Math.min(word.end, at) }));
        left.push({ start: cue.start, end, text: cue.text, ...(words && words.length > 0 ? { words } : {}) });
      }
    }
    if (cue.end > at + EPSILON) {
      const start = Math.max(cue.start, at);
      if (cue.end > start + EPSILON) {
        const words = cue.words?.filter((word) => word.end > at + EPSILON).map((word) => ({ ...word, start: Math.max(word.start, at) }));
        right.push({ start, end: cue.end, text: cue.text, ...(words && words.length > 0 ? { words } : {}) });
      }
    }
  }
  return { left, right };
}

/** Build the two clips that replace `clip` when splitting at a local time. */
function splitClipData(clip: Clip, localTime: number): { left: Clip; right: Clip } {
  const at = roundTime(clip.start + localTime);
  const rightDuration = roundTime(clip.duration - localTime);
  const left: Clip = deepClone(clip);
  const right: Clip = {
    ...deepClone(clip),
    id: makeClipId(),
    start: at,
    duration: rightDuration,
    in: roundTime(clip.in + localTime * clip.speed),
  };

  left.duration = roundTime(localTime);
  left.fadeOut = 0;
  left.fadeIn = Math.min(left.fadeIn, left.duration);
  left.transitionIn = clampTransition(left.duration, clip.transitionIn);
  left.transitionOut = null;

  right.fadeIn = 0;
  right.fadeOut = Math.min(right.fadeOut, right.duration);
  right.transitionIn = null;
  right.transitionOut = clampTransition(right.duration, clip.transitionOut);

  // Keyframes move with the media on both halves.
  const props = Object.keys(clip.keyframes ?? {}) as AnimatableProp[];
  if (props.length > 0) {
    left.keyframes = {};
    right.keyframes = {};
    for (const prop of props) {
      const { left: leftFrames, right: rightFrames } = splitKeyframes(clip.keyframes?.[prop], localTime);
      if (leftFrames.length > 0) (left.keyframes as Record<string, Keyframe[]>)[prop] = leftFrames;
      if (rightFrames.length > 0) (right.keyframes as Record<string, Keyframe[]>)[prop] = rightFrames;
    }
  }

  // Caption cues stay on the timeline, so they are cut at the split time.
  if (clip.caption) {
    const { left: leftCues, right: rightCues } = splitCues(clip.caption.cues, at);
    left.caption = { style: deepClone(clip.caption.style), cues: leftCues };
    right.caption = { style: deepClone(clip.caption.style), cues: rightCues };
  }

  return { left: normaliseClip(left), right: normaliseClip(right) };
}

function makeClipId(): string {
  return newId('clip');
}

/** Exposed for tests and timeline split previews. */
export function splitClipDataForTest(clip: Clip, localTime: number): { left: Clip; right: Clip } {
  return splitClipData(clip, localTime);
}

// ---------------------------------------------------------------------------
// individual op implementations
// ---------------------------------------------------------------------------

function applyAddClip(project: Project, op: Extract<EditOp, { op: 'add_clip' }>): ApplyResult {
  const warnings: string[] = [];
  if (!Number.isFinite(op.start) || !Number.isFinite(op.duration)) {
    return noChange(project, ['add_clip rejected: start/duration must be numbers']);
  }
  if (op.duration <= 0) return noChange(project, ['add_clip rejected: duration must be positive']);

  const resolution = resolveTrackForKind(project, op.trackId, op.kind);
  warnings.push(...resolution.warnings);
  if (!resolution.trackId) return noChange(project, warnings);
  const locked = lockedTrackWarning(project, resolution.trackId);
  if (locked) return noChange(project, [...warnings, locked]);
  if (resolution.createdTrack) project = appendTrack(project, resolution.createdTrack);

  if (op.kind === 'video' || op.kind === 'image' || op.kind === 'audio') {
    if (!op.mediaId || !mediaById(project, op.mediaId)) {
      return noChange(project, [...warnings, `add_clip rejected: media "${op.mediaId ?? ''}" not found`]);
    }
  }
  if (op.kind === 'motion' && !op.motion?.templateId) {
    return noChange(project, [...warnings, 'add_clip rejected: a motion clip needs motion.templateId']);
  }

  const text = op.text ? normaliseTextStyle(op.text, DEFAULT_TEXT_STYLE) : undefined;
  const motion = normaliseMotion(op.motion);
  // A plan may pre-assign an id so later ops in the same batch can address the
  // clip. If that id is already taken, fall back to a generated one.
  const requestedId = typeof op.id === 'string' && op.id.length > 0 ? op.id : undefined;
  let clipId = requestedId;
  if (clipId && clipById(project, clipId)) {
    warnings.push(`add_clip: id "${clipId}" already exists, a fresh id was generated`);
    clipId = undefined;
  }
  const input: NewClipInput = {
    id: clipId,
    trackId: resolution.trackId,
    kind: op.kind,
    mediaId: op.mediaId,
    start: op.start,
    duration: op.duration,
    in: op.in,
    speed: op.speed,
    transitionIn: op.transitionIn ?? null,
    text: op.kind === 'text' ? (text ?? { ...DEFAULT_TEXT_STYLE }) : text,
    motion: op.kind === 'motion' ? motion : undefined,
    label: op.label,
  };
  let clip = normaliseClip(createClip(input));

  const mediaClamp = clampToMedia(project, clip);
  warnings.push(...mediaClamp.warnings);
  if (mediaClamp.skip) return noChange(project, warnings);
  clip = mediaClamp.clip;

  const freeStart = findFreeStart(project, clip.trackId, clip.start, clip.duration);
  if (Math.abs(freeStart - clip.start) > EPSILON) {
    clip = { ...clip, start: freeStart };
    warnings.push(`clip moved to ${freeStart.toFixed(2)}s to avoid overlapping clips`);
  }

  const nextProject = appendClip(project, clip);
  const result = changed(nextProject, [{ type: 'deleteClip', clipId: clip.id }], warnings);
  result.createdClipIds.push(clip.id);
  if (resolution.createdTrack) result.createdTrackIds.push(resolution.createdTrack.id);
  return result;
}

function applyUpdateClip(project: Project, op: Extract<EditOp, { op: 'update_clip' }>): ApplyResult {
  const warnings: string[] = [];
  const original = clipById(project, op.clipId);
  if (!original) return noChange(project, [`update_clip: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, original.trackId);
  if (locked) return noChange(project, [locked]);
  const props = op.props ?? {};
  if (typeof props !== 'object' || props === null) return noChange(project, ['update_clip: props must be an object']);

  const index = clipIndexById(project, original.id);
  let next: Clip = deepClone(original);
  let trackId = original.trackId;

  const has = (key: keyof Clip): boolean => Object.prototype.hasOwnProperty.call(props, key);

  // Identity fields can never be patched directly.
  if (has('id')) warnings.push('update_clip: id is immutable and was ignored');
  if (has('kind')) warnings.push('update_clip: kind is immutable and was ignored');

  if (has('trackId')) {
    const requested = trackById(project, String(props.trackId));
    if (requested && trackAcceptsClipKind(requested.kind, original.kind)) {
      if (requested.locked) return noChange(project, [...warnings, `track "${requested.name}" is locked`]);
      trackId = requested.id;
    } else {
      warnings.push('update_clip: target track cannot hold this clip kind; kept the old track');
    }
  }

  if (has('mediaId')) {
    const mediaId = props.mediaId;
    if (typeof mediaId === 'string' && mediaById(project, mediaId)) next.mediaId = mediaId;
    else if (mediaId === undefined) delete next.mediaId;
    else warnings.push(`update_clip: media "${String(mediaId)}" not found; ignored`);
  }
  if (has('start') && Number.isFinite(props.start)) next.start = roundTime(clamp(props.start as number, 0, MAX_CLIP_DURATION));
  if (has('duration') && Number.isFinite(props.duration)) next.duration = clampClipDuration(props.duration as number);
  if (has('in') && Number.isFinite(props.in)) next.in = roundTime(Math.max(0, props.in as number));
  if (has('speed') && Number.isFinite(props.speed)) next.speed = clampSpeed(props.speed as number);
  if (has('opacity') && Number.isFinite(props.opacity)) next.opacity = clamp01(props.opacity as number);
  if (has('volume') && Number.isFinite(props.volume)) next.volume = clamp01(props.volume as number);
  if (has('muted')) next.muted = Boolean(props.muted);
  if (has('fadeIn') && Number.isFinite(props.fadeIn)) next.fadeIn = Math.max(0, props.fadeIn as number);
  if (has('fadeOut') && Number.isFinite(props.fadeOut)) next.fadeOut = Math.max(0, props.fadeOut as number);
  if (has('label')) next.label = typeof props.label === 'string' ? props.label : undefined;
  if (has('transform') && props.transform && typeof props.transform === 'object') {
    next.transform = normaliseTransform({ ...next.transform, ...props.transform }, next.transform);
  }
  if (has('color')) next.color = normaliseColor(props.color ?? undefined, next.color);
  if (has('text')) next.text = normaliseTextStyle(props.text, next.text ?? DEFAULT_TEXT_STYLE);
  if (has('caption')) {
    const caption = props.caption;
    const base = next.caption ?? { cues: [], style: { ...DEFAULT_CAPTION_STYLE } };
    next.caption = {
      cues: caption ? normaliseCues(caption.cues) : base.cues,
      style: normaliseCaptionStyle(caption?.style, base.style),
    };
  }
  if (has('motion')) next.motion = normaliseMotion(props.motion, next.motion);
  if (has('keyframes')) next.keyframes = normaliseKeyframes(props.keyframes);
  if (has('transitionIn')) next.transitionIn = props.transitionIn ?? null;
  if (has('transitionOut')) next.transitionOut = props.transitionOut ?? null;
  next.trackId = trackId;
  next = normaliseClip(next);

  // Re-clamp against media length (trim beyond the source is rejected).
  const mediaClamp = clampToMedia(project, next);
  warnings.push(...mediaClamp.warnings);
  if (mediaClamp.skip) return noChange(project, warnings);
  next = mediaClamp.clip;

  // Re-clamp against neighbouring clips when the edges moved.
  const edgesMoved =
    Math.abs(next.start - original.start) > EPSILON || Math.abs(next.duration - original.duration) > EPSILON;
  if (edgesMoved) {
    const clampResult = clampToNeighbours(project, next, original);
    warnings.push(...clampResult.warnings);
    if (clampResult.skip) return noChange(project, warnings);
    next = normaliseClip(clampResult.clip);
  }

  // Moving to another track must find empty space there too.
  if (next.trackId !== original.trackId) {
    const freeStart = findFreeStart(project, next.trackId, next.start, next.duration, original.id);
    if (Math.abs(freeStart - next.start) > EPSILON) {
      next.start = freeStart;
      warnings.push(`clip moved to ${freeStart.toFixed(2)}s to fit the target track`);
    }
  }

  if (deepEqual(next, original)) return noChange(project, warnings);
  const nextProject = replaceClipInProject(project, next);
  return changed(nextProject, [{ type: 'restoreClip', clip: original, index }], warnings);
}

function applyRemoveClip(project: Project, op: Extract<EditOp, { op: 'remove_clip' }>): ApplyResult {
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`remove_clip: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return noChange(project, [locked]);
  const index = clipIndexById(project, clip.id);
  return changed(withoutClip(project, clip.id), [{ type: 'restoreClip', clip, index }]);
}

function applyMoveClip(project: Project, op: Extract<EditOp, { op: 'move_clip' }>): ApplyResult {
  const warnings: string[] = [];
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`move_clip: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return noChange(project, [locked]);
  if (!Number.isFinite(op.start)) return noChange(project, ['move_clip: start must be a number']);

  let trackId = clip.trackId;
  if (op.trackId !== undefined && op.trackId !== clip.trackId) {
    const target = trackById(project, op.trackId);
    if (target && trackAcceptsClipKind(target.kind, clip.kind)) {
      if (target.locked) return noChange(project, [`track "${target.name}" is locked`]);
      trackId = target.id;
    } else {
      warnings.push('move_clip: target track cannot hold this clip kind; kept the old track');
    }
  }

  let start = roundTime(clamp(op.start, 0, MAX_CLIP_DURATION));
  if (start < 0) start = 0;
  const freeStart = findFreeStart(project, trackId, start, clip.duration, clip.id);
  if (Math.abs(freeStart - start) > EPSILON) {
    start = freeStart;
    warnings.push(`clip moved to ${freeStart.toFixed(2)}s to avoid overlapping clips`);
  }
  if (start === clip.start && trackId === clip.trackId) return noChange(project, warnings);

  const index = clipIndexById(project, clip.id);
  const next: Clip = { ...clip, start, trackId };
  return changed(replaceClipInProject(project, next), [{ type: 'restoreClip', clip, index }], warnings);
}

function applySplitClip(project: Project, op: Extract<EditOp, { op: 'split_clip' }>): ApplyResult {
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`split_clip: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return noChange(project, [locked]);
  if (!Number.isFinite(op.at)) return noChange(project, ['split_clip: split time must be a number']);

  const at = roundTime(op.at);
  const localTime = roundTime(at - clip.start);
  if (localTime < MIN_CLIP_DURATION - EPSILON || clip.duration - localTime < MIN_CLIP_DURATION - EPSILON) {
    return noChange(project, [
      `split_clip: ${localTime.toFixed(3)}s is too close to the clip boundary to split`,
    ]);
  }

  const { left, right } = splitClipData(clip, localTime);
  const index = clipIndexById(project, clip.id);
  let nextProject = replaceClipInProject(project, left);
  nextProject = insertClipAt(nextProject, right, index + 1);
  const result = changed(
    nextProject,
    [
      { type: 'restoreClip', clip, index },
      { type: 'deleteClip', clipId: right.id },
    ],
    [],
  );
  result.createdClipIds.push(right.id);
  return result;
}

function applySetTransition(project: Project, op: Extract<EditOp, { op: 'set_transition' }>): ApplyResult {
  const warnings: string[] = [];
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`set_transition: clip "${op.clipId}" not found`]);
  if (op.edge !== 'in' && op.edge !== 'out') return noChange(project, ['set_transition: edge must be in/out']);
  if (op.transition === null) {
    const next = {
      ...clip,
      transitionIn: op.edge === 'in' ? null : clip.transitionIn,
      transitionOut: op.edge === 'out' ? null : clip.transitionOut,
    };
    return deepEqual(next, clip) ? noChange(project, warnings) : changed(replaceClipInProject(project, next), [
      { type: 'restoreClip', clip, index: clipIndexById(project, clip.id) },
    ]);
  }
  const clamped = clampTransition(clip.duration, op.transition);
  if (!clamped) {
    warnings.push('set_transition: duration does not fit the clip; transition removed');
  }
  const next = {
    ...clip,
    transitionIn: op.edge === 'in' ? clamped : clip.transitionIn,
    transitionOut: op.edge === 'out' ? clamped : clip.transitionOut,
  };
  if (deepEqual(next, clip)) return noChange(project, warnings);
  return changed(replaceClipInProject(project, next), [
    { type: 'restoreClip', clip, index: clipIndexById(project, clip.id) },
  ], warnings);
}

function applyAddMotion(project: Project, op: Extract<EditOp, { op: 'add_motion' }>): ApplyResult {
  const warnings: string[] = [];
  if (!Number.isFinite(op.start) || !Number.isFinite(op.duration) || op.duration <= 0) {
    return noChange(project, ['add_motion rejected: start/duration must be positive numbers']);
  }
  if (typeof op.templateId !== 'string' || op.templateId.length === 0) {
    return noChange(project, ['add_motion rejected: templateId is required']);
  }
  const resolution = resolveTrackForKind(project, op.trackId, 'motion', 'overlay');
  warnings.push(...resolution.warnings);
  if (!resolution.trackId) return noChange(project, warnings);
  if (resolution.createdTrack) project = appendTrack(project, resolution.createdTrack);

  const motionInstance = normaliseMotion({
    templateId: op.templateId,
    params: op.params ?? {},
    in: 'easeOut',
    out: 'easeIn',
  });
  if (!motionInstance) return noChange(project, [...warnings, 'add_motion rejected: invalid template']);
  if (!resolution.trackId) return noChange(project, warnings);

  const duration = clampClipDuration(op.duration);
  const start = findFreeStart(project, resolution.trackId, op.start, duration);
  if (Math.abs(start - op.start) > EPSILON) warnings.push(`motion moved to ${start.toFixed(2)}s to fit the track`);
  const clip = normaliseClip(
    createClip({
      trackId: resolution.trackId,
      kind: 'motion',
      start,
      duration,
      motion: motionInstance,
      label: op.templateId,
    }),
  );
  const nextProject = appendClip(project, clip);
  const result = changed(nextProject, [{ type: 'deleteClip', clipId: clip.id }], warnings);
  result.createdClipIds.push(clip.id);
  if (resolution.createdTrack) result.createdTrackIds.push(resolution.createdTrack.id);
  return result;
}

function applyAddCaptions(project: Project, op: Extract<EditOp, { op: 'add_captions' }>): ApplyResult {
  const warnings: string[] = [];
  const cues = normaliseCues(op.cues);
  if (cues.length === 0) return noChange(project, ['add_captions: no usable cues']);
  let workProject = project;

  // Captions need a caption track; create one when the project has none.
  let captionTrack = project.tracks.find((track) => track.kind === 'caption');
  const createdTrack = !captionTrack ? createTrack('caption') : undefined;
  if (createdTrack) {
    workProject = appendTrack(workProject, createdTrack);
    captionTrack = createdTrack;
    warnings.push('add_captions: no caption track found; created one');
  }
  if (!captionTrack) return noChange(project, warnings);
  if (captionTrack.locked) return noChange(project, [...warnings, `caption track is locked`]);

  const start = roundTime(cues[0].start);
  const end = roundTime(cues.reduce((max, cue) => Math.max(max, cue.end), 0));
  const duration = clampClipDuration(Math.max(MIN_CLIP_DURATION, end - start));
  const style = normaliseCaptionStyle(op.style, DEFAULT_CAPTION_STYLE);
  const patches: InversePatch[] = createdTrack ? [{ type: 'deleteTrack', trackId: createdTrack.id }] : [];

  // Replace caption clips that overlap the new cue span; captions are one story.
  const overlapping = clipsOnTrack(workProject, captionTrack.id).filter(
    (clip) => clip.kind === 'caption' && clip.start < end + EPSILON && clipEnd(clip) > start - EPSILON,
  );
  const indexById = new Map(workProject.clips.map((clip, index) => [clip.id, index]));
  const reusable = overlapping.length === 1 ? overlapping[0] : undefined;
  if (reusable) {
    const originalIndex = indexById.get(reusable.id) ?? 0;
    patches.push({ type: 'restoreClip', clip: reusable, index: originalIndex });
    const updated = normaliseClip({ ...reusable, start, duration, caption: { cues, style } });
    workProject = replaceClipInProject(workProject, updated);
    return changed(workProject, patches, warnings);
  }

  for (const clip of overlapping) {
    patches.push({ type: 'restoreClip', clip, index: indexById.get(clip.id) ?? 0 });
    workProject = withoutClip(workProject, clip.id);
  }

  const freeStart = findFreeStart(workProject, captionTrack.id, start, duration);
  if (Math.abs(freeStart - start) > EPSILON) warnings.push(`captions moved to ${freeStart.toFixed(2)}s to fit the track`);
  const clip = normaliseClip(
    createClip({
      trackId: captionTrack.id,
      kind: 'caption',
      start: freeStart,
      duration,
      label: 'Captions',
      caption: { cues, style },
    }),
  );
  const nextProject = appendClip(workProject, clip);
  patches.push({ type: 'deleteClip', clipId: clip.id });
  const result = changed(nextProject, patches, warnings);
  result.createdClipIds.push(clip.id);
  if (createdTrack) result.createdTrackIds.push(createdTrack.id);
  return result;
}

function applySetAudio(project: Project, op: Extract<EditOp, { op: 'set_audio' }>): ApplyResult {
  const warnings: string[] = [];
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`set_audio: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return noChange(project, [locked]);
  const next = { ...clip };
  let touched = false;
  if (op.volume !== undefined && Number.isFinite(op.volume)) {
    next.volume = clamp01(op.volume);
    touched = true;
  }
  if (op.muted !== undefined) {
    next.muted = Boolean(op.muted);
    touched = true;
  }
  if (!touched) return noChange(project, ['set_audio: nothing to change']);
  if (deepEqual(next, clip)) return noChange(project, warnings);
  return changed(replaceClipInProject(project, next), [
    { type: 'restoreClip', clip, index: clipIndexById(project, clip.id) },
  ], warnings);
}

function applyApplyStyle(project: Project, op: Extract<EditOp, { op: 'apply_style' }>): ApplyResult {
  if (typeof op.styleId !== 'string' || op.styleId.length === 0) {
    return noChange(project, ['apply_style: styleId is required']);
  }
  const meta: Record<string, unknown> = {
    ...(project.meta ?? {}),
    appliedStyle: { styleId: op.styleId, options: { ...(op.options ?? {}) } },
  };
  return changed({ ...project, meta }, [{ type: 'restoreMeta', meta: project.meta }]);
}

function applyAddTrack(project: Project, op: Extract<EditOp, { op: 'add_track' }>): ApplyResult {
  const kinds: TrackKind[] = ['video', 'overlay', 'audio', 'caption', 'text'];
  if (!kinds.includes(op.kind)) return noChange(project, [`add_track: unknown track kind "${String(op.kind)}"`]);
  const track = createTrack(op.kind, op.name ? { name: op.name } : {});
  const nextProject = appendTrack(project, track);
  const result = changed(nextProject, [{ type: 'deleteTrack', trackId: track.id }], []);
  result.createdTrackIds.push(track.id);
  return result;
}

function applySetProjectSettings(
  project: Project,
  op: Extract<EditOp, { op: 'set_project_settings' }>,
): ApplyResult {
  if (!op.settings || typeof op.settings !== 'object') {
    return noChange(project, ['set_project_settings: settings object is required']);
  }
  const settings = normaliseSettings({ ...project.settings, ...op.settings });
  if (deepEqual(settings, project.settings)) return noChange(project, []);
  return changed({ ...project, settings }, [{ type: 'restoreSettings', settings: project.settings }]);
}

// ---------------------------------------------------------------------------
// public command entry points
// ---------------------------------------------------------------------------

/** Apply one EditOp immutably, returning the inverse patches needed to undo it. */
export function applyEditOp(project: Project, op: EditOp): ApplyResult {
  if (!op || typeof op !== 'object') return noChange(project, ['malformed edit operation']);
  switch (op.op) {
    case 'add_clip':
      return applyAddClip(project, op);
    case 'update_clip':
      return applyUpdateClip(project, op);
    case 'remove_clip':
      return applyRemoveClip(project, op);
    case 'move_clip':
      return applyMoveClip(project, op);
    case 'split_clip':
      return applySplitClip(project, op);
    case 'set_transition':
      return applySetTransition(project, op);
    case 'add_motion':
      return applyAddMotion(project, op);
    case 'add_captions':
      return applyAddCaptions(project, op);
    case 'set_audio':
      return applySetAudio(project, op);
    case 'apply_style':
      return applyApplyStyle(project, op);
    case 'add_track':
      return applyAddTrack(project, op);
    case 'set_project_settings':
      return applySetProjectSettings(project, op);
    default:
      return noChange(project, [`unsupported edit operation "${String((op as EditOp).op)}"`]);
  }
}

/** Revert the patches produced by `applyEditOp`, in reverse order. */
export function revertPatches(project: Project, patches: InversePatch[]): Project {
  let next = project;
  for (let index = patches.length - 1; index >= 0; index -= 1) {
    next = revertPatch(next, patches[index]);
  }
  return next;
}

function revertPatch(project: Project, patch: InversePatch): Project {
  switch (patch.type) {
    case 'deleteClip':
      return withoutClip(project, patch.clipId);
    case 'restoreClip':
      return restoreClipAt(project, deepClone(patch.clip), patch.index);
    case 'deleteTrack':
      return withoutTrack(project, patch.trackId);
    case 'restoreTrack':
      return restoreTrackAt(project, deepClone(patch.track), patch.index);
    case 'restoreSettings':
      return { ...project, settings: deepClone(patch.settings) };
    case 'restoreMeta':
      return { ...project, meta: patch.meta !== undefined ? deepClone(patch.meta) : undefined };
  }
}

/** Revert a single op result on top of the project it produced. */
export function revertApplyResult(project: Project, result: ApplyResult): Project {
  return revertPatches(project, result.patches);
}

/**
 * Apply a list of ops as one transaction. If an op throws, every applied op is
 * rolled back and the original project is returned — AI plans are atomic.
 */
export function applyTransaction(project: Project, ops: EditOp[]): TransactionOutcome {
  let working = project;
  const patches: InversePatch[] = [];
  const warnings: string[] = [];
  const createdClipIds: string[] = [];
  const createdTrackIds: string[] = [];
  const appliedOps: EditOp[] = [];

  for (const op of ops) {
    try {
      const result = applyEditOp(working, op);
      working = result.project;
      patches.push(...result.patches);
      warnings.push(...result.warnings);
      createdClipIds.push(...result.createdClipIds);
      createdTrackIds.push(...result.createdTrackIds);
      if (result.changed) appliedOps.push(op);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Roll back everything applied so far so the caller never sees half a plan.
      const rolledBack = revertPatches(working, patches);
      return {
        project,
        changed: false,
        patches: [],
        warnings: [...warnings, `transaction rolled back: ${message}`],
        createdClipIds: [],
        createdTrackIds: [],
        appliedOps: [],
      };
    }
  }

  const didChange = !deepEqual(working, project);
  return {
    project: didChange ? working : project,
    changed: didChange,
    patches: didChange ? patches : [],
    warnings,
    createdClipIds: didChange ? createdClipIds : [],
    createdTrackIds: didChange ? createdTrackIds : [],
    appliedOps: didChange ? appliedOps : [],
  };
}

// ---------------------------------------------------------------------------
// non-EditOp mutations used by store actions (undo handled by store snapshots)
// ---------------------------------------------------------------------------

/** Remove a track and every clip that lives on it. */
export function removeTrackCascade(project: Project, trackId: string): Project {
  return withoutTrack(project, trackId);
}

/** Update track flags (name, mute, hide, lock, height). */
export function updateTrackInProject(project: Project, trackId: string, patch: Partial<Track>): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => {
      if (track.id !== trackId) return track;
      const next: Track = { ...track };
      if (typeof patch.name === 'string' && patch.name.length > 0) next.name = patch.name;
      if (patch.muted !== undefined) next.muted = Boolean(patch.muted);
      if (patch.hidden !== undefined) next.hidden = Boolean(patch.hidden);
      if (patch.locked !== undefined) next.locked = Boolean(patch.locked);
      if (patch.height !== undefined && Number.isFinite(patch.height)) next.height = clamp(patch.height, 20, 400);
      return next;
    }),
  };
}

/** Duplicate a clip, placing the copy in the first free slot after it. */
export function duplicateClipInProject(
  project: Project,
  clipId: string,
): { project: Project; clip: Clip } | null {
  const source = clipById(project, clipId);
  if (!source) return null;
  const track = trackById(project, source.trackId);
  if (track?.locked) return null;
  const copy: Clip = normaliseClip({
    ...deepClone(source),
    id: makeClipId(),
    start: findFreeStart(project, source.trackId, clipEnd(source), source.duration),
    label: source.label,
  });
  return { project: appendClip(project, copy), clip: copy };
}

/** Add media assets to the bin (deduplicated by id). */
export function addMediaToProject(project: Project, assets: MediaAsset[]): Project {
  const existing = new Set(project.media.map((asset) => asset.id));
  const incoming = assets.filter((asset) => asset && typeof asset.id === 'string' && !existing.has(asset.id));
  if (incoming.length === 0) return project;
  return { ...project, media: [...project.media, ...incoming.map((asset) => deepClone(asset))] };
}

/** Remove a media asset and every clip using it (the timeline must stay valid). */
export function removeMediaFromProject(
  project: Project,
  mediaId: string,
): { project: Project; removedClipIds: string[] } {
  const removedClipIds = project.clips.filter((clip) => clip.mediaId === mediaId).map((clip) => clip.id);
  return {
    project: {
      ...project,
      media: project.media.filter((asset) => asset.id !== mediaId),
      clips: project.clips.filter((clip) => clip.mediaId !== mediaId),
    },
    removedClipIds,
  };
}

/** Rename the project. */
export function renameProjectInProject(project: Project, name: string): Project {
  const clean = name.trim() || 'Untitled';
  return clean === project.name ? project : { ...project, name: clean };
}

/** Replace the marker list (markers are simple and app-level for M2). */
export function setMarkersInProject(project: Project, markers: Project['markers']): Project {
  return { ...project, markers: deepClone(markers) };
}
