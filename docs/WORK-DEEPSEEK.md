# DeepSeek Execution Spec — MittiMotion v2 Systems, Platform, Security & Core

## Role & Strict Scope Rules

You are **DeepSeek**, owning all **Build/Packaging, Electron Security, Platform Bridges, Core Persistence, Media Lifecycle, AI CLI Hardening, Timeline Data Helpers, and Unit Tests** for MittiMotion v2 (`F:\Projects\mittimotion`).

**Gemini 3.8 Plus** is working concurrently on UI/Design/Shell/Editor components. To guarantee **zero merge conflicts** and **zero TypeScript regressions**:

### Exclusive Write Scope (ONLY edit/create/delete files inside this list)
- `vite.config.ts`
- `package.json`
- `.gitignore`
- Root scratch files cleanup (delete untracked `.tsc-baseline.txt`, `.tsc-commands.txt`, `.install2.log`, `final-test.txt`, `verify-home.png`, `verify-settings.png` if present)
- `electron/**` (`electron/main.mjs`, `electron/preload.cjs`)
- `src/platform/**` (except keep `src/platform/types.ts` backward-compatible — only add optional fields if strictly needed, prefer `src/platform/extras.ts` and `src/platform/electron.ts`)
- `src/core/**` (`src/core/persist.ts`, `src/core/store.ts`, and new `src/core/timelineVisuals.ts`)
- `src/media/**` (`src/media/import.ts` and related media helpers)
- `src/export/**`
- `src/ai/**` (`src/ai/providers/cli.ts`)
- `src/ui/mock.ts` (ONLY extend `UiClip` interface with optional fields `inSec?: number; peaks?: number[]; keyframeFractions?: number[];` — touch nothing else in `src/ui/**`)
- `tests/**` (add unit tests for every fix below)

### Forbidden Files (DO NOT TOUCH — owned by Gemini 3.8 Plus)
- `src/design/**`
- `src/ui/shell/**`
- `src/ui/screens/**`
- `src/ui/editor/**`
- `src/ui/primitives/**`

### Hard Engineering Rules (`docs/BUILD.md`)
1. **No `any`**, no `@ts-ignore`, no `@ts-expect-error` without exact proof. `pnpm exec tsc --noEmit` must exit `0`.
2. **No new npm packages** (`package.json` dependencies/devDependencies stay untouched; only scripts change).
3. **Backward-compatible exports**: keep existing function names (`autosaveLocal`, `loadAutosave`, etc.) working while enhancing or adding async counterparts so `AppShell.tsx` never breaks whether Gemini runs before, during, or after you.
4. Every existing test (`720` passing across `39` files) plus your new unit tests must pass (`pnpm test`).

---

## Task 1 — Packaging, Relative Vite Asset Base & Workspace Hygiene

### 1.1 Fix packaged Electron blank screen (`vite.config.ts`)
In `electron/main.mjs`, packaged desktop builds call `win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))`. Without `base: './'`, Vite emits `/assets/...` root-relative URLs that resolve to `file:///C:/assets/...` on Windows and `/assets/...` on Linux, causing a blank white/dark window in packaged `.exe` / `.AppImage` builds.
- In `vite.config.ts`, set `base: './'` at the top level of `defineConfig({ base: './', ... })`.
- Verify `pnpm run build` outputs `./assets/...` paths inside `dist/index.html`.

### 1.2 Fix package manager scripts (`package.json`)
`pnpm-lock.yaml` and `.github/workflows/*.yml` standardize on `pnpm`, yet `package.json` scripts invoke `npm run ...`:
- Update `package.json` `"scripts"`:
  - `"build": "tsc -b && vite build"` (already clean, keep)
  - `"package:win": "pnpm run build && electron-builder --win --x64"`
  - `"package:linux": "pnpm run build && electron-builder --linux --x64"`
  - `"cap:sync": "pnpm run build && cap sync android"`
  - Check all other scripts in `package.json` and replace any `npm run` with `pnpm run`.

### 1.3 Clean root scratch clutter & harden `.gitignore`
- Remove untracked temporary artifacts in the repo root if they exist: `.tsc-baseline.txt`, `.tsc-commands.txt`, `.install2.log`, `final-test.txt`, `verify-home.png`, `verify-settings.png`.
- Append ignore patterns to `.gitignore` for scratch logs/dumps (`*.log`, `.tsc-*.txt`, `final-test.txt`, `verify-*.png`) while keeping `docs/screenshots/` tracked.

---

## Task 2 — Electron Security: `mitti-media://` Path Allowlist & Platform Polish

### 2.1 Enforce path allowlist on `mitti-media://` & `fs:*` IPC (`electron/main.mjs`)
Currently `protocol.handle('mitti-media', ...)` in `electron/main.mjs` streams **any** arbitrary absolute file path requested via `mitti-media://file/?p=...` (e.g., `C:\Users\...\Cookies` or `/etc/passwd`) without checking whether the user ever selected or authorized that file.

Implement a clean, zero-friction authorization registry in `electron/main.mjs`:
1. Maintain `const allowedPaths = new Set()` and `const allowedRoots = new Set()` (normalized via `path.resolve(p)`, case-normalized on `process.platform === 'win32'` with `.toLowerCase()`).
2. Automatically register `app.getPath('userData')` and `autosaveDir` in `allowedRoots` at startup.
3. Create helper `allowFilePath(filePath)` and `isPathAllowed(filePath)`:
   - `isPathAllowed(target)` resolves `target` with `path.resolve(target)` (rejecting null bytes `\0`, non-absolute inputs, or UNC shares unless explicitly picked by dialog), and returns `true` if:
     - the normalized path is in `allowedPaths`, OR
     - the normalized path starts with `root + path.sep` (or equals `root`) for any `root` in `allowedRoots`.
4. Call `allowFilePath(...)` whenever:
   - `dialog:open-files` or `dialog:open-path` returns user-chosen path(s).
   - `dialog:save-path` or `dialog:save-binary` returns a user-chosen save path.
   - A `.mitti.json` project file is read via `fs:read-text` from an allowed path: parse JSON best-effort and, if it has `media: Array<{ platformHandle?: string }>` where `platformHandle` is an existing regular media file matching allowed media extensions (`.mp4`, `.m4v`, `.mov`, `.webm`, `.mkv`, `.mp3`, `.m4a`, `.aac`, `.wav`, `.ogg`, `.flac`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`), authorize those media file paths (and optionally the project file's directory for relative/sibling media assets) so reopening saved `.mitti.json` projects works seamlessly!
5. Also add an IPC channel `fs:allow-project-media` (optional helper) only for existing files with media extensions if needed, NEVER arbitrary system files.
6. Enforce `isPathAllowed(resolvedPath)` inside:
   - `protocol.handle('mitti-media', ...)` → return `new Response('Forbidden', { status: 403 })` if `!isPathAllowed(filePath)`.
   - `fs:read-binary` and `fs:read-text` → throw `new Error('Access denied: path not authorized by user dialog')` if `!isPathAllowed(filePath)`.
   - `fs:write-text` → allow only if `isPathAllowed(filePath)` (which covers paths returned by `dialog:save-path` AND any file inside `autosaveDir` / `userData`).

### 2.2 Fix `EXPORT_FILTER` `.m4a` & `isPackaged` (`electron/preload.cjs`, `src/platform/electron.ts`, `src/platform/extras.ts`)
1. In `src/platform/electron.ts`:
   - `EXPORT_FILTER` currently only lists MP4 and WebM, breaking native save-dialog extension filtering for Audio-only `.m4a` exports. Add `{ name: 'M4A audio', extensions: ['m4a'] }` (and dynamically put the matching extension filter first in `saveExport(defaultName, blob)` based on `defaultName`'s extension `.mp4` / `.webm` / `.m4a`!).
   - `this.isPackaged` is hardcoded to `false` on line 157. Fix `electron/preload.cjs` to pass `isPackaged: Boolean(info.isPackaged)` and `autosaveDir: info.autosaveDir || ''` on `window.mitti`, and in `ElectronPlatform` initialize `this.isPackaged = Boolean(mitti.isPackaged)` and `this.autosaveDir = mitti.autosaveDir || null`, updating both inside `refreshInfo()`.
2. In `src/platform/extras.ts`:
   - Expose optional `readonly autosaveDir?: string | null;` and `readonly isPackaged?: boolean;` on `PlatformExtras` so `src/core/persist.ts` can read `platform.autosaveDir` cleanly with zero type casts.

---

## Task 3 — Crash-Safe Desktop Autosave + Quota-Safe Fallback (`src/core/persist.ts`)

Currently `src/core/persist.ts` only writes `localStorage.setItem('mittimotion:autosave:v1', JSON.stringify(project))`. Large projects with base64 `thumbnailDataUrl`s or long caption transcripts silently exceed the ~5 MB `localStorage` quota, and Electron's `autosaveDir` created in `electron/main.mjs` is completely unused.

Update `src/core/persist.ts`:
1. **Keep `autosaveLocal(project: Project): void` and `loadAutosave(): Project | null` intact and upgraded**:
   - Inside `autosaveLocal(project)`:
     - Write to `localStorage` first; if `QuotaExceededError` throws, retry writing a compact copy where `media[i].thumbnailDataUrl` is stripped if needed so `localStorage` never silently loses the edit timeline!
     - Additionally, if `platform.autosaveDir` is a non-empty string (Electron desktop), fire-and-forget writing `${platform.autosaveDir}/autosave.mitti.json` via `platform.writeTextFile(...)` (joining path safely with `/` or `\` matching `platform.autosaveDir`, debounced/serialized so concurrent writes never corrupt).
2. **Add async `autosaveProject(project: Project): Promise<void>` and `loadLatestAutosave(): Promise<Project | null>`**:
   - `autosaveProject` awaits the `autosaveDir` file write when `platform.autosaveDir` is available AND updates `localStorage` as fallback.
   - `loadLatestAutosave` checks `${platform.autosaveDir}/autosave.mitti.json` via `platform.readTextFile(...)` first when `platform.autosaveDir` is set; if valid (`parseProjectText`), compares `updatedAt` against `loadAutosave()` and returns whichever valid `Project` is newer! Falls back cleanly to `loadAutosave()` on web/mobile or missing file.
3. Because `autosaveLocal` itself also triggers the desktop file write best-effort, `AppShell.tsx` automatically gets desktop crash-safe autosave immediately, and if Gemini calls `loadLatestAutosave` or `loadAutosave`, both work seamlessly.

---

## Task 4 — Fix `blob:` Object URL Memory Leaks (`src/media/import.ts` & `src/core/store.ts`)

In `src/media/import.ts`, `URL.createObjectURL(file)` creates `blob:` handles stored in `asset.platformHandle` (and `blobUrl` if present). They are never revoked when media is removed or when switching projects, leaking hundreds of megabytes of video RAM in a session.

1. Create a small lifecycle helper in `src/media/import.ts` (or `src/core/blobLifecycle.ts` if `src/core/store.ts` shouldn't import heavy media demuxers — **check circular imports! Keep `src/core/` free of heavy `mediabunny` imports by putting pure `revokeBlobHandle(handle?: string)` in `src/core/` or `src/media/` cleanly**):
   - Specifically: `revokeMediaBlobUrls(assets: Iterable<{ platformHandle?: string }>): void` — for any `platformHandle` starting with `'blob:'`, call `if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(handle)` inside `try { ... } catch {}`.
2. Wire into `src/core/store.ts`:
   - Caution with Undo/Redo! Notice `removeMedia` in `src/core/store.ts` is undoable within the same project session. Do **not** break undo of `removeMedia` during the same project! Instead:
     - Track revoked/orphaned `blob:` handles or revoke `blob:` URLs of the **previous project's media** whenever **switching to a different project** (`loadProject(next)` when `next.id !== current.id`, `newProject(...)`, or `reset()`) for any `blob:` handle not present in the new project's media list!
     - Also export `revokeUnusedBlobUrls()` on store or helper if history is cleared.
   - Verify undo/redo tests still pass 100% and project switching revokes old `blob:` URLs cleanly.

---

## Task 5 — AI CLI Provider Hardening: Iterative JSON Parser & Real Process Abort

### 5.1 Replace recursive `extractJsonObject` (`src/ai/providers/cli.ts`)
In `src/ai/providers/cli.ts` (around lines 98–138), `extractJsonObject(text)` recursively calls `return extractJsonObject(text.slice(start + 1))` whenever an unbalanced `{` appears in noisy CLI log output. On large stdout with thousands of braces, this allocates $O(N^2)$ substrings and throws `RangeError: Maximum call stack size exceeded`.
- Rewrite `extractJsonObject(text: string): string | null` as a **pure iterative loop** (zero recursion, zero `text.slice` copying per retry):
  - Scan for each `{` index `start` from `0` to `text.length - 1`.
  - Walk forward tracking `depth`, `inString`, and `escape`.
  - When `depth === 0` at index `i`, extract candidate `text.slice(start, i + 1)`. Validate with `JSON.parse(candidate)` (if valid JSON object `typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)`, return `candidate`; otherwise advance `start` and continue scanning). If balanced scan hits end-of-string with `depth > 0` and `!inString`, no balanced object can close if all remaining chars were already scanned — optimize cleanly so even 100,000 unbalanced `{` characters finish in `< 15ms` with zero stack growth.
  - Also keep code-fence stripping (` ```json ... ``` `) prioritized first if present.

### 5.2 Wire `AbortSignal` to kill spawned CLI child processes (`electron/main.mjs`, `src/platform/types.ts` / `src/platform/electron.ts`, `src/ai/providers/cli.ts`)
Currently, clicking Cancel during a CLI AI run (Claude Code, Gemini CLI, Ollama, Codex) rejects the renderer promise via `AbortSignal` in `src/ai/providers/cli.ts`, **leaving the spawned CLI process running in the background for up to 10 minutes**.
1. In `src/platform/types.ts`:
   - Add optional `signal?: AbortSignal;` and `runId?: string;` to `CliRunRequest` (100% backward-compatible optional fields!).
2. In `electron/main.mjs`:
   - Track active CLI child processes in `const activeCliRuns = new Map()` keyed by `runId` (when `payload.runId` is a non-empty string).
   - Add `ipcMain.handle('cli:abort', (_event, runId) => { ... })` which looks up `runId` in `activeCliRuns`, kills the child process tree (`killProcessTree(entry.child)`), marks it aborted/timedOut, and removes it from `activeCliRuns`. Clean up `activeCliRuns.delete(runId)` on normal exit.
3. In `src/platform/electron.ts`:
   - Inside `cli.runCli(request)`: generate `const runId = request.runId ?? \`cli-${Date.now()}-${Math.random().toString(36).slice(2, 8)}\`;`.
   - If `request.signal?.aborted`, throw `new DOMException('CLI run aborted', 'AbortError')` before invoking.
   - Attach `{ once: true }` `'abort'` listener on `request.signal` that calls `void this.invoke('cli:abort', runId).catch(() => undefined);`, and clean up the listener in `finally`. Pass `{ ...request, signal: undefined, runId }` over IPC (since `AbortSignal` is not structured-cloneable over Electron IPC!).
4. In `src/ai/providers/cli.ts`:
   - Pass `signal` inside the `CliRunRequest` passed to `cli.runCli({ ..., signal })` so cancelling in the UI immediately terminates the OS process tree.

---

## Task 6 — Real Timeline Waveform & Keyframe Data Helpers (`src/core/timelineVisuals.ts` & `src/ui/mock.ts`)

Gemini 3.8 Plus is updating `EditorScreen.tsx` and `Timeline.tsx` to render **real** audio waveforms and **real** keyframe positions instead of fake LCG random bars and hardcoded `[0.18, 0.46, 0.78]` dots. Provide the pure, tested data contract:

1. In `src/ui/mock.ts`:
   - Update `export interface UiClip` ONLY by adding three optional fields:
     ```ts
     inSec?: number;
     /** Normalized 0..1 peak amplitudes sliced to this clip's [in, in + duration] window */
     peaks?: number[];
     /** Normalized 0..1 positions within [0, duration] where keyframes actually exist */
     keyframeFractions?: number[];
     ```
   - Do not change anything else in `src/ui/mock.ts`.
2. Create `src/core/timelineVisuals.ts` exporting pure, deterministic, zero-DOM functions:
   - `sliceClipPeaks(clip: Pick<Clip, 'in' | 'duration' | 'speed'>, asset: Pick<MediaAsset, 'duration' | 'waveform'> | undefined, targetBars = 48): number[] | undefined`
     - Returns `undefined` if `!asset?.waveform || asset.waveform.length === 0 || !(asset.duration > 0) || !(clip.duration > 0)`.
     - Computes source window: `inSec = Math.max(0, clip.in ?? 0)`, `speed = clip.speed && clip.speed > 0 ? clip.speed : 1`, `spanSec = clip.duration * speed`, `endSec = Math.min(asset.duration, inSec + spanSec)`.
     - Resamples `asset.waveform` over `[inSec / asset.duration, endSec / asset.duration]` into `Math.max(4, Math.min(256, Math.round(targetBars)))` normalized `0..1` peak buckets (using max-pooling when downsampling and linear interpolation when upsampling, clamped to `[0, 1]`).
   - `computeClipKeyframeFractions(clip: Pick<Clip, 'duration' | 'keyframes'>): number[]`
     - Inspects all keyframe arrays across `clip.keyframes` (`Record<string, Keyframe[]>` or typed keyframe tracks in `src/core/types.ts` — read `src/core/types.ts` first so your types match 100%!).
     - Collects each keyframe's clip-local time `kf.time` (verify the exact field name in `src/core/types.ts`), divides by `clip.duration` when `clip.duration > 0`, filters to `[0, 1]`, deduplicates within `0.005` tolerance, and returns sorted ascending `number[]`.

---

## Task 7 — Unit Tests & Verification Gate

Add comprehensive Vitest unit tests under `tests/`:
1. `tests/cli-extract-json.test.ts`:
   - Balanced JSON extraction with prose prefix/suffix, markdown code fences, escaped quotes/braces inside strings, and **pathological stress test** with `50,000` unbalanced `{` characters followed by `{"summary":"ok"}` completing in `< 100ms` without stack overflow.
   - Verify `signal` forwarding and `AbortError` handling on `cli` provider.
2. `tests/persist-autosave.test.ts`:
   - `autosaveProject` / `loadLatestAutosave` choosing the newer valid project between desktop `autosaveDir` and `localStorage`, plus `QuotaExceededError` graceful fallback stripping heavy thumbnails instead of losing timeline clips.
3. `tests/timeline-visuals.test.ts`:
   - `sliceClipPeaks` trimming, `speed` scaling, upsampling/downsampling, and empty/missing waveform edge cases.
   - `computeClipKeyframeFractions` sorting, clamping, and deduplication against real `Clip` keyframe shapes.
4. `tests/blob-lifecycle.test.ts`:
   - Verifies switching projects in `useEditorStore` revokes `blob:` URLs belonging only to the unloaded project while preserving undo/redo within an active project.
5. `tests/electron-security.test.ts` (or pure helper export/test if testable in Node):
   - Path allowlist normalization, rejection of unauthorized system paths (`/etc/passwd`, `C:\Windows\win.ini`, `..` traversal, null bytes), and acceptance of dialog-authorized files + `autosaveDir` + authorized `.mitti.json` media handles.

### Final Gate Commands (ALL MUST PASS ZERO-ERROR)
```powershell
pnpm exec tsc --noEmit
pnpm test
pnpm run build
```
Do not stop until `tsc --noEmit` outputs 0 errors, `pnpm test` passes 100% of test suites, and `pnpm run build` succeeds with `./assets/...` relative paths in `dist/index.html`.
