import { describe, expect, it, vi } from 'vitest';
import {
  BOUNCE_ACTIVE_SCALE,
  HORMOZI_ACTIVE_SCALE,
  computeBounceScale,
  drawCaptionClip,
  formatSrt,
  formatVtt,
  layoutCaptionCue,
} from '../render/captions';
import { createClip, createDefaultProject } from '../project';
import { DEFAULT_CAPTION_STYLE } from '../types';
import type { CaptionPresetId, CaptionStyle, Clip, Project } from '../types';
import { DEFAULT_FRAME, FakeCanvasContext } from './testUtils';

class RichFakeCanvasContext extends FakeCanvasContext {
  roundRectCalls: Array<[number, number, number, number, number]> = [];
  strokeTextCalls: Array<{ text: string; x: number; y: number; strokeStyle: unknown; lineWidth: number; shadowBlur: number }> = [];
  fillCalls = 0;

  roundRect(x: number, y: number, w: number, h: number, r: number): void {
    this.roundRectCalls.push([x, y, w, h, r]);
  }
  fill(): void {
    this.fillCalls += 1;
  }
  strokeText(text: string, x: number, y: number): void {
    this.strokeTextCalls.push({
      text,
      x,
      y,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      shadowBlur: this.shadowBlur,
    });
  }
}

function makeProject(): Project {
  const project = createDefaultProject('Caption test');
  project.settings.width = DEFAULT_FRAME.width;
  project.settings.height = DEFAULT_FRAME.height;
  return project;
}

function makeCaptionClip(preset: CaptionPresetId, stylePatch: Partial<CaptionStyle> = {}): Clip {
  return createClip({
    id: 'clip-cap',
    trackId: 'caption',
    kind: 'caption',
    start: 0,
    duration: 5,
    caption: {
      style: {
        ...DEFAULT_CAPTION_STYLE,
        preset,
        highlightColor: '#ff6a1a',
        ...stylePatch,
      },
      cues: [
        {
          start: 1.0,
          end: 2.5,
          text: 'ship it fast',
          words: [
            { start: 1.0, end: 1.5, text: 'ship' },
            { start: 1.5, end: 2.0, text: 'it' },
            { start: 2.0, end: 2.5, text: 'fast' },
          ],
        },
      ],
    },
  });
}

describe('Hormozi & Bounce caption rendering', () => {
  it('renders hormozi preset in uppercase with 1.18x pop, pill highlight, outline & shadow', () => {
    const project = makeProject();
    const clip = makeCaptionClip('hormozi', { uppercase: false });
    const ctx = new RichFakeCanvasContext();

    const rects = drawCaptionClip(
      ctx as unknown as CanvasRenderingContext2D,
      clip,
      1.6, // "it" is active
      project,
      DEFAULT_FRAME,
    );

    expect(rects).toHaveLength(1);

    // Forced uppercase in Hormozi preset
    const texts = ctx.opsOfType('fillText').map((op) => op.args[0]);
    expect(texts).toEqual(['SHIP', 'IT', 'FAST']);

    // Active word pops at 1.18x scale
    const scaleOps = ctx.opsOfType('scale');
    expect(scaleOps.some((op) => op.args[0] === HORMOZI_ACTIVE_SCALE && op.args[1] === HORMOZI_ACTIVE_SCALE)).toBe(true);

    // Bright rounded pill rendered behind the active word
    expect(ctx.roundRectCalls.length).toBeGreaterThanOrEqual(1);
    expect(ctx.fillCalls).toBeGreaterThanOrEqual(1);

    // Dark stroke outline + drop shadow on words
    expect(ctx.strokeTextCalls.map((c) => c.text)).toEqual(['SHIP', 'IT', 'FAST']);
    expect(ctx.strokeTextCalls.every((c) => c.strokeStyle === '#0a0a0c' && c.lineWidth >= 2 && c.shadowBlur > 0)).toBe(
      true,
    );
  });

  it('computes deterministic overshoot curve 0.84 -> 1.04 -> 1.0 for bounce preset', () => {
    expect(computeBounceScale(0, 0.22)).toBeCloseTo(0.84, 3);
    expect(computeBounceScale(0.22 * 0.65, 0.22)).toBeCloseTo(1.04, 3);
    expect(computeBounceScale(0.22, 0.22)).toBeCloseTo(1.0, 3);
    expect(computeBounceScale(1.0, 0.22)).toBeCloseTo(1.0, 3);
  });

  it('renders bounce preset with overshoot scale and active word highlight', () => {
    const project = makeProject();
    const clip = makeCaptionClip('bounce', { highlightColor: '#22d3ee' });
    const ctx = new RichFakeCanvasContext();

    // At t = 1.0 + 0.22 * 0.65 = 1.143s, bounce hits ~1.04x peak and "ship" is active
    drawCaptionClip(
      ctx as unknown as CanvasRenderingContext2D,
      clip,
      1.143,
      project,
      DEFAULT_FRAME,
    );

    const scaleOps = ctx.opsOfType('scale');
    expect(scaleOps.some((op) => Math.abs((op.args[0] as number) - 1.04) < 0.01)).toBe(true);
    expect(scaleOps.some((op) => op.args[0] === BOUNCE_ACTIVE_SCALE)).toBe(true);

    const shipFill = ctx.opsOfType('fillText').find((op) => op.args[0] === 'ship');
    expect(shipFill?.state.fillStyle).toBe('#22d3ee');
  });

  it('degrades cleanly on minimal Canvas2D mocks lacking roundRect/strokeText', () => {
    const project = makeProject();
    const clip = makeCaptionClip('hormozi');
    const minimalCtx = new FakeCanvasContext();
    const rects = drawCaptionClip(minimalCtx.asCtx(), clip, 1.6, project, DEFAULT_FRAME);
    expect(rects).toHaveLength(1);
    expect(minimalCtx.opsOfType('fillRect').length).toBeGreaterThanOrEqual(1);
    expect(minimalCtx.opsOfType('fillText')).toHaveLength(3);
  });

  it('synthesizes word timings when a hormozi cue has no explicit words array', () => {
    const project = makeProject();
    const clip = makeCaptionClip('hormozi');
    delete clip.caption!.cues[0].words;
    const ctx = new RichFakeCanvasContext();

    drawCaptionClip(ctx as unknown as CanvasRenderingContext2D, clip, 1.1, project, DEFAULT_FRAME);
    expect(ctx.roundRectCalls).toHaveLength(1);
    expect(ctx.opsOfType('fillText').map((o) => o.args[0])).toEqual(['SHIP', 'IT', 'FAST']);
  });
});

describe('caption line building', () => {
  function cueOf(text: string, overrides: { start?: number; end?: number; words?: Array<{ start: number; end: number; text: string }> } = {}) {
    return {
      start: overrides.start ?? 0,
      end: overrides.end ?? 4,
      text,
      ...(overrides.words ? { words: overrides.words } : {}),
    };
  }

  function lineTexts(ctx: FakeCanvasContext, cue: ReturnType<typeof cueOf>, maxBlockWidthPx: number): string[][] {
    const layout = layoutCaptionCue(
      ctx.asCtx(),
      cue,
      { ...DEFAULT_CAPTION_STYLE, preset: 'clean' },
      DEFAULT_FRAME,
      0,
      1,
      maxBlockWidthPx,
    );
    return layout.lines.map((line) => line.tokens.map((token) => token.text));
  }

  it('drops punctuation-only tokens instead of letting them start a line', () => {
    const ctx = new FakeCanvasContext();
    const cue = cueOf('ship it — fast', {
      words: [
        { start: 0, end: 1, text: 'ship' },
        { start: 1, end: 2, text: 'it' },
        { start: 2, end: 3, text: '—' },
        { start: 3, end: 4, text: 'fast' },
      ],
    });
    const lines = lineTexts(ctx, cue, DEFAULT_FRAME.width * 0.9);
    expect(lines.flat()).toEqual(['ship', 'it', 'fast']);
  });

  it('pulls the preceding word down when the last line is a one-word orphan', () => {
    const ctx = new FakeCanvasContext();
    // 64px type measures 32px per character, so the 321px measure greedily
    // fills "one two" and strands "three"; carrying "two" down fits at 288px.
    const lines = lineTexts(ctx, cueOf('one two three'), 360);
    expect(lines).toEqual([['one'], ['two', 'three']]);
  });

  it('keeps the wrap untouched when the orphan pair does not fit', () => {
    const ctx = new FakeCanvasContext();
    // A 251px measure fits "one two" greedily, and "two three" (288px) is too
    // wide to carry, so the runt line has to stay.
    const lines = lineTexts(ctx, cueOf('one two three'), 290);
    expect(lines).toEqual([['one', 'two'], ['three']]);
  });
});

describe('caption cue exit and look-ahead', () => {
  function alphaOf(ctx: FakeCanvasContext, text: string): number | undefined {
    return ctx.opsOfType('fillText').find((op) => op.args[0] === text)?.state.globalAlpha;
  }

  it('fades a cue out over its last tenth instead of dropping it on the next frame', () => {
    const project = makeProject();
    const clip = makeCaptionClip('clean');
    // Cue 1.0-2.5, exit ramp 0.18s: starts at 2.32, half way at 2.41.
    const midCtx = new FakeCanvasContext();
    drawCaptionClip(midCtx.asCtx(), clip, 2.41, project, DEFAULT_FRAME);
    const settledCtx = new FakeCanvasContext();
    drawCaptionClip(settledCtx.asCtx(), clip, 2.0, project, DEFAULT_FRAME);

    const settled = alphaOf(settledCtx, 'fast');
    const mid = alphaOf(midCtx, 'fast');
    expect(settled).toBeDefined();
    expect(mid).toBeDefined();
    expect(mid!).toBeGreaterThan(0);
    expect(mid!).toBeLessThan(settled!);

    // 20ms before the cue ends the type is all but gone, so the hard cut to
    // "nothing" is invisible.
    const tailCtx = new FakeCanvasContext();
    drawCaptionClip(tailCtx.asCtx(), clip, 2.499, project, DEFAULT_FRAME);
    expect(alphaOf(tailCtx, 'fast')!).toBeLessThan(0.05);
  });

  it('draws only the look-ahead horizon, not the whole unspoken cue', () => {
    const project = makeProject();
    const clip = makeCaptionClip('clean');
    const ctx = new FakeCanvasContext();
    // At 1.4s "ship" is active, "it" is 0.1s away (inside the horizon) and
    // "fast" is 0.6s away (outside it).
    drawCaptionClip(ctx.asCtx(), clip, 1.4, project, DEFAULT_FRAME);
    expect(ctx.opsOfType('fillText').map((op) => op.args[0])).toEqual(['ship', 'it']);
    expect(alphaOf(ctx, 'it')!).toBeLessThan(0.5);
  });

  it('keeps the full look-ahead inside a caption plate, where the box frames it', () => {
    const project = makeProject();
    const clip = makeCaptionClip('clean', { background: '#101012' });
    const ctx = new FakeCanvasContext();
    drawCaptionClip(ctx.asCtx(), clip, 1.4, project, DEFAULT_FRAME);
    expect(ctx.opsOfType('fillText').map((op) => op.args[0])).toEqual(['ship', 'it', 'fast']);
  });
});

describe('formatSrt and formatVtt', () => {
  const sampleCues = [
    { start: 1.5, end: 3.25, text: 'Second cue' },
    { start: 0.05, end: 1.2, text: 'First cue' },
    { start: 65.9999, end: 3661.5, text: 'Hour rollover cue' },
  ];

  it('exports valid SubRip (.srt) sorted by start time with comma milliseconds', () => {
    const srt = formatSrt(sampleCues);
    expect(srt).toBe(
      [
        '1\n00:00:00,050 --> 00:00:01,200\nFirst cue',
        '2\n00:00:01,500 --> 00:00:03,250\nSecond cue',
        '3\n00:01:06,000 --> 01:01:01,500\nHour rollover cue',
      ].join('\n\n') + '\n',
    );
  });

  it('exports valid WebVTT (.vtt) with WEBVTT header and dot milliseconds', () => {
    const vtt = formatVtt(sampleCues);
    expect(vtt).toBe(
      'WEBVTT\n\n' +
        [
          '00:00:00.050 --> 00:00:01.200\nFirst cue',
          '00:00:01.500 --> 00:00:03.250\nSecond cue',
          '00:01:06.000 --> 01:01:01.500\nHour rollover cue',
        ].join('\n\n') +
        '\n',
    );
  });

  it('handles empty or invalid cue lists safely', () => {
    expect(formatSrt([])).toBe('');
    expect(formatVtt([])).toBe('WEBVTT\n');
    expect(formatSrt([{ start: 2, end: 1, text: 'bad' }, { start: 0, end: 1, text: '   ' }])).toBe('');
    expect(vi.isMockFunction(vi.fn())).toBe(true);
  });
});
