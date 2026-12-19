/**
 * Type-fitting helpers from `src/motion/draw.ts`, pinned at the seams the
 * studio look depends on: no half-word ellipsis, and no stranded runt line
 * under a wrapped display headline.
 */
import { describe, expect, it } from 'vitest';
import { fitText, measureText, truncateText } from '../draw';
import { FakeCanvasContext } from '@/core/__tests__/testUtils';

const FONT = { size: 40, weight: 600 };

describe('truncateText', () => {
  it('returns text verbatim when it already fits', () => {
    const ctx = new FakeCanvasContext();
    expect(truncateText(ctx.asCtx(), 'EPISODE 04', 1000, FONT)).toBe('EPISODE 04');
  });

  it('ends an overlong string in a single ellipsis inside the measure', () => {
    const ctx = new FakeCanvasContext();
    const out = truncateText(ctx.asCtx(), 'A FILM BY AARAV AGRAWAL', 200, FONT);
    expect(out.endsWith('…')).toBe(true);
    expect(out.endsWith('……')).toBe(false);
    expect(out).toBe(out.trimEnd());
    expect(measureText(ctx.asCtx(), out, FONT)).toBeLessThanOrEqual(200);
  });

  it('returns an empty string for empty text or a non-positive measure', () => {
    const ctx = new FakeCanvasContext();
    expect(truncateText(ctx.asCtx(), '', 100, FONT)).toBe('');
    expect(truncateText(ctx.asCtx(), 'ONE', 0, FONT)).toBe('');
  });
});

describe('fitText runt-line guard', () => {
  const options = { maxWidth: 420, maxLines: 2, startSize: 48, minSize: 12, weight: 620 };

  it('redistributes words so the last line is not a single runt', () => {
    const ctx = new FakeCanvasContext();
    const layout = fitText(ctx.asCtx(), 'CUT ON THE BEAT', options);
    const lastLine = layout.lines[layout.lines.length - 1].trim();
    expect(lastLine.split(/\s+/).length).toBeGreaterThan(1);
    // The guard must not buy balance by shrinking the type or adding a line.
    expect(layout.size).toBe(options.startSize);
    expect(layout.lines.length).toBeLessThanOrEqual(options.maxLines);
    for (const line of layout.lines) {
      expect(measureText(ctx.asCtx(), line, { size: layout.size, weight: options.weight })).toBeLessThanOrEqual(
        options.maxWidth,
      );
    }
  });

  it('leaves an already-balanced two-line layout alone', () => {
    const ctx = new FakeCanvasContext();
    const layout = fitText(ctx.asCtx(), 'CUT ON\nTHE BEAT', options);
    expect(layout.lines).toEqual(['CUT ON', 'THE BEAT']);
    expect(layout.size).toBe(options.startSize);
  });
});