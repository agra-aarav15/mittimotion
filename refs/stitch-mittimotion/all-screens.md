# MittiMotion Stitch export: Studio Editing Bay (full source)

Design system and every screen code.html, so the app UI can match exactly.

## Design system: mittimotion_design_system.md

---
name: "MittiMotion — Studio Editing Bay"
description: "Obsidian, architectural film-editing bay design system built around Claude AI terracotta (#D97757) and Instrument editorial typography."
---

## Overview

MittiMotion is a film studio's editing bay: dark, quiet, expensive, and built around one hero canvas. Every surface sits on a seamless, deeply integrated obsidian (`#0A0A0B`) foundation with ultra-subtle tonal steps (`#0E0E10`, `#141416`, `#1A1A1D`) so there are no harsh grey bands in headers or sections. Claude AI terracotta (`#D97757`) marks only the interactive focal points—the active playhead, selected scene, and primary actions—with zero yellow or amber accents anywhere in the suite.

## Colors

The palette pairs a seamless obsidian (`#0A0A0B`) bay with warm alabaster and pewter typography, and a Claude AI terracotta (`#D97757`) focal accent.

- **Surface & Bay (`surface`, `surface-container-*`):** Seamless obsidian (`#0A0A0B`) with quiet, low-contrast tonal steps (`#0E0E10`, `#141416`, `#1A1A1D`) so headers, rails, and cards blend naturally without harsh grey blocks.
- **Primary (`primary`, `on-primary`):** Claude AI terracotta (`#D97757`) reserved for the active playhead, selected scene indicator, and primary actions (`Render`, `Run`, `Export`). Paired with deep espresso ink (`#1A0904`) for crisp legibility.
- **Typography (`on-surface`, `on-surface-variant`):** Warm alabaster (`#F4F1EF`) for primary titles and scene direction, and warm pewter (`#9B9592`) for timecodes, labels, and secondary choices.

```yaml
colors:
  primary: "#D97757"
  on-primary: "#1A0904"
  primary-container: "#2C160F"
  on-primary-container: "#FFDBD0"
  surface: "#0A0A0B"
  on-surface: "#F4F1EF"
  on-surface-variant: "#9B9592"
  surface-container-low: "#0E0E10"
  on-surface-container-low: "#F4F1EF"
  surface-container: "#141416"
  on-surface-container: "#F4F1EF"
  surface-container-high: "#1A1A1D"
  on-surface-container-high: "#F4F1EF"
  surface-muted: "#9B9592"
  on-surface-muted: "#0A0A0B"
  outline: "#252426"
  outline-variant: "#181719"
  scrim: "#050506"
  error: "#F06464"
  on-error: "#0A0A0B"
```

## Typography

A cohesive Instrument superfamily hierarchy: **Instrument Serif** brings high-fashion editorial authority to project titles, hero statements, and scene headings; **Instrument Sans** handles all interface controls, labels, and direction copy with razor-sharp legibility; **Source Code Pro** sets timecodes and frame counters with `tabular-nums`.

```yaml
typography:
  display-lg:
    fontFamily: "Instrument Serif"
    fontSize: 48px
    fontWeight: 400
    lineHeight: 54px
    letterSpacing: -0.6px
  display-lg-mobile:
    fontFamily: "Instrument Serif"
    fontSize: 34px
    fontWeight: 400
    lineHeight: 40px
    letterSpacing: -0.3px
  headline-lg:
    fontFamily: "Instrument Serif"
    fontSize: 30px
    fontWeight: 400
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Instrument Serif"
    fontSize: 22px
    fontWeight: 400
    lineHeight: 28px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 500
    lineHeight: 22px
    letterSpacing: -0.05px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.4px
  mono-sm:
    fontFamily: "Source Code Pro"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0.2px
```

## Layout & Spacing

The editing bay uses a full-viewport studio shell (`1280px+` desktop-first) where the central 16:9 canvas is the undisputed hero, surrounded by generous dark breathing room. Left and right rails stay slim (`220px` and `280px`), and the bottom timeline stays compact (`88px`–`104px`) so over 65% of the viewport belongs to the picture and its negative space. Built on a strict `4px` / `8px` spacing scale.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 24px
```

## Elevation & Depth

Tonal layers and hairline precision only. Surface hierarchy steps outward from `surface` (`#0A0A0D`) for the main bay, to `surface-container-low` (`#0E0E13`) for the rails and timeline, to `surface-container` (`#13131A`) for interactive cards and inputs. No drop shadows, no backdrop blur, and no glossy borders.

## Shapes

Restrained, architectural corners. Small radii (`4px`–`8px`) keep frames, scene cards, and buttons crisp and tactile without feeling bubbly.

```yaml
rounded:
  sm: 4px
  DEFAULT: 6px
  md: 8px
  lg: 12px
  full: 9999px
```

## Motion & Micro-interaction

Everything eases; nothing snaps. Panels slide in with quiet physical weight (`320ms`, `cubic-bezier(0.22, 1, 0.36, 1)`), buttons press down smoothly (`120ms`, `scale(0.98)`), and the hero canvas dims slightly (`240ms` opacity transition) when a menu or choice drawer opens. Render progress fills frames one by one with calm, real-time cadence.

```yaml
motion:
  press:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  panel-slide:
    duration: 320ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  canvas-dim:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  frame-fill:
    duration: 180ms
    delay: 0ms
    timingFunction: ease-out
```

## Voice & Content Strategy

Calm, direct, directorial. Copy reads like a quiet conversation between a director and an editor—never software jargon or marketing hype. Sentence case for all labels and descriptions. One primary verb for the main action: **Render**.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`

## Do's and Don'ts

- **Do** keep `#B8C0FF` iris-platinum strictly for the single active focal point (playhead, active scene indicator, or primary CTA).
- **Do** give the central canvas generous `#0A0A0D` negative space around it.
- **Don't** use yellow or amber accents, neon glows, drop shadows, or glossy/glassmorphic cards.
- **Don't** crowd the bottom timeline with knobs, sliders, or walls of controls.

## Screen: mittimotion_captions

```html
<!DOCTYPE html><html lang="en" class="dark"><head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MittiMotion — Captions</title>
  <script src="https://cdn.tailwindcss.com?plugins=forms,container-queries"></script>
  <script id="tailwind-config">/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'primary': '#D97757',
        'on-primary': '#1A0904',
        'primary-container': '#2C160F',
        'on-primary-container': '#FFDBD0',
        'surface': '#0A0A0B',
        'on-surface': '#F4F1EF',
        'on-surface-variant': '#9B9592',
        'surface-container-low': '#0E0E10',
        'on-surface-container-low': '#F4F1EF',
        'surface-container': '#141416',
        'on-surface-container': '#F4F1EF',
        'surface-container-high': '#1A1A1D',
        'on-surface-container-high': '#F4F1EF',
        'surface-muted': '#9B9592',
        'on-surface-muted': '#0A0A0B',
        'outline': '#252426',
        'outline-variant': '#181719',
        'scrim': '#050506',
        'error': '#F06464',
        'on-error': '#0A0A0B',
      },
      borderRadius: {
        'sm': '4px',
        'DEFAULT': '6px',
        'md': '8px',
        'lg': '12px',
        'full': '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section': '48px',
        'page-margin': '24px',
      },
      fontFamily: {
        'display': ['"Instrument Serif"', 'sans-serif'],
        'headline': ['"Instrument Serif"', 'sans-serif'],
        'title': ['"Instrument Sans"', 'sans-serif'],
        'body': ['"Instrument Sans"', 'sans-serif'],
        'label': ['"Instrument Sans"', 'sans-serif'],
        'mono': ['"Source Code Pro"', 'monospace'],
      },
      fontSize: {
        'display-lg': ['48px', { lineHeight: '54px', letterSpacing: '-0.6px', fontWeight: '400' }],
        'display-lg-mobile': ['34px', { lineHeight: '40px', letterSpacing: '-0.3px', fontWeight: '400' }],
        'headline-lg': ['30px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.1px', fontWeight: '400' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '-0.05px', fontWeight: '500' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '400' }],
      },
      transitionDuration: {
        'press': '120ms',
        'panel-slide': '320ms',
        'canvas-dim': '240ms',
        'frame-fill': '180ms',
      },
      transitionDelay: {
        'press': '0ms',
        'panel-slide': '0ms',
        'canvas-dim': '0ms',
        'frame-fill': '0ms',
      },
      transitionTimingFunction: {
        'press': 'cubic-bezier(0.2, 0, 0, 1)',
        'panel-slide': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'canvas-dim': 'cubic-bezier(0.2, 0, 0, 1)',
        'frame-fill': 'ease-out',
      },
    },
  },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;
</script>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@400;500&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&amp;display=block" rel="stylesheet">
  <style>
    .material-symbols-outlined {
      display: inline-block;
      width: 1em;
      height: 1em;
      line-height: 1 !important;
      box-sizing: content-box;
      overflow: hidden;
      white-space: nowrap;
      direction: ltr;
      vertical-align: middle;
      font-variation-settings: 'FILL' 0, 'wght' 300, 'GRAD' 0, 'opsz' 20;
    }
    [hidden] { display: none !important; }
    .studio-press {
      transition: transform 120ms cubic-bezier(0.2, 0, 0, 1), background-color 180ms ease, border-color 180ms ease, color 180ms ease;
    }
    .studio-press:active { transform: scale(0.98); }
    .studio-immersive-bg {
      background: #0A0A0B;
    }
    .card-immersive-surface {
      background: #0E0E10;
    }
    ::-webkit-scrollbar { width: 4px; height: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #252426; border-radius: 9999px; }
  </style>
</head>
<body class="studio-immersive-bg text-on-surface font-body antialiased selection:bg-primary selection:text-on-primary">

  <div class="min-h-[1024px] flex flex-col" data-stitch-vh="min-h-[1024px]===min-h-screen">

    <!-- SHARED STUDIO HEADER -->
    <header class="border-b border-outline-variant bg-surface sticky top-0 z-30">
      <div class="max-w-7xl mx-auto h-16 px-gutter-xl flex items-center justify-between gap-gutter-lg">
        <div class="flex items-center gap-gutter-lg">
          <a href="../mittimotion-intro/MittiMotionIntro.html" class="inline-flex items-center gap-gutter-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded">
            <svg width="28" height="28" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="shrink-0">
              <defs>
                <linearGradient id="mm-nav-silver" x1="12" y1="20" x2="36" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#F4F1EF"></stop>
                  <stop offset="100%" stop-color="#8F9599"></stop>
                </linearGradient>
                <linearGradient id="mm-nav-accent" x1="44" y1="20" x2="72" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#FFB59E"></stop>
                  <stop offset="52%" stop-color="#D97757"></stop>
                  <stop offset="100%" stop-color="#8C3B22"></stop>
                </linearGradient>
              </defs>
              <path d="M10 68L18 18L26 31L22 68H10Z" fill="#5A6065"></path>
              <path d="M18 18H30L42.5 46V63L24 31L18 18Z" fill="url(#mm-nav-silver)"></path>
              <path d="M78 68L70 18L62 31L66 68H78Z" fill="#522112"></path>
              <path d="M70 18H58L45.5 46V63L64 31L70 18Z" fill="url(#mm-nav-accent)"></path>
            </svg>
            <span class="font-headline text-headline-md text-on-surface tracking-tight" data-design-text-token="headline-md">MittiMotion</span>
          </a>
          <nav aria-label="Studio sections" class="hidden md:flex items-center gap-gutter-lg">
            <a href="../mittimotion-projects/MittiMotionProjects.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Projects</a>
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Editor</a>
            <a href="../mittimotion-remix/MittiMotionRemix.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Reference Remix</a>
            <a href="../mittimotion-captions/MittiMotionCaptions.html" class="font-label text-label-lg text-on-surface border-b border-primary py-1" data-design-text-token="label-lg">Captions</a>
            <a href="../mittimotion-history/MittiMotionHistory.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">History</a>
          </nav>
        </div>

        <div class="flex items-center gap-gutter-sm">
          <a href="../mittimotion-export/MittiMotionExport.html" data-component-id="button-primary" data-component-type="button" data-component-variant="primary" class="studio-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">
            <span data-design-text-token="label-lg">Export</span>
          </a>
        </div>
      </div>
    </header>

    <!-- MAIN WORKSPACE -->
    <main class="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-xl flex flex-col gap-gutter-lg">

      <div class="flex flex-wrap items-end justify-between gap-gutter-md">
        <div>
          <span class="font-mono text-mono-sm text-primary uppercase tracking-wider">Word-by-Word Caption Track · 9:16 Cut</span>
          <h1 class="font-display text-display-lg text-on-surface" data-design-text-token="display-lg">Captions &amp; Rhythm</h1>
        </div>
        <div class="flex items-center gap-gutter-sm">
          <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">42 words · 00:30:00</span>
          <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline hover:border-primary font-label text-label-lg text-on-surface">
            Sync to timeline
          </a>
        </div>
      </div>

      <!-- 3-COLUMN CAPTION STUDIO -->
      <section class="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)_280px] gap-gutter-lg items-stretch">

        <!-- LEFT: 9:16 LIVE CAPTION PREVIEW -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-lg flex flex-col items-center justify-between gap-gutter-md">
          <div class="w-full flex items-center justify-between">
            <span class="font-mono text-mono-sm text-on-surface-variant uppercase">9:16 Preview</span>
            <span class="font-mono text-mono-sm text-primary tabular-nums">00:04:12</span>
          </div>

          <div class="w-full max-w-[230px] aspect-[9/16] rounded bg-surface border border-outline overflow-hidden relative">
            <img src="https://lh3.googleusercontent.com/aida/ALJJyrBGdBxTrBoQfka6lSoDihYI0pFc4FNvkUwVSc4k5psMwXOVhegR0itOpHUHUk5kCrty1J751wrrb-CiqLWaf7oPczXxX1OOi9x1JI0fnOp0NrQJLk6pRirNEQd44vZdJjM4EX_0pZMOGCXejLCMyC7Cdws60D1NxmGQptU3_iSJmEV29l8oie9kFywdYEdUsxJ1cZXvbL2OnhFk1Z23A0D6Uq7ZjVUDmbMgbvumqKiPUooU0B9se90kDbAWqZ0JBw1dHnGe" alt="Vertical caption preview" class="w-full h-full object-cover">
            <div class="absolute inset-x-3 bottom-8 rounded bg-scrim/85 border border-outline-variant px-gutter-sm py-gutter-xs text-center">
              <p id="live-caption-line" class="font-headline text-headline-md text-on-surface">
                We <span class="text-primary">cut</span> every frame by hand.
              </p>
            </div>
          </div>

          <div class="w-full flex items-center justify-between pt-gutter-xs border-t border-outline-variant">
            <span class="font-label text-label-sm text-on-surface-variant">Safe zone</span>
            <span class="font-mono text-mono-sm text-primary">Lower 20%</span>
          </div>
        </div>

        <!-- CENTER: EDITABLE WORD-BY-WORD TRANSCRIPT -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-lg flex flex-col justify-between gap-gutter-md">
          <div class="flex items-center justify-between border-b border-outline-variant pb-gutter-sm">
            <h2 class="font-headline text-headline-md text-on-surface" data-design-text-token="headline-md">Editable word track</h2>
            <span class="font-mono text-mono-sm text-on-surface-variant">Click any word to highlight or edit</span>
          </div>

          <div class="flex flex-col gap-gutter-md">
            <!-- Cue Block 1 -->
            <div class="rounded bg-surface border border-primary/60 p-gutter-md flex flex-col gap-gutter-sm">
              <div class="flex items-center justify-between">
                <span class="font-mono text-mono-sm text-primary tabular-nums">00:00:12 → 00:04:18</span>
                <span class="font-mono text-mono-sm text-on-surface-variant">Cue 01 · Hook</span>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">We</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-primary font-body text-body-md text-primary">cut</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">every</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">frame</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">by</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">hand.</button>
              </div>
            </div>

            <!-- Cue Block 2 -->
            <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
              <div class="flex items-center justify-between">
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">00:04:20 → 00:09:04</span>
                <span class="font-mono text-mono-sm text-on-surface-variant">Cue 02</span>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">Then</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">let</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">AI</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">pace</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">the</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">rest.</button>
              </div>
            </div>

            <!-- Cue Block 3 -->
            <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
              <div class="flex items-center justify-between">
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">00:09:06 → 00:14:12</span>
                <span class="font-mono text-mono-sm text-on-surface-variant">Cue 03</span>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">No</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">pauses,</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">no</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">filler</button>
                <button type="button" class="word-pill px-2 py-1 rounded bg-surface-container border border-outline-variant font-body text-body-md text-on-surface">words.</button>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-gutter-xs pt-gutter-sm border-t border-outline-variant">
            <input id="word-edit-input" type="text" value="cut" aria-label="Edit selected word" class="flex-1 rounded bg-surface border border-outline-variant focus:border-primary focus:ring-0 px-gutter-md py-gutter-xs font-body text-body-md text-on-surface">
            <button id="word-save-btn" type="button" class="studio-press px-gutter-md py-gutter-xs rounded bg-surface-container border border-outline hover:border-primary font-label text-label-lg text-on-surface">
              Update word
            </button>
          </div>
        </div>

        <!-- RIGHT: STYLE PRESETS -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-lg flex flex-col justify-between gap-gutter-md">
          <div class="flex flex-col gap-gutter-md">
            <span class="font-mono text-mono-sm text-on-surface-variant uppercase">Style Presets</span>

            <div class="flex flex-col gap-gutter-xs">
              <button type="button" data-preset="serif" class="cap-preset studio-press text-left rounded bg-surface border border-primary p-gutter-md">
                <div class="flex items-center justify-between">
                  <span class="font-headline text-title-md text-on-surface">Studio Serif</span>
                  <span class="font-mono text-mono-sm text-primary">Active</span>
                </div>
                <p class="font-body text-body-md text-on-surface-variant mt-0.5">Instrument Serif · Iris highlight</p>
              </button>

              <button type="button" data-preset="kinetic" class="cap-preset studio-press text-left rounded bg-surface border border-outline-variant hover:border-outline p-gutter-md">
                <div class="flex items-center justify-between">
                  <span class="font-title text-title-md text-on-surface">Bold Kinetic</span>
                </div>
                <p class="font-body text-body-md text-on-surface-variant mt-0.5">Instrument Sans · Pop-in per word</p>
              </button>

              <button type="button" data-preset="mono" class="cap-preset studio-press text-left rounded bg-surface border border-outline-variant hover:border-outline p-gutter-md">
                <div class="flex items-center justify-between">
                  <span class="font-mono text-mono-sm text-on-surface">Minimal Mono</span>
                </div>
                <p class="font-body text-body-md text-on-surface-variant mt-0.5">Source Code Pro · Timecode style</p>
              </button>
            </div>
          </div>

          <div class="rounded bg-surface border border-outline-variant p-gutter-md flex items-center justify-between">
            <span class="font-label text-label-sm text-on-surface-variant">Output mode</span>
            <span class="font-mono text-mono-sm text-primary">Burned in</span>
          </div>
        </div>
      </section>
    </main>
  </div>

  <script>
    (function () {
      const wordPills = document.querySelectorAll('.word-pill');
      const wordInput = document.getElementById('word-edit-input');
      const wordSaveBtn = document.getElementById('word-save-btn');
      const presets = document.querySelectorAll('.cap-preset');
      let selectedPill = document.querySelector('.word-pill.text-primary') || wordPills[0];

      wordPills.forEach((pill) => {
        pill.addEventListener('click', () => {
          wordPills.forEach((p) => {
            p.classList.remove('border-primary', 'text-primary');
            p.classList.add('border-outline-variant', 'text-on-surface');
          });
          pill.classList.add('border-primary', 'text-primary');
          pill.classList.remove('border-outline-variant', 'text-on-surface');
          selectedPill = pill;
          wordInput.value = pill.textContent.trim();
        });
      });

      wordSaveBtn.addEventListener('click', () => {
        const val = wordInput.value.trim();
        if (val && selectedPill) {
          selectedPill.textContent = val;
        }
      });

      presets.forEach((btn) => {
        btn.addEventListener('click', () => {
          presets.forEach((b) => {
            b.classList.toggle('border-primary', b === btn);
            b.classList.toggle('border-outline-variant', b !== btn);
          });
        });
      });
    })();
  </script>


</body></html>```

## Screen: mittimotion_claude_ai_video_editor

```html
<!DOCTYPE html><html lang="en" class="dark"><head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MittiMotion — Claude AI Video Editor</title>
  <script src="https://cdn.tailwindcss.com?plugins=forms,container-queries"></script>
  <script id="tailwind-config">/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'primary': '#D97757',
        'on-primary': '#1A0904',
        'primary-container': '#2C160F',
        'on-primary-container': '#FFDBD0',
        'surface': '#0A0A0B',
        'on-surface': '#F4F1EF',
        'on-surface-variant': '#9B9592',
        'surface-container-low': '#0E0E10',
        'on-surface-container-low': '#F4F1EF',
        'surface-container': '#141416',
        'on-surface-container': '#F4F1EF',
        'surface-container-high': '#1A1A1D',
        'on-surface-container-high': '#F4F1EF',
        'surface-muted': '#9B9592',
        'on-surface-muted': '#0A0A0B',
        'outline': '#252426',
        'outline-variant': '#181719',
        'scrim': '#050506',
        'error': '#F06464',
        'on-error': '#0A0A0B',
      },
      borderRadius: {
        'sm': '4px',
        'DEFAULT': '6px',
        'md': '8px',
        'lg': '12px',
        'full': '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section': '48px',
        'page-margin': '24px',
      },
      fontFamily: {
        'display': ['"Instrument Serif"', 'sans-serif'],
        'headline': ['"Instrument Serif"', 'sans-serif'],
        'title': ['"Instrument Sans"', 'sans-serif'],
        'body': ['"Instrument Sans"', 'sans-serif'],
        'label': ['"Instrument Sans"', 'sans-serif'],
        'mono': ['"Source Code Pro"', 'monospace'],
      },
      fontSize: {
        'display-lg': ['48px', { lineHeight: '54px', letterSpacing: '-0.6px', fontWeight: '400' }],
        'display-lg-mobile': ['34px', { lineHeight: '40px', letterSpacing: '-0.3px', fontWeight: '400' }],
        'headline-lg': ['30px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.1px', fontWeight: '400' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '-0.05px', fontWeight: '500' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '400' }],
      },
      transitionDuration: {
        'press': '120ms',
        'panel-slide': '320ms',
        'canvas-dim': '240ms',
        'frame-fill': '180ms',
      },
      transitionDelay: {
        'press': '0ms',
        'panel-slide': '0ms',
        'canvas-dim': '0ms',
        'frame-fill': '0ms',
      },
      transitionTimingFunction: {
        'press': 'cubic-bezier(0.2, 0, 0, 1)',
        'panel-slide': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'canvas-dim': 'cubic-bezier(0.2, 0, 0, 1)',
        'frame-fill': 'ease-out',
      },
    },
  },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;
</script>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@400;500&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&amp;display=block" rel="stylesheet">
  <style>
    .material-symbols-outlined {
      display: inline-block;
      width: 1em;
      height: 1em;
      line-height: 1 !important;
      box-sizing: content-box;
      overflow: hidden;
      white-space: nowrap;
      direction: ltr;
      vertical-align: middle;
      font-variation-settings: 'FILL' 0, 'wght' 300, 'GRAD' 0, 'opsz' 20;
    }
    [hidden] { display: none !important; }

    .studio-panel {
      transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .studio-press {
      transition: transform 120ms cubic-bezier(0.2, 0, 0, 1), background-color 180ms ease, border-color 180ms ease, color 180ms ease;
    }
    .studio-press:active {
      transform: scale(0.98);
    }
    .studio-dim {
      transition: opacity 240ms cubic-bezier(0.2, 0, 0, 1);
    }
    .studio-playhead {
      transition: left 360ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .frame-cell {
      transition: background-color 180ms ease-out, opacity 180ms ease-out, border-color 180ms ease-out;
    }
    .studio-immersive-bg {
      background: #0A0A0B;
    }
    .director-immersive-bg {
      background: #0A0A0B;
    }
    .inspector-immersive-bg {
      background: #0A0A0B;
    }
    .composer-immersive-surface {
      background: #101012;
    }
    .studio-canvas-bg {
      background: #0A0A0B;
    }
    .timeline-immersive-bg {
      background: #0D0D0F;
    }
    input[type="range"].studio-slider {
      -webkit-appearance: none;
      appearance: none;
      height: 4px;
      border-radius: 9999px;
      background: #252426;
      outline: none;
    }
    input[type="range"].studio-slider::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 12px;
      height: 12px;
      border-radius: 9999px;
      background: #D97757;
      border: 2px solid #0A0A0B;
      cursor: pointer;
    }
    ::-webkit-scrollbar { width: 4px; height: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #252426; border-radius: 9999px; }
  </style>
</head>
<body class="studio-immersive-bg text-on-surface font-body antialiased selection:bg-primary selection:text-on-primary">

  <div class="min-h-[1024px] flex bg-surface text-on-surface" data-stitch-vh="min-h-[1024px]===min-h-screen">

    <!-- CLAUDE-STYLE SLIM LEFT SIDEBAR RAIL -->
    <nav aria-label="Workspace" class="w-14 bg-surface-container-low border-r border-outline-variant flex flex-col items-center justify-between py-gutter-md shrink-0 z-30">
      <div class="flex flex-col items-center gap-gutter-md">
        <!-- Brand Mark -->
        <a href="../mittimotion-intro/MittiMotionIntro.html" class="w-8 h-8 rounded flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" title="MittiMotion">
          <svg width="28" height="28" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <defs>
              <linearGradient id="mm-nav-silver" x1="12" y1="20" x2="36" y2="68" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#F4F1EF"></stop>
                <stop offset="100%" stop-color="#8F9599"></stop>
              </linearGradient>
              <linearGradient id="mm-nav-accent" x1="44" y1="20" x2="72" y2="68" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#FFB59E"></stop>
                <stop offset="52%" stop-color="#D97757"></stop>
                <stop offset="100%" stop-color="#8C3B22"></stop>
              </linearGradient>
            </defs>
            <path d="M10 68L18 18L26 31L22 68H10Z" fill="#5A6065"></path>
            <path d="M18 18H30L42.5 46V63L24 31L18 18Z" fill="url(#mm-nav-silver)"></path>
            <path d="M78 68L70 18L62 31L66 68H78Z" fill="#522112"></path>
            <path d="M70 18H58L45.5 46V63L64 31L70 18Z" fill="url(#mm-nav-accent)"></path>
          </svg>
        </a>

        <!-- New Film (toggles Empty State) -->
        <button id="nav-new-film-btn" type="button" title="New film" aria-label="New film" class="studio-press w-9 h-9 rounded bg-surface-container text-on-surface hover:bg-surface-container-high border border-outline-variant flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">add</span>
        </button>

        <!-- Cut / Studio View -->
        <button id="nav-studio-btn" type="button" title="Current cut" aria-label="Current cut" class="studio-press w-9 h-9 rounded text-on-surface-variant hover:text-on-surface hover:bg-surface-container flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">forum</span>
        </button>
      </div>

      <div class="flex flex-col items-center gap-gutter-sm">
        <div class="w-7 h-7 rounded-full bg-surface-container border border-outline flex items-center justify-center">
          <span class="font-label text-label-sm text-on-surface-variant" data-design-text-token="label-sm">M</span>
        </div>
      </div>
    </nav>

    <!-- EMPTY STATE (Claude-style centered prompt) -->
    <main id="empty-state-view" hidden class="flex-1 flex flex-col items-center justify-center px-gutter-xl py-section bg-surface">
      <div class="w-full max-w-2xl flex flex-col items-center text-center gap-gutter-lg">
        <!-- COMPONENT: typography-display -->
        <h1 data-component-id="typography-display" data-component-type="typography" data-component-variant="display" data-design-text-token="display-lg" class="font-display text-display-lg text-on-surface text-balance">Describe the video you want.</h1>

        <!-- Centered Claude-style Composer -->
        <div class="w-full bg-surface-container border border-outline rounded-lg p-gutter-md flex flex-col gap-gutter-md focus-within:border-primary transition-colors duration-press">
          <textarea id="empty-prompt-input" rows="3" placeholder="Write a scene, a mood, or a short sequence..." class="w-full bg-transparent border-0 p-0 text-on-surface placeholder-on-surface-variant font-body text-body-md resize-none focus:ring-0"></textarea>
          <div class="flex items-center justify-between pt-gutter-xs border-t border-outline-variant">
            <span class="font-mono text-mono-sm text-on-surface-variant" data-design-text-token="mono-sm">16:9 · 24 fps · 35mm</span>
            <button id="empty-start-btn" type="button" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg">
              <span data-design-text-token="label-lg">Create cut</span>
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_upward</span>
            </button>
          </div>
        </div>

        <p class="font-body text-body-md text-on-surface-variant max-w-xl text-pretty" data-design-text-token="body-md">
          Example: <button id="use-example-btn" type="button" class="text-on-surface underline decoration-outline underline-offset-4 hover:decoration-primary transition-colors duration-press">A quiet late-night diner after rain, warm tungsten light on wet asphalt, slow dolly in.</button>
        </p>
      </div>
    </main>

    <!-- FILLED CLAUDE AI VIDEO EDITOR 3-COLUMN WORKSPACE -->
    <div id="editor-view" class="flex-1 grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)_312px] min-h-0">

      <!-- LEFT PANE: Immersive Abstract Black OpenCode Director -->
      <section aria-label="Director conversation" class="director-immersive-bg border-r border-outline-variant flex flex-col justify-between min-h-0">

        <!-- Conversation Header -->
        <header class="h-14 px-gutter-lg border-b border-outline-variant flex items-center justify-between shrink-0">
          <div class="flex items-center gap-gutter-sm min-w-0">
            <span class="w-2 h-2 rounded-full bg-primary shrink-0" aria-hidden="true"></span>
            <h1 class="font-headline text-headline-md text-on-surface truncate" data-design-text-token="headline-md">Cedar &amp; Rain</h1>
          </div>
          <div class="flex items-center gap-gutter-sm shrink-0">
            <span class="px-gutter-sm py-0.5 rounded-full bg-surface-container-low border border-outline-variant font-mono text-mono-sm text-on-surface-variant" data-design-text-token="mono-sm">OPENCODE</span>
            <span id="chat-total-duration" class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">15.0s</span>
          </div>
        </header>

        <!-- Messages & Tool-Call Stream -->
        <div id="chat-thread" class="flex-1 overflow-y-auto px-gutter-lg py-gutter-lg flex flex-col gap-gutter-md">

          <!-- User Prompt 1 -->
          <div class="rounded-lg bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm flex flex-col gap-gutter-xs">
            <div class="flex items-center justify-between">
              <span class="font-mono text-mono-sm text-primary" data-design-text-token="mono-sm">&gt; director</span>
              <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">07:14</span>
            </div>
            <p class="font-body text-body-md text-on-surface text-pretty" data-design-text-token="body-md">
              Make a 15-second noir short about a quiet roadside diner after rain. Warm tungsten light, slow pacing.
            </p>
          </div>

          <!-- Bold Multi-Tool-Call Sequence 1 -->
          <div class="flex flex-col gap-gutter-xs">
            <div class="flex items-center justify-between px-gutter-xs">
              <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider" data-design-text-token="mono-sm">5 tool calls</span>
              <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">4.9s total</span>
            </div>

            <div class="rounded-lg bg-surface-container-low border border-outline-variant divide-y divide-outline-variant overflow-hidden">
              <button type="button" data-tool-toggle class="studio-press w-full px-gutter-md py-gutter-xs flex items-center justify-between gap-gutter-sm hover:bg-surface-container text-left">
                <div class="flex items-center gap-gutter-xs min-w-0">
                  <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">check_circle</span>
                  <span class="font-mono text-mono-sm text-on-surface shrink-0">analyze_script</span>
                  <span class="font-mono text-mono-sm text-on-surface-variant truncate">noir_diner · 4 beats</span>
                </div>
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">0.4s</span>
              </button>

              <button type="button" data-tool-scene="0" class="studio-press w-full px-gutter-md py-gutter-xs flex items-center justify-between gap-gutter-sm hover:bg-surface-container text-left">
                <div class="flex items-center gap-gutter-xs min-w-0">
                  <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">movie</span>
                  <span class="font-mono text-mono-sm text-on-surface shrink-0">generate_scene</span>
                  <span class="font-mono text-mono-sm text-on-surface-variant truncate">01 · 35mm · wet_asphalt</span>
                </div>
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">1.8s</span>
              </button>

              <button type="button" data-tool-scene="1" class="studio-press w-full px-gutter-md py-gutter-xs flex items-center justify-between gap-gutter-sm hover:bg-surface-container text-left">
                <div class="flex items-center gap-gutter-xs min-w-0">
                  <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">movie</span>
                  <span class="font-mono text-mono-sm text-on-surface shrink-0">generate_scene</span>
                  <span class="font-mono text-mono-sm text-on-surface-variant truncate">02 · 50mm · coffee_pour</span>
                </div>
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">1.6s</span>
              </button>

              <button type="button" data-tool-scene="2" class="studio-press w-full px-gutter-md py-gutter-xs flex items-center justify-between gap-gutter-sm hover:bg-surface-container text-left">
                <div class="flex items-center gap-gutter-xs min-w-0">
                  <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">graphic_eq</span>
                  <span class="font-mono text-mono-sm text-on-surface shrink-0">compose_audio</span>
                  <span class="font-mono text-mono-sm text-on-surface-variant truncate">rain_asphalt + diner_hum</span>
                </div>
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">0.9s</span>
              </button>

              <button type="button" data-tool-scene="3" class="studio-press w-full px-gutter-md py-gutter-xs flex items-center justify-between gap-gutter-sm hover:bg-surface-container text-left">
                <div class="flex items-center gap-gutter-xs min-w-0">
                  <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">view_timeline</span>
                  <span class="font-mono text-mono-sm text-on-surface shrink-0">sync_timeline</span>
                  <span class="font-mono text-mono-sm text-on-surface-variant truncate">4 clips · 24fps · 15.0s</span>
                </div>
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">0.2s</span>
              </button>
            </div>
          </div>

          <!-- Bold Assistant Summary + Interactive Scene Chips -->
          <div class="flex flex-col gap-gutter-sm">
            <p class="font-body text-body-md text-on-surface text-pretty" data-design-text-token="body-md">
              Cut assembled. Four 35mm anamorphic beats locked to 24 fps. Select any scene to inspect or edit manually on the bay.
            </p>
            <div id="chat-scene-chips" class="grid grid-cols-2 gap-gutter-xs">
              <!-- Populated by JS -->
            </div>
          </div>

          <!-- User Prompt 2 -->
          <div class="rounded-lg bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm flex flex-col gap-gutter-xs">
            <div class="flex items-center justify-between">
              <span class="font-mono text-mono-sm text-primary" data-design-text-token="mono-sm">&gt; director</span>
              <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">07:16</span>
            </div>
            <p class="font-body text-body-md text-on-surface text-pretty" data-design-text-token="body-md">
              Keep the coffee pour locked off and minimal sound.
            </p>
          </div>

          <!-- Tool-Call Sequence 2 -->
          <div class="rounded-lg bg-surface-container-low border border-outline-variant divide-y divide-outline-variant overflow-hidden">
            <button type="button" data-tool-scene="1" class="studio-press w-full px-gutter-md py-gutter-xs flex items-center justify-between gap-gutter-sm hover:bg-surface-container text-left">
              <div class="flex items-center gap-gutter-xs min-w-0">
                <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">videocam</span>
                <span class="font-mono text-mono-sm text-on-surface shrink-0">update_camera</span>
                <span class="font-mono text-mono-sm text-on-surface-variant truncate">scene_02 · Static locked-off</span>
              </div>
              <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">0.3s</span>
            </button>
            <button type="button" data-tool-scene="1" class="studio-press w-full px-gutter-md py-gutter-xs flex items-center justify-between gap-gutter-sm hover:bg-surface-container text-left">
              <div class="flex items-center gap-gutter-xs min-w-0">
                <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">volume_down</span>
                <span class="font-mono text-mono-sm text-on-surface shrink-0">mix_audio</span>
                <span class="font-mono text-mono-sm text-on-surface-variant truncate">stem=&#34;Low diner hum&#34; · -6dB</span>
              </div>
              <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">0.2s</span>
            </button>
          </div>

        </div>

        <!-- Immersive Abstract Black Input Area with Integrated Model Selector & Tool List Menu -->
        <div class="p-gutter-md shrink-0 relative">
          <form id="chat-composer-form" class="composer-immersive-surface rounded-lg border border-outline-variant focus-within:border-primary transition-colors duration-press p-gutter-md flex flex-col gap-gutter-sm">
            <div class="flex items-start gap-gutter-sm">
              <span class="font-mono text-mono-sm text-primary pt-1 select-none">&gt;</span>
              <textarea id="chat-input" rows="2" placeholder="Direct a scene, call a tool, or describe the cut..." class="w-full bg-transparent border-0 p-0 text-on-surface placeholder-on-surface-variant font-body text-body-md resize-none focus:ring-0"></textarea>
            </div>

            <!-- Integrated Model Selector + Dedicated Tool List Menu + Run Button -->
            <div class="flex items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
              <div class="flex items-center gap-gutter-xs relative">

                <!-- Model Selector -->
                <div class="relative">
                  <button id="model-menu-trigger" type="button" aria-expanded="false" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded-md bg-surface-container border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface">
                    <span class="w-1.5 h-1.5 rounded-full bg-primary" aria-hidden="true"></span>
                    <span id="model-current-label">Mitti-Director v2</span>
                    <span class="material-symbols-outlined text-[14px] text-on-surface-variant" aria-hidden="true">expand_more</span>
                  </button>

                  <div id="model-menu-panel" hidden class="studio-panel absolute left-0 bottom-full mb-gutter-sm w-60 rounded-lg bg-surface-container border border-outline p-gutter-xs flex flex-col gap-gutter-xs z-40">
                    <div class="px-gutter-sm py-gutter-xs border-b border-outline-variant">
                      <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider" data-design-text-token="mono-sm">Director Model</span>
                    </div>
                    <button type="button" data-model-opt="Mitti-Director v2" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between">
                      <span class="font-label text-label-sm text-on-surface">Mitti-Director v2</span>
                      <span class="font-mono text-mono-sm text-on-surface-variant">Cinema</span>
                    </button>
                    <button type="button" data-model-opt="Anamorphic-Pro" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between">
                      <span class="font-label text-label-sm text-on-surface">Anamorphic-Pro</span>
                      <span class="font-mono text-mono-sm text-on-surface-variant">35mm</span>
                    </button>
                    <button type="button" data-model-opt="Mitti-Fast 24" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between">
                      <span class="font-label text-label-sm text-on-surface">Mitti-Fast 24</span>
                      <span class="font-mono text-mono-sm text-on-surface-variant">Draft</span>
                    </button>
                  </div>
                </div>

                <!-- Dedicated Tool List Menu Trigger -->
                <div class="relative">
                  <button id="tools-menu-trigger" type="button" aria-expanded="false" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded-md bg-surface-container border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">
                    <span class="material-symbols-outlined text-[14px]" aria-hidden="true">tune</span>
                    <span id="tools-count-label">Tools · 6</span>
                  </button>

                  <!-- Dedicated Tool List Menu Section (soft rounded edges, deep polished dark) -->
                  <div id="tools-menu-panel" hidden class="studio-panel absolute left-0 bottom-full mb-gutter-sm w-72 rounded-lg bg-surface-container border border-outline p-gutter-sm flex flex-col gap-gutter-xs z-40">
                    <div class="flex items-center justify-between px-gutter-xs pb-gutter-xs border-b border-outline-variant">
                      <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider" data-design-text-token="mono-sm">Studio Tools</span>
                      <span class="font-mono text-mono-sm text-primary" data-design-text-token="mono-sm">6 active</span>
                    </div>

                    <button type="button" data-tool-cmd="/analyze_script " class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between gap-gutter-sm">
                      <div class="flex items-center gap-gutter-sm min-w-0">
                        <span class="material-symbols-outlined text-[16px] text-primary shrink-0" aria-hidden="true">check_circle</span>
                        <div class="flex flex-col min-w-0">
                          <span class="font-mono text-mono-sm text-on-surface">analyze_script</span>
                          <span class="font-label text-label-sm text-on-surface-variant truncate">Beat &amp; pacing breakdown</span>
                        </div>
                      </div>
                    </button>

                    <button type="button" data-tool-cmd="/generate_scene " class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between gap-gutter-sm">
                      <div class="flex items-center gap-gutter-sm min-w-0">
                        <span class="material-symbols-outlined text-[16px] text-primary shrink-0" aria-hidden="true">movie</span>
                        <div class="flex flex-col min-w-0">
                          <span class="font-mono text-mono-sm text-on-surface">generate_scene</span>
                          <span class="font-label text-label-sm text-on-surface-variant truncate">35mm frame synthesis</span>
                        </div>
                      </div>
                    </button>

                    <button type="button" data-tool-cmd="/update_camera " class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between gap-gutter-sm">
                      <div class="flex items-center gap-gutter-sm min-w-0">
                        <span class="material-symbols-outlined text-[16px] text-primary shrink-0" aria-hidden="true">videocam</span>
                        <div class="flex flex-col min-w-0">
                          <span class="font-mono text-mono-sm text-on-surface">update_camera</span>
                          <span class="font-label text-label-sm text-on-surface-variant truncate">Lens &amp; motion control</span>
                        </div>
                      </div>
                    </button>

                    <button type="button" data-tool-cmd="/compose_audio " class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between gap-gutter-sm">
                      <div class="flex items-center gap-gutter-sm min-w-0">
                        <span class="material-symbols-outlined text-[16px] text-primary shrink-0" aria-hidden="true">graphic_eq</span>
                        <div class="flex flex-col min-w-0">
                          <span class="font-mono text-mono-sm text-on-surface">compose_audio</span>
                          <span class="font-label text-label-sm text-on-surface-variant truncate">Ambient &amp; foley stems</span>
                        </div>
                      </div>
                    </button>

                    <button type="button" data-tool-cmd="/mix_audio " class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between gap-gutter-sm">
                      <div class="flex items-center gap-gutter-sm min-w-0">
                        <span class="material-symbols-outlined text-[16px] text-primary shrink-0" aria-hidden="true">volume_down</span>
                        <div class="flex flex-col min-w-0">
                          <span class="font-mono text-mono-sm text-on-surface">mix_audio</span>
                          <span class="font-label text-label-sm text-on-surface-variant truncate">Stem level &amp; room tone</span>
                        </div>
                      </div>
                    </button>

                    <button type="button" data-tool-cmd="/sync_timeline " class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded-md hover:bg-surface-container-high flex items-center justify-between gap-gutter-sm">
                      <div class="flex items-center gap-gutter-sm min-w-0">
                        <span class="material-symbols-outlined text-[16px] text-primary shrink-0" aria-hidden="true">view_timeline</span>
                        <div class="flex flex-col min-w-0">
                          <span class="font-mono text-mono-sm text-on-surface">sync_timeline</span>
                          <span class="font-label text-label-sm text-on-surface-variant truncate">24 fps cut assembly</span>
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

              </div>

              <button type="submit" aria-label="Run command" class="studio-press px-gutter-sm py-1 rounded-md bg-primary text-on-primary font-mono text-mono-sm inline-flex items-center gap-gutter-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary shrink-0">
                <span>Run</span>
                <span class="material-symbols-outlined text-[14px]" aria-hidden="true">arrow_upward</span>
              </button>
            </div>
          </form>
        </div>
      </section>

      <!-- CENTER PANE: Studio Artifact Canvas & Slim Timeline -->
      <section aria-label="Video studio artifact" class="flex flex-col studio-canvas-bg min-h-0 relative">

        <!-- Studio Top Bar -->
        <header class="h-14 px-gutter-lg border-b border-outline-variant flex items-center justify-between shrink-0 z-30">
          <div class="flex items-center gap-gutter-md">
            <span id="artifact-scene-badge" class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">Scene 01 · 35mm Anamorphic</span>
          </div>

          <div class="flex items-center gap-gutter-md">
            <button id="toggle-empty-btn" type="button" class="studio-press px-gutter-sm py-gutter-xs rounded text-on-surface-variant hover:text-on-surface hover:bg-surface-container font-label text-label-sm">
              <span data-design-text-token="label-sm">Empty state</span>
            </button>

            <!-- Primary Render Button -->
            <!-- COMPONENT: button-primary -->
            <button id="render-btn" data-component-id="button-primary" data-component-type="button" data-component-variant="primary" type="button" class="studio-press inline-flex items-center justify-center px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              <span data-design-text-token="label-lg">Render</span>
            </button>
          </div>
        </header>

        <!-- Hero Canvas Area with generous dark breathing room -->
        <div class="flex-1 flex flex-col items-center justify-center px-gutter-xl py-gutter-lg relative min-h-[420px]">

          <!-- Canvas Dim Scrim when a menu opens -->
          <div id="canvas-dim-scrim" class="studio-dim pointer-events-none absolute inset-0 bg-scrim/65 opacity-0 z-10" aria-hidden="true"></div>

          <div class="w-full max-w-3xl flex flex-col gap-gutter-md relative z-0">
            <!-- 16:9 Picture Frame -->
            <div class="relative w-full aspect-video rounded bg-surface-container-low border border-outline overflow-hidden">
              <img id="hero-frame-img" src="https://lh3.googleusercontent.com/aida/ALJJyrBnT0CaaYRHZT_LV3zLYWkC7LbNTPmH6FMMHnjOoUZapCUUPZl_-TuzMgWHKj1ujQ_78kw88v8lwEweW7wbvqSC-U98h0M4xUyalC0eBAZtaUz5L-6PrNpRZu3R_7y5CjUfd4ZfJqbB0_UFGYUKmw8EXPvGWsjkEZW-1eR-jZtobEuuOq2Cwq3HlUJ3MA7Dc97tadwEuIZ19QGMcI9AplOHvnluYBKEHRhm2TLOP5svngS3C7G9VP7R1-6E7Q" alt="Scene 01 — Opening street" class="w-full h-full object-cover transition-opacity duration-panel-slide ease-panel-slide">

              <!-- Frame-by-frame Render Overlay -->
              <div id="render-overlay" hidden class="studio-panel absolute inset-0 bg-surface/95 flex flex-col items-center justify-center p-gutter-xl gap-gutter-lg z-20">
                <div class="flex flex-col items-center gap-gutter-xs text-center">
                  <span class="font-label text-label-sm text-primary uppercase tracking-widest" data-design-text-token="label-sm">Rendering master</span>
                  <h2 class="font-headline text-headline-md text-on-surface" data-design-text-token="headline-md">Cedar &amp; Rain — 24 fps</h2>
                </div>

                <div id="render-frame-grid" class="grid grid-cols-8 gap-gutter-xs w-full max-w-md"></div>

                <div class="flex items-center gap-gutter-md">
                  <span id="render-frame-counter" class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">Frame 00 / 24</span>
                  <button id="render-close-btn" type="button" hidden class="studio-press px-gutter-md py-gutter-xs rounded bg-surface-container text-on-surface border border-outline hover:bg-surface-container-high font-label text-label-sm">
                    <span data-design-text-token="label-sm">Return to bay</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Quiet Transport + Manual Edit Access Controls -->
            <div class="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-xs">
              <div class="flex items-center gap-gutter-sm">
                <button id="play-toggle-btn" data-component-id="button-icon" data-component-type="button" data-component-variant="icon" type="button" aria-label="Play preview" class="studio-press inline-flex items-center justify-center w-8 h-8 rounded bg-surface-container text-on-surface hover:bg-surface-container-high">
                  <span id="play-icon" class="material-symbols-outlined text-[18px]" aria-hidden="true">play_arrow</span>
                </button>
                <span id="transport-timecode" class="font-mono text-mono-sm text-on-surface tabular-nums" data-design-text-token="mono-sm">00:00:00</span>
                <span id="transport-total-timecode" class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">/ 00:15:00</span>

                <!-- Manual Duration Trim Stepper -->
                <div class="ml-gutter-xs inline-flex items-center rounded bg-surface-container border border-outline-variant">
                  <button id="dur-dec-btn" type="button" aria-label="Decrease scene duration" class="studio-press px-gutter-xs py-1 text-on-surface-variant hover:text-on-surface font-mono text-mono-sm">-</button>
                  <span id="scene-duration-label" class="px-gutter-xs font-mono text-mono-sm text-on-surface tabular-nums" data-design-text-token="mono-sm">4.0s</span>
                  <button id="dur-inc-btn" type="button" aria-label="Increase scene duration" class="studio-press px-gutter-xs py-1 text-on-surface-variant hover:text-on-surface font-mono text-mono-sm">+</button>
                </div>
              </div>

              <!-- Manual Lens, Motion & Sound Choice Pills (opening dims the canvas) -->
              <div class="flex flex-wrap items-center gap-gutter-xs relative z-20">
                <div class="relative">
                  <button id="lens-menu-trigger" type="button" aria-expanded="false" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-container border border-outline-variant hover:border-outline font-label text-label-sm text-on-surface">
                    <span class="text-on-surface-variant">Lens:</span>
                    <span id="lens-current-label">35mm Anamorphic</span>
                    <span class="material-symbols-outlined text-[16px] text-on-surface-variant" aria-hidden="true">expand_more</span>
                  </button>
                  <div id="lens-menu-panel" hidden class="studio-panel absolute right-0 bottom-full mb-gutter-xs w-48 rounded bg-surface-container-high border border-outline p-gutter-xs flex flex-col gap-gutter-xs z-30">
                    <button type="button" data-lens-opt="35mm Anamorphic" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">35mm Anamorphic</button>
                    <button type="button" data-lens-opt="50mm Prime" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">50mm Prime</button>
                    <button type="button" data-lens-opt="40mm Anamorphic" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">40mm Anamorphic</button>
                    <button type="button" data-lens-opt="24mm Wide" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">24mm Wide</button>
                  </div>
                </div>

                <div class="relative">
                  <button id="motion-menu-trigger" type="button" aria-expanded="false" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-container border border-outline-variant hover:border-outline font-label text-label-sm text-on-surface">
                    <span class="text-on-surface-variant">Motion:</span>
                    <span id="motion-current-label">Slow dolly in</span>
                    <span class="material-symbols-outlined text-[16px] text-on-surface-variant" aria-hidden="true">expand_more</span>
                  </button>
                  <div id="motion-menu-panel" hidden class="studio-panel absolute right-0 bottom-full mb-gutter-xs w-48 rounded bg-surface-container-high border border-outline p-gutter-xs flex flex-col gap-gutter-xs z-30">
                    <button type="button" data-motion-opt="Slow dolly in" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">Slow dolly in</button>
                    <button type="button" data-motion-opt="Static locked-off" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">Static locked-off</button>
                    <button type="button" data-motion-opt="Gentle pan left" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">Gentle pan left</button>
                    <button type="button" data-motion-opt="Handheld breath" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">Handheld breath</button>
                  </div>
                </div>

                <div class="relative">
                  <button id="sound-menu-trigger" type="button" aria-expanded="false" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-container border border-outline-variant hover:border-outline font-label text-label-sm text-on-surface">
                    <span class="text-on-surface-variant">Sound:</span>
                    <span id="sound-current-label">Rain on asphalt</span>
                    <span class="material-symbols-outlined text-[16px] text-on-surface-variant" aria-hidden="true">expand_more</span>
                  </button>
                  <div id="sound-menu-panel" hidden class="studio-panel absolute right-0 bottom-full mb-gutter-xs w-48 rounded bg-surface-container-high border border-outline p-gutter-xs flex flex-col gap-gutter-xs z-30">
                    <button type="button" data-sound-opt="Rain on asphalt" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">Rain on asphalt</button>
                    <button type="button" data-sound-opt="Low diner hum" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">Low diner hum</button>
                    <button type="button" data-sound-opt="Glass &amp; quiet room" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">Glass &amp; quiet room</button>
                    <button type="button" data-sound-opt="Distant highway" class="studio-press w-full text-left px-gutter-sm py-gutter-xs rounded hover:bg-surface-container font-label text-label-sm text-on-surface">Distant highway</button>
                  </div>
                </div>
              </div>
            </div>

            <!-- In-place Editable Direction Sentence + Manual Clip Actions -->
            <div class="rounded bg-surface-container-low border border-outline-variant focus-within:border-primary transition-colors duration-press px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-md">
              <input id="direction-input" type="text" aria-label="Scene direction sentence" value="A quiet late-night diner street after rain, warm tungsten light spilling onto wet asphalt." class="flex-1 bg-transparent border-0 p-0 text-on-surface font-body text-body-md focus:ring-0">
              <span id="direction-saved-badge" class="font-mono text-mono-sm text-on-surface-variant opacity-0 transition-opacity duration-press shrink-0" data-design-text-token="mono-sm">Saved</span>
            </div>
          </div>
        </div>

        <!-- Professional NLE Multi-Track Timeline & Timestamp Bar -->
        <footer aria-label="Timeline" class="h-36 timeline-immersive-bg border-t border-outline-variant flex flex-col shrink-0 z-20 select-none">
          <!-- Timeline Toolbar -->
          <div class="h-9 px-gutter-sm border-b border-outline-variant flex items-center justify-between gap-2 shrink-0 overflow-hidden">
            <!-- Left: Master SMPTE Timecode & Snap -->
            <div class="flex items-center gap-1.5 shrink-0">
              <div class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-surface border border-outline-variant whitespace-nowrap">
                <span class="w-1.5 h-1.5 rounded-full bg-primary shrink-0" aria-hidden="true"></span>
                <span id="tl-playhead-tc" class="font-mono text-[11px] text-primary tabular-nums">00:00:00:00</span>
              </div>
              <span class="font-mono text-[11px] text-on-surface-variant tabular-nums whitespace-nowrap">24fps</span>
              <button id="tl-snap-btn" type="button" aria-pressed="true" title="Magnetic snap" class="studio-press inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-container border border-primary/60 font-mono text-[11px] text-primary whitespace-nowrap">
                <span class="material-symbols-outlined text-[12px]" aria-hidden="true">grid_on</span>
                <span>Snap</span>
              </button>
            </div>

            <!-- Center: Frame-Step & Cut-Jump Transport -->
            <div class="flex items-center gap-0.5 shrink-0">
              <button id="tl-prev-cut-btn" type="button" title="Previous cut" aria-label="Previous cut" class="studio-press w-6 h-6 rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center">
                <span class="material-symbols-outlined text-[14px]" aria-hidden="true">skip_previous</span>
              </button>
              <button id="tl-prev-frame-btn" type="button" title="Step back 1 frame" aria-label="Step back 1 frame" class="studio-press px-1.5 h-6 rounded hover:bg-surface-container font-mono text-[11px] text-on-surface-variant hover:text-on-surface whitespace-nowrap">-1f</button>
              <button id="tl-next-frame-btn" type="button" title="Step forward 1 frame" aria-label="Step forward 1 frame" class="studio-press px-1.5 h-6 rounded hover:bg-surface-container font-mono text-[11px] text-on-surface-variant hover:text-on-surface whitespace-nowrap">+1f</button>
              <button id="tl-next-cut-btn" type="button" title="Next cut" aria-label="Next cut" class="studio-press w-6 h-6 rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center">
                <span class="material-symbols-outlined text-[14px]" aria-hidden="true">skip_next</span>
              </button>
            </div>

            <!-- Right: Cut Tools & Timeline Zoom -->
            <div class="flex items-center gap-1.5 shrink-0">
              <button id="split-scene-btn" type="button" class="studio-press inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface font-mono text-[11px] whitespace-nowrap">
                <span class="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">content_cut</span>
                <span>Razor</span>
              </button>
              <button id="add-scene-btn" type="button" class="studio-press inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface font-mono text-[11px] whitespace-nowrap">
                <span class="material-symbols-outlined text-[13px]" aria-hidden="true">add</span>
                <span>Clip</span>
              </button>
              <div class="h-3.5 w-px bg-outline-variant" aria-hidden="true"></div>
              <div class="flex items-center gap-0.5 whitespace-nowrap">
                <button id="tl-zoom-out" type="button" aria-label="Zoom out timeline" class="studio-press w-5 h-5 rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface font-mono text-[11px] flex items-center justify-center">-</button>
                <span id="tl-zoom-label" class="font-mono text-[11px] text-on-surface-variant tabular-nums w-8 text-center">100%</span>
                <button id="tl-zoom-in" type="button" aria-label="Zoom in timeline" class="studio-press w-5 h-5 rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface font-mono text-[11px] flex items-center justify-center">+</button>
              </div>
            </div>
          </div>

          <!-- Ruler + Multi-Track Area -->
          <div class="flex-1 flex flex-col min-h-0 px-gutter-md py-1.5 gap-1">
            <!-- SMPTE Timecode Ruler -->
            <div class="flex items-center gap-gutter-sm h-5">
              <div class="w-9 shrink-0 font-mono text-[10px] text-on-surface-variant uppercase text-right pr-1">TC</div>
              <div class="flex-1 relative h-full border-b border-outline-variant flex items-end justify-between font-mono text-[10px] text-on-surface-variant tabular-nums pb-0.5">
                <span class="relative pl-0.5">00:00:00</span>
                <span>00:04:00</span>
                <span>00:08:00</span>
                <span>00:12:00</span>
                <span id="ruler-end" class="pr-0.5">00:15:00</span>
              </div>
            </div>

            <!-- Tracks Container with Continuous Playhead -->
            <div class="flex-1 flex items-stretch gap-gutter-sm min-h-0">
              <!-- Track Labels -->
              <div class="w-9 shrink-0 flex flex-col gap-1">
                <div class="flex-1 rounded-sm bg-surface-container border border-outline-variant flex items-center justify-center font-mono text-[10px] text-on-surface">V1</div>
                <div class="h-6 rounded-sm bg-surface-container-low border border-outline-variant flex items-center justify-center font-mono text-[10px] text-on-surface-variant">A1</div>
              </div>

              <!-- Clips & Playhead -->
              <div class="flex-1 relative flex flex-col gap-1 min-w-0">
                <div id="timeline-playhead" class="studio-playhead pointer-events-none absolute top-0 bottom-0 w-0.5 bg-primary z-20" style="left: 0%;">
                  <div class="w-2.5 h-2.5 rounded-sm rotate-45 bg-primary -translate-x-[4px] -translate-y-1.5"></div>
                </div>
                <div id="timeline-blocks" class="flex-1 w-full flex items-stretch gap-1 min-w-0"></div>
                <div id="audio-timeline-blocks" class="h-6 w-full flex items-stretch gap-1 min-w-0"></div>
              </div>
            </div>
          </div>
        </footer>

      </section>

      <!-- RIGHT PANE: Dedicated Manual Editing Column (Pro NLE Inspector) -->
      <aside aria-label="Manual inspector" class="inspector-immersive-bg border-l border-outline-variant flex flex-col justify-between min-h-0">
        <!-- Inspector Header -->
        <header class="h-14 px-gutter-md border-b border-outline-variant flex items-center justify-between shrink-0">
          <div class="flex items-center gap-gutter-sm min-w-0">
            <span class="material-symbols-outlined text-[16px] text-primary shrink-0" aria-hidden="true">tune</span>
            <h2 class="font-title text-title-md text-on-surface truncate" data-design-text-token="title-md">Manual Inspector</h2>
          </div>
          <div class="flex items-center gap-gutter-xs shrink-0">
            <span id="inspector-scene-tag" class="px-gutter-xs py-0.5 rounded bg-surface-container border border-outline-variant font-mono text-mono-sm text-primary tabular-nums">SC 01</span>
            <button id="inspector-reset-btn" type="button" title="Reset clip parameters" aria-label="Reset clip parameters" class="studio-press w-7 h-7 rounded hover:bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center">
              <span class="material-symbols-outlined text-[15px]" aria-hidden="true">restart_alt</span>
            </button>
          </div>
        </header>

        <!-- Scrollable Manual Controls -->
        <div class="flex-1 overflow-y-auto px-gutter-md py-gutter-md flex flex-col gap-gutter-md">

          <!-- 1. Precise Timestamp & Cut Controls -->
          <div class="rounded-lg bg-surface-container-low/80 border border-outline-variant p-gutter-sm flex flex-col gap-gutter-sm">
            <div class="flex items-center justify-between">
              <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider">Timecode &amp; Cut</span>
              <span class="font-mono text-mono-sm text-primary tabular-nums">24.00 fps</span>
            </div>

            <div class="grid grid-cols-3 gap-gutter-xs">
              <div class="rounded bg-surface border border-outline-variant px-gutter-xs py-1 flex flex-col">
                <span class="font-mono text-[10px] text-on-surface-variant uppercase">In</span>
                <span id="inspector-tc-in" class="font-mono text-mono-sm text-on-surface tabular-nums">00:00:00</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant px-gutter-xs py-1 flex flex-col">
                <span class="font-mono text-[10px] text-on-surface-variant uppercase">Out</span>
                <span id="inspector-tc-out" class="font-mono text-mono-sm text-on-surface tabular-nums">00:04:00</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant px-gutter-xs py-1 flex flex-col">
                <span class="font-mono text-[10px] text-on-surface-variant uppercase">Dur</span>
                <span id="inspector-tc-dur" class="font-mono text-mono-sm text-primary tabular-nums">4.00s</span>
              </div>
            </div>

            <!-- Frame-accurate Nudge Row -->
            <div class="grid grid-cols-4 gap-gutter-xs">
              <button type="button" data-nudge="-0.5" class="studio-press py-1 rounded bg-surface-container border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">-0.5s</button>
              <button type="button" data-nudge="-0.0417" class="studio-press py-1 rounded bg-surface-container border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">-1f</button>
              <button type="button" data-nudge="0.0417" class="studio-press py-1 rounded bg-surface-container border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">+1f</button>
              <button type="button" data-nudge="0.5" class="studio-press py-1 rounded bg-surface-container border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">+0.5s</button>
            </div>

            <!-- NLE Clip Operations -->
            <div class="grid grid-cols-3 gap-gutter-xs pt-gutter-xs border-t border-outline-variant">
              <button id="inspector-razor-btn" type="button" class="studio-press py-1 px-gutter-xs rounded bg-surface-container border border-outline-variant hover:border-primary inline-flex items-center justify-center gap-1 font-label text-label-sm text-on-surface">
                <span class="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">content_cut</span>
                <span>Razor</span>
              </button>
              <button id="inspector-dup-btn" type="button" class="studio-press py-1 px-gutter-xs rounded bg-surface-container border border-outline-variant hover:border-outline inline-flex items-center justify-center gap-1 font-label text-label-sm text-on-surface">
                <span class="material-symbols-outlined text-[13px]" aria-hidden="true">content_copy</span>
                <span>Dup</span>
              </button>
              <button id="inspector-del-btn" type="button" class="studio-press py-1 px-gutter-xs rounded bg-surface-container border border-outline-variant hover:border-error inline-flex items-center justify-center gap-1 font-label text-label-sm text-on-surface-variant hover:text-error">
                <span class="material-symbols-outlined text-[13px]" aria-hidden="true">delete</span>
                <span>Del</span>
              </button>
            </div>
          </div>

          <!-- 2. Transform & Framing -->
          <div class="rounded-lg bg-surface-container-low/80 border border-outline-variant p-gutter-sm flex flex-col gap-gutter-sm">
            <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider">Transform &amp; Framing</span>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between">
                <label for="ctrl-scale" class="font-label text-label-sm text-on-surface-variant">Scale</label>
                <span id="val-scale" class="font-mono text-mono-sm text-on-surface tabular-nums">100%</span>
              </div>
              <input id="ctrl-scale" type="range" min="100" max="150" step="1" value="100" class="studio-slider w-full">
            </div>

            <div class="grid grid-cols-2 gap-gutter-xs">
              <div class="flex items-center justify-between rounded bg-surface border border-outline-variant px-gutter-xs py-1">
                <span class="font-mono text-mono-sm text-on-surface-variant">X</span>
                <div class="flex items-center gap-1">
                  <button type="button" data-pan="x:-4" class="text-on-surface-variant hover:text-on-surface font-mono text-mono-sm px-1">-</button>
                  <span id="val-pan-x" class="font-mono text-mono-sm text-on-surface tabular-nums">0</span>
                  <button type="button" data-pan="x:4" class="text-on-surface-variant hover:text-on-surface font-mono text-mono-sm px-1">+</button>
                </div>
              </div>
              <div class="flex items-center justify-between rounded bg-surface border border-outline-variant px-gutter-xs py-1">
                <span class="font-mono text-mono-sm text-on-surface-variant">Y</span>
                <div class="flex items-center gap-1">
                  <button type="button" data-pan="y:-4" class="text-on-surface-variant hover:text-on-surface font-mono text-mono-sm px-1">-</button>
                  <span id="val-pan-y" class="font-mono text-mono-sm text-on-surface tabular-nums">0</span>
                  <button type="button" data-pan="y:4" class="text-on-surface-variant hover:text-on-surface font-mono text-mono-sm px-1">+</button>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-3 gap-gutter-xs">
              <button type="button" data-aspect="2.39:1" class="aspect-pill studio-press py-1 rounded bg-surface-container border border-primary font-mono text-mono-sm text-primary">2.39:1</button>
              <button type="button" data-aspect="16:9" class="aspect-pill studio-press py-1 rounded bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">16:9</button>
              <button type="button" data-aspect="1.85:1" class="aspect-pill studio-press py-1 rounded bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">1.85:1</button>
            </div>
          </div>

          <!-- 3. Color & Film Grade -->
          <div class="rounded-lg bg-surface-container-low/80 border border-outline-variant p-gutter-sm flex flex-col gap-gutter-sm">
            <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider">Color &amp; Grade</span>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between">
                <label for="ctrl-exposure" class="font-label text-label-sm text-on-surface-variant">Exposure</label>
                <span id="val-exposure" class="font-mono text-mono-sm text-on-surface tabular-nums">0.0 EV</span>
              </div>
              <input id="ctrl-exposure" type="range" min="-20" max="20" step="1" value="0" class="studio-slider w-full">
            </div>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between">
                <label for="ctrl-contrast" class="font-label text-label-sm text-on-surface-variant">Contrast</label>
                <span id="val-contrast" class="font-mono text-mono-sm text-on-surface tabular-nums">105%</span>
              </div>
              <input id="ctrl-contrast" type="range" min="80" max="135" step="1" value="105" class="studio-slider w-full">
            </div>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between">
                <label for="ctrl-temp" class="font-label text-label-sm text-on-surface-variant">Temp</label>
                <span id="val-temp" class="font-mono text-mono-sm text-on-surface tabular-nums">4400K</span>
              </div>
              <input id="ctrl-temp" type="range" min="3200" max="6500" step="100" value="4400" class="studio-slider w-full">
            </div>
          </div>

          <!-- 4. Speed & Audio Mix -->
          <div class="rounded-lg bg-surface-container-low/80 border border-outline-variant p-gutter-sm flex flex-col gap-gutter-sm">
            <div class="flex items-center justify-between">
              <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider">Speed &amp; Audio</span>
              <button id="ctrl-mute-btn" type="button" class="studio-press px-gutter-xs py-0.5 rounded bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">Mute</button>
            </div>

            <div class="grid grid-cols-4 gap-gutter-xs">
              <button type="button" data-speed="0.5x" class="speed-pill studio-press py-1 rounded bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">0.5x</button>
              <button type="button" data-speed="0.75x" class="speed-pill studio-press py-1 rounded bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">0.75x</button>
              <button type="button" data-speed="1.0x" class="speed-pill studio-press py-1 rounded bg-surface-container border border-primary font-mono text-mono-sm text-primary">1.0x</button>
              <button type="button" data-speed="1.5x" class="speed-pill studio-press py-1 rounded bg-surface-container border border-outline-variant font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">1.5x</button>
            </div>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between">
                <label for="ctrl-gain" class="font-label text-label-sm text-on-surface-variant">Stem Gain</label>
                <span id="val-gain" class="font-mono text-mono-sm text-on-surface tabular-nums">-3.0 dB</span>
              </div>
              <input id="ctrl-gain" type="range" min="-24" max="6" step="0.5" value="-3" class="studio-slider w-full">
            </div>
          </div>

        </div>
      </aside>
    </div>
  </div>

  <script data-stitch-original-script="dfc156d0d9ae27d5===../../images/scene_01_diner_rain.jpg|||fbc1fbe44dfa2752===../../images/scene_02_coffee_pour.jpg|||c6a97895941c6770===../../images/scene_03_window_silhouette.jpg|||8334e20a6f1d00d9===../../images/scene_04_tail_lights.jpg">
    (function () {
      const scenes = [
        {
          id: 1,
          num: '01',
          title: 'Opening street',
          duration: 4.0,
          timecode: '00:00:00',
          img: 'https://lh3.googleusercontent.com/aida/ALJJyrBnT0CaaYRHZT_LV3zLYWkC7LbNTPmH6FMMHnjOoUZapCUUPZl_-TuzMgWHKj1ujQ_78kw88v8lwEweW7wbvqSC-U98h0M4xUyalC0eBAZtaUz5L-6PrNpRZu3R_7y5CjUfd4ZfJqbB0_UFGYUKmw8EXPvGWsjkEZW-1eR-jZtobEuuOq2Cwq3HlUJ3MA7Dc97tadwEuIZ19QGMcI9AplOHvnluYBKEHRhm2TLOP5svngS3C7G9VP7R1-6E7Q',
          direction: 'A quiet late-night diner street after rain, warm tungsten light spilling onto wet asphalt.',
          motion: 'Slow dolly in',
          sound: 'Rain on asphalt',
          lens: '35mm Anamorphic'
        },
        {
          id: 2,
          num: '02',
          title: 'Counter pour',
          duration: 3.5,
          timecode: '00:04:00',
          img: 'https://lh3.googleusercontent.com/aida/ALJJyrCMEbcKNJQbMoAZjThe-PkYeiEF_ely1TRMp-BXiVBqteOj8nEkn2N9-4UC4xmVVnYaZjwwILDsHcINzLvwoRcK2sue0N495T84PIVZqCN_cpFPk1XZoeSXKLos5NlgnWMqKaSkwj3tPjI0iZ8gTtiZctN1xAna4GrF9PC7apqNY0P8HalRKLCnnh7lyyEvqalyLyddefnsq3_ypKIcOxmbA6wBYB_3TWhaiTWv0Wp-SlBfbsBd7gY88ACZ8vmg',
          direction: 'Black coffee pours into a heavy ceramic mug on dark walnut as steam rises into amber side light.',
          motion: 'Static locked-off',
          sound: 'Low diner hum',
          lens: '50mm Prime'
        },
        {
          id: 3,
          num: '03',
          title: 'Window rain',
          duration: 4.0,
          timecode: '00:07:12',
          img: 'https://lh3.googleusercontent.com/aida/ALJJyrBGdBxTrBoQfka6lSoDihYI0pFc4FNvkUwVSc4k5psMwXOVhegR0itOpHUHUk5kCrty1J751wrrb-CiqLWaf7oPczXxX1OOi9x1JI0fnOp0NrQJLk6pRirNEQd44vZdJjM4EX_0pZMOGCXejLCMyC7Cdws60D1NxmGQptU3_iSJmEV29l8oie9kFywdYEdUsxJ1cZXvbL2OnhFk1Z23A0D6Uq7ZjVUDmbMgbvumqKiPUooU0B9se90kDbAWqZ0JBw1dHnGe',
          direction: 'She watches the empty street through rain-streaked glass, warm interior glow holding the frame.',
          motion: 'Handheld breath',
          sound: 'Glass & quiet room',
          lens: '40mm Anamorphic'
        },
        {
          id: 4,
          num: '04',
          title: 'Highway fade',
          duration: 3.5,
          timecode: '00:11:12',
          img: 'https://lh3.googleusercontent.com/aida/ALJJyrBQXOEcmdmy99c3t0is-PJuYQshcTQ6mezPk0yqZ33Eam8BEjnPMDSgSP1HG7qCQyK2DVtzrpBK5H2dRFhc1kG9wUHm--ehJ2avxcSuEDuEuopMiphEyuO4HeDl3cGEpuJRWk1r8CYgn5osY1PYTYES8DWH304DTTD5ZVf7fO1NiMfbDdw8AZhyvuZFn3WBvebd3jBc4EZRWt-xEERhvCIKU8Fm1tBJ6i1YehMFav8t43de-YjDJco-qDM6b3Nn',
          direction: 'A vintage sedan pulls away down the wet two-lane highway, amber streetlights trailing into dark.',
          motion: 'Gentle pan left',
          sound: 'Distant highway',
          lens: '35mm Anamorphic'
        }
      ];

      let activeIndex = 0;
      let isPlaying = false;
      let playTimer = null;
      let openMenu = null;
      let renderTimer = null;

      const chatSceneChipsEl = document.getElementById('chat-scene-chips');
      const timelineBlocksEl = document.getElementById('timeline-blocks');
      const playheadEl = document.getElementById('timeline-playhead');
      const heroImgEl = document.getElementById('hero-frame-img');
      const directionInputEl = document.getElementById('direction-input');
      const directionSavedEl = document.getElementById('direction-saved-badge');
      const lensLabelEl = document.getElementById('lens-current-label');
      const motionLabelEl = document.getElementById('motion-current-label');
      const soundLabelEl = document.getElementById('sound-current-label');
      const transportTimecodeEl = document.getElementById('transport-timecode');
      const transportTotalEl = document.getElementById('transport-total-timecode');
      const sceneDurationLabelEl = document.getElementById('scene-duration-label');
      const chatTotalDurationEl = document.getElementById('chat-total-duration');
      const rulerEndEl = document.getElementById('ruler-end');
      const artifactBadgeEl = document.getElementById('artifact-scene-badge');

      const emptyViewEl = document.getElementById('empty-state-view');
      const editorViewEl = document.getElementById('editor-view');
      const dimScrimEl = document.getElementById('canvas-dim-scrim');
      const lensTrigger = document.getElementById('lens-menu-trigger');
      const lensPanel = document.getElementById('lens-menu-panel');
      const motionTrigger = document.getElementById('motion-menu-trigger');
      const motionPanel = document.getElementById('motion-menu-panel');
      const soundTrigger = document.getElementById('sound-menu-trigger');
      const soundPanel = document.getElementById('sound-menu-panel');

      const renderBtn = document.getElementById('render-btn');
      const renderOverlay = document.getElementById('render-overlay');
      const renderGrid = document.getElementById('render-frame-grid');
      const renderCounter = document.getElementById('render-frame-counter');
      const renderCloseBtn = document.getElementById('render-close-btn');

      const playToggleBtn = document.getElementById('play-toggle-btn');
      const playIcon = document.getElementById('play-icon');

      function totalDuration() {
        return scenes.reduce((sum, s) => sum + s.duration, 0);
      }

      function formatTC(seconds) {
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        const frames = Math.round((seconds - Math.floor(seconds)) * 24);
        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
      }

      const tlPlayheadTcEl = document.getElementById('tl-playhead-tc');
      const audioTimelineBlocksEl = document.getElementById('audio-timeline-blocks');
      const tlZoomLabelEl = document.getElementById('tl-zoom-label');
      let timelineZoom = 100;
      let snapEnabled = true;

      function syncDurationsAndTimecodes() {
        let elapsed = 0;
        scenes.forEach((s, i) => {
          s.num = String(i + 1).padStart(2, '0');
          s.timecode = formatTC(elapsed);
          elapsed += s.duration;
        });
        const total = totalDuration();
        transportTotalEl.textContent = `/ ${formatTC(total)}`;
        chatTotalDurationEl.textContent = `${total.toFixed(1)}s`;
        rulerEndEl.textContent = formatTC(total);
        if (tlPlayheadTcEl && scenes[activeIndex]) {
          tlPlayheadTcEl.textContent = `00:${scenes[activeIndex].timecode}`;
        }
      }

      function renderChatSceneChips() {
        chatSceneChipsEl.innerHTML = '';
        scenes.forEach((scene, idx) => {
          const isActive = idx === activeIndex;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = [
            'studio-press w-full text-left rounded px-gutter-sm py-gutter-xs border flex items-center justify-between gap-gutter-sm',
            isActive
              ? 'bg-surface-container border-primary'
              : 'bg-surface border-outline-variant hover:bg-surface-container'
          ].join(' ');
          btn.innerHTML = `
            <div class="flex items-center gap-gutter-sm min-w-0">
              <span class="font-mono text-mono-sm tabular-nums ${isActive ? 'text-primary' : 'text-on-surface-variant'}">${scene.num}</span>
              <span class="font-label text-label-sm text-on-surface truncate">${scene.title}</span>
            </div>
            <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">${scene.duration.toFixed(1)}s</span>
          `;
          btn.addEventListener('click', () => selectScene(idx));
          chatSceneChipsEl.appendChild(btn);
        });
      }

      function renderTimeline() {
        syncDurationsAndTimecodes();
        const total = totalDuration();
        timelineBlocksEl.innerHTML = '';
        if (audioTimelineBlocksEl) audioTimelineBlocksEl.innerHTML = '';
        let elapsed = 0;

        scenes.forEach((scene, idx) => {
          const isActive = idx === activeIndex;
          const pct = (scene.duration / total) * 100;
          if (idx === activeIndex) {
            playheadEl.style.left = `${(elapsed / total) * 100}%`;
          }
          elapsed += scene.duration;

          const block = document.createElement('button');
          block.type = 'button';
          block.style.width = `${pct}%`;
          block.className = [
            'studio-press relative h-full rounded-sm px-gutter-sm flex items-center justify-between border text-left overflow-hidden',
            isActive
              ? 'bg-surface-container-high border-primary'
              : 'bg-surface-container border-outline-variant hover:border-outline'
          ].join(' ');

          block.innerHTML = `
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="font-mono text-[11px] tabular-nums ${isActive ? 'text-primary' : 'text-on-surface-variant'}">${scene.num}</span>
              <span class="font-label text-label-sm text-on-surface truncate hidden sm:inline">${scene.title}</span>
            </div>
            <span class="font-mono text-[10px] text-on-surface-variant tabular-nums shrink-0 ml-1">${scene.duration.toFixed(1)}s</span>
          `;
          block.addEventListener('click', () => selectScene(idx));
          timelineBlocksEl.appendChild(block);

          if (audioTimelineBlocksEl) {
            const aBlock = document.createElement('button');
            aBlock.type = 'button';
            aBlock.style.width = `${pct}%`;
            aBlock.className = [
              'studio-press relative h-full rounded-sm px-gutter-xs flex items-center justify-between border text-left overflow-hidden',
              isActive
                ? 'bg-surface-container border-primary/50'
                : 'bg-surface-container-low border-outline-variant hover:border-outline'
            ].join(' ');
            const bars = [35, 65, 45, 80, 55, 70, 40, 60].map((h) =>
              `<span class="w-0.5 rounded-full ${isActive ? 'bg-primary/70' : 'bg-on-surface-variant/35'}" style="height:${h}%"></span>`
            ).join('');
            aBlock.innerHTML = `
              <span class="font-mono text-[10px] text-on-surface-variant truncate">${scene.sound}</span>
              <div class="flex items-center gap-0.5 h-3.5 shrink-0 ml-1">${bars}</div>
            `;
            aBlock.addEventListener('click', () => selectScene(idx));
            audioTimelineBlocksEl.appendChild(aBlock);
          }
        });
      }

      document.getElementById('tl-snap-btn').addEventListener('click', (e) => {
        snapEnabled = !snapEnabled;
        const btn = e.currentTarget;
        btn.setAttribute('aria-pressed', String(snapEnabled));
        btn.classList.toggle('border-primary/60', snapEnabled);
        btn.classList.toggle('text-primary', snapEnabled);
        btn.classList.toggle('border-outline-variant', !snapEnabled);
        btn.classList.toggle('text-on-surface-variant', !snapEnabled);
      });

      document.getElementById('tl-prev-cut-btn').addEventListener('click', () => {
        selectScene(Math.max(0, activeIndex - 1));
      });
      document.getElementById('tl-next-cut-btn').addEventListener('click', () => {
        selectScene(Math.min(scenes.length - 1, activeIndex + 1));
      });
      document.getElementById('tl-prev-frame-btn').addEventListener('click', () => {
        scenes[activeIndex].duration = Math.max(0.5, Math.round((scenes[activeIndex].duration - 0.0417) * 100) / 100);
        selectScene(activeIndex);
      });
      document.getElementById('tl-next-frame-btn').addEventListener('click', () => {
        scenes[activeIndex].duration = Math.min(15.0, Math.round((scenes[activeIndex].duration + 0.0417) * 100) / 100);
        selectScene(activeIndex);
      });
      document.getElementById('tl-zoom-out').addEventListener('click', () => {
        timelineZoom = Math.max(50, timelineZoom - 25);
        tlZoomLabelEl.textContent = `${timelineZoom}%`;
      });
      document.getElementById('tl-zoom-in').addEventListener('click', () => {
        timelineZoom = Math.min(200, timelineZoom + 25);
        tlZoomLabelEl.textContent = `${timelineZoom}%`;
      });

      // Manual Inspector DOM refs
      const inspSceneTagEl = document.getElementById('inspector-scene-tag');
      const inspTcInEl = document.getElementById('inspector-tc-in');
      const inspTcOutEl = document.getElementById('inspector-tc-out');
      const inspTcDurEl = document.getElementById('inspector-tc-dur');
      const ctrlScale = document.getElementById('ctrl-scale');
      const valScale = document.getElementById('val-scale');
      const valPanX = document.getElementById('val-pan-x');
      const valPanY = document.getElementById('val-pan-y');
      const ctrlExposure = document.getElementById('ctrl-exposure');
      const valExposure = document.getElementById('val-exposure');
      const ctrlContrast = document.getElementById('ctrl-contrast');
      const valContrast = document.getElementById('val-contrast');
      const ctrlTemp = document.getElementById('ctrl-temp');
      const valTemp = document.getElementById('val-temp');
      const ctrlGain = document.getElementById('ctrl-gain');
      const valGain = document.getElementById('val-gain');
      const ctrlMuteBtn = document.getElementById('ctrl-mute-btn');

      const modelTrigger = document.getElementById('model-menu-trigger');
      const modelPanel = document.getElementById('model-menu-panel');
      const modelLabelEl = document.getElementById('model-current-label');
      const toolsTrigger = document.getElementById('tools-menu-trigger');
      const toolsPanel = document.getElementById('tools-menu-panel');
      const chatInputEl = document.getElementById('chat-input');

      function ensureManualProps(scene) {
        if (scene.scale === undefined) scene.scale = 100;
        if (scene.panX === undefined) scene.panX = 0;
        if (scene.panY === undefined) scene.panY = 0;
        if (scene.aspect === undefined) scene.aspect = '2.39:1';
        if (scene.exposure === undefined) scene.exposure = 0;
        if (scene.contrast === undefined) scene.contrast = 105;
        if (scene.temp === undefined) scene.temp = 4400;
        if (scene.speed === undefined) scene.speed = '1.0x';
        if (scene.gain === undefined) scene.gain = -3.0;
        if (scene.muted === undefined) scene.muted = false;
      }

      function applyVisualGrading(scene) {
        ensureManualProps(scene);
        const brightness = 1 + (scene.exposure / 40);
        const warmth = Math.max(0, (5000 - scene.temp) / 4500);
        heroImgEl.style.transform = `scale(${scene.scale / 100}) translate(${scene.panX}px, ${scene.panY}px)`;
        heroImgEl.style.filter = `brightness(${brightness.toFixed(2)}) contrast(${scene.contrast}%) sepia(${(warmth * 0.35).toFixed(2)})`;
      }

      function syncInspector(scene) {
        ensureManualProps(scene);
        let inSec = 0;
        for (let i = 0; i < activeIndex; i++) inSec += scenes[i].duration;
        const outSec = inSec + scene.duration;

        inspSceneTagEl.textContent = `SC ${scene.num}`;
        inspTcInEl.textContent = formatTC(inSec);
        inspTcOutEl.textContent = formatTC(outSec);
        inspTcDurEl.textContent = `${scene.duration.toFixed(2)}s`;

        ctrlScale.value = scene.scale;
        valScale.textContent = `${scene.scale}%`;
        valPanX.textContent = scene.panX;
        valPanY.textContent = scene.panY;

        ctrlExposure.value = scene.exposure;
        valExposure.textContent = `${(scene.exposure / 10).toFixed(1)} EV`;
        ctrlContrast.value = scene.contrast;
        valContrast.textContent = `${scene.contrast}%`;
        ctrlTemp.value = scene.temp;
        valTemp.textContent = `${scene.temp}K`;

        ctrlGain.value = scene.gain;
        valGain.textContent = scene.muted ? 'Muted' : `${Number(scene.gain).toFixed(1)} dB`;
        ctrlMuteBtn.classList.toggle('border-primary', scene.muted);
        ctrlMuteBtn.classList.toggle('text-primary', scene.muted);

        document.querySelectorAll('.aspect-pill').forEach((p) => {
          const active = p.getAttribute('data-aspect') === scene.aspect;
          p.classList.toggle('border-primary', active);
          p.classList.toggle('text-primary', active);
          p.classList.toggle('border-outline-variant', !active);
          p.classList.toggle('text-on-surface-variant', !active);
        });

        document.querySelectorAll('.speed-pill').forEach((p) => {
          const active = p.getAttribute('data-speed') === scene.speed;
          p.classList.toggle('border-primary', active);
          p.classList.toggle('text-primary', active);
          p.classList.toggle('border-outline-variant', !active);
          p.classList.toggle('text-on-surface-variant', !active);
        });

        applyVisualGrading(scene);
      }

      function selectScene(idx) {
        activeIndex = idx;
        syncDurationsAndTimecodes();
        const scene = scenes[activeIndex];
        heroImgEl.style.opacity = '0.65';
        setTimeout(() => {
          heroImgEl.src = scene.img;
          heroImgEl.alt = `Scene ${scene.num} — ${scene.title}`;
          heroImgEl.style.opacity = '1';
        }, 120);

        directionInputEl.value = scene.direction;
        lensLabelEl.textContent = scene.lens;
        motionLabelEl.textContent = scene.motion;
        soundLabelEl.textContent = scene.sound;
        sceneDurationLabelEl.textContent = `${scene.duration.toFixed(1)}s`;
        transportTimecodeEl.textContent = scene.timecode;
        artifactBadgeEl.textContent = `Scene ${scene.num} · ${scene.lens}`;

        syncInspector(scene);
        renderChatSceneChips();
        renderTimeline();
      }

      // Manual duration trim
      document.getElementById('dur-dec-btn').addEventListener('click', () => {
        if (scenes[activeIndex].duration > 1.0) {
          scenes[activeIndex].duration = Math.round((scenes[activeIndex].duration - 0.5) * 10) / 10;
          selectScene(activeIndex);
        }
      });

      document.getElementById('dur-inc-btn').addEventListener('click', () => {
        if (scenes[activeIndex].duration < 12.0) {
          scenes[activeIndex].duration = Math.round((scenes[activeIndex].duration + 0.5) * 10) / 10;
          selectScene(activeIndex);
        }
      });

      // Inspector Frame-Accurate Nudges
      document.querySelectorAll('[data-nudge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const delta = parseFloat(btn.getAttribute('data-nudge'));
          const next = Math.min(15.0, Math.max(0.5, Math.round((scenes[activeIndex].duration + delta) * 100) / 100));
          scenes[activeIndex].duration = next;
          selectScene(activeIndex);
        });
      });

      // Manual Split, Duplicate, Delete & Add Clip
      function splitActiveClip() {
        const cur = scenes[activeIndex];
        if (cur.duration < 1.5) return;
        const half = Math.round((cur.duration / 2) * 100) / 100;
        cur.duration = half;
        scenes.splice(activeIndex + 1, 0, {
          ...cur,
          id: Date.now(),
          title: `${cur.title} B`,
          duration: half
        });
        selectScene(activeIndex + 1);
      }

      document.getElementById('split-scene-btn').addEventListener('click', splitActiveClip);
      document.getElementById('inspector-razor-btn').addEventListener('click', splitActiveClip);

      document.getElementById('inspector-dup-btn').addEventListener('click', () => {
        const cur = scenes[activeIndex];
        scenes.splice(activeIndex + 1, 0, { ...cur, id: Date.now(), title: `${cur.title} Copy` });
        selectScene(activeIndex + 1);
      });

      document.getElementById('inspector-del-btn').addEventListener('click', () => {
        if (scenes.length <= 1) return;
        scenes.splice(activeIndex, 1);
        selectScene(Math.max(0, activeIndex - 1));
      });

      document.getElementById('add-scene-btn').addEventListener('click', () => {
        const cur = scenes[activeIndex];
        scenes.push({
          ...cur,
          id: Date.now(),
          title: 'New clip',
          duration: 3.0,
          direction: 'Describe the next shot or edit manually.'
        });
        selectScene(scenes.length - 1);
      });

      // Inspector Sliders & Steppers
      ctrlScale.addEventListener('input', () => {
        scenes[activeIndex].scale = Number(ctrlScale.value);
        syncInspector(scenes[activeIndex]);
      });

      document.querySelectorAll('[data-pan]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [axis, step] = btn.getAttribute('data-pan').split(':');
          const cur = scenes[activeIndex];
          ensureManualProps(cur);
          if (axis === 'x') cur.panX = Math.max(-40, Math.min(40, cur.panX + Number(step)));
          if (axis === 'y') cur.panY = Math.max(-40, Math.min(40, cur.panY + Number(step)));
          syncInspector(cur);
        });
      });

      document.querySelectorAll('.aspect-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
          scenes[activeIndex].aspect = btn.getAttribute('data-aspect');
          syncInspector(scenes[activeIndex]);
        });
      });

      ctrlExposure.addEventListener('input', () => {
        scenes[activeIndex].exposure = Number(ctrlExposure.value);
        syncInspector(scenes[activeIndex]);
      });

      ctrlContrast.addEventListener('input', () => {
        scenes[activeIndex].contrast = Number(ctrlContrast.value);
        syncInspector(scenes[activeIndex]);
      });

      ctrlTemp.addEventListener('input', () => {
        scenes[activeIndex].temp = Number(ctrlTemp.value);
        syncInspector(scenes[activeIndex]);
      });

      document.querySelectorAll('.speed-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
          scenes[activeIndex].speed = btn.getAttribute('data-speed');
          syncInspector(scenes[activeIndex]);
        });
      });

      ctrlGain.addEventListener('input', () => {
        scenes[activeIndex].gain = Number(ctrlGain.value);
        scenes[activeIndex].muted = false;
        syncInspector(scenes[activeIndex]);
      });

      ctrlMuteBtn.addEventListener('click', () => {
        scenes[activeIndex].muted = !scenes[activeIndex].muted;
        syncInspector(scenes[activeIndex]);
      });

      document.getElementById('inspector-reset-btn').addEventListener('click', () => {
        const s = scenes[activeIndex];
        s.scale = 100; s.panX = 0; s.panY = 0; s.aspect = '2.39:1';
        s.exposure = 0; s.contrast = 105; s.temp = 4400;
        s.speed = '1.0x'; s.gain = -3.0; s.muted = false;
        syncInspector(s);
      });

      let saveTimeout = null;
      directionInputEl.addEventListener('input', () => {
        scenes[activeIndex].direction = directionInputEl.value;
        directionSavedEl.style.opacity = '1';
        clearTimeout(saveTimeout);
        saveTimeout = setTimeout(() => {
          directionSavedEl.style.opacity = '0';
        }, 1200);
      });

      function closeMenus() {
        lensPanel.hidden = true;
        motionPanel.hidden = true;
        soundPanel.hidden = true;
        modelPanel.hidden = true;
        toolsPanel.hidden = true;
        lensTrigger.setAttribute('aria-expanded', 'false');
        motionTrigger.setAttribute('aria-expanded', 'false');
        soundTrigger.setAttribute('aria-expanded', 'false');
        modelTrigger.setAttribute('aria-expanded', 'false');
        toolsTrigger.setAttribute('aria-expanded', 'false');
        dimScrimEl.style.opacity = '0';
        openMenu = null;
      }

      function toggleMenu(type) {
        if (openMenu === type) {
          closeMenus();
          return;
        }
        closeMenus();
        openMenu = type;
        if (type === 'lens' || type === 'motion' || type === 'sound') {
          dimScrimEl.style.opacity = '1';
        }
        if (type === 'lens') {
          lensPanel.hidden = false;
          lensTrigger.setAttribute('aria-expanded', 'true');
        } else if (type === 'motion') {
          motionPanel.hidden = false;
          motionTrigger.setAttribute('aria-expanded', 'true');
        } else if (type === 'sound') {
          soundPanel.hidden = false;
          soundTrigger.setAttribute('aria-expanded', 'true');
        } else if (type === 'model') {
          modelPanel.hidden = false;
          modelTrigger.setAttribute('aria-expanded', 'true');
        } else if (type === 'tools') {
          toolsPanel.hidden = false;
          toolsTrigger.setAttribute('aria-expanded', 'true');
        }
      }

      lensTrigger.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu('lens'); });
      motionTrigger.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu('motion'); });
      soundTrigger.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu('sound'); });
      modelTrigger.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu('model'); });
      toolsTrigger.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu('tools'); });

      modelPanel.querySelectorAll('[data-model-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          modelLabelEl.textContent = btn.getAttribute('data-model-opt');
          closeMenus();
        });
      });

      toolsPanel.querySelectorAll('[data-tool-cmd]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cmd = btn.getAttribute('data-tool-cmd');
          chatInputEl.value = cmd + chatInputEl.value.replace(/^\/\w+\s*/, '');
          closeMenus();
          chatInputEl.focus();
        });
      });

      lensPanel.querySelectorAll('[data-lens-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.getAttribute('data-lens-opt');
          scenes[activeIndex].lens = val;
          lensLabelEl.textContent = val;
          artifactBadgeEl.textContent = `Scene ${scenes[activeIndex].num} · ${val}`;
          closeMenus();
        });
      });

      motionPanel.querySelectorAll('[data-motion-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.getAttribute('data-motion-opt');
          scenes[activeIndex].motion = val;
          motionLabelEl.textContent = val;
          closeMenus();
        });
      });

      soundPanel.querySelectorAll('[data-sound-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.getAttribute('data-sound-opt');
          scenes[activeIndex].sound = val;
          soundLabelEl.textContent = val;
          closeMenus();
        });
      });

      document.addEventListener('click', (e) => {
        if (
          openMenu &&
          !lensPanel.contains(e.target) &&
          !motionPanel.contains(e.target) &&
          !soundPanel.contains(e.target) &&
          !modelPanel.contains(e.target) &&
          !toolsPanel.contains(e.target)
        ) {
          closeMenus();
        }
      });

      // Tool-call rows jump to scene
      document.querySelectorAll('[data-tool-scene]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-tool-scene'));
          if (!Number.isNaN(idx) && scenes[idx]) selectScene(idx);
        });
      });

      playToggleBtn.addEventListener('click', () => {
        isPlaying = !isPlaying;
        playIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
        if (isPlaying) {
          playTimer = setInterval(() => {
            selectScene((activeIndex + 1) % scenes.length);
          }, 2200);
        } else {
          clearInterval(playTimer);
        }
      });

      // OpenCode composer appends bold command + multi-tool-call trace
      document.getElementById('chat-composer-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = document.getElementById('chat-input');
        const text = input.value.trim();
        if (!text) return;

        const thread = document.getElementById('chat-thread');
        const cur = scenes[activeIndex];

        const userBlock = document.createElement('div');
        userBlock.className = 'rounded bg-surface-container border-l-2 border-primary px-gutter-md py-gutter-sm flex flex-col gap-gutter-xs';
        userBlock.innerHTML = `
          <div class="flex items-center justify-between">
            <span class="font-mono text-mono-sm text-primary">&gt; director</span>
            <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">now</span>
          </div>
          <p class="font-body text-body-md text-on-surface text-pretty">${text}</p>
        `;
        thread.appendChild(userBlock);

        cur.direction = text;
        directionInputEl.value = text;

        const toolTrace = document.createElement('div');
        toolTrace.className = 'rounded bg-surface border border-outline-variant divide-y divide-outline-variant overflow-hidden';
        toolTrace.innerHTML = `
          <div class="px-gutter-sm py-gutter-xs flex items-center justify-between gap-gutter-sm">
            <div class="flex items-center gap-gutter-xs min-w-0">
              <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">check_circle</span>
              <span class="font-mono text-mono-sm text-on-surface shrink-0">parse_direction</span>
              <span class="font-mono text-mono-sm text-on-surface-variant truncate">scene_${cur.num}</span>
            </div>
            <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">0.1s</span>
          </div>
          <div class="px-gutter-sm py-gutter-xs flex items-center justify-between gap-gutter-sm">
            <div class="flex items-center gap-gutter-xs min-w-0">
              <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">movie</span>
              <span class="font-mono text-mono-sm text-on-surface shrink-0">update_scene</span>
              <span class="font-mono text-mono-sm text-on-surface-variant truncate">${cur.lens} · ${cur.motion}</span>
            </div>
            <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">0.6s</span>
          </div>
          <div class="px-gutter-sm py-gutter-xs flex items-center justify-between gap-gutter-sm">
            <div class="flex items-center gap-gutter-xs min-w-0">
              <span class="material-symbols-outlined text-[14px] text-primary shrink-0" aria-hidden="true">view_timeline</span>
              <span class="font-mono text-mono-sm text-on-surface shrink-0">sync_timeline</span>
              <span class="font-mono text-mono-sm text-on-surface-variant truncate">${scenes.length} clips · ${totalDuration().toFixed(1)}s</span>
            </div>
            <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">0.1s</span>
          </div>
        `;
        thread.appendChild(toolTrace);

        input.value = '';
        thread.scrollTop = thread.scrollHeight;
      });

      // Frame-by-frame Render progress
      function startRender() {
        closeMenus();
        renderOverlay.hidden = false;
        renderCloseBtn.hidden = true;
        renderGrid.innerHTML = '';
        const totalFrames = 24;
        const cells = [];

        for (let i = 0; i < totalFrames; i++) {
          const cell = document.createElement('div');
          cell.className = 'frame-cell aspect-video rounded-sm bg-surface-container border border-outline-variant opacity-40';
          renderGrid.appendChild(cell);
          cells.push(cell);
        }

        let current = 0;
        renderCounter.textContent = `Frame 00 / ${totalFrames}`;
        clearInterval(renderTimer);

        renderTimer = setInterval(() => {
          if (current < totalFrames) {
            cells[current].classList.remove('bg-surface-container', 'border-outline-variant', 'opacity-40');
            cells[current].classList.add('bg-primary', 'border-primary', 'opacity-100');
            current++;
            renderCounter.textContent = `Frame ${String(current).padStart(2, '0')} / ${totalFrames}`;
          } else {
            clearInterval(renderTimer);
            renderCounter.textContent = 'Master ready · 24 / 24 frames';
            renderCloseBtn.hidden = false;
          }
        }, 90);
      }

      renderBtn.addEventListener('click', startRender);
      renderCloseBtn.addEventListener('click', () => {
        clearInterval(renderTimer);
        renderOverlay.hidden = true;
      });

      // Empty state <-> Studio cut toggles
      function setEmptyState(showEmpty) {
        emptyViewEl.hidden = !showEmpty;
        editorViewEl.hidden = showEmpty;
      }

      document.getElementById('toggle-empty-btn').addEventListener('click', () => setEmptyState(true));
      document.getElementById('nav-new-film-btn').addEventListener('click', () => setEmptyState(true));
      document.getElementById('nav-studio-btn').addEventListener('click', () => setEmptyState(false));

      document.getElementById('use-example-btn').addEventListener('click', () => {
        setEmptyState(false);
        selectScene(0);
      });

      document.getElementById('empty-start-btn').addEventListener('click', () => {
        const val = document.getElementById('empty-prompt-input').value.trim();
        if (val) scenes[0].direction = val;
        setEmptyState(false);
        selectScene(0);
      });

      selectScene(0);
    })();
  </script>


</body></html>```

## Screen: mittimotion_export

```html
<!DOCTYPE html><html lang="en" class="dark"><head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MittiMotion — Export</title>
  <script src="https://cdn.tailwindcss.com?plugins=forms,container-queries"></script>
  <script id="tailwind-config">/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'primary': '#D97757',
        'on-primary': '#1A0904',
        'primary-container': '#2C160F',
        'on-primary-container': '#FFDBD0',
        'surface': '#0A0A0B',
        'on-surface': '#F4F1EF',
        'on-surface-variant': '#9B9592',
        'surface-container-low': '#0E0E10',
        'on-surface-container-low': '#F4F1EF',
        'surface-container': '#141416',
        'on-surface-container': '#F4F1EF',
        'surface-container-high': '#1A1A1D',
        'on-surface-container-high': '#F4F1EF',
        'surface-muted': '#9B9592',
        'on-surface-muted': '#0A0A0B',
        'outline': '#252426',
        'outline-variant': '#181719',
        'scrim': '#050506',
        'error': '#F06464',
        'on-error': '#0A0A0B',
      },
      borderRadius: {
        'sm': '4px',
        'DEFAULT': '6px',
        'md': '8px',
        'lg': '12px',
        'full': '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section': '48px',
        'page-margin': '24px',
      },
      fontFamily: {
        'display': ['"Instrument Serif"', 'sans-serif'],
        'headline': ['"Instrument Serif"', 'sans-serif'],
        'title': ['"Instrument Sans"', 'sans-serif'],
        'body': ['"Instrument Sans"', 'sans-serif'],
        'label': ['"Instrument Sans"', 'sans-serif'],
        'mono': ['"Source Code Pro"', 'monospace'],
      },
      fontSize: {
        'display-lg': ['48px', { lineHeight: '54px', letterSpacing: '-0.6px', fontWeight: '400' }],
        'display-lg-mobile': ['34px', { lineHeight: '40px', letterSpacing: '-0.3px', fontWeight: '400' }],
        'headline-lg': ['30px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.1px', fontWeight: '400' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '-0.05px', fontWeight: '500' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '400' }],
      },
      transitionDuration: {
        'press': '120ms',
        'panel-slide': '320ms',
        'canvas-dim': '240ms',
        'frame-fill': '180ms',
      },
      transitionDelay: {
        'press': '0ms',
        'panel-slide': '0ms',
        'canvas-dim': '0ms',
        'frame-fill': '0ms',
      },
      transitionTimingFunction: {
        'press': 'cubic-bezier(0.2, 0, 0, 1)',
        'panel-slide': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'canvas-dim': 'cubic-bezier(0.2, 0, 0, 1)',
        'frame-fill': 'ease-out',
      },
    },
  },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;
</script>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@400;500&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&amp;display=block" rel="stylesheet">
  <style>
    .material-symbols-outlined {
      display: inline-block;
      width: 1em;
      height: 1em;
      line-height: 1 !important;
      box-sizing: content-box;
      overflow: hidden;
      white-space: nowrap;
      direction: ltr;
      vertical-align: middle;
      font-variation-settings: 'FILL' 0, 'wght' 300, 'GRAD' 0, 'opsz' 20;
    }
    [hidden] { display: none !important; }
    .studio-press {
      transition: transform 120ms cubic-bezier(0.2, 0, 0, 1), background-color 180ms ease, border-color 180ms ease, color 180ms ease;
    }
    .studio-press:active { transform: scale(0.98); }
    .studio-immersive-bg {
      background: #0A0A0B;
    }
    .card-immersive-surface {
      background: #0E0E10;
    }
    ::-webkit-scrollbar { width: 4px; height: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #252426; border-radius: 9999px; }
  </style>
</head>
<body class="studio-immersive-bg text-on-surface font-body antialiased selection:bg-primary selection:text-on-primary">

  <div class="min-h-[1024px] flex flex-col" data-stitch-vh="min-h-[1024px]===min-h-screen">

    <!-- SHARED STUDIO HEADER -->
    <header class="border-b border-outline-variant bg-surface sticky top-0 z-30">
      <div class="max-w-7xl mx-auto h-16 px-gutter-xl flex items-center justify-between gap-gutter-lg">
        <div class="flex items-center gap-gutter-lg">
          <a href="../mittimotion-intro/MittiMotionIntro.html" class="inline-flex items-center gap-gutter-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded">
            <svg width="28" height="28" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="shrink-0">
              <defs>
                <linearGradient id="mm-nav-silver" x1="12" y1="20" x2="36" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#F4F1EF"></stop>
                  <stop offset="100%" stop-color="#8F9599"></stop>
                </linearGradient>
                <linearGradient id="mm-nav-accent" x1="44" y1="20" x2="72" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#FFB59E"></stop>
                  <stop offset="52%" stop-color="#D97757"></stop>
                  <stop offset="100%" stop-color="#8C3B22"></stop>
                </linearGradient>
              </defs>
              <path d="M10 68L18 18L26 31L22 68H10Z" fill="#5A6065"></path>
              <path d="M18 18H30L42.5 46V63L24 31L18 18Z" fill="url(#mm-nav-silver)"></path>
              <path d="M78 68L70 18L62 31L66 68H78Z" fill="#522112"></path>
              <path d="M70 18H58L45.5 46V63L64 31L70 18Z" fill="url(#mm-nav-accent)"></path>
            </svg>
            <span class="font-headline text-headline-md text-on-surface tracking-tight" data-design-text-token="headline-md">MittiMotion</span>
          </a>
          <nav aria-label="Studio sections" class="hidden md:flex items-center gap-gutter-lg">
            <a href="../mittimotion-projects/MittiMotionProjects.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Projects</a>
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Editor</a>
            <a href="../mittimotion-remix/MittiMotionRemix.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Reference Remix</a>
            <a href="../mittimotion-captions/MittiMotionCaptions.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Captions</a>
            <a href="../mittimotion-history/MittiMotionHistory.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">History</a>
          </nav>
        </div>

        <div class="flex items-center gap-gutter-sm">
          <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline font-label text-label-lg text-on-surface">
            Back to bay
          </a>
        </div>
      </div>
    </header>

    <!-- MAIN WORKSPACE -->
    <main class="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-xl flex flex-col gap-gutter-lg">

      <div class="flex flex-wrap items-end justify-between gap-gutter-md">
        <div>
          <span class="font-mono text-mono-sm text-primary uppercase tracking-wider">Master Render · Founder story</span>
          <h1 class="font-display text-display-lg text-on-surface" data-design-text-token="display-lg">Export &amp; Frame Render</h1>
        </div>
        <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">Estimated size: 148 MB</span>
      </div>

      <section class="grid grid-cols-1 lg:grid-cols-[1.05fr_0.95fr] gap-gutter-lg items-stretch">

        <!-- LEFT: LIVE FRAME RENDER PROGRESS -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-lg">
          <div class="flex flex-col gap-gutter-md">
            <div class="flex items-center justify-between">
              <span class="font-mono text-mono-sm text-on-surface-variant uppercase">Render Monitor</span>
              <span id="render-state-label" class="font-mono text-mono-sm text-primary tabular-nums">Rendering · 57%</span>
            </div>

            <div class="aspect-video w-full rounded bg-surface border border-outline overflow-hidden relative">
              <img src="https://lh3.googleusercontent.com/aida/ALJJyrBnT0CaaYRHZT_LV3zLYWkC7LbNTPmH6FMMHnjOoUZapCUUPZl_-TuzMgWHKj1ujQ_78kw88v8lwEweW7wbvqSC-U98h0M4xUyalC0eBAZtaUz5L-6PrNpRZu3R_7y5CjUfd4ZfJqbB0_UFGYUKmw8EXPvGWsjkEZW-1eR-jZtobEuuOq2Cwq3HlUJ3MA7Dc97tadwEuIZ19QGMcI9AplOHvnluYBKEHRhm2TLOP5svngS3C7G9VP7R1-6E7Q" alt="Current rendered frame" class="w-full h-full object-cover">
              <div class="absolute bottom-3 left-3 px-2 py-1 rounded bg-scrim/85 border border-outline-variant font-mono text-mono-sm text-on-surface tabular-nums">
                Frame <span id="frame-counter" class="text-primary">412</span> / 720
              </div>
            </div>

            <!-- FRAME-BY-FRAME PROGRESS BAR -->
            <div class="flex flex-col gap-gutter-xs">
              <div class="flex items-center justify-between font-mono text-mono-sm tabular-nums">
                <span class="text-on-surface-variant">Pass 1 of 1 · H.264 Hardware</span>
                <span id="eta-counter" class="text-on-surface">00:11 remaining</span>
              </div>
              <div class="h-2 rounded-full bg-surface border border-outline-variant overflow-hidden">
                <div id="render-progress-bar" class="h-full bg-primary rounded-full transition-all duration-frame-fill" style="width: 57%;"></div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between pt-gutter-md border-t border-outline-variant">
            <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">24 fps · 28.4 Mbps</span>
            <div class="flex items-center gap-gutter-sm">
              <button id="reset-render-btn" type="button" class="studio-press px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline font-label text-label-lg text-on-surface">
                Reset
              </button>
              <button id="start-render-btn" type="button" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">movie</span>
                <span>Render</span>
              </button>
            </div>
          </div>
        </div>

        <!-- RIGHT: EXPORT SETTINGS -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-md">
          <h2 class="font-headline text-headline-lg text-on-surface" data-design-text-token="headline-lg">Delivery settings</h2>

          <div class="flex flex-col gap-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <span class="font-label text-label-sm text-on-surface-variant">Format</span>
              <div class="grid grid-cols-3 gap-gutter-xs">
                <button type="button" class="exp-opt studio-press py-gutter-sm rounded bg-surface border border-primary font-mono text-mono-sm text-primary">MP4 H.264</button>
                <button type="button" class="exp-opt studio-press py-gutter-sm rounded bg-surface border border-outline-variant font-mono text-mono-sm text-on-surface-variant">ProRes 422</button>
                <button type="button" class="exp-opt studio-press py-gutter-sm rounded bg-surface border border-outline-variant font-mono text-mono-sm text-on-surface-variant">WebM</button>
              </div>
            </div>

            <div class="flex flex-col gap-gutter-xs">
              <span class="font-label text-label-sm text-on-surface-variant">Aspect &amp; Resolution</span>
              <div class="grid grid-cols-3 gap-gutter-xs">
                <button type="button" class="res-opt studio-press py-gutter-sm rounded bg-surface border border-outline-variant font-mono text-mono-sm text-on-surface-variant">16:9 · 4K</button>
                <button type="button" class="res-opt studio-press py-gutter-sm rounded bg-surface border border-primary font-mono text-mono-sm text-primary">9:16 · 1080p</button>
                <button type="button" class="res-opt studio-press py-gutter-sm rounded bg-surface border border-outline-variant font-mono text-mono-sm text-on-surface-variant">16:9 · 1080p</button>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-gutter-md">
              <div class="flex flex-col gap-gutter-xs">
                <label for="fps-select" class="font-label text-label-sm text-on-surface-variant">Frame rate</label>
                <select id="fps-select" class="rounded bg-surface border border-outline-variant focus:border-primary focus:ring-0 font-mono text-mono-sm text-on-surface">
                  <option selected>24 fps (Cinema)</option>
                  <option>30 fps (Social)</option>
                  <option>60 fps (Smooth)</option>
                </select>
              </div>
              <div class="flex flex-col gap-gutter-xs">
                <label for="quality-select" class="font-label text-label-sm text-on-surface-variant">Quality</label>
                <select id="quality-select" class="rounded bg-surface border border-outline-variant focus:border-primary focus:ring-0 font-mono text-mono-sm text-on-surface">
                  <option selected>Studio Master</option>
                  <option>Web High</option>
                  <option>Draft Review</option>
                </select>
              </div>
            </div>

            <div class="flex flex-col gap-gutter-xs">
              <span class="font-label text-label-sm text-on-surface-variant">Captions</span>
              <div class="grid grid-cols-3 gap-gutter-xs">
                <button type="button" class="cap-opt studio-press py-gutter-sm rounded bg-surface border border-primary font-label text-label-sm text-primary">Burned in</button>
                <button type="button" class="cap-opt studio-press py-gutter-sm rounded bg-surface border border-outline-variant font-label text-label-sm text-on-surface-variant">Sidecar .SRT</button>
                <button type="button" class="cap-opt studio-press py-gutter-sm rounded bg-surface border border-outline-variant font-label text-label-sm text-on-surface-variant">None</button>
              </div>
            </div>
          </div>

          <div class="rounded bg-surface border border-outline-variant p-gutter-md flex items-center justify-between">
            <span class="font-body text-body-md text-on-surface-variant">Output file</span>
            <span class="font-mono text-mono-sm text-on-surface">founder_story_9x16_24fps.mp4</span>
          </div>
        </div>
      </section>
    </main>
  </div>

  <script>
    (function () {
      const startBtn = document.getElementById('start-render-btn');
      const resetBtn = document.getElementById('reset-render-btn');
      const progressBar = document.getElementById('render-progress-bar');
      const frameCounter = document.getElementById('frame-counter');
      const stateLabel = document.getElementById('render-state-label');
      const etaCounter = document.getElementById('eta-counter');

      let frame = 412;
      let timer = null;

      function updateUI() {
        const pct = Math.min(100, Math.round((frame / 720) * 100));
        progressBar.style.width = pct + '%';
        frameCounter.textContent = String(frame);
        if (pct >= 100) {
          stateLabel.textContent = 'Complete · 100%';
          etaCounter.textContent = 'Ready to save';
        } else {
          stateLabel.textContent = 'Rendering · ' + pct + '%';
          etaCounter.textContent = '00:' + String(Math.max(1, Math.round((720 - frame) / 28))).padStart(2, '0') + ' remaining';
        }
      }

      startBtn.addEventListener('click', () => {
        if (timer) return;
        if (frame >= 720) frame = 0;
        timer = setInterval(() => {
          frame = Math.min(720, frame + 24);
          updateUI();
          if (frame >= 720) {
            clearInterval(timer);
            timer = null;
          }
        }, 180);
      });

      resetBtn.addEventListener('click', () => {
        if (timer) { clearInterval(timer); timer = null; }
        frame = 0;
        updateUI();
        stateLabel.textContent = 'Idle · 0%';
        etaCounter.textContent = '00:25 estimated';
      });

      function bindGroup(selector) {
        const btns = document.querySelectorAll(selector);
        btns.forEach((btn) => {
          btn.addEventListener('click', () => {
            btns.forEach((b) => {
              b.classList.toggle('border-primary', b === btn);
              b.classList.toggle('text-primary', b === btn);
              b.classList.toggle('border-outline-variant', b !== btn);
              b.classList.toggle('text-on-surface-variant', b !== btn);
            });
          });
        });
      }
      bindGroup('.exp-opt');
      bindGroup('.res-opt');
      bindGroup('.cap-opt');
    })();
  </script>


</body></html>```

## Screen: mittimotion_projects_home

```html
<!DOCTYPE html><html lang="en" class="dark"><head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MittiMotion — Projects Home</title>
  <script src="https://cdn.tailwindcss.com?plugins=forms,container-queries"></script>
  <script id="tailwind-config">/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'primary': '#D97757',
        'on-primary': '#1A0904',
        'primary-container': '#2C160F',
        'on-primary-container': '#FFDBD0',
        'surface': '#0A0A0B',
        'on-surface': '#F4F1EF',
        'on-surface-variant': '#9B9592',
        'surface-container-low': '#0E0E10',
        'on-surface-container-low': '#F4F1EF',
        'surface-container': '#141416',
        'on-surface-container': '#F4F1EF',
        'surface-container-high': '#1A1A1D',
        'on-surface-container-high': '#F4F1EF',
        'surface-muted': '#9B9592',
        'on-surface-muted': '#0A0A0B',
        'outline': '#252426',
        'outline-variant': '#181719',
        'scrim': '#050506',
        'error': '#F06464',
        'on-error': '#0A0A0B',
      },
      borderRadius: {
        'sm': '4px',
        'DEFAULT': '6px',
        'md': '8px',
        'lg': '12px',
        'full': '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section': '48px',
        'page-margin': '24px',
      },
      fontFamily: {
        'display': ['"Instrument Serif"', 'sans-serif'],
        'headline': ['"Instrument Serif"', 'sans-serif'],
        'title': ['"Instrument Sans"', 'sans-serif'],
        'body': ['"Instrument Sans"', 'sans-serif'],
        'label': ['"Instrument Sans"', 'sans-serif'],
        'mono': ['"Source Code Pro"', 'monospace'],
      },
      fontSize: {
        'display-lg': ['48px', { lineHeight: '54px', letterSpacing: '-0.6px', fontWeight: '400' }],
        'display-lg-mobile': ['34px', { lineHeight: '40px', letterSpacing: '-0.3px', fontWeight: '400' }],
        'headline-lg': ['30px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.1px', fontWeight: '400' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '-0.05px', fontWeight: '500' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '400' }],
      },
      transitionDuration: {
        'press': '120ms',
        'panel-slide': '320ms',
        'canvas-dim': '240ms',
        'frame-fill': '180ms',
      },
      transitionDelay: {
        'press': '0ms',
        'panel-slide': '0ms',
        'canvas-dim': '0ms',
        'frame-fill': '0ms',
      },
      transitionTimingFunction: {
        'press': 'cubic-bezier(0.2, 0, 0, 1)',
        'panel-slide': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'canvas-dim': 'cubic-bezier(0.2, 0, 0, 1)',
        'frame-fill': 'ease-out',
      },
    },
  },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;
</script>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@400;500&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&amp;display=block" rel="stylesheet">
  <style>
    .material-symbols-outlined {
      display: inline-block;
      width: 1em;
      height: 1em;
      line-height: 1 !important;
      box-sizing: content-box;
      overflow: hidden;
      white-space: nowrap;
      direction: ltr;
      vertical-align: middle;
      font-variation-settings: 'FILL' 0, 'wght' 300, 'GRAD' 0, 'opsz' 20;
    }
    [hidden] { display: none !important; }
    .studio-press {
      transition: transform 120ms cubic-bezier(0.2, 0, 0, 1), background-color 180ms ease, border-color 180ms ease, color 180ms ease;
    }
    .studio-press:active {
      transform: scale(0.98);
    }
    .studio-immersive-bg {
      background: #0A0A0B;
    }
    .card-immersive-surface {
      background: #0E0E10;
    }
    .dropzone-immersive-surface {
      background: #101012;
    }
    ::-webkit-scrollbar { width: 4px; height: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #252426; border-radius: 9999px; }
  </style>
</head>
<body class="studio-immersive-bg text-on-surface font-body antialiased selection:bg-primary selection:text-on-primary">

  <div class="min-h-[1024px] flex flex-col" data-stitch-vh="min-h-[1024px]===min-h-screen">

    <!-- TOP STUDIO HEADER -->
    <header class="border-b border-outline-variant bg-surface sticky top-0 z-30">
      <div class="max-w-7xl mx-auto h-16 px-gutter-xl flex items-center justify-between gap-gutter-lg">
        <div class="flex items-center gap-gutter-lg">
          <a href="../mittimotion-intro/MittiMotionIntro.html" class="inline-flex items-center gap-gutter-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded">
            <svg width="28" height="28" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="shrink-0">
              <defs>
                <linearGradient id="mm-nav-silver" x1="12" y1="20" x2="36" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#F4F1EF"></stop>
                  <stop offset="100%" stop-color="#8F9599"></stop>
                </linearGradient>
                <linearGradient id="mm-nav-accent" x1="44" y1="20" x2="72" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#FFB59E"></stop>
                  <stop offset="52%" stop-color="#D97757"></stop>
                  <stop offset="100%" stop-color="#8C3B22"></stop>
                </linearGradient>
              </defs>
              <path d="M10 68L18 18L26 31L22 68H10Z" fill="#5A6065"></path>
              <path d="M18 18H30L42.5 46V63L24 31L18 18Z" fill="url(#mm-nav-silver)"></path>
              <path d="M78 68L70 18L62 31L66 68H78Z" fill="#522112"></path>
              <path d="M70 18H58L45.5 46V63L64 31L70 18Z" fill="url(#mm-nav-accent)"></path>
            </svg>
            <span class="font-headline text-headline-md text-on-surface tracking-tight" data-design-text-token="headline-md">MittiMotion</span>
          </a>
          <nav aria-label="Studio sections" class="hidden md:flex items-center gap-gutter-lg">
            <a href="#projects" class="font-label text-label-lg text-on-surface border-b border-primary py-1" data-design-text-token="label-lg">Projects</a>
            <a href="#templates" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Templates</a>
          </nav>
        </div>

        <div class="flex items-center gap-gutter-sm">
          <button id="open-shortcuts-btn" type="button" aria-label="Keyboard shortcuts" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-surface-container border border-outline-variant hover:border-outline text-on-surface-variant hover:text-on-surface font-mono text-mono-sm">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">keyboard</span>
            <span class="hidden sm:inline">?</span>
          </button>

          <!-- COMPONENT: button-primary -->
          <a href="../mittimotion-claude/MittiMotionClaude.html" data-component-id="button-primary" data-component-type="button" data-component-variant="primary" class="studio-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">add</span>
            <span data-design-text-token="label-lg">New project</span>
          </a>
        </div>
      </div>
    </header>

    <!-- MAIN WORKSPACE -->
    <main class="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-xl flex flex-col gap-section">

      <!-- TOP BAY: TITLE + IMPORT AREA -->
      <section class="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-gutter-lg items-stretch">
        <div class="flex flex-col justify-between gap-gutter-md">
          <div class="flex flex-col gap-gutter-sm">
            <span class="font-mono text-mono-sm text-primary uppercase tracking-wider" data-design-text-token="mono-sm">Studio Bay · Workspace</span>
            <h1 class="font-display text-display-lg text-on-surface text-balance" data-design-text-token="display-lg">
              Start a cut or pick up where you left off.
            </h1>
            <p class="font-body text-body-md text-on-surface-variant max-w-prose text-pretty" data-design-text-token="body-md">
              Drop raw footage, audio stems, or a reference reel link to open a fresh timeline, or jump back into an active edit.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-gutter-md pt-gutter-xs">
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline hover:border-primary text-on-surface font-label text-label-lg">
              <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">play_arrow</span>
              <span data-design-text-token="label-lg">Resume Founder story (4:12)</span>
            </a>
            <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">4 projects · 24 fps</span>
          </div>
        </div>

        <!-- IMPORT & REFERENCE LINK DROPZONE -->
        <div class="dropzone-immersive-surface rounded-lg border border-outline p-gutter-lg flex flex-col justify-between gap-gutter-md">
          <div class="flex items-start justify-between gap-gutter-md">
            <div class="flex items-center gap-gutter-sm">
              <div class="w-9 h-9 rounded bg-surface-container border border-outline-variant flex items-center justify-center text-primary">
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">upload_file</span>
              </div>
              <div>
                <h2 class="font-title text-title-md text-on-surface" data-design-text-token="title-md">Import media or reference</h2>
                <p class="font-body text-body-md text-on-surface-variant" data-design-text-token="body-md">MP4, MOV, WAV, PNG, or paste a reel URL</p>
              </div>
            </div>
            <button id="stage-sample-btn" type="button" class="studio-press px-gutter-sm py-gutter-xs rounded bg-surface-container border border-outline-variant hover:border-outline font-label text-label-sm text-on-surface">
              <span data-design-text-token="label-sm">Browse files</span>
            </button>
          </div>

          <form id="reference-import-form" class="flex items-center gap-gutter-xs">
            <input id="reference-url-input" type="text" placeholder="Paste a reference video URL to extract pacing &amp; look..." class="flex-1 rounded bg-surface border border-outline-variant focus:border-primary focus:ring-0 px-gutter-md py-gutter-sm font-body text-body-md text-on-surface placeholder-on-surface-variant">
            <button type="submit" class="studio-press px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline hover:border-primary font-label text-label-lg text-on-surface">
              <span data-design-text-token="label-lg">Analyze</span>
            </button>
          </form>

          <div id="import-status-bar" hidden class="rounded bg-surface border border-primary/50 px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm">
            <div class="flex items-center gap-gutter-sm">
              <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">check_circle</span>
              <span id="import-status-text" class="font-mono text-mono-sm text-on-surface">Reference staged for new timeline</span>
            </div>
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-sm text-primary hover:underline">Open in bay →</a>
          </div>
        </div>
      </section>

      <!-- STARTER TEMPLATES -->
      <section id="templates" class="flex flex-col gap-gutter-md">
        <div class="flex items-center justify-between">
          <h2 class="font-headline text-headline-md text-on-surface" data-design-text-token="headline-md">Starter templates</h2>
          <span class="font-mono text-mono-sm text-on-surface-variant" data-design-text-token="mono-sm">3 presets</span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-gutter-md items-stretch">
          <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press card-immersive-surface rounded-lg border border-outline-variant hover:border-primary p-gutter-md flex items-center justify-between gap-gutter-md h-full">
            <div class="flex items-center gap-gutter-md">
              <div class="w-10 h-10 rounded bg-surface-container border border-outline-variant flex items-center justify-center text-primary shrink-0">
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">smart_display</span>
              </div>
              <div>
                <h3 class="font-title text-title-md text-on-surface" data-design-text-token="title-md">YouTube video</h3>
                <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">16:9 · 24 fps · Multi-track</p>
              </div>
            </div>
            <span class="material-symbols-outlined text-[18px] text-on-surface-variant" aria-hidden="true">arrow_forward</span>
          </a>

          <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press card-immersive-surface rounded-lg border border-outline-variant hover:border-primary p-gutter-md flex items-center justify-between gap-gutter-md h-full">
            <div class="flex items-center gap-gutter-md">
              <div class="w-10 h-10 rounded bg-surface-container border border-outline-variant flex items-center justify-center text-primary shrink-0">
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">smartphone</span>
              </div>
              <div>
                <h3 class="font-title text-title-md text-on-surface" data-design-text-token="title-md">Reel 9:16</h3>
                <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">9:16 · 30 fps · Word captions</p>
              </div>
            </div>
            <span class="material-symbols-outlined text-[18px] text-on-surface-variant" aria-hidden="true">arrow_forward</span>
          </a>

          <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press card-immersive-surface rounded-lg border border-outline-variant hover:border-primary p-gutter-md flex items-center justify-between gap-gutter-md h-full">
            <div class="flex items-center gap-gutter-md">
              <div class="w-10 h-10 rounded bg-surface-container border border-outline-variant flex items-center justify-center text-primary shrink-0">
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">bolt</span>
              </div>
              <div>
                <h3 class="font-title text-title-md text-on-surface" data-design-text-token="title-md">Promo 30 seconds</h3>
                <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums" data-design-text-token="mono-sm">16:9 · 24 fps · Hook cut</p>
              </div>
            </div>
            <span class="material-symbols-outlined text-[18px] text-on-surface-variant" aria-hidden="true">arrow_forward</span>
          </a>
        </div>
      </section>

      <!-- RECENT PROJECTS GRID -->
      <section id="projects" class="flex flex-col gap-gutter-md">
        <div class="flex flex-wrap items-center justify-between gap-gutter-md">
          <div class="flex items-center gap-gutter-md">
            <h2 class="font-headline text-headline-md text-on-surface" data-design-text-token="headline-md">Recent projects</h2>
            <div class="flex items-center gap-gutter-xs" role="tablist" aria-label="Filter projects by aspect ratio">
              <button type="button" data-filter="all" class="filter-btn studio-press px-gutter-sm py-1 rounded bg-surface-container border border-primary font-mono text-mono-sm text-primary">All</button>
              <button type="button" data-filter="16:9" class="filter-btn studio-press px-gutter-sm py-1 rounded bg-surface-container-low border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface-variant">16:9</button>
              <button type="button" data-filter="9:16" class="filter-btn studio-press px-gutter-sm py-1 rounded bg-surface-container-low border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface-variant">9:16</button>
            </div>
          </div>

          <div class="flex items-center gap-gutter-sm">
            <div class="relative">
              <span class="material-symbols-outlined text-[16px] text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true">search</span>
              <input id="project-search-input" type="search" placeholder="Filter projects..." class="w-48 sm:w-56 rounded bg-surface-container-low border border-outline-variant focus:border-primary focus:ring-0 pl-9 pr-gutter-sm py-1.5 font-body text-body-md text-on-surface placeholder-on-surface-variant">
            </div>
            <button id="toggle-empty-btn" type="button" class="studio-press px-gutter-sm py-1.5 rounded bg-surface-container-low border border-outline-variant hover:border-outline font-mono text-mono-sm text-on-surface-variant hover:text-on-surface">
              Empty state
            </button>
          </div>
        </div>

        <!-- FILLED PROJECTS GRID -->
        <div id="projects-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md items-stretch">

          <!-- Project 1: Founder story, 4:12 -->
          <article data-aspect="16:9" data-title="founder story" class="project-card card-immersive-surface rounded-lg border border-outline hover:border-primary transition-colors duration-press overflow-hidden flex flex-col h-full">
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="block relative aspect-video bg-surface overflow-hidden group">
              <img src="https://lh3.googleusercontent.com/aida/ALJJyrBnT0CaaYRHZT_LV3zLYWkC7LbNTPmH6FMMHnjOoUZapCUUPZl_-TuzMgWHKj1ujQ_78kw88v8lwEweW7wbvqSC-U98h0M4xUyalC0eBAZtaUz5L-6PrNpRZu3R_7y5CjUfd4ZfJqbB0_UFGYUKmw8EXPvGWsjkEZW-1eR-jZtobEuuOq2Cwq3HlUJ3MA7Dc97tadwEuIZ19QGMcI9AplOHvnluYBKEHRhm2TLOP5svngS3C7G9VP7R1-6E7Q" alt="Founder story project poster" class="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-panel-slide">
              <span class="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-surface/90 border border-outline-variant font-mono text-mono-sm text-on-surface tabular-nums">04:12</span>
            </a>
            <div class="p-gutter-md flex-1 flex flex-col justify-between gap-gutter-sm">
              <div>
                <div class="flex items-center justify-between gap-gutter-xs">
                  <h3 class="font-title text-title-md text-on-surface" data-design-text-token="title-md">Founder story</h3>
                  <span class="font-mono text-mono-sm text-primary tabular-nums">16:9</span>
                </div>
                <p class="font-body text-body-md text-on-surface-variant" data-design-text-token="body-md">3 clips · 1 text · music stem</p>
              </div>
              <div class="flex items-center justify-between pt-gutter-xs border-t border-outline-variant">
                <span class="font-mono text-mono-sm text-on-surface-variant">Edited 12m ago</span>
                <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-sm text-primary hover:underline">Open →</a>
              </div>
            </div>
          </article>

          <!-- Project 2: Cedar & Rain -->
          <article data-aspect="16:9" data-title="cedar rain" class="project-card card-immersive-surface rounded-lg border border-outline-variant hover:border-primary transition-colors duration-press overflow-hidden flex flex-col h-full">
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="block relative aspect-video bg-surface overflow-hidden group">
              <img src="https://lh3.googleusercontent.com/aida/ALJJyrCMEbcKNJQbMoAZjThe-PkYeiEF_ely1TRMp-BXiVBqteOj8nEkn2N9-4UC4xmVVnYaZjwwILDsHcINzLvwoRcK2sue0N495T84PIVZqCN_cpFPk1XZoeSXKLos5NlgnWMqKaSkwj3tPjI0iZ8gTtiZctN1xAna4GrF9PC7apqNY0P8HalRKLCnnh7lyyEvqalyLyddefnsq3_ypKIcOxmbA6wBYB_3TWhaiTWv0Wp-SlBfbsBd7gY88ACZ8vmg" alt="Cedar and Rain project poster" class="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-panel-slide">
              <span class="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-surface/90 border border-outline-variant font-mono text-mono-sm text-on-surface tabular-nums">00:15</span>
            </a>
            <div class="p-gutter-md flex-1 flex flex-col justify-between gap-gutter-sm">
              <div>
                <div class="flex items-center justify-between gap-gutter-xs">
                  <h3 class="font-title text-title-md text-on-surface" data-design-text-token="title-md">Cedar &amp; Rain</h3>
                  <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">16:9</span>
                </div>
                <p class="font-body text-body-md text-on-surface-variant" data-design-text-token="body-md">4 scenes · 35mm anamorphic</p>
              </div>
              <div class="flex items-center justify-between pt-gutter-xs border-t border-outline-variant">
                <span class="font-mono text-mono-sm text-on-surface-variant">Edited 2h ago</span>
                <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-sm text-on-surface hover:text-primary">Open →</a>
              </div>
            </div>
          </article>

          <!-- Project 3: Noir Diner 30s Vertical Cut -->
          <article data-aspect="9:16" data-title="noir diner vertical cut 30s" class="project-card card-immersive-surface rounded-lg border border-outline-variant hover:border-primary transition-colors duration-press overflow-hidden flex flex-col h-full">
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="block relative aspect-video bg-surface overflow-hidden group">
              <img src="https://lh3.googleusercontent.com/aida/ALJJyrBGdBxTrBoQfka6lSoDihYI0pFc4FNvkUwVSc4k5psMwXOVhegR0itOpHUHUk5kCrty1J751wrrb-CiqLWaf7oPczXxX1OOi9x1JI0fnOp0NrQJLk6pRirNEQd44vZdJjM4EX_0pZMOGCXejLCMyC7Cdws60D1NxmGQptU3_iSJmEV29l8oie9kFywdYEdUsxJ1cZXvbL2OnhFk1Z23A0D6Uq7ZjVUDmbMgbvumqKiPUooU0B9se90kDbAWqZ0JBw1dHnGe" alt="Noir Diner 30s vertical cut poster" class="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-panel-slide">
              <span class="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-surface/90 border border-outline-variant font-mono text-mono-sm text-on-surface tabular-nums">00:30</span>
            </a>
            <div class="p-gutter-md flex-1 flex flex-col justify-between gap-gutter-sm">
              <div>
                <div class="flex items-center justify-between gap-gutter-xs">
                  <h3 class="font-title text-title-md text-on-surface" data-design-text-token="title-md">Noir Diner — 30s</h3>
                  <span class="font-mono text-mono-sm text-primary tabular-nums">9:16</span>
                </div>
                <p class="font-body text-body-md text-on-surface-variant" data-design-text-token="body-md">Word-by-word captions</p>
              </div>
              <div class="flex items-center justify-between pt-gutter-xs border-t border-outline-variant">
                <span class="font-mono text-mono-sm text-on-surface-variant">Edited yesterday</span>
                <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-sm text-on-surface hover:text-primary">Open →</a>
              </div>
            </div>
          </article>

          <!-- Project 4: Highway Midnight Cut -->
          <article data-aspect="16:9" data-title="highway midnight cut reference remix" class="project-card card-immersive-surface rounded-lg border border-outline-variant hover:border-primary transition-colors duration-press overflow-hidden flex flex-col h-full">
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="block relative aspect-video bg-surface overflow-hidden group">
              <img src="https://lh3.googleusercontent.com/aida/ALJJyrBQXOEcmdmy99c3t0is-PJuYQshcTQ6mezPk0yqZ33Eam8BEjnPMDSgSP1HG7qCQyK2DVtzrpBK5H2dRFhc1kG9wUHm--ehJ2avxcSuEDuEuopMiphEyuO4HeDl3cGEpuJRWk1r8CYgn5osY1PYTYES8DWH304DTTD5ZVf7fO1NiMfbDdw8AZhyvuZFn3WBvebd3jBc4EZRWt-xEERhvCIKU8Fm1tBJ6i1YehMFav8t43de-YjDJco-qDM6b3Nn" alt="Highway Midnight Cut poster" class="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-panel-slide">
              <span class="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-surface/90 border border-outline-variant font-mono text-mono-sm text-on-surface tabular-nums">01:48</span>
            </a>
            <div class="p-gutter-md flex-1 flex flex-col justify-between gap-gutter-sm">
              <div>
                <div class="flex items-center justify-between gap-gutter-xs">
                  <h3 class="font-title text-title-md text-on-surface" data-design-text-token="title-md">Highway Midnight</h3>
                  <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">16:9</span>
                </div>
                <p class="font-body text-body-md text-on-surface-variant" data-design-text-token="body-md">Reference remix · LUT warm</p>
              </div>
              <div class="flex items-center justify-between pt-gutter-xs border-t border-outline-variant">
                <span class="font-mono text-mono-sm text-on-surface-variant">Edited 3d ago</span>
                <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-sm text-on-surface hover:text-primary">Open →</a>
              </div>
            </div>
          </article>
        </div>

        <!-- EMPTY PROJECTS STATE (TOGGLABLE) -->
        <div id="projects-empty-state" hidden class="card-immersive-surface rounded-lg border border-outline-variant py-section px-gutter-xl flex flex-col items-center text-center gap-gutter-md">
          <div class="w-12 h-12 rounded-lg bg-surface-container border border-outline flex items-center justify-center text-primary">
            <span class="material-symbols-outlined text-[24px]" aria-hidden="true">video_library</span>
          </div>
          <div class="flex flex-col gap-gutter-xs max-w-md">
            <h3 class="font-headline text-headline-md text-on-surface" data-design-text-token="headline-md">No projects in this bay yet</h3>
            <p class="font-body text-body-md text-on-surface-variant text-pretty" data-design-text-token="body-md">
              Start with a blank timeline, pick a starter template above, or drop footage to begin your first cut.
            </p>
          </div>
          <div class="flex items-center gap-gutter-sm">
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">Create first project</a>
            <button id="restore-projects-btn" type="button" class="studio-press px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline font-label text-label-lg text-on-surface">Show recent projects</button>
          </div>
        </div>
      </section>
    </main>
  </div>

  <!-- KEYBOARD SHORTCUTS DIALOG -->
  <div id="shortcuts-modal" hidden class="fixed inset-0 z-50 bg-scrim/80 flex items-center justify-center p-gutter-md">
    <div role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" class="w-full max-w-md card-immersive-surface rounded-lg border border-outline p-gutter-lg flex flex-col gap-gutter-md">
      <div class="flex items-center justify-between border-b border-outline-variant pb-gutter-sm">
        <h2 id="shortcuts-title" class="font-headline text-headline-md text-on-surface" data-design-text-token="headline-md">Studio shortcuts</h2>
        <button id="close-shortcuts-btn" type="button" aria-label="Close shortcuts" class="studio-press w-8 h-8 rounded bg-surface-container border border-outline-variant flex items-center justify-center text-on-surface-variant hover:text-on-surface">
          <span class="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
        </button>
      </div>
      <div class="divide-y divide-outline-variant font-body text-body-md">
        <div class="py-gutter-xs flex items-center justify-between">
          <span class="text-on-surface-variant">Play / Pause</span>
          <kbd class="px-2 py-0.5 rounded bg-surface border border-outline font-mono text-mono-sm text-primary">Space</kbd>
        </div>
        <div class="py-gutter-xs flex items-center justify-between">
          <span class="text-on-surface-variant">Razor split at playhead</span>
          <kbd class="px-2 py-0.5 rounded bg-surface border border-outline font-mono text-mono-sm text-on-surface">B</kbd>
        </div>
        <div class="py-gutter-xs flex items-center justify-between">
          <span class="text-on-surface-variant">Nudge 1 frame</span>
          <kbd class="px-2 py-0.5 rounded bg-surface border border-outline font-mono text-mono-sm text-on-surface">← / →</kbd>
        </div>
        <div class="py-gutter-xs flex items-center justify-between">
          <span class="text-on-surface-variant">Focus AI Director</span>
          <kbd class="px-2 py-0.5 rounded bg-surface border border-outline font-mono text-mono-sm text-on-surface">⌘ K</kbd>
        </div>
      </div>
    </div>
  </div>

  <script>
    (function () {
      const gridEl = document.getElementById('projects-grid');
      const emptyEl = document.getElementById('projects-empty-state');
      const toggleEmptyBtn = document.getElementById('toggle-empty-btn');
      const restoreBtn = document.getElementById('restore-projects-btn');
      const searchInput = document.getElementById('project-search-input');
      const filterBtns = document.querySelectorAll('.filter-btn');
      const cards = document.querySelectorAll('.project-card');

      let activeFilter = 'all';
      let forceEmpty = false;

      function updateGrid() {
        if (forceEmpty) {
          gridEl.hidden = true;
          emptyEl.hidden = false;
          return;
        }
        const query = (searchInput.value || '').trim().toLowerCase();
        let visibleCount = 0;

        cards.forEach((card) => {
          const aspect = card.getAttribute('data-aspect');
          const title = card.getAttribute('data-title') || '';
          const matchAspect = activeFilter === 'all' || aspect === activeFilter;
          const matchQuery = !query || title.includes(query);
          const show = matchAspect && matchQuery;
          card.hidden = !show;
          if (show) visibleCount += 1;
        });

        gridEl.hidden = visibleCount === 0;
        emptyEl.hidden = visibleCount > 0;
      }

      filterBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          forceEmpty = false;
          activeFilter = btn.getAttribute('data-filter');
          filterBtns.forEach((b) => {
            const isSelected = b === btn;
            b.classList.toggle('border-primary', isSelected);
            b.classList.toggle('text-primary', isSelected);
            b.classList.toggle('bg-surface-container', isSelected);
            b.classList.toggle('border-outline-variant', !isSelected);
            b.classList.toggle('text-on-surface-variant', !isSelected);
            b.classList.toggle('bg-surface-container-low', !isSelected);
          });
          updateGrid();
        });
      });

      searchInput.addEventListener('input', () => {
        forceEmpty = false;
        updateGrid();
      });

      toggleEmptyBtn.addEventListener('click', () => {
        forceEmpty = !forceEmpty;
        toggleEmptyBtn.textContent = forceEmpty ? 'Show projects' : 'Empty state';
        updateGrid();
      });

      restoreBtn.addEventListener('click', () => {
        forceEmpty = false;
        searchInput.value = '';
        toggleEmptyBtn.textContent = 'Empty state';
        updateGrid();
      });

      // Reference URL / sample file staging
      const refForm = document.getElementById('reference-import-form');
      const refInput = document.getElementById('reference-url-input');
      const statusBar = document.getElementById('import-status-bar');
      const statusText = document.getElementById('import-status-text');
      const stageBtn = document.getElementById('stage-sample-btn');

      refForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const val = refInput.value.trim();
        statusText.textContent = val ? 'Style card extracted from reference link' : 'Paste a reference URL or browse files';
        statusBar.hidden = false;
      });

      stageBtn.addEventListener('click', () => {
        statusText.textContent = '3 clips & 1 audio stem staged (04:12)';
        statusBar.hidden = false;
      });

      // Shortcuts modal
      const modal = document.getElementById('shortcuts-modal');
      const openModalBtn = document.getElementById('open-shortcuts-btn');
      const closeModalBtn = document.getElementById('close-shortcuts-btn');

      openModalBtn.addEventListener('click', () => { modal.hidden = false; });
      closeModalBtn.addEventListener('click', () => { modal.hidden = true; });
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.hidden = true;
      });
    })();
  </script>


</body></html>```

## Screen: mittimotion_reference_remix

```html
<!DOCTYPE html><html lang="en" class="dark"><head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MittiMotion — Reference Remix</title>
  <script src="https://cdn.tailwindcss.com?plugins=forms,container-queries"></script>
  <script id="tailwind-config">/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'primary': '#D97757',
        'on-primary': '#1A0904',
        'primary-container': '#2C160F',
        'on-primary-container': '#FFDBD0',
        'surface': '#0A0A0B',
        'on-surface': '#F4F1EF',
        'on-surface-variant': '#9B9592',
        'surface-container-low': '#0E0E10',
        'on-surface-container-low': '#F4F1EF',
        'surface-container': '#141416',
        'on-surface-container': '#F4F1EF',
        'surface-container-high': '#1A1A1D',
        'on-surface-container-high': '#F4F1EF',
        'surface-muted': '#9B9592',
        'on-surface-muted': '#0A0A0B',
        'outline': '#252426',
        'outline-variant': '#181719',
        'scrim': '#050506',
        'error': '#F06464',
        'on-error': '#0A0A0B',
      },
      borderRadius: {
        'sm': '4px',
        'DEFAULT': '6px',
        'md': '8px',
        'lg': '12px',
        'full': '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section': '48px',
        'page-margin': '24px',
      },
      fontFamily: {
        'display': ['"Instrument Serif"', 'sans-serif'],
        'headline': ['"Instrument Serif"', 'sans-serif'],
        'title': ['"Instrument Sans"', 'sans-serif'],
        'body': ['"Instrument Sans"', 'sans-serif'],
        'label': ['"Instrument Sans"', 'sans-serif'],
        'mono': ['"Source Code Pro"', 'monospace'],
      },
      fontSize: {
        'display-lg': ['48px', { lineHeight: '54px', letterSpacing: '-0.6px', fontWeight: '400' }],
        'display-lg-mobile': ['34px', { lineHeight: '40px', letterSpacing: '-0.3px', fontWeight: '400' }],
        'headline-lg': ['30px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.1px', fontWeight: '400' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '-0.05px', fontWeight: '500' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '400' }],
      },
      transitionDuration: {
        'press': '120ms',
        'panel-slide': '320ms',
        'canvas-dim': '240ms',
        'frame-fill': '180ms',
      },
      transitionDelay: {
        'press': '0ms',
        'panel-slide': '0ms',
        'canvas-dim': '0ms',
        'frame-fill': '0ms',
      },
      transitionTimingFunction: {
        'press': 'cubic-bezier(0.2, 0, 0, 1)',
        'panel-slide': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'canvas-dim': 'cubic-bezier(0.2, 0, 0, 1)',
        'frame-fill': 'ease-out',
      },
    },
  },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;
</script>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@400;500&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&amp;display=block" rel="stylesheet">
  <style>
    .material-symbols-outlined {
      display: inline-block;
      width: 1em;
      height: 1em;
      line-height: 1 !important;
      box-sizing: content-box;
      overflow: hidden;
      white-space: nowrap;
      direction: ltr;
      vertical-align: middle;
      font-variation-settings: 'FILL' 0, 'wght' 300, 'GRAD' 0, 'opsz' 20;
    }
    [hidden] { display: none !important; }
    .studio-press {
      transition: transform 120ms cubic-bezier(0.2, 0, 0, 1), background-color 180ms ease, border-color 180ms ease, color 180ms ease;
    }
    .studio-press:active { transform: scale(0.98); }
    .studio-immersive-bg {
      background: #0A0A0B;
    }
    .card-immersive-surface {
      background: #0E0E10;
    }
    .dropzone-immersive-surface {
      background: #101012;
    }
    ::-webkit-scrollbar { width: 4px; height: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #252426; border-radius: 9999px; }
  </style>
</head>
<body class="studio-immersive-bg text-on-surface font-body antialiased selection:bg-primary selection:text-on-primary">

  <div class="min-h-[1024px] flex flex-col" data-stitch-vh="min-h-[1024px]===min-h-screen">

    <!-- SHARED STUDIO HEADER -->
    <header class="border-b border-outline-variant bg-surface sticky top-0 z-30">
      <div class="max-w-7xl mx-auto h-16 px-gutter-xl flex items-center justify-between gap-gutter-lg">
        <div class="flex items-center gap-gutter-lg">
          <a href="../mittimotion-intro/MittiMotionIntro.html" class="inline-flex items-center gap-gutter-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded">
            <svg width="28" height="28" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="shrink-0">
              <defs>
                <linearGradient id="mm-nav-silver" x1="12" y1="20" x2="36" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#F4F1EF"></stop>
                  <stop offset="100%" stop-color="#8F9599"></stop>
                </linearGradient>
                <linearGradient id="mm-nav-accent" x1="44" y1="20" x2="72" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#FFB59E"></stop>
                  <stop offset="52%" stop-color="#D97757"></stop>
                  <stop offset="100%" stop-color="#8C3B22"></stop>
                </linearGradient>
              </defs>
              <path d="M10 68L18 18L26 31L22 68H10Z" fill="#5A6065"></path>
              <path d="M18 18H30L42.5 46V63L24 31L18 18Z" fill="url(#mm-nav-silver)"></path>
              <path d="M78 68L70 18L62 31L66 68H78Z" fill="#522112"></path>
              <path d="M70 18H58L45.5 46V63L64 31L70 18Z" fill="url(#mm-nav-accent)"></path>
            </svg>
            <span class="font-headline text-headline-md text-on-surface tracking-tight" data-design-text-token="headline-md">MittiMotion</span>
          </a>
          <nav aria-label="Studio sections" class="hidden md:flex items-center gap-gutter-lg">
            <a href="../mittimotion-projects/MittiMotionProjects.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Projects</a>
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Editor</a>
            <a href="../mittimotion-remix/MittiMotionRemix.html" class="font-label text-label-lg text-on-surface border-b border-primary py-1" data-design-text-token="label-lg">Reference Remix</a>
            <a href="../mittimotion-captions/MittiMotionCaptions.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Captions</a>
            <a href="../mittimotion-history/MittiMotionHistory.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">History</a>
          </nav>
        </div>

        <div class="flex items-center gap-gutter-sm">
          <a href="../mittimotion-export/MittiMotionExport.html" data-component-id="button-primary" data-component-type="button" data-component-variant="primary" class="studio-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            <span data-design-text-token="label-lg">Export</span>
          </a>
        </div>
      </div>
    </header>

    <!-- MAIN CONTENT -->
    <main class="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-xl flex flex-col gap-gutter-xl">

      <!-- TOP BAR: TITLE + REFERENCE URL INPUT -->
      <section class="grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] gap-gutter-lg items-end">
        <div class="flex flex-col gap-gutter-xs">
          <span class="font-mono text-mono-sm text-primary uppercase tracking-wider" data-design-text-token="mono-sm">Reference Remix · Style Extraction</span>
          <h1 class="font-display text-display-lg text-on-surface text-balance" data-design-text-token="display-lg">
            Deconstruct any cut. Apply its rhythm in one click.
          </h1>
          <p class="font-body text-body-md text-on-surface-variant max-w-prose text-pretty" data-design-text-token="body-md">
            Paste a reel link or drop a reference clip. MittiMotion extracts shot lengths, transitions, framing, and sound cues into an editable style card.
          </p>
        </div>

        <form id="remix-url-form" class="dropzone-immersive-surface rounded-lg border border-outline p-gutter-md flex flex-col gap-gutter-sm">
          <div class="flex items-center justify-between">
            <span class="font-label text-label-sm text-on-surface-variant">Reference source</span>
            <span class="font-mono text-mono-sm text-primary">Analyzed · 00:30 Reel</span>
          </div>
          <div class="flex items-center gap-gutter-xs">
            <input id="remix-url-input" type="text" value="https://vimeo.com/midnight-diner-30s-reel" class="flex-1 rounded bg-surface border border-outline-variant focus:border-primary focus:ring-0 px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface">
            <button type="submit" class="studio-press px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline hover:border-primary font-label text-label-lg text-on-surface">
              Re-analyze
            </button>
          </div>
        </form>
      </section>

      <!-- TWO-COLUMN REMIX WORKBENCH -->
      <section class="grid grid-cols-1 lg:grid-cols-[1.05fr_0.95fr] gap-gutter-lg items-stretch">

        <!-- LEFT: EXTRACTED STYLE CARD -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-lg">
          <div class="flex flex-col gap-gutter-md">
            <div class="flex items-center justify-between border-b border-outline-variant pb-gutter-md">
              <div>
                <span class="font-mono text-mono-sm text-primary uppercase tracking-wider">Extracted Style Card</span>
                <h2 class="font-headline text-headline-lg text-on-surface mt-1" data-design-text-token="headline-lg">Midnight Diner — Pacing &amp; Look</h2>
              </div>
              <span class="px-gutter-sm py-1 rounded bg-surface border border-outline-variant font-mono text-mono-sm text-on-surface-variant tabular-nums">18 cuts · 30.0s</span>
            </div>

            <!-- 6-CELL STYLE MATRIX -->
            <div class="grid grid-cols-2 gap-gutter-sm">
              <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-1">
                <span class="font-mono text-mono-sm text-on-surface-variant uppercase">Shot Lengths</span>
                <span class="font-title text-title-md text-on-surface tabular-nums">1.4s avg (0.6s – 2.8s)</span>
                <span class="font-body text-body-md text-on-surface-variant">Tight hook, breathes on beat 4</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-1">
                <span class="font-mono text-mono-sm text-on-surface-variant uppercase">Pacing Curve</span>
                <span class="font-title text-title-md text-primary">Fast-Slow-Fast</span>
                <span class="font-body text-body-md text-on-surface-variant">3 rapid cuts in first 2.5s</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-1">
                <span class="font-mono text-mono-sm text-on-surface-variant uppercase">Transitions</span>
                <span class="font-title text-title-md text-on-surface">Hard cut + 4f whip</span>
                <span class="font-body text-body-md text-on-surface-variant">Zero cross-dissolves</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-1">
                <span class="font-mono text-mono-sm text-on-surface-variant uppercase">Rhythm &amp; Beat</span>
                <span class="font-title text-title-md text-on-surface tabular-nums">118 BPM sync</span>
                <span class="font-body text-body-md text-on-surface-variant">Cuts land on snare transient</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-1">
                <span class="font-mono text-mono-sm text-on-surface-variant uppercase">Layout &amp; Crop</span>
                <span class="font-title text-title-md text-on-surface">9:16 · 65% subject</span>
                <span class="font-body text-body-md text-on-surface-variant">Lower-third safe caption zone</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-1">
                <span class="font-mono text-mono-sm text-on-surface-variant uppercase">Sound Profile</span>
                <span class="font-title text-title-md text-on-surface">Sub-hit + room tone</span>
                <span class="font-body text-body-md text-on-surface-variant">-14 LUFS · -6dB ducked bed</span>
              </div>
            </div>
          </div>

          <!-- APPLY ACTIONS -->
          <div class="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-md border-t border-outline-variant">
            <div class="flex items-center gap-gutter-sm">
              <span class="w-2 h-2 rounded-full bg-primary" aria-hidden="true"></span>
              <span id="remix-apply-status" class="font-mono text-mono-sm text-on-surface-variant">Ready to apply to Founder story (4:12)</span>
            </div>
            <div class="flex items-center gap-gutter-sm">
              <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline hover:border-outline font-label text-label-lg text-on-surface">
                Open timeline
              </a>
              <button id="apply-style-btn" type="button" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">auto_fix_high</span>
                <span>Apply this style</span>
              </button>
            </div>
          </div>
        </div>

        <!-- RIGHT: MATCHED LOOK PREVIEW & BEAT MAP -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-lg">
          <div class="flex items-center justify-between">
            <div>
              <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider">Matched Look Preview</span>
              <h2 class="font-headline text-headline-md text-on-surface mt-0.5" data-design-text-token="headline-md">Your footage with reference grade &amp; pacing</h2>
            </div>
            <div class="flex items-center gap-1 rounded bg-surface p-1 border border-outline-variant">
              <button type="button" data-look="matched" class="look-toggle studio-press px-gutter-sm py-1 rounded bg-surface-container text-primary font-mono text-mono-sm">Matched</button>
              <button type="button" data-look="original" class="look-toggle studio-press px-gutter-sm py-1 rounded text-on-surface-variant font-mono text-mono-sm">Original</button>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-gutter-md items-center">
            <div class="aspect-[9/16] max-h-80 mx-auto w-full rounded bg-surface border border-primary/60 overflow-hidden relative">
              <img id="matched-preview-img" src="https://lh3.googleusercontent.com/aida/ALJJyrBnT0CaaYRHZT_LV3zLYWkC7LbNTPmH6FMMHnjOoUZapCUUPZl_-TuzMgWHKj1ujQ_78kw88v8lwEweW7wbvqSC-U98h0M4xUyalC0eBAZtaUz5L-6PrNpRZu3R_7y5CjUfd4ZfJqbB0_UFGYUKmw8EXPvGWsjkEZW-1eR-jZtobEuuOq2Cwq3HlUJ3MA7Dc97tadwEuIZ19QGMcI9AplOHvnluYBKEHRhm2TLOP5svngS3C7G9VP7R1-6E7Q" alt="Matched look vertical preview" class="w-full h-full object-cover">
              <div class="absolute inset-x-0 bottom-0 p-gutter-sm bg-scrim/80 border-t border-outline-variant">
                <p class="font-headline text-title-md text-on-surface text-center">“Every cut lands on the beat.”</p>
              </div>
            </div>
            <div class="flex flex-col gap-gutter-sm">
              <div class="rounded bg-surface border border-outline-variant p-gutter-sm flex items-center justify-between">
                <span class="font-mono text-mono-sm text-on-surface-variant">LUT Match</span>
                <span class="font-mono text-mono-sm text-primary">Tungsten Noir</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant p-gutter-sm flex items-center justify-between">
                <span class="font-mono text-mono-sm text-on-surface-variant">Contrast</span>
                <span class="font-mono text-mono-sm text-on-surface tabular-nums">+14%</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant p-gutter-sm flex items-center justify-between">
                <span class="font-mono text-mono-sm text-on-surface-variant">Temp</span>
                <span class="font-mono text-mono-sm text-on-surface tabular-nums">4100K</span>
              </div>
              <div class="rounded bg-surface border border-outline-variant p-gutter-sm flex items-center justify-between">
                <span class="font-mono text-mono-sm text-on-surface-variant">Target Dur</span>
                <span class="font-mono text-mono-sm text-primary tabular-nums">00:30:00</span>
              </div>
            </div>
          </div>

          <!-- BEAT RULER PREVIEW -->
          <div class="rounded bg-surface border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
            <div class="flex items-center justify-between font-mono text-[11px] text-on-surface-variant tabular-nums">
              <span class="text-primary">Beat 01 · 0.6s</span>
              <span>Beat 02 · 0.9s</span>
              <span>Beat 03 · 1.8s</span>
              <span>Beat 04 · 1.2s</span>
            </div>
            <div class="h-6 flex items-center gap-1">
              <div class="h-full w-1/6 rounded-sm bg-primary/25 border border-primary"></div>
              <div class="h-full w-1/5 rounded-sm bg-surface-container border border-outline-variant"></div>
              <div class="h-full w-2/5 rounded-sm bg-surface-container border border-outline-variant"></div>
              <div class="h-full flex-1 rounded-sm bg-surface-container border border-outline-variant"></div>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>

  <script>
    (function () {
      const applyBtn = document.getElementById('apply-style-btn');
      const statusEl = document.getElementById('remix-apply-status');
      const formEl = document.getElementById('remix-url-form');
      const previewImg = document.getElementById('matched-preview-img');
      const lookBtns = document.querySelectorAll('.look-toggle');

      applyBtn.addEventListener('click', () => {
        statusEl.textContent = 'Style applied to timeline (18 cuts synced)';
        statusEl.classList.remove('text-on-surface-variant');
        statusEl.classList.add('text-primary');
        applyBtn.textContent = 'Style applied ✓';
      });

      formEl.addEventListener('submit', (e) => {
        e.preventDefault();
        statusEl.textContent = 'Reference re-analyzed · Ready to apply';
      });

      lookBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const isMatched = btn.getAttribute('data-look') === 'matched';
          lookBtns.forEach((b) => {
            const active = b === btn;
            b.classList.toggle('bg-surface-container', active);
            b.classList.toggle('text-primary', active);
            b.classList.toggle('text-on-surface-variant', !active);
          });
          previewImg.style.filter = isMatched ? 'contrast(1.08) saturate(1.05)' : 'none';
        });
      });
    })();
  </script>


</body></html>```

## Screen: mittimotion_studio_intro

```html
<!DOCTYPE html><html lang="en" class="dark"><head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MittiMotion — Studio Intro</title>
  <script src="https://cdn.tailwindcss.com?plugins=forms,container-queries"></script>
  <script id="tailwind-config">/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'primary': '#D97757',
        'on-primary': '#1A0904',
        'primary-container': '#2C160F',
        'on-primary-container': '#FFDBD0',
        'surface': '#0A0A0B',
        'on-surface': '#F4F1EF',
        'on-surface-variant': '#9B9592',
        'surface-container-low': '#0E0E10',
        'on-surface-container-low': '#F4F1EF',
        'surface-container': '#141416',
        'on-surface-container': '#F4F1EF',
        'surface-container-high': '#1A1A1D',
        'on-surface-container-high': '#F4F1EF',
        'surface-muted': '#9B9592',
        'on-surface-muted': '#0A0A0B',
        'outline': '#252426',
        'outline-variant': '#181719',
        'scrim': '#050506',
        'error': '#F06464',
        'on-error': '#0A0A0B',
      },
      borderRadius: {
        'sm': '4px',
        'DEFAULT': '6px',
        'md': '8px',
        'lg': '12px',
        'full': '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section': '48px',
        'page-margin': '24px',
      },
      fontFamily: {
        'display': ['"Instrument Serif"', 'sans-serif'],
        'headline': ['"Instrument Serif"', 'sans-serif'],
        'title': ['"Instrument Sans"', 'sans-serif'],
        'body': ['"Instrument Sans"', 'sans-serif'],
        'label': ['"Instrument Sans"', 'sans-serif'],
        'mono': ['"Source Code Pro"', 'monospace'],
      },
      fontSize: {
        'display-lg': ['48px', { lineHeight: '54px', letterSpacing: '-0.6px', fontWeight: '400' }],
        'display-lg-mobile': ['34px', { lineHeight: '40px', letterSpacing: '-0.3px', fontWeight: '400' }],
        'headline-lg': ['30px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.1px', fontWeight: '400' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '-0.05px', fontWeight: '500' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '400' }],
      },
      transitionDuration: {
        'press': '120ms',
        'panel-slide': '320ms',
        'canvas-dim': '240ms',
        'frame-fill': '180ms',
      },
      transitionDelay: {
        'press': '0ms',
        'panel-slide': '0ms',
        'canvas-dim': '0ms',
        'frame-fill': '0ms',
      },
      transitionTimingFunction: {
        'press': 'cubic-bezier(0.2, 0, 0, 1)',
        'panel-slide': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'canvas-dim': 'cubic-bezier(0.2, 0, 0, 1)',
        'frame-fill': 'ease-out',
      },
    },
  },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;
</script>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@400;500&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&amp;display=block" rel="stylesheet">
  <style>
    .material-symbols-outlined {
      display: inline-block;
      width: 1em;
      height: 1em;
      line-height: 1 !important;
      box-sizing: content-box;
      overflow: hidden;
      white-space: nowrap;
      direction: ltr;
      vertical-align: middle;
      font-variation-settings: 'FILL' 0, 'wght' 300, 'GRAD' 0, 'opsz' 20;
    }
    [hidden] { display: none !important; }
    .studio-press {
      transition: transform 120ms cubic-bezier(0.2, 0, 0, 1), background-color 180ms ease, border-color 180ms ease, color 180ms ease;
    }
    .studio-press:active {
      transform: scale(0.98);
    }
    .studio-playhead {
      transition: left 360ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .intro-immersive-bg {
      background: #0A0A0B;
    }
    .composer-immersive-surface {
      background: #101012;
    }
    .card-immersive-surface {
      background: #0E0E10;
    }
    .bay-preview-surface {
      background: #0E0E10;
    }
    .logo-halo {
      background: radial-gradient(circle at 50% 50%, rgba(217, 119, 87, 0.11) 0%, rgba(44, 22, 15, 0.10) 42%, rgba(10, 10, 11, 0) 72%);
    }
    ::-webkit-scrollbar { width: 4px; height: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #252426; border-radius: 9999px; }
  </style>
</head>
<body class="intro-immersive-bg text-on-surface font-body antialiased selection:bg-primary selection:text-on-primary">

  <div class="min-h-[1024px] flex flex-col" data-stitch-vh="min-h-[1024px]===min-h-screen">

    <!-- TOP STUDIO NAVIGATION -->
    <header class="border-b border-outline-variant bg-surface sticky top-0 z-30">
      <div class="max-w-7xl mx-auto h-16 px-gutter-xl flex items-center justify-between gap-gutter-lg">
        <!-- Brand Mark -->
        <a href="#top" class="inline-flex items-center gap-gutter-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded group">
          <svg width="28" height="28" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="shrink-0">
            <defs>
              <linearGradient id="mm-nav-silver" x1="12" y1="20" x2="36" y2="68" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#F4F1EF"></stop>
                <stop offset="100%" stop-color="#8F9599"></stop>
              </linearGradient>
              <linearGradient id="mm-nav-accent" x1="44" y1="20" x2="72" y2="68" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#FFB59E"></stop>
                <stop offset="52%" stop-color="#D97757"></stop>
                <stop offset="100%" stop-color="#8C3B22"></stop>
              </linearGradient>
            </defs>
            <path d="M10 68L18 18L26 31L22 68H10Z" fill="#5A6065"></path>
            <path d="M18 18H30L42.5 46V63L24 31L18 18Z" fill="url(#mm-nav-silver)"></path>
            <path d="M78 68L70 18L62 31L66 68H78Z" fill="#522112"></path>
            <path d="M70 18H58L45.5 46V63L64 31L70 18Z" fill="url(#mm-nav-accent)"></path>
          </svg>
          <span class="font-headline text-headline-md text-on-surface tracking-tight" data-design-text-token="headline-md">MittiMotion</span>
        </a>

        <!-- Quiet Section Links -->
        <nav aria-label="Primary" class="hidden md:flex items-center gap-gutter-xl">
          <a href="#director" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press" data-design-text-token="label-lg">Director</a>
          <a href="#inspector" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press" data-design-text-token="label-lg">Inspector</a>
          <a href="#timeline" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press" data-design-text-token="label-lg">Timeline</a>
        </nav>

        <!-- Actions -->
        <div class="flex items-center gap-gutter-md">
          <!-- COMPONENT: button-primary -->
          <a href="../mittimotion-claude/MittiMotionClaude.html" data-component-id="button-primary" data-component-type="button" data-component-variant="primary" class="studio-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            <span data-design-text-token="label-lg">Open Studio</span>
          </a>
        </div>
      </div>
    </header>

    <!-- MAIN CONTENT -->
    <main id="top" class="flex-1">

      <!-- HERO SECTION -->
      <section class="max-w-7xl mx-auto px-gutter-xl pt-gutter-xl pb-gutter-xl flex flex-col items-center text-center gap-gutter-lg">
        <!-- Centerpiece Brand Emblem -->
        <div class="logo-halo relative flex flex-col items-center gap-gutter-sm py-gutter-md px-gutter-xl">
          <div class="relative flex items-center justify-center w-24 h-24">
            <svg width="88" height="88" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="MittiMotion Studio Emblem">
              <defs>
                <linearGradient id="mm-wing-left-back" x1="10" y1="22" x2="24" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#8F9599"></stop>
                  <stop offset="100%" stop-color="#3C4043"></stop>
                </linearGradient>
                <linearGradient id="mm-wing-left-front" x1="18" y1="16" x2="43" y2="62" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#FFFFFF"></stop>
                  <stop offset="55%" stop-color="#E2DFDC"></stop>
                  <stop offset="100%" stop-color="#96918E"></stop>
                </linearGradient>
                <linearGradient id="mm-wing-right-back" x1="78" y1="22" x2="64" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#9E472C"></stop>
                  <stop offset="100%" stop-color="#3D170B"></stop>
                </linearGradient>
                <linearGradient id="mm-wing-right-front" x1="70" y1="16" x2="45" y2="62" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#FFC6B3"></stop>
                  <stop offset="48%" stop-color="#D97757"></stop>
                  <stop offset="100%" stop-color="#8C3B22"></stop>
                </linearGradient>
              </defs>
              <!-- Left architectural pillar -->
              <path d="M10 70L18 18L26.5 32L22 70H10Z" fill="url(#mm-wing-left-back)"></path>
              <!-- Left folded prism wing -->
              <path d="M18 18H30.5L42.6 45.5V64L24.5 31.5L18 18Z" fill="url(#mm-wing-left-front)"></path>
              <!-- Right architectural pillar -->
              <path d="M78 70L70 18L61.5 32L66 70H78Z" fill="url(#mm-wing-right-back)"></path>
              <!-- Right folded prism wing (Claude Terracotta) -->
              <path d="M70 18H57.5L45.4 45.5V64L63.5 31.5L70 18Z" fill="url(#mm-wing-right-front)"></path>
              <!-- Crisp specular bevel edges -->
              <path d="M18 18H30.5L42.6 45.5" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="1" stroke-linejoin="round"></path>
              <path d="M70 18H57.5L45.4 45.5" stroke="#FFDBD0" stroke-opacity="0.55" stroke-width="1" stroke-linejoin="round"></path>
            </svg>
          </div>
          <div class="inline-flex items-center gap-gutter-sm px-gutter-md py-1 rounded-full bg-surface-container-low border border-outline">
            <span class="w-1.5 h-1.5 rounded-full bg-primary" aria-hidden="true"></span>
            <span class="font-mono text-mono-sm text-on-surface-variant tracking-widest uppercase" data-design-text-token="mono-sm">MittiMotion · Studio Bay</span>
          </div>
        </div>

        <!-- COMPONENT: typography-display -->
        <h1 data-component-id="typography-display" data-component-type="typography" data-component-variant="display" data-design-text-token="display-lg" class="font-display text-display-lg text-on-surface max-w-3xl text-balance">Direct cinema with words. <em class="italic text-on-surface/90">Edit every frame by hand.</em></h1>

        <p class="font-body text-body-md text-on-surface-variant max-w-xl text-pretty" data-design-text-token="body-md">
          MittiMotion pairs an OpenCode AI director with a frame-accurate NLE timeline and manual color grading inside one quiet studio bay.
        </p>

        <!-- Interactive Intro Composer -->
        <div class="w-full max-w-2xl flex flex-col gap-gutter-sm pt-gutter-xs">
          <form id="intro-composer-form" class="composer-immersive-surface rounded-lg border border-outline focus-within:border-primary transition-colors duration-press p-gutter-md flex flex-col gap-gutter-sm text-left">
            <div class="flex items-start gap-gutter-sm">
              <span class="font-mono text-mono-sm text-primary pt-1 select-none">&gt;</span>
              <textarea id="intro-prompt-input" rows="2" placeholder="Describe a scene, lens, and mood..." class="w-full bg-transparent border-0 p-0 text-on-surface placeholder-on-surface-variant font-body text-body-md resize-none focus:ring-0">A quiet late-night diner after rain, warm tungsten light on wet asphalt, slow dolly in.</textarea>
            </div>
            <div class="flex items-center justify-end gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
              <button type="submit" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg">
                <span data-design-text-token="label-lg">Create cut</span>
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_upward</span>
              </button>
            </div>
          </form>
        </div>

        <!-- Live Studio Bay Showcase Frame -->
        <div class="w-full max-w-5xl pt-gutter-md">
          <div class="bay-preview-surface rounded-lg border border-outline overflow-hidden flex flex-col">
            <!-- Mini Studio Top Bar -->
            <div class="h-11 px-gutter-md border-b border-outline-variant flex items-center justify-between bg-surface-container-low/80">
              <div class="flex items-center gap-gutter-sm">
                <span class="w-2 h-2 rounded-full bg-primary" aria-hidden="true"></span>
                <span class="font-headline text-title-md text-on-surface">Cedar &amp; Rain</span>
                <span id="preview-scene-meta" class="font-mono text-mono-sm text-on-surface-variant tabular-nums">· Scene 01 · 35mm Anamorphic</span>
              </div>
              <div class="flex items-center gap-gutter-sm">
                <span id="preview-tc-readout" class="font-mono text-mono-sm text-primary tabular-nums">00:00:00:00</span>
                <span class="px-gutter-sm py-0.5 rounded bg-primary text-on-primary font-label text-label-sm">Render</span>
              </div>
            </div>

            <!-- 3-Column Mini Bay Preview -->
            <div class="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)_220px] items-stretch">
              <!-- Left Mini Tool Trace -->
              <div class="border-b lg:border-b-0 lg:border-r border-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-md text-left bg-surface/60">
                <div class="flex flex-col gap-gutter-xs">
                  <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider">Tool Trace</span>
                  <div class="rounded-md bg-surface-container-low border border-outline-variant divide-y divide-outline-variant">
                    <div class="px-gutter-sm py-gutter-xs flex items-center justify-between">
                      <span class="font-mono text-mono-sm text-on-surface flex items-center gap-1.5">
                        <span class="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">check_circle</span>
                        analyze_script
                      </span>
                      <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">0.4s</span>
                    </div>
                    <div class="px-gutter-sm py-gutter-xs flex items-center justify-between">
                      <span class="font-mono text-mono-sm text-on-surface flex items-center gap-1.5">
                        <span class="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">movie</span>
                        generate_scene
                      </span>
                      <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">1.8s</span>
                    </div>
                    <div class="px-gutter-sm py-gutter-xs flex items-center justify-between">
                      <span class="font-mono text-mono-sm text-on-surface flex items-center gap-1.5">
                        <span class="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">graphic_eq</span>
                        compose_audio
                      </span>
                      <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">0.9s</span>
                    </div>
                    <div class="px-gutter-sm py-gutter-xs flex items-center justify-between">
                      <span class="font-mono text-mono-sm text-on-surface flex items-center gap-1.5">
                        <span class="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">view_timeline</span>
                        sync_timeline
                      </span>
                      <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">0.2s</span>
                    </div>
                  </div>
                </div>
                <p id="preview-direction-text" class="font-body text-body-md text-on-surface-variant text-pretty">
                  A quiet late-night diner street after rain, warm tungsten light spilling onto wet asphalt.
                </p>
              </div>

              <!-- Center 16:9 Cinema Frame -->
              <div class="p-gutter-lg flex flex-col items-center justify-center gap-gutter-md">
                <div class="w-full aspect-video rounded bg-surface border border-outline overflow-hidden">
                  <img id="preview-hero-img" src="https://lh3.googleusercontent.com/aida/ALJJyrBnT0CaaYRHZT_LV3zLYWkC7LbNTPmH6FMMHnjOoUZapCUUPZl_-TuzMgWHKj1ujQ_78kw88v8lwEweW7wbvqSC-U98h0M4xUyalC0eBAZtaUz5L-6PrNpRZu3R_7y5CjUfd4ZfJqbB0_UFGYUKmw8EXPvGWsjkEZW-1eR-jZtobEuuOq2Cwq3HlUJ3MA7Dc97tadwEuIZ19QGMcI9AplOHvnluYBKEHRhm2TLOP5svngS3C7G9VP7R1-6E7Q" alt="MittiMotion 35mm cinema frame preview" class="w-full h-full object-cover transition-opacity duration-panel-slide ease-panel-slide">
                </div>
                <!-- Mini Timeline Strip -->
                <div class="w-full relative h-8 rounded bg-surface-container-low border border-outline-variant p-1 flex items-center gap-1">
                  <div id="preview-playhead" class="studio-playhead pointer-events-none absolute top-0 bottom-0 w-0.5 bg-primary z-10" style="left: 4%;"></div>
                  <div class="h-full flex-1 rounded-sm bg-surface-container-high border border-primary px-2 flex items-center justify-between">
                    <span class="font-mono text-[11px] text-primary tabular-nums">01</span>
                    <span class="font-mono text-[10px] text-on-surface-variant tabular-nums">4.0s</span>
                  </div>
                  <div class="h-full flex-1 rounded-sm bg-surface-container border border-outline-variant px-2 flex items-center justify-between">
                    <span class="font-mono text-[11px] text-on-surface-variant tabular-nums">02</span>
                    <span class="font-mono text-[10px] text-on-surface-variant tabular-nums">3.5s</span>
                  </div>
                  <div class="h-full flex-1 rounded-sm bg-surface-container border border-outline-variant px-2 flex items-center justify-between">
                    <span class="font-mono text-[11px] text-on-surface-variant tabular-nums">03</span>
                    <span class="font-mono text-[10px] text-on-surface-variant tabular-nums">4.0s</span>
                  </div>
                  <div class="h-full flex-1 rounded-sm bg-surface-container border border-outline-variant px-2 flex items-center justify-between">
                    <span class="font-mono text-[11px] text-on-surface-variant tabular-nums">04</span>
                    <span class="font-mono text-[10px] text-on-surface-variant tabular-nums">3.5s</span>
                  </div>
                </div>
              </div>

              <!-- Right Mini Manual Inspector -->
              <div class="border-t lg:border-t-0 lg:border-l border-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-md text-left bg-surface/60">
                <div class="flex flex-col gap-gutter-sm">
                  <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider">Manual Bay</span>
                  <div class="grid grid-cols-2 gap-gutter-xs">
                    <div class="rounded bg-surface-container-low border border-outline-variant p-gutter-xs">
                      <span class="font-mono text-[10px] text-on-surface-variant block">IN</span>
                      <span id="preview-in-tc" class="font-mono text-mono-sm text-on-surface tabular-nums">00:00:00</span>
                    </div>
                    <div class="rounded bg-surface-container-low border border-outline-variant p-gutter-xs">
                      <span class="font-mono text-[10px] text-on-surface-variant block">DUR</span>
                      <span id="preview-dur-tc" class="font-mono text-mono-sm text-primary tabular-nums">4.00s</span>
                    </div>
                  </div>
                  <div class="flex flex-col gap-1.5 pt-gutter-xs">
                    <div class="flex items-center justify-between">
                      <span class="font-label text-label-sm text-on-surface-variant">Exposure</span>
                      <span class="font-mono text-mono-sm text-on-surface tabular-nums">0.0 EV</span>
                    </div>
                    <div class="h-1 rounded-full bg-outline w-full overflow-hidden">
                      <div class="h-full w-1/2 bg-primary rounded-full"></div>
                    </div>
                    <div class="flex items-center justify-between pt-1">
                      <span class="font-label text-label-sm text-on-surface-variant">Temp</span>
                      <span class="font-mono text-mono-sm text-on-surface tabular-nums">4400K</span>
                    </div>
                    <div class="h-1 rounded-full bg-outline w-full overflow-hidden">
                      <div class="h-full w-2/5 bg-primary rounded-full"></div>
                    </div>
                  </div>
                </div>
                <div class="flex items-center justify-between pt-gutter-xs border-t border-outline-variant">
                  <span class="font-mono text-mono-sm text-on-surface-variant">2.39:1</span>
                  <span class="font-mono text-mono-sm text-primary">1.0x</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- STUDIO WORKFLOW SHOWCASE (ASYMMETRIC 2-ROW EDITORIAL GRID) -->
      <section id="director" class="max-w-7xl mx-auto px-gutter-xl py-section flex flex-col gap-gutter-xl">

        <!-- Row 1: OpenCode Director + 35mm Contact Sheet -->
        <div class="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-gutter-lg items-stretch">
          <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-lg">
            <div class="flex flex-col gap-gutter-sm">
              <span class="font-mono text-mono-sm text-primary uppercase tracking-wider" data-design-text-token="mono-sm">01 · OpenCode Director</span>
              <h2 class="font-headline text-headline-lg text-on-surface text-balance" data-design-text-token="headline-lg">
                Natural language that compiles into deterministic cuts.
              </h2>
              <p class="font-body text-body-md text-on-surface-variant max-w-prose text-pretty" data-design-text-token="body-md">
                Every prompt dispatches transparent studio tool calls—breaking down script beats, locking camera lenses, mixing foley stems, and syncing your 24 fps timeline.
              </p>
            </div>

            <div class="rounded-lg bg-surface border border-outline-variant divide-y divide-outline-variant overflow-hidden">
              <div class="px-gutter-md py-gutter-sm flex items-center justify-between">
                <div class="flex items-center gap-gutter-sm">
                  <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">videocam</span>
                  <span class="font-mono text-mono-sm text-on-surface">update_camera</span>
                  <span class="font-mono text-mono-sm text-on-surface-variant">scene_02 · Static locked-off</span>
                </div>
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">0.3s</span>
              </div>
              <div class="px-gutter-md py-gutter-sm flex items-center justify-between">
                <div class="flex items-center gap-gutter-sm">
                  <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">volume_down</span>
                  <span class="font-mono text-mono-sm text-on-surface">mix_audio</span>
                  <span class="font-mono text-mono-sm text-on-surface-variant">stem=&#34;Low diner hum&#34; · -6dB</span>
                </div>
                <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">0.2s</span>
              </div>
            </div>
          </div>

          <!-- 4-Frame 35mm Contact Sheet -->
          <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-md">
            <div class="flex items-center justify-between">
              <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider">35mm Contact Sheet</span>
              <span class="font-mono text-mono-sm text-primary tabular-nums">4 Scenes · 15.0s</span>
            </div>
            <div class="grid grid-cols-2 gap-gutter-sm">
              <div class="rounded bg-surface border border-outline-variant overflow-hidden">
                <img src="https://lh3.googleusercontent.com/aida/ALJJyrBnT0CaaYRHZT_LV3zLYWkC7LbNTPmH6FMMHnjOoUZapCUUPZl_-TuzMgWHKj1ujQ_78kw88v8lwEweW7wbvqSC-U98h0M4xUyalC0eBAZtaUz5L-6PrNpRZu3R_7y5CjUfd4ZfJqbB0_UFGYUKmw8EXPvGWsjkEZW-1eR-jZtobEuuOq2Cwq3HlUJ3MA7Dc97tadwEuIZ19QGMcI9AplOHvnluYBKEHRhm2TLOP5svngS3C7G9VP7R1-6E7Q" alt="Scene 01 Diner Rain" class="w-full aspect-video object-cover">
                <div class="px-gutter-sm py-1.5 flex items-center justify-between">
                  <span class="font-mono text-[11px] text-on-surface">01 · Opening</span>
                  <span class="font-mono text-[11px] text-on-surface-variant tabular-nums">35mm</span>
                </div>
              </div>
              <div class="rounded bg-surface border border-outline-variant overflow-hidden">
                <img src="https://lh3.googleusercontent.com/aida/ALJJyrCMEbcKNJQbMoAZjThe-PkYeiEF_ely1TRMp-BXiVBqteOj8nEkn2N9-4UC4xmVVnYaZjwwILDsHcINzLvwoRcK2sue0N495T84PIVZqCN_cpFPk1XZoeSXKLos5NlgnWMqKaSkwj3tPjI0iZ8gTtiZctN1xAna4GrF9PC7apqNY0P8HalRKLCnnh7lyyEvqalyLyddefnsq3_ypKIcOxmbA6wBYB_3TWhaiTWv0Wp-SlBfbsBd7gY88ACZ8vmg" alt="Scene 02 Coffee Pour" class="w-full aspect-video object-cover">
                <div class="px-gutter-sm py-1.5 flex items-center justify-between">
                  <span class="font-mono text-[11px] text-on-surface">02 · Counter</span>
                  <span class="font-mono text-[11px] text-on-surface-variant tabular-nums">50mm</span>
                </div>
              </div>
              <div class="rounded bg-surface border border-outline-variant overflow-hidden">
                <img src="https://lh3.googleusercontent.com/aida/ALJJyrBGdBxTrBoQfka6lSoDihYI0pFc4FNvkUwVSc4k5psMwXOVhegR0itOpHUHUk5kCrty1J751wrrb-CiqLWaf7oPczXxX1OOi9x1JI0fnOp0NrQJLk6pRirNEQd44vZdJjM4EX_0pZMOGCXejLCMyC7Cdws60D1NxmGQptU3_iSJmEV29l8oie9kFywdYEdUsxJ1cZXvbL2OnhFk1Z23A0D6Uq7ZjVUDmbMgbvumqKiPUooU0B9se90kDbAWqZ0JBw1dHnGe" alt="Scene 03 Window Rain" class="w-full aspect-video object-cover">
                <div class="px-gutter-sm py-1.5 flex items-center justify-between">
                  <span class="font-mono text-[11px] text-on-surface">03 · Window</span>
                  <span class="font-mono text-[11px] text-on-surface-variant tabular-nums">40mm</span>
                </div>
              </div>
              <div class="rounded bg-surface border border-outline-variant overflow-hidden">
                <img src="https://lh3.googleusercontent.com/aida/ALJJyrBQXOEcmdmy99c3t0is-PJuYQshcTQ6mezPk0yqZ33Eam8BEjnPMDSgSP1HG7qCQyK2DVtzrpBK5H2dRFhc1kG9wUHm--ehJ2avxcSuEDuEuopMiphEyuO4HeDl3cGEpuJRWk1r8CYgn5osY1PYTYES8DWH304DTTD5ZVf7fO1NiMfbDdw8AZhyvuZFn3WBvebd3jBc4EZRWt-xEERhvCIKU8Fm1tBJ6i1YehMFav8t43de-YjDJco-qDM6b3Nn" alt="Scene 04 Tail Lights" class="w-full aspect-video object-cover">
                <div class="px-gutter-sm py-1.5 flex items-center justify-between">
                  <span class="font-mono text-[11px] text-on-surface">04 · Highway</span>
                  <span class="font-mono text-[11px] text-on-surface-variant tabular-nums">35mm</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Row 2: Manual Inspector + Multi-Track Timeline -->
        <div id="inspector" class="grid grid-cols-1 lg:grid-cols-[0.9fr_1.1fr] gap-gutter-lg items-stretch">
          <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-lg">
            <div class="flex flex-col gap-gutter-sm">
              <span class="font-mono text-mono-sm text-primary uppercase tracking-wider" data-design-text-token="mono-sm">02 · Manual Inspector</span>
              <h2 class="font-headline text-headline-lg text-on-surface text-balance" data-design-text-token="headline-lg">
                Full desktop NLE precision in the browser.
              </h2>
              <p class="font-body text-body-md text-on-surface-variant max-w-prose text-pretty" data-design-text-token="body-md">
                Nudge cuts by a single frame (`-1f` / `+1f`), razor-split clips, dial in exposure and Kelvin temperature, and balance audio stems without leaving the bay.
              </p>
            </div>
            <div class="grid grid-cols-4 gap-gutter-xs">
              <div class="rounded bg-surface border border-outline-variant py-gutter-sm text-center font-mono text-mono-sm text-on-surface-variant">-0.5s</div>
              <div class="rounded bg-surface border border-outline-variant py-gutter-sm text-center font-mono text-mono-sm text-on-surface-variant">-1f</div>
              <div class="rounded bg-surface border border-primary/60 py-gutter-sm text-center font-mono text-mono-sm text-primary">+1f</div>
              <div class="rounded bg-surface border border-outline-variant py-gutter-sm text-center font-mono text-mono-sm text-on-surface-variant">+0.5s</div>
            </div>
          </div>

          <div id="timeline" class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-lg">
            <div class="flex flex-col gap-gutter-sm">
              <span class="font-mono text-mono-sm text-primary uppercase tracking-wider" data-design-text-token="mono-sm">03 · Multi-Track Timeline</span>
              <h2 class="font-headline text-headline-lg text-on-surface text-balance" data-design-text-token="headline-lg">
                SMPTE timecode, V1 picture, and A1 foley stems.
              </h2>
              <p class="font-body text-body-md text-on-surface-variant max-w-prose text-pretty" data-design-text-token="body-md">
                Magnetic snapping, cut-to-cut shuttle controls, and frame-by-frame master rendering keep your rhythm tight from first prompt to final export.
              </p>
            </div>
            <div class="rounded-lg bg-surface border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
              <div class="flex items-center justify-between font-mono text-[11px] text-on-surface-variant tabular-nums">
                <span class="text-primary">00:00:00:00</span>
                <span>00:04:00</span>
                <span>00:08:00</span>
                <span>00:15:00</span>
              </div>
              <div class="h-8 rounded-sm bg-surface-container border border-outline-variant flex items-center px-gutter-sm justify-between">
                <span class="font-mono text-[11px] text-primary">V1 · 01 Opening street</span>
                <span class="font-mono text-[11px] text-on-surface-variant">4.0s</span>
              </div>
              <div class="h-6 rounded-sm bg-surface-container-low border border-outline-variant flex items-center px-gutter-sm justify-between">
                <span class="font-mono text-[10px] text-on-surface-variant">A1 · Rain on asphalt</span>
                <span class="font-mono text-[10px] text-primary">-3.0 dB</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- CLOSING STUDIO CTA -->
      <section class="max-w-7xl mx-auto px-gutter-xl pb-section">
        <div class="composer-immersive-surface rounded-lg border border-outline px-gutter-xl py-section flex flex-col items-center text-center gap-gutter-lg">
          <div class="inline-flex items-center gap-gutter-sm px-gutter-md py-1 rounded-full bg-surface border border-outline-variant">
            <span class="w-1.5 h-1.5 rounded-full bg-primary" aria-hidden="true"></span>
            <span class="font-mono text-mono-sm text-on-surface-variant uppercase tracking-wider" data-design-text-token="mono-sm">Human Craft · AI Velocity</span>
          </div>

          <div class="flex flex-col items-center gap-gutter-sm max-w-2xl">
            <h2 class="font-display text-display-lg text-on-surface text-balance" data-design-text-token="display-lg">
              Where directorial instinct meets frame-accurate craft.
            </h2>
            <p class="font-body text-body-md text-on-surface-variant text-pretty" data-design-text-token="body-md">
              Command next-generation AI scene synthesis in plain language, then step into a full desktop NLE bay to trim every frame, grade every shadow, and mix every stem by hand.
            </p>
          </div>

          <div class="flex flex-wrap items-center justify-center gap-gutter-md pt-gutter-xs">
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">
              <span data-design-text-token="label-lg">Launch Studio Bay</span>
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>
            </a>
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="studio-press px-gutter-lg py-gutter-sm rounded bg-surface-container border border-outline hover:bg-surface-container-high font-label text-label-lg text-on-surface">
              <span data-design-text-token="label-lg">Open Cedar &amp; Rain Cut</span>
            </a>
          </div>
        </div>
      </section>
    </main>
  </div>

  <script data-stitch-original-script="dfc156d0d9ae27d5===../../images/scene_01_diner_rain.jpg|||fbc1fbe44dfa2752===../../images/scene_02_coffee_pour.jpg|||c6a97895941c6770===../../images/scene_03_window_silhouette.jpg|||8334e20a6f1d00d9===../../images/scene_04_tail_lights.jpg">
    (function () {
      const presets = [
        {
          img: 'https://lh3.googleusercontent.com/aida/ALJJyrBnT0CaaYRHZT_LV3zLYWkC7LbNTPmH6FMMHnjOoUZapCUUPZl_-TuzMgWHKj1ujQ_78kw88v8lwEweW7wbvqSC-U98h0M4xUyalC0eBAZtaUz5L-6PrNpRZu3R_7y5CjUfd4ZfJqbB0_UFGYUKmw8EXPvGWsjkEZW-1eR-jZtobEuuOq2Cwq3HlUJ3MA7Dc97tadwEuIZ19QGMcI9AplOHvnluYBKEHRhm2TLOP5svngS3C7G9VP7R1-6E7Q',
          prompt: 'A quiet late-night diner after rain, warm tungsten light on wet asphalt, slow dolly in.',
          meta: '· Scene 01 · 35mm Anamorphic',
          tc: '00:00:00:00',
          inTc: '00:00:00',
          dur: '4.00s',
          playhead: '4%'
        },
        {
          img: 'https://lh3.googleusercontent.com/aida/ALJJyrCMEbcKNJQbMoAZjThe-PkYeiEF_ely1TRMp-BXiVBqteOj8nEkn2N9-4UC4xmVVnYaZjwwILDsHcINzLvwoRcK2sue0N495T84PIVZqCN_cpFPk1XZoeSXKLos5NlgnWMqKaSkwj3tPjI0iZ8gTtiZctN1xAna4GrF9PC7apqNY0P8HalRKLCnnh7lyyEvqalyLyddefnsq3_ypKIcOxmbA6wBYB_3TWhaiTWv0Wp-SlBfbsBd7gY88ACZ8vmg',
          prompt: 'Black coffee pours into a heavy ceramic mug on dark walnut as steam rises into amber side light.',
          meta: '· Scene 02 · 50mm Prime',
          tc: '00:00:04:00',
          inTc: '00:04:00',
          dur: '3.50s',
          playhead: '29%'
        },
        {
          img: 'https://lh3.googleusercontent.com/aida/ALJJyrBGdBxTrBoQfka6lSoDihYI0pFc4FNvkUwVSc4k5psMwXOVhegR0itOpHUHUk5kCrty1J751wrrb-CiqLWaf7oPczXxX1OOi9x1JI0fnOp0NrQJLk6pRirNEQd44vZdJjM4EX_0pZMOGCXejLCMyC7Cdws60D1NxmGQptU3_iSJmEV29l8oie9kFywdYEdUsxJ1cZXvbL2OnhFk1Z23A0D6Uq7ZjVUDmbMgbvumqKiPUooU0B9se90kDbAWqZ0JBw1dHnGe',
          prompt: 'She watches the empty street through rain-streaked glass, warm interior glow holding the frame.',
          meta: '· Scene 03 · 40mm Anamorphic',
          tc: '00:00:07:12',
          inTc: '00:07:12',
          dur: '4.00s',
          playhead: '54%'
        },
        {
          img: 'https://lh3.googleusercontent.com/aida/ALJJyrBQXOEcmdmy99c3t0is-PJuYQshcTQ6mezPk0yqZ33Eam8BEjnPMDSgSP1HG7qCQyK2DVtzrpBK5H2dRFhc1kG9wUHm--ehJ2avxcSuEDuEuopMiphEyuO4HeDl3cGEpuJRWk1r8CYgn5osY1PYTYES8DWH304DTTD5ZVf7fO1NiMfbDdw8AZhyvuZFn3WBvebd3jBc4EZRWt-xEERhvCIKU8Fm1tBJ6i1YehMFav8t43de-YjDJco-qDM6b3Nn',
          prompt: 'A vintage sedan pulls away down the wet two-lane highway, amber streetlights trailing into dark.',
          meta: '· Scene 04 · 35mm Anamorphic',
          tc: '00:00:11:12',
          inTc: '00:11:12',
          dur: '3.50s',
          playhead: '78%'
        }
      ];

      const inputEl = document.getElementById('intro-prompt-input');
      const heroImgEl = document.getElementById('preview-hero-img');
      const metaEl = document.getElementById('preview-scene-meta');
      const tcEl = document.getElementById('preview-tc-readout');
      const inTcEl = document.getElementById('preview-in-tc');
      const durEl = document.getElementById('preview-dur-tc');
      const dirEl = document.getElementById('preview-direction-text');
      const playheadEl = document.getElementById('preview-playhead');

      document.querySelectorAll('.preset-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-preset'));
          const p = presets[idx];
          if (!p) return;

          document.querySelectorAll('.preset-chip').forEach((c, i) => {
            const active = i === idx;
            c.classList.toggle('border-primary', active);
            c.classList.toggle('text-primary', active);
            c.classList.toggle('border-outline-variant', !active);
            c.classList.toggle('text-on-surface-variant', !active);
          });

          inputEl.value = p.prompt;
          dirEl.textContent = p.prompt;
          metaEl.textContent = p.meta;
          tcEl.textContent = p.tc;
          inTcEl.textContent = p.inTc;
          durEl.textContent = p.dur;
          playheadEl.style.left = p.playhead;

          heroImgEl.style.opacity = '0.6';
          setTimeout(() => {
            heroImgEl.src = p.img;
            heroImgEl.style.opacity = '1';
          }, 120);
        });
      });

      document.getElementById('intro-composer-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const val = inputEl.value.trim();
        if (val) {
          dirEl.textContent = val;
        }
      });
    })();
  </script>


</body></html>```

## Screen: mittimotion_version_history

```html
<!DOCTYPE html><html lang="en" class="dark"><head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>MittiMotion — Version History</title>
  <script src="https://cdn.tailwindcss.com?plugins=forms,container-queries"></script>
  <script id="tailwind-config">/** @type {import('tailwindcss').Config} */
globalThis.tailwind = globalThis.tailwind || {};
globalThis.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'primary': '#D97757',
        'on-primary': '#1A0904',
        'primary-container': '#2C160F',
        'on-primary-container': '#FFDBD0',
        'surface': '#0A0A0B',
        'on-surface': '#F4F1EF',
        'on-surface-variant': '#9B9592',
        'surface-container-low': '#0E0E10',
        'on-surface-container-low': '#F4F1EF',
        'surface-container': '#141416',
        'on-surface-container': '#F4F1EF',
        'surface-container-high': '#1A1A1D',
        'on-surface-container-high': '#F4F1EF',
        'surface-muted': '#9B9592',
        'on-surface-muted': '#0A0A0B',
        'outline': '#252426',
        'outline-variant': '#181719',
        'scrim': '#050506',
        'error': '#F06464',
        'on-error': '#0A0A0B',
      },
      borderRadius: {
        'sm': '4px',
        'DEFAULT': '6px',
        'md': '8px',
        'lg': '12px',
        'full': '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section': '48px',
        'page-margin': '24px',
      },
      fontFamily: {
        'display': ['"Instrument Serif"', 'sans-serif'],
        'headline': ['"Instrument Serif"', 'sans-serif'],
        'title': ['"Instrument Sans"', 'sans-serif'],
        'body': ['"Instrument Sans"', 'sans-serif'],
        'label': ['"Instrument Sans"', 'sans-serif'],
        'mono': ['"Source Code Pro"', 'monospace'],
      },
      fontSize: {
        'display-lg': ['48px', { lineHeight: '54px', letterSpacing: '-0.6px', fontWeight: '400' }],
        'display-lg-mobile': ['34px', { lineHeight: '40px', letterSpacing: '-0.3px', fontWeight: '400' }],
        'headline-lg': ['30px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '400' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.1px', fontWeight: '400' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '-0.05px', fontWeight: '500' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.4px', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '400' }],
      },
      transitionDuration: {
        'press': '120ms',
        'panel-slide': '320ms',
        'canvas-dim': '240ms',
        'frame-fill': '180ms',
      },
      transitionDelay: {
        'press': '0ms',
        'panel-slide': '0ms',
        'canvas-dim': '0ms',
        'frame-fill': '0ms',
      },
      transitionTimingFunction: {
        'press': 'cubic-bezier(0.2, 0, 0, 1)',
        'panel-slide': 'cubic-bezier(0.22, 1, 0.36, 1)',
        'canvas-dim': 'cubic-bezier(0.2, 0, 0, 1)',
        'frame-fill': 'ease-out',
      },
    },
  },
};
if (typeof module !== 'undefined') module.exports = globalThis.tailwind.config;
</script>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@400;500&amp;display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&amp;display=block" rel="stylesheet">
  <style>
    .material-symbols-outlined {
      display: inline-block;
      width: 1em;
      height: 1em;
      line-height: 1 !important;
      box-sizing: content-box;
      overflow: hidden;
      white-space: nowrap;
      direction: ltr;
      vertical-align: middle;
      font-variation-settings: 'FILL' 0, 'wght' 300, 'GRAD' 0, 'opsz' 20;
    }
    [hidden] { display: none !important; }
    .studio-press {
      transition: transform 120ms cubic-bezier(0.2, 0, 0, 1), background-color 180ms ease, border-color 180ms ease, color 180ms ease;
    }
    .studio-press:active { transform: scale(0.98); }
    .studio-immersive-bg {
      background: #0A0A0B;
    }
    .card-immersive-surface {
      background: #0E0E10;
    }
    ::-webkit-scrollbar { width: 4px; height: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #252426; border-radius: 9999px; }
  </style>
</head>
<body class="studio-immersive-bg text-on-surface font-body antialiased selection:bg-primary selection:text-on-primary">

  <div class="min-h-[1024px] flex flex-col" data-stitch-vh="min-h-[1024px]===min-h-screen">

    <!-- SHARED STUDIO HEADER -->
    <header class="border-b border-outline-variant bg-surface sticky top-0 z-30">
      <div class="max-w-7xl mx-auto h-16 px-gutter-xl flex items-center justify-between gap-gutter-lg">
        <div class="flex items-center gap-gutter-lg">
          <a href="../mittimotion-intro/MittiMotionIntro.html" class="inline-flex items-center gap-gutter-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded">
            <svg width="28" height="28" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="shrink-0">
              <defs>
                <linearGradient id="mm-nav-silver" x1="12" y1="20" x2="36" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#F4F1EF"></stop>
                  <stop offset="100%" stop-color="#8F9599"></stop>
                </linearGradient>
                <linearGradient id="mm-nav-accent" x1="44" y1="20" x2="72" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#FFB59E"></stop>
                  <stop offset="52%" stop-color="#D97757"></stop>
                  <stop offset="100%" stop-color="#8C3B22"></stop>
                </linearGradient>
              </defs>
              <path d="M10 68L18 18L26 31L22 68H10Z" fill="#5A6065"></path>
              <path d="M18 18H30L42.5 46V63L24 31L18 18Z" fill="url(#mm-nav-silver)"></path>
              <path d="M78 68L70 18L62 31L66 68H78Z" fill="#522112"></path>
              <path d="M70 18H58L45.5 46V63L64 31L70 18Z" fill="url(#mm-nav-accent)"></path>
            </svg>
            <span class="font-headline text-headline-md text-on-surface tracking-tight" data-design-text-token="headline-md">MittiMotion</span>
          </a>
          <nav aria-label="Studio sections" class="hidden md:flex items-center gap-gutter-lg">
            <a href="../mittimotion-projects/MittiMotionProjects.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Projects</a>
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Editor</a>
            <a href="../mittimotion-remix/MittiMotionRemix.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Reference Remix</a>
            <a href="../mittimotion-captions/MittiMotionCaptions.html" class="font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-press py-1" data-design-text-token="label-lg">Captions</a>
            <a href="../mittimotion-history/MittiMotionHistory.html" class="font-label text-label-lg text-on-surface border-b border-primary py-1" data-design-text-token="label-lg">History</a>
          </nav>
        </div>

        <div class="flex items-center gap-gutter-sm">
          <a href="../mittimotion-export/MittiMotionExport.html" data-component-id="button-primary" data-component-type="button" data-component-variant="primary" class="studio-press inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">
            <span data-design-text-token="label-lg">Export</span>
          </a>
        </div>
      </div>
    </header>

    <!-- MAIN WORKSPACE -->
    <main class="flex-1 max-w-7xl w-full mx-auto px-gutter-xl py-gutter-xl flex flex-col gap-gutter-lg">

      <div class="flex flex-wrap items-end justify-between gap-gutter-md">
        <div>
          <span class="font-mono text-mono-sm text-primary uppercase tracking-wider">Audit &amp; Rollback · Founder story</span>
          <h1 class="font-display text-display-lg text-on-surface" data-design-text-token="display-lg">Version History &amp; AI Review</h1>
        </div>
        <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">8 checkpoints saved</span>
      </div>

      <section class="grid grid-cols-1 lg:grid-cols-[1fr_1.05fr] gap-gutter-lg items-stretch">

        <!-- LEFT: AI CHANGE REVIEW PANEL -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col justify-between gap-gutter-lg">
          <div class="flex flex-col gap-gutter-md">
            <div class="flex items-center justify-between border-b border-outline-variant pb-gutter-md">
              <div>
                <span class="font-mono text-mono-sm text-primary uppercase tracking-wider">AI Change Review · v08</span>
                <h2 class="font-headline text-headline-lg text-on-surface mt-1" data-design-text-token="headline-lg">30-second vertical cut with captions</h2>
              </div>
              <span id="review-badge" class="px-gutter-sm py-1 rounded bg-surface border border-primary/50 font-mono text-mono-sm text-primary">Pending review</span>
            </div>

            <div class="divide-y divide-outline-variant rounded bg-surface border border-outline-variant">
              <div class="p-gutter-md flex items-center justify-between gap-gutter-md">
                <div class="flex items-center gap-gutter-sm">
                  <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">content_cut</span>
                  <div>
                    <p class="font-title text-title-md text-on-surface">Trimmed 4 silent pauses</p>
                    <p class="font-body text-body-md text-on-surface-variant">Ripple-deleted dead air on V1 &amp; A1</p>
                  </div>
                </div>
                <span class="font-mono text-mono-sm text-primary tabular-nums">-8.4s</span>
              </div>

              <div class="p-gutter-md flex items-center justify-between gap-gutter-md">
                <div class="flex items-center gap-gutter-sm">
                  <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">closed_caption</span>
                  <div>
                    <p class="font-title text-title-md text-on-surface">Added word-by-word captions</p>
                    <p class="font-body text-body-md text-on-surface-variant">Studio Serif preset · lower 20% safe zone</p>
                  </div>
                </div>
                <span class="font-mono text-mono-sm text-on-surface tabular-nums">42 words</span>
              </div>

              <div class="p-gutter-md flex items-center justify-between gap-gutter-md">
                <div class="flex items-center gap-gutter-sm">
                  <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">crop</span>
                  <div>
                    <p class="font-title text-title-md text-on-surface">Reframed to 9:16 vertical</p>
                    <p class="font-body text-body-md text-on-surface-variant">Subject-tracked pan keyframes</p>
                  </div>
                </div>
                <span class="font-mono text-mono-sm text-on-surface tabular-nums">1080×1920</span>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between pt-gutter-md border-t border-outline-variant">
            <a href="../mittimotion-claude/MittiMotionClaude.html" class="font-label text-label-sm text-on-surface-variant hover:text-on-surface">Inspect on timeline →</a>
            <div class="flex items-center gap-gutter-sm">
              <button id="undo-ai-btn" type="button" class="studio-press px-gutter-md py-gutter-sm rounded bg-surface-container border border-outline hover:border-outline font-label text-label-lg text-on-surface">
                Undo
              </button>
              <button id="accept-ai-btn" type="button" class="studio-press inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">
                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">check</span>
                <span>Accept</span>
              </button>
            </div>
          </div>
        </div>

        <!-- RIGHT: CHRONOLOGICAL VERSION TIMELINE -->
        <div class="card-immersive-surface rounded-lg border border-outline p-gutter-xl flex flex-col gap-gutter-md">
          <div class="flex items-center justify-between">
            <h2 class="font-headline text-headline-lg text-on-surface" data-design-text-token="headline-lg">Edit timeline</h2>
            <span class="font-mono text-mono-sm text-on-surface-variant">Click Restore to roll back</span>
          </div>

          <div class="flex flex-col gap-gutter-sm">
            <div class="version-row rounded bg-surface border border-primary p-gutter-md flex items-center justify-between gap-gutter-md">
              <div class="flex items-center gap-gutter-sm">
                <span class="px-1.5 py-0.5 rounded bg-surface-container font-mono text-mono-sm text-primary">AI</span>
                <div>
                  <p class="font-title text-title-md text-on-surface">v08 · 30s vertical cut + word captions</p>
                  <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums">Just now · 00:30:00</p>
                </div>
              </div>
              <span class="font-mono text-mono-sm text-primary">Current</span>
            </div>

            <div class="version-row rounded bg-surface border border-outline-variant p-gutter-md flex items-center justify-between gap-gutter-md">
              <div class="flex items-center gap-gutter-sm">
                <span class="px-1.5 py-0.5 rounded bg-surface-container font-mono text-mono-sm text-on-surface-variant">MAN</span>
                <div>
                  <p class="font-title text-title-md text-on-surface">v07 · Trim V1 +2f &amp; -3dB rain stem</p>
                  <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums">12m ago · 04:12:00</p>
                </div>
              </div>
              <button type="button" class="restore-btn studio-press px-gutter-sm py-1 rounded bg-surface-container border border-outline-variant hover:border-primary font-label text-label-sm text-on-surface">Restore</button>
            </div>

            <div class="version-row rounded bg-surface border border-outline-variant p-gutter-md flex items-center justify-between gap-gutter-md">
              <div class="flex items-center gap-gutter-sm">
                <span class="px-1.5 py-0.5 rounded bg-surface-container font-mono text-mono-sm text-primary">AI</span>
                <div>
                  <p class="font-title text-title-md text-on-surface">v06 · Cut on every pause &amp; remove filler</p>
                  <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums">28m ago · 04:12:02</p>
                </div>
              </div>
              <button type="button" class="restore-btn studio-press px-gutter-sm py-1 rounded bg-surface-container border border-outline-variant hover:border-primary font-label text-label-sm text-on-surface">Restore</button>
            </div>

            <div class="version-row rounded bg-surface border border-outline-variant p-gutter-md flex items-center justify-between gap-gutter-md">
              <div class="flex items-center gap-gutter-sm">
                <span class="px-1.5 py-0.5 rounded bg-surface-container font-mono text-mono-sm text-primary">RMX</span>
                <div>
                  <p class="font-title text-title-md text-on-surface">v05 · Reference Remix: Midnight Diner</p>
                  <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums">1h ago · 04:20:10</p>
                </div>
              </div>
              <button type="button" class="restore-btn studio-press px-gutter-sm py-1 rounded bg-surface-container border border-outline-variant hover:border-primary font-label text-label-sm text-on-surface">Restore</button>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>

  <script>
    (function () {
      const badge = document.getElementById('review-badge');
      const acceptBtn = document.getElementById('accept-ai-btn');
      const undoBtn = document.getElementById('undo-ai-btn');
      const restoreBtns = document.querySelectorAll('.restore-btn');

      acceptBtn.addEventListener('click', () => {
        badge.textContent = 'Accepted';
      });
      undoBtn.addEventListener('click', () => {
        badge.textContent = 'Reverted to v07';
      });

      restoreBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          btn.textContent = 'Restored ✓';
          btn.classList.add('border-primary', 'text-primary');
        });
      });
    })();
  </script>


</body></html>```

