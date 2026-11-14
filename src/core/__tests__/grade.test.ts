import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyGrade,
  applyGrain,
  applySharpen,
  applyVignette,
  buildGradeLut,
  clearGradeLutCache,
  createGradeFilter,
  gradeLutCacheSize,
  gradeLutFor,
  gradeSignature,
  isNeutralGrade,
} from '../render/grade';
import { DEFAULT_GRADE, resolveGrade } from '../types';
import {
  fillSolid,
  hashPixels,
  installPixelScratchFactory,
  PixelCanvasContext,
  pixelAt,
  pixelDifference,
} from './pixelCanvas';

let teardown: () => void;

beforeEach(() => {
  clearGradeLutCache();
  teardown = installPixelScratchFactory();
});

afterEach(() => {
  teardown();
});

function canvas(width = 16, height = 16): PixelCanvasContext {
  return new PixelCanvasContext(width, height);
}

function lutGrade(partial: Parameters<typeof resolveGrade>[0]) {
  return resolveGrade(partial);
}

describe('grade LUT', () => {
  it('is monotonic for a neutral grade and every single-channel change', () => {
    const grades = [
      DEFAULT_GRADE,
      lutGrade({ exposure: 0.6 }),
      lutGrade({ contrast: 1.8 }),
      lutGrade({ temperature: 0.7 }),
      lutGrade({ tint: -0.5 }),
      lutGrade({ highlights: -0.4 }),
      lutGrade({ shadows: 0.5 }),
      lutGrade({ whites: 0.3 }),
      lutGrade({ blacks: -0.3 }),
      lutGrade({ lift: { r: 0.6, g: 0.6, b: 0.6 } }),
      lutGrade({ gamma: { r: 0.6, g: 0.6, b: 0.6 } }),
      lutGrade({ gain: { r: 1.4, g: 1.4, b: 1.4 } }),
    ];
    for (const grade of grades) {
      const lut = buildGradeLut(grade);
      for (let index = 1; index < 256; index += 1) {
        expect(lut.r[index], `${gradeSignature(grade)} r[${index}]`).toBeGreaterThanOrEqual(lut.r[index - 1]);
        expect(lut.g[index], `${gradeSignature(grade)} g[${index}]`).toBeGreaterThanOrEqual(lut.g[index - 1]);
        expect(lut.b[index], `${gradeSignature(grade)} b[${index}]`).toBeGreaterThanOrEqual(lut.b[index - 1]);
      }
    }
  });

  it('maps every input to itself for the neutral grade', () => {
    const lut = buildGradeLut(DEFAULT_GRADE);
    for (let index = 0; index < 256; index += 1) {
      expect(lut.r[index]).toBe(index);
      expect(lut.g[index]).toBe(index);
      expect(lut.b[index]).toBe(index);
    }
    expect(gradeSignature(DEFAULT_GRADE)).toBe(gradeSignature(resolveGrade({})));
  });

  it('brightens with exposure and darkens with negative exposure', () => {
    const neutral = buildGradeLut(DEFAULT_GRADE);
    const brighter = buildGradeLut(lutGrade({ exposure: 0.5 }));
    const darker = buildGradeLut(lutGrade({ exposure: -0.5 }));
    expect(brighter.r[128]).toBeGreaterThan(neutral.r[128]);
    expect(darker.r[128]).toBeLessThan(neutral.r[128]);
    expect(brighter.b[128]).toBeGreaterThan(neutral.b[128]);
  });

  it('shifts red up and blue down for a warm temperature', () => {
    const warm = buildGradeLut(lutGrade({ temperature: 0.8 }));
    const neutral = buildGradeLut(DEFAULT_GRADE);
    expect(warm.r[160]).toBeGreaterThan(neutral.r[160]);
    expect(warm.b[160]).toBeLessThan(neutral.b[160]);
  });

  it('boosts saturation through the colour matrix without moving greys', () => {
    const piped = (color: string, grade: Parameters<typeof applyGrade>[3]) => {
      const ctx = canvas(8, 8);
      fillSolid(ctx, color);
      applyGrade(ctx, 8, 8, grade);
      return pixelAt(ctx, 4, 4);
    };
    const neutral = piped('#b4785a', {});
    const saturated = piped('#b4785a', { saturation: 1.6 });
    expect(saturated.r).toBeGreaterThan(neutral.r);
    expect(saturated.b).toBeLessThan(neutral.b);

    const grey = piped('#808080', { saturation: 1.6 });
    expect(Math.abs(grey.r - 0x80)).toBeLessThanOrEqual(1);
    expect(grey.r).toBe(grey.g);
    expect(grey.g).toBe(grey.b);
  });

  it('follows the LUT for per-channel tone ops', () => {
    const lut = buildGradeLut(lutGrade({ exposure: 0.5, temperature: 0.6 }));
    const ctx = canvas(4, 4);
    fillSolid(ctx, '#804020');
    applyGrade(ctx, 4, 4, { exposure: 0.5, temperature: 0.6 });
    const pixel = pixelAt(ctx, 2, 2);
    expect(pixel.r).toBe(lut.r[0x80]);
    expect(pixel.g).toBe(lut.g[0x40]);
    expect(pixel.b).toBe(lut.b[0x20]);
  });

  it('memosises LUTs by grade signature', () => {
    const first = gradeLutFor({ exposure: 0.25, contrast: 1.1 });
    const second = gradeLutFor({ contrast: 1.1, exposure: 0.25 });
    expect(second).toBe(first);
    expect(gradeLutCacheSize()).toBe(1);
    const different = gradeLutFor({ exposure: 0.25, contrast: 1.2 });
    expect(different).not.toBe(first);
    expect(gradeLutCacheSize()).toBe(2);
  });

  it('reports neutrality correctly', () => {
    expect(isNeutralGrade(DEFAULT_GRADE)).toBe(true);
    expect(isNeutralGrade(lutGrade({ exposure: 0.01 }))).toBe(false);
    expect(isNeutralGrade(lutGrade({ vignette: 0.5 }))).toBe(true); // not a tone op
  });

  it('builds a fallback CSS filter only for non-neutral tone values', () => {
    expect(createGradeFilter(DEFAULT_GRADE)).toBe('none');
    const filter = createGradeFilter(lutGrade({ exposure: 0.4, contrast: 0.9, saturation: 1.5 }));
    expect(filter).toContain('brightness(');
    expect(filter).toContain('contrast(0.9)');
    expect(filter).toContain('saturate(1.5)');
  });
});

describe('applyGrade', () => {
  it('is pixel-identical for the neutral grade', () => {
    const ctx = canvas();
    fillSolid(ctx, '#3366aa');
    const before = hashPixels(ctx);
    applyGrade(ctx, ctx.canvas.width, ctx.canvas.height, DEFAULT_GRADE);
    expect(hashPixels(ctx)).toBe(before);
  });

  it('raises luminance with exposure and keeps alpha', () => {
    const ctx = canvas();
    fillSolid(ctx, '#404040');
    const before = pixelAt(ctx, 8, 8);
    applyGrade(ctx, ctx.canvas.width, ctx.canvas.height, { exposure: 0.6 });
    const after = pixelAt(ctx, 8, 8);
    expect(after.r).toBeGreaterThan(before.r);
    expect(after.a).toBe(255);
  });

  it('is deterministic for the same grade, size and time', () => {
    const make = () => {
      const ctx = canvas(24, 24);
      for (let y = 0; y < 24; y += 1) {
        ctx.fillStyle = `rgb(${y * 9},${255 - y * 9},${y * 4})`;
        ctx.fillRect(0, y, 24, 1);
      }
      applyGrade(ctx, 24, 24, { exposure: 0.3, grain: 0.6, vignette: 0.4 }, { seedKey: 'clip-a', timeSec: 1.25 });
      return hashPixels(ctx);
    };
    expect(make()).toBe(make());
  });

  it('changes grain between frames when time advances', () => {
    const make = (timeSec: number) => {
      const ctx = canvas(24, 24);
      fillSolid(ctx, '#808080');
      applyGrade(ctx, 24, 24, { grain: 0.8 }, { seedKey: 'clip-a', timeSec });
      return hashPixels(ctx);
    };
    expect(make(0)).not.toBe(make(0.5));
  });

  it('darkens the corners more than the centre for a vignette', () => {
    const ctx = canvas(32, 32);
    fillSolid(ctx, '#b4b4b4');
    applyVignette(ctx, 32, 32, 0.9);
    const centre = pixelAt(ctx, 16, 16);
    const corner = pixelAt(ctx, 1, 1);
    expect(corner.r).toBeLessThan(centre.r);
  });

  it('writes grain across the whole layer, not just the top-left cell', () => {
    const ctx = canvas(32, 32);
    fillSolid(ctx, '#808080');
    applyGrain(ctx, 32, 32, 0.9, 12345);
    expect(pixelAt(ctx, 28, 28).r).not.toBe(pixelAt(ctx, 1, 1).r);
  });

  it('sharpens an edge by widening the difference across it', () => {
    const ctx = canvas(16, 16);
    ctx.fillStyle = '#303030';
    ctx.fillRect(0, 0, 16, 16);
    ctx.fillStyle = '#d0d0d0';
    ctx.fillRect(8, 0, 8, 16);
    const before = pixelDifference(ctx, ctx);
    applySharpen(ctx, 16, 16, 0.8);
    // The bright side of the boundary gets brighter than its neighbour.
    expect(pixelAt(ctx, 8, 8).r).toBeGreaterThan(0xd0);
    expect(pixelAt(ctx, 7, 8).r).toBeLessThan(0x30);
    expect(before).toBe(0);
  });

  it('preview quality is a resolution change, not a look change', () => {
    // `scale` is the preview-quality switch: 0.5 renders at half resolution.
    const full = canvas(32, 32);
    fillSolid(full, '#5a7a99');
    applyGrade(full, 32, 32, { exposure: 0.4, vignette: 0.6 }, { scale: 1 });

    const preview = canvas(16, 16);
    fillSolid(preview, '#5a7a99');
    applyGrade(preview, 16, 16, { exposure: 0.4, vignette: 0.6 }, { scale: 0.5 });

    // Both produce the same tone in the middle of the frame.
    expect(Math.abs(pixelAt(preview, 8, 8).r - pixelAt(full, 16, 16).r)).toBeLessThanOrEqual(2);
    expect(Math.abs(pixelAt(preview, 8, 8).b - pixelAt(full, 16, 16).b)).toBeLessThanOrEqual(2);
  });
});
