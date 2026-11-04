/**
 * Template manifest. Registry order matters: it is the order the Motion studio
 * lists, the order the AI catalog exposes, and the tie-breaker for fuzzy
 * template-id repair. Keep new templates appended in their designed order.
 */
import type { MotionTemplate } from '../types';
import { kineticTitle } from './kinetic-title';
import { lowerThird } from './lower-third';
import { nameplate } from './nameplate';
import { subtitleBar } from './subtitle-bar';
import { statCounter } from './stat-counter';
import { quoteCard } from './quote-card';
import { chapterMarker } from './chapter-marker';
import { endCard } from './end-card';
import { ctaSubscribe } from './cta-subscribe';
import { calloutArrow } from './callout-arrow';
import { cursorHighlight } from './cursor-highlight';
import { progressBar } from './progress-bar';
import { logoBug } from './logo-bug';
import { beatFlash } from './beat-flash';
import { freezeZoomCallout } from './freeze-zoom-callout';

export {
  kineticTitle,
  lowerThird,
  nameplate,
  subtitleBar,
  statCounter,
  quoteCard,
  chapterMarker,
  endCard,
  ctaSubscribe,
  calloutArrow,
  cursorHighlight,
  progressBar,
  logoBug,
  beatFlash,
  freezeZoomCallout,
};

/** All 15 templates, in designed order. */
export const motionTemplates: MotionTemplate[] = [
  kineticTitle,
  lowerThird,
  nameplate,
  subtitleBar,
  statCounter,
  quoteCard,
  chapterMarker,
  endCard,
  ctaSubscribe,
  calloutArrow,
  cursorHighlight,
  progressBar,
  logoBug,
  beatFlash,
  freezeZoomCallout,
];
