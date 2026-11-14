import { describe, expect, it } from 'vitest';
import {
  MIX_ROWS,
  audioAssetsOf,
  audioTrackIds,
  beatMarkers,
  clampBipolar,
  clipLabel,
  clipVolumesOnTrack,
  duckTargetTrackId,
  eqGainDb,
  formatGainDb,
  formatPan,
  formatPct,
  mixGain,
  meterLevel,
  mergeMarkers,
  pickBeatClip,
  round3,
  styleForLoudness,
} from '../AudioPanel.utils';
import { createDefaultProject } from '@/core/project';
import { DEFAULT_TRACK_AUDIO, type Clip, type MediaAsset, type Project } from '@/core/types';

function asset(overrides: Partial<MediaAsset>): MediaAsset {
  return {
    id: 'a1',
    kind: 'audio',
    name: 'Bed.wav',
    fileName: 'Bed.wav',
    duration: 12,
    importedAt: 0,
    ...overrides,
  };
}

function clip(overrides: Partial<Clip>): Clip {
  return {
    id: 'c1',
    trackId: 'audio',
    kind: 'audio',
    mediaId: 'a1',
    start: 0,
    duration: 4,
    in: 0,
    speed: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0 },
    opacity: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    ...overrides,
  };
}

function projectWith(
  media: MediaAsset[],
  clips: Clip[],
  tracks = createDefaultProject().tracks,
): Project {
  return { ...createDefaultProject(), media, clips, tracks };
}

describe('gain helpers', () => {
  it('clamps bipolar values and rejects non-finite input', () => {
    expect(clampBipolar(2)).toBe(1);
    expect(clampBipolar(-2)).toBe(-1);
    expect(clampBipolar(Number.NaN)).toBe(0);
    expect(clampBipolar(0.4)).toBe(0.4);
  });

  it('reads linear gain as dB', () => {
    expect(formatGainDb(1)).toBe('0.0 dB');
    expect(formatGainDb(0.5)).toBe('-6.0 dB');
    expect(formatGainDb(2)).toBe('6.0 dB');
    expect(formatGainDb(0)).toBe('-inf dB');
    expect(formatGainDb(-1)).toBe('-inf dB');
  });

  it('reads pan as centre or a side', () => {
    expect(formatPan(0)).toBe('C');
    expect(formatPan(0.002)).toBe('C');
    expect(formatPan(-0.5)).toBe('L0.50');
    expect(formatPan(3)).toBe('R1.00');
  });

  it('reads 0..1 as a percentage', () => {
    expect(formatPct(0.35)).toBe('35%');
    expect(formatPct(4)).toBe('100%');
    expect(formatPct(Number.NaN)).toBe('0%');
  });

  it('combines independent gains, unity for an empty chain', () => {
    expect(mixGain([])).toBe(1);
    expect(mixGain([1, 0.5, 0.5])).toBeCloseTo(0.25, 6);
  });

  it('rounds to the stored marker precision', () => {
    expect(round3(1.00049)).toBe(1);
    expect(round3(1.23456)).toBe(1.235);
  });

  it('keeps neutral EQ at 0 dB and cuts deeper than it boosts', () => {
    expect(eqGainDb(0)).toBe(0);
    expect(eqGainDb(1)).toBe(6);
    expect(eqGainDb(-1)).toBe(-24);
    expect(eqGainDb(-4)).toBe(-24);
  });
});

describe('mixer meter level', () => {
  it('multiplies clip gain by track volume', () => {
    expect(meterLevel([1, 1], {})).toBeCloseTo(1, 6);
    expect(meterLevel([0.5], { volume: 0.5 })).toBeCloseTo(0.25, 6);
  });

  it('applies the duck amount only while ducking is on', () => {
    expect(meterLevel([1], { duck: true, duckAmount: 0.8 })).toBeCloseTo(0.2, 6);
    expect(meterLevel([1], { duck: false, duckAmount: 0.8 })).toBeCloseTo(1, 6);
  });

  it('uses the full 0..2 track fader range but clamps out-of-range input', () => {
    expect(meterLevel([1], { volume: 2 })).toBe(2);
    expect(meterLevel([0.5], { volume: 1.5 })).toBeCloseTo(0.75, 6);
    expect(meterLevel([1], { volume: 9 })).toBe(2);
    expect(meterLevel([], {})).toBe(1);
    expect(meterLevel([-1], {})).toBe(0);
  });

  it('lights no segment at silence and every segment at full level', () => {
    expect(Math.round(styleForLoudness(0) * 12)).toBe(0);
    expect(Math.round(styleForLoudness(1) * 12)).toBe(12);
    expect(styleForLoudness(2)).toBe(1);
  });
});

describe('mixer row spec', () => {
  it('keeps the eight faders in signal order with usable ranges', () => {
    expect(MIX_ROWS.map((row) => row.key)).toEqual([
      'volume',
      'pan',
      'duckAmount',
      'duckRelease',
      'eqLow',
      'eqMid',
      'eqHigh',
      'denoise',
    ]);
    for (const row of MIX_ROWS) {
      expect(row.max).toBeGreaterThan(row.min);
      expect(row.step).toBeGreaterThan(0);
    }
    expect(MIX_ROWS.filter((row) => row.needsDuck).map((row) => row.key)).toEqual([
      'duckAmount',
      'duckRelease',
    ]);
  });

  it('reads every row against a neutral track without throwing', () => {
    expect(MIX_ROWS.map((row) => row.readout(DEFAULT_TRACK_AUDIO))).toEqual([
      '0.0 dB',
      'C',
      '70%',
      '0.40 s',
      '0.0 dB',
      '0.0 dB',
      '0.0 dB',
      '0%',
    ]);
  });

  it('reads a live mixer state', () => {
    const audio = { ...DEFAULT_TRACK_AUDIO, pan: -1, duckAmount: 0.5, duckRelease: 1.25 };
    const readouts = Object.fromEntries(MIX_ROWS.map((row) => [row.key, row.readout(audio)]));
    expect(readouts.pan).toBe('L1.00');
    expect(readouts.duckAmount).toBe('50%');
    expect(readouts.duckRelease).toBe('1.25 s');
  });
});

describe('beat markers', () => {
  it('labels beats in order and skips non-finite or negative times', () => {
    const markers = beatMarkers([0, 0.5, Number.NaN, -1, 1], 0.08, 2);
    expect(markers.map((marker) => marker.time)).toEqual([0, 0.5, 1]);
    expect(markers.map((marker) => marker.label)).toEqual([
      'Beat 3 · 0.00s',
      'Beat 4 · 0.50s',
      'Beat 5 · 1.00s',
    ]);
  });

  it('collapses onsets closer together than the gap', () => {
    expect(beatMarkers([1, 1.02, 1.2], 0.08).length).toBe(2);
    expect(beatMarkers([1, 1.02, 1.2], 0).length).toBe(3);
  });
});

describe('marker merging', () => {
  const existing = [
    { id: 'a', time: 0, label: 'Chapter 1' },
    { id: 'b', time: 2, label: 'Chapter 2' },
  ];

  it('appends new markers in time order without touching existing ones', () => {
    const merged = mergeMarkers(existing, [{ time: 1, label: 'Beat 1' }], 'append', 0.08);
    expect(merged.map((marker) => marker.time)).toEqual([0, 1, 2]);
    expect(merged.find((marker) => marker.time === 0)?.label).toBe('Chapter 1');
  });

  it('drops drafts that clash with an existing marker', () => {
    expect(mergeMarkers(existing, [{ time: 2.02, label: 'Beat 1' }], 'append', 0.08)).toHaveLength(2);
  });

  it('drops duplicate drafts inside the merge window', () => {
    const merged = mergeMarkers([], [{ time: 1, label: 'a' }, { time: 1.03, label: 'b' }], 'append', 0.08);
    expect(merged.map((marker) => marker.label)).toEqual(['a']);
  });

  it('replaces the whole list when asked', () => {
    expect(mergeMarkers(existing, [{ time: 4, label: 'Beat 1' }], 'replace', 0.08)).toEqual([
      { time: 4, label: 'Beat 1' },
    ]);
  });

  it('ignores malformed marker times', () => {
    const merged = mergeMarkers(
      [{ id: 'a', time: Number.NaN, label: 'broken' }],
      [{ time: Number.NaN, label: 'broken too' }, { time: -1, label: 'negative' }],
      'append',
      0.08,
    );
    expect(merged).toEqual([]);
  });
});

describe('project audio lookups', () => {
  it('lists audio assets plus video assets that carry sound', () => {
    const project = projectWith(
      [
        asset({ id: 'a1' }),
        asset({ id: 'v1', kind: 'video', hasAudio: true }),
        asset({ id: 'v2', kind: 'video', hasAudio: false }),
        asset({ id: 'i1', kind: 'image' }),
      ],
      [],
    );
    expect(audioAssetsOf(project).map((item) => item.id)).toEqual(['a1', 'v1']);
  });

  it('finds the audio track, and falls back to the busiest one', () => {
    const project = projectWith([asset({})], [clip({ id: 'c1', trackId: 'overlay' })]);
    expect(duckTargetTrackId(project)).toBe('audio');
    const noAudioTrack = projectWith(
      [asset({})],
      [clip({ id: 'c1', trackId: 'overlay' }), clip({ id: 'c2', trackId: 'video' })],
      createDefaultProject().tracks.filter((track) => track.kind !== 'audio'),
    );
    expect(duckTargetTrackId(noAudioTrack)).toBe('overlay');
    expect(duckTargetTrackId(projectWith([], [], []))).toBeNull();
  });

  it('reports the tracks that carry audio', () => {
    const project = projectWith([asset({})], [clip({ id: 'c1', trackId: 'overlay' })]);
    expect(audioTrackIds(project)).toEqual(['overlay', 'audio']);
    expect(audioTrackIds(projectWith([], [], []))).toEqual([]);
  });

  it('collects only non-muted audio clip gains on a track', () => {
    const project = projectWith(
      [asset({})],
      [
        clip({ id: 'c1', volume: 0.5 }),
        clip({ id: 'c2', volume: 0.5, muted: true }),
        clip({ id: 'c3', trackId: 'overlay', volume: 0.25 }),
        clip({ id: 'c4', kind: 'video', volume: 0.9 }),
      ],
    );
    expect(clipVolumesOnTrack(project, 'audio')).toEqual([0.5]);
  });

  it('labels clips by their own label, then their asset', () => {
    const project = projectWith([asset({ name: 'Bed.wav' })], []);
    expect(clipLabel(clip({ label: 'Voiceover' }), project)).toBe('Voiceover');
    expect(clipLabel(clip({}), project)).toBe('Bed.wav clip');
    expect(clipLabel(clip({ mediaId: 'gone' }), project)).toBe('c1');
  });

  it('picks the requested beat clip, else the first', () => {
    const clips = [clip({ id: 'c1' }), clip({ id: 'c2' })];
    expect(pickBeatClip(clips, 'c2')?.id).toBe('c2');
    expect(pickBeatClip(clips, 'nope')?.id).toBe('c1');
    expect(pickBeatClip([], 'c1')).toBeNull();
  });
});
