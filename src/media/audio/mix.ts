/**
 * Audio mix maths for preview and export. Pure functions of (clip, time) —
 * shared by the WebAudio engine, the OfflineAudioContext mix and unit tests.
 */
import type { Clip, Project, Track } from '../../core/types';

/** The clip properties the mixer cares about (structural, keeps tests small). */
export interface AudioClipTiming {
  start: number;
  duration: number;
  in: number;
  speed: number;
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
}

/** local clip time (seconds from clip start) for a timeline time; may be outside [0,duration]. */
export function clipLocalTime(clip: Pick<Clip, 'start' | 'duration'>, timelineTime: number): number {
  return timelineTime - clip.start;
}

/** True when the clip contributes audio at this timeline time. */
export function clipIsAudibleAt(clip: AudioClipTiming, timelineTime: number): boolean {
  if (clip.muted) return false;
  if (clip.duration <= 0) return false;
  return timelineTime >= clip.start && timelineTime < clip.start + clip.duration;
}

/**
 * Fade envelope at a local clip time: 0 at the edges, 1 in the middle, with
 * linear fade-in / fade-out. Fades that overlap simply multiply.
 */
export function fadeEnvelope(localTime: number, duration: number, fadeIn: number, fadeOut: number): number {
  if (duration <= 0) return 0;
  if (localTime < 0 || localTime > duration) return 0;
  const fadeInPart = fadeIn > 0 ? Math.min(1, localTime / fadeIn) : 1;
  const fadeOutPart = fadeOut > 0 ? Math.min(1, (duration - localTime) / fadeOut) : 1;
  return clamp01(fadeInPart * fadeOutPart);
}

/** Gain for a clip at a timeline time (0 outside the clip, honours mute/volume/fades). */
export function clipGainAt(clip: AudioClipTiming, timelineTime: number): number {
  if (!clipIsAudibleAt(clip, timelineTime)) return 0;
  const localTime = clipLocalTime(clip, timelineTime);
  return clamp01(clip.volume) * fadeEnvelope(localTime, clip.duration, clip.fadeIn, clip.fadeOut);
}

/** Source-media time for a timeline time, taking the clip in-point and speed into account. */
export function sourceTimeFor(clip: Pick<AudioClipTiming, 'start' | 'in' | 'speed'>, timelineTime: number): number {
  const localTime = timelineTime - clip.start;
  return clip.in + Math.max(0, localTime) * (clip.speed > 0 ? clip.speed : 1);
}

/** How much source audio a clip consumes, in seconds of source media. */
export function sourceDurationFor(clip: Pick<AudioClipTiming, 'duration' | 'speed'>): number {
  return Math.max(0, clip.duration) * (clip.speed > 0 ? clip.speed : 1);
}

export interface ScheduledAudioSegment {
  /** timeline time at which playback should begin, seconds */
  when: number;
  /** offset into the decoded audio buffer, seconds */
  offset: number;
  /** how long the segment plays, timeline seconds (before speed) */
  duration: number;
  /** playback rate for the source node */
  playbackRate: number;
  /** linear gain envelope points: [time relative to segment start, gain] */
  gainPoints: Array<[number, number]>;
}

/**
 * Turn a clip into a WebAudio schedule starting at `fromTime`.
 *
 * The gain envelope is expressed in segment-local time with the clip's fade
 * curve baked in, so preview and offline render schedule identical gain ramps.
 * Returns null when the clip is silent or entirely in the past.
 */
export function scheduleClip(
  clip: AudioClipTiming,
  fromTime: number,
  trackMuted = false,
): ScheduledAudioSegment | null {
  if (clip.muted || trackMuted || clip.duration <= 0 || clip.volume <= 0) return null;

  const clipEnd = clip.start + clip.duration;
  // Nothing to play when the clip ends before the requested start.
  if (clipEnd <= fromTime) return null;
  if (clip.volume <= 0) return null;

  const segmentStart = Math.max(clip.start, fromTime);
  const timelineDuration = clipEnd - segmentStart;
  if (timelineDuration <= 0) return null;

  const localStart = segmentStart - clip.start;
  const playbackRate = clip.speed > 0 ? clip.speed : 1;
  const offset = clip.in + localStart * playbackRate;
  const duration = timelineDuration;

  const volume = clamp01(clip.volume);
  const gainPoints: Array<[number, number]> = [];
  // Sample the envelope at the segment edges plus every fade boundary. This is exact
  // for linear fades and cheap for everything else.
  const boundaries = new Set<number>([0, duration]);
  const fadeInEnd = clip.fadeIn > 0 ? clip.fadeIn - localStart : 0;
  if (fadeInEnd > 0 && fadeInEnd < duration) boundaries.add(fadeInEnd);
  const fadeOutStart = clip.duration - clip.fadeOut - localStart;
  if (fadeOutStart > 0 && fadeOutStart < duration) boundaries.add(fadeOutStart);
  const sorted = [...boundaries].sort((a, b) => a - b);
  for (const time of sorted) {
    const localTime = localStart + time;
    const gain = volume * fadeEnvelope(localTime, clip.duration, clip.fadeIn, clip.fadeOut);
    gainPoints.push([time, gain]);
  }

  return { when: segmentStart, offset, duration, playbackRate, gainPoints };
}

/** Does a project have any audio at all (clip whose media could carry audio)? */
export function projectHasAudibleAudio(project: Project, fromTime = 0, toTime = Number.POSITIVE_INFINITY): boolean {
  const tracks = new Map(project.tracks.map((track) => [track.id, track]));
  for (const clip of project.clips) {
    if (clip.muted || clip.volume <= 0) continue;
    if (clip.duration <= 0) continue;
    if (clip.start + clip.duration <= fromTime) continue;
    if (clip.start >= toTime) continue;
    const track = tracks.get(clip.trackId);
    if (track && track.muted) continue;
    // video/audio clips carry audio; text/shape/motion/caption do not.
    if (clip.kind === 'audio' || clip.kind === 'video') return true;
  }
  return false;
}

/** Audio clips that need a decoded buffer, grouped by media id. */
export function audibleMediaIds(project: Project): string[] {
  const ids = new Set<string>();
  for (const clip of project.clips) {
    if (!clip.mediaId) continue;
    if (clip.muted) continue;
    if (clip.kind !== 'audio' && clip.kind !== 'video') continue;
    ids.add(clip.mediaId);
  }
  return [...ids];
}

/** Tracks that should not contribute audio. */
export function audioTrackMuted(track: Track | undefined): boolean {
  return track?.muted ?? false;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}
