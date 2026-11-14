/**
 * Vector element library: shapes, stickers, frames, social furniture and
 * callouts. Every entry carries enough `shape` styling to insert immediately;
 * the renderer fills the rest from DEFAULT_SHAPE.
 */
import type { ElementDef } from './types';

const PAPER = '#f2f0ea';
const INK = '#0e0e0c';
const ACCENT = '#e07a4f';
const CORAL = '#e8603c';
const AMBER = '#f2b443';
const CLEAR = 'rgba(0,0,0,0)';

export const ELEMENTS: ElementDef[] = [
  // -------------------------------------------------------------------- shape
  {
    id: 'solid-bar',
    name: 'Solid Bar',
    family: 'shape',
    note: 'Full-width paper bar for a caption bed.',
    shape: { kind: 'rect', fill: PAPER, stroke: null, strokeWidth: 0, radius: 0.02, drawOn: 0.25 },
    defaultDuration: 3,
  },
  {
    id: 'pill-tag',
    name: 'Pill Tag',
    family: 'shape',
    note: 'Rounded tag for one short label.',
    shape: { kind: 'rect', fill: ACCENT, stroke: null, strokeWidth: 0, radius: 0.5, drawOn: 0.3 },
    defaultDuration: 3,
  },
  {
    id: 'circle-chip',
    name: 'Circle Chip',
    family: 'shape',
    note: 'Circular colour chip behind an icon or number.',
    shape: { kind: 'ellipse', fill: CORAL, stroke: null, strokeWidth: 0, drawOn: 0.3 },
    defaultDuration: 3,
  },
  {
    id: 'triangle-badge',
    name: 'Triangle Badge',
    family: 'shape',
    note: 'Corner accent for a warning or a rank.',
    shape: { kind: 'triangle', fill: AMBER, stroke: null, strokeWidth: 0, drawOn: 0.3 },
    defaultDuration: 2.5,
  },
  {
    id: 'ring-outline',
    name: 'Ring Outline',
    family: 'shape',
    note: 'Hairline ring for focus and countdowns.',
    shape: { kind: 'ring', fill: CLEAR, stroke: PAPER, strokeWidth: 6, drawOn: 0.45 },
    defaultDuration: 3,
  },
  {
    id: 'hairline-rule',
    name: 'Hairline Rule',
    family: 'shape',
    note: 'One-pixel rule that draws on from the left.',
    shape: { kind: 'line', fill: CLEAR, stroke: PAPER, strokeWidth: 2, drawOn: 0.4 },
    defaultDuration: 3,
  },
  {
    id: 'arrow-pointer',
    name: 'Arrow Pointer',
    family: 'shape',
    note: 'Angled arrow for pointing at a detail.',
    shape: { kind: 'arrow', fill: PAPER, stroke: null, strokeWidth: 0, drawOn: 0.35 },
    defaultDuration: 3,
  },
  {
    id: 'progress-track',
    name: 'Progress Track',
    family: 'shape',
    note: 'Rounded bar showing 65 percent progress.',
    shape: { kind: 'progress', fill: ACCENT, stroke: null, strokeWidth: 0, radius: 0.5, progress: 0.65, drawOn: 0.3 },
    defaultDuration: 4,
  },

  // ------------------------------------------------------------------ sticker
  {
    id: 'star-burst',
    name: 'Star Burst',
    family: 'sticker',
    note: 'Comic star with a hard ink outline.',
    shape: { kind: 'star', fill: AMBER, stroke: INK, strokeWidth: 4, drawOn: 0.3 },
    defaultDuration: 2.5,
  },
  {
    id: 'heart-badge',
    name: 'Heart Badge',
    family: 'sticker',
    note: 'Coral heart for a like or a favourite.',
    shape: { kind: 'icon', fill: CORAL, stroke: null, strokeWidth: 0, icon: 'heart', drawOn: 0.25 },
    defaultDuration: 2.5,
  },
  {
    id: 'check-seal',
    name: 'Check Seal',
    family: 'sticker',
    note: 'Green tick for a verified or completed beat.',
    shape: { kind: 'icon', fill: '#4f9d78', stroke: null, strokeWidth: 0, icon: 'check', drawOn: 0.25 },
    defaultDuration: 2.5,
  },
  {
    id: 'sparkle-set',
    name: 'Sparkle Set',
    family: 'sticker',
    note: 'Tiny paper sparkles for a clean accent.',
    shape: { kind: 'icon', fill: PAPER, stroke: null, strokeWidth: 0, icon: 'sparkle', drawOn: 0.25 },
    defaultDuration: 2,
  },
  {
    id: 'speed-lines',
    name: 'Speed Lines',
    family: 'sticker',
    note: 'Zap mark for a fast transition or reveal.',
    shape: { kind: 'icon', fill: PAPER, stroke: null, strokeWidth: 0, icon: 'zap', drawOn: 0.2 },
    defaultDuration: 2,
  },

  // -------------------------------------------------------------------- frame
  {
    id: 'photo-frame',
    name: 'Photo Frame',
    family: 'frame',
    note: 'Even paper border around the frame.',
    shape: { kind: 'frame', fill: CLEAR, stroke: PAPER, strokeWidth: 10, radius: 0.04, drawOn: 0.3 },
    defaultDuration: 4,
  },
  {
    id: 'polaroid-edge',
    name: 'Polaroid Edge',
    family: 'frame',
    note: 'Thick instant-print border with small corners.',
    shape: { kind: 'frame', fill: CLEAR, stroke: '#f7f3e9', strokeWidth: 18, radius: 0.02, drawOn: 0.3 },
    defaultDuration: 4,
  },
  {
    id: 'thirds-grid',
    name: 'Thirds Grid',
    family: 'frame',
    note: 'Rule-of-thirds overlay for composition checks.',
    shape: { kind: 'grid', fill: CLEAR, stroke: 'rgba(242,240,234,0.35)', strokeWidth: 1, drawOn: 0 },
    defaultDuration: 5,
  },
  {
    id: 'letterbox-backdrop',
    name: 'Letterbox Backdrop',
    family: 'frame',
    note: 'Dark bed for titles in the lower letterbox.',
    shape: { kind: 'backdrop', fill: 'rgba(0,0,0,0.62)', stroke: null, strokeWidth: 0, drawOn: 0.25 },
    defaultDuration: 4,
  },

  // -------------------------------------------------------------------- social
  {
    id: 'like-bug',
    name: 'Like Bug',
    family: 'social',
    note: 'Coral heart that sits in the corner.',
    shape: { kind: 'icon', fill: CORAL, stroke: null, strokeWidth: 0, icon: 'heart', drawOn: 0.25 },
    defaultDuration: 5,
  },
  {
    id: 'subscribe-button',
    name: 'Subscribe Button',
    family: 'social',
    note: 'Rounded call-to-action button with an ink outline.',
    shape: { kind: 'rect', fill: CORAL, stroke: INK, strokeWidth: 2, radius: 0.3, drawOn: 0.3 },
    defaultDuration: 4,
  },
  {
    id: 'handle-tag',
    name: 'Handle Tag',
    family: 'social',
    note: 'Dark pill that carries a social handle.',
    shape: { kind: 'rect', fill: 'rgba(14,14,12,0.82)', stroke: 'rgba(242,240,234,0.25)', strokeWidth: 1, radius: 0.5, drawOn: 0.25 },
    defaultDuration: 5,
  },
  {
    id: 'swipe-arrow',
    name: 'Swipe Arrow',
    family: 'social',
    note: 'Paper arrow for a swipe or next-story prompt.',
    shape: { kind: 'arrow', fill: PAPER, stroke: null, strokeWidth: 0, drawOn: 0.3 },
    defaultDuration: 4,
  },

  // ------------------------------------------------------------------- callout
  {
    id: 'speech-bubble',
    name: 'Speech Bubble',
    family: 'callout',
    note: 'Paper bubble with an ink outline for a quote.',
    shape: { kind: 'speech-bubble', fill: PAPER, stroke: INK, strokeWidth: 2, radius: 0.18, drawOn: 0.3 },
    defaultDuration: 4,
  },
  {
    id: 'highlight-swipe',
    name: 'Highlight Swipe',
    family: 'callout',
    note: 'Marker swash behind a word or a line.',
    shape: { kind: 'highlight', fill: AMBER, stroke: null, strokeWidth: 0, drawOn: 0.3 },
    defaultDuration: 3,
  },
  {
    id: 'cta-underline',
    name: 'CTA Underline',
    family: 'callout',
    note: 'Terracotta underline for a call to action.',
    shape: { kind: 'line', fill: CLEAR, stroke: ACCENT, strokeWidth: 4, radius: 0.5, drawOn: 0.4 },
    defaultDuration: 3,
  },
];

/** Element families in the order the browser lists them. */
export const ELEMENT_FAMILIES: ReadonlyArray<ElementDef['family']> = [
  'shape',
  'sticker',
  'frame',
  'social',
  'callout',
];

export function findElement(id: string): ElementDef | undefined {
  return ELEMENTS.find((element) => element.id === id);
}