/**
 * Multi-take / retake alignment over word tokens.
 *
 * WHY: people record three or four attempts at the same sentence, and the last
 * one is usually the best ("people warm up"). Matching those attempts by hand is
 * the slowest part of editing a talking head, so this module finds every attempt
 * of a known line in a word-timed transcript and scores it.
 *
 * The method is the one ghost-editor uses (MIT, `scripts/takes.py`): local
 * Smith-Waterman alignment with fuzzy word equality, negative penalties for
 * missing/extra words, coverage thresholds, and repeated extraction with a mask
 * so every attempt is found. The Python file is not copied — only the numeric
 * rules are re-implemented here, dependency-free and deterministic.
 *
 * Numbers that must stay put (they are the contract):
 *   - word similarity: 1.0 exact; 0.8 when both words are >= 4 chars and share
 *     their first 4 (inflection: "optimize"/"optimizing"); otherwise the
 *     SequenceMatcher-style ratio if it is >= 0.72; otherwise 0;
 *   - alignment: +2.0 per fuzzy-matched word, -1.0 for a mismatched pair,
 *     -0.8 for a missing reference word, -0.6 for an extra spoken word;
 *   - accept: score >= max(3.0, 0.9*n) AND matched >= max(2, 0.3*n);
 *   - ties prefer the LATER take;
 *   - expansion: -0.10 s lead (+0.15 s when there is room) and +0.20 s tail
 *     (+0.30 s when there is room) around the first/last matched word.
 *
 * No wall clock, no randomness: the same words always produce the same result.
 */

// ---------------------------------------------------------------------------
// types
// ---------------------------------------------------------------------------

/** One word with its measured time span (Whisper or the local fallback). */
export interface TakeWord {
  text: string;
  /** source seconds */
  start: number;
  /** source seconds */
  end: number;
}

/** Where a script token was matched in the spoken word list. */
export interface TakeAttempt {
  /** index of the first spoken word in the attempt */
  wordStartIndex: number;
  /** index of the last spoken word in the attempt */
  wordEndIndex: number;
  /** attempt start: first spoken word start */
  start: number;
  /** attempt end: last spoken word end */
  end: number;
  /** Smith-Waterman score, including missing/extra penalties */
  score: number;
  /** number of reference words with a positive fuzzy match */
  matched: number;
  /** matched / reference word count, 0..1 */
  coverage: number;
  /** reference token 0 was matched (the attempt covers the line opening) */
  first: boolean;
  /** the final reference token was matched (the attempt covers the line end) */
  last: boolean;
  /** spoken words that had no reference counterpart (stumbles/fillers) */
  extra: string[];
  /** reference words the attempt never said */
  missing: string[];
  /** the spoken text of the attempt, for a review table */
  said: string;
}

/** A take plus the lead/tail expansion a cut can actually use. */
export interface ExpandedTake {
  /** expanded in-point, clamped to start at 0 */
  start: number;
  /** expanded out-point */
  end: number;
  /** lead actually applied, seconds */
  leadSec: number;
  /** tail actually applied, seconds */
  tailSec: number;
  /** first matched word's start */
  speechStart: number;
  /** last matched word's end */
  speechEnd: number;
}

export interface TakeAlignmentOptions {
  /** Stop after this many attempts of one line (default 12). Guard only. */
  maxAttempts?: number;
  /** Alignment penalties, exposed for tuning and tests. */
  matchWeight?: number;
  mismatchPenalty?: number;
  missingPenalty?: number;
  extraPenalty?: number;
  /** Acceptance gates; defaults follow the header contract. */
  minScoreFloor?: number;
  minScoreRatio?: number;
  minMatchedFloor?: number;
  minMatchedRatio?: number;
  /** Overrides for the expanded `bestExpanded` boundaries (duration clamp etc.). */
  expansion?: TakeExpansionOptions;
}

export interface TakeExpansionOptions {
  /** Normal lead before the first word (default 0.10 s). */
  leadSec?: number;
  /** Wider lead used when the gap before the first word allows it (0.15 s). */
  maxLeadSec?: number;
  /** Normal tail after the last word (default 0.20 s). */
  tailSec?: number;
  /** Wider tail used when the gap after the last word allows it (0.30 s). */
  maxTailSec?: number;
  /** Gap needed before the first word to use the wider lead (default 0.20 s). */
  leadRoomSec?: number;
  /** Gap needed after the last word to use the wider tail (default 0.25 s). */
  tailRoomSec?: number;
  /** Optional source duration; the tail is clamped to it. */
  durationSec?: number;
}

export interface TakeAlignment {
  /** normalised reference tokens the alignment ran over */
  reference: string[];
  /** every accepted attempt, sorted by start time */
  attempts: TakeAttempt[];
  /** best attempt (score first, then the later take on a tie) */
  best: TakeAttempt | null;
  /** expanded boundaries for `best`, ready to cut */
  bestExpanded: ExpandedTake | null;
}

// ---------------------------------------------------------------------------
// word normalisation + fuzzy equality
// ---------------------------------------------------------------------------

/**
 * Lower-case a word and strip everything that is not a letter, number or inner
 * hyphen. Cyrillic "ё" folds to "е" because Russian transcripts mix them.
 */
export function normalizeWord(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/^-+|-+$/g, '');
}

/** Longest common subsequence length of two short strings (character level). */
function lcsLength(a: string, b: string): number {
  if (a.length === 0 || b.length === 0) return 0;
  const width = b.length;
  let previous = new Float64Array(width + 1);
  for (let i = 1; i <= a.length; i += 1) {
    const row = new Float64Array(width + 1);
    const leftChar = a[i - 1];
    for (let j = 1; j <= width; j += 1) {
      if (leftChar === b[j - 1]) {
        row[j] = (previous[j - 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(previous[j] ?? 0, row[j - 1] ?? 0);
      }
    }
    previous = row;
  }
  return previous[width] ?? 0;
}

/**
 * Fuzzy word equality, 0..1. This is the contract's tunable part: exact match,
 * shared 4-char prefix for inflections, then a difflib-style ratio. The ratio is
 * 2*LCS/(len(a)+len(b)), which is the same "how much of the two strings lines up"
 * quantity SequenceMatcher reports and is deterministic without its heuristics.
 */
export function wordSimilarity(a: string, b: string): number {
  const left = normalizeWord(a);
  const right = normalizeWord(b);
  return tokenSimilarity(left, right);
}

/** Similarity for already-normalised tokens (inner loop of the alignment). */
function tokenSimilarity(left: string, right: string): number {
  if (left === right) return 1;
  if (left.length === 0 || right.length === 0) return 0;
  if (left.length >= 4 && right.length >= 4 && left.slice(0, 4) === right.slice(0, 4)) {
    return 0.8;
  }
  const ratio = (2 * lcsLength(left, right)) / (left.length + right.length);
  return ratio >= 0.72 ? ratio : 0;
}

/** Split any reference text into normalised tokens. */
function referenceTokens(reference: string | readonly string[]): string[] {
  const parts = typeof reference === 'string' ? reference.split(/\s+/) : reference.flatMap((line) => line.split(/\s+/));
  return parts.map(normalizeWord).filter((token) => token.length > 0);
}

// ---------------------------------------------------------------------------
// Smith-Waterman
// ---------------------------------------------------------------------------

interface PathStep {
  /** reference token index, null for an extra spoken word */
  referenceIndex: number | null;
  /** spoken word index, null for a missing reference word */
  spokenIndex: number | null;
  /** true only when the step is a positive fuzzy match */
  matched: boolean;
}

interface Alignment {
  score: number;
  path: PathStep[];
}

/** Trace move: 0 = stop, 1 = diagonal, 2 = up (missing ref word), 3 = left (extra word). */
const TRACE_STOP = 0;
const TRACE_DIAGONAL = 1;
const TRACE_MISSING = 2;
const TRACE_EXTRA = 3;

/**
 * Local alignment of one reference token list against all spoken tokens.
 * `masked[j]` removes a spoken word that a previous extraction already claimed,
 * so repeated calls find the next attempt instead of the same one.
 */
function smithWaterman(
  reference: readonly string[],
  spoken: readonly string[],
  masked: readonly boolean[],
  options: Required<Pick<TakeAlignmentOptions, 'matchWeight' | 'mismatchPenalty' | 'missingPenalty' | 'extraPenalty'>>,
): Alignment {
  const n = reference.length;
  const m = spoken.length;
  if (n === 0 || m === 0) return { score: 0, path: [] };

  const width = m + 1;
  const scores = new Float64Array((n + 1) * width);
  const trace = new Uint8Array((n + 1) * width);
  const similarity = new Float64Array(n * m);

  for (let i = 0; i < n; i += 1) {
    const ref = reference[i] ?? '';
    for (let j = 0; j < m; j += 1) {
      similarity[i * m + j] = masked[j] ? 0 : tokenSimilarity(ref, spoken[j] ?? '');
    }
  }

  let bestScore = 0;
  let bestI = 0;
  let bestJ = 0;

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const index = i * width + j;
      const match = similarity[(i - 1) * m + (j - 1)] ?? 0;
      const diagonal = (scores[(i - 1) * width + (j - 1)] ?? 0) + (match > 0 ? options.matchWeight * match : options.mismatchPenalty);
      const up = (scores[(i - 1) * width + j] ?? 0) + options.missingPenalty;
      const left = (scores[i * width + (j - 1)] ?? 0) + options.extraPenalty;

      let value = 0;
      let move: number = TRACE_STOP;
      if (diagonal > value) {
        value = diagonal;
        move = TRACE_DIAGONAL;
      }
      if (up > value) {
        value = up;
        move = TRACE_MISSING;
      }
      if (left > value) {
        value = left;
        move = TRACE_EXTRA;
      }
      scores[index] = value;
      trace[index] = move;

      // Tie-break toward the LATER position: when two attempts score the same,
      // the later one is the retake after the speaker warmed up.
      if (value > bestScore || (value === bestScore && value > 0 && (i > bestI || (i === bestI && j > bestJ)))) {
        bestScore = value;
        bestI = i;
        bestJ = j;
      }
    }
  }

  const path: PathStep[] = [];
  let i = bestI;
  let j = bestJ;
  while (i > 0 && j > 0) {
    const move = trace[i * width + j] ?? TRACE_STOP;
    if (move === TRACE_DIAGONAL) {
      path.push({ referenceIndex: i - 1, spokenIndex: j - 1, matched: (similarity[(i - 1) * m + (j - 1)] ?? 0) > 0 });
      i -= 1;
      j -= 1;
    } else if (move === TRACE_MISSING) {
      path.push({ referenceIndex: i - 1, spokenIndex: null, matched: false });
      i -= 1;
    } else if (move === TRACE_EXTRA) {
      path.push({ referenceIndex: null, spokenIndex: j - 1, matched: false });
      j -= 1;
    } else {
      break;
    }
  }

  return { score: bestScore, path: path.reverse() };
}

// ---------------------------------------------------------------------------
// attempt extraction + selection
// ---------------------------------------------------------------------------

const DEFAULTS = {
  matchWeight: 2,
  mismatchPenalty: -1,
  missingPenalty: -0.8,
  extraPenalty: -0.6,
  minScoreFloor: 3,
  minScoreRatio: 0.9,
  minMatchedFloor: 2,
  minMatchedRatio: 0.3,
  maxAttempts: 12,
} as const;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function toAttempt(
  path: readonly PathStep[],
  spoken: readonly TakeWord[],
  reference: readonly string[],
  score: number,
): TakeAttempt {
  const spokenIndexes = path
    .map((step) => step.spokenIndex)
    .filter((index): index is number => index !== null);
  const matchedSteps = path.filter((step) => step.matched);
  const first = spokenIndexes.length > 0 ? Math.min(...spokenIndexes) : 0;
  const last = spokenIndexes.length > 0 ? Math.max(...spokenIndexes) : first;
  const matched = matchedSteps.length;
  const referenceLength = reference.length;
  const firstWord = spoken[first];
  const lastWord = spoken[last];

  return {
    wordStartIndex: first,
    wordEndIndex: last,
    start: firstWord ? round3(firstWord.start) : 0,
    end: lastWord ? round3(lastWord.end) : 0,
    score: round3(score),
    matched,
    coverage: referenceLength > 0 ? round3(matched / referenceLength) : 0,
    first: matchedSteps.some((step) => step.referenceIndex === 0),
    last: matchedSteps.some((step) => step.referenceIndex === referenceLength - 1),
    extra: path
      .filter((step) => step.referenceIndex === null && step.spokenIndex !== null)
      .map((step) => spoken[step.spokenIndex as number]?.text ?? '')
      .filter((text) => text.length > 0),
    missing: path
      .filter((step) => step.referenceIndex !== null && step.spokenIndex === null)
      .map((step) => reference[step.referenceIndex as number] ?? '')
      .filter((text) => text.length > 0),
    said: spoken
      .slice(first, last + 1)
      .map((word) => word.text)
      .join(' ')
      .trim(),
  };
}

/**
 * Find every attempt at `reference` in a word-timed transcript.
 *
 * Each accepted alignment is masked out of the spoken words, then the alignment
 * runs again, so a line said four times produces four attempts instead of only
 * the highest-scoring one. Rejected alignments end the loop (there is nothing
 * else worth reporting below the gate).
 */
export function alignTakes(
  reference: string | readonly string[],
  spoken: readonly TakeWord[],
  options: TakeAlignmentOptions = {},
): TakeAlignment {
  const tokens = referenceTokens(reference);
  const n = tokens.length;
  const spokenTokens = spoken.map((word) => normalizeWord(word.text));

  const config = {
    matchWeight: options.matchWeight ?? DEFAULTS.matchWeight,
    mismatchPenalty: options.mismatchPenalty ?? DEFAULTS.mismatchPenalty,
    missingPenalty: options.missingPenalty ?? DEFAULTS.missingPenalty,
    extraPenalty: options.extraPenalty ?? DEFAULTS.extraPenalty,
  };
  const minScore = Math.max(
    options.minScoreFloor ?? DEFAULTS.minScoreFloor,
    (options.minScoreRatio ?? DEFAULTS.minScoreRatio) * n,
  );
  const minMatched = Math.max(
    options.minMatchedFloor ?? DEFAULTS.minMatchedFloor,
    (options.minMatchedRatio ?? DEFAULTS.minMatchedRatio) * n,
  );
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? DEFAULTS.maxAttempts));

  const attempts: TakeAttempt[] = [];
  if (n === 0 || spoken.length === 0) {
    return { reference: tokens, attempts, best: null, bestExpanded: null };
  }

  const masked = new Array<boolean>(spoken.length).fill(false);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const alignment = smithWaterman(tokens, spokenTokens, masked, config);
    const matched = alignment.path.filter((step) => step.matched).length;
    if (alignment.score < minScore || matched < minMatched) break;

    const indexes = alignment.path
      .map((step) => step.spokenIndex)
      .filter((index): index is number => index !== null);
    if (indexes.length === 0) break;
    const first = Math.min(...indexes);
    const last = Math.max(...indexes);
    for (let index = first; index <= last; index += 1) masked[index] = true;
    attempts.push(toAttempt(alignment.path, spoken, tokens, alignment.score));
  }

  attempts.sort((a, b) => a.start - b.start || a.wordStartIndex - b.wordStartIndex);
  const best = pickBestTake(attempts);
  return {
    reference: tokens,
    attempts,
    best,
    bestExpanded: best ? expandTakeToWordBoundaries(best, spoken, options.expansion) : null,
  };
}

/**
 * Best attempt by score; on a tie the later take wins. `attempts` order does not
 * matter, so this is safe to call on attempts from anywhere.
 */
export function pickBestTake(attempts: readonly TakeAttempt[]): TakeAttempt | null {
  let best: TakeAttempt | null = null;
  for (const attempt of attempts) {
    if (
      best === null ||
      attempt.score > best.score ||
      (attempt.score === best.score && attempt.start > best.start)
    ) {
      best = attempt;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// expansion to word boundaries
// ---------------------------------------------------------------------------

/**
 * Grow an accepted attempt to the first/last word boundary plus a lead and a
 * tail. The wider 0.15 s lead and 0.30 s tail are only used when the gap before
 * or after the attempt is large enough that the extra breath cannot swallow a
 * neighbouring word — otherwise the shorter 0.10 / 0.20 keeps the take honest.
 */
export function expandTakeToWordBoundaries(
  take: Pick<TakeAttempt, 'wordStartIndex' | 'wordEndIndex'>,
  spoken: readonly TakeWord[],
  options: TakeExpansionOptions = {},
): ExpandedTake | null {
  const firstWord = spoken[take.wordStartIndex];
  const lastWord = spoken[take.wordEndIndex];
  if (!firstWord || !lastWord) return null;

  const leadSec = Math.max(0, options.leadSec ?? 0.1);
  const maxLeadSec = Math.max(leadSec, options.maxLeadSec ?? 0.15);
  const tailSec = Math.max(0, options.tailSec ?? 0.2);
  const maxTailSec = Math.max(tailSec, options.maxTailSec ?? 0.3);
  const leadRoomSec = Math.max(0, options.leadRoomSec ?? 0.2);
  const tailRoomSec = Math.max(0, options.tailRoomSec ?? 0.25);

  const previous = spoken[take.wordStartIndex - 1];
  const next = spoken[take.wordEndIndex + 1];
  const hasLeadRoom = !previous || firstWord.start - previous.end >= leadRoomSec;
  const hasTailRoom = !next || next.start - lastWord.end >= tailRoomSec;
  const usedLead = hasLeadRoom ? maxLeadSec : leadSec;
  const usedTail = hasTailRoom ? maxTailSec : tailSec;

  let start = Math.max(0, firstWord.start - usedLead);
  let end = lastWord.end + usedTail;
  const durationSec = options.durationSec;
  if (durationSec !== undefined && Number.isFinite(durationSec)) end = Math.min(end, durationSec);
  if (end < start) end = start;

  return {
    start: round3(start),
    end: round3(end),
    leadSec: round3(usedLead),
    tailSec: round3(usedTail),
    speechStart: round3(firstWord.start),
    speechEnd: round3(lastWord.end),
  };
}