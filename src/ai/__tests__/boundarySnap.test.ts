import { describe, expect, it } from 'vitest';
import {
  SNAP_EXTEND_SEC,
  SNAP_MAX_SEC,
  SNAP_MIN_SEC,
  SNAP_PAD_SEC,
  snapBoundaries,
} from '../autocut/boundarySnap';
import type { SpeechWord } from '../autocut/boundarySnap';
import type { TranscriptionSegment } from '../types';

/** Four short sentences with punctuation attached to the words, Whisper style. */
const SENTENCE_WORDS: SpeechWord[] = [
  { start: 8.0, end: 8.4, text: 'First' },
  { start: 8.4, end: 8.6, text: '.' },
  { start: 8.6, end: 8.9, text: 'we' },
  { start: 8.9, end: 9.2, text: 'walk' },
  { start: 9.2, end: 9.4, text: '.' },
  { start: 9.4, end: 9.8, text: 'until' },
  { start: 9.8, end: 10.0, text: 'the' },
  { start: 10.0, end: 10.4, text: 'light' },
  { start: 10.4, end: 10.8, text: 'goes.' },
  { start: 10.8, end: 11.2, text: 'Then' },
  { start: 11.2, end: 11.4, text: 'we' },
  { start: 11.4, end: 11.8, text: 'stop.' },
];

/** One long unpunctuated sentence, then a far-away full stop. */
const LONG_SENTENCE_WORDS: SpeechWord[] = [
  { start: 8.0, end: 8.4, text: 'Start.' },
  { start: 8.4, end: 8.7, text: 'we' },
  { start: 8.7, end: 9.0, text: 'keep' },
  { start: 9.0, end: 9.6, text: 'talking' },
  { start: 9.6, end: 9.9, text: 'about' },
  { start: 9.9, end: 10.1, text: 'the' },
  { start: 10.1, end: 10.5, text: 'light' },
  { start: 10.5, end: 10.7, text: 'for' },
  { start: 10.7, end: 10.8, text: 'a' },
  { start: 10.8, end: 11.2, text: 'while' },
  { start: 16.0, end: 16.5, text: 'stop.' },
];

/** No punctuation anywhere: only the segment break and the first word qualify. */
const UNPUNCTUATED_WORDS: SpeechWord[] = [
  { start: 0.0, end: 0.4, text: 'we' },
  { start: 0.4, end: 1.0, text: 'kept' },
  { start: 1.0, end: 2.0, text: 'walking' },
  { start: 2.0, end: 3.0, text: 'along' },
  { start: 3.0, end: 4.0, text: 'the' },
  { start: 4.0, end: 4.8, text: 'river' },
  { start: 4.8, end: 5.2, text: 'bank' },
  { start: 5.2, end: 6.0, text: 'quietly' },
];

describe('snapBoundaries constants', () => {
  it('uses a 300ms pad, a 3s extension and a 5-60s window', () => {
    expect(SNAP_PAD_SEC).toBe(0.3);
    expect(SNAP_EXTEND_SEC).toBe(3);
    expect(SNAP_MIN_SEC).toBe(5);
    expect(SNAP_MAX_SEC).toBe(60);
  });
});

describe('snapBoundaries degrades to a no-op', () => {
  it('leaves the span untouched when there are no word timings', () => {
    const span = snapBoundaries({ start: 3, end: 7 });
    expect(span).toMatchObject({
      start: 3,
      end: 7,
      duration: 4,
      startSnappedTo: 'none',
      extendedEnd: false,
      clamped: false,
      applied: false,
    });
    expect(span.reason).toContain('no word timings');
  });

  it('treats segments without words and invalid word timings as no timings', () => {
    const segments: TranscriptionSegment[] = [{ start: 0, end: 2, text: 'no word timing here' }];
    expect(snapBoundaries({ start: 1, end: 4, transcript: segments })).toMatchObject({ start: 1, end: 4, applied: false });

    const invalid: SpeechWord[] = [{ start: 2, end: 1, text: 'broken' }];
    expect(snapBoundaries({ start: 1, end: 4, words: invalid })).toMatchObject({ start: 1, end: 4, applied: false });
  });
});

describe('snapBoundaries start placement', () => {
  it('starts on the sentence-start word and pads backwards', () => {
    const span = snapBoundaries({ start: 8.7, end: 9.0, words: SENTENCE_WORDS });
    expect(span.startSnappedTo).toBe('sentence');
    expect(span.start).toBe(8.3); // sentence starts at 8.6, minus the 300ms pad
    expect(span.reason).toContain('start moved to the sentence start at 8.6s');
    expect(span.reason).toContain('0.3s pad');
  });

  it('falls back to a word edge when the sentence began more than 3s earlier', () => {
    const span = snapBoundaries({ start: 5.0, end: 5.5, words: UNPUNCTUATED_WORDS });
    expect(span.startSnappedTo).toBe('word');
    expect(span.start).toBe(4.5); // word starts at 4.8, minus the pad
    expect(span.reason).toContain('start moved to the word edge at 4.8s');
  });

  it('treats the first word of a Whisper segment as a sentence start', () => {
    const transcript: TranscriptionSegment[] = [
      { start: 0, end: 0.8, text: 'hello there', words: [{ start: 0, end: 0.4, text: 'hello' }, { start: 0.4, end: 0.8, text: 'there' }] },
      { start: 5.0, end: 5.8, text: 'second line', words: [{ start: 5.0, end: 5.4, text: 'second' }, { start: 5.4, end: 5.8, text: 'line' }] },
    ];
    const span = snapBoundaries({ start: 4.9, end: 5.5, transcript });
    expect(span.startSnappedTo).toBe('sentence');
    expect(span.start).toBe(4.7); // 5.0 minus the pad
  });

  it('does not jump forward across a long silence', () => {
    const span = snapBoundaries({ start: 0.5, end: 1.0, words: [{ start: 9.6, end: 10.0, text: 'later.' }] });
    expect(span.startSnappedTo).toBe('none');
    expect(span.start).toBe(0.5);
  });
});

describe('snapBoundaries end placement', () => {
  it('extends to the next sentence end when it is within 3s', () => {
    const span = snapBoundaries({ start: 8.7, end: 9.0, words: SENTENCE_WORDS });
    expect(span.extendedEnd).toBe(true);
    expect(span.end).toBe(13.3); // 9.0 -> sentence end 9.4, plus pad, then the 5s minimum
    expect(span.reason).toContain('end extended to the sentence end at 9.4s');
  });

  it('does not chase a sentence end further than 3s away', () => {
    const span = snapBoundaries({ start: 8.0, end: 9.3, words: LONG_SENTENCE_WORDS });
    expect(span.extendedEnd).toBe(false);
    expect(span.reason).toContain('end moved to the word edge at 9.6s');
    expect(span.end).toBe(12.7); // 9.6 + pad = 9.9, then the 5s minimum
  });

  it('extends at exactly 3s but not at 3.01s', () => {
    const words: SpeechWord[] = [
      { start: 0, end: 0.5, text: 'Go.' },
      { start: 10.0, end: 10.5, text: 'stop.' },
    ];
    const inside = snapBoundaries({ start: 0, end: 7.5, words });
    expect(inside.extendedEnd).toBe(true);
    expect(inside.end).toBe(10.8);

    const outside = snapBoundaries({ start: 0, end: 7.49, words });
    expect(outside.extendedEnd).toBe(false);
    expect(outside.end).toBe(5); // word edge 0.5 + pad, then the 5s minimum
  });
});

describe('snapBoundaries duration window', () => {
  it('extends a short span to the 5s minimum', () => {
    const span = snapBoundaries({ start: 8.7, end: 9.0, words: SENTENCE_WORDS });
    expect(span.clamped).toBe(true);
    expect(span.duration).toBe(5);
    expect(span.reason).toContain('extended to the 5s minimum');
  });

  it('trims a span to the 60s maximum', () => {
    const words: SpeechWord[] = [
      { start: 0, end: 0.4, text: 'Go.' },
      { start: 79.0, end: 79.5, text: 'end.' },
    ];
    const span = snapBoundaries({ start: 0.05, end: 79.4, words, sourceDuration: 120 });
    expect(span.clamped).toBe(true);
    expect(span.start).toBe(0);
    expect(span.end).toBe(60);
    expect(span.duration).toBe(60);
    expect(span.reason).toContain('trimmed to the 60s maximum');
  });

  it('never runs past the source end, even under the minimum', () => {
    const span = snapBoundaries({
      start: 0.5,
      end: 1.2,
      words: [{ start: 0.5, end: 0.9, text: 'hi.' }],
      sourceDuration: 2,
    });
    expect(span.start).toBe(0.2);
    expect(span.end).toBe(2);
    expect(span.duration).toBe(1.8);
    expect(span.clamped).toBe(true);
    expect(span.reason).toContain('under the 5s minimum');
  });

  it('honours custom option numbers', () => {
    const span = snapBoundaries(
      { start: 8.7, end: 9.0, words: SENTENCE_WORDS },
      { minDurationSec: 8, maxDurationSec: 8, padSec: 0.5 },
    );
    expect(span.start).toBe(8.1); // 8.6 minus the 500ms pad
    expect(span.end).toBe(16.1); // 8.1 plus the 8s minimum
    expect(span.duration).toBe(8);
  });
});

describe('snapBoundaries reporting', () => {
  it('reports applied: false when the span already sits on padded edges', () => {
    const span = snapBoundaries({
      start: 0,
      end: 5.7,
      words: [
        { start: 0, end: 0.4, text: 'Go.' },
        { start: 5.0, end: 5.4, text: 'stop.' },
      ],
      sourceDuration: 6,
    });
    expect(span.applied).toBe(false);
    expect(span.clamped).toBe(false);
    expect(span.start).toBe(0);
    expect(span.end).toBe(5.7);
    expect(span.reason).toContain('0.3s pad');
  });

  it('skips the pad when padSec is zero', () => {
    const span = snapBoundaries(
      { start: 0, end: 5.4, words: [{ start: 0, end: 0.4, text: 'Go.' }, { start: 5.0, end: 5.4, text: 'stop.' }] },
      { padSec: 0 },
    );
    expect(span.end).toBe(5.4);
    expect(span.duration).toBe(5.4);
    expect(span.reason).not.toContain('pad');
  });
});