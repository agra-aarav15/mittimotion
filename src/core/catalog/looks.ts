/**
 * Colour look library.
 *
 * A look is just a named, reusable partial grade. Values stay in the range a
 * real colourist would dial in: the point is a recognisable direction, not a
 * broken filter. Neutral fields are omitted so the look composes cleanly on
 * top of whatever the clip already has.
 */
import type { Grade } from '../types';
import type { LookDef } from './types';

export const LOOKS: LookDef[] = [
  // ---------------------------------------------------------------- cinematic
  {
    id: 'teal-ember',
    name: 'Teal Ember',
    family: 'cinematic',
    note: 'Cool shadows, warm skin and a soft vignette.',
    grade: {
      temperature: -0.14,
      contrast: 1.12,
      saturation: 0.96,
      vibrance: 1.04,
      highlights: -0.16,
      shadows: 0.08,
      blacks: -0.04,
      lift: { r: 0.99, g: 1, b: 1.03 },
      gain: { r: 1.04, g: 1.01, b: 0.98 },
      vignette: 0.18,
      sharpen: 0.06,
    },
  },
  {
    id: 'cold-steel',
    name: 'Cold Steel',
    family: 'cinematic',
    note: 'Overcast blue with hard, clean contrast.',
    grade: {
      temperature: -0.3,
      tint: 0.03,
      contrast: 1.16,
      saturation: 0.88,
      vibrance: 0.96,
      highlights: -0.12,
      shadows: -0.06,
      whites: -0.04,
      gamma: { r: 0.99, g: 1, b: 1.02 },
      gain: { r: 0.97, g: 1, b: 1.04 },
      vignette: 0.12,
    },
  },
  {
    id: 'amber-cinema',
    name: 'Amber Cinema',
    family: 'cinematic',
    note: 'Late-afternoon warmth with lifted blacks.',
    grade: {
      temperature: 0.24,
      tint: 0.05,
      contrast: 1.08,
      saturation: 1.02,
      vibrance: 1.06,
      highlights: -0.1,
      shadows: 0.06,
      lift: { r: 1.01, g: 1, b: 0.98 },
      gain: { r: 1.05, g: 1.01, b: 0.94 },
      vignette: 0.14,
    },
  },
  {
    id: 'nightfall',
    name: 'Nightfall',
    family: 'cinematic',
    note: 'Low-key night grade, deep but never crushed.',
    grade: {
      exposure: -0.08,
      contrast: 1.18,
      saturation: 0.92,
      vibrance: 0.98,
      temperature: -0.12,
      highlights: -0.2,
      shadows: -0.14,
      blacks: -0.06,
      gamma: { r: 0.98, g: 0.99, b: 1.02 },
      vignette: 0.26,
      grain: 0.06,
    },
  },

  // --------------------------------------------------------------------- film
  {
    id: 'golden-reel',
    name: 'Golden Reel',
    family: 'film',
    note: 'Warm print stock with a light film grain.',
    grade: {
      temperature: 0.16,
      contrast: 1.06,
      saturation: 0.97,
      vibrance: 1.03,
      highlights: -0.08,
      shadows: 0.05,
      fade: 0.05,
      grain: 0.12,
      lift: { r: 1.02, g: 1.01, b: 0.99 },
    },
  },
  {
    id: 'halide',
    name: 'Halide',
    family: 'film',
    note: 'Neutral halide look, slightly desaturated.',
    grade: {
      temperature: -0.04,
      contrast: 1.05,
      saturation: 0.9,
      vibrance: 1.02,
      highlights: -0.06,
      shadows: 0.04,
      fade: 0.06,
      grain: 0.18,
      sharpen: 0.04,
    },
  },
  {
    id: 'rose-stock',
    name: 'Rose Stock',
    family: 'film',
    note: 'Soft rose tint for skin and daylight.',
    grade: {
      temperature: 0.05,
      tint: 0.08,
      contrast: 1.04,
      saturation: 1.04,
      vibrance: 1.02,
      highlights: -0.05,
      shadows: 0.06,
      fade: 0.05,
      grain: 0.1,
      lift: { r: 1.02, g: 0.99, b: 1 },
    },
  },
  {
    id: 'silver-print',
    name: 'Silver Print',
    family: 'film',
    note: 'Monochrome-leaning print with dense blacks.',
    grade: {
      temperature: -0.05,
      contrast: 1.1,
      saturation: 0.82,
      vibrance: 0.98,
      highlights: -0.1,
      shadows: 0.02,
      blacks: -0.04,
      fade: 0.08,
      grain: 0.2,
    },
  },

  // ------------------------------------------------------------------ vintage
  {
    id: 'seventies-fade',
    name: 'Seventies Fade',
    family: 'vintage',
    note: 'Warm, washed and a little soft.',
    grade: {
      temperature: 0.18,
      contrast: 0.92,
      saturation: 0.85,
      vibrance: 0.95,
      highlights: 0.04,
      shadows: 0.06,
      fade: 0.18,
      grain: 0.14,
      vignette: 0.1,
    },
  },
  {
    id: 'faded-polaroid',
    name: 'Faded Polaroid',
    family: 'vintage',
    note: 'Polaroid fade with milky highlights.',
    grade: {
      exposure: 0.04,
      temperature: 0.08,
      tint: -0.03,
      contrast: 0.9,
      saturation: 0.8,
      vibrance: 0.95,
      fade: 0.22,
      grain: 0.1,
      lift: { r: 1.02, g: 1.01, b: 1.02 },
    },
  },
  {
    id: 'tape-deck',
    name: 'Tape Deck',
    family: 'vintage',
    note: 'Tape-era colour with visible grain.',
    grade: {
      temperature: -0.05,
      tint: 0.05,
      contrast: 1.02,
      saturation: 0.9,
      vibrance: 1,
      shadows: -0.04,
      highlights: 0.03,
      fade: 0.12,
      grain: 0.22,
      sharpen: 0.02,
    },
  },
  {
    id: 'sun-bleached',
    name: 'Sun Bleached',
    family: 'vintage',
    note: 'Overexposed summer light, held back from clipping.',
    grade: {
      exposure: 0.06,
      temperature: 0.12,
      contrast: 0.94,
      saturation: 0.82,
      vibrance: 1.02,
      highlights: 0.1,
      shadows: 0.04,
      whites: 0.08,
      fade: 0.16,
    },
  },

  // -------------------------------------------------------------------- clean
  {
    id: 'north-window',
    name: 'North Window',
    family: 'clean',
    note: 'Soft daylight, neutral skin, clean whites.',
    grade: {
      exposure: 0.03,
      temperature: -0.03,
      contrast: 1.02,
      saturation: 1,
      vibrance: 1.06,
      highlights: -0.05,
      shadows: 0.05,
    },
  },
  {
    id: 'studio-neutral',
    name: 'Studio Neutral',
    family: 'clean',
    note: 'Studio-balanced grade that stays out of the way.',
    grade: {
      contrast: 1.03,
      saturation: 1.02,
      vibrance: 1.03,
      highlights: -0.03,
      shadows: 0.02,
      sharpen: 0.08,
    },
  },
  {
    id: 'air',
    name: 'Air',
    family: 'clean',
    note: 'Bright and airy with lifted shadows.',
    grade: {
      exposure: 0.05,
      contrast: 0.97,
      saturation: 0.96,
      vibrance: 1.08,
      highlights: -0.02,
      fade: 0.04,
    },
  },

  // --------------------------------------------------------------------- bold
  {
    id: 'punch-pop',
    name: 'Punch Pop',
    family: 'bold',
    note: 'High-impact colour for social cuts.',
    grade: {
      contrast: 1.2,
      saturation: 1.18,
      vibrance: 1.12,
      highlights: -0.06,
      shadows: -0.02,
      blacks: -0.04,
      sharpen: 0.12,
    },
  },
  {
    id: 'neon-dusk',
    name: 'Neon Dusk',
    family: 'bold',
    note: 'Cool magenta-light grade for night footage.',
    grade: {
      temperature: -0.16,
      tint: 0.1,
      contrast: 1.1,
      saturation: 1.12,
      vibrance: 1.08,
      hue: -6,
      lift: { r: 0.99, g: 0.99, b: 1.04 },
      gain: { r: 1.03, g: 0.99, b: 1.02 },
      vignette: 0.2,
    },
  },
  {
    id: 'heat-wave',
    name: 'Heat Wave',
    family: 'bold',
    note: 'Sun-baked warmth with a soft edge.',
    grade: {
      temperature: 0.3,
      contrast: 1.08,
      saturation: 1.1,
      vibrance: 1.05,
      highlights: -0.1,
      shadows: 0.04,
      gain: { r: 1.05, g: 1.01, b: 0.95 },
      vignette: 0.14,
    },
  },
];

export function findLook(id: string): LookDef | undefined {
  return LOOKS.find((look) => look.id === id);
}

/**
 * The grade for a look, cloned so callers can merge it into a clip without
 * mutating the catalog. Returns null when the id is unknown.
 */
export function lookGrade(id: string): Partial<Grade> | null {
  const look = findLook(id);
  if (!look) return null;
  const grade: Partial<Grade> = { ...look.grade };
  if (grade.lift) grade.lift = { ...grade.lift };
  if (grade.gamma) grade.gamma = { ...grade.gamma };
  if (grade.gain) grade.gain = { ...grade.gain };
  return grade;
}