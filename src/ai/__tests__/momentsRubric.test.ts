import { describe, expect, it } from 'vitest';
import {
  HOOK_ARCHETYPES,
  HOOK_DIMENSIONS,
  HOOK_RUBRIC_WEIGHTS,
  HOOK_SCORE_THRESHOLD,
  classifyHook,
  evaluateHookRubric,
  passesHookThreshold,
  scoreMoments,
  weightedHookScore,
} from '../moments';
import type { HookDimensionScores } from '../moments';
import type { MediaAnalysis } from '../types';

function dimensionScores(partial: Partial<HookDimensionScores> = {}): HookDimensionScores {
  return { hook: 0, coherence: 0, emotion: 0, value: 0, payoff: 0, ...partial };
}

/** Loud, spoken, beat-aligned 40s source with two transcript segments. */
function spokenAnalysis(): MediaAnalysis {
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

function silentAnalysis(): MediaAnalysis {
  return {
    audio: {
      beats: [],
      loudness: new Array(8).fill(0.02),
      silence: [{ start: 0, end: 8 }],
    },
  };
}

describe('hook rubric weights', () => {
  it('weights hook, coherence, emotion, value and payoff in that order', () => {
    expect([...HOOK_DIMENSIONS]).toEqual(['hook', 'coherence', 'emotion', 'value', 'payoff']);
    expect(HOOK_RUBRIC_WEIGHTS).toEqual({ hook: 0.3, coherence: 0.25, emotion: 0.2, value: 0.15, payoff: 0.1 });
    const summed = HOOK_DIMENSIONS.reduce((total, dimension) => total + HOOK_RUBRIC_WEIGHTS[dimension], 0);
    expect(summed).toBeCloseTo(1, 10);
    expect(HOOK_RUBRIC_WEIGHTS.hook).toBeGreaterThan(HOOK_RUBRIC_WEIGHTS.coherence);
    expect(HOOK_RUBRIC_WEIGHTS.coherence).toBeGreaterThan(HOOK_RUBRIC_WEIGHTS.emotion);
    expect(HOOK_RUBRIC_WEIGHTS.emotion).toBeGreaterThan(HOOK_RUBRIC_WEIGHTS.value);
    expect(HOOK_RUBRIC_WEIGHTS.value).toBeGreaterThan(HOOK_RUBRIC_WEIGHTS.payoff);
  });

  it('turns dimension scores into a 0..100 weighted score', () => {
    expect(weightedHookScore(dimensionScores({ hook: 100, coherence: 100, emotion: 100, value: 100, payoff: 100 }))).toBe(100);
    expect(weightedHookScore(dimensionScores({ hook: 100 }))).toBe(30);
    expect(weightedHookScore(dimensionScores({ coherence: 100 }))).toBe(25);
    expect(weightedHookScore(dimensionScores({ emotion: 100 }))).toBe(20);
    expect(weightedHookScore(dimensionScores({ value: 100 }))).toBe(15);
    expect(weightedHookScore(dimensionScores({ payoff: 100 }))).toBe(10);
    // Out-of-range input can never push a candidate outside the rubric.
    expect(weightedHookScore(dimensionScores({ hook: -40, coherence: 400 }))).toBe(25);
    expect(weightedHookScore(dimensionScores({ hook: -40 }))).toBe(0);
    expect(weightedHookScore(dimensionScores({ hook: Number.NaN }))).toBe(0);
  });

  it('fails candidates below the 60 threshold and passes at it', () => {
    expect(HOOK_SCORE_THRESHOLD).toBe(60);
    expect(passesHookThreshold(60)).toBe(true);
    expect(passesHookThreshold(100)).toBe(true);
    expect(passesHookThreshold(59)).toBe(false);
    expect(passesHookThreshold(0)).toBe(false);
    expect(passesHookThreshold(Number.NaN)).toBe(false);
    expect(weightedHookScore(dimensionScores({ hook: 60, coherence: 60, emotion: 60, value: 60, payoff: 60 }))).toBe(60);
  });
});

describe('hook archetypes', () => {
  it('keeps the five archetype bands inside 0..100 and ordered by value', () => {
    expect(HOOK_ARCHETYPES.map((archetype) => archetype.id)).toEqual([
      'contrarian',
      'bold',
      'number',
      'curiosity',
      'weak-generic',
    ]);
    for (const archetype of HOOK_ARCHETYPES) {
      const [low, high] = archetype.band;
      expect(low).toBeGreaterThanOrEqual(0);
      expect(high).toBeLessThanOrEqual(100);
      expect(low).toBeLessThan(high);
    }
    const weak = HOOK_ARCHETYPES.find((archetype) => archetype.id === 'weak-generic');
    expect(weak?.band).toEqual([20, 45]);
    const bold = HOOK_ARCHETYPES.find((archetype) => archetype.id === 'bold');
    expect(bold?.band).toEqual([75, 100]);
  });

  it('classifies the opening line into the sharper archetype', () => {
    expect(classifyHook('everything you know about stretching is wrong').id).toBe('contrarian');
    expect(classifyHook('this is the best secret of the trade').id).toBe('bold');
    expect(classifyHook('3 ways to stop wasting money').id).toBe('number');
    expect(classifyHook('why nobody tells you what happens next').id).toBe('curiosity');
    expect(classifyHook('so we walked down to the river').id).toBe('weak-generic');
  });
});

describe('evaluateHookRubric', () => {
  it('exposes five dimensions, a score, the archetype and a one-line reason', () => {
    const rubric = evaluateHookRubric({
      text: '3 ways to stop wasting money and save time',
      loudness: 0.9,
      speechCoverage: 1,
      silence: 0,
      endsClean: true,
    });
    expect(Object.keys(rubric.dimensions).sort()).toEqual(['coherence', 'emotion', 'hook', 'payoff', 'value']);
    expect(rubric.dimensions.hook).toBe(83);
    expect(rubric.dimensions.coherence).toBe(100);
    expect(rubric.dimensions.value).toBe(60);
    expect(rubric.dimensions.payoff).toBe(75);
    expect(rubric.score).toBe(weightedHookScore(rubric.dimensions));
    expect(rubric.score).toBe(75);
    expect(rubric.score).toBeGreaterThanOrEqual(HOOK_SCORE_THRESHOLD);
    expect(rubric.passes).toBe(true);
    expect(rubric.archetype).toBe('number');
    expect(rubric.reason).toBe('Numbered hook ("3")');
  });

  it('refuses to call a flat line in a silent window a hook', () => {
    const rubric = evaluateHookRubric({
      text: 'so we walked down to the river',
      loudness: 0,
      speechCoverage: 1,
      silence: 0.8,
      endsClean: true,
    });
    expect(rubric.archetype).toBe('weak-generic');
    expect(rubric.reason).toBe('Flat opening (no hook cue)');
    expect(rubric.score).toBeLessThan(HOOK_SCORE_THRESHOLD);
    expect(rubric.passes).toBe(false);
  });

  it('scores a window with no speech at all near zero', () => {
    const rubric = evaluateHookRubric({ text: '', silence: 1 });
    expect(rubric.score).toBeLessThan(20);
    expect(rubric.dimensions.hook).toBe(0);
    expect(rubric.reason).toBe('No speech in this window');
    expect(rubric.passes).toBe(false);
  });
});

describe('scoreMoments rubric output', () => {
  it('ranks the spoken hook first and marks it as passing the threshold', () => {
    const candidates = scoreMoments({ analysis: spokenAnalysis() });
    expect(candidates.length).toBeGreaterThan(0);
    const best = candidates[0];
    expect(best.rubricScore).toBeGreaterThanOrEqual(HOOK_SCORE_THRESHOLD);
    expect(best.rubricScore).toBeLessThanOrEqual(100);
    expect(best.passesThreshold).toBe(true);
    expect(best.archetype).toBe('bold');
    expect(best.archetypeLabel).toBe('Bold claim hook');
    expect(best.dimensions.hook).toBeGreaterThan(80);
    expect(best.dimensions.coherence).toBeGreaterThan(80);
    expect(best.reason).toContain('Bold claim hook');
    expect(best.reason).toContain('loud/energetic');
    // Historical shape stays intact: score is the same rubric value on a 0..1 scale.
    expect(best.score).toBeCloseTo(best.rubricScore / 100, 5);
    expect(best.score).toBeGreaterThan(0.4);
    expect(best.score).toBeLessThanOrEqual(1);
    expect(best.start).toBeGreaterThanOrEqual(9.5);
    expect(best.start).toBeLessThanOrEqual(18);
    expect(best.title?.toLowerCase()).toContain('best');
    expect(candidates.every((candidate) => candidate.duration > 0)).toBe(true);
  });

  it('returns rubric details on every candidate', () => {
    const candidates = scoreMoments({ analysis: spokenAnalysis() });
    for (const candidate of candidates) {
      expect(candidate.rubricScore).toBeGreaterThanOrEqual(0);
      expect(candidate.rubricScore).toBeLessThanOrEqual(100);
      expect(candidate.passesThreshold).toBe(passesHookThreshold(candidate.rubricScore));
      expect(candidate.reason.length).toBeGreaterThan(0);
      for (const dimension of HOOK_DIMENSIONS) {
        expect(candidate.dimensions[dimension]).toBeGreaterThanOrEqual(0);
        expect(candidate.dimensions[dimension]).toBeLessThanOrEqual(100);
      }
    }
  });

  it('keeps silent candidates in the list but below the threshold', () => {
    const candidates = scoreMoments({ analysis: silentAnalysis() });
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].score).toBeLessThan(0.2);
    expect(candidates[0].passesThreshold).toBe(false);
    expect(candidates[0].reason).toContain('silence');
    expect(candidates[0].reason).toContain('No speech in this window');
  });
});