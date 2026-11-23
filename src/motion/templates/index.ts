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
import { customSceneDsl } from './custom-scene-dsl';
import { customCodeScript } from './custom-code-script';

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
  customSceneDsl,
  customCodeScript,
};

/**
 * All templates, in designed order.
 *
 * The last two are the programmatic engines (Mode 1 Scene DSL, Mode 2 Code SDK).
 * They are registered like any other template so preview, thumbnails and export
 * resolve them through the same drawer; they only render when the clip carries
 * its own generated `sceneSpec` / `scriptModule`, which is why the studio's
 * template picker hides them (see `isBrowsableTemplate` in ../catalog).
 */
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
  customSceneDsl,
  customCodeScript,
];
