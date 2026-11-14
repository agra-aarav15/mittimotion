/**
 * Split-screen layouts.
 *
 * Rects are normalised to the output frame (0..1) and include their own gap,
 * so a layout can be applied by assigning each slot rect straight to a clip
 * transform. Pip layouts deliberately overlap: the full-frame rect is the
 * backing shot and the smaller rect is the inset.
 */
import type { LayoutDef } from './types';

const GAP = 0.02;

export const LAYOUTS: LayoutDef[] = [
  // -------------------------------------------------------------------- split
  {
    id: 'side-by-side',
    name: 'Side by Side',
    family: 'split',
    slots: 2,
    note: 'Two equal frames, left and right.',
    rects: [
      { x: 0, y: 0, w: 0.49, h: 1 },
      { x: 0.51, y: 0, w: 0.49, h: 1 },
    ],
    gap: GAP,
  },
  {
    id: 'stacked-pair',
    name: 'Stacked Pair',
    family: 'split',
    slots: 2,
    note: 'Two equal frames, one above the other.',
    rects: [
      { x: 0, y: 0, w: 1, h: 0.49 },
      { x: 0, y: 0.51, w: 1, h: 0.49 },
    ],
    gap: GAP,
  },
  {
    id: 'three-across',
    name: 'Three Across',
    family: 'split',
    slots: 3,
    note: 'Three equal vertical frames.',
    rects: [
      { x: 0, y: 0, w: 0.32, h: 1 },
      { x: 0.34, y: 0, w: 0.32, h: 1 },
      { x: 0.68, y: 0, w: 0.32, h: 1 },
    ],
    gap: GAP,
  },
  {
    id: 'left-feature',
    name: 'Left Feature',
    family: 'split',
    slots: 3,
    note: 'One tall feature left, two stacked frames right.',
    rects: [
      { x: 0, y: 0, w: 0.64, h: 1 },
      { x: 0.66, y: 0, w: 0.34, h: 0.49 },
      { x: 0.66, y: 0.51, w: 0.34, h: 0.49 },
    ],
    gap: GAP,
  },

  // --------------------------------------------------------------------- grid
  {
    id: 'four-grid',
    name: 'Four Grid',
    family: 'grid',
    slots: 4,
    note: 'Even two-by-two grid.',
    rects: [
      { x: 0, y: 0, w: 0.49, h: 0.49 },
      { x: 0.51, y: 0, w: 0.49, h: 0.49 },
      { x: 0, y: 0.51, w: 0.49, h: 0.49 },
      { x: 0.51, y: 0.51, w: 0.49, h: 0.49 },
    ],
    gap: GAP,
  },
  {
    id: 'six-grid',
    name: 'Six Grid',
    family: 'grid',
    slots: 6,
    note: 'Three across, two down.',
    rects: [
      { x: 0, y: 0, w: 0.32, h: 0.49 },
      { x: 0.34, y: 0, w: 0.32, h: 0.49 },
      { x: 0.68, y: 0, w: 0.32, h: 0.49 },
      { x: 0, y: 0.51, w: 0.32, h: 0.49 },
      { x: 0.34, y: 0.51, w: 0.32, h: 0.49 },
      { x: 0.68, y: 0.51, w: 0.32, h: 0.49 },
    ],
    gap: GAP,
  },
  {
    id: 'nine-grid',
    name: 'Nine Grid',
    family: 'grid',
    slots: 9,
    note: 'Three-by-three contact sheet.',
    rects: [
      { x: 0, y: 0, w: 0.32, h: 0.32 },
      { x: 0.34, y: 0, w: 0.32, h: 0.32 },
      { x: 0.68, y: 0, w: 0.32, h: 0.32 },
      { x: 0, y: 0.34, w: 0.32, h: 0.32 },
      { x: 0.34, y: 0.34, w: 0.32, h: 0.32 },
      { x: 0.68, y: 0.34, w: 0.32, h: 0.32 },
      { x: 0, y: 0.68, w: 0.32, h: 0.32 },
      { x: 0.34, y: 0.68, w: 0.32, h: 0.32 },
      { x: 0.68, y: 0.68, w: 0.32, h: 0.32 },
    ],
    gap: GAP,
  },
  {
    id: 'hero-mosaic',
    name: 'Hero Mosaic',
    family: 'grid',
    slots: 3,
    note: 'Wide hero on top, two support frames below.',
    rects: [
      { x: 0, y: 0, w: 1, h: 0.58 },
      { x: 0, y: 0.6, w: 0.49, h: 0.4 },
      { x: 0.51, y: 0.6, w: 0.49, h: 0.4 },
    ],
    gap: GAP,
  },

  // ---------------------------------------------------------------------- pip
  {
    id: 'pip-corner',
    name: 'Corner Pip',
    family: 'pip',
    slots: 2,
    note: 'Full frame with a small inset bottom right.',
    rects: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.68, y: 0.68, w: 0.28, h: 0.28 },
    ],
    gap: GAP,
  },
  {
    id: 'pip-centre',
    name: 'Centre Pip',
    family: 'pip',
    slots: 2,
    note: 'Full frame with a centred inset.',
    rects: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.3, y: 0.3, w: 0.4, h: 0.4 },
    ],
    gap: GAP,
  },
  {
    id: 'pip-duo',
    name: 'Duo Pip',
    family: 'pip',
    slots: 3,
    note: 'Full frame with two small insets on the right edge.',
    rects: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.68, y: 0.04, w: 0.28, h: 0.28 },
      { x: 0.68, y: 0.68, w: 0.28, h: 0.28 },
    ],
    gap: GAP,
  },
  {
    id: 'pip-banner',
    name: 'Banner Pip',
    family: 'pip',
    slots: 2,
    note: 'Full frame with a wide banner inset across the bottom.',
    rects: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.02, y: 0.72, w: 0.96, h: 0.24 },
    ],
    gap: GAP,
  },
];

export function findLayout(id: string): LayoutDef | undefined {
  return LAYOUTS.find((layout) => layout.id === id);
}