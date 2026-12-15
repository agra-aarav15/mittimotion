import { describe, expect, it } from 'vitest';
import type { LocalWhisperWord } from '@/ai/analysis/localWhisper';
import { resolveWordAnchor, resolveWordAnchorInTranscript } from '@/ai/wordAnchor';

const words: LocalWhisperWord[] = [
  { start: 1.2, end: 1.5, word: 'world', segmentIndex: 0 },
  { start: 0.5, end: 0.7, word: 'Hello,', segmentIndex: 0 },
  { start: 2.0, end: 2.2, word: 'again.', segmentIndex: 1 },
  { start: 2.8, end: 3.0, word: 'hello', segmentIndex: 1 },
];

describe('resolveWordAnchor', () => {
  it('accepts a plain number of seconds', () => {
    expect(resolveWordAnchor('1.5', words)).toBe(1.5);
    expect(resolveWordAnchor(' 0 ', words)).toBe(0);
    expect(resolveWordAnchor('12.375', words)).toBe(12.375);
  });

  it('resolves word#N to the start of the Nth word, 1-based and sorted', () => {
    expect(resolveWordAnchor('word#1', words)).toBe(0.5);
    expect(resolveWordAnchor('word#2', words)).toBe(1.2);
    expect(resolveWordAnchor('word#4', words)).toBe(2.8);
    expect(resolveWordAnchor('#3', words)).toBe(2.0);
    expect(resolveWordAnchor('WORD#2', words)).toBe(1.2);
  });

  it('adds a positive or negative offset to a looked-up word', () => {
    expect(resolveWordAnchor('world+0.25', words)).toBe(1.45);
    expect(resolveWordAnchor('hello+0.25', words)).toBe(0.75);
    expect(resolveWordAnchor('again-0.5', words)).toBe(1.5);
    expect(resolveWordAnchor('Hello,+0.1', words)).toBe(0.6);
  });

  it('combines an ordinal with an offset', () => {
    expect(resolveWordAnchor('word#2+0.25', words)).toBe(1.45);
    expect(resolveWordAnchor('word#3-0.125', words)).toBe(1.875);
    expect(resolveWordAnchor('#4+0.05', words)).toBe(2.85);
    expect(resolveWordAnchor('hello#2+0.1', words)).toBe(2.9);
  });

  it('returns null for a word that is not in the transcript', () => {
    expect(resolveWordAnchor('missing', words)).toBeNull();
    expect(resolveWordAnchor('missing+0.25', words)).toBeNull();
    expect(resolveWordAnchor('hello#3', words)).toBeNull();
  });

  it('returns null when N is past the end of the transcript', () => {
    expect(resolveWordAnchor('word#5', words)).toBeNull();
    expect(resolveWordAnchor('word#99+0.25', words)).toBeNull();
    expect(resolveWordAnchor('#0', words)).toBeNull();
  });

  it('rejects malformed anchors and empty transcripts', () => {
    expect(resolveWordAnchor('', words)).toBeNull();
    expect(resolveWordAnchor('   ', words)).toBeNull();
    expect(resolveWordAnchor('word#x', words)).toBeNull();
    expect(resolveWordAnchor('two words', words)).toBeNull();
    expect(resolveWordAnchor('word#2', [])).toBeNull();
    expect(resolveWordAnchorInTranscript('word#1', words)).toBe(0.5);
  });

  it('does not mutate the caller array', () => {
    const input = words.slice();
    resolveWordAnchor('word#4', input);
    expect(input.map((word) => word.start)).toEqual([1.2, 0.5, 2.0, 2.8]);
  });
});
