import { describe, expect, it } from 'vitest';
import { MIX_ROWS, eqGainDb, formatGainDb, meterLevel, meterSegmentCount } from '../AudioPanel.utils';
import type { MixRow } from '../AudioPanel.types';
import { DEFAULT_TRACK_AUDIO } from '@/core/types';

describe('eqGainDb', () => {
  it('is neutral at 0, boosts to +6 and cuts to -24', () => {
    expect(eqGainDb(0)).toBe(0);
    expect(eqGainDb(1)).toBe(6);
    expect(eqGainDb(-1)).toBe(-24);
  });

  it('clamps out-of-range amounts', () => {
    expect(eqGainDb(4)).toBe(6);
    expect(eqGainDb(-4)).toBe(-24);
    expect(eqGainDb(Number.NaN)).toBe(0);
  });
});

describe('mixer row spec', () => {
  it('covers the eight channel faders in signal order', () => {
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
  });

  it('gives every row a usable range and a readout', () => {
    for (const row of MIX_ROWS as MixRow[]) {
      expect(row.max).toBeGreaterThan(row.min);
      expect(row.step).toBeGreaterThan(0);
      expect(row.readout(DEFAULT_TRACK_AUDIO)).toBeTruthy();
    }
  });

  it('marks only the two duck rows as duck-dependent', () => {
    expect(MIX_ROWS.filter((row) => row.needsDuck).map((row) => row.key)).toEqual([
      'duckAmount',
      'duckRelease',
    ]);
  });

  it('reads faders through the shared formatters', () => {
    const readouts = Object.fromEntries(MIX_ROWS.map((row) => [row.key, row.readout(DEFAULT_TRACK_AUDIO)]));
    expect(readouts.volume).toBe(formatGainDb(1));
    expect(readouts.eqMid).toBe('0.0 dB');
    expect(readouts.denoise).toBe('0%');
  });
});

describe('meter segments', () => {
  it('counts a fixed twelve segments and never reports partial ones', () => {
    expect(meterSegmentCount(0)).toBe(0);
    expect(meterSegmentCount(1)).toBe(12);
    expect(Number.isInteger(meterSegmentCount(0.4))).toBe(true);
  });

  it('never exceeds the segment count for out-of-range levels', () => {
    expect(meterSegmentCount(9)).toBe(12);
    expect(meterSegmentCount(-1)).toBe(0);
  });

  it('stays consistent with meterLevel on a real channel state', () => {
    const level = meterLevel([0.5, 1], { ...DEFAULT_TRACK_AUDIO, volume: 1.5 });
    expect(level).toBeCloseTo(0.75, 6);
    expect(meterSegmentCount(level)).toBe(9);
  });});
