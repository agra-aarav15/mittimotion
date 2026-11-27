/**
 * Sentence-boundary snapping for Auto Clips.
 *
 * Model-picked cut points land mid-word or mid-sentence: a clip that opens on
 * "...because it" sounds broken even when both timestamps are technically inside
 * speech. This module pulls a boundary onto spoken sentences:
 *
 *   start -> the sentence-start word (or at worst a word edge, never mid-word)
 *   end   -> the next sentence end, but only when it is within 3s
 *   both  -> 300ms of padding so the cut does not clip the first/last phoneme
 *   span  -> clamped into a 5-60s window
 *
 * It only reads word timings in the shape `transcriptionSegment.words` already
 * has, and degrades to a no-op when there are none, so callers can pass analysis
 * of any quality without checking first.
 */
import type { TranscriptionSegment } from '../types';

/** Word timing shape produced by src/ai/analysis/localWhisper.ts. */
export interface SpeechWord {
  start: number;
  end: number;
  text: string;
}

/** Breathing room added on each snapped side. */
export const SNAP_PAD_SEC = 0.3;
/** How far ahead the cut may travel to reach a sentence end. */
export const SNAP_EXTEND_SEC = 3;
export const SNAP_MIN_SEC = 5;
export const SNAP_MAX_SEC = 60;

export type StartSnap = 'sentence' | 'word' | 'none';

export interface BoundarySnapInput {
  start: number;
  end: number;
  /** flat word timings; takes precedence when present */
  words?: readonly SpeechWord[];
  /** Whisper segments carrying `.words`; used when `words` is absent */
  transcript?: readonly TranscriptionSegment[];
  /** analysed source length, so a clamp never runs past the media */
  sourceDuration?: number;
}

export interface BoundarySnapOptions {
  padSec?: number;
  extendSec?: number;
  minDurationSec?: number;
  maxDurationSec?: number;
}

export interface SnappedSpan {
  start: number;
  end: number;
  duration: number;
  startSnappedTo: StartSnap;
  /** the end was pushed later to land on a sentence end */
  extendedEnd: boolean;
  /** the 5-60s window or the source end changed the duration */
  clamped: boolean;
  /** false when neither boundary moved */
  applied: boolean;
  /** one line listing every move, in plain words */
  reason: string;
}

interface TimedWord extends SpeechWord {
  /** first word of a Whisper segment */
  segmentStart: boolean;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function collectWords(input: BoundarySnapInput): TimedWord[] {
  const words: TimedWord[] = [];
  const push = (word: SpeechWord, segmentStart: boolean): void => {
    const start = Number.isFinite(word.start) ? Math.max(0, word.start) : NaN;
    const end = Number.isFinite(word.end) ? word.end : NaN;
    const text = typeof word.text === 'string' ? word.text : '';
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    words.push({ start, end, text, segmentStart });
  };

  if (input.words && input.words.length > 0) {
    for (const word of input.words) push(word, false);
  } else if (input.transcript && input.transcript.length > 0) {
    for (const segment of input.transcript) {
      (segment.words ?? []).forEach((word, index) => push(word, index === 0));
    }
  }

  return words.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Trailing quotes and brackets do not stop a full stop from ending a sentence. */
function endsSentence(text: string): boolean {
  const trimmed = text.trim().replace(/["'”’)\]]+$/g, '');
  return /[.?!]$/.test(trimmed);
}

function noOpSpan(start: number, end: number): SnappedSpan {
  return {
    start: round3(start),
    end: round3(end),
    duration: round3(Math.max(0, end - start)),
    startSnappedTo: 'none',
    extendedEnd: false,
    clamped: false,
    applied: false,
    reason: 'no word timings; boundaries left as given',
  };
}

/**
 * Snap one clip span onto speech. Boundaries that already sit on sentence edges
 * are returned untouched; `applied` reports whether anything moved.
 */
export function snapBoundaries(input: BoundarySnapInput, options: BoundarySnapOptions = {}): SnappedSpan {
  const padSec = Math.max(0, options.padSec ?? SNAP_PAD_SEC);
  const extendSec = Math.max(0, options.extendSec ?? SNAP_EXTEND_SEC);
  const minDurationSec = Math.max(0, options.minDurationSec ?? SNAP_MIN_SEC);
  const maxDurationSec = Math.max(minDurationSec, options.maxDurationSec ?? SNAP_MAX_SEC);
  const sourceDuration = input.sourceDuration && input.sourceDuration > 0 ? input.sourceDuration : undefined;

  const requestedStart = Number.isFinite(input.start) ? Math.max(0, input.start) : 0;
  const requestedEnd = Number.isFinite(input.end) ? Math.max(requestedStart, input.end) : requestedStart;

  const words = collectWords(input);
  if (words.length === 0) return noOpSpan(requestedStart, requestedEnd);

  // A word starts a sentence when it opens the recording, opens a Whisper
  // segment (the model often drops punctuation there), or follows a full stop.
  const sentenceStarts = words.map(
    (word, index) => index === 0 || word.segmentStart || endsSentence(words[index - 1].text),
  );

  const notes: string[] = [];

  // --- start -------------------------------------------------------------
  let start = requestedStart;
  let startSnappedTo: StartSnap = 'none';
  let startAnchored = false;

  // First word still audible at the cut. In a silence gap this is the next word,
  // which is where speech should begin again if it is close.
  const firstAudible = words.findIndex((word) => word.end > requestedStart + 0.001);
  if (firstAudible >= 0 && words[firstAudible].start <= requestedEnd + 0.001) {
    let sentenceStart = -1;
    for (let index = firstAudible; index >= 0; index -= 1) {
      if (sentenceStarts[index]) {
        sentenceStart = index;
        break;
      }
    }
    // Only move within the extend window in either direction: reaching back for
    // a sentence that began long before the cut would steal seconds of the clip,
    // and jumping forward over a long silence would start it after the action.
    if (sentenceStart >= 0 && Math.abs(requestedStart - words[sentenceStart].start) <= extendSec) {
      start = words[sentenceStart].start;
      startSnappedTo = 'sentence';
    } else if (Math.abs(requestedStart - words[firstAudible].start) <= extendSec) {
      start = words[firstAudible].start;
      startSnappedTo = 'word';
    }
    if (startSnappedTo !== 'none') {
      startAnchored = true;
      notes.push(
        startSnappedTo === 'sentence'
          ? `start moved to the sentence start at ${round3(start)}s`
          : `start moved to the word edge at ${round3(start)}s`,
      );
    }
  }

  // --- end ---------------------------------------------------------------
  let end = requestedEnd;
  let extendedEnd = false;
  let endAnchored = false;

  let lastAudible = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (words[index].start < requestedEnd - 0.001) lastAudible = index;
  }
  if (lastAudible >= 0) {
    endAnchored = true;
    const wordEdge = words[lastAudible].end;
    let sentenceEnd = -1;
    for (let index = lastAudible; index < words.length; index += 1) {
      const word = words[index];
      if (!endsSentence(word.text)) continue;
      // Sentence ends behind the cut are already paid for; only look ahead.
      if (word.end < requestedEnd - 0.001) continue;
      if (word.end - requestedEnd > extendSec) break;
      sentenceEnd = index;
      break;
    }
    if (sentenceEnd >= 0 && words[sentenceEnd].end > wordEdge + 0.001) {
      end = words[sentenceEnd].end;
      extendedEnd = true;
      notes.push(`end extended to the sentence end at ${round3(end)}s`);
    } else {
      end = wordEdge;
      if (Math.abs(end - requestedEnd) > 0.001) {
        notes.push(`end moved to the word edge at ${round3(end)}s`);
      }
    }
  }

  // --- pad ---------------------------------------------------------------
  if (startAnchored && padSec > 0) {
    start = Math.max(0, start - padSec);
    notes.push(`${padSec}s pad`);
  }
  if (endAnchored && padSec > 0) {
    end += padSec;
  }

  // --- clamp -------------------------------------------------------------
  let clamped = false;
  if (end - start < minDurationSec) {
    end = start + minDurationSec;
    clamped = true;
    notes.push(`extended to the ${minDurationSec}s minimum`);
  }
  if (end - start > maxDurationSec) {
    end = start + maxDurationSec;
    clamped = true;
    notes.push(`trimmed to the ${maxDurationSec}s maximum`);
  }
  if (sourceDuration !== undefined && end > sourceDuration) {
    end = sourceDuration;
    clamped = true;
    notes.push('source ends before the asked-for span');
  }
  if (sourceDuration !== undefined && end - start < minDurationSec - 0.001) {
    notes.push(`source ends at ${round3(sourceDuration)}s, under the ${minDurationSec}s minimum`);
  }

  start = round3(start);
  end = round3(Math.max(start, end));
  const duration = round3(Math.max(0, end - start));
  const applied = Math.abs(start - requestedStart) > 0.0005 || Math.abs(end - requestedEnd) > 0.0005;

  return {
    start,
    end,
    duration,
    startSnappedTo,
    extendedEnd,
    clamped,
    applied,
    reason: notes.length > 0 ? notes.join('; ') : 'boundaries already on the sentence edges',
  };
}