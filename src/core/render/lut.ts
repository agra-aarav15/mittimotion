/**
 * 3D `.cube` LUT parser, built-in film/look LUTs, custom LUT registry, and
 * trilinear 3D LUT sampler.
 *
 * Pure and deterministic: no DOM, no network, no wall clock. Works identically
 * in browser renderers, WebGL2 shaders, and headless Node/Vitest buffers.
 */
import { clamp, clamp01 } from '../util';
import { toByte } from './canvas';

export interface Lut3D {
  /** Cube edge length N (e.g. 17 or 33). Total entries = N^3. */
  size: number;
  /**
   * Flat RGB float triplets in [0, 1], length = size * size * size * 3.
   * Standard `.cube` order: R varies fastest, then G, then B:
   * index = (b * size * size + g * size + r) * 3.
   */
  data: Float32Array;
  title?: string;
  domainMin?: [number, number, number];
  domainMax?: [number, number, number];
}

export interface LutPreset {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  lut: Lut3D;
}

const MIN_CUBE_SIZE = 2;
const MAX_CUBE_SIZE = 128;

function parseTriple(line: string): [number, number, number] | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 3) return null;
  const r = Number.parseFloat(parts[0]);
  const g = Number.parseFloat(parts[1]);
  const b = Number.parseFloat(parts[2]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  return [r, g, b];
}

/**
 * Parse an Adobe / DaVinci Resolve `.cube` 3D LUT file.
 * Supports `TITLE`, `LUT_3D_SIZE`, `DOMAIN_MIN`, `DOMAIN_MAX`, and `#` comments.
 */
export function parseCubeLut(cubeText: string): Lut3D {
  if (typeof cubeText !== 'string' || !cubeText.trim()) {
    throw new Error('Empty .cube LUT input');
  }

  let size = 0;
  let title: string | undefined;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  const lines = cubeText.split(/\r?\n/);
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const raw = lines[lineIdx].trim();
    if (!raw || raw.startsWith('#')) continue;

    // Strip inline comments after `#` if present
    const commentIdx = raw.indexOf('#');
    const line = (commentIdx >= 0 ? raw.slice(0, commentIdx) : raw).trim();
    if (!line) continue;

    if (line.startsWith('TITLE')) {
      const match = /^TITLE\s+"([^"]*)"/i.exec(line);
      if (match) title = match[1].trim() || undefined;
      else {
        const rest = line.slice(5).trim().replace(/^"|"$/g, '');
        if (rest) title = rest;
      }
      continue;
    }

    if (line.startsWith('LUT_3D_SIZE')) {
      const parsed = Number.parseInt(line.slice('LUT_3D_SIZE'.length).trim(), 10);
      if (!Number.isFinite(parsed) || parsed < MIN_CUBE_SIZE || parsed > MAX_CUBE_SIZE) {
        throw new Error(`Invalid LUT_3D_SIZE "${line}" (must be ${MIN_CUBE_SIZE}..${MAX_CUBE_SIZE})`);
      }
      size = parsed;
      continue;
    }

    if (line.startsWith('LUT_1D_SIZE')) {
      throw new Error('1D .cube LUTs are not supported; expected LUT_3D_SIZE');
    }

    if (line.startsWith('DOMAIN_MIN')) {
      const triple = parseTriple(line.slice('DOMAIN_MIN'.length));
      if (!triple) throw new Error(`Invalid DOMAIN_MIN line: "${line}"`);
      domainMin = triple;
      continue;
    }

    if (line.startsWith('DOMAIN_MAX')) {
      const triple = parseTriple(line.slice('DOMAIN_MAX'.length));
      if (!triple) throw new Error(`Invalid DOMAIN_MAX line: "${line}"`);
      domainMax = triple;
      continue;
    }

    if (/^(LUT_3D_INPUT_RANGE|LUT_1D_INPUT_RANGE)/i.test(line)) {
      continue;
    }

    const triple = parseTriple(line);
    if (!triple) {
      throw new Error(`Malformed LUT entry on line ${lineIdx + 1}: "${line}"`);
    }
    values.push(triple[0], triple[1], triple[2]);
  }

  if (size < MIN_CUBE_SIZE) {
    throw new Error('Missing LUT_3D_SIZE directive in .cube file');
  }

  const expectedCount = size * size * size * 3;
  if (values.length !== expectedCount) {
    throw new Error(
      `Expected ${size * size * size} RGB entries (${expectedCount} floats) for LUT_3D_SIZE ${size}, got ${values.length / 3}`,
    );
  }

  return {
    size,
    data: new Float32Array(values),
    ...(title ? { title } : {}),
    domainMin,
    domainMax,
  };
}

/**
 * Sample a 3D LUT at normalized RGB coordinates in [0, 1] using trilinear
 * interpolation across the 8 surrounding cube corners.
 */
export function sample3DLut(
  lut: Lut3D,
  rIn: number,
  gIn: number,
  bIn: number,
): [number, number, number] {
  const size = lut.size;
  const maxIdx = size - 1;
  const dMin = lut.domainMin ?? [0, 0, 0];
  const dMax = lut.domainMax ?? [1, 1, 1];

  const norm = (v: number, min: number, max: number): number => {
    const span = max - min;
    if (Math.abs(span) < 1e-8) return 0;
    return clamp01((v - min) / span);
  };

  const rf = norm(rIn, dMin[0], dMax[0]) * maxIdx;
  const gf = norm(gIn, dMin[1], dMax[1]) * maxIdx;
  const bf = norm(bIn, dMin[2], dMax[2]) * maxIdx;

  const r0 = Math.min(maxIdx, Math.max(0, Math.floor(rf)));
  const g0 = Math.min(maxIdx, Math.max(0, Math.floor(gf)));
  const b0 = Math.min(maxIdx, Math.max(0, Math.floor(bf)));

  const r1 = Math.min(maxIdx, r0 + 1);
  const g1 = Math.min(maxIdx, g0 + 1);
  const b1 = Math.min(maxIdx, b0 + 1);

  const tr = rf - r0;
  const tg = gf - g0;
  const tb = bf - b0;

  const data = lut.data;
  const strideG = size;
  const strideB = size * size;

  const i000 = (b0 * strideB + g0 * strideG + r0) * 3;
  const i100 = (b0 * strideB + g0 * strideG + r1) * 3;
  const i010 = (b0 * strideB + g1 * strideG + r0) * 3;
  const i110 = (b0 * strideB + g1 * strideG + r1) * 3;
  const i001 = (b1 * strideB + g0 * strideG + r0) * 3;
  const i101 = (b1 * strideB + g0 * strideG + r1) * 3;
  const i011 = (b1 * strideB + g1 * strideG + r0) * 3;
  const i111 = (b1 * strideB + g1 * strideG + r1) * 3;

  const interpChannel = (c: number): number => {
    const c000 = data[i000 + c];
    const c100 = data[i100 + c];
    const c010 = data[i010 + c];
    const c110 = data[i110 + c];
    const c001 = data[i001 + c];
    const c101 = data[i101 + c];
    const c011 = data[i011 + c];
    const c111 = data[i111 + c];

    const c00 = c000 + (c100 - c000) * tr;
    const c10 = c010 + (c110 - c010) * tr;
    const c01 = c001 + (c101 - c001) * tr;
    const c11 = c011 + (c111 - c011) * tr;

    const c0 = c00 + (c10 - c00) * tg;
    const c1 = c01 + (c11 - c01) * tg;

    return clamp01(c0 + (c1 - c0) * tb);
  };

  return [interpChannel(0), interpChannel(1), interpChannel(2)];
}

/**
 * Apply a 3D LUT in-place onto an RGBA `Uint8ClampedArray` pixel buffer.
 * `amount` in `0..1` blends between the original pixel and the LUT output.
 */
export function apply3DLutToBuffer(
  rgba: Uint8ClampedArray,
  lut: Lut3D,
  amount = 1,
): void {
  const mix = clamp01(Number.isFinite(amount) ? amount : 1);
  if (mix <= 0 || !lut || lut.size < MIN_CUBE_SIZE) return;

  const size = lut.size;
  const maxIdx = size - 1;
  const data = lut.data;
  const strideG = size;
  const strideB = size * size;
  const dMin = lut.domainMin ?? [0, 0, 0];
  const dMax = lut.domainMax ?? [1, 1, 1];
  const invSpanR = Math.abs(dMax[0] - dMin[0]) > 1e-8 ? 1 / (dMax[0] - dMin[0]) : 0;
  const invSpanG = Math.abs(dMax[1] - dMin[1]) > 1e-8 ? 1 / (dMax[1] - dMin[1]) : 0;
  const invSpanB = Math.abs(dMax[2] - dMin[2]) > 1e-8 ? 1 / (dMax[2] - dMin[2]) : 0;

  for (let i = 0; i < rgba.length; i += 4) {
    const srcR = rgba[i] / 255;
    const srcG = rgba[i + 1] / 255;
    const srcB = rgba[i + 2] / 255;

    const rf = clamp01((srcR - dMin[0]) * invSpanR) * maxIdx;
    const gf = clamp01((srcG - dMin[1]) * invSpanG) * maxIdx;
    const bf = clamp01((srcB - dMin[2]) * invSpanB) * maxIdx;

    const r0 = Math.min(maxIdx, Math.floor(rf));
    const g0 = Math.min(maxIdx, Math.floor(gf));
    const b0 = Math.min(maxIdx, Math.floor(bf));
    const r1 = Math.min(maxIdx, r0 + 1);
    const g1 = Math.min(maxIdx, g0 + 1);
    const b1 = Math.min(maxIdx, b0 + 1);

    const tr = rf - r0;
    const tg = gf - g0;
    const tb = bf - b0;

    const i000 = (b0 * strideB + g0 * strideG + r0) * 3;
    const i100 = (b0 * strideB + g0 * strideG + r1) * 3;
    const i010 = (b0 * strideB + g1 * strideG + r0) * 3;
    const i110 = (b0 * strideB + g1 * strideG + r1) * 3;
    const i001 = (b1 * strideB + g0 * strideG + r0) * 3;
    const i101 = (b1 * strideB + g0 * strideG + r1) * 3;
    const i011 = (b1 * strideB + g1 * strideG + r0) * 3;
    const i111 = (b1 * strideB + g1 * strideG + r1) * 3;

    // Channel 0 (R)
    const r00 = data[i000] + (data[i100] - data[i000]) * tr;
    const r10 = data[i010] + (data[i110] - data[i010]) * tr;
    const r01 = data[i001] + (data[i101] - data[i001]) * tr;
    const r11 = data[i011] + (data[i111] - data[i011]) * tr;
    const lutR = (r00 + (r10 - r00) * tg) + ((r01 + (r11 - r01) * tg) - (r00 + (r10 - r00) * tg)) * tb;

    // Channel 1 (G)
    const g00 = data[i000 + 1] + (data[i100 + 1] - data[i000 + 1]) * tr;
    const g10 = data[i010 + 1] + (data[i110 + 1] - data[i010 + 1]) * tr;
    const g01 = data[i001 + 1] + (data[i101 + 1] - data[i001 + 1]) * tr;
    const g11 = data[i011 + 1] + (data[i111 + 1] - data[i011 + 1]) * tr;
    const lutG = (g00 + (g10 - g00) * tg) + ((g01 + (g11 - g01) * tg) - (g00 + (g10 - g00) * tg)) * tb;

    // Channel 2 (B)
    const b00 = data[i000 + 2] + (data[i100 + 2] - data[i000 + 2]) * tr;
    const b10 = data[i010 + 2] + (data[i110 + 2] - data[i010 + 2]) * tr;
    const b01 = data[i001 + 2] + (data[i101 + 2] - data[i001 + 2]) * tr;
    const b11 = data[i011 + 2] + (data[i111 + 2] - data[i011 + 2]) * tr;
    const lutB = (b00 + (b10 - b00) * tg) + ((b01 + (b11 - b01) * tg) - (b00 + (b10 - b00) * tg)) * tb;

    rgba[i] = toByte((srcR + (clamp01(lutR) - srcR) * mix) * 255);
    rgba[i + 1] = toByte((srcG + (clamp01(lutG) - srcG) * mix) * 255);
    rgba[i + 2] = toByte((srcB + (clamp01(lutB) - srcB) * mix) * 255);
  }
}

// ---------------------------------------------------------------------------
// Built-in 3D LUT synthesis (17x17x17 cubes built from colour-science curves)
// ---------------------------------------------------------------------------

const BUILTIN_CUBE_SIZE = 17;

function sCurve(v: number, strength: number): number {
  const x = clamp01(v);
  const s = x * x * (3 - 2 * x);
  return clamp01(x + (s - x) * strength);
}

function buildBuiltinCube(
  title: string,
  transform: (r: number, g: number, b: number) => [number, number, number],
): Lut3D {
  const size = BUILTIN_CUBE_SIZE;
  const data = new Float32Array(size * size * size * 3);
  const max = size - 1;
  let ptr = 0;
  for (let bi = 0; bi < size; bi += 1) {
    const b = bi / max;
    for (let gi = 0; gi < size; gi += 1) {
      const g = gi / max;
      for (let ri = 0; ri < size; ri += 1) {
        const r = ri / max;
        const [or, og, ob] = transform(r, g, b);
        data[ptr] = clamp01(or);
        data[ptr + 1] = clamp01(og);
        data[ptr + 2] = clamp01(ob);
        ptr += 3;
      }
    }
  }
  return { size, data, title, domainMin: [0, 0, 0], domainMax: [1, 1, 1] };
}

/** 1. Kodak 2383 Print: warm highlights, deep teal-slate shadows, rich S-curve. */
const LUT_KODAK_2383 = buildBuiltinCube('Kodak 2383 Print', (r, g, b) => {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const shadow = Math.pow(1 - luma, 2.2);
  const high = Math.pow(luma, 1.8);
  // Print density S-curve
  let cr = sCurve(r, 0.42);
  let cg = sCurve(g, 0.36);
  let cb = sCurve(b, 0.44);
  // Slight shadow cool-teal + highlight golden warmth
  cr = cr * 1.03 - shadow * 0.045 + high * 0.04;
  cg = cg * 0.995 + shadow * 0.015 + high * 0.01;
  cb = cb * 0.95 + shadow * 0.065 - high * 0.055;
  // Subtle saturation boost in mids
  const l2 = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  const sat = 1.12;
  return [
    clamp(l2 + (cr - l2) * sat, 0, 1),
    clamp(l2 + (cg - l2) * sat, 0, 1),
    clamp(l2 + (cb - l2) * sat, 0, 1),
  ];
});

/** 2. Fuji Eterna 250D: lifted shadow floor, pastel rolloff, emerald-cyan shadows. */
const LUT_FUJI_ETERNA = buildBuiltinCube('Fuji Eterna 250D', (r, g, b) => {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const shadow = Math.pow(1 - luma, 1.8);
  // Soft highlight compression & lifted matte blacks
  const lift = 0.035;
  const roll = (v: number): number => lift + (1 - lift) * Math.pow(v, 0.92) * (1 - 0.06 * v * v);
  let cr = roll(r) - shadow * 0.035;
  let cg = roll(g) + shadow * 0.025;
  let cb = roll(b) + shadow * 0.03;
  // Gentle 88% pastel saturation
  const l2 = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  const sat = 0.88;
  return [l2 + (cr - l2) * sat, l2 + (cg - l2) * sat, l2 + (cb - l2) * sat];
});

/** 3. Obsidian Warm: MittiMotion house look — deep basalt blacks, warm ivory highlights, terracotta mids. */
const LUT_OBSIDIAN_WARM = buildBuiltinCube('Obsidian Warm', (r, g, b) => {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const midBell = Math.sin(Math.PI * clamp01(luma));
  const high = Math.pow(luma, 1.6);
  // Deepen shadows cleanly
  const cr = sCurve(r, 0.35) + midBell * 0.045 + high * 0.035;
  const cg = sCurve(g, 0.35) + midBell * 0.01 + high * 0.02;
  const cb = sCurve(b, 0.38) - midBell * 0.045 - high * 0.03;
  return [cr * 0.99, cg * 0.97, cb * 0.93];
});

/** 4. Teal & Amber: blockbuster split-tone grading. */
const LUT_TEAL_AMBER = buildBuiltinCube('Teal & Amber', (r, g, b) => {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const shadow = Math.pow(1 - luma, 1.7);
  const high = Math.pow(luma, 1.3);
  let cr = sCurve(r, 0.28) - shadow * 0.11 + high * 0.11;
  let cg = sCurve(g, 0.28) + shadow * 0.035 + high * 0.03;
  let cb = sCurve(b, 0.28) + shadow * 0.13 - high * 0.13;
  const l2 = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  const sat = 1.08;
  return [l2 + (cr - l2) * sat, l2 + (cg - l2) * sat, l2 + (cb - l2) * sat];
});

/** 5. Bleach Bypass: silver-retained high contrast & 55% desaturation. */
const LUT_BLEACH_BYPASS = buildBuiltinCube('Bleach Bypass', (r, g, b) => {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const punchedLuma = sCurve(luma, 0.72);
  // Overlay-like silver retention blend
  const cr = sCurve(r, 0.55);
  const cg = sCurve(g, 0.55);
  const cb = sCurve(b, 0.55);
  const desat = 0.58;
  return [
    cr + (punchedLuma - cr) * desat,
    cg + (punchedLuma - cg) * desat,
    cb + (punchedLuma - cb) * desat,
  ];
});

/** 6. Noir Silver: high-contrast silver-gelatin monochrome with subtle selenium cool shadows. */
const LUT_NOIR_SILVER = buildBuiltinCube('Noir Silver', (r, g, b) => {
  // Red-filter cinema B&W weights for dramatic skies and clean skin
  const mono = clamp01(0.38 * r + 0.48 * g + 0.14 * b);
  const tone = sCurve(mono, 0.65);
  const shadow = Math.pow(1 - tone, 2.0);
  return [
    tone - shadow * 0.018,
    tone - shadow * 0.004,
    tone + shadow * 0.025,
  ];
});

export const BUILTIN_LUTS: readonly LutPreset[] = Object.freeze([
  {
    id: 'kodak-2383',
    name: 'Kodak 2383 Print',
    description: 'Classic cinema print stock with rich S-curve, teal shadows, and warm highlights.',
    builtin: true,
    lut: LUT_KODAK_2383,
  },
  {
    id: 'fuji-eterna',
    name: 'Fuji Eterna 250D',
    description: 'Soft highlight rolloff, lifted shadow floor, and gentle pastel colour.',
    builtin: true,
    lut: LUT_FUJI_ETERNA,
  },
  {
    id: 'obsidian-warm',
    name: 'Obsidian Warm',
    description: 'Deep basalt blacks paired with warm ivory highlights and terracotta mids.',
    builtin: true,
    lut: LUT_OBSIDIAN_WARM,
  },
  {
    id: 'teal-amber',
    name: 'Teal & Amber',
    description: 'Split-tone cinema grade pushing shadows to cool teal and skin/highlights to amber.',
    builtin: true,
    lut: LUT_TEAL_AMBER,
  },
  {
    id: 'bleach-bypass',
    name: 'Bleach Bypass',
    description: 'High-contrast silver-retained look with crisp micro-contrast and muted colour.',
    builtin: true,
    lut: LUT_BLEACH_BYPASS,
  },
  {
    id: 'noir-silver',
    name: 'Noir Silver',
    description: 'High-contrast silver-gelatin monochrome with subtle cool selenium shadows.',
    builtin: true,
    lut: LUT_NOIR_SILVER,
  },
]);

const customLutRegistry = new Map<string, LutPreset>();

/** Register (or replace) a custom imported 3D LUT by id. */
export function registerCustomLut(
  id: string,
  name: string,
  lut3d: Lut3D,
  description = 'Imported .cube 3D LUT',
): LutPreset {
  const cleanId = id.trim();
  if (!cleanId) throw new Error('Custom LUT id cannot be empty');
  if (!lut3d || lut3d.size < MIN_CUBE_SIZE || !(lut3d.data instanceof Float32Array)) {
    throw new Error('Invalid Lut3D object');
  }
  const preset: LutPreset = {
    id: cleanId,
    name: name.trim() || lut3d.title || cleanId,
    description,
    builtin: false,
    lut: lut3d,
  };
  customLutRegistry.set(cleanId, preset);
  return preset;
}

/** Remove a previously registered custom LUT. */
export function unregisterCustomLut(id: string): boolean {
  return customLutRegistry.delete(id);
}

/** Clear all custom LUTs (test helper). */
export function clearCustomLuts(): void {
  customLutRegistry.clear();
}

/** Look up a built-in or custom LUT preset by id. */
export function getLutById(id: string | undefined | null): LutPreset | undefined {
  if (!id) return undefined;
  return customLutRegistry.get(id) ?? BUILTIN_LUTS.find((preset) => preset.id === id);
}

/** List all available LUTs (built-ins first, then custom imported LUTs). */
export function listAvailableLuts(): LutPreset[] {
  return [...BUILTIN_LUTS, ...customLutRegistry.values()];
}

/** Alias for UI callers. */
export const listLuts = listAvailableLuts;
