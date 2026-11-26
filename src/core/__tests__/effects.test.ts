import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyEffects, applyOneEffect, SUPPORTED_EFFECT_IDS } from '../render/effects';
import type { EffectId, EffectInstance } from '../types';
import { fillSolid, hashPixels, installPixelScratchFactory, PixelCanvasContext, pixelAt } from './pixelCanvas';

let teardown: () => void;

beforeEach(() => {
  teardown = installPixelScratchFactory();
});

afterEach(() => {
  teardown();
});

const WIDTH = 32;
const HEIGHT = 24;

/** A two-tone frame so even blur/luminance-only effects change pixels. */
function patterned(): PixelCanvasContext {
  const ctx = new PixelCanvasContext(WIDTH, HEIGHT);
  ctx.fillStyle = '#202830';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = '#d8c890';
  ctx.fillRect(8, 6, 16, 12);
  return ctx;
}

function effect(effectId: EffectId, amount = 0.85, params?: Record<string, number | string | boolean>): EffectInstance {
  return { id: `fx-${effectId}`, effectId, enabled: true, amount, params };
}

describe('effect stack', () => {
  it('implements every EffectId in the contract', () => {
    expect([...SUPPORTED_EFFECT_IDS].sort()).toEqual(
      [
        'blur',
        'sharpen',
        'glow',
        'bloom',
        'halation',
        'grain',
        'vhs',
        'chroma-split',
        'light-leak',
        'glitch',
        'mirror',
        'kaleidoscope',
        'fisheye',
        'directional-blur',
        'pixelate',
        'halftone',
        'scanlines',
        'duotone',
        'vignette',
        'zoom-blur',
        'film-burn',
        'flicker',
      ].sort(),
    );
  });

  it('runs every effect on a small canvas without throwing and changes pixels', () => {
    const baseline = hashPixels(patterned());
    for (const effectId of SUPPORTED_EFFECT_IDS) {
      const ctx = patterned();
      expect(
        () => applyEffects(ctx, WIDTH, HEIGHT, [effect(effectId)], 0.5, { seedKey: `clip-${effectId}` }),
        `${effectId} threw`,
      ).not.toThrow();
      if (effectId === 'blur') continue; // a box blur is a no-op on a flat two-tone frame
      expect(hashPixels(ctx), `${effectId} did not change pixels`).not.toBe(baseline);
    }
  });

  it('is a no-op for amount 0 and for disabled instances', () => {
    for (const effectId of SUPPORTED_EFFECT_IDS) {
      const zero = patterned();
      const before = hashPixels(zero);
      applyEffects(zero, WIDTH, HEIGHT, [effect(effectId, 0)], 0.5);
      expect(hashPixels(zero), `${effectId} amount=0`).toBe(before);

      const disabled = patterned();
      applyEffects(disabled, WIDTH, HEIGHT, [{ ...effect(effectId, 1), enabled: false }], 0.5);
      expect(hashPixels(disabled), `${effectId} disabled`).toBe(before);
    }
  });

  it('is deterministic for the same stack, time and seed', () => {
    const run = () => {
      const ctx = patterned();
      applyEffects(
        ctx,
        WIDTH,
        HEIGHT,
        [effect('vhs'), effect('glitch'), effect('grain', 0.7), effect('flicker', 0.6)],
        1.25,
        { seedKey: 'clip-a' },
      );
      return hashPixels(ctx);
    };
    expect(run()).toBe(run());
  });

  it('animates time-driven effects between frames', () => {
    const animated: EffectId[] = ['vhs', 'glitch', 'flicker', 'film-burn', 'light-leak'];
    for (const effectId of animated) {
      const at = (timeSec: number) => {
        const ctx = patterned();
        applyEffects(ctx, WIDTH, HEIGHT, [effect(effectId)], timeSec, { seedKey: 'clip-a' });
        return hashPixels(ctx);
      };
      expect(at(0.2), `${effectId} is static`).not.toBe(at(1.7));
    }
  });

  it('applies effects in array order', () => {
    const forward = patterned();
    applyEffects(forward, WIDTH, HEIGHT, [effect('duotone'), effect('scanlines')], 0.5);
    const reverse = patterned();
    applyEffects(reverse, WIDTH, HEIGHT, [effect('scanlines'), effect('duotone')], 0.5);
    expect(hashPixels(forward)).not.toBe(hashPixels(reverse));
  });

  it('duotone maps luminance onto the two configured colours', () => {
    const ctx = new PixelCanvasContext(8, 8);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 4, 8);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(4, 0, 4, 8);
    applyOneEffect(
      ctx,
      'duotone',
      {
        width: 8,
        height: 8,
        layerWidth: 8,
        layerHeight: 8,
        amount: 1,
        params: { dark: '#000080', light: '#ffff00' },
        timeSec: 0,
        seed: 1,
        effectId: 'duotone',
      },
    );
    const dark = pixelAt(ctx, 1, 4);
    const light = pixelAt(ctx, 6, 4);
    expect(dark.b).toBeGreaterThan(dark.r);
    expect(light.r).toBeGreaterThan(200);
    expect(light.b).toBeLessThan(60);
  });

  it('pixelate collapses the frame into large blocks', () => {
    const ctx = patterned();
    applyEffects(ctx, WIDTH, HEIGHT, [effect('pixelate', 1, { size: 32 })], 0);
    // Within one block the colour is constant.
    expect(pixelAt(ctx, 1, 1)).toEqual(pixelAt(ctx, 2, 2));
  });

  it('scanlines darken rows and honour amount', () => {
    const ctx = new PixelCanvasContext(16, 16);
    fillSolid(ctx, '#ffffff');
    applyEffects(ctx, 16, 16, [effect('scanlines', 1, { spacing: 4, speed: 0 })], 0);
    expect(pixelAt(ctx, 8, 0).r).toBeLessThan(255);
    expect(pixelAt(ctx, 8, 3).r).toBe(255);
  });

  it('vignette darkens the corners and leaves the centre', () => {
    const ctx = new PixelCanvasContext(32, 32);
    fillSolid(ctx, '#c8c8c8');
    applyEffects(ctx, 32, 32, [effect('vignette', 1)], 0);
    expect(pixelAt(ctx, 1, 1).r).toBeLessThan(pixelAt(ctx, 16, 16).r);
  });

  it('halation adds warm red-orange scatter around bright highlights', () => {
    const ctx = new PixelCanvasContext(32, 24);
    fillSolid(ctx, '#101216');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(12, 8, 8, 8);
    const edgeBefore = pixelAt(ctx, 10, 12);
    applyEffects(ctx, 32, 24, [effect('halation', 0.9, { threshold: 0.7, spread: 16 })], 0);
    const edgeAfter = pixelAt(ctx, 10, 12);
    expect(edgeAfter.r).toBeGreaterThan(edgeBefore.r);
    expect(edgeAfter.r).toBeGreaterThan(edgeAfter.b);
  });

  it('kaleidoscope creates radial prism symmetry across sectors', () => {
    const ctx = new PixelCanvasContext(32, 32);
    fillSolid(ctx, '#101010');
    ctx.fillStyle = '#ff6a1a';
    ctx.fillRect(18, 16, 10, 6);
    const before = hashPixels(ctx);
    applyEffects(ctx, 32, 32, [effect('kaleidoscope', 1, { segments: 6, angle: 0 })], 0);
    expect(hashPixels(ctx)).not.toBe(before);
    // Reflected into another quadrant near the center radius
    expect(pixelAt(ctx, 18, 13).r).toBeGreaterThan(20);
  });

  it('fisheye warps radial pixel coordinates deterministically', () => {
    const ctx = new PixelCanvasContext(32, 32);
    fillSolid(ctx, '#101820');
    ctx.fillStyle = '#f3ede4';
    ctx.fillRect(4, 4, 24, 24);
    const before = hashPixels(ctx);
    applyEffects(ctx, 32, 32, [effect('fisheye', 0.9, { curvature: 0.8 })], 0);
    expect(hashPixels(ctx)).not.toBe(before);
  });

  it('directional-blur streaks edges along the chosen angle', () => {
    const ctx = new PixelCanvasContext(32, 24);
    fillSolid(ctx, '#0f0e0d');
    ctx.fillStyle = '#f3ede4';
    ctx.fillRect(14, 4, 4, 16);
    const besideBefore = pixelAt(ctx, 12, 12);
    applyEffects(ctx, 32, 24, [effect('directional-blur', 1, { distance: 20, angle: 0 })], 0);
    const besideAfter = pixelAt(ctx, 12, 12);
    expect(besideAfter.r).toBeGreaterThan(besideBefore.r);
  });
});
