import { describe, expect, it } from 'vitest';
import {
  alignTakes,
  expandTakeToWordBoundaries,
  normalizeWord,
  pickBestTake,
  wordSimilarity,
  type TakeAttempt,
  type TakeWord,
} from '../autocut/takes';

function spokenWord(text: string, start: number, end: number): TakeWord {
  return { text, start, end };
}

/** Lay a list of words out end to end, starting at `startAt`. */
function scriptWords(texts: readonly string[], startAt = 0, wordDuration = 0.3, gap = 0.02): TakeWord[] {
  const words: TakeWord[] = [];
  let cursor = startAt;
  for (const text of texts) {
    words.push({ text, start: round3(cursor), end: round3(cursor + wordDuration) });
    cursor += wordDuration + gap;
  }
  return words;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

const repeatedWords: TakeWord[] = [
  spokenWord('Today', 0.1, 0.3),
  spokenWord('we', 0.5, 0.7),
  spokenWord('are', 0.7, 0.9),
  spokenWord('ready', 0.9, 1.4),
  spokenWord('we', 4.0, 4.2),
  spokenWord('are', 4.2, 4.4),
  spokenWord('ready', 4.4, 4.9),
];

describe('normalisation and fuzzy word equality', () => {
  it('normalises case, punctuation, apostrophes and Cyrillic ё', () => {
    expect(normalizeWord("Don't,")).toBe('dont');
    expect(normalizeWord('  “We” ')).toBe('we');
    expect(normalizeWord('ёлкa')).toBe('елкa');
    expect(normalizeWord('---')).toBe('');
  });

  it('scores exact, inflection and unrelated words on the documented scale', () => {
    expect(wordSimilarity('We', 'we')).toBe(1);
    // both >= 4 chars and share "opti": inflection is worth 0.8
    expect(wordSimilarity('optimize', 'optimizing')).toBe(0.8);
    // SequenceMatcher-style ratio above 0.72
    expect(wordSimilarity('ready', 'readys')).toBeGreaterThanOrEqual(0.72);
    expect(wordSimilarity('cat', 'dog')).toBe(0);
  });
});

describe('alignTakes (Smith-Waterman retakes)', () => {
  it('finds both attempts of an exact repeat and prefers the later take on a tie', () => {
    const result = alignTakes('we are ready', repeatedWords);

    expect(result.reference).toEqual(['we', 'are', 'ready']);
    expect(result.attempts).toHaveLength(2);
    for (const attempt of result.attempts) {
      expect(attempt.score).toBeCloseTo(6, 3);
      expect(attempt.matched).toBe(3);
      expect(attempt.coverage).toBe(1);
      expect(attempt.first).toBe(true);
      expect(attempt.last).toBe(true);
      expect(attempt.said.toLowerCase()).toBe('we are ready');
    }
    // attempts are sorted by time, but the best is the later, warmed-up one.
    expect(result.attempts[0].start).toBeCloseTo(0.5, 3);
    expect(result.attempts[1].start).toBeCloseTo(4.0, 3);
    expect(result.best?.start).toBeCloseTo(4.0, 3);

    // Expansion: first word 4.0, previous word ends at 1.4 (room for 0.15s lead),
    // last word ends at 4.9, nothing after (room for 0.30s tail).
    expect(result.bestExpanded?.start).toBeCloseTo(3.85, 3);
    expect(result.bestExpanded?.end).toBeCloseTo(5.2, 3);
    expect(result.bestExpanded?.leadSec).toBeCloseTo(0.15, 3);
    expect(result.bestExpanded?.tailSec).toBeCloseTo(0.3, 3);
  });

  it('accepts a fuzzy prefix match (inflection) at score 5.6', () => {
    const words = scriptWords(['optimizing', 'the', 'thumbnail'], 0.2, 0.5);
    const result = alignTakes('optimize the thumbnail', words);

    expect(result.attempts).toHaveLength(1);
    const attempt = result.attempts[0];
    expect(attempt.score).toBeCloseTo(5.6, 3);
    expect(attempt.matched).toBe(3);
    expect(attempt.coverage).toBe(1);
    expect(attempt.said).toBe('optimizing the thumbnail');
    expect(result.best?.score).toBeCloseTo(5.6, 3);
  });

  it('rejects a take below the score/matched gate', () => {
    const unrelated = scriptWords(['completely', 'different', 'stuff'], 0.2, 0.4);
    expect(alignTakes('we are ready', unrelated).attempts).toHaveLength(0);
    expect(alignTakes('we are ready', unrelated).best).toBeNull();

    // One matched word scores 2.0, below max(3.0, 0.9*n) and matched < 2.
    const partial = scriptWords(['we', 'totally', 'different', 'stuff'], 0.2, 0.4);
    expect(alignTakes('we are ready', partial).attempts).toHaveLength(0);
  });

  it('applies -0.6 for extra spoken words and -0.8 for missing reference words', () => {
    const extraWords = scriptWords(['ship', 'it', 'right', 'now', 'today'], 1, 0.3);
    const withExtra = alignTakes('ship it today', extraWords);
    expect(withExtra.attempts).toHaveLength(1);
    expect(withExtra.attempts[0].score).toBeCloseTo(4.8, 3);
    expect(withExtra.attempts[0].extra).toEqual(['right', 'now']);
    expect(withExtra.attempts[0].missing).toEqual([]);

    // A missing word BETWEEN matches is penalised; a trailing reference word the
    // local alignment simply never reached has no path step to penalise (the same
    // behaviour as the ghost-editor method this ports), so test the inner case.
    const missingWords = scriptWords(['ship', 'today'], 1, 0.3);
    const withMissing = alignTakes('ship it today', missingWords);
    expect(withMissing.attempts).toHaveLength(1);
    expect(withMissing.attempts[0].score).toBeCloseTo(3.2, 3);
    expect(withMissing.attempts[0].missing).toEqual(['it']);
    expect(withMissing.attempts[0].matched).toBe(2);
  });

  it('picks the later attempt when scores tie, regardless of input order', () => {
    const base: Omit<TakeAttempt, 'start' | 'wordStartIndex' | 'wordEndIndex' | 'said'> = {
      end: 1,
      score: 6,
      matched: 3,
      coverage: 1,
      first: true,
      last: true,
      extra: [],
      missing: [],
    };
    const earlier: TakeAttempt = { ...base, start: 1, wordStartIndex: 0, wordEndIndex: 2, said: 'we are ready' };
    const later: TakeAttempt = { ...base, start: 5, wordStartIndex: 6, wordEndIndex: 8, said: 'we are ready' };
    expect(pickBestTake([later, earlier])).toBe(later);
    expect(pickBestTake([earlier, later])).toBe(later);

    const strongerEarlier: TakeAttempt = { ...earlier, start: 1, score: 6.5 };
    expect(pickBestTake([strongerEarlier, later])).toBe(strongerEarlier);
  });

  it('is deterministic', () => {
    expect(alignTakes('we are ready', repeatedWords)).toEqual(alignTakes('we are ready', repeatedWords));
  });
});

describe('expandTakeToWordBoundaries', () => {
  const words: TakeWord[] = [
    spokenWord('one', 1.0, 1.3),
    spokenWord('two', 1.32, 1.62),
    spokenWord('three', 1.64, 2.0),
    spokenWord('four', 2.1, 2.4),
  ];

  it('uses the short lead/tail when a neighbouring word is close', () => {
    const expanded = expandTakeToWordBoundaries({ wordStartIndex: 1, wordEndIndex: 2 }, words);
    expect(expanded).not.toBeNull();
    expect(expanded!.leadSec).toBeCloseTo(0.1, 3);
    expect(expanded!.tailSec).toBeCloseTo(0.2, 3);
    expect(expanded!.start).toBeCloseTo(1.22, 3);
    expect(expanded!.end).toBeCloseTo(2.2, 3);
    expect(expanded!.speechStart).toBeCloseTo(1.32, 3);
    expect(expanded!.speechEnd).toBeCloseTo(2.0, 3);
  });

  it('clamps the tail to the source duration when one is supplied', () => {
    const expanded = expandTakeToWordBoundaries(
      { wordStartIndex: 1, wordEndIndex: 3 },
      words,
      { durationSec: 2.5 },
    );
    expect(expanded!.end).toBeCloseTo(2.5, 3);
  });

  it('never expands past the start of the recording', () => {
    const atStart = scriptWords(['first', 'line'], 0.02, 0.4);
    const expanded = expandTakeToWordBoundaries({ wordStartIndex: 0, wordEndIndex: 1 }, atStart);
    expect(expanded!.start).toBe(0);
  });
});