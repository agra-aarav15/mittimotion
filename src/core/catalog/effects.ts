/**
 * Effect library: one entry per EffectId in the core model.
 *
 * `defaultAmount` is the 0..1 strength a click applies. Params are the knobs
 * that need a real range; every one of them is something a renderer can
 * honour without inventing extra state. Duotone exposes two hue angles rather
 * than colour strings so the whole catalog stays numeric and serialisable.
 */
import type { EffectId } from '../types';
import type { EffectDef } from './types';

export const EFFECTS: EffectDef[] = [
  {
    id: 'blur',
    name: 'Soft Blur',
    family: 'blur',
    note: 'Gaussian soft focus, good for dream states and background plates.',
    defaultAmount: 0.5,
    params: [{ key: 'radius', label: 'Radius', min: 0, max: 40, step: 0.5, default: 8, unit: 'px' }],
  },
  {
    id: 'sharpen',
    name: 'Detail Sharpen',
    family: 'stylize',
    note: 'Crisps edges without the halos a naive unsharp mask leaves.',
    defaultAmount: 0.35,
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 1, step: 0.01, default: 0.4 },
      { key: 'radius', label: 'Radius', min: 0, max: 4, step: 0.1, default: 1, unit: 'px' },
    ],
  },
  {
    id: 'glow',
    name: 'Halation Glow',
    family: 'light',
    note: 'Bleeds bright highlights into a soft warm halo.',
    defaultAmount: 0.45,
    params: [
      { key: 'threshold', label: 'Threshold', min: 0, max: 1, step: 0.01, default: 0.7 },
      { key: 'radius', label: 'Radius', min: 0, max: 80, step: 1, default: 24, unit: 'px' },
    ],
  },
  {
    id: 'bloom',
    name: 'Light Bloom',
    family: 'light',
    note: 'Wide, gentle bloom over highlights, cleaner than glow.',
    defaultAmount: 0.4,
    params: [
      { key: 'intensity', label: 'Intensity', min: 0, max: 1, step: 0.01, default: 0.4 },
      { key: 'threshold', label: 'Threshold', min: 0, max: 1, step: 0.01, default: 0.6 },
      { key: 'radius', label: 'Radius', min: 0, max: 80, step: 1, default: 30, unit: 'px' },
    ],
  },
  {
    id: 'grain',
    name: 'Film Grain',
    family: 'texture',
    note: 'Organic mono grain, sized to the frame rather than the screen.',
    defaultAmount: 0.35,
    params: [
      { key: 'size', label: 'Grain size', min: 0, max: 3, step: 0.1, default: 1, unit: 'px' },
      { key: 'roughness', label: 'Roughness', min: 0, max: 1, step: 0.01, default: 0.5 },
    ],
  },
  {
    id: 'vhs',
    name: 'VHS Tape',
    family: 'vintage',
    note: 'Tape tracking error, colour bleed and a slow horizontal wobble.',
    defaultAmount: 0.6,
    params: [
      { key: 'tracking', label: 'Tracking', min: 0, max: 1, step: 0.01, default: 0.5 },
      { key: 'wobble', label: 'Wobble', min: 0, max: 1, step: 0.01, default: 0.4 },
      { key: 'bleed', label: 'Colour bleed', min: 0, max: 1, step: 0.01, default: 0.3 },
    ],
  },
  {
    id: 'chroma-split',
    name: 'Chroma Split',
    family: 'glitch',
    note: 'Separates red, green and blue channels along one axis.',
    defaultAmount: 0.45,
    params: [
      { key: 'offset', label: 'Offset', min: 0, max: 24, step: 0.5, default: 4, unit: 'px' },
      { key: 'angle', label: 'Angle', min: 0, max: 360, step: 1, default: 0, unit: 'deg' },
    ],
  },
  {
    id: 'light-leak',
    name: 'Light Leak',
    family: 'light',
    note: 'Warm gate leak from one edge, like a camera door opened early.',
    defaultAmount: 0.5,
    params: [
      { key: 'position', label: 'Position', min: 0, max: 1, step: 0.01, default: 0.75 },
      { key: 'warmth', label: 'Warmth', min: 0, max: 1, step: 0.01, default: 0.5 },
    ],
  },
  {
    id: 'glitch',
    name: 'Signal Glitch',
    family: 'glitch',
    note: 'Block displacement and dropped lines on a repeatable cadence.',
    defaultAmount: 0.4,
    params: [
      { key: 'intensity', label: 'Intensity', min: 0, max: 1, step: 0.01, default: 0.5 },
      { key: 'block', label: 'Block size', min: 0, max: 1, step: 0.01, default: 0.3 },
      { key: 'rate', label: 'Rate', min: 0.5, max: 12, step: 0.5, default: 3, unit: 'hz' },
    ],
  },
  {
    id: 'mirror',
    name: 'Mirror Split',
    family: 'distort',
    note: 'Reflects half the frame across an angled seam.',
    defaultAmount: 0.5,
    params: [
      { key: 'angle', label: 'Seam angle', min: 0, max: 360, step: 1, default: 0, unit: 'deg' },
      { key: 'feather', label: 'Seam feather', min: 0, max: 1, step: 0.01, default: 0.08 },
    ],
  },
  {
    id: 'pixelate',
    name: 'Pixel Mosaic',
    family: 'stylize',
    note: 'Averaged square blocks, useful for anonymising or transitions.',
    defaultAmount: 0.5,
    params: [{ key: 'size', label: 'Block size', min: 1, max: 80, step: 1, default: 16, unit: 'px' }],
  },
  {
    id: 'halftone',
    name: 'Halftone Print',
    family: 'stylize',
    note: 'Screen-printed dot pattern with a printable contrast curve.',
    defaultAmount: 0.5,
    params: [
      { key: 'dotSize', label: 'Dot size', min: 1, max: 30, step: 0.5, default: 6, unit: 'px' },
      { key: 'angle', label: 'Screen angle', min: 0, max: 180, step: 1, default: 45, unit: 'deg' },
      { key: 'contrast', label: 'Contrast', min: 0, max: 1, step: 0.01, default: 0.5 },
    ],
  },
  {
    id: 'scanlines',
    name: 'Scan Lines',
    family: 'texture',
    note: 'Fine horizontal lines with an optional slow vertical roll.',
    defaultAmount: 0.4,
    params: [
      { key: 'spacing', label: 'Spacing', min: 1, max: 20, step: 1, default: 4, unit: 'px' },
      { key: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.01, default: 0.35 },
      { key: 'roll', label: 'Roll speed', min: 0, max: 1, step: 0.01, default: 0.2 },
    ],
  },
  {
    id: 'duotone',
    name: 'Duotone',
    family: 'stylize',
    note: 'Two-hue split tone; shadow hue and highlight hue set the palette.',
    defaultAmount: 0.7,
    params: [
      { key: 'hueA', label: 'Shadow hue', min: 0, max: 360, step: 1, default: 24, unit: 'deg' },
      { key: 'hueB', label: 'Highlight hue', min: 0, max: 360, step: 1, default: 210, unit: 'deg' },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, default: 0.7 },
    ],
  },
  {
    id: 'vignette',
    name: 'Edge Vignette',
    family: 'light',
    note: 'Darkens the corners with a controllable falloff.',
    defaultAmount: 0.4,
    params: [
      { key: 'radius', label: 'Radius', min: 0, max: 1, step: 0.01, default: 0.6 },
      { key: 'feather', label: 'Feather', min: 0, max: 1, step: 0.01, default: 0.5 },
    ],
  },
  {
    id: 'zoom-blur',
    name: 'Radial Blur',
    family: 'blur',
    note: 'Streaks outward from a focal point, like a fast zoom.',
    defaultAmount: 0.45,
    params: [
      { key: 'strength', label: 'Strength', min: 0, max: 1, step: 0.01, default: 0.4 },
      { key: 'centerX', label: 'Centre X', min: 0, max: 1, step: 0.01, default: 0.5 },
      { key: 'centerY', label: 'Centre Y', min: 0, max: 1, step: 0.01, default: 0.5 },
    ],
  },
  {
    id: 'film-burn',
    name: 'Film Burn',
    family: 'film',
    note: 'Gate flare that eats the frame edge before the cut.',
    defaultAmount: 0.5,
    params: [
      { key: 'intensity', label: 'Intensity', min: 0, max: 1, step: 0.01, default: 0.5 },
      { key: 'smear', label: 'Smear', min: 0, max: 1, step: 0.01, default: 0.4 },
    ],
  },
  {
    id: 'flicker',
    name: 'Frame Flicker',
    family: 'light',
    note: 'Small exposure jumps at a steady rate, like an old projector.',
    defaultAmount: 0.3,
    params: [
      { key: 'rate', label: 'Rate', min: 1, max: 12, step: 0.5, default: 6, unit: 'hz' },
      { key: 'depth', label: 'Depth', min: 0, max: 1, step: 0.01, default: 0.3 },
    ],
  },
  {
    id: 'halation',
    name: 'Cinema Halation',
    family: 'film',
    note: 'Red-orange emulsion scatter around high-contrast edges.',
    defaultAmount: 0.45,
    params: [
      { key: 'threshold', label: 'Threshold', min: 0, max: 1, step: 0.01, default: 0.72 },
      { key: 'spread', label: 'Spread', min: 1, max: 40, step: 1, default: 14, unit: 'px' },
    ],
  },
  {
    id: 'kaleidoscope',
    name: 'Kaleidoscope',
    family: 'distort',
    note: 'Radial prism symmetry for music-synced kinetic drops.',
    defaultAmount: 0.6,
    params: [
      { key: 'segments', label: 'Segments', min: 3, max: 12, step: 1, default: 6 },
      { key: 'angle', label: 'Rotation', min: 0, max: 360, step: 1, default: 0, unit: 'deg' },
    ],
  },
  {
    id: 'fisheye',
    name: 'Fisheye Lens',
    family: 'distort',
    note: 'Wide-angle barrel curvature with smooth edge clamping.',
    defaultAmount: 0.45,
    params: [{ key: 'curvature', label: 'Curvature', min: -1, max: 1, step: 0.02, default: 0.5 }],
  },
  {
    id: 'directional-blur',
    name: 'Motion Blur',
    family: 'blur',
    note: 'Linear shutter streak along a chosen motion angle.',
    defaultAmount: 0.45,
    params: [
      { key: 'distance', label: 'Distance', min: 0, max: 48, step: 1, default: 14, unit: 'px' },
      { key: 'angle', label: 'Angle', min: 0, max: 360, step: 1, default: 0, unit: 'deg' },
    ],
  },
];

export function findEffect(id: EffectId | string): EffectDef | undefined {
  return EFFECTS.find((effect) => effect.id === id);
}