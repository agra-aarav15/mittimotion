/**
 * Shared types for the Audio panel. Kept in their own module so the component
 * and the pure helpers can both use them without importing each other.
 */
import type { TrackAudio } from '@/core/types';

/** Marker-shaped value before it becomes a project Marker (the id is the host's job). */
export interface MarkerDraft {
  time: number;
  label: string;
}

/** Structural subset of core/types Marker, so callers can pass their own list. */
export interface MarkerLike extends MarkerDraft {
  id: string;
}

/** Mixer state being written; gaps fall back to DEFAULT_TRACK_AUDIO. */
export type MixerDraft = Partial<TrackAudio>;

/** Numeric TrackAudio members (the mixer faders, as opposed to the switches). */
export type NumericAudioKey =
  | 'volume'
  | 'pan'
  | 'duckAmount'
  | 'duckRelease'
  | 'eqLow'
  | 'eqMid'
  | 'eqHigh'
  | 'denoise';

/** One mixer fader, so the eight controls stay data rather than repeated markup. */
export interface MixRow {
  key: NumericAudioKey;
  label: string;
  min: number;
  max: number;
  step: number;
  /** only meaningful while the track's duck switch is on */
  needsDuck?: boolean;
  readout: (audio: TrackAudio) => string;
}
