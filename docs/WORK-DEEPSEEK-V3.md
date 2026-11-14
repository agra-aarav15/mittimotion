# MittiMotion v3 — Unified Studio Overhaul Specification (DeepSeek Execution Plan)

## 0. Mission & Ground Rules

You are executing the **MittiMotion v3 Unified Studio Overhaul** in `F:\Projects\mittimotion`.
All backend engines (`src/core/`, `src/media/`, `src/export/`, `src/motion/`, `src/ai/`) are already real, tested, and passing (`801` tests across `44` suites). **Do NOT break any core schema, command, render, media, or AI engine contracts.**

### Why the Previous UI Rejected the Product Vision (4 Root Failures You Are Fixing)
1. **Wrong Visual World**: It previously swung between lifeless pure `#080808` black-and-white monochrome and cold generic `#45c8de` sci-fi cyan, while leaving fake hot-pink/sky-blue SVG gradients (`#ec4899`, `#38bdf8`) inside `Filmstrip.tsx` and dumping first-time users onto broken diagonal-hatch "missing media" sample clips (`A Week in Prayagraj`).
2. **7-Page Maze (`home`, `import`, `editor`, `motion`, `captions`, `export`, `settings`)**: Clicking Import, Export, Settings, Motion, or Captions kicked the user out of the editor onto separate full-page editorial screens, hiding the timeline and video monitor.
3. **4 Fragmented AI Surfaces**: `EditorTopBar` had 3 competing buttons (`Auto Edit`, `AutoCut`, `Vibe`) AND the Left Rail `AI` tab had 3 sub-tabs (`Vibe`, `Auto-Edit`, `Plan`). Users felt completely lost about which AI tool to use.
4. **Clunky Manual Editing UX**:
   - Dropping OS video/audio files onto the Video Monitor (`PreviewStage`) or `Timeline` did nothing (`Timeline` only accepted internal `application/mitti-media-id`, not `e.dataTransfer.files`).
   - Splitting (`S`) failed silently if no clip was selected; there was no Ripple Delete (`Shift+Delete`), no direct Split/Ripple/Duplicate action bar on the timeline, no `Ctrl+Wheel` zoom / `Fit to Window`, and 10 tiny left-rail tabs caused visual clutter.

### Non-Negotiable Engineering Rules
1. **Read before editing**: Always inspect target files before modifying them.
2. **Zero fake data or missing-media slates on launch**: Never auto-create `A Week in Prayagraj` with missing media bytes on first run. Never fabricate `MOCK_ASSETS` into the live store.
3. **Backward-compatible exports & props**: Keep `AppShellProps`, `HomeScreenProps`, `EditorScreenProps`, `FilmstripProps`, and `FrameStill` compatible with `src/ui/dev/preview.tsx` and all 44 existing Vitest suites.
4. **Environment note**: If `node_modules/.pnpm/@babel+core*` is ever incomplete for `vite` dev mode, run `pnpm install` once. Every task must pass `pnpm run typecheck`, `pnpm test`, and `pnpm run build`.

---

## Task 1 — "Mitti" Warm Tactile Cinema Design World & Purge Fake SVG Art

**Files to read first:**
- `src/design/tokens.css`
- `src/design/base.css`
- `src/design/surfaces.css`
- `src/ui/primitives/Filmstrip.tsx`
- `src/ui/primitives/primitives.css`
- `index.html`

### 1.1 Update `src/design/tokens.css` & `index.html` to Warm Basalt + Sunlit Terracotta ("Mitti")
*Mitti* means earth/clay. Replace the cold cyan (`#45c8de`) and clinical cold grey palette with a **Warm Dark Cinema Studio** palette inspired by physical darkrooms, basalt stone, and warm terracotta clay — tactile, calm, high-contrast, and **never** pure `#080808` monochrome:

- Update `<meta name="theme-color" content="#12100e" />` in `index.html`.
- In `src/design/tokens.css`, set the core color tokens to:
  ```css
  /* Warm Dark Cinema Surfaces (4-step elevation hierarchy) */
  --ink: #0f0e0d;
  --bg: #12100e;
  --bg-elev: #181614;
  --bg-raised: #201d1a;
  --bg-float: #292521;
  --bg-hover: rgba(245, 236, 224, 0.055);
  --bg-active: rgba(245, 236, 224, 0.095);

  --surface-0: #0f0e0d;
  --surface-1: #141210;
  --surface-2: #1b1816;
  --surface-3: #24201d;
  --surface-4: #2e2925;

  /* Warm Stone Hairlines */
  --line: rgba(245, 236, 224, 0.085);
  --line-faint: rgba(245, 236, 224, 0.045);
  --line-strong: rgba(245, 236, 224, 0.16);
  --line-focus: rgba(224, 122, 79, 0.65);

  /* Crisp Warm Ivory Typography */
  --fg: #f3ede4;
  --fg-muted: #a89f94;
  --fg-subtle: #736a60;
  --fg-disabled: #4d463f;

  /* Signature Accent: Sunlit Terracotta / Amber Clay */
  --accent: #e07a4f;
  --accent-hover: #eb8b62;
  --accent-ink: #170c06;
  --accent-soft: rgba(224, 122, 79, 0.14);
  --accent-line: rgba(224, 122, 79, 0.36);
  --ring: rgba(224, 122, 79, 0.55);

  /* Semantic Status & NLE Track Clip Palette (muted cinema tones, zero neon) */
  --success: #5fb384;
  --warning: #e0a44f;
  --danger: #df655b;

  --clip-video: #2f455c;
  --clip-video-line: #4d7094;
  --clip-audio: #294d40;
  --clip-audio-line: #48826d;
  --clip-title: #5c4328;
  --clip-title-line: #9c7244;
  --clip-motion: #4e354c;
  --clip-motion-line: #875c83;
  --clip-caption: #4a432b;
  --clip-caption-line: #877a4d;
  ```
- **Color-accurate video monitor rule**: Keep the actual `<canvas>` surround inside `.preview__viewport` (`src/ui/editor/editor.css` / `surfaces.css`) neutral `#0a0a0a` so video color grading is never tinted by warm chrome, while all surrounding studio panels use the warm basalt tokens.
- Keep `--grain-opacity` ultra-subtle (`0.018` max) so surfaces look crisp and modern, never dusty or muddy.

### 1.2 Purge Cartoon/Neon SVG Gradients from `src/ui/primitives/Filmstrip.tsx`
- Delete all neon/cartoonish SVG placeholder gradients (`#ec4899` pink, `#38bdf8` cyan, `#fbbf24` cartoon mountains/waves/sunsets) in `Filmstrip.tsx`.
- Behavior of `<Filmstrip>` and `<FrameStill>`:
  - When `thumbnailUrl` (or `src`) is provided: render crisp real frame repeats (`background-image` / `<img>` with subtle frame divider hairlines `rgba(255,255,255,0.08)`).
  - When `thumbnailUrl` is absent: render an **honest, clean cinema celluloid slate** using subtle warm-charcoal tonal steps (`#1e1b18` → `#27231f`), delicate film-frame tick marks at 1px hairlines, and clean geometric composition—zero fake landscapes, zero pink/blue gradients.
  - Preserve `FilmstripProps` (`seed`, `frames`, `height`, `thumbnailUrl`, `className`) and `FrameStill` export so `Timeline.tsx` and `src/ui/dev/preview.tsx` compile untouched.

---

## Task 2 — Two-Place Architecture: Studio Home Launcher + Single-Workspace Editor Modals

**Files to read first:**
- `src/ui/shell/AppShell.tsx`
- `src/ui/screens/HomeScreen.tsx` & `src/ui/screens/HomeScreen.css`
- `src/ui/screens/EditorScreen.tsx`
- `src/ui/screens/ExportScreen.tsx` & `src/ui/screens/SettingsScreen.tsx`

### 2.1 Fix First-Run Boot & Consolidate Navigation in `src/ui/shell/AppShell.tsx`
1. **Delete the broken sample auto-boot**:
   - In `AppShell.tsx` (~lines 122–126), remove the code that auto-creates `createSampleProject('A Week in Prayagraj')` on first launch!
   - Instead, on first run: if `loadAutosave()` (or `loadLatestAutosave()`) has a real saved project, load it; otherwise keep the clean empty `Untitled` project in the store and start cleanly on `home` (`#/` or `#/home`).
2. **Keep Legacy Hash Routes Working Inside the Studio (No More Jarring Full-Screen Detours)**:
   - Keep `export type AppScreen = 'home' | 'import' | 'editor' | 'motion' | 'captions' | 'export' | 'settings'` so types remain backward-compatible.
   - Primary screens are **`home`** and **`editor`**.
   - When inside `EditorScreen`, clicking **Export**, **Settings**, **Import**, **Motion**, or **Captions** **stays inside `EditorScreen`** (opening the in-editor `ExportModal`, `SettingsModal`, native file picker, or focusing the `Motion` / `Text` dock panel!).
   - Extend `EditorIntent` in `src/ui/screens/EditorScreen.tsx` to support:
     `'ai-director' | 'auto-edit' | 'autocut' | 'vibe' | 'export' | 'settings' | 'captions' | 'motion' | 'import'`
      plus an optional `initialPrompt?: string` payload so Home's AI prompt box can launch straight into `EditorScreen` and trigger `AiDirectorPanel`!
   - If a user or native menu navigates directly to `#/export` or `#/settings` while a project is open, route cleanly to `editor` with `pendingIntent` set to `'export'` or `'settings'` (keep standalone `ExportScreen`/`SettingsScreen` components intact in `src/ui/screens/` or reuse their inner panels inside the modals so zero code is duplicated).

### 2.2 Redesign `src/ui/screens/HomeScreen.tsx` & `HomeScreen.css` — Clean Prompt + Drop-Footage Studio Launcher
Replace the overwhelming 889-line wall of 12 text-heavy `STARTER_TEMPLATES` cards and filter chips with a calm, focused, unmistakable **Studio Launcher** (~280–360 lines max):

1. **Top Minimal Header Bar**:
   - Brand mark + **MittiMotion** wordmark + subtle runtime pill (`platformLabel`, e.g., `Local-first · Desktop` or `Local-first · Browser mode`).
   - Right actions: `Open .mitti.json` button (`onOpenProjectFile`), `AI Keys & Settings` button (opens `SettingsModal` right on Home or via `onNavigate('settings')`), and `Ctrl+K` command pill.
2. **Hero Creation Stage (Two-Column or Unified Studio Card, max-width `1080px`)**:
   - **Primary Drop & Import Zone**:
     - Interactive drag-and-drop target accepting OS video, audio, and image files (`onDragOver`, `onDrop` → calls `importRawFiles` from `@/ui/media/pickAndImport`), plus a primary CTA button **`Import footage & edit`** (`pickAndImportMedia`) and secondary **`Start blank project`**.
     - **Aspect Ratio Segmented Selector** right inside the card: `16:9 Landscape`, `9:16 Vertical`, `1:1 Square`, `4:5 Portrait` (defaults to `16:9` or auto-matches first imported video's orientation if vertical `height > width`!).
   - **Optional "Direct with AI" Prompt Input right inside the Hero Card**:
     - Single clean input/textarea: *"Optional: Tell AI how to cut it (e.g., Punchy 30s vertical reel, cut silences, warm film grade, bold captions)..."*
     - Quick suggestion pills below input (clicking fills prompt):
       - `30s Viral Reel · Beat Sync`
       - `Clean Talking-Head · Cut Silences`
       - `Warm Travel Montage`
     - When the user drops/picks files (or clicks **`Create with AI`** / **`Start Project`**):
       1. Creates a fresh project in library with the chosen (or auto-detected) aspect ratio (`createProjectInLibrary`).
       2. Adds imported media (`addMedia`) and places imported video/image clips sequentially onto Track V1 (`addMediaClip`) so the timeline & monitor immediately show real playable footage!
       3. Navigates to `editor` (`#editor`), and if an AI prompt was entered, passes `{ kind: 'ai-director', prompt }` via `pendingIntent` so `AiDirectorPanel` opens and immediately plans/runs the edit!
3. **Recent Projects Section (Below Hero)**:
   - If `listProjects()` has saved projects: clean 3-column responsive grid showing real `<ProjectCardThumbnail>` (compositor frame preview when clips exist, or clean aspect frame outline when empty), project title, aspect badge, duration, clip count, relative updated time, click to Open, and a subtle Delete (`IconTrash` with confirmation or undoable toast) button.
   - When `listProjects()` is empty (and not mounted standalone in `preview.tsx` mock mode): show a calm, single-line empty state (*"Your saved projects will appear here — everything stays local on your device."*) instead of fake `MOCK_PROJECTS`.

### 2.3 In-Editor `ExportModal` and `SettingsModal` (`src/ui/editor/ExportModal.tsx` & `src/ui/editor/SettingsModal.tsx`)
- Create `src/ui/editor/ExportModal.tsx` using `<Dialog>` (wide/comfortable modal sheet, `max-width: 760px`) or embedding `ExportScreen`'s real preset selector (`EXPORT_PRESETS`), resolution/fps/bitrate summary, live render progress bar, cancel button, and file save/download trigger (`runExport` / platform save) **without leaving `EditorScreen`**. Pause playback automatically when export starts.
- Create `src/ui/editor/SettingsModal.tsx` using `<Dialog>` (`max-width: 780px`) exposing AI provider configuration (1-Click Free Models, OpenRouter, Gemini, OpenAI, Anthropic, Groq, Ollama/Local HTTP, and Desktop CLI Provider `CliProviderForm`) + editor preferences right over the workspace. When closed, emit/refresh AI readiness so `AiDirectorPanel` updates immediately without reloading!

---

## Task 3 — Unified `AI Director` Co-Pilot (Replacing the 4 Confusing AI Surfaces)

**Files to read first:**
- `src/ui/editor/EditorTopBar.tsx`
- `src/ui/editor/EditorLeftPanel.tsx`
- `src/ui/editor/EditorRail.tsx`
- `src/ui/editor/panels/AgentPanel.tsx`
- `src/ui/editor/panels/AutoEditPanel.tsx`
- `src/ui/editor/panels/VibePanel.tsx`
- `src/ui/editor/AutoCutModal.tsx`
- `src/ui/editor/AutoEditModal.tsx`
- `src/ai/react.ts`, `src/ai/masterEdit.ts`, `src/ai/autocut/index.ts`, `src/core/vibe.ts`

### 3.1 Simplify `EditorTopBar.tsx`
Remove the 3 competing AI buttons (`Auto Edit`, `AutoCut`, `Vibe`) from `EditorTopBar.tsx`.
Clean, unmistakable Top Bar layout:
- **Left**: Home button (`IconChevronLeft` / brand mark) · Editable Project Title inline input (renames via `setProjectName` on blur/Enter) · Aspect pill (`16:9` / `9:16` / `1:1` / `4:5` quick switcher menu calling `setProjectSettings`) · Dirty/Saved dot.
- **Center**: Undo (`Ctrl+Z`) · Redo (`Ctrl+Y`) · Command Search pill (`Ctrl+K`).
- **Right**:
  1. **`+ Import`** button (`secondary` / `ghost`, calls `pickAndImportMedia` and adds to bin/timeline).
  2. **`AI Director`** button (warm terracotta subtle accent button with `IconWand`, toggles/focuses the `ai` panel in the Left Dock, shortcut `Ctrl+J`).
  3. **Settings** icon button (`IconSettings` / `IconKey`, opens `SettingsModal`).
  4. **`Export`** primary button (`variant="primary"`, opens `ExportModal`).

### 3.2 Build `src/ui/editor/panels/AiDirectorPanel.tsx` (One Unified AI Brain)
Create `src/ui/editor/panels/AiDirectorPanel.tsx` (+ `AiDirectorPanel.css`) replacing the fragmented 3-subtab `ai` drawer in `EditorLeftPanel.tsx`:

1. **Compact Engine Readiness Header**:
   - Calls `loadAiReadiness()`.
   - When an LLM/CLI provider is enabled: shows green dot + `"AI Model Ready · <provider/model>"` + subtle `Gear` link to open `SettingsModal`.
   - When no API key is configured: shows warm amber dot + `"Offline Film Grammar Active"` + **`Connect Free AI`** button (opens `SettingsModal`), explaining in 1 short sentence: *"Instant cuts, silence removal & looks work offline right now; connect a free model for custom chat instructions."*
2. **3 Clear Mode Tabs (`Direct` | `Viral Clips` | `Styles & Vibes`)**:
   - **Tab 1: `Direct` (Default — Prompt + 1-Click Actions)**:
     - **Prompt Composer**: `<TextArea>` (*"Describe your edit — e.g. Make a 30s punchy reel, cut dead air, add warm film grade..."*) + **`Generate Edit`** primary button.
       - **Smart Hybrid Execution**:
         - If `readiness.canPlan` is `true`: runs `usePlanRunner().run({ project, prompt, mode: 'auto-edit' })` and presents the structured `EditPlan` preview card (`summary`, human-readable operation badges, **`Apply Edit`** button, **`Discard`** button).
         - If `readiness.canPlan` is `false` (no API key yet!): **do NOT dead-end the user with an error toast!** Instead, intelligently match their prompt locally using `matchVibe(prompt)` + duration parsing (`15s` / `30s` / `60s` / `90s`) + `runMasterAutoEdit` / `planVibe` when media exists, generate a real local `EditPlan` preview, and note honestly: *"Built offline with local Film Grammar (connect an AI model in Settings for open-ended LLM planning)."*
     - **1-Click Smart Actions Grid** (works 100% offline or with AI, disabled cleanly with helpful hint only if project has 0 media clips):
       1. **`Auto-Assemble Cut`**: Runs `runMasterAutoEdit(project, { styleId: 'viral-beat-sync' })` (if timeline is empty but media bin has videos, builds the whole rough cut automatically!).
       2. **`Tighten Silences`**: Uses real audio peak silence detection / `runAutoCut` tightening on timeline clips to trim dead air as one undoable `EditPlan` / `applyOps` batch!
       3. **`Auto Captions`**: Runs speech-to-text transcription (`createTranscriber`) or switches to Text -> Captions cue editor if speech provider needs setup.
       4. **`Beat-Sync Markers`**: Detects beats on the active audio/video track (`detectBeats` / audio peaks) and writes timeline beat markers via `setMarkers` + snaps cuts.
     - **Last Applied Banner**: After applying any AI plan, show a compact confirmation strip with **`Undo AI Edit`** (`useEditorStore.getState().undo()`) so users feel 100% safe experimenting.
   - **Tab 2: `Viral Clips` (Long Video → Ranked Shorts / AutoCut)**:
     - Gives users immediate access to the `AutoCut` long-form analyzer: target clip duration (`30s`, `60s`, `90s`), tightness (`Tight`, `Natural`), **`Find Best Clips`** button (or **`Open Full AutoCut Studio`** launching `AutoCutModal` for wide multi-short comparison when desired).
   - **Tab 3: `Styles & Vibes` (Visual Pacing + Color Looks)**:
     - Combines `MASTER_STYLES` presets (`Viral Beat-Sync`, `Cinematic Story`, `Clean Creator Vlog`, etc.) and live Canvas-graded `<VibeSwatch>` tiles (`VIBES` from `src/core/catalog/vibes.ts`) with an Intensity selector (`50%`, `75%`, `100%`) and 1-click **`Apply`**!

---

## Task 4 — Effortless Manual Editing UX (Timeline, Drag-Drop Anywhere, Streamlined 6-Tool Dock)

**Files to read first:**
- `src/core/store.ts`
- `src/ui/editor/Timeline.tsx` & `src/ui/editor/timeline.css`
- `src/ui/editor/PreviewStage.tsx` & `src/ui/editor/PreviewCanvas.tsx`
- `src/ui/editor/useEditorShortcuts.ts`
- `src/ui/editor/EditorRail.tsx` & `src/ui/editor/EditorLeftPanel.tsx`

### 4.1 Store Helpers for Instant NLE Editing (`src/core/store.ts`)
Add two clean, fully tested, single-undo-step actions to `EditorState` in `src/core/store.ts` (built atop existing `splitClip` / `applyOps` so `schema.ts` needs zero changes):
1. **`splitAtPlayhead(): string[]`**:
   - Reads `playback.time`.
   - Target clips: if `selection.clipIds.length > 0`, filter selected clips on unlocked tracks where `clip.start + MIN_CLIP_DURATION <= time && time <= clip.start + clip.duration - MIN_CLIP_DURATION`.
   - **Fallback when nothing selected (or selection doesn't span playhead)**: find the topmost unlocked clip across `project.tracks` spanning `playback.time` (`clip.start + MIN_CLIP_DURATION <= time && time <= clip.start + clip.duration - MIN_CLIP_DURATION`).
   - Splits target clip(s) in one undoable transaction (`applyOps('Split at playhead', ops)`), selects the newly created right-hand clip(s), and returns their new clip IDs (`[]` if playhead isn't inside any splittable clip).
2. **`rippleDeleteSelection(): number`** (and **`rippleDeleteClip(clipId: string): boolean`**):
   - For each clip to delete (on unlocked tracks): computes its `[start, start + duration]` span, removes the clip (`{ op: 'remove_clip', clipId }`), and shifts every subsequent clip on that same track (`c.start >= deletedEnd - EPSILON`) left by the cumulative deleted duration on that track (`{ op: 'move_clip', clipId: c.id, start: Math.max(0, roundTime(c.start - shift)) }`), sorted in ascending `start` order so `move_clip` never collides!
   - Executes as **one atomic `applyOps('Ripple delete', ops)`** step, clears selection, and returns count of deleted clips.

### 4.2 Drag-and-Drop OS Files Directly onto `PreviewStage` AND `Timeline`
1. **`PreviewStage.tsx`**:
   - When project has **0 clips**, display a clean, inviting interactive **Empty Monitor Drop Card** overlaid on the stage center (pointer-events enabled only on the empty overlay):
     - Icon + *"Drop video, audio, or images here"* + **`Import Media`** button + **`Open AI Director`** button.
   - Support dragging native OS files (`e.dataTransfer.types.includes('Files')`) onto `PreviewStage` at any time: show a crisp warm-terracotta dashed drop border (`is-dragover`), import via `importRawFiles(Array.from(e.dataTransfer.files))`, call `addMedia(imported)`, and insert each imported asset sequentially onto the matching track (`addMediaClip`) starting at `playback.time` (or `0` if timeline was empty), seeking to the start of the first inserted clip!
2. **`Timeline.tsx`**:
   - Upgrade track lane `onDragOver` / `onDrop` so it handles **BOTH**:
     - Internal media bin drags (`application/mitti-media-id`) — existing behavior.
     - **Native OS file drags** (`e.dataTransfer.files.length > 0`) — imports via `importRawFiles`, adds to `project.media`, and places clips sequentially starting at the exact drop timestamp (`timeFromClientX`) on the target track (or default track for each asset's `kind`: video/image → video track, audio → audio track)!

### 4.3 Timeline Action Bar, Scrubbing, Wheel Zoom & Shortcuts (`Timeline.tsx`, `timeline.css`, `useEditorShortcuts.ts`)
1. **Direct Timeline Action Toolbar (`Timeline.tsx`)**:
   Make the timeline header bar feel like a crisp, responsive pro editor (Resolve / CapCut Desktop):
   - **Left cluster**:
     - Tool toggle: `Select (V)` | `Razor (C)`
     - Instant action buttons (with tooltips & shortcut hints):
       - **`Split`** (`IconScissors`, calls `splitAtPlayhead()`, enabled whenever any clip spans `playhead`!) — `S`
       - **`Delete`** (`IconTrash`, calls `deleteSelection()`, enabled when selection non-empty) — `Del`
       - **`Ripple Delete`** (shifts later clips left, calls `rippleDeleteSelection()`, enabled when selection non-empty) — `Shift+Del`
       - **`Duplicate`** (`IconDuplicate`, duplicates selected clip immediately after itself) — `Ctrl+D`
   - **Center cluster**:
     - `+ Video Track` / `+ Audio Track` compact buttons.
   - **Right cluster**:
     - Magnetic `Snap (N)` toggle (`is-active` warm accent state).
     - Zoom `-` · Zoom slider · Zoom `+` · **`Fit`** button (`Fit timeline to window`, `Shift+Z` — computes `zoom = clamp((viewportWidth - 80) / Math.max(5, duration), MIN_ZOOM, MAX_ZOOM)` and sets `scroll = 0`).
2. **Smooth Wheel & Scrubbing Ergonomics (`Timeline.tsx`)**:
   - `Ctrl + Wheel` (or `Meta + Wheel`): zooms in/out smoothly anchored at cursor time!
   - Horizontal wheel (`deltaX`) or `Shift + Wheel`: scrolls timeline horizontally.
   - Clicking empty space in any track lane seeks `playhead` to that exact timestamp (`seek(timeFromClientX)`) and clears clip selection (unless Shift/Ctrl held).
   - During clip drag or edge trim: show a crisp floating timecode pill (`00:04.12` or `Duration: 03.2s`) and a vertical 1px `--accent` snap guide line when magnetic snap engages!
3. **Keyboard Shortcuts (`useEditorShortcuts.ts`)**:
   - `S` or `Ctrl+B` / `Cmd+B`: calls `state.splitAtPlayhead()` (works with or without a selected clip!).
   - `Shift+Delete` or `Shift+Backspace`: calls `state.rippleDeleteSelection()`.
   - `Ctrl+D` / `Cmd+D`: duplicates selected clip (`state.duplicateClip(id)`).
   - `Ctrl+J` / `Cmd+J`: toggles `AI Director` panel (`options.onToggleAiDirector?.()`).
   - `Shift+Z`: fits timeline zoom to project duration (`options.onFitTimeline?.()`).
   - `J` / `K` / `L` standard NLE transport: `K` pauses, `L` plays, `J` steps back / rewinds (`stepFrame(-5)` or seeks back).

### 4.4 Consolidate Left Dock from 10 Cramped Tabs → 6 Crisp Creative Workspaces (`EditorRail.tsx` & `EditorLeftPanel.tsx`)
Reduce cognitive overload in `EditorRail` + `EditorLeftPanel` by grouping the 10 scattered panels into **6 unmistakable primary rail items** (while keeping sub-pills inside grouped drawers so 100% of existing catalog panels remain accessible!):
1. **`media`** (`Media`) — `MediaPanel` (with `+` quick-insert button on every asset card in addition to drag-and-drop & double-click to insert at playhead).
2. **`ai`** (`AI Director`) — Unified `AiDirectorPanel` (`Direct` | `Viral Clips` | `Styles & Vibes`).
3. **`audio`** (`Audio`) — `AudioPanel`.
4. **`text`** (`Text`) — Segmented switcher at top of drawer: **`Titles`** (`CatalogTitles`) | **`Captions`** (`CaptionsPanel` with Auto-Transcribe + cue editor + style presets).
5. **`effects`** (`Effects`) — Segmented switcher at top of drawer: **`Effects`** (`CatalogEffects`) | **`Transitions`** (`TransitionsPanel`) | **`Color Looks`** (`CatalogLooks`).
6. **`motion`** (`Motion`) — Segmented switcher at top of drawer: **`Motion Templates`** (`MotionPanel`) | **`Shapes & Elements`** (`CatalogElements`) | **`Split Layouts`** (`CatalogLayouts`).

*(Backward-compatibility note: In `EditorLeftPanel.tsx`, accept legacy `EditorPanelId` values like `'titles' | 'captions' | 'transitions' | 'elements' | 'split'` or map them automatically to `'text'` / `'effects'` / `'motion'` with the matching inner subtab selected so `CommandPalette`, `EditorIntent`, and any external caller work seamlessly!)*

---

## Task 5 — Comprehensive Tests & Visual Browser Verification

### 5.1 New Unit & Store Tests (Vitest)
Create `src/core/__tests__/nleErgonomics.test.ts`:
1. **`splitAtPlayhead`**:
   - Splits selected clip when playhead is strictly inside `[start + MIN_CLIP_DURATION, end - MIN_CLIP_DURATION]`.
   - Splits topmost unlocked clip under playhead when **no clip is selected** (`selection.clipIds === []`).
   - Skips locked tracks and falls through to unlocked track below.
   - Returns `[]` and records no history entry when playhead is outside all clips or too close to clip edge.
   - Single `undo()` restores the unsplit clip identically.
2. **`rippleDeleteSelection` / `rippleDeleteClip`**:
   - Deleting a middle clip (`[2s, 5s]`) on V1 shifts later clips on V1 (`[5s, 9s]`, `[10s, 12s]`) left by `3s` (`[2s, 6s]`, `[7s, 9s]`) while leaving clips before `2s` and clips on other tracks (`A1`, `V2`) untouched!
   - Multi-clip ripple delete on the same track accumulates gap shifts accurately without clip collisions.
   - Locked tracks ignore ripple delete.
   - Single `undo()` restores both the deleted clip(s) and original positions of all shifted clips in 1 step.

Create `src/ui/editor/__tests__/aiDirectorFallback.test.ts` (or pure helper test):
- Verifies the offline fallback planner helper used by `AiDirectorPanel` when no LLM key is configured: given a project with video media and a user prompt like `"30s energetic reel"`, returns a valid `EditPlan` (`parseEditPlan(plan).success === true`) using local `matchVibe` / `runMasterAutoEdit` / `planVibe` without throwing or requiring network access.

### 5.2 Verification Gate (Must Pass 100% Clean)
Run all three commands and fix any issue until exit code is `0`:
1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run build`

### 5.3 Headless Visual Verification (Playwright / Preview)
Start `pnpm run preview --port 4173 --host 127.0.0.1` (after `pnpm run build`), capture screenshots of `#/home` and `#/editor` (including `AI Director` open, `ExportModal` open, and clips on timeline), and verify:
- Warm basalt + terracotta studio aesthetic renders cleanly (zero `#080808` stark monochrome, zero `#45c8de` cold cyan, zero `#ec4899` pink filmstrip gradients).
- First launch on `#/home` shows the clean Prompt + Drop-Footage Studio Launcher with zero broken missing-media slates.
- `#/editor` shows the 6-item Left Rail, unified `AI Director` top button & panel, crisp timeline action bar (`Split`, `Delete`, `Ripple`, `Duplicate`, `Fit`), and in-context `ExportModal` / `SettingsModal` without leaving the Studio.
