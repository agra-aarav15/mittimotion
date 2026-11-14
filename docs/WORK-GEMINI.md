# Gemini 3.8 Plus Execution Spec — MittiMotion v2 UI, Shell, Editor & Unslop Polish

## Role & Strict Scope Rules

You are **Gemini 3.8 Plus**, owning **Design System Polish (`unslop`), AppShell Global Routing/Palette/Native Menu Wiring, Editor Workspace Layout (10-Tool Rail + 6-Tab Inspector + Quality Scaling), Timeline Precision & Real Waveforms/Keyframes, and Honest Visuals** for MittiMotion v2 (`F:\Projects\mittimotion`).

**DeepSeek** is working concurrently on Build/Packaging, Electron Security, Platform Bridges, Core Persistence, Media Lifecycle, and Unit Tests. To guarantee **zero merge conflicts** and **zero TypeScript regressions**:

### Exclusive Write Scope (ONLY edit/create files inside this list)
- `src/design/tokens.css` (ONLY layout dimensions like `--inspector-w`, `--rail-w`, `--panel-w` — keep the palette/radii/type scale intact)
- `src/design/base.css`
- `src/design/surfaces.css`
- `src/ui/shell/**` (`AppShell.tsx`, `ScreenChrome.tsx`, `shell.css`)
- `src/ui/screens/**` (`HomeScreen.tsx`, `HomeScreen.css`, `EditorScreen.tsx`, `ImportScreen.tsx`, `MotionScreen.tsx`, `CaptionsScreen.tsx`, `ExportScreen.tsx`, `SettingsScreen.tsx`)
- `src/ui/editor/**` (`EditorRail.tsx`, `EditorLeftPanel.tsx`, `EditorTopBar.tsx`, `Inspector.tsx`, `Inspector.css`, `PreviewStage.tsx`, `Timeline.tsx`, `CommandPalette.tsx`, `AutoCutModal.tsx`, `AutoEditModal.tsx`, `editor.css`, `panels/**`)
- `src/ui/primitives/**` (only if needed for clean `<kbd>` / tab styling)

### Forbidden Files (DO NOT TOUCH — owned by DeepSeek)
- `vite.config.ts`, `package.json`, `.gitignore`
- `electron/**`
- `src/platform/**`
- `src/core/**`
- `src/media/**`
- `src/export/**`
- `src/ai/**`
- `src/ui/mock.ts`
- `tests/**` (unless running existing `pnpm test` to verify nothing broke — do not edit DeepSeek's test files)

### Design & Engineering Rules (`docs/BUILD.md` + `unslop`)
1. **Aesthetic Direction**: *"Rounded Cinematic Pro-Tool"* — neutral graphite ramp (`--surface-1: #0b0b0c` → `--surface-4: #232328`), crisp `--edge` hairlines, neutral elevation (`--shadow-1/2/3`), single instrument cyan accent (`--accent: #45c8de`), and warm `--frost: #f2f0ea` (`--frost-ink: #0b0b0c`) for primary CTAs.
2. **Banned Aesthetics**:
   - **Zero purple/violet/indigo/magenta** anywhere (specifically eliminate `#d946ef` in `src/ui/editor/panels/VibePanel.tsx`!).
   - **Zero emoji**, zero neon outer glows, zero hue-crossing gradients, zero gradient text.
   - **Zero ALL-CAPS shouted micro-labels**: convert wide-tracked `text-transform: uppercase` `.t-eyebrow` and shouted UI headers/tabs (`VIDEO`, `COLOR`, `SPEED`, `ANIM`, `AUDIO`, `MASK`) to clean **sentence case** (`Video`, `Color`, `Speed`, `Anim`, `Audio`, `Mask`) with `font-weight: 500`, `12px`, normal tracking (`0` or `-0.01em`). Exception: genuine technical abbreviations (`FPS`, `MP4`, `LUT`, `AI`, `SRT`, `VTT`, `dB`, `Hz`, `px`) stay capitalized naturally.
   - **Zero fake data or dead buttons**: no fake random waveforms on real clips, no hardcoded `[0.18, 0.46, 0.78]` keyframe dots, no fake `<TextInput readOnly>` pretending to display a keyboard shortcut, and zero dead `Ctrl+K` / `Settings` buttons on any screen.
3. **Strict TypeScript**: no `any`, no `@ts-ignore`. Because DeepSeek may run before or after you, interact with DeepSeek's optional additions safely (e.g., optional chaining / structural typing for `clip.peaks`, `clip.keyframeFractions`, `platform.setDirty?.(...)`, `platform.onMenuAction?.(...)`) so `pnpm exec tsc --noEmit` exits `0` both standalone and combined!

---

## Task 1 — Global Shell, Navigation Chrome, Universal `Ctrl+K` & Native Menu Wiring

Read `src/ui/shell/AppShell.tsx`, `src/ui/shell/ScreenChrome.tsx`, `src/ui/shell/shell.css`, and `src/design/surfaces.css` before editing.

### 1.1 Fix dead `Ctrl+K` Command Palette & dead `Settings` buttons across all 7 screens
1. Currently `ScreenChrome.tsx` renders a `Ctrl K` button in the top bar of `Home`, `Import`, `Motion`, `Captions`, `Export`, and `Settings`, **without passing `onCommandPalette`**, so clicking `Ctrl K` or pressing `Ctrl+K`/`Cmd+K` outside `EditorScreen` does nothing!
2. Lift global `<CommandPalette>` state (`paletteOpen`, `setPaletteOpen`) + a global `window` `keydown` listener for `(e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'` into `ShellRoutes` inside `src/ui/shell/AppShell.tsx` (preventing duplicate listeners in `EditorScreen.tsx` when mounted inside `AppShell` — e.g., if `onCommandPalette` prop is provided to `EditorScreen`, delegate to it, and keep `EditorScreen`'s local palette only as standalone-mount fallback when `onCommandPalette` is omitted!).
3. Build a rich global command list in `AppShell.tsx` combining navigation (`Go to Projects / Home`, `Go to Import`, `Go to Editor`, `Go to Motion Studio`, `Go to Captions`, `Go to Export`, `Open Settings`), project actions (`Save project`, `Open .mitti.json project file`, `New 16:9 Landscape project`, `New 9:16 Vertical project`), and editor actions (`Play / Pause`, `Split at playhead`, `Undo`, `Redo`, `Open Auto Edit`, `Open AutoCut`, `Apply Vibe`) that route to `'editor'` when invoked.
4. Pass `onCommandPalette={() => setPaletteOpen(true)}` to **every screen** (`HomeScreen`, `ImportScreen`, `EditorScreen`, `MotionScreen`, `CaptionsScreen`, `ExportScreen`, `SettingsScreen`) and wire `onCommandPalette` through `ScreenChrome` inside each screen that uses `ScreenChrome`.
5. Pass `onOpenSettings={() => navigate('settings')}` to `ImportScreen`, `MotionScreen`, and `CaptionsScreen` (and accept/forward `onOpenSettings` in their props to `ScreenChrome`), fixing the dead Settings gear button on those 3 screens!

### 1.2 Honest platform label + Electron `dirty` indicator + Native Menu Actions (`AppShell.tsx`)
1. Replace the hardcoded `platformLabel="local-first · web preview"` on `HomeScreen` in `AppShell.tsx`:
   - Import `platform, currentShell` from `@/platform`.
   - Compute an honest runtime label:
     - When `currentShell() === 'electron'`: e.g. `` `Local-first · ${platform.info.os === 'windows' ? 'Windows' : platform.info.os === 'linux' ? 'Linux' : 'Desktop'} app` ``
     - When `currentShell() === 'capacitor'`: `'Local-first · Android'`
     - Otherwise: `'Local-first · Browser mode'`
2. Sync `useEditorStore((s) => s.dirty)` to `platform.setDirty?.(dirty)` inside a `useEffect` in `AppShell.tsx` so the native Electron window titlebar / close guard reflects unsaved edits.
3. Subscribe to native Electron menu actions via `useEffect`:
   ```ts
   useEffect(() => {
     if (typeof platform.onMenuAction !== 'function') return;
     return platform.onMenuAction((action) => {
       // Handle actions emitted by electron/main.mjs menu items!
     });
   }, [...]);
   ```
   Inspect the action strings or support standard menu action names (`'file:new'`, `'new-project'`, `'file:open'`, `'open-project'`, `'file:import'`, `'import-media'`, `'file:save'`, `'save-project'`, `'file:export'`, `'export'`, `'edit:undo'`, `'undo'`, `'edit:redo'`, `'redo'`, `'app:settings'`, `'settings'` — check `electron/main.mjs` with the `read` tool to match the exact strings emitted on `'app:menu'`!).

### 1.3 Fix Top-Bar Screen Navigation Pill Geometry (`shell.css` & `surfaces.css`)
- In `src/ui/shell/shell.css` and `src/design/surfaces.css`:
  - `.mm-screennav` currently stretches to `height: 100%` (`56px` tall!) and shows **two** simultaneous active indicators (both an `.is-active::after` bottom underline AND a cyan pill background).
  - Constrain `.mm-screennav` to a crisp `36px` tall pill track (`align-self: center; height: 36px; padding: 3px; border-radius: var(--r-md); background: var(--surface-2); border: 1px solid var(--edge);`) with `30px` tall inner items (`padding: 0 12px; border-radius: var(--r-sm); font-size: 13px; font-weight: 500;`).
  - Use **one** clean active state: `.is-active` gets `background: var(--surface-4); color: var(--ink-1); box-shadow: var(--shadow-1);` and remove any competing `::after` underline bar.

---

## Task 2 — Editor Workspace Layout: 10-Tool Vertical Rail, 6-Tab Inspector & Real Monitor Quality

Read `src/ui/editor/EditorLeftPanel.tsx`, `src/ui/editor/Inspector.tsx`, `src/ui/editor/Inspector.css`, `src/ui/editor/EditorTopBar.tsx`, `src/ui/editor/PreviewStage.tsx`, `src/ui/screens/EditorScreen.tsx`, `src/ui/editor/editor.css`, and `src/design/tokens.css` before editing.

### 2.1 Unclip all 10 Left-Panel Workspaces with a Dedicated Vertical `EditorRail`
Currently `EditorLeftPanel.tsx` crams 10 horizontal buttons (`Media`, `Audio`, `Titles`, `Trans.`, `Effects`, `Elements`, `Split`, `Captions`, `Motion`, `AI`) into a `320px` horizontal strip (`overflow-x: auto`), cutting off tools after `Effects`!
1. Create `src/ui/editor/EditorRail.tsx`:
   - Render a sleek `64px`-wide vertical dock along the far-left edge of the editor workspace containing all 10 workspaces (`media`, `audio`, `titles`, `transitions`, `effects`, `elements`, `split`, `captions`, `motion`, `ai`) with crisp `18px` Lucide/custom stroke icons + `11px` sentence-case labels (`Media`, `Audio`, `Titles`, `Transit.`, `Effects`, `Elements`, `Split`, `Captions`, `Motion`, `AI`).
   - Clicking the **already-active** rail item toggles collapsing/expanding the `312px` drawer (`drawerOpen` boolean in `EditorScreen.tsx`, default `true`), giving users instant extra horizontal space for the Program Monitor on smaller 1366×768 laptops!
2. Update `EditorLeftPanel.tsx` & `editor.css`:
   - Remove the cramped 10-tab horizontal strip from inside `EditorLeftPanel.tsx`; instead give `EditorLeftPanel` a clean `40px` drawer header showing the active panel's sentence-case title + a subtle collapse chevron button.
   - Update `.ed-workspace` grid in `editor.css` so it cleanly accommodates `[64px rail] [312px drawer when open] [1fr PreviewStage] [320px Inspector]`, collapsing cleanly when `drawerOpen === false`.

### 2.2 Unclip all 6 Inspector Tabs (`Inspector.tsx`, `Inspector.css`, `tokens.css`)
Currently `--inspector-w` is `296px` and `Inspector.tsx` renders 6 uppercase tabs (`VIDEO`, `COLOR`, `SPEED`, `ANIM`, `AUDIO`, `MASK`) where the 6th tab clips to `MAS`!
1. In `src/design/tokens.css`, set `--inspector-w: 320px;` (or `324px`).
2. In `Inspector.tsx` and `Inspector.css`:
   - Change the 6 tab labels to **sentence case**: `Video`, `Color`, `Speed`, `Anim`, `Audio`, `Mask`.
   - Lay out the tab bar as `display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 2px; padding: 3px;` with `font-size: 12px; font-weight: 500; letter-spacing: -0.01em; text-transform: none; padding: 6px 2px; text-align: center; white-space: nowrap;`.
   - Verify mathematically: `(320px - 24px padding - 10px gaps) / 6 = 47.6px` per tab — every 4–5 char word (`Video`, `Color`, `Speed`, `Anim`, `Audio`, `Mask`) fits in ~`34px` with zero clipping and zero horizontal scrollbar!
   - Also convert any shouted ALL-CAPS section headers inside `Inspector.tsx` to clean sentence case.

### 2.3 Wire Preview Quality Selector & Remove Monitor Clutter (`EditorScreen.tsx` & `PreviewStage.tsx`)
1. In `EditorScreen.tsx` & `PreviewStage.tsx`:
   - `quality` state (`'Full' | 'Half' | 'Quarter'`) is currently cosmetic — `PreviewStage` always renders at `1.0x` project resolution (`storeProject.settings.width` × `height`).
   - Compute `qualityScale = quality === 'Quarter' ? 0.25 : quality === 'Half' ? 0.5 : 1` and scale the render canvas backing dimensions (`Math.max(160, Math.round(projectWidth * qualityScale))`, `Math.max(90, Math.round(projectHeight * qualityScale))`) while keeping CSS display aspect/size identical! Real 4K projects on laptops will immediately get genuine `4x`–`16x` faster preview compositing in Half/Quarter mode.
2. In `PreviewStage.tsx`:
   - Remove the duplicate static `{quality}` label in the top-left header if `quality` already appears as the interactive selector in the transport bar (keep the header clean: aspect ratio + resolution + safe-guides toggle).
   - Remove the CSS `.grain` overlay div sitting over the live `<canvas>` in `PreviewStage` so users see true, accurate color-grading pixels rather than artificial noise over their video.

### 2.4 Consolidate Overlapping AI Entry Points (`EditorTopBar.tsx`)
Currently `EditorTopBar.tsx` crowds the top bar with multiple competing AI buttons (`Vibe`, `AutoCut`, `Auto Edit`) alongside the left rail's `AI` workspace.
- Keep one clear primary AI menu or compact split control (`AI Cut` / `Auto Edit` + `AutoCut` + quick `Vibe` trigger or clean compact 2-item group) in `EditorTopBar.tsx` so the top bar breathes cleanly alongside project title, dirty indicator, Undo/Redo, Save, and primary `Export` `--frost` CTA. Ensure `AutoEditModal` and `AutoCutModal` remain 1-click accessible and both are also listed in `CommandPalette`.

---

## Task 3 — Timeline Precision: Auto-Fit Zoom, Full-Width Ruler, Real Waveforms & Real Keyframes

Read `src/ui/editor/Timeline.tsx` and `src/ui/screens/EditorScreen.tsx` carefully before editing.

### 3.1 Smart Auto-Fit Zoom + `8..240 px/s` Range + `Fit` Button
1. Currently `EditorScreen.tsx` hardcodes `const [zoom, setZoom] = useState(14);`, compressing an 18-second edit into a tiny `252px` sliver on the left of a `1440px` timeline!
2. Measure the timeline scroll viewport width (`ResizeObserver` on `.edtl__scroll`) and:
   - Auto-fit zoom on initial project load (and whenever `project.id` changes, or when the user clicks a new **`Fit`** button next to the zoom slider):
     - Target `~78%` of available track lane width: `clamp(Math.round((viewportWidth * 0.78) / Math.max(durationSec, 10)), 12, 160)`.
   - Expand zoom slider range from `8` to `240` px/sec (plus `Ctrl/Cmd + Wheel` horizontal zoom centered near playhead/cursor if clean to include).

### 3.2 Full-Viewport Ruler (`Timeline.tsx`)
- Currently `widthPx` is smaller than the scroll viewport when clips are short or zoomed out, causing `<Ruler>` tick marks and background lanes to abruptly stop mid-screen!
- Set `laneWidthPx = Math.max(measuredScrollViewportWidth, Math.ceil(Math.max(durationSec + 5, 15) * zoom))` so the `<Ruler>` timecode ticks and track lanes always span 100% of the visible timeline width with adaptive major/minor tick intervals (`0.5s`, `1s`, `2s`, `5s`, `10s`, `30s`, `60s` chosen so major labels stay `70px–140px` apart and never collide).

### 3.3 Honest Waveforms & Real Keyframe Diamonds (`EditorScreen.tsx` & `Timeline.tsx`)
1. In `Timeline.tsx`:
   - **Waveforms**: Never synthesize fake LCG pseudo-random bars (`Waveform` seeded LCG) for real store clips!
     - Check `(clip as { peaks?: number[] }).peaks`: when `Array.isArray(peaks) && peaks.length > 0`, render crisp SVG/canvas amplitude bars directly from `peaks` (resampling/striding cleanly to match the clip's pixel width on screen).
     - When `peaks` is absent/empty (e.g., audio still decoding or video without extracted waveform), render a subtle, honest flat center horizon line (`1px` dashed/solid `--edge-strong`), NEVER fake random bars!
   - **Keyframes**: Delete the hardcoded `[0.18, 0.46, 0.78]` fake keyframe diamonds!
     - Read `(clip as { keyframeFractions?: number[] }).keyframeFractions`. Render keyframe diamonds at `left: ${frac * 100}%` ONLY when `keyframeFractions` has real entries (if `hasKeyframes` is true and `keyframeFractions` is not populated yet, show at most a single subtle keyframe badge icon in the clip corner rather than 3 fake positions on the timeline).
2. In `EditorScreen.tsx` (`activeClips` `useMemo`):
   - Compute real `peaks` and `keyframeFractions` directly from `storeProject.clips` and `storeProject.media`!
   - NOTE: Because DeepSeek may run in parallel, do NOT import a file that might not exist yet if running concurrently — either compute `peaks` (slicing `mediaAsset.waveform` over `[clip.in, clip.in + clip.duration * (clip.speed || 1)]` into ~`64` normalized peak buckets) and `keyframeFractions` (collecting normalized `kf.time / clip.duration` across `Object.values(clip.keyframes ?? {})`) inline via a clean local helper in `EditorScreen.tsx` (matching `UiClip`'s `peaks?: number[]` and `keyframeFractions?: number[]` shape; use safe typed extension `UiClip & { peaks?: number[]; keyframeFractions?: number[] }` so it compiles with 0 errors whether `src/ui/mock.ts` has already been updated by DeepSeek or not!).

### 3.4 Track Header Ergonomics (`Timeline.tsx`)
- Replace tiny `M` / `L` single-letter mystery buttons in `.thead` with clear icon buttons (volume/mute speaker icon + lock/unlock icon) carrying `title` and `aria-label` (`Mute track` / `Unmute track`, `Lock track` / `Unlock track`) and crisp active states when muted or locked.

---

## Task 4 — Unslop Pass Across Home, Vibe Panel & Modals

Read `src/design/base.css`, `src/ui/screens/HomeScreen.tsx`, `src/ui/screens/HomeScreen.css`, `src/ui/editor/panels/VibePanel.tsx`, `src/ui/editor/AutoCutModal.tsx`, and `src/ui/editor/AutoEditModal.tsx` before editing.

### 4.1 Global Typography Cleanup (`src/design/base.css` & Screens)
- Update `.t-eyebrow` in `src/design/base.css`: remove `text-transform: uppercase` and wide `0.09em` tracking; change to `font-size: 12px; font-weight: 500; letter-spacing: -0.005em; color: var(--ink-3); text-transform: none;`.
- Convert shouted ALL-CAPS strings in JSX across `HomeScreen`, `ImportScreen`, `ExportScreen`, `SettingsScreen`, `MotionScreen`, `CaptionsScreen`, `AutoCutModal`, and `AutoEditModal` to natural **sentence case**.

### 4.2 HomeScreen Real Compositor Project Thumbnails (`HomeScreen.tsx` & `HomeScreen.css`)
- Currently every saved project card on `HomeScreen` renders a grey wireframe SVG placeholder (`<ThumbFrame>`) even when the saved project in `getProject(p.id)` has real clips, motion titles, captions, or color grades!
- Create a lightweight `<ProjectCardThumbnail projectId={p.id} aspectId={p.aspectId} />` component inside `HomeScreen.tsx` (or `src/ui/screens/`):
  - Look up `const fullProject = getProject(projectId)` from `@/core/library`.
  - If `fullProject && fullProject.clips.length > 0`, render a small `<canvas>` (e.g., `320 × 180` for 16:9, `180 × 320` or cropped cover for 9:16) painted once in `useEffect` via `renderFrame` from `@/core/render/compositor` at a representative timestamp (`Math.min(1.5, Math.max(0.2, projectDuration(fullProject) * 0.25))`) using already-available media thumbnails/elements or title/motion/grade layers!
  - Only when `clipCount === 0` (truly empty project) render a refined, minimal dark slate slate-frame indicating `Empty timeline` in sentence case without cluttered wireframe crosshairs.

### 4.3 Purge Banned Magenta & Render Real Grade Swatches in `VibePanel.tsx`
- Open `src/ui/editor/panels/VibePanel.tsx`:
  - **Line ~53** contains `#d946ef` (banned magenta/purple!), and every vibe card renders CSS linear-gradients instead of showing what the color grade actually does.
  - Delete `#d946ef` and all decorative CSS gradient swatches.
  - Instead, render a real `<canvas width={96} height={54}>` preview swatch on each Vibe card that draws a neutral cinematic reference tonal ramp + skin/sky/shadow patches (or active frame thumbnail if available) and runs `applyGrade` from `@/core/render/grade` with that Vibe's exact `ColorGrade` parameters! Users immediately see the true LUT/grade difference before clicking Apply.

### 4.4 Fix Fake Read-Only Input Shortcut in `AutoCutModal.tsx`
- Open `src/ui/editor/AutoCutModal.tsx` (around lines 248–255):
  - Currently renders `<Field label="Keyboard shortcut"><TextInput value="Ctrl / ⌘ + Enter" readOnly /></Field>` — a textbook AI-slop pattern using a disabled form textbox to display static help text!
  - Delete that fake `<Field><TextInput readOnly /></Field>` and render a clean subtle hint inside the modal footer next to the primary action button using real `<kbd>` elements: `Press <kbd>Ctrl</kbd> + <kbd>Enter</kbd> to apply`.

---

## Task 5 — Verification Gate

Run all verification checks before finishing:
```powershell
pnpm exec tsc --noEmit
pnpm test
pnpm run build
```
1. Confirm `pnpm exec tsc --noEmit` exits with **0 errors**.
2. Confirm `pnpm test` passes **all tests** with **0 regressions**.
3. Grep `src/ui/` and `src/design/` for banned `#d946ef`, `#a855f7`, `#8b5cf6`, `#6366f1` purple/magenta hexes and confirm **0 matches**.
4. Confirm every screen (`Home`, `Import`, `Editor`, `Motion`, `Captions`, `Export`, `Settings`) has working `Ctrl+K` Command Palette and working `Settings` navigation, all 10 editor left-rail tools are visible without clipping, and all 6 Inspector tabs (`Video`, `Color`, `Speed`, `Anim`, `Audio`, `Mask`) fit cleanly with zero truncation.
