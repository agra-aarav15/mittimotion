/**
 * The mixer: turn a Project into a single WebAudio graph description.
 *
 * ── CONTRACT ─────────────────────────────────────────────────────────────────
 * 1. `mixProjectAudio(project, options)` is a pure function of (project, sample
 *    rate, duration, channels, decoded audio). Same inputs -> deep-equal plan,
 *    byte for byte. It never reads the wall clock, `Date.now`, Math.random or the
 *    AudioContext clock.
 * 2. The plan is the ONLY description of the mix. Preview (AudioContext) and
 *    export (OfflineAudioContext) both hand the same plan to `buildMixGraph`, so
 *    what you hear is what you mux. Neither caller re-derives a gain, a pan or a
 *    filter on its own.
 * 3. Ducking is real sidechain behaviour: the speech envelope is measured from
 *    the actual voiceover audio buffers (or from caption-cue spans, which are
 *    timeline data, not a timer) and the duck gain is scheduled from that
 *    measurement. No synthetic clocks and no fake timers.
 * 4. Missing decoded audio is reported in `plan.warnings` and the affected
 *    segments are dropped; the rest of the mix is unaffected.
 * 5. `duration` is the authoritative timeline length. Every schedule is cut to
 *    it, so a longer offline render simply appends silence.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import type { Clip, MediaAsset, Project, Track, TrackAudio } from '../../core/types';
import { resolveTrackAudio } from '../../core/types';
import {
  buildDuckCurve,
  combineEnvelopes,
  envelopeFromClipAudio,
  envelopeFromSpan,
  eqBandSpecs,
  frameCountFor,
  masterLimiterSpec,
  clamp01,
  type CompressorSpec,
  type EnvelopeFrame,
  type EnvelopeOptions,
  type EqBandSpec,
} from './compute';
import { scheduleClip, type ScheduledAudioSegment } from './mix';

/** Clip labels that mark a clip as a speech source for the ducking sidechain. */
const VOICE_LABEL_PATTERN = /voice[\s-]?over|voice[\s-]?track|\bvo\b/i;

export interface MixSegment extends ScheduledAudioSegment {
  /** source-media time to start reading at, seconds */
  offset: number;
  /** source node playback rate */
  playbackRate: number;
  /** output gain envelope: [seconds relative to `when`, linear gain] */
  gainPoints: Array<[number, number]>;
}

export interface MixClipPlan {
  clipId: string;
  mediaId: string;
  /** true when this clip is one of the ducking sidechain's speech sources */
  voice: boolean;
  segment: MixSegment;
}

export interface MixTrackAudioPlan {
  volume: number;
  pan: number;
  duck: boolean;
  duckAmount: number;
  duckRelease: number;
  denoise: number;
  /** the three EQ bands in signal order (inactive bands included, flagged by gainDb = 0) */
  eq: EqBandSpec[];
}

export interface MixTrackPlan {
  trackId: string;
  kind: Track['kind'];
  name: string;
  audio: MixTrackAudioPlan;
  clips: MixClipPlan[];
  /** duck automation for the track gain node: [timeline seconds, linear gain] */
  duckCurve: Array<[number, number]>;
}

export interface MixPlan {
  /** requested timeline length in seconds (every schedule is cut to it) */
  duration: number;
  /** output sample rate the plan was built for */
  sampleRate: number;
  /** output channel count the plan was built for */
  channels: number;
  masterLimiter: CompressorSpec;
  tracks: MixTrackPlan[];
  /** human-readable reasons parts of the mix were skipped */
  warnings: string[];
}

export interface MixAudioOptions {
  sampleRate: number;
  /** timeline length to plan for, seconds */
  duration: number;
  /** output channels; panning needs 2 (default 2) */
  channels?: number;
  /**
   * Decoded-audio loader. Called once per distinct audible media id, in sorted
   * order, so the plan is identical no matter which buffers resolve first.
   */
  bufferFor: (asset: MediaAsset) => Promise<AudioBuffer | null>;
  /** envelope/vad tuning, primarily a test seam */
  envelope?: EnvelopeOptions;
  /**
   * Pre-computed speech envelope. When omitted the envelope is measured from the
   * decoded voiceover buffers and caption-cue spans. Supplying one is how tests
   * drive the duck path with a synthetic speech signal.
   */
  speechEnvelope?: EnvelopeFrame[];
}

/** True when a clip should feed the ducking sidechain (label or caption cues). */
export function isVoiceClip(clip: Clip, track: Track | undefined): boolean {
  if (VOICE_LABEL_PATTERN.test(clip.label ?? '')) return true;
  if (track?.kind === 'caption' || track?.kind === 'text') return true;
  return false;
}

/** The ducking sidechain's speech signal for a project, as sampler input. */
export function collectVoiceSources(project: Project): Array<{ clip: Clip; track: Track | undefined }> {
  const tracks = new Map(project.tracks.map((track) => [track.id, track]));
  return project.clips
    .filter((clip) => isVoiceClip(clip, tracks.get(clip.trackId)))
    .map((clip) => ({ clip, track: tracks.get(clip.trackId) }));
}

function clipToTiming(clip: Clip) {
  return {
    start: clip.start,
    duration: clip.duration,
    in: clip.in,
    speed: clip.speed,
    volume: clip.volume,
    muted: clip.muted,
    fadeIn: clip.fadeIn,
    fadeOut: clip.fadeOut,
  };
}

/**
 * Build the mix plan shared by preview and offline export.
 *
 * See the file header for the full contract.
 */
export async function mixProjectAudio(project: Project, options: MixAudioOptions): Promise<MixPlan> {
  const channels = Math.max(1, options.channels ?? 2);
  const duration = Math.max(0, options.duration);
  const hop = options.envelope?.hopSeconds ?? 0.01;
  const warnings: string[] = [];
  const byId = new Map(project.media.map((asset) => [asset.id, asset]));

  // ---- 1. decode, deterministically -------------------------------------
  const wanted = new Set<string>();
  const consider = (clip: Clip) => {
    if (clip.mediaId && byId.has(clip.mediaId)) wanted.add(clip.mediaId);
  };
  for (const { clip } of collectVoiceSources(project)) consider(clip);
  for (const clip of project.clips) {
    if (clip.kind === 'audio' || clip.kind === 'video') consider(clip);
  }

  const decoded = new Map<string, AudioBuffer>();
  for (const mediaId of [...wanted].sort()) {
    const asset = byId.get(mediaId)!;
    let buffer: AudioBuffer | null = null;
    try {
      buffer = await options.bufferFor(asset);
    } catch {
      buffer = null;
    }
    if (buffer && buffer.duration > 0) decoded.set(mediaId, buffer);
    else warnings.push(`No decoded audio for "${asset.name}" (${mediaId})`);
  }

  // ---- 2. speech envelope (the sidechain's input signal) ----------------
  let envelope = options.speechEnvelope;
  if (!envelope) {
    const sources: EnvelopeFrame[][] = [];
    for (const { clip } of collectVoiceSources(project)) {
      // Caption/text clips have no audio of their own; their cue spans are the
      // speech signal. Voiceover audio uses the decoded samples.
      for (const span of captionCueSpans(clip)) {
        sources.push(envelopeFromSpan(span.start, span.end, duration, options.envelope));
      }
      const buffer = clip.mediaId ? decoded.get(clip.mediaId) : undefined;
      if (buffer && (clip.kind === 'audio' || clip.kind === 'video')) {
        sources.push(envelopeFromClipAudio(buffer, clip, options.envelope));
      }
    }
    envelope = combineEnvelopes(sources, duration, options.envelope);
  }
  const envelopeFrames = envelope.length;

  // ---- 3. per-track chain settings + duck automation -------------------
  const trackPlans = new Map<string, MixTrackPlan>();
  for (const track of project.tracks) {
    const audio: TrackAudio = resolveTrackAudio(track.audio);
    const duckActive = audio.duck && clamp01(audio.duckAmount) > 0 && envelopeFrames > 0;
    trackPlans.set(track.id, {
      trackId: track.id,
      kind: track.kind,
      name: track.name,
      audio: {
        volume: Number.isFinite(audio.volume) ? Math.max(0, audio.volume) : 1,
        pan: Number.isFinite(audio.pan) ? Math.min(1, Math.max(-1, audio.pan)) : 0,
        duck: audio.duck,
        duckAmount: clamp01(audio.duckAmount),
        duckRelease: Math.max(0, audio.duckRelease),
        denoise: clamp01(audio.denoise),
        eq: eqBandSpecs(audio),
      },
      clips: [],
      duckCurve: duckActive
        ? buildDuckCurve(envelope, {
            amount: audio.duckAmount,
            release: audio.duckRelease,
            hopSeconds: hop,
          })
        : [],
    });
  }

  // ---- 4. clip schedules ------------------------------------------------
  for (const clip of project.clips) {
    if (clip.kind !== 'audio' && clip.kind !== 'video') continue;
    const track = trackPlans.get(clip.trackId);
    if (!track || track.kind === 'caption' || track.kind === 'text') continue;
    const trackMuted = project.tracks.find((item) => item.id === clip.trackId)?.muted ?? false;
    const segment = scheduleClip(clipToTiming(clip), 0, trackMuted);
    if (!segment) continue;
    if (!clip.mediaId) {
      warnings.push(`Clip ${clip.id} has no media`);
      continue;
    }
    if (!decoded.has(clip.mediaId)) continue; // already warned above
    track.clips.push({
      clipId: clip.id,
      mediaId: clip.mediaId,
      voice: isVoiceClip(clip, project.tracks.find((item) => item.id === clip.trackId)),
      segment,
    });
  }

  // ---- 5. assemble, in a stable order ----------------------------------
  const tracks = [...trackPlans.values()].filter((track) => track.clips.length > 0);
  return {
    duration,
    sampleRate: options.sampleRate,
    channels,
    masterLimiter: masterLimiterSpec(),
    tracks,
    warnings,
  };
}

/** Caption cue spans for a clip, or its plain timeline span when it has none. */
function captionCueSpans(clip: Clip): Array<{ start: number; end: number }> {
  const cues = clip.caption?.cues;
  if (cues && cues.length > 0) return cues.map((cue) => ({ start: cue.start, end: cue.end }));
  return [{ start: clip.start, end: clip.start + clip.duration }];
}
