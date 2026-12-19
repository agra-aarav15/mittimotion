# MittiMotion — One-Shot Master Implementation Plan & Prompt for DeepSeek

> **How to use this document:** Copy everything inside the **`=== BEGIN COPY-PASTE MASTER PROMPT FOR DEEPSEEK ===`** block below (or pass `@DEEPSEEK_MASTER_PLAN.md` directly to your DeepSeek coding agent) so it executes the entire architecture upgrade, bug-fix sweep, cross-platform branding, responsive Windows + Android APK overhaul, and full test/build verification in **one autonomous run**.

---

## `=== BEGIN COPY-PASTE MASTER PROMPT FOR DEEPSEEK ===`

You are the Principal Graphics, AI Compiler, Cross-Platform UI, and Video Systems Engineer working on **MittiMotion** (`v0.3.0`, repository root, `APP_ID = 'dev.aarav.mittimotion'`).

Your mission is to execute **ALL FIVE PILLARS** of this master plan end-to-end in a single comprehensive implementation pass, with **zero placeholders, zero mock stubs, zero regressions** across the existing 49 Vitest suites (848+ tests), TypeScript strict checks, Vite production bundle, Windows Electron build, and Android Capacitor APK sync/layout.

### Non-Negotiable Product & Engineering Rules
1. **Package Manager:** Always use `pnpm` (`pnpm run typecheck`, `pnpm test`, `pnpm run build`, `pnpm run cap:sync`, etc.). Do NOT switch to `npm install` or `yarn`. Do NOT touch `"c drive content/"` if present.
2. **True Programmatic Motion Studio (Claude / Remotion-Class Multi-Scene Video Generation for ANY AI Model):**
   - MittiMotion is **not** just a footage cutter with 15 static overlay stickers. Users must be able to open a **blank project** (zero imported videos/images) OR an existing footage timeline, type a prompt (e.g., *"Create a 30-second high-energy SaaS launch reel with kinetic typography, animated bento metrics, live terminal code typing, spring camera zooms, and terracotta/obsidian grid transitions"*), and generate a multi-scene, 60fps programmatic motion-graphics video using **ANY configured model** (DeepSeek, Gemini, OpenRouter, Ollama local models, or local CLI tools like Claude Code / Codex / Aider / Gemini CLI / Custom CLI).
   - Implement **BOTH** engines working seamlessly together:
     - **Mode 1 — Structured Scene Graph DSL (`MotionSceneSpec`, templateId `'custom-scene-dsl'`)**: High-level declarative JSON scene graph with camera rig, spring physics, staggered kinetic typography, bento UI cards, code/terminal windows, animated charts/counters, vector callouts, and procedural backgrounds — 100% reliable even on smaller/local/CLI models, with auto-exposed Inspector controls.
     - **Mode 2 — Pure Code-Script SDK (`MotionScriptModule`, templateId `'custom-code-script'`)**: Multi-script JavaScript module architecture (`theme.js`, `helpers.js`, `scenes/scene1..N.js`, `masterComposition.js`) executing deterministically against a frozen built-in **`mm` Animation SDK** on HTML5 2D Canvas (`PreviewCanvas` AND `MediabunnyExporter` MP4/WebM export), complete with an in-editor **Code Studio** tab for live code editing, exported `params` synced to the Inspector, and a **4-Stage Any-Model Multi-Script Compiler + Headless Frame Validator & Self-Repair Loop**.
3. **Deterministic Single-Compositor Guarantee:**
   - Every generated scene (Mode 1 DSL and Mode 2 Code-Script) MUST render through `MotionDrawer` (`src/motion/drawer.ts`) -> `Compositor.drawMotionClip` (`src/core/render/compositor.ts`) so `PreviewCanvas` (`src/ui/editor/PreviewCanvas.tsx`), `homeProjectCard.tsx`, and `MediabunnyExporter` (`src/export/mp4.ts`) produce **pixel-identical frames** at any timestamp `localTime` without relying on DOM/HTML overlays that fail during WebCodecs MP4 export.
4. **Aesthetic & Brand Identity:**
   - Respect MittiMotion's warm dark basalt (`#0f0e0d` / `#12100e` .. `#2e2925`), warm ivory (`#f3ede4`), and vibrant terracotta/orange (`#ff6a1a` / `#e07a4f` / `#f0a077`) palette in `src/design/tokens.css`. **Zero purple, violet, cyan, or generic AI neon gradients.**
   - **Signature Brand Logo:** Create a bold, high-contrast, glossy/embossed **obsidian-black squircle badge** featuring a **vibrant orange play-triangle dynamically morphing into twin pause-bars with funky tapered motion speed-trails**. It must look like a crafted studio emblem blended intentionally into the UI (`HomeScreen`, `ScreenChrome`, `EditorTopBar`, `About` dialog) — **not** a flat 1.5px stroke placeholder — and be generated into crisp raster/vector assets for Web favicons, Windows (`.ico` multi-size + Electron `BrowserWindow` icon + `electron-builder.json`), Linux (`build/icons/*.png`), and Android (`mipmap-*` adaptive + legacy + round icons + splash).
5. **Cross-Platform Layout & CLI Reliability:**
   - Fix the **Android APK left-shifted UI bug** and portrait/landscape touch ergonomics, AND make **compact Windows desktop windows** (`1024px–1280px`) responsive without clipped panels or crushed timelines.
   - Fix **every root cause preventing AI Director & Motion Generator from using CLI providers** across `CliProviderForm.tsx`, `src/ai/catalog.ts`, `src/ai/providers/cli.ts`, `src/ai/planner.ts`, `AiDirectorPanel.tsx`, `SettingsScreen.tsx`, and `electron/main.mjs`.

---

## PILLAR 1: Dual-Engine Programmatic Motion Studio (`Mode 1: Scene Graph DSL` + `Mode 2: Code-Script SDK` + `4-Stage Any-Model Compiler`)

### 1.1 Core Data Contract & Schema Sync (`src/core/types.ts`, `src/core/schema.ts`, `src/core/commands.ts`, `src/motion/types.ts`, `src/motion/validate.ts`)

Keep `src/core/types.ts`, `src/core/schema.ts`, and `src/core/commands.ts` strictly synchronized so all existing schema/command parity tests continue passing:

1. **New Programmatic Motion Types (`src/core/types.ts` & re-exported in `src/motion/types.ts`):**
   - Define `CUSTOM_SCENE_TEMPLATE_ID = 'custom-scene-dsl'` and `CUSTOM_SCRIPT_TEMPLATE_ID = 'custom-code-script'`.
   - Define **`MotionParamSchema`** (`key`, `label`, `type: 'text' | 'number' | 'color' | 'boolean' | 'select'`, `default`, `min?`, `max?`, `step?`, `options?`).
   - Define **Mode 1 `MotionSceneSpec`**:
     ```ts
     export interface MotionCameraTrack {
       zoom?: Array<{ t: number; v: number; ease?: EaseName | 'spring' }>;
       x?: Array<{ t: number; v: number; ease?: EaseName | 'spring' }>;
       y?: Array<{ t: number; v: number; ease?: EaseName | 'spring' }>;
       rotation?: Array<{ t: number; v: number; ease?: EaseName | 'spring' }>;
       shake?: { intensity: number; frequency?: number; start?: number; end?: number };
     }

     export type MotionSceneLayerKind =
       | 'background'
       | 'gridBackground'
       | 'particleField'
       | 'kineticText'
       | 'bentoCard'
       | 'codeBlock'
       | 'terminalWindow'
       | 'barChart'
       | 'lineChart'
       | 'counter'
       | 'badge'
       | 'vectorShape'
       | 'arrowCallout'
       | 'deviceMockup'
       | 'cursorClick';

     export interface MotionSceneLayer {
       id: string;
       kind: MotionSceneLayerKind;
       start: number;      // seconds relative to scene/clip start
       duration: number;   // seconds
       x?: number;         // normalized -0.5..0.5 or px in design space (default normalized 0 = center)
       y?: number;
       width?: number;     // normalized 0..1 of frame width
       height?: number;    // normalized 0..1 of frame height
       scale?: number;
       rotation?: number;
       opacity?: number;
       enter?: {
         type: 'springPop' | 'slideUp' | 'slideDown' | 'slideLeft' | 'slideRight' | 'wipe' | 'typewriter' | 'blurIn' | 'fade';
         duration?: number;
         delay?: number;
         stagger?: number;
         stiffness?: number;
         damping?: number;
         mass?: number;
       };
       exit?: {
         type: 'fade' | 'slideDown' | 'slideUp' | 'scaleOut';
         duration?: number;
       };
       props: Record<string, unknown>; // validated per layer kind with safe fallbacks
     }

     export interface MotionSceneSpec {
       version: 1;
       title: string;
       theme: {
         bgPrimary: string;
         bgSecondary: string;
         surface: string;
         border: string;
         textPrimary: string;
         textMuted: string;
         accent: string;
         accentBright: string;
         fontDisplay?: string;
         fontBody?: string;
         fontMono?: string;
       };
       camera?: MotionCameraTrack;
       layers: MotionSceneLayer[];
       paramSchema?: MotionParamSchema[];
     }
     ```
   - Define **Mode 2 `MotionScriptModule`** (Claude-style 3–5 coordinated files compiled into one deterministic clip or multi-clip reel):
     ```ts
     export interface MotionScriptFile {
       path: string;   // e.g. 'theme.js', 'helpers.js', 'scenes/scene1.js', 'masterComposition.js'
       role: 'theme' | 'helpers' | 'scene' | 'entry';
       code: string;
     }

     export interface MotionScriptModule {
       version: 1;
       title: string;
       entry: string; // e.g. 'masterComposition.js'
       files: MotionScriptFile[];
       paramSchema?: MotionParamSchema[];
       /** Optional beat metadata for timeline markers / scene splitting */
       scenes?: Array<{ id: string; title: string; start: number; duration: number }>;
     }
     ```
   - Extend **`MotionInstance`** in `src/core/types.ts` (`lines 263-270`):
     ```ts
     export interface MotionInstance {
       templateId: string;
       params: Record<string, string | number | boolean>;
       in: EaseName;
       out: EaseName;
       style?: Record<string, string | number | boolean>;
       sceneSpec?: MotionSceneSpec;
       scriptModule?: MotionScriptModule;
     }
     ```
   - Extend **`AddMotionOp`** in `src/core/types.ts` (`lines 623-630`):
     Add optional `sceneSpec?: MotionSceneSpec`, `scriptModule?: MotionScriptModule`, and `label?: string`.
2. **Zod Schema & Normaliser Sync (`src/core/schema.ts`, `src/core/commands.ts`, `src/motion/validate.ts`, `src/ai/planValidate.ts`):**
   - Update `motionSchema` (`src/core/schema.ts:221-227`) and `addMotionOpSchema` (`src/core/schema.ts`) to validate optional `sceneSpec` and `scriptModule`.
   - Update `normaliseMotion` (`src/core/commands.ts:469-495`) and `applyAddMotion` (`src/core/commands.ts:1387-1427`) to preserve `sceneSpec`, `scriptModule`, and custom `label` (`op.label ?? motionInstance.sceneSpec?.title ?? motionInstance.scriptModule?.title ?? op.templateId`).
   - Note on coordinate origin: Notice `Compositor.drawMotionClip` (`src/core/render/compositor.ts:718-725`) translates `(0, 0)` to the **canvas center** (`input.size.width / 2`, `input.size.height / 2`) before calling `input.motion.draw(ctx, instance, localTime, input.size, clip.duration)`! Make sure both your Mode 1 renderer and Mode 2 `mm` SDK provide a clean top-left coordinate helper (`ctx.translate(-size.width / 2, -size.height / 2)` inside a `ctx.save()` block when drawing in `0..width, 0..height` normalized/design coordinates, e.g. virtual `1920x1080`, `1080x1920`, or `1080x1080` scaled uniformly to `size`). Document this in the `mm` SDK system prompt so scripts never draw off-center!
   - Update `validateMotionInstance` (`src/motion/validate.ts`) and `src/ai/planValidate.ts:120-123` so `'custom-scene-dsl'` (requires valid `sceneSpec`) and `'custom-code-script'` (requires valid `scriptModule`) pass validation cleanly alongside the 15 built-in templates.

### 1.2 Mode 1 Engine: Declarative Scene Graph Renderer (`src/motion/sceneDsl/`)
Create modular files under `src/motion/sceneDsl/`:
- `spring.ts`: Analytical damped harmonic oscillator `solveSpring(t, { stiffness, damping, mass, from, to })`, `interpolate(t, inputRange, outputRange, ease)`, `staggerDelay(index, step)`, deterministic Mulberry32 `createRng(seed)`.
- `layers.ts`: High-craft Canvas 2D primitives with crisp typography, rounded squircles, subtle drop shadows, anti-aliased strokes, and clipping:
  1. `background` / `gridBackground`: Solid/radial/linear warm-obsidian gradients, perspective/orthographic dot or line grid with animated scroll & vignette, floating ambient glow orbs (strictly warm amber/terracotta/ivory/emerald/slate — unless overridden by user prompt).
  2. `particleField`: Deterministic seeded ambient dust/sparks/confetti with parallax depth.
  3. `kineticText`: Word-by-word, line-by-line, or character-by-character spring pop, slide-up mask reveal, karaoke/accent word highlighting (`*highlighted*` words rendered in `theme.accent` or pill background), typewriter cursor.
  4. `bentoCard`: Glass/elevated surface card with border highlight, icon badge, kicker, metric headline, subtitle, and animated progress/sparkline bar.
  5. `codeBlock` & `terminalWindow`: macOS/studio window chrome (3 window dots + filename tab), line numbers, lightweight regex syntax tokenizer (keywords, strings, numbers, comments, types, functions), progressive line-by-line or character typing reveal, active line highlight bar, and blinking block cursor.
  6. `barChart` & `lineChart`: Animated spring-growing bars or progressive bezier stroke draw-on with glowing endpoint dot, axis labels, and value callouts.
  7. `counter`: Smoothly interpolated numeric ticker (`prefix`, `from`, `to`, `decimals`, `suffix`, `label`).
  8. `badge`, `vectorShape`, `arrowCallout`, `deviceMockup` (phone/browser frame), and `cursorClick` (animated pointer moving along waypoints with click ripple ring).
- `renderer.ts`: Evaluates `camera` (`zoom`, `x`, `y`, `rotation`, damped `shake`), applies normalized design-space scaling (`1080x1920` for portrait, `1920x1080` for landscape, `1080x1080` for square), renders active `layers` sorted by order, applies `enter` / `exit` transforms, and substitutes `instance.params[key]` overrides dynamically.
- Register `'custom-scene-dsl'` as a first-class `MotionTemplate` in `src/motion/registry.ts`.

### 1.3 Mode 2 Engine: Pure Code-Script SDK & Sandboxed Multi-Module Runner (`src/motion/codeSdk/`)
Enable Claude-style multi-script programmatic animations that any LLM or developer can write and live-edit:
- `sdk.ts` — Build the frozen **`mm` Motion SDK** object passed into scripts:
  - **Time & Math:** `mm.clamp`, `mm.lerp`, `mm.remap`, `mm.smoothstep`, `mm.spring(t, opts)`, `mm.interpolate(t, inRange, outRange, easing?)`, `mm.sequence(t, start, duration)`, `mm.stagger(t, index, count, opts)`, `mm.easings` (`linear`, `easeIn`, `easeOut`, `easeInOut`, `cubicOut`, `expoOut`, `backOut`), `mm.rng(seed)`, `mm.noise1D(x, seed)`.
  - **Coordinate Virtual Stage:** Virtual stage defaults to `width = 1920, height = 1080` (for 16:9), `1080x1920` (for 9:16), or `1080x1080` (for 1:1) with `(0, 0)` at **top-left** and `stage.cx, stage.cy` at center, automatically scaled to actual preview/export resolution (`Quarter`, `Half`, `Full`, `1080p`, `4K`)!
  - **Camera:** `mm.withCamera(ctx, { zoom, x, y, rotation, shake }, fn)`.
  - **High-Level Drawing Helpers (so 30–80 lines of JS produce studio-grade visuals):**
    - `mm.bg.solid`, `mm.bg.gradient`, `mm.bg.grid`, `mm.bg.particles`
    - `mm.text.title`, `mm.text.kinetic`, `mm.text.paragraph`, `mm.text.badge`, `mm.text.counter`
    - `mm.ui.card`, `mm.ui.bentoGrid`, `mm.ui.codeWindow`, `mm.ui.terminal`, `mm.ui.browserFrame`, `mm.ui.phoneFrame`, `mm.ui.cursor`
    - `mm.chart.bars`, `mm.chart.sparkline`, `mm.chart.ringProgress`
    - `mm.draw.roundRect`, `mm.draw.pill`, `mm.draw.arrow`, `mm.draw.glowCircle`, `mm.draw.lineWipe`
- `sandbox.ts` — Deterministic CommonJS-lite in-memory module bundler & sandbox:
  - Compiles `MotionScriptModule.files` (`theme.js`, `helpers.js`, `scenes/*.js`, `masterComposition.js`) using cached `new Function('exports', 'module', 'require', 'mm', 'Math', ...shadowedGlobals, strictCode)` keyed by a fast content hash so scripts compile **once** per edit, not on every 60fps frame!
  - Shadows unsafe globals (`window`, `document`, `globalThis`, `fetch`, `XMLHttpRequest`, `WebSocket`, `Function`, `eval`, `importScripts`, `process`, `electron`, `localStorage`, `indexedDB`) as `undefined`.
  - Wraps the `CanvasRenderingContext2D` proxy with a per-frame draw-call cap (e.g., max `5_000` draw operations per frame) and NaN/Infinity guard on numeric arguments so a buggy LLM script can never freeze the UI or corrupt the compositor state.
  - Entry module exports `render(api)` (or `renderScene(ctx, api)`) where `api = { ctx, t, duration, progress, frame, fps, width, height, cx, cy, aspect, params, mm }` plus optional `export const params = [...]` (`MotionParamSchema[]`).
  - Captures compile/runtime errors cleanly into a structured diagnostic store (`src/motion/codeSdk/diagnostics.ts`) without crashing `PreviewCanvas` or `MediabunnyExporter`.
- Register `'custom-code-script'` in `src/motion/registry.ts`.

### 1.4 4-Stage Any-Model Motion Reel Compiler + Headless Frame Validator & Self-Repair (`src/ai/motionCompiler/`)
Why Claude succeeds with 3–4 scripts while smaller/other models fail on monoliths: **decomposition + strict SDK contracts + automated visual/runtime verification**. Build `src/ai/motionCompiler/` so **DeepSeek, Gemini, OpenRouter, Ollama, and CLI providers** all produce awe-inspiring multi-scene motion reels:

1. **`beatPlanner.ts` (Stage 1 — Director & Beat Sheet):**
   - Takes user prompt, target duration (e.g. `15s`, `30s`, `45s`, `60s`), aspect ratio (`9:16`, `16:9`, `1:1`, `4:5`), engine choice (`'auto' | 'code-sdk' | 'scene-dsl'`), and optional existing timeline context (can either generate a **standalone multi-scene reel on a blank project** or **layer motion scenes + cuts onto imported media/audio**).
   - Emits compact JSON Beat Sheet: `title`, `palette`, `typography`, and `scenes[]` (`id`, `title`, `start`, `duration`, `visualHook`, `sceneArchetype`: `'kinetic-hook' | 'product-bento' | 'code-walkthrough' | 'metrics-chart' | 'architecture-flow' | 'cta-outro'`, `narrationCaption?`).
2. **`themeGenerator.ts` (Stage 2 — Shared `theme.js` + `helpers.js` / `MotionSceneSpec.theme`):**
   - Generates cohesive palette tokens, typography scales, and reusable transition/layout helpers shared across every scene so scene 1 through scene N look art-directed by one studio.
3. **`sceneGenerator.ts` (Stage 3 — Focused Per-Scene Generation):**
   - In **`code-sdk`** mode: generates clean, focused `scenes/scene_k.js` modules (`60–140` lines each) using the `mm.*` SDK + `masterComposition.js` switcher + `params` schema (or separate per-scene timeline clips so the user can drag, trim, reorder, and transition individual scenes on the timeline!). **Default to creating one `motion` clip per scene sequentially on a Motion/Video track** (plus optional synced captions on the Caption track) AND bundling shared `theme.js`/`helpers.js` inside each clip's `MotionScriptModule` so every scene is independently trimmable, reorderable, and editable in the Timeline and Code Studio!
   - In **`scene-dsl`** mode (or automatic fallback if a tiny local model fails code repair): emits validated `MotionSceneSpec` JSON per scene.
4. **`validator.ts` (Stage 4 — Headless Offscreen Frame Validator & Self-Repair Loop):**
   - Instantiates an offscreen/instrumented 2D recording context (works in Node/Vitest, Electron, Browser, and Android WebView).
   - Executes each generated scene across **5 sample timestamps** (`progress = 0.05, 0.25, 0.5, 0.75, 0.95`).
   - Checks:
     1. Zero syntax or module `require()` errors.
     2. Zero runtime exceptions across all 5 timestamps.
     3. Zero `NaN` / `Infinity` coordinates passed to canvas calls.
     4. Non-blank visual output (`visibleDrawCount >= 2`, not painting pure background only).
     5. Text/box bounds check (warns/repairs when key text draws completely outside `[0..width, 0..height]`).
   - **Self-Healing Repair Loop:** If any check fails on Scene `K`, sends ONLY Scene `K`'s code + exact stack trace / line number / diagnostic back to the active LLM provider (up to 2 repair turns). If repair still fails (e.g. an ultra-small 3B local model), seamlessly synthesizes Scene `K` via `MotionSceneSpec` fallback so the user **always** gets a working, crash-free multi-scene video!
5. **Built-in Showcase Presets (Zero-API Instant Demo):**
   - Include **4 rich built-in multi-scene Code-SDK / Scene-DSL starter reels** in `src/motion/presets/programmaticPresets.ts` (e.g. *SaaS Product Launch Reel*, *Developer CLI & Code Walkthrough*, *Startup Metrics & Bento Showcase*, *Kinetic Manifesto Reel*) so users can test, play, inspect parameters, edit live JS code in Code Studio, and export 60fps MP4 immediately even before configuring an AI key!

### 1.5 Studio UI Integration: Motion Reel Generator, Live Code Studio & Inspector Params
1. **`EditorLeftPanel.tsx` (`src/ui/editor/EditorLeftPanel.tsx:80-85`):**
   - Under the `'motion'` primary workspace, expand `SUB_TABS.motion` to include:
     - `{ id: 'reel-studio', label: 'AI Reel Studio' }` (or open directly from AI Director + Motion workspace)
     - `{ id: 'code-studio', label: 'Code Studio' }`
     - `{ id: 'motion', label: 'Motion Templates' }`
     - `{ id: 'elements', label: 'Shapes & Elements' }`
     - `{ id: 'layouts', label: 'Split Layouts' }`
2. **New `MotionReelStudioPanel.tsx` (`src/ui/editor/panels/MotionReelStudioPanel.tsx`) & `AiDirectorPanel.tsx` Blank-Project Mode:**
   - Remove the footage-only blocker in `src/ui/editor/panels/AiDirectorPanel.tsx:308` (`if (aiReady && hasVisualMedia)`).
   - When a project has **no visual media** (or when the user selects **"Generate Motion Reel (Code / Scene)"** mode in `AiDirectorPanel` or `MotionReelStudioPanel`), route prompts to the **4-Stage Motion Reel Compiler**!
   - Provide controls for:
     - Prompt textarea + quick prompt chips
     - Duration (`10s`, `15s`, `30s`, `45s`, `60s`) & Aspect Ratio (`9:16`, `16:9`, `1:1`)
     - Engine Mode (`Auto Hybrid`, `Code SDK (Claude Style)`, `Scene DSL`)
     - Live multi-stage progress indicator (`Stage 1: Beat Sheet` -> `Stage 2: Design Tokens` -> `Stage 3: Writing Scene Scripts (2/5)` -> `Stage 4: Frame Verification & Self-Repair`)
     - One-click **Starter Showcases** gallery (loads the 4 built-in multi-scene programmatic reels onto the timeline in one undoable transaction).
3. **New `CodeStudioPanel.tsx` (`src/ui/editor/panels/CodeStudioPanel.tsx`):**
   - When a `motion` clip with `scriptModule` or `sceneSpec` is selected on the timeline (or create a new blank Code Scene clip in 1 click):
     - Multi-file tab bar (`theme.js`, `helpers.js`, `scenes/scene1.js`, `masterComposition.js` — or `sceneSpec.json` for Mode 1).
     - Clean dark monospace code editor (`JetBrains Mono`, line numbers, Tab indentation support, `Cmd/Ctrl+Enter` or auto-debounced `300ms` live hot-reload into the selected clip via store update).
     - Live frame diagnostic banner (shows green `"Verified @ 60fps · 0 errors"` or exact line/error message + **"Ask AI to Fix / Refine Scene"** button).
4. **Dynamic Motion Parameters in `Inspector.tsx` (`src/ui/editor/Inspector.tsx`):**
   - Currently `Inspector.tsx` has **no dedicated Motion clip parameter editor** (`grep` shows zero `clip.motion` controls in `Inspector.tsx`!).
   - Add a **Motion Graphics & Parameters** section in `Inspector.tsx` whenever `selectedClip.kind === 'motion'` (or `selectedClip.motion` exists):
     - Renders controls for every entry in `template.params`, `clip.motion.sceneSpec?.paramSchema`, or `clip.motion.scriptModule?.paramSchema` (`TextInput`, `Slider`, color swatch, `Toggle`, `SelectInput`) updating `clip.motion.params[key]` live on the canvas with full Undo/Redo support!
     - Includes an **"Edit in Code Studio"** button for programmatic clips and entrance/exit easing selectors (`in`, `out`).

---

## PILLAR 2: Fix CLI Provider in AI Director & Settings (End-to-End)

Fix all **6 root causes** that break CLI providers (`claude`, `codex`, `gemini`, `aider`, `ollama`, `cli-custom`) in AI Director & Motion Compiler:

1. **`src/ui/screens/CliProviderForm.tsx` (`lines 63, 88, 150-163`) & `src/ai/catalog.ts` (`lines 579-589`):**
   - When `presetId === 'cli-custom'` and `modelHint` is left blank, default the model ID to `'cli-default'` (`models: [{ id: model || 'cli-default', label: model || 'Default CLI Model', contextWindow: 128_000, supportsVision: false, supportsJson: true, tier: 'standard' }]`) and ALWAYS populate `taskRouting: { planner: modelId, fast: modelId, reasoning: modelId }` so `canPlan` and `aiReady` are `true` immediately!
   - When a user enters a `modelHint` on ANY CLI preset (`claude`, `codex`, `gemini`, `aider`, `ollama`, `cli-custom`), wire `taskRouting.planner`, `taskRouting.fast`, and `taskRouting.reasoning` to that model ID and add it to `models` if not already present.
2. **`src/ai/providers/cli.ts` (`lines 80-220`):**
   - Interpolate `{model}` in `options.args` using `request.model` (unless `request.model === 'default'` or `'cli-default'`, in which case strip any standalone `['--model', '{model}']` / `['-m', '{model}']` pair cleanly so CLIs use their default configured model without invalid flag errors).
   - Strip ANSI escape sequences from stdout/stderr before JSON extraction (`extractJsonFromCliOutput`) because tools like `aider`, `codex`, and `ollama` often wrap JSON output in ANSI color codes, progress spinners, or markdown fences!
3. **`src/ai/planner.ts` (`lines 169-176, 247-275`):**
   - Fix `resolveCandidates`:
     - Filter out cloud providers (`provider.authMode === 'api-key'`) that do **not** actually have a stored secret key (`hasProviderKey` / `keys.has(provider.id)`) BEFORE candidate ranking, so unkeyed built-in `gemini`/`openrouter` entries NEVER shadow a configured `cli` or `none` (local Ollama HTTP) provider!
     - When `requireVision` is requested (e.g. `requestedFrames` in `AutoEditModal` / `copilot.ts`), if **no** keyed vision-capable provider exists, automatically downgrade `requireVision` to `false` (omitting image frames and using rich clip metadata/transcripts/beat markers) so text-only CLI and local providers execute the plan instead of throwing `No Configured Vision Provider` / `AiError('auth')`!
4. **`src/ui/editor/panels/AiDirectorPanel.tsx` (`lines 308, 372-378`):**
   - Allow AI execution both with media AND on empty timelines (routing empty-timeline / motion-reel intents to the Programmatic Motion Compiler, or generating title/shape/motion/caption edit plans).
   - Fix error reporting: distinguish `AiError` kinds (`'config'`, `'timeout'`, `'network'`, `'auth'`, `'parse'`) and display the **actual actionable CLI diagnostic** (e.g. `"CLI binary 'claude' not found on PATH — check Settings → AI Providers"` or `"CLI timed out after 120s"`) instead of misleadingly saying `'No usable AI key — built a local Film Grammar plan instead.'`.
5. **`electron/main.mjs` (`lines 580-665`):**
   - Fix Windows `.cmd` / `.bat` spawning in `resolveWindowsShim`: when `process.platform === 'win32'` and a resolved binary ends in `.cmd` or `.bat` and `extractShimScript` returns `null` (common with Python/Rust/Go/bun/custom shims like `aider.cmd`, `ollama.cmd`, or custom wrappers), Node `spawn(file, args, { shell: false, windowsHide: true })` throws `EINVAL` (Node 20.12+/22 security patch CVE-2024-27980). Safely invoke `process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe'` with `['/d', '/s', '/c', quoteCmdInvocation(resolvedBin, args)]` and `windowsVerbatimArguments: true`, `windowsHide: true` after strict allowlist/character validation on `binary`.
6. **`src/ui/screens/SettingsScreen.tsx` & `CliProviderForm.tsx`:**
   - Guard CLI provider creation on Web/Android (`!hasCliBridge()`) with a clear badge explaining *"Local CLI bridges run on MittiMotion Desktop (Windows / Linux). Use API-key or HTTP providers on Android/Web."*
   - For configured CLI providers in `SettingsScreen.tsx`, hide the irrelevant `Base URL` field, show **Binary**, **Args**, **Model**, and **Timeout (ms)** edit fields, and add a real **"Test CLI"** button that runs a minimal ping prompt (`Reply with {"ok":true}`) via `cliProvider` and displays latency + status.

---

## PILLAR 3: Signature Obsidian & Orange Play/Pause Motion Brand Logo (UI + Windows + Linux + Android)

### 3.1 Visual Design of the MittiMotion Emblem
Design a **high-contrast, funky, tactile studio emblem** (blended naturally into the warm-obsidian chrome, standing clearly apart from 1.5px monochrome wireframe tool icons):
- **Badge Silhouette:** Rounded squircle (`rx = 22%` of size) in deep glossy obsidian (`#0b0a09` -> `#171412` subtle vertical bevel) with a crisp inner specular rim (`rgba(255, 138, 76, 0.28)` top-left edge, `#26211d` bottom-right edge).
- **Dynamic Play/Pause Motion Glyph:**
  - Left side features **three funky, high-contrast speed-motion trail bars / chevrons** in vibrant radiant orange (`#ff6a1a` -> `#e07a4f` -> `#f3a26d`) with staggered horizontal momentum.
  - Center-right features a bold geometric **Play Triangle dynamically split/morphed with twin vertical Pause Bars** (negative-space cut / dual-bar left stem + sharp forward play apex on the right) with crisp warm-ivory (`#fff6ed`) kinetic accent spark/highlight, communicating *"Video Playback + Frame-Accurate Motion Control"* at a glance from `16px` up to `1024px`.

### 3.2 Reusable `<BrandMark />` UI Component & Chrome Integration
1. Create **`src/ui/brand/BrandMark.tsx`** + **`src/ui/brand/BrandMark.css`**:
   - Props: `size?: 'xs' | 'sm' | 'md' | 'lg' | 'hero' | number`, `animated?: boolean` (subtle kinetic hover/intro spring on the play/pause bars + motion trails, respecting `prefers-reduced-motion`), `showWordmark?: boolean`, `subtitle?: string`.
2. Integrate `<BrandMark />` seamlessly across the app (replacing wireframe placeholders):
   - **`src/ui/screens/HomeScreen.tsx`**: Replace `MittiMark` wireframe SVG with `<BrandMark size="lg" animated />` in the launcher top bar / hero brand lockup.
   - **`src/ui/shell/ScreenChrome.tsx`**: Replace `MittiMarkSmall` wireframe SVG with `<BrandMark size="sm" />`.
   - **`src/ui/editor/EditorTopBar.tsx`**: Add `<BrandMark size={26} />` inside/beside the Home/Project brand anchor on the left of the top bar so the editor carries the studio's signature mark at all times.
   - **`index.html`**: Wire `<link rel="icon" type="image/svg+xml" href="/favicon.svg" />`, `<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />`, and `<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />` + `<meta name="theme-color" content="#12100e" />`.

### 3.3 Zero-Dependency Cross-Platform Icon Generator Script (`scripts/generate-icons.mjs`)
Remember `package.json` has **no `sharp` or `png-to-ico`** installed. Write a deterministic, self-contained Node script `scripts/generate-icons.mjs` (using pure Node `zlib` + CRC32 RGBA supersampled signed-distance-field / vector rasterizer, OR Playwright headless Chromium rendering the exact SVG onto `<canvas>` and encoding PNG + multi-entry `.ico` buffers) and add `"icons": "node scripts/generate-icons.mjs"` to `package.json`. Run it to generate and commit/verify every platform asset:
1. **Web (`public/`):**
   - `public/favicon.svg`
   - `public/favicon-32x32.png` (`32x32`), `public/apple-touch-icon.png` (`180x180`), `public/icon-192.png`, `public/icon-512.png`
2. **Windows & Linux Electron (`build/`, `electron-builder.json`, `electron/main.mjs`):**
   - `build/icon.png` (`512x512`)
   - `build/icon.ico` (valid Windows ICO header containing embedded `16x16`, `24x24`, `32x32`, `48x48`, `64x64`, `128x128`, `256x256` PNG/BMP frames)
   - `build/icons/16x16.png`, `32x32.png`, `48x48.png`, `64x64.png`, `128x128.png`, `256x256.png`, `512x512.png`
   - Update **`electron-builder.json`**:
     - Under `"win"`: add `"icon": "build/icon.ico"`
     - Under `"linux"`: add `"icon": "build/icons"`
   - Update **`electron/main.mjs`** (`createWindow` at `lines 1100-1120` & `showAboutDialog` at `lines 1016-1035`):
     - Set `backgroundColor: '#12100e'` (matching `--bg` instead of `#080808`).
     - Pass `icon: path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png')` (with fallback check via `fsSync.existsSync` for packaged `process.resourcesPath` / `app.getAppPath()`).
     - Ensure `app.setAppUserModelId(APP_ID)` runs before `app.whenReady()` on Windows so the Windows taskbar uses the custom orange/black icon.
3. **Android APK (`android/app/src/main/res/`):**
   - Replace stock blue Capacitor icons in all density folders (`mipmap-mdpi` `48px`, `mipmap-hdpi` `72px`, `mipmap-xhdpi` `96px`, `mipmap-xxhdpi` `144px`, `mipmap-xxxhdpi` `192px`):
     - `ic_launcher.png` (squircle obsidian + vibrant orange glyph)
     - `ic_launcher_round.png` (circular obsidian + vibrant orange glyph)
     - `ic_launcher_foreground.png` (`108dp` adaptive foreground: `108, 162, 216, 324, 432` px with the play/pause motion glyph centered safely inside the central `66dp` safe zone!)
   - Update `android/app/src/main/res/values/ic_launcher_background.xml` (and `mipmap-anydpi-v26/ic_launcher.xml` + `ic_launcher_round.xml`) to `#0F0E0D` obsidian background + `@mipmap/ic_launcher_foreground` (plus Android 13+ `<monochrome>` vector drawable `@drawable/ic_launcher_monochrome` so themed icons work!).
   - Replace stock Capacitor splash PNGs (`drawable/splash.png`, `drawable-port-*`, `drawable-land-*`) and `values/styles.xml` window background with obsidian `#12100E` + centered MittiMotion emblem so launching the APK has zero white/blue flash.

---

## PILLAR 4: Responsive Layout Overhaul for Android APK (Fixing Left-Shifted UI) & Compact Windows Viewports

### 4.1 Exact Root Cause of the Left-Shifted Android APK UI
In `src/ui/editor/editor.css`:
- Lines `26-44` define `.ed__body` with fixed multi-column desktop tracks:
  - `grid-template-columns: var(--rail-w) var(--panel-w) minmax(0, 1fr) var(--inspector-w)` (`64px + 312px + 1fr + 320px = 696px` fixed chrome!)
  - `.ed__body--no-inspector`: `var(--rail-w) var(--panel-w) minmax(0, 1fr)`
  - `.ed__body--docked`: `var(--panel-w) minmax(0, 1fr) var(--inspector-w)`
  - `.ed__body--docked.ed__body--no-inspector`: `var(--panel-w) minmax(0, 1fr)` (`312px + 1fr`)
- At `src/ui/editor/editor.css:1614-1630` (`@media (max-width: 920px)`), `.edpanel` and `.edinspector` are set to `display: none`, **WITHOUT updating `.ed__body--docked` or `.ed__body--docked.ed__body--no-inspector` `grid-template-columns`**! Because `.edpanel` is `display: none` (removed from grid placement), the remaining child `.edcenter` (PreviewStage + Timeline) is auto-placed into **Column 1 (`var(--panel-w)` = `312px` wide on the far left!)**, leaving the rest of the screen blank/broken on the right!
- Furthermore, `index.html` lacks `viewport-fit=cover`, fixed `px` widths in `EditorTopBar`, `HomeScreen`, `ExportModal` (`width={760}`), `Dialog`, and `SettingsScreen` overflow narrow screens (`360px–430px` Android portrait and `700px–900px` Android landscape), and Electron's `minWidth: 1120` in `electron/main.mjs:1104` blocks half-screen Windows 11 snap (`960px` on `1920x1080` displays!).

### 4.2 Comprehensive Responsive Fixes (Android Portrait, Android Landscape & Windows Snap)
1. **`index.html` & `src/design/base.css` & `capacitor.config.ts`:**
   - Update `<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />` in `index.html`.
   - Use `100dvh` (with `100vh` fallback) on `.ed`, `.appshell`, and screen containers, respecting safe-area insets:
     `padding-top: env(safe-area-inset-top, 0px); padding-bottom: env(safe-area-inset-bottom, 0px); padding-left: env(safe-area-inset-left, 0px); padding-right: env(safe-area-inset-right, 0px);`.
   - Update `capacitor.config.ts` `backgroundColor` from `'#080808'` to `'#12100e'`.
   - Update `MainActivity.java` (`android/app/src/main/java/dev/aarav/mittimotion/MainActivity.java`) status/navigation bar color to `#12100E` with dark-mode light status icons so system bars never overlap or wash out `EditorTopBar`.
2. **Windows Snap & Compact Desktop Breakpoint (`921px – 1260px`) + `electron/main.mjs`:**
   - Lower `BrowserWindow` `minWidth` from `1120` to `900` and `minHeight` from `720` to `600` in `electron/main.mjs:1104-1105` so Windows 11 side-by-side snap (`960x1040` on 1080p, `683x728` on 1366x768 laptops) works smoothly!
   - At `@media (max-width: 1240px)`: tighten `--panel-w: 268px` and `--inspector-w: 276px`, make `EditorTopBar` center controls compact without overlapping project title or Export button.
3. **Tablet / Android Landscape / Narrow Window Breakpoint (`@media (max-width: 960px)`) & Portrait Mobile (`@media (max-width: 680px)`):**
   - **Fix `.ed__body` Grid Collapse (`src/ui/editor/editor.css` & `dock.css`):**
     - Force `.ed__body`, `.ed__body--no-inspector`, `.ed__body--docked`, `.ed__body--docked.ed__body--no-inspector`, and `.ed__body--panel-collapsed` to **`grid-template-columns: minmax(0, 1fr) !important; width: 100%;`** when in mobile/compact drawer mode so `.edcenter` fills **100% of the viewport width, perfectly centered**, with ZERO left-shift!
   - **Mobile Bottom Navigation Dock + Slide-Up Sheet Drawers (`EditorScreen.tsx`, `EditorLeftPanel.tsx`, `Inspector.tsx`, `editor.css`, `dock.css`):**
     - On `<= 960px`, render the primary workspace tabs (`Media`, `AI`, `Motion`, `Code`, `Text`, `Effects`, `Audio`, plus an `Inspector` toggle when a clip is selected) as a sleek, thumb-friendly **bottom bar** (`min-height: 52px` + `env(safe-area-inset-bottom)`), while keeping `PreviewStage` (top) + `Timeline` (middle, touch-scrollable with pinch/slider zoom and `40px+` hit targets) full-width and centered!
     - Tapping a workspace tab on `<= 960px` opens `EditorLeftPanel` or `Inspector` as a smooth **overlay bottom-sheet / slide-over drawer** (`max-height: 62dvh` in portrait, side sheet `width: min(360px, 86vw)` in landscape) with a close/backdrop dismiss button so panels remain **100% accessible on Android APK** instead of being permanently hidden by `display: none`!
   - **Responsive Dialogs, TopBar, HomeScreen & SettingsScreen:**
     - `Dialog` (`src/ui/primitives/`): clamp modal width to `min(var(--dialog-w, 640px), calc(100vw - 24px))` and `max-height: calc(100dvh - 32px)` with internal vertical scroll (`ExportModal`, `AutoEditModal`, `ShortcutSheet`, `ProjectBriefModal`).
     - `EditorTopBar.css`: hide verbose labels into icon buttons on `< 680px`, keep BrandMark, Project Title (truncated cleanly), Undo/Redo, Play/Aspect pill, Settings, and primary orange `Export` CTA visible without horizontal overflow (`scrollWidth <= clientWidth`).
     - `HomeScreen.css` & `screens.css`: collapse multi-column hero/project/settings grids cleanly to `1fr` on `< 720px` with `16px` mobile padding so nothing overflows horizontally.

---

## PILLAR 5: Full End-to-End Verification, Automated Tests & Build Matrix

Do NOT finish until every single check below has been executed and verified clean:

1. **Unit & Integration Tests (`pnpm test` — Vitest):**
   - Keep all existing 49 test suites (848+ tests) green.
   - Add comprehensive new test suites:
     - `src/motion/__tests__/sceneDsl.test.ts`: Tests Mode 1 `MotionSceneSpec` camera tracks, springs, kinetic text, bento cards, code blocks, charts, parameter overrides, and schema/command round-trip.
     - `src/motion/__tests__/codeSdk.test.ts`: Tests Mode 2 `mm` SDK (`spring`, `interpolate`, `stagger`, UI/chart/code helpers), multi-file CommonJS `require('./theme.js')`, global sandboxing (`window`/`fetch` blocked), draw-op budget guard, error containment, and deterministic pixel rendering through `Compositor` + `motionDrawer`.
     - `src/ai/__tests__/motionCompiler.test.ts`: Tests the 4-stage compiler (Beat Sheet -> Theme -> Scene Scripts -> Headless 5-frame Validator + automatic diagnostic self-repair loop + DSL fallback) across mocked LLM & CLI responses, including blank-project generation.
     - `src/ai/__tests__/cliRoutingFix.test.ts`: Verifies `cli-custom` with blank `modelHint` sets `canPlan = true`, `{model}` interpolation & ANSI stripping in `cli.ts`, unkeyed cloud providers never shadowing CLI/local providers in `resolveCandidates`, `requireVision` graceful fallback for text-only CLI providers, and Windows `.cmd` shim command construction.
2. **Static Analysis & Production Build:**
   - Run `node scripts/generate-icons.mjs` (or `pnpm run icons`) and verify `build/icon.ico`, `build/icon.png`, `public/favicon.svg`, and all `android/app/src/main/res/mipmap-*` & `drawable*` files exist and have non-zero valid headers.
   - Run `pnpm run typecheck` -> must exit `0` with zero TypeScript errors.
   - Run `pnpm test` -> must exit `0` with 100% passing suites.
   - Run `pnpm run build` -> must exit `0` producing clean `dist/`.
   - Run `pnpm run cap:sync` -> must copy `dist/` and updated Capacitor config cleanly into `android/`.
3. **Playwright Visual & Layout Verification Across Desktop + Mobile APK Viewports:**
   - Start the built app / dev server and run Playwright verification across **4 viewports**:
     - **Android Portrait (`390x844` & `360x800`)**: Verify `document.documentElement.scrollWidth === window.innerWidth` (zero horizontal overflow), verify `.edcenter` / `.edstage` bounding box is horizontally centered across the full viewport width (`left < 16px`, `width > 358px` — proving the left-shift bug is 100% gone!), verify bottom dock opens/closes `AI Reel Studio`, `Code Studio`, and `Inspector` sheets, and verify `<BrandMark />` renders visibly on `HomeScreen` and `EditorTopBar`.
     - **Android Landscape (`844x390`)**: Verify centered stage, accessible drawers, and non-overflowing `ExportModal`.
     - **Compact Windows Snap (`960x900`)**: Verify side-by-side panels/top-bar fit without clipping.
     - **Full Desktop (`1440x900`)**: Load a multi-scene **Code-SDK Starter Reel** on a blank project, scrub playhead, verify live `PreviewCanvas` renders non-blank animated pixels, edit a parameter in `Inspector` + live JS code in `Code Studio`, and verify zero console errors or uncaught page errors.
4. **Platform Packaging Verification (When Host Toolchain Present):**
   - Verify Electron smoke launch (`pnpm run smoke:electron` if supported on host) and check `android/gradlew assembleDebug` if Android SDK/JDK 21 is present in environment (or verify `cap:sync` + Gradle resource XML validity).

Execute all five pillars methodically now. Make clean, modular commits or atomic file changes, run all verification commands, and report a concise summary of every created/updated file and verification result when complete.

## `=== END COPY-PASTE MASTER PROMPT FOR DEEPSEEK ===`

---

## Quick Architecture & File Map Reference (For Your Review)

| Area | Key Files DeepSeek Will Create / Update | What Changes |
| :--- | :--- | :--- |
| **Core Contract & Schema** | `src/core/types.ts`, `src/core/schema.ts`, `src/core/commands.ts`, `src/motion/types.ts`, `src/motion/validate.ts`, `src/ai/planValidate.ts` | Adds `MotionSceneSpec` (Mode 1 DSL) & `MotionScriptModule` (Mode 2 multi-file JS SDK) onto `MotionInstance` and `AddMotionOp` with full Undo/Redo + Zod validation parity. |
| **Mode 1: Scene Graph DSL** | `src/motion/sceneDsl/{spring.ts,layers.ts,renderer.ts}` | Deterministic 60fps Canvas 2D engine for kinetic text, bento cards, syntax-highlighted code/terminals, charts, counters, cursors, particles, and spring camera rigs. |
| **Mode 2: Code-Script `mm` SDK** | `src/motion/codeSdk/{sdk.ts,sandbox.ts,diagnostics.ts}`, `src/motion/presets/programmaticPresets.ts` | Claude/Remotion-style multi-file JS module runner (`theme.js`, `helpers.js`, `scenes/*.js`, `masterComposition.js`), frozen `mm.*` animation SDK, op-budgeted sandbox, and 4 built-in multi-scene showcase reels. |
| **4-Stage Any-Model Compiler** | `src/ai/motionCompiler/{beatPlanner.ts,themeGenerator.ts,sceneGenerator.ts,validator.ts,index.ts}` | Decomposes prompts into Beat Sheet -> Shared Theme -> Per-Scene Scripts -> 5-Frame Headless Canvas Validator + automatic LLM self-repair loop + Scene-DSL fallback so **any model** works reliably. |
| **Studio UI (Reel + Code + Inspector)** | `src/ui/editor/EditorLeftPanel.tsx`, `src/ui/editor/panels/MotionReelStudioPanel.tsx`, `src/ui/editor/panels/CodeStudioPanel.tsx`, `src/ui/editor/panels/AiDirectorPanel.tsx`, `src/ui/editor/Inspector.tsx` | Adds **AI Reel Studio** (works on blank projects!), **Code Studio** (multi-file live JS editor + AI scene repair), and live **Inspector** parameter controls for motion clips. |
| **CLI Provider Fixes** | `src/ui/screens/CliProviderForm.tsx`, `src/ai/catalog.ts`, `src/ai/providers/cli.ts`, `src/ai/planner.ts`, `src/ui/screens/SettingsScreen.tsx`, `electron/main.mjs` | Fixes blank `modelHint` routing, `{model}` arg interpolation, ANSI stripping, unkeyed cloud providers shadowing CLI, `requireVision` fallback, Windows `.cmd` spawning, and adds a **Test CLI** button. |
| **Obsidian + Orange Motion Logo** | `src/ui/brand/BrandMark.tsx`, `scripts/generate-icons.mjs`, `HomeScreen.tsx`, `ScreenChrome.tsx`, `EditorTopBar.tsx`, `electron-builder.json`, `electron/main.mjs`, `android/app/src/main/res/mipmap-*` | Glossy obsidian squircle + vibrant orange play/pause morphing glyph with funky motion trails blended into UI chrome and generated into Web, Windows `.ico`, Linux PNGs, and Android adaptive/round/splash icons. |
| **Android APK + Windows Layout** | `src/ui/editor/editor.css`, `src/ui/editor/dock.css`, `src/ui/editor/editorTopBar.css`, `src/ui/screens/EditorScreen.tsx`, `src/ui/screens/HomeScreen.css`, `index.html`, `capacitor.config.ts` | Collapses `.ed__body` grid tracks on `<= 960px` (eliminating the `312px` left-shift bug), adds mobile bottom dock + slide-up sheets, `100dvh` + safe-area insets, and lowers Windows `minWidth` to `900px`. |
