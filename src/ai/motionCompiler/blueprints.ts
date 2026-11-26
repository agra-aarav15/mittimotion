/**
 * MotionSites Art-Direction Blueprints & Visual Taste Rules.
 *
 * Ten curated motion-design systems with exact typography scale ratios,
 * margin/safe-zone math, pacing rules, preferred React-Bits `mm.*` primitives,
 * and MotionSites "zero AI slop" constraints.
 *
 * Every model (DeepSeek, Gemini, OpenRouter, Ollama, CLI) AND the local
 * deterministic fallback selects one of these blueprints so reels feel art-
 * directed by a real motion studio rather than generic centered boxes.
 */
import type { MotionBeatPalette, MotionBeatTypography } from './types';

export type MotionBlueprintId =
  | 'obsidian-kinetic-launch'
  | 'bento-saas-telemetry'
  | 'editorial-luxury-serif'
  | 'terminal-dev-cli'
  | 'brutalist-bold-poster'
  | 'metric-proof-deck'
  | 'product-glass-showcase'
  | 'podcast-quote-reel'
  | 'aurora-gradient-hero'
  | 'architectural-timeline';

export interface MotionBlueprintPalette extends MotionBeatPalette {
  border: string;
}

export interface MotionBlueprintTypography extends MotionBeatTypography {
  /** Display-to-body size ratio (enforced >= 2.2 for clear hierarchy). */
  scaleRatio: number;
  /** Headline size as fraction of min(width, height). */
  headlineSizeFrac: number;
  /** Kicker / mono eyebrow size as fraction of min(width, height). */
  kickerSizeFrac: number;
  /** Supporting body size as fraction of min(width, height). */
  bodySizeFrac: number;
  /** Display line-height multiplier. */
  lineHeightDisplay: number;
}

export interface MotionBlueprintLayout {
  /** Safe margin from each edge as a fraction of frame width/height (0.04..0.10). */
  safeInsetFrac: number;
  /** Internal card padding fraction relative to card width. */
  cardPaddingFrac: number;
  /** Max horizontal content span (1 - 2 * safeInsetFrac). */
  maxContentWidthFrac: number;
  /** Base corner radius in 1080p design pixels. */
  cornerRadiusPx: number;
}

export interface MotionBlueprintPacing {
  /** Recommended opening hook duration [min, max] in seconds. */
  hookDurationSec: readonly [number, number];
  /** Standard layer entrance duration in seconds. */
  enterDurationSec: number;
  /** Standard layer exit duration in seconds. */
  exitDurationSec: number;
  /** Camera kinetic profile. */
  cameraMotion: 'energetic' | 'steady' | 'minimal';
  /** Preferred easing family. */
  preferredEase: 'spring' | 'expoOut' | 'cubicOut';
}

export interface MotionBlueprint {
  id: MotionBlueprintId;
  name: string;
  tagline: string;
  keywords: readonly string[];
  palette: MotionBlueprintPalette;
  typography: MotionBlueprintTypography;
  layout: MotionBlueprintLayout;
  pacing: MotionBlueprintPacing;
  preferredPrimitives: {
    bg: readonly string[];
    text: readonly string[];
    ui: readonly string[];
    draw: readonly string[];
  };
  supportsMode3: boolean;
  tasteRules: readonly string[];
}

/** MotionSites "zero AI slop" constraints enforced across prompts & QA. */
export const MOTION_TASTE_RULES: readonly string[] = [
  'ZERO AI SLOP: never use generic purple/violet/indigo gradients or cyan neon glow.',
  'CONTRAST FIRST: textPrimary on bgPrimary must achieve >= 7:1 contrast; textMuted >= 4.5:1.',
  'SAFE ZONES: keep all foreground typography and cards inside safe margins (4%–10% inset per edge); never bleed headlines onto edges.',
  'TYPOGRAPHY SCALE: maintain a >= 2.2x display-to-body ratio with crisp mono kickers and zero wall-of-text paragraphs.',
  'ONE FOCAL POINT PER BEAT: one primary hero (headline, bento, chart, or window) + disciplined micro-chrome; never stack competing centered boxes.',
  'INTENTIONAL MOTION: land entrances within the first 0.5–0.8s, keep subtle continuous drift/camera breath in the middle, and exit cleanly.',
];

export const MOTION_BLUEPRINTS: readonly MotionBlueprint[] = [
  {
    id: 'obsidian-kinetic-launch',
    name: 'Obsidian Kinetic Launch',
    tagline: 'Warm obsidian studio canvas, crisp ivory headlines, terracotta energy.',
    keywords: ['launch', 'product', 'release', 'announce', 'kinetic', 'saas', 'app', 'studio', 'brand'],
    palette: {
      bgPrimary: '#0f0e0d',
      bgSecondary: '#12100e',
      surface: '#1b1816',
      border: '#2e2925',
      textPrimary: '#f3ede4',
      textMuted: '#a89e93',
      accent: '#ff6a1a',
      accentBright: '#f0a077',
    },
    typography: {
      display: 'Bricolage Grotesque',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 3.0,
      headlineSizeFrac: 0.115,
      kickerSizeFrac: 0.022,
      bodySizeFrac: 0.036,
      lineHeightDisplay: 1.02,
    },
    layout: {
      safeInsetFrac: 0.06,
      cardPaddingFrac: 0.07,
      maxContentWidthFrac: 0.88,
      cornerRadiusPx: 20,
    },
    pacing: {
      hookDurationSec: [1.8, 3.0],
      enterDurationSec: 0.45,
      exitDurationSec: 0.35,
      cameraMotion: 'energetic',
      preferredEase: 'spring',
    },
    preferredPrimitives: {
      bg: ['mm.bg.beams', 'mm.bg.dotGrid'],
      text: ['mm.text.splitPop', 'mm.text.shiny'],
      ui: ['mm.ui.spotlightCard'],
      draw: ['mm.draw.lineWipe', 'mm.draw.svgPath'],
    },
    supportsMode3: true,
    tasteRules: [
      'Anchor hooks with uppercase splitPop headlines and a terracotta accent rule.',
      'Use directional beams sparingly behind the hero focal zone.',
    ],
  },
  {
    id: 'bento-saas-telemetry',
    name: 'Bento SaaS Telemetry',
    tagline: 'Precision multi-cell bento grid with live sparklines and spotlight borders.',
    keywords: ['bento', 'features', 'dashboard', 'telemetry', 'platform', 'workspace', 'suite', 'grid'],
    palette: {
      bgPrimary: '#0c0f12',
      bgSecondary: '#11161c',
      surface: '#171e26',
      border: '#27313d',
      textPrimary: '#f1f5f9',
      textMuted: '#98a6b8',
      accent: '#ff7828',
      accentBright: '#ffb07a',
    },
    typography: {
      display: 'Bricolage Grotesque',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 2.6,
      headlineSizeFrac: 0.085,
      kickerSizeFrac: 0.02,
      bodySizeFrac: 0.032,
      lineHeightDisplay: 1.06,
    },
    layout: {
      safeInsetFrac: 0.055,
      cardPaddingFrac: 0.065,
      maxContentWidthFrac: 0.89,
      cornerRadiusPx: 18,
    },
    pacing: {
      hookDurationSec: [1.6, 2.6],
      enterDurationSec: 0.5,
      exitDurationSec: 0.35,
      cameraMotion: 'steady',
      preferredEase: 'expoOut',
    },
    preferredPrimitives: {
      bg: ['mm.bg.dotGrid', 'mm.bg.grid'],
      text: ['mm.text.blurReveal', 'mm.text.counter'],
      ui: ['mm.ui.bentoGrid', 'mm.ui.spotlightCard'],
      draw: ['mm.chart.sparkline', 'mm.chart.ringProgress'],
    },
    supportsMode3: true,
    tasteRules: [
      'Keep bento cards aligned on an exact 16px/24px rhythm with uniform corner radii.',
      'Pair every KPI number with a short mono kicker and sparkline/progress micro-visual.',
    ],
  },
  {
    id: 'editorial-luxury-serif',
    name: 'Editorial Luxury Serif',
    tagline: 'Espresso ink, warm cream serif display, champagne gold accents, poised ease.',
    keywords: ['luxury', 'editorial', 'fashion', 'serif', 'minimal', 'watch', 'design', 'art', 'magazine', 'craft'],
    palette: {
      bgPrimary: '#110f0d',
      bgSecondary: '#181411',
      surface: '#211b17',
      border: '#3a3028',
      textPrimary: '#f6efe6',
      textMuted: '#b5a798',
      accent: '#d6a96a',
      accentBright: '#edd1a3',
    },
    typography: {
      display: 'Georgia',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 3.4,
      headlineSizeFrac: 0.105,
      kickerSizeFrac: 0.018,
      bodySizeFrac: 0.031,
      lineHeightDisplay: 1.08,
    },
    layout: {
      safeInsetFrac: 0.09,
      cardPaddingFrac: 0.08,
      maxContentWidthFrac: 0.82,
      cornerRadiusPx: 12,
    },
    pacing: {
      hookDurationSec: [2.2, 3.6],
      enterDurationSec: 0.75,
      exitDurationSec: 0.5,
      cameraMotion: 'minimal',
      preferredEase: 'cubicOut',
    },
    preferredPrimitives: {
      bg: ['mm.bg.silk', 'mm.bg.gradient'],
      text: ['mm.text.blurReveal', 'mm.text.shiny'],
      ui: ['mm.ui.glassSurface'],
      draw: ['mm.draw.lineWipe'],
    },
    supportsMode3: false,
    tasteRules: [
      'Protect generous 9% editorial margins and unhurried cubicOut reveals.',
      'Never use harsh camera shake or heavy rounded stickers; rely on fine hairline dividers.',
    ],
  },
  {
    id: 'terminal-dev-cli',
    name: 'Terminal Dev CLI',
    tagline: 'Carbon terminal aesthetic, JetBrains Mono rhythm, amber CLI telemetry.',
    keywords: ['cli', 'terminal', 'dev', 'developer', 'code', 'sdk', 'api', 'git', 'rust', 'typescript', 'mcp', 'deploy'],
    palette: {
      bgPrimary: '#0b0d0e',
      bgSecondary: '#101417',
      surface: '#161c20',
      border: '#263038',
      textPrimary: '#e8edf0',
      textMuted: '#8f9ea8',
      accent: '#f59e0b',
      accentBright: '#fbbf24',
    },
    typography: {
      display: 'JetBrains Mono',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 2.5,
      headlineSizeFrac: 0.088,
      kickerSizeFrac: 0.021,
      bodySizeFrac: 0.032,
      lineHeightDisplay: 1.1,
    },
    layout: {
      safeInsetFrac: 0.06,
      cardPaddingFrac: 0.06,
      maxContentWidthFrac: 0.88,
      cornerRadiusPx: 14,
    },
    pacing: {
      hookDurationSec: [1.6, 2.8],
      enterDurationSec: 0.45,
      exitDurationSec: 0.3,
      cameraMotion: 'steady',
      preferredEase: 'expoOut',
    },
    preferredPrimitives: {
      bg: ['mm.bg.dotGrid', 'mm.bg.grid'],
      text: ['mm.text.decrypted', 'mm.text.glitch'],
      ui: ['mm.ui.terminal', 'mm.ui.codeWindow'],
      draw: ['mm.draw.lineWipe', 'mm.draw.arrow'],
    },
    supportsMode3: true,
    tasteRules: [
      'Lead with real command-line prompts and syntax-clean code blocks (max 8 lines per frame).',
      'Use decrypted text reveals for technical badges and version tags.',
    ],
  },
  {
    id: 'brutalist-bold-poster',
    name: 'Brutalist Bold Poster',
    tagline: 'Stark ink black, archival paper white, signal vermilion, oversized display type.',
    keywords: ['brutalist', 'poster', 'manifesto', 'bold', 'high contrast', 'punk', 'fast', 'statement', 'kinetic'],
    palette: {
      bgPrimary: '#090909',
      bgSecondary: '#141414',
      surface: '#1a1a1a',
      border: '#333333',
      textPrimary: '#f5f2eb',
      textMuted: '#a6a198',
      accent: '#ff3b1d',
      accentBright: '#ff7659',
    },
    typography: {
      display: 'Bricolage Grotesque',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 3.8,
      headlineSizeFrac: 0.135,
      kickerSizeFrac: 0.022,
      bodySizeFrac: 0.034,
      lineHeightDisplay: 0.94,
    },
    layout: {
      safeInsetFrac: 0.045,
      cardPaddingFrac: 0.055,
      maxContentWidthFrac: 0.91,
      cornerRadiusPx: 4,
    },
    pacing: {
      hookDurationSec: [1.2, 2.2],
      enterDurationSec: 0.32,
      exitDurationSec: 0.25,
      cameraMotion: 'energetic',
      preferredEase: 'spring',
    },
    preferredPrimitives: {
      bg: ['mm.bg.grid', 'mm.bg.beams'],
      text: ['mm.text.splitPop', 'mm.text.glitch'],
      ui: ['mm.ui.card'],
      draw: ['mm.draw.lineWipe'],
    },
    supportsMode3: false,
    tasteRules: [
      'Use tight display line-height (0.94), sharp 4px corners, and asymmetric rule lines.',
      'Snap transitions fast; avoid soft blur or pastel gradients.',
    ],
  },
  {
    id: 'metric-proof-deck',
    name: 'Metric Proof Deck',
    tagline: 'Graphite canvas built around animated counters, bar charts, and ring progress.',
    keywords: ['metric', 'metrics', 'revenue', 'growth', 'kpi', 'analytics', 'benchmark', 'stats', 'roi', 'numbers', 'deck'],
    palette: {
      bgPrimary: '#0e1012',
      bgSecondary: '#14181c',
      surface: '#1b2026',
      border: '#2d353f',
      textPrimary: '#f4f4f0',
      textMuted: '#9ea6b0',
      accent: '#e87a38',
      accentBright: '#f4aa78',
    },
    typography: {
      display: 'Bricolage Grotesque',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 3.1,
      headlineSizeFrac: 0.092,
      kickerSizeFrac: 0.021,
      bodySizeFrac: 0.032,
      lineHeightDisplay: 1.04,
    },
    layout: {
      safeInsetFrac: 0.06,
      cardPaddingFrac: 0.065,
      maxContentWidthFrac: 0.88,
      cornerRadiusPx: 16,
    },
    pacing: {
      hookDurationSec: [1.6, 2.8],
      enterDurationSec: 0.55,
      exitDurationSec: 0.35,
      cameraMotion: 'steady',
      preferredEase: 'expoOut',
    },
    preferredPrimitives: {
      bg: ['mm.bg.waves', 'mm.bg.dotGrid'],
      text: ['mm.text.counter', 'mm.text.blurReveal'],
      ui: ['mm.ui.tiltedCard', 'mm.ui.spotlightCard'],
      draw: ['mm.chart.bars', 'mm.chart.ringProgress'],
    },
    supportsMode3: true,
    tasteRules: [
      'Dedicate at least 55% of the frame to clear charts, counters, or ring gauges.',
      'Label axes cleanly with mono units and never overcrowd bars.',
    ],
  },
  {
    id: 'product-glass-showcase',
    name: 'Product Glass Showcase',
    tagline: 'Smoked bronze depth with frosted glass cards and device frames.',
    keywords: ['glass', 'showcase', 'mobile', 'phone', 'browser', 'demo', 'mockup', 'ui', 'iphone', 'web'],
    palette: {
      bgPrimary: '#100e0d',
      bgSecondary: '#1a1614',
      surface: '#241e1b',
      border: '#3b312b',
      textPrimary: '#f5f0ea',
      textMuted: '#b3a79c',
      accent: '#f28c38',
      accentBright: '#f8be86',
    },
    typography: {
      display: 'Bricolage Grotesque',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 2.7,
      headlineSizeFrac: 0.09,
      kickerSizeFrac: 0.02,
      bodySizeFrac: 0.033,
      lineHeightDisplay: 1.05,
    },
    layout: {
      safeInsetFrac: 0.065,
      cardPaddingFrac: 0.07,
      maxContentWidthFrac: 0.87,
      cornerRadiusPx: 24,
    },
    pacing: {
      hookDurationSec: [1.8, 3.0],
      enterDurationSec: 0.6,
      exitDurationSec: 0.4,
      cameraMotion: 'steady',
      preferredEase: 'cubicOut',
    },
    preferredPrimitives: {
      bg: ['mm.bg.aurora', 'mm.bg.silk'],
      text: ['mm.text.shiny', 'mm.text.blurReveal'],
      ui: ['mm.ui.glassSurface', 'mm.ui.browserFrame', 'mm.ui.phoneFrame', 'mm.ui.tiltedCard'],
      draw: ['mm.draw.glowCircle'],
    },
    supportsMode3: true,
    tasteRules: [
      'Frame UI mockups with generous breathing room and subtle 1px highlight borders.',
      'Keep glass overlays crisp with high-contrast foreground text.',
    ],
  },
  {
    id: 'podcast-quote-reel',
    name: 'Podcast Quote Reel',
    tagline: 'Warm slate studio backdrop, centered editorial quote typography, subtle silk motion.',
    keywords: ['podcast', 'quote', 'interview', 'voice', 'story', 'testimonial', 'founder', 'talk', 'speaker'],
    palette: {
      bgPrimary: '#131110',
      bgSecondary: '#1c1816',
      surface: '#25201d',
      border: '#3a322d',
      textPrimary: '#f2ebe1',
      textMuted: '#ada195',
      accent: '#ff6f3c',
      accentBright: '#ffa37c',
    },
    typography: {
      display: 'Bricolage Grotesque',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 2.6,
      headlineSizeFrac: 0.082,
      kickerSizeFrac: 0.02,
      bodySizeFrac: 0.034,
      lineHeightDisplay: 1.12,
    },
    layout: {
      safeInsetFrac: 0.08,
      cardPaddingFrac: 0.08,
      maxContentWidthFrac: 0.84,
      cornerRadiusPx: 20,
    },
    pacing: {
      hookDurationSec: [2.0, 3.2],
      enterDurationSec: 0.65,
      exitDurationSec: 0.45,
      cameraMotion: 'minimal',
      preferredEase: 'cubicOut',
    },
    preferredPrimitives: {
      bg: ['mm.bg.silk', 'mm.bg.waves'],
      text: ['mm.text.blurReveal', 'mm.text.curvedLoop'],
      ui: ['mm.ui.glassSurface'],
      draw: ['mm.draw.lineWipe'],
    },
    supportsMode3: false,
    tasteRules: [
      'Keep quotes to <= 14 words per beat so mobile viewers read effortlessly.',
      'Highlight key phrases with accent tint rather than jarring boxes.',
    ],
  },
  {
    id: 'aurora-gradient-hero',
    name: 'Aurora Gradient Hero',
    tagline: 'Atmospheric sunset aurora waves with gradient headlines and spotlight cards.',
    keywords: ['aurora', 'hero', 'sunset', 'warm', 'glow', 'ambient', 'reveal', 'trailer', 'teaser'],
    palette: {
      bgPrimary: '#0b0a0c',
      bgSecondary: '#151214',
      surface: '#1f1a1c',
      border: '#352b2e',
      textPrimary: '#f5efe9',
      textMuted: '#b0a39e',
      accent: '#ff5e2b',
      accentBright: '#ffb067',
    },
    typography: {
      display: 'Bricolage Grotesque',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 3.1,
      headlineSizeFrac: 0.11,
      kickerSizeFrac: 0.02,
      bodySizeFrac: 0.034,
      lineHeightDisplay: 1.03,
    },
    layout: {
      safeInsetFrac: 0.065,
      cardPaddingFrac: 0.07,
      maxContentWidthFrac: 0.87,
      cornerRadiusPx: 22,
    },
    pacing: {
      hookDurationSec: [1.8, 3.0],
      enterDurationSec: 0.55,
      exitDurationSec: 0.4,
      cameraMotion: 'steady',
      preferredEase: 'expoOut',
    },
    preferredPrimitives: {
      bg: ['mm.bg.aurora', 'mm.bg.beams'],
      text: ['mm.text.gradient', 'mm.text.blurReveal'],
      ui: ['mm.ui.spotlightCard'],
      draw: ['mm.draw.glowCircle'],
    },
    supportsMode3: true,
    tasteRules: [
      'Keep aurora color stops strictly warm (terracotta, ember, amber, obsidian) — zero violet/cyan.',
      'Ensure background luminance stays below 18% so ivory/amber text stays crisp.',
    ],
  },
  {
    id: 'architectural-timeline',
    name: 'Architectural Timeline',
    tagline: 'Drafting charcoal, crisp ochre vectors, animated SVG paths & flow nodes.',
    keywords: ['architecture', 'timeline', 'flow', 'workflow', 'pipeline', 'system', 'roadmap', 'diagram', 'steps', 'how'],
    palette: {
      bgPrimary: '#0c0f12',
      bgSecondary: '#13181e',
      surface: '#192028',
      border: '#2c3744',
      textPrimary: '#eef1f4',
      textMuted: '#96a2ae',
      accent: '#e68a2e',
      accentBright: '#f5b971',
    },
    typography: {
      display: 'Bricolage Grotesque',
      body: 'Bricolage Grotesque',
      mono: 'JetBrains Mono',
      scaleRatio: 2.7,
      headlineSizeFrac: 0.088,
      kickerSizeFrac: 0.02,
      bodySizeFrac: 0.032,
      lineHeightDisplay: 1.06,
    },
    layout: {
      safeInsetFrac: 0.06,
      cardPaddingFrac: 0.06,
      maxContentWidthFrac: 0.88,
      cornerRadiusPx: 12,
    },
    pacing: {
      hookDurationSec: [1.6, 2.8],
      enterDurationSec: 0.5,
      exitDurationSec: 0.35,
      cameraMotion: 'steady',
      preferredEase: 'expoOut',
    },
    preferredPrimitives: {
      bg: ['mm.bg.dotGrid', 'mm.bg.grid'],
      text: ['mm.text.decrypted', 'mm.text.blurReveal'],
      ui: ['mm.ui.card', 'mm.ui.spotlightCard'],
      draw: ['mm.draw.svgPath', 'mm.draw.arrow'],
    },
    supportsMode3: true,
    tasteRules: [
      'Connect nodes left-to-right or top-to-bottom with clear directional arrows or animated SVG paths.',
      'Keep node labels to 1–3 uppercase words for instant scanability.',
    ],
  },
];

const BY_ID = new Map<MotionBlueprintId, MotionBlueprint>(
  MOTION_BLUEPRINTS.map((bp) => [bp.id, bp]),
);

/** Look up a blueprint by id, falling back to Obsidian Kinetic Launch. */
export function getMotionBlueprint(id?: string): MotionBlueprint {
  if (id && BY_ID.has(id as MotionBlueprintId)) {
    return BY_ID.get(id as MotionBlueprintId)!;
  }
  return MOTION_BLUEPRINTS[0];
}

/** Deterministically pick the best MotionSites blueprint for a user brief. */
export function matchMotionBlueprint(prompt: string): MotionBlueprint {
  const clean = (prompt || '').toLowerCase();
  if (!clean.trim()) return MOTION_BLUEPRINTS[0];

  // Explicit blueprint id or name mention wins immediately.
  for (const bp of MOTION_BLUEPRINTS) {
    if (clean.includes(bp.id) || clean.includes(bp.name.toLowerCase())) {
      return bp;
    }
  }

  let best: MotionBlueprint = MOTION_BLUEPRINTS[0];
  let bestScore = 0;
  for (const bp of MOTION_BLUEPRINTS) {
    let score = 0;
    for (const kw of bp.keywords) {
      if (clean.includes(kw)) {
        score += kw.length > 5 ? 3 : 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = bp;
    }
  }
  return best;
}

/** Compact prompt summary of the 10 MotionSites blueprints for Stage 1 & Stage 2. */
export function blueprintPromptSummary(): string {
  return MOTION_BLUEPRINTS.map(
    (bp) =>
      `- "${bp.id}" (${bp.name}): ${bp.tagline} Palette=${bp.palette.bgPrimary}/${bp.palette.accent}, Scale=${bp.typography.scaleRatio}x, Safe=${Math.round(bp.layout.safeInsetFrac * 100)}%, Primitives=[${bp.preferredPrimitives.bg[0]}, ${bp.preferredPrimitives.text[0]}, ${bp.preferredPrimitives.ui[0]}]`,
  ).join('\n');
}

// ---------------------------------------------------------------------------
// WCAG contrast helpers (Visual QA)
// ---------------------------------------------------------------------------

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

function relativeLuminance(rgb: [number, number, number]): number {
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/** WCAG 2.1 contrast ratio between two hex colours (1..21). */
export function contrastRatio(hexA: string, hexB: string): number {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return 1;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/** True when a palette passes the MotionSites contrast & non-slop QA rules. */
export function validateBlueprintPalette(palette: Pick<MotionBeatPalette, 'bgPrimary' | 'textPrimary' | 'textMuted' | 'accent'>): {
  ok: boolean;
  textContrast: number;
  mutedContrast: number;
  issues: string[];
} {
  const issues: string[] = [];
  const textContrast = contrastRatio(palette.textPrimary, palette.bgPrimary);
  const mutedContrast = contrastRatio(palette.textMuted, palette.bgPrimary);
  if (textContrast < 7) {
    issues.push(`textPrimary contrast ${textContrast.toFixed(2)} < 7.0`);
  }
  if (mutedContrast < 4.5) {
    issues.push(`textMuted contrast ${mutedContrast.toFixed(2)} < 4.5`);
  }
  // Reject classic AI-slop violet/purple/neon-cyan accents.
  const accentRgb = parseHexRgb(palette.accent);
  if (accentRgb) {
    const [r, g, b] = accentRgb;
    if (b > 180 && r > 110 && g < 110) {
      issues.push('accent falls into violet/purple AI-slop range');
    }
    if (b > 220 && g > 210 && r < 60) {
      issues.push('accent falls into neon-cyan AI-slop range');
    }
  }
  return { ok: issues.length === 0, textContrast, mutedContrast, issues };
}
