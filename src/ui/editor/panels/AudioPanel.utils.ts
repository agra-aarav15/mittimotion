/**
 * Pure helpers for the Audio panel: gain maths, project lookups, mixer row specs
 * and marker lists. No DOM, no store, no React — unit tested in
 * __tests__/audioPanel.test.ts and __tests__/audioPanel.utils.test.ts.
 *
 * Only committed core modules are imported. The EQ curve is implemented against
 * the TrackAudio contract in core/types.ts so the panel does not depend on an
 * audio-graph module that is still being written elsewhere in the tree.
 */
import { clamp, clamp01 } from '@/core/util';
import type { Clip, MediaAsset, Project, TrackAudio } from '@/core/types';
import type { MarkerDraft, MarkerLike, MixRow, MixerDraft } from './AudioPanel.types';

/** The audio-bearing rows of an asset library: audio files, plus video with sound. */
export function audioAssetsOf(project: Project): MediaAsset[] {
  return project.media.filter(
    (asset) => asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio),
  );
}

/** Human label for an audio clip: its own label, else the source asset's name. */
export function clipLabel(clip: Clip, project: Project): string {
  if (clip.label) return clip.label;
  const asset = project.media.find((item) => item.id === clip.mediaId);
  return asset ? `${asset.name} clip` : clip.id;
}

/** Track ids that carry audio: audio tracks, or any track holding an audio clip. */
export function audioTrackIds(project: Project): string[] {
  return project.tracks
    .filter(
      (track) =>
        track.kind === 'audio' ||
        project.clips.some((clip) => clip.trackId === track.id && clip.kind === 'audio'),
    )
    .map((track) => track.id);
}

/** Non-muted audio clip gains on one track, in clip order. */
export function clipVolumesOnTrack(project: Project, trackId: string): number[] {
  return project.clips
    .filter((clip) => clip.trackId === trackId && clip.kind === 'audio' && !clip.muted)
    .map((clip) => clip.volume);
}

/**
 * The track a voiceover should duck. The project's audio track wins; otherwise
 * the track carrying the most audio clips.
 */
export function duckTargetTrackId(project: Project): string | null {
  const audioTrack = project.tracks.find((track) => track.kind === 'audio');
  if (audioTrack) return audioTrack.id;
  const counts = new Map<string, number>();
  for (const clip of project.clips) {
    if (clip.kind !== 'audio') continue;
    counts.set(clip.trackId, (counts.get(clip.trackId) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [trackId, count] of counts) {
    if (count > bestCount) {
      best = trackId;
      bestCount = count;
    }
  }
  return best;
}

/** Which clip the Beats section analyses: the picked one, else the first. */
export function pickBeatClip(clips: Clip[], pickedId: string | null): Clip | null {
  if (pickedId) {
    const picked = clips.find((clip) => clip.id === pickedId);
    if (picked) return picked;
  }
  return clips[0] ?? null;
}

/** Clamp to -1..1 for bipolar controls (pan, EQ). */
export function clampBipolar(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < -1 ? -1 : value > 1 ? 1 : value;
}

/** Round to 3 decimals, the precision the marker list is stored at. */
export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Linear gain to a fader readout. */
export function formatGainDb(gain: number): string {
  if (!(gain > 0)) return '-inf dB';
  return `${(20 * Math.log10(gain)).toFixed(1)} dB`;
}

/** Pan readout: C for centre, L/R with the amount. */
export function formatPan(pan: number): string {
  const value = clampBipolar(pan);
  if (Math.abs(value) < 0.005) return 'C';
  return `${value < 0 ? 'L' : 'R'}${Math.abs(value).toFixed(2)}`;
}

export function formatPct(value: number): string {
  return `${Math.round(clamp01(value) * 100)}%`;
}

/**
 * Map a -1..1 EQ amount onto the dB readout: +6 dB fully boosted, -24 dB fully
 * cut (cuts deeper than boosts, the usual mixing instinct). This is the curve
 * the TrackAudio.eq* contract expects of the audio graph.
 */
export function eqGainDb(amount: number): number {
  const value = clampBipolar(amount);
  return value >= 0 ? value * 6 : value * 24;
}

const EQ_DB = (amount: number) => `${eqGainDb(amount).toFixed(1)} dB`;

/** The eight faders of a channel strip, in signal order. */
export const MIX_ROWS: readonly MixRow[] = [
  { key: 'volume', label: 'Volume', min: 0, max: 2, step: 0.01, readout: (a) => formatGainDb(a.volume) },
  { key: 'pan', label: 'Pan', min: -1, max: 1, step: 0.01, readout: (a) => formatPan(a.pan) },
  {
    key: 'duckAmount',
    label: 'Duck amount',
    min: 0,
    max: 1,
    step: 0.01,
    needsDuck: true,
    readout: (a) => formatPct(a.duckAmount),
  },
  {
    key: 'duckRelease',
    label: 'Duck release',
    min: 0,
    max: 2,
    step: 0.01,
    needsDuck: true,
    readout: (a) => `${a.duckRelease.toFixed(2)} s`,
  },
  { key: 'eqLow', label: 'EQ low', min: -1, max: 1, step: 0.01, readout: (a) => EQ_DB(a.eqLow) },
  { key: 'eqMid', label: 'EQ mid', min: -1, max: 1, step: 0.01, readout: (a) => EQ_DB(a.eqMid) },
  { key: 'eqHigh', label: 'EQ high', min: -1, max: 1, step: 0.01, readout: (a) => EQ_DB(a.eqHigh) },
  { key: 'denoise', label: 'Denoise', min: 0, max: 1, step: 0.01, readout: (a) => formatPct(a.denoise) },
];

/** Combine independent linear gains. An empty chain is unity, not silence. */
export function mixGain(gains: number[]): number {
  return gains.reduce((total, gain) => total * gain, 1);
}

/**
 * Static level for one channel strip: sum of clip gains x track volume, pulled
 * down by the duck amount while ducking is on. Track volume uses the full 0..2
 * fader range from TrackAudio; clip volumes are 0..1 each. This is a state
 * readout, not live metering.
 */
export function meterLevel(clipVolumes: number[], draft: MixerDraft): number {
  const track = clamp(draft.volume ?? 1, 0, 2);
  const duck = draft.duck ? 1 - clamp01(draft.duckAmount ?? 0) : 1;
  return clamp(mixGain(clipVolumes.map(clamp01)) * track * duck, 0, 2);
}

/** Segmented meter lit fraction: quiet detail stays visible, loud stays honest. */
export function styleForLoudness(level: number): number {
  const value = clamp01(level);
  return value <= 0 ? 0 : Math.min(1, 0.08 + value * 0.92);
}

/** Segments in a channel meter. */
export const METER_SEGMENTS = 12;

/** How many meter segments a level lights: a whole number in 0..METER_SEGMENTS. */
export function meterSegmentCount(level: number): number {
  return Math.round(styleForLoudness(level) * METER_SEGMENTS);
}

/** Beat times to marker drafts, skipping any closer than `minGapSeconds`. */
export function beatMarkers(beats: number[], minGapSeconds = 0.08, indexOffset = 0): MarkerDraft[] {
  const gap = Math.max(0, minGapSeconds);
  const out: MarkerDraft[] = [];
  let last = -Infinity;
  for (const raw of beats) {
    if (!Number.isFinite(raw) || raw < 0) continue;
    const time = round3(raw);
    if (time - last < gap) continue;
    out.push({ time, label: `Beat ${indexOffset + out.length + 1} · ${time.toFixed(2)}s` });
    last = time;
  }
  return out;
}

/**
 * Merge marker drafts into an existing list.
 *  - `append` keeps existing markers, drops drafts within `mergeSeconds` of any
 *    kept marker and orders the result by time;
 *  - `replace` ignores the existing list.
 */
export function mergeMarkers(
  existing: MarkerLike[],
  drafts: MarkerDraft[],
  mode: 'append' | 'replace' = 'append',
  mergeSeconds = 0.08,
): MarkerDraft[] {
  const window = Math.max(0, mergeSeconds);
  const kept: MarkerDraft[] =
    mode === 'replace'
      ? []
      : existing
          .filter((marker) => Number.isFinite(marker.time))
          .map((marker) => ({ time: round3(marker.time), label: marker.label }));
  const accepted: MarkerDraft[] = [];
  for (const draft of [...drafts].sort((a, b) => a.time - b.time)) {
    if (!Number.isFinite(draft.time) || draft.time < 0) continue;
    const time = round3(draft.time);
    const clash = (marker: MarkerDraft) => Math.abs(marker.time - time) < window;
    if (kept.some(clash) || accepted.some(clash)) continue;
    accepted.push({ time, label: draft.label });
  }
  return [...kept, ...accepted].sort((a, b) => a.time - b.time);
}
