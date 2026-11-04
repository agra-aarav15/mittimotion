import { describe, expect, it } from 'vitest';
import { scoreMoments, selectMoments } from '../moments';
import type { MediaAnalysis } from '../types';

function loudRegionAnalysis(): MediaAnalysis {
  const duration = 40;
  const loudness = Array.from({ length: duration }, (_, index) => (index >= 10 && index < 20 ? 0.9 : 0.08));
  const motion = Array.from({ length: duration }, (_, index) => (index >= 10 && index < 20 ? 0.8 : 0.1));
  return {
    shots: { shots: [0, 10, 20, 40], motion, duration },
    audio: {
      beats: [10, 12, 14, 16, 18],
      loudness,
      silence: [
        { start: 0, end: 9.5 },
        { start: 20, end: 40 },
      ],
    },
    transcript: [
      { start: 10, end: 14, text: 'this is the best secret trick' },
      { start: 14.2, end: 18, text: 'you will absolutely love it' },
    ],
  };
}

describe('scoreMoments', () => {
  it('returns nothing without analysis (never invents candidates)', () => {
    expect(scoreMoments({})).toEqual([]);
    expect(scoreMoments({ analysis: {} })).toEqual([]);
  });

  it('ranks the loud, spoken, beat-aligned region highly', () => {
    const candidates = scoreMoments({ analysis: loudRegionAnalysis() });
    expect(candidates.length).toBeGreaterThan(0);
    const best = candidates[0];
    expect(best.score).toBeGreaterThan(0.4);
    expect(best.score).toBeLessThanOrEqual(1);
    expect(best.start).toBeGreaterThanOrEqual(9.5);
    expect(best.start).toBeLessThanOrEqual(18);
    expect(best.reason).toMatch(/loud\/energetic|strong spoken hook|continuous speech|high motion/);
    expect(best.title?.toLowerCase()).toContain('best');
    expect(candidates.every((candidate) => candidate.duration > 0)).toBe(true);
  });

  it('penalises silent, empty regions', () => {
    const silenceOnly: MediaAnalysis = {
      audio: {
        beats: [],
        loudness: [0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02],
        silence: [{ start: 0, end: 8 }],
      },
    };
    const candidates = scoreMoments({ analysis: silenceOnly });
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].score).toBeLessThan(0.2);
    expect(candidates[0].reason).toContain('silence');
  });

  it('falls back to beat/shot anchors when there is no transcript', () => {
    const candidates = scoreMoments({
      analysis: {
        shots: { shots: [0, 5, 10], motion: new Array(12).fill(0.5), duration: 12 },
        audio: { beats: [2, 4, 6, 8, 10], loudness: new Array(12).fill(0.5), silence: [] },
      },
    });
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((candidate) => candidate.start >= 0 && candidate.start < 12)).toBe(true);
  });
});

describe('selectMoments', () => {
  const candidates = [
    { start: 0, duration: 3, score: 0.9, reason: 'a' },
    { start: 1, duration: 3, score: 0.8, reason: 'overlaps a' },
    { start: 5, duration: 3, score: 0.7, reason: 'b' },
    { start: 15, duration: 3, score: 0.6, reason: 'c' },
  ];

  it('picks the best non-overlapping candidates and returns timeline order', () => {
    const selected = selectMoments(candidates, { maxClips: 2 });
    expect(selected).toHaveLength(2);
    expect(selected.map((candidate) => candidate.start)).toEqual([0, 5]);
  });

  it('respects the target duration', () => {
    const selected = selectMoments(candidates, { maxClips: 4, targetDuration: 4 });
    expect(selected).toHaveLength(1);
    expect(selected[0].start).toBe(0);
  });

  it('returns nothing when maxClips is zero', () => {
    expect(selectMoments(candidates, { maxClips: 0 })).toEqual([]);
    expect(selectMoments([], { maxClips: 3 })).toEqual([]);
  });
});
