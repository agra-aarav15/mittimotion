/**
 * Dossier compression: turn a long source into a compact brief.
 *
 * A 40-minute video can produce ~900 shots, ~5000 transcript segments and tens
 * of thousands of audio samples. No model will read that, and sending it would
 * be slow and expensive. This module keeps the *shape* of the source and throws
 * away the rest, inside a token budget.
 *
 * Strategy, in priority order (most useful first, so the budget cuts from the
 * bottom):
 *   1. header      — duration, aspect, which analyses are available
 *   2. candidates  — the scored moments, with reasons (this is the signal)
 *   3. shots       — a sampled shot table (evenly spaced when too long)
 *   4. transcript  — the highest-value segments, sampled evenly when too long
 *   5. audio       — silences and peaks, summarised rather than listed
 *
 * Pure and deterministic: same input, byte-identical output.
 */
import type { AutoCutAnalysis, AutoCutConstraints } from './types';

/** Rough tokens-per-character for English text. Conservative on purpose. */
const CHARS_PER_TOKEN = 4;

export interface CompressOptions {
  tokenBudget?: number;
  /** cap on transcript segments before sampling */
  maxTranscriptSegments?: number;
  /** cap on shots before sampling */
  maxShots?: number;
  /** cap on candidate moments */
  maxMoments?: number;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Seconds -> "m:ss.d", the notation editors read fastest. */
export function timecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
}

/**
 * Evenly sample `items` down to at most `limit`, always keeping the first and
 * last. Deterministic: no randomness, so the same source always compresses the
 * same way and diffs stay meaningful.
 */
export function sampleEvenly<T>(items: T[], limit: number): T[] {
  if (limit <= 0) return [];
  if (items.length <= limit) return items.slice();
  if (limit === 1) return [items[0]];
  const out: T[] = [];
  const step = (items.length - 1) / (limit - 1);
  for (let i = 0; i < limit; i += 1) {
    out.push(items[Math.round(i * step)]);
  }
  return out;
}

function headerBlock(analysis: AutoCutAnalysis, constraints: AutoCutConstraints, sourceName: string): string {
  const lines: string[] = [];
  lines.push(`SOURCE: ${sourceName}`);
  lines.push(`LENGTH: ${timecode(analysis.duration)} (${Math.round(analysis.duration)}s)`);
  lines.push(`SHOTS: ${analysis.shots.length}`);
  lines.push(`TRANSCRIPT: ${analysis.transcript ? `${analysis.transcript.length} segments` : 'unavailable'}`);
  lines.push(`AUDIO EVENTS: ${analysis.audioEvents.length}`);
  const ask = constraints.targetDurationSec
    ? `TARGET: about ${constraints.targetDurationSec}s of output`
    : 'TARGET: model decides, keep it tight';
  lines.push(ask);
  if (constraints.style && constraints.style !== 'unknown') lines.push(`STYLE: ${constraints.style}`);
  if (constraints.aspect) lines.push(`FRAME: ${constraints.aspect}`);
  lines.push(`CAPTIONS: ${constraints.captions ? 'yes' : 'no'}`);
  if (analysis.warnings.length > 0) lines.push(`LIMITS: ${analysis.warnings.join('; ')}`);
  return lines.join('\n');
}

function momentsBlock(analysis: AutoCutAnalysis, maxMoments: number): string {
  if (analysis.moments.length === 0) return '';
  const top = [...analysis.moments].sort((a, b) => b.score - a.score).slice(0, maxMoments);
  const rows = top.map(
    (moment, index) =>
      `${index + 1}. ${timecode(moment.start)} +${moment.duration.toFixed(1)}s score=${moment.score.toFixed(2)}${
        moment.title ? ` "${moment.title}"` : ''
      } — ${moment.reason}`,
  );
  return `CANDIDATE MOMENTS (best first)\n${rows.join('\n')}`;
}

function shotsBlock(analysis: AutoCutAnalysis, maxShots: number): string {
  if (analysis.shots.length === 0) return '';
  const kept = sampleEvenly(analysis.shots, maxShots);
  const rows: string[] = [];
  for (let i = 0; i < kept.length; i += 1) {
    const start = kept[i];
    const next = i + 1 < kept.length ? kept[i + 1] : analysis.duration;
    const length = Math.max(0, next - start);
    rows.push(`${timecode(start)} len ${length.toFixed(1)}s`);
  }
  const sampled = kept.length < analysis.shots.length ? ` (sampled ${kept.length} of ${analysis.shots.length})` : '';
  return `SHOT TABLE${sampled}\n${rows.join('\n')}`;
}

function transcriptBlock(analysis: AutoCutAnalysis, maxSegments: number): string {
  const segments = analysis.transcript;
  if (!segments || segments.length === 0) return '';
  // Prefer longer segments: they carry more meaning per line, and the model is
  // choosing beats rather than reading a script.
  const byValue = segments
    .map((segment, index) => ({ segment, index, weight: segment.text.trim().length }))
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, maxSegments)
    .sort((a, b) => a.index - b.index);
  const rows = byValue.map((entry) => {
    const text = entry.segment.text.trim().replace(/\s+/g, ' ').slice(0, 180);
    return `[${timecode(entry.segment.start)}-${timecode(entry.segment.end)}] ${text}`;
  });
  const sampled = byValue.length < segments.length ? ` (best ${byValue.length} of ${segments.length})` : '';
  return `TRANSCRIPT${sampled}\n${rows.join('\n')}`;
}

function audioBlock(analysis: AutoCutAnalysis): string {
  if (analysis.audioEvents.length === 0) return '';
  const silences = analysis.audioEvents.filter((event) => event.kind === 'silence');
  const peaks = analysis.audioEvents.filter((event) => event.kind === 'peak');
  const lines: string[] = [];
  if (silences.length > 0) {
    const samples = sampleEvenly(silences, 12).map((event) => timecode(event.time));
    lines.push(`silences at ${samples.join(', ')}${silences.length > samples.length ? ` (+${silences.length - samples.length} more)` : ''}`);
  }
  if (peaks.length > 0) {
    const samples = sampleEvenly(peaks, 12).map((event) => `${timecode(event.time)}(${event.strength.toFixed(2)})`);
    lines.push(`energy peaks at ${samples.join(', ')}${peaks.length > samples.length ? ` (+${peaks.length - samples.length} more)` : ''}`);
  }
  return lines.length > 0 ? `AUDIO\n${lines.join('\n')}` : '';
}

/**
 * Build the dossier. Sections are added while they fit; when the budget is
 * exhausted the lower-priority sections shrink rather than disappear entirely,
 * so the model always sees at least a sample of each layer.
 */
export function compressAnalysis(
  analysis: AutoCutAnalysis,
  constraints: AutoCutConstraints,
  sourceName: string,
  options: CompressOptions = {},
): string {
  const budget = Math.max(400, options.tokenBudget ?? 6000);
  const maxChars = budget * CHARS_PER_TOKEN;

  const limits = {
    maxMoments: options.maxMoments ?? 40,
    maxShots: options.maxShots ?? 160,
    maxTranscriptSegments: options.maxTranscriptSegments ?? 200,
  };

  const header = headerBlock(analysis, constraints, sourceName);
  const usedAfterHeader = header.length;

  // Build each section at full size, then shrink in priority order if needed.
  let moments = momentsBlock(analysis, limits.maxMoments);
  let shots = shotsBlock(analysis, limits.maxShots);
  let transcript = transcriptBlock(analysis, limits.maxTranscriptSegments);
  const audio = audioBlock(analysis);

  const total = usedAfterHeader + moments.length + shots.length + transcript.length + audio.length;
  if (total > maxChars) {
    // Shrink the biggest, least critical sections first.
    const overflow = total - maxChars;
    const transcriptCut = Math.min(overflow, Math.max(0, transcript.length - Math.floor(maxChars * 0.15)));
    if (transcriptCut > 0) transcript = transcript.slice(0, transcript.length - transcriptCut);
    const remaining = overflow - transcriptCut;
    if (remaining > 0) {
      const shotsCut = Math.min(remaining, Math.max(0, shots.length - Math.floor(maxChars * 0.1)));
      shots = shots.slice(0, shots.length - shotsCut);
    }
    // Moments and audio are the signal; truncate by whole lines only as a last resort.
  }

  const sections = [header, moments, shots, transcript, audio].filter((section) => section.length > 0);
  let dossier = sections.join('\n\n');

  // Final guard: never exceed the character budget, and cut on a line boundary
  // so the model never sees half a timestamp.
  if (dossier.length > maxChars) {
    const clipped = dossier.slice(0, maxChars);
    const lastNewline = clipped.lastIndexOf('\n');
    dossier = `${clipped.slice(0, lastNewline > 0 ? lastNewline : maxChars)}\n[truncated to fit context]`;
  }
  return dossier;
}