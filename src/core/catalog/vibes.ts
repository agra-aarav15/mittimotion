/**
 * Vibe presets. A vibe is a complete, honest recipe: grade direction, look,
 * transition, title, caption preset, effects and pacing. Applying one should
 * produce a recognisable edit, not a random pile of knobs.
 */
import type { VibeDef, VibeMatch } from './types';

export const VIBES: VibeDef[] = [
  {
    id: 'dreamy-travel-film',
    name: 'Dreamy Travel Film',
    tagline: 'Soft light, long glances and a slow drift between places.',
    keywords: ['travel', 'dreamy', 'wanderlust', 'journey', 'sunset', 'landscape', 'holiday', 'trip'],
    grade: { exposure: 0.03, contrast: 1.04, saturation: 0.98, vibrance: 1.08, highlights: -0.12, shadows: 0.08, fade: 0.05 },
    look: 'amber-cinema',
    transition: { type: 'dissolve', duration: 0.6 },
    titleId: 'location-open',
    captionPreset: 'clean',
    effects: [{ effectId: 'glow', amount: 0.25 }, { effectId: 'grain', amount: 0.15 }],
    pacing: { cutMin: 2.4, cutMax: 4.5, beatSync: false },
  },
  {
    id: 'vhs-home-video',
    name: 'VHS Home Video',
    tagline: 'Tape wobble, warm chroma and a date stamp from 1994.',
    keywords: ['vhs', 'tape', 'retro', 'home video', '90s', 'camcorder', 'analog', 'family'],
    grade: { contrast: 0.98, saturation: 0.92, temperature: 0.06, highlights: 0.04, fade: 0.12, grain: 0.18 },
    look: 'tape-deck',
    transition: { type: 'glitch', duration: 0.35 },
    titleId: 'location-open',
    captionPreset: 'boxed',
    effects: [{ effectId: 'vhs', amount: 0.55 }, { effectId: 'scanlines', amount: 0.25 }, { effectId: 'chroma-split', amount: 0.15 }],
    pacing: { cutMin: 2, cutMax: 4, beatSync: false },
  },
  {
    id: 'hype-sports-trailer',
    name: 'Hype Sports Trailer',
    tagline: 'Fast cuts, impact frames and a score that hits every beat.',
    keywords: ['hype', 'sports', 'trailer', 'athlete', 'action', 'game day', 'energy', 'impact'],
    grade: { contrast: 1.18, saturation: 1.12, vibrance: 1.08, highlights: -0.1, blacks: -0.05, sharpen: 0.15 },
    look: 'punch-pop',
    transition: { type: 'zoom-punch', duration: 0.35 },
    titleId: 'bold-slam',
    captionPreset: 'bold',
    effects: [{ effectId: 'sharpen', amount: 0.25 }, { effectId: 'glitch', amount: 0.15 }, { effectId: 'chroma-split', amount: 0.2 }],
    pacing: { cutMin: 0.45, cutMax: 1.2, beatSync: true },
  },
  {
    id: 'cinematic-documentary',
    name: 'Cinematic Documentary',
    tagline: 'Measured pacing, honest colour and room for a voice.',
    keywords: ['documentary', 'cinematic', 'interview', 'story', 'observational', 'film', 'portrait'],
    grade: { contrast: 1.08, saturation: 0.94, vibrance: 1.02, temperature: -0.05, highlights: -0.12, shadows: 0.04 },
    look: 'teal-ember',
    transition: { type: 'dissolve', duration: 0.7 },
    titleId: 'name-rule',
    captionPreset: 'minimal',
    effects: [{ effectId: 'grain', amount: 0.18 }, { effectId: 'vignette', amount: 0.2 }],
    pacing: { cutMin: 4, cutMax: 8, beatSync: false },
  },
  {
    id: 'tech-product-launch',
    name: 'Product Launch',
    tagline: 'Clean surfaces, crisp motion and one idea per shot.',
    keywords: ['tech', 'product', 'launch', 'startup', 'saas', 'app', 'device', 'keynote'],
    grade: { exposure: 0.04, contrast: 1.06, saturation: 1, vibrance: 1.06, highlights: -0.04, shadows: 0.03, sharpen: 0.1 },
    look: 'studio-neutral',
    transition: { type: 'blur-dissolve', duration: 0.55 },
    titleId: 'series-title',
    captionPreset: 'minimal',
    effects: [{ effectId: 'glow', amount: 0.2 }, { effectId: 'sharpen', amount: 0.2 }],
    pacing: { cutMin: 1.2, cutMax: 2.8, beatSync: true },
  },
  {
    id: 'lo-fi-calm',
    name: 'Lo-Fi Calm',
    tagline: 'Low light, soft grain and cuts that never rush.',
    keywords: ['lo-fi', 'lofi', 'calm', 'study', 'chill', 'relax', 'ambient', 'quiet'],
    grade: { exposure: -0.03, contrast: 0.98, saturation: 0.9, vibrance: 1.02, temperature: 0.05, shadows: 0.08, fade: 0.08, grain: 0.08 },
    look: 'seventies-fade',
    transition: { type: 'fade', duration: 0.6 },
    titleId: 'mono-note',
    captionPreset: 'minimal',
    effects: [{ effectId: 'grain', amount: 0.22 }, { effectId: 'vignette', amount: 0.18 }],
    pacing: { cutMin: 3.5, cutMax: 6, beatSync: false },
  },
  {
    id: 'wedding-film',
    name: 'Wedding Film',
    tagline: 'Warm skin, soft highlights and time to breathe.',
    keywords: ['wedding', 'bride', 'groom', 'ceremony', 'romance', 'love', 'marriage', 'vows'],
    grade: { exposure: 0.04, temperature: 0.1, tint: 0.03, contrast: 1.02, saturation: 1.02, highlights: -0.1, shadows: 0.06, fade: 0.04 },
    look: 'rose-stock',
    transition: { type: 'fade', duration: 0.7 },
    titleId: 'stacked-credit',
    captionPreset: 'clean',
    effects: [{ effectId: 'glow', amount: 0.25 }, { effectId: 'grain', amount: 0.1 }],
    pacing: { cutMin: 3, cutMax: 6, beatSync: false },
  },
  {
    id: 'food-sizzle',
    name: 'Food Sizzle',
    tagline: 'Hot highlights, close focus and a cut on every sizzle.',
    keywords: ['food', 'cooking', 'recipe', 'restaurant', 'kitchen', 'sizzle', 'chef', 'dish'],
    grade: { temperature: 0.12, contrast: 1.12, saturation: 1.12, vibrance: 1.1, highlights: -0.08, sharpen: 0.12 },
    look: 'heat-wave',
    transition: { type: 'zoom-in', duration: 0.4 },
    titleId: 'label-pin',
    captionPreset: 'bold',
    effects: [{ effectId: 'sharpen', amount: 0.3 }, { effectId: 'bloom', amount: 0.15 }],
    pacing: { cutMin: 0.9, cutMax: 2, beatSync: true },
  },
  {
    id: 'fitness-beast-mode',
    name: 'Beast Mode',
    tagline: 'Hard contrast, heavy hits and no wasted frames.',
    keywords: ['fitness', 'gym', 'workout', 'training', 'beast', 'strength', 'lift', 'gains'],
    grade: { contrast: 1.2, saturation: 0.96, vibrance: 1.02, highlights: -0.14, shadows: -0.08, blacks: -0.06, sharpen: 0.16 },
    look: 'cold-steel',
    transition: { type: 'flash', duration: 0.3 },
    titleId: 'bold-slam',
    captionPreset: 'bold',
    effects: [{ effectId: 'sharpen', amount: 0.3 }, { effectId: 'vignette', amount: 0.2 }, { effectId: 'flicker', amount: 0.08 }],
    pacing: { cutMin: 0.5, cutMax: 1.4, beatSync: true },
  },
  {
    id: 'moody-noir',
    name: 'Moody Noir',
    tagline: 'Deep shadows, cold light and a score doing the talking.',
    keywords: ['noir', 'moody', 'dark', 'crime', 'thriller', 'shadow', 'mystery', 'night'],
    grade: { exposure: -0.1, contrast: 1.2, saturation: 0.82, vibrance: 0.95, temperature: -0.15, highlights: -0.18, shadows: -0.12, blacks: -0.08, vignette: 0.18 },
    look: 'nightfall',
    transition: { type: 'dip', duration: 0.65 },
    titleId: 'quote-pull',
    captionPreset: 'clean',
    effects: [{ effectId: 'grain', amount: 0.2 }, { effectId: 'vignette', amount: 0.3 }],
    pacing: { cutMin: 2.5, cutMax: 5, beatSync: false },
  },
  {
    id: 'bright-vlog',
    name: 'Bright Vlog',
    tagline: 'Daylight, direct address and quick honest beats.',
    keywords: ['vlog', 'bright', 'daily', 'lifestyle', 'talking head', 'sunny', 'casual', 'youtube'],
    grade: { exposure: 0.06, contrast: 1.02, saturation: 1.04, vibrance: 1.1, temperature: 0.03, highlights: -0.05, shadows: 0.06 },
    look: 'north-window',
    transition: { type: 'whip-pan-right', duration: 0.3 },
    titleId: 'cold-open',
    captionPreset: 'clean',
    effects: [{ effectId: 'sharpen', amount: 0.1 }],
    pacing: { cutMin: 1, cutMax: 2.4, beatSync: false },
  },
  {
    id: 'retro-skate',
    name: 'Retro Skate',
    tagline: 'Fisheye energy, sun-bleached colour and a tape hiss.',
    keywords: ['skate', 'skateboard', 'retro', '90s', 'street', 'punk', 'kickflip', 'vhs'],
    grade: { exposure: 0.04, contrast: 1.06, saturation: 1.02, vibrance: 1.04, temperature: 0.14, highlights: 0.06, fade: 0.12, grain: 0.16 },
    look: 'sun-bleached',
    transition: { type: 'whip-pan-left', duration: 0.3 },
    titleId: 'series-title',
    captionPreset: 'boxed',
    effects: [{ effectId: 'vhs', amount: 0.2 }, { effectId: 'grain', amount: 0.2 }, { effectId: 'chroma-split', amount: 0.12 }],
    pacing: { cutMin: 0.6, cutMax: 1.6, beatSync: true },
  },
  {
    id: 'luxury-real-estate',
    name: 'Luxury Real Estate',
    tagline: 'Wide rooms, quiet light and a slow reveal.',
    keywords: ['real estate', 'property', 'luxury', 'interior', 'home tour', 'architecture', 'listing', 'house'],
    grade: { exposure: 0.03, contrast: 1.05, saturation: 0.96, vibrance: 1.04, temperature: 0.04, highlights: -0.1, shadows: 0.05, sharpen: 0.12 },
    look: 'golden-reel',
    transition: { type: 'dissolve', duration: 0.7 },
    titleId: 'place-stamp',
    captionPreset: 'minimal',
    effects: [{ effectId: 'glow', amount: 0.15 }, { effectId: 'sharpen', amount: 0.18 }],
    pacing: { cutMin: 3, cutMax: 5.5, beatSync: false },
  },
  {
    id: 'anime-speed-ramp',
    name: 'Anime Speed Ramp',
    tagline: 'Snap zooms, speed ramps and colour that pops off the frame.',
    keywords: ['anime', 'speed ramp', 'manga', 'fast', 'impact', 'stylised', 'shonen'],
    grade: { contrast: 1.16, saturation: 1.16, vibrance: 1.12, temperature: -0.04, tint: 0.04, highlights: -0.08, sharpen: 0.12 },
    look: 'neon-dusk',
    transition: { type: 'zoom-punch', duration: 0.3 },
    titleId: 'question-hook',
    captionPreset: 'karaoke',
    effects: [{ effectId: 'chroma-split', amount: 0.18 }, { effectId: 'glow', amount: 0.2 }, { effectId: 'zoom-blur', amount: 0.25 }],
    pacing: { cutMin: 0.35, cutMax: 1.1, beatSync: true },
  },
];

const STOP_WORDS = new Set([
  'the', 'and', 'a', 'an', 'of', 'in', 'to', 'for', 'with', 'on', 'by', 'at',
  'from', 'is', 'it', 'my', 'your', 'our', 'that', 'this', 'or', 'as',
]);

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function words(text: string): string[] {
  return text.length === 0 ? [] : text.split(' ');
}

function containsPhrase(haystack: string, phrase: string): boolean {
  return phrase.length > 0 && ` ${haystack} `.includes(` ${phrase} `);
}

/**
 * Score a free-text vibe request against the catalog.
 *
 * A name token is worth 3, an exact keyword phrase 2, and a partial keyword
 * (one meaningful word of a multi-word keyword) 1. Highest score wins; ties
 * keep catalog order. Returns null when the text matches nothing.
 */
export function matchVibe(text: string): VibeMatch | null {
  const haystack = normalise(text);
  if (!haystack) return null;
  const queryWords = words(haystack);

  let best: VibeMatch | null = null;
  for (const vibe of VIBES) {
    let score = 0;
    const matched: string[] = [];

    for (const token of words(normalise(vibe.name))) {
      if (token.length < 3 || STOP_WORDS.has(token)) continue;
      if (queryWords.includes(token)) {
        score += 3;
        matched.push(token);
      }
    }

    for (const keyword of vibe.keywords) {
      const phrase = normalise(keyword);
      if (!phrase) continue;
      if (containsPhrase(haystack, phrase)) {
        score += 2;
        matched.push(phrase);
      } else {
        const part = words(phrase).find((word) => word.length >= 3 && queryWords.includes(word));
        if (part) {
          score += 1;
          matched.push(part);
        }
      }
    }

    if (score === 0) continue;
    if (best && score <= best.score) continue;

    const terms = [...new Set(matched)];
    const reason = terms.length === 1
      ? `Matched "${terms[0]}"`
      : `Matched ${terms.slice(0, 3).map((term) => `"${term}"`).join(', ')}`;
    best = { vibe, score, reason };
  }

  return best;
}