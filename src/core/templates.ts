/**
 * Starter templates for the Home screen.
 *
 * A template is nothing but a real `Project`: the frame comes from
 * `ASPECT_PRESETS`, the tracks are `DEFAULT_TRACKS` (via
 * `createDefaultProject`), and the one clip is an opening title built from the
 * real title catalog in ./catalog/titles.ts. No media assets, no decoding, no
 * placeholder clips are invented — an empty timeline with a title card is
 * exactly what a template can honestly provide before any footage exists.
 *
 * Pure module: no store, no DOM, no clock reads. Ids come from `newId` (which
 * prefers `crypto.randomUUID`), so nothing here depends on the wall clock.
 */
import type { Project } from './types';
import { ASPECT_PRESETS } from './types';
import { TITLES } from './catalog/titles';
import { createClip, createDefaultProject, newId } from './project';

/** The families a starter is aimed at. */
export type TemplateFamily = 'social' | 'youtube' | 'film' | 'business' | 'event';

/** An aspect preset id from `ASPECT_PRESETS`. */
export type TemplateAspect = (typeof ASPECT_PRESETS)[number]['id'];

/** The data half of a starter: everything that is a plain fact about it. */
export interface StarterTemplateDef {
  id: string;
  name: string;
  family: TemplateFamily;
  /** aspect preset id: the frame size comes from ASPECT_PRESETS */
  aspect: TemplateAspect;
  fps: number;
  /** one line, shown under the template name */
  note: string;
  /** id of the title in ./catalog/titles.ts used for the opening card */
  titleId: string;
  /** opening title length in seconds */
  titleDurationSec: number;
}

export interface StarterTemplate extends StarterTemplateDef {
  /** Build a real project. Pass a name to override the template's own. */
  build: (name: string) => Project;
}

/** Plain-language family names for the chips (no emoji, no jargon). */
export const TEMPLATE_FAMILY_LABELS: Record<TemplateFamily, string> = {
  social: 'Social',
  youtube: 'YouTube',
  film: 'Film',
  business: 'Business',
  event: 'Event',
};

/** Picker order. */
export const TEMPLATE_FAMILY_ORDER: readonly TemplateFamily[] = [
  'social',
  'youtube',
  'film',
  'business',
  'event',
];

/**
 * Everything here is real: `aspect`/`fps` come from a preset and `titleId` must
 * exist in TITLES (asserted by ./__tests__/templates.test.ts).
 */
const TEMPLATE_DEFS: ReadonlyArray<StarterTemplateDef> = [
  {
    id: 'social-reel-vertical',
    name: 'Reel — vertical cut',
    family: 'social',
    aspect: 'vertical',
    fps: 30,
    note: '1080 × 1920 vertical frame, opening title on the overlay track.',
    titleId: 'bold-slam',
    titleDurationSec: 3,
  },
  {
    id: 'social-square-promo',
    name: 'Square promo',
    family: 'social',
    aspect: 'square',
    fps: 30,
    note: '1080 × 1080 feed post that reads the same on any timeline.',
    titleId: 'boxed-caption',
    titleDurationSec: 3.5,
  },
  {
    id: 'social-story-portrait',
    name: 'Story — portrait',
    family: 'social',
    aspect: 'portrait',
    fps: 30,
    note: '1080 × 1350 portrait frame with room for a lower third.',
    titleId: 'quote-caption',
    titleDurationSec: 4,
  },
  {
    id: 'youtube-longform-16x9',
    name: 'YouTube long form',
    family: 'youtube',
    aspect: 'landscape',
    fps: 30,
    note: '1920 × 1080 at 30 fps, a cold open title to cut against.',
    titleId: 'cold-open',
    titleDurationSec: 3.5,
  },
  {
    id: 'youtube-tutorial-16x9',
    name: 'Tutorial or review',
    family: 'youtube',
    aspect: 'landscape',
    fps: 30,
    note: 'Chaptered explainer: 1920 × 1080 with a mono chapter card.',
    titleId: 'chapter-one',
    titleDurationSec: 3.5,
  },
  {
    id: 'film-documentary-24',
    name: 'Documentary short',
    family: 'film',
    aspect: 'landscape',
    fps: 24,
    note: '24 fps 1920 × 1080 timeline, place-and-time opener.',
    titleId: 'location-open',
    titleDurationSec: 4,
  },
  {
    id: 'business-brand-film-25',
    name: 'Brand film',
    family: 'business',
    aspect: 'landscape',
    fps: 25,
    note: '25 fps 1920 × 1080 for a 50 Hz shoot, editorial opener.',
    titleId: 'manifesto',
    titleDurationSec: 4,
  },
  {
    id: 'event-wedding-highlight-30',
    name: 'Wedding highlight',
    family: 'event',
    aspect: 'landscape',
    fps: 30,
    note: '1920 × 1080 at 30 fps, series title card to open the film.',
    titleId: 'series-title',
    titleDurationSec: 4,
  },
];

/**
 * Build the real project for a template.
 *
 * The clip is a `text` clip created with `createClip`, carrying the catalog
 * entry's own sample copy, type style and animation easing — the same shape the
 * editor's title browser produces. It lands on the first track that accepts
 * text clips (the overlay track in `DEFAULT_TRACKS`).
 */
export function buildTemplateProject(template: StarterTemplateDef, name = template.name): Project {
  const preset = ASPECT_PRESETS.find((item) => item.id === template.aspect) ?? ASPECT_PRESETS[0];
  const title = TITLES.find((entry) => entry.id === template.titleId);
  if (!title) {
    throw new Error(`template "${template.id}" references unknown title "${template.titleId}"`);
  }

  const project = createDefaultProject(name);
  project.id = newId('project');
  project.settings.width = preset.width;
  project.settings.height = preset.height;
  project.settings.fps = template.fps;

  // DEFAULT_TRACKS has no 'text' row; 'overlay' is the row that takes text clips.
  const track = project.tracks.find((item) => item.kind === 'overlay');
  if (!track) {
    throw new Error(`template "${template.id}" has no overlay track to hold a title`);
  }

  project.clips = [
    createClip({
      trackId: track.id,
      kind: 'text',
      start: 0,
      duration: template.titleDurationSec,
      label: title.name,
      text: { ...title.textStyle, text: title.sampleText },
      motion: title.animation.motionId
        ? { templateId: title.animation.motionId, in: title.animation.in, out: title.animation.out }
        : undefined,
    }),
  ];

  return project;
}

/** The 8 starters, each with its builder attached. */
export const STARTER_TEMPLATES: StarterTemplate[] = TEMPLATE_DEFS.map((def) => ({
  ...def,
  build: (name: string) => buildTemplateProject(def, name),
}));

/** Find a starter by id. */
export function findTemplate(id: string): StarterTemplate | undefined {
  return STARTER_TEMPLATES.find((template) => template.id === id);
}
