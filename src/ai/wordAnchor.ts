/**
 * Resolve a scripted time anchor against transcribed word timings.
 *
 * A cue may name a time in seconds (`"1.5"`) or point at a spoken word:
 *
 *   `"hello"`          start of the first spoken "hello"
 *   `"hello+0.25"`     that word plus a quarter second
 *   `"hello-0.10"`     that word minus a tenth of a second
 *   `"word#2"`         start of the second word (1-based, `#2` also works)
 *   `"word#2+0.25"`    second word plus a quarter second
 *   `"hello#2"`        second occurrence of the word "hello"
 *
 * Matching is case-insensitive and ignores punctuation around a word. The
 * helper is pure: it never mutates `words` and returns `null` rather than
 * guessing when an anchor cannot be resolved.
 */
import type { LocalWhisperWord } from './analysis/localWhisper';

export type WordAnchorWord = Pick<LocalWhisperWord, 'start' | 'word'>;

const NUMBER = /^[+-]?\d+(?:\.\d+)?$/;
const OFFSET = /([+-]\d+(?:\.\d+)?)$/;
const ORDINAL = /^(.*?)#(\d+)$/;
const LOOKUP = /^[^\s#]+$/;

/** Strip punctuation at the edges while keeping inner apostrophes/hyphens. */
function normaliseWord(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}]+$/u, '');
}

function sortedByStart(words: readonly WordAnchorWord[]): WordAnchorWord[] {
  return words.slice().sort((a, b) => a.start - b.start);
}

/**
 * Resolve one anchor to seconds, or `null` when it is malformed, the word is
 * not in the transcript, or an ordinal points past the last word.
 */
export function resolveWordAnchor(
  value: string | null | undefined,
  words: readonly WordAnchorWord[],
): number | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;

  if (NUMBER.test(raw)) {
    const seconds = Number(raw);
    return Number.isFinite(seconds) ? seconds : null;
  }

  const offsetMatch = OFFSET.exec(raw);
  const offset = offsetMatch ? Number(offsetMatch[1]) : 0;
  const anchor = (offsetMatch ? raw.slice(0, offsetMatch.index) : raw).trim();
  if (!anchor) return null;
  if (!Number.isFinite(offset)) return null;

  const ordered = sortedByStart(words);
  let start: number | undefined;

  const ordinalMatch = ORDINAL.exec(anchor);
  if (ordinalMatch) {
    const label = ordinalMatch[1].trim();
    const index = Number(ordinalMatch[2]);
    if (!Number.isInteger(index) || index < 1) return null;
    if (!label || /^(?:word|w)$/i.test(label)) {
      start = ordered[index - 1]?.start;
    } else {
      const needle = normaliseWord(label);
      if (!needle) return null;
      const matches = ordered.filter((word) => normaliseWord(word.word) === needle);
      start = matches[index - 1]?.start;
    }
  } else {
    if (!LOOKUP.test(anchor)) return null;
    const needle = normaliseWord(anchor);
    if (!needle) return null;
    start = ordered.find((word) => normaliseWord(word.word) === needle)?.start;
  }

  if (start === undefined || !Number.isFinite(start)) return null;
  // Transcript timings and scripted offsets both carry decimals; round to a
  // microsecond so the same anchor always yields the same timeline value.
  return Math.round((start + offset) * 1e6) / 1e6;
}

/** Convenience: resolve against `LocalWhisperWord[]` without importing its runtime. */
export function resolveWordAnchorInTranscript(
  value: string | null | undefined,
  words: readonly LocalWhisperWord[],
): number | null {
  return resolveWordAnchor(value, words);
}
