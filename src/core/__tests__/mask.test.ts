import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyChromaKey, applyMask, chromaKeyColor, chromaKeyDistance } from '../render/mask';
import type { ChromaKey, Mask } from '../types';
import { fillSolid, installPixelScratchFactory, PixelCanvasContext, pixelAt } from './pixelCanvas';

let teardown: () => void;

beforeEach(() => {
  teardown = installPixelScratchFactory();
});

afterEach(() => {
  teardown();
});

const WIDTH = 32;
const HEIGHT = 32;

function baseMask(overrides: Partial<Mask> = {}): Mask {
  return {
    shape: 'ellipse',
    x: 0.5,
    y: 0.5,
    w: 0.5,
    h: 0.5,
    feather: 0,
    roundness: 0,
    rotation: 0,
    angle: 0,
    invert: false,
    ...overrides,
  };
}

function filled(color = '#ff0000'): PixelCanvasContext {
  const ctx = new PixelCanvasContext(WIDTH, HEIGHT);
  fillSolid(ctx, color);
  return ctx;
}

function chroma(overrides: Partial<ChromaKey> = {}): ChromaKey {
  return {
    enabled: true,
    color: 'green',
    custom: '#00b140',
    tolerance: 0.2,
    softness: 0.1,
    spill: 0.8,
    choke: 0,
    ...overrides,
  };
}

describe('applyMask', () => {
  it('keeps the centre and removes the corners for an ellipse', () => {
    const ctx = filled();
    applyMask(ctx, WIDTH, HEIGHT, baseMask());
    expect(pixelAt(ctx, WIDTH / 2, HEIGHT / 2).a).toBe(255);
    expect(pixelAt(ctx, 0, 0).a).toBe(0);
    expect(pixelAt(ctx, WIDTH - 1, HEIGHT - 1).a).toBe(0);
  });

  it('inverts the mask', () => {
    const ctx = filled();
    applyMask(ctx, WIDTH, HEIGHT, baseMask({ invert: true }));
    expect(pixelAt(ctx, WIDTH / 2, HEIGHT / 2).a).toBe(0);
    expect(pixelAt(ctx, 0, 0).a).toBe(255);
  });

  it('clips a rect to its bounds and honours roundness', () => {
    const square = filled();
    applyMask(square, WIDTH, HEIGHT, baseMask({ shape: 'rect', w: 0.5, h: 0.5 }));
    expect(pixelAt(square, WIDTH / 2, HEIGHT / 2).a).toBe(255);
    expect(pixelAt(square, 2, 2).a).toBe(0);

    const rounded = filled();
    applyMask(rounded, WIDTH, HEIGHT, baseMask({ shape: 'rect', w: 1, h: 1, roundness: 1 }));
    // A fully rounded rect cuts the corners but not the edge midpoints.
    expect(pixelAt(rounded, 0, 0).a).toBe(0);
    expect(pixelAt(rounded, WIDTH / 2, 0).a).toBe(255);
  });

  it('supports triangle, star and linear shapes', () => {
    for (const shape of ['triangle', 'star', 'linear'] as const) {
      const ctx = filled();
      applyMask(ctx, WIDTH, HEIGHT, baseMask({ shape, w: 0.8, h: 0.8, angle: 0 }));
      expect(pixelAt(ctx, WIDTH / 2, HEIGHT / 2).a, `${shape} centre`).toBe(255);
    }
    const linear = filled();
    applyMask(linear, WIDTH, HEIGHT, baseMask({ shape: 'linear', angle: 0 }));
    // A left-to-right linear mask covers the right half only.
    expect(pixelAt(linear, WIDTH - 2, HEIGHT / 2).a).toBe(255);
    expect(pixelAt(linear, 1, HEIGHT / 2).a).toBe(0);
  });

  it('feathers the edge into partial alpha', () => {
    const hard = filled();
    applyMask(hard, WIDTH, HEIGHT, baseMask({ feather: 0 }));
    const soft = filled();
    applyMask(soft, WIDTH, HEIGHT, baseMask({ feather: 0.8 }));
    expect(pixelAt(hard, WIDTH / 2, HEIGHT / 2).a).toBe(255);
    // The feathered centre stays effectively opaque...
    expect(pixelAt(soft, WIDTH / 2, HEIGHT / 2).a).toBeGreaterThan(200);
    expect(pixelAt(soft, 0, 0).a).toBe(0);
    // ...while the edge itself carries partial alpha somewhere.
    let partial = 0;
    for (let x = 0; x < WIDTH; x += 1) {
      const alpha = pixelAt(soft, x, HEIGHT / 2).a;
      if (alpha > 8 && alpha < 247) partial += 1;
    }
    expect(partial).toBeGreaterThan(0);
  });

  it('rotates the mask around its centre', () => {
    const ctx = filled();
    // A tall thin rect rotated 90 degrees covers the horizontal band.
    applyMask(ctx, WIDTH, HEIGHT, baseMask({ shape: 'rect', w: 0.12, h: 0.9, rotation: 90 }));
    expect(pixelAt(ctx, 2, HEIGHT / 2).a).toBe(255);
    expect(pixelAt(ctx, WIDTH / 2, 1).a).toBe(0);
  });

  it('does nothing without a mask', () => {
    const ctx = filled();
    applyMask(ctx, WIDTH, HEIGHT, null);
    expect(pixelAt(ctx, 0, 0).a).toBe(255);
  });
});

describe('chromaKeyDistance', () => {
  it('is 0 on the key colour and high on skin tones', () => {
    const key = chromaKeyColor(chroma());
    expect(chromaKeyDistance(key.r, key.g, key.b, key)).toBeCloseTo(0, 6);
    expect(chromaKeyDistance(0, 255, 0, key)).toBeLessThan(0.15);
    expect(chromaKeyDistance(0, 255, 5, key)).toBeLessThan(0.2);
    expect(chromaKeyDistance(48, 192, 64, key)).toBeLessThan(0.45);
    expect(chromaKeyDistance(230, 180, 140, key)).toBeGreaterThan(0.5);
    expect(chromaKeyDistance(40, 40, 40, key)).toBeGreaterThan(0.8);
    expect(chromaKeyDistance(40, 40, 200, key)).toBeGreaterThan(0.5);
    // A blue key flips which channel has to dominate.
    const blueKey = chromaKeyColor(chroma({ color: 'blue' }));
    expect(chromaKeyDistance(0, 0, 255, blueKey)).toBeLessThan(0.15);
    expect(chromaKeyDistance(230, 180, 140, blueKey)).toBeGreaterThan(0.5);
  });
});

describe('applyChromaKey', () => {
  it('resolves the standard key colours', () => {
    expect(chromaKeyColor(chroma({ color: 'green' })).axis).toBe('g');
    expect(chromaKeyColor(chroma({ color: 'blue' })).axis).toBe('b');
    expect(chromaKeyColor(chroma({ color: 'custom', custom: '#ff00ff' })).axis).toBe('custom');
  });

  it('removes a pure green field but keeps skin-ish tones', () => {
    const ctx = new PixelCanvasContext(16, 16);
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 16, 8);
    ctx.fillStyle = '#e6b48c';
    ctx.fillRect(0, 8, 16, 8);

    const result = applyChromaKey(ctx, 16, 16, chroma());
    expect(pixelAt(ctx, 8, 4).a).toBe(0);
    const skin = pixelAt(ctx, 8, 12);
    expect(skin.a).toBe(255);
    expect(skin.r).toBeGreaterThan(200);
    expect(result.keyedPixels).toBeGreaterThan(0);
  });
  it('keys a blue field when configured for blue', () => {
    const ctx = new PixelCanvasContext(8, 8);
    fillSolid(ctx, '#0000ff');
    applyChromaKey(ctx, 8, 8, chroma({ color: 'blue' }));
    expect(pixelAt(ctx, 4, 4).a).toBe(0);
  });

  it('suppresses green spill on keyed edges', () => {
    const ctx = new PixelCanvasContext(8, 8);
    fillSolid(ctx, '#a0d060');
    const before = pixelAt(ctx, 4, 4);
    const result = applyChromaKey(ctx, 8, 8, chroma({ tolerance: 0.9, softness: 0.4, spill: 1 }));
    const after = pixelAt(ctx, 4, 4);
    expect(after.g).toBeLessThan(before.g);
    expect(result.despilledPixels).toBeGreaterThan(0);
  });

  it('chokes the matte further than the soft edge alone', () => {
    const make = (chokeAmount: number) => {
      const ctx = new PixelCanvasContext(24, 24);
      ctx.fillStyle = '#1ef03a';
      ctx.fillRect(0, 0, 24, 24);
      ctx.fillStyle = '#e6b48c';
      ctx.fillRect(8, 8, 8, 8);
      applyChromaKey(ctx, 24, 24, chroma({ tolerance: 0.9, softness: 0.5, choke: chokeAmount }));
      return ctx;
    };
    const soft = make(0);
    const choked = make(1);
    const edge = (ctx: PixelCanvasContext) => pixelAt(ctx, 8, 12).a;
    expect(edge(choked)).toBeLessThanOrEqual(edge(soft));
  });

  it('is deterministic and ignores disabled keys', () => {
    const run = () => {
      const ctx = new PixelCanvasContext(16, 16);
      ctx.fillStyle = '#30c040';
      ctx.fillRect(0, 0, 16, 16);
      applyChromaKey(ctx, 16, 16, chroma());
      return Array.from(ctx.pixelData).join(',');
    };
    expect(run()).toBe(run());

    const off = new PixelCanvasContext(8, 8);
    fillSolid(off, '#00ff00');
    applyChromaKey(off, 8, 8, chroma({ enabled: false }));
    expect(pixelAt(off, 4, 4).a).toBe(255);
  });
});
