/**
 * Title templates: openers, lower thirds, captions, credits and callouts.
 *
 * `textStyle` is applied on top of DEFAULT_TEXT_STYLE, so each entry only sets
 * what makes it distinct. `sampleText` is real copy, not lorem ipsum: the
 * browser shows the template the way it will actually read on screen.
 */
import { DEFAULT_FONT_FAMILY } from '../types';
import type { TitleDef } from './types';

const UI = DEFAULT_FONT_FAMILY;
const MONO = "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace";
const PAPER = '#f2f0ea';
const INK = '#0e0e0c';
const AMBER = '#f2b443';

export const TITLES: TitleDef[] = [
  // -------------------------------------------------------------------- opener
  {
    id: 'cold-open',
    name: 'Cold Open',
    family: 'opener',
    note: 'One large line with no ornament.',
    sampleText: 'This is where it starts.',
    defaultDuration: 3.5,
    textStyle: { fontFamily: UI, fontSize: 128, fontWeight: 700, lineHeight: 1.02, letterSpacing: -2 },
    animation: { in: 'easeOut', out: 'easeIn', motionId: 'kinetic-title' },
  },
  {
    id: 'chapter-one',
    name: 'Chapter One',
    family: 'opener',
    note: 'Tracked mono chapter card.',
    sampleText: 'Chapter One - The Long Way Home',
    defaultDuration: 3,
    textStyle: { fontFamily: MONO, fontSize: 64, fontWeight: 500, letterSpacing: 3, uppercase: true, lineHeight: 1.1 },
    animation: { in: 'easeOut', out: 'easeInOut', motionId: 'chapter-marker' },
  },
  {
    id: 'series-title',
    name: 'Series Title',
    family: 'opener',
    note: 'Heavy display caps for a recurring show.',
    sampleText: 'FIELD NOTES',
    defaultDuration: 4,
    textStyle: { fontFamily: UI, fontSize: 132, fontWeight: 800, letterSpacing: 1, uppercase: true, lineHeight: 1 },
    animation: { in: 'spring', out: 'easeIn', motionId: 'kinetic-title' },
  },
  {
    id: 'question-hook',
    name: 'Question Hook',
    family: 'opener',
    note: 'A single question held long enough to land.',
    sampleText: 'What if the city could talk?',
    defaultDuration: 3.5,
    textStyle: { fontFamily: UI, fontSize: 92, fontWeight: 600, lineHeight: 1.12, letterSpacing: -1 },
    animation: { in: 'easeOut', out: 'easeIn' },
  },
  {
    id: 'location-open',
    name: 'Location Open',
    family: 'opener',
    note: 'Place and time in the mono label voice.',
    sampleText: 'LISBON, 06:14',
    defaultDuration: 2.5,
    textStyle: { fontFamily: MONO, fontSize: 56, fontWeight: 500, letterSpacing: 5, uppercase: true, color: AMBER },
    animation: { in: 'easeOut', out: 'hold', motionId: 'chapter-marker' },
  },
  {
    id: 'manifesto',
    name: 'Manifesto',
    family: 'opener',
    note: 'Two short sentences, editorial spacing.',
    sampleText: 'Make less. Mean more.',
    defaultDuration: 4,
    textStyle: { fontFamily: UI, fontSize: 104, fontWeight: 700, lineHeight: 1.08, letterSpacing: -1.5 },
    animation: { in: 'easeInOut', out: 'easeIn' },
  },

  // --------------------------------------------------------------- lower-third
  {
    id: 'name-rule',
    name: 'Name Rule',
    family: 'lower-third',
    note: 'Name and role on a hairline rule.',
    sampleText: 'Maya Okafor - Director',
    defaultDuration: 4,
    textStyle: { fontFamily: UI, fontSize: 58, fontWeight: 600, align: 'left', letterSpacing: -0.5, lineHeight: 1.1 },
    animation: { in: 'easeOut', out: 'easeInOut', motionId: 'lower-third' },
  },
  {
    id: 'role-slab',
    name: 'Role Slab',
    family: 'lower-third',
    note: 'Paper slab behind a tracked caps role.',
    sampleText: 'Producer, Field Unit',
    defaultDuration: 3.5,
    textStyle: { fontFamily: UI, fontSize: 46, fontWeight: 500, align: 'left', background: PAPER, color: INK, padding: 18, uppercase: true, letterSpacing: 1 },
    animation: { in: 'easeOut', out: 'easeIn', motionId: 'lower-third' },
  },
  {
    id: 'guest-tag',
    name: 'Guest Tag',
    family: 'lower-third',
    note: 'Quiet guest credit for the left edge.',
    sampleText: 'with Amara Diallo',
    defaultDuration: 3,
    textStyle: { fontFamily: UI, fontSize: 52, fontWeight: 500, align: 'left' },
    animation: { in: 'easeOut', out: 'easeIn' },
  },
  {
    id: 'place-stamp',
    name: 'Place Stamp',
    family: 'lower-third',
    note: 'Location and timecode as a mono stamp.',
    sampleText: 'SAO PAULO - 14:32',
    defaultDuration: 3.5,
    textStyle: { fontFamily: MONO, fontSize: 44, fontWeight: 500, align: 'left', letterSpacing: 3, uppercase: true, color: AMBER },
    animation: { in: 'easeInOut', out: 'hold', motionId: 'nameplate' },
  },
  {
    id: 'org-credit',
    name: 'Org Credit',
    family: 'lower-third',
    note: 'Production company credit, small and precise.',
    sampleText: 'A Mitti Motion production',
    defaultDuration: 4,
    textStyle: { fontFamily: UI, fontSize: 44, fontWeight: 500, align: 'left', letterSpacing: 0.5 },
    animation: { in: 'easeOut', out: 'easeIn' },
  },
  {
    id: 'stacked-credit',
    name: 'Stacked Credit',
    family: 'lower-third',
    note: 'Two-line name over role.',
    sampleText: 'Nina Park\nHost, The Long Way',
    defaultDuration: 4,
    textStyle: { fontFamily: UI, fontSize: 48, fontWeight: 600, align: 'left', lineHeight: 1.2 },
    animation: { in: 'easeOut', out: 'easeIn' },
  },

  // ------------------------------------------------------------------- caption
  {
    id: 'clean-line',
    name: 'Clean Line',
    family: 'caption',
    note: 'Single centred line, regular weight.',
    sampleText: 'the light goes at six',
    defaultDuration: 3,
    textStyle: { fontFamily: UI, fontSize: 64, fontWeight: 500, lineHeight: 1.15 },
    animation: { in: 'easeOut', out: 'easeIn', motionId: 'subtitle-bar' },
  },
  {
    id: 'bold-slam',
    name: 'Bold Slam',
    family: 'caption',
    note: 'Loud caps for a punchline.',
    sampleText: 'NO SECOND TAKES.',
    defaultDuration: 3,
    textStyle: { fontFamily: UI, fontSize: 76, fontWeight: 800, uppercase: true, letterSpacing: -1 },
    animation: { in: 'spring', out: 'easeIn', motionId: 'beat-flash' },
  },
  {
    id: 'boxed-caption',
    name: 'Boxed Caption',
    family: 'caption',
    note: 'Ink on a paper box, always legible.',
    sampleText: 'we drove until the road ran out',
    defaultDuration: 4,
    textStyle: { fontFamily: UI, fontSize: 56, fontWeight: 500, background: PAPER, color: INK, padding: 18, lineHeight: 1.1 },
    animation: { in: 'easeOut', out: 'easeIn' },
  },
  {
    id: 'mono-note',
    name: 'Mono Note',
    family: 'caption',
    note: 'Small technical note in the lower corner.',
    sampleText: 'note: sound rolls at 07:00',
    defaultDuration: 3,
    textStyle: { fontFamily: MONO, fontSize: 42, fontWeight: 400, letterSpacing: 1 },
    animation: { in: 'linear', out: 'linear' },
  },
  {
    id: 'quote-caption',
    name: 'Quote Caption',
    family: 'caption',
    note: 'Spoken quote with breathing room.',
    sampleText: '"You don\'t find the story. You follow it."',
    defaultDuration: 5,
    textStyle: { fontFamily: UI, fontSize: 58, fontWeight: 500, lineHeight: 1.2, letterSpacing: -0.5 },
    animation: { in: 'easeInOut', out: 'easeInOut' },
  },

  // -------------------------------------------------------------------- credit
  {
    id: 'end-credit',
    name: 'End Credit',
    family: 'credit',
    note: 'Simple directing credit for the tail.',
    sampleText: 'Directed by Maya Okafor',
    defaultDuration: 4,
    textStyle: { fontFamily: UI, fontSize: 48, fontWeight: 500, letterSpacing: 0.5 },
    animation: { in: 'easeOut', out: 'easeOut', motionId: 'end-card' },
  },
  {
    id: 'crew-roll',
    name: 'Crew Roll',
    family: 'credit',
    note: 'Three-line mono crew list.',
    sampleText: 'Camera - J. Rivera\nSound - L. Mensah\nEdit - You',
    defaultDuration: 5,
    textStyle: { fontFamily: MONO, fontSize: 38, fontWeight: 400, letterSpacing: 0.5, lineHeight: 1.5 },
    animation: { in: 'linear', out: 'linear' },
  },
  {
    id: 'thanks-card',
    name: 'Thanks Card',
    family: 'credit',
    note: 'Warm sign-off without a logo.',
    sampleText: 'Thank you for watching.',
    defaultDuration: 4,
    textStyle: { fontFamily: UI, fontSize: 56, fontWeight: 500 },
    animation: { in: 'easeOut', out: 'easeInOut' },
  },
  {
    id: 'copyright-line',
    name: 'Copyright Line',
    family: 'credit',
    note: 'Legal line, tracked mono.',
    sampleText: '\u00a9 2026 Mitti Motion',
    defaultDuration: 3,
    textStyle: { fontFamily: MONO, fontSize: 34, fontWeight: 400, letterSpacing: 2, uppercase: true },
    animation: { in: 'linear', out: 'hold' },
  },

  // ------------------------------------------------------------------- callout
  {
    id: 'number-callout',
    name: 'Number Callout',
    family: 'callout',
    note: 'Index over total, mono and amber.',
    sampleText: '01 / 06',
    defaultDuration: 2.5,
    textStyle: { fontFamily: MONO, fontSize: 44, fontWeight: 500, letterSpacing: 4, uppercase: true, color: AMBER },
    animation: { in: 'easeOut', out: 'easeIn', motionId: 'stat-counter' },
  },
  {
    id: 'label-pin',
    name: 'Label Pin',
    family: 'callout',
    note: 'Short caps label to point at a detail.',
    sampleText: 'Listen here',
    defaultDuration: 3,
    textStyle: { fontFamily: UI, fontSize: 44, fontWeight: 700, uppercase: true, letterSpacing: 1 },
    animation: { in: 'easeOut', out: 'easeIn', motionId: 'callout-arrow' },
  },
  {
    id: 'quote-pull',
    name: 'Quote Pull',
    family: 'callout',
    note: 'Editorial pull quote over a quiet frame.',
    sampleText: '"The best edit is the one you feel."',
    defaultDuration: 5,
    textStyle: { fontFamily: UI, fontSize: 72, fontWeight: 600, lineHeight: 1.15, letterSpacing: -1 },
    animation: { in: 'easeInOut', out: 'easeIn', motionId: 'quote-card' },
  },
];

/** Title families in the order the browser lists them. */
export const TITLE_FAMILIES: ReadonlyArray<TitleDef['family']> = [
  'opener',
  'lower-third',
  'caption',
  'credit',
  'callout',
];

export function findTitle(id: string): TitleDef | undefined {
  return TITLES.find((title) => title.id === id);
}