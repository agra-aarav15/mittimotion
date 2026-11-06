# Remediation Plan — Finish the Editor

**Status:** approved · **Owner:** Lead · **Executors:** `gemini-executor` (WP1→WP3→WP5) and `editor-core` (WP2→WP6→WP4)
**Board:** WP1=task-8 · WP2=task-9 · WP3=task-11 · WP4=task-12 · WP5=task-13 · WP6=task-10 · WP7=task-14
**Handoff note:** WP3/WP4/WP5/WP6 are blocked on WP2 (task-9) because that refactor creates the per-panel files they edit. `editor-core` must publish each new panel's props signature to `lead` and `gemini-executor` the moment task-9 lands.
**Repo:** `F:\Projects\mittimotion` · branch `main` · HEAD `75c3b7a` · web app `http://127.0.0.1:5174` (`pnpm dev`)

Baseline that must never regress:

```
pnpm typecheck   # clean
pnpm test        # 383 pass
pnpm build:web   # succeeds
```

---

## Why this plan exists — verified audit

An earlier report claimed the editor was complete. It was not. The following defects were proven by running the app, not inferred from reading it.

| # | Severity | Defect | Proof |
|---|---|---|---|
| 1 | P0 | Placeholder double-render: `export`, `settings`, `motion`, `captions`, `import` each render the real screen **plus** a second app chrome and a "This room is still being built" panel | `AppShell.tsx:192` excludes only `home`/`editor`; measured `.shell-placeholder === 1` on all five routes; page height 1800px |
| 2 | P1 | Transitions panel is fake — local `useState`, Apply is a toast | `EditorLeftPanel.tsx:745-785` |
| 3 | P1 | Captions panel is fake — Transcribe `disabled`, Add cue and every cue row are toasts | `EditorLeftPanel.tsx:660-741` |
| 4 | P1 | Motion panel is fake — mock templates, tile click is a toast, note admits "placeholders" | `EditorLeftPanel.tsx:591-650` |
| 5 | P2 | Home "Open project file" is `disabled` although `openProjectFile()` exists | `HomeScreen.tsx:184-192` |
| 6 | P2 | Auto-edit fabricates `MOCK_ASSETS` as media with no bytes and writes them into the store, so cuts point at undecodable media | `AutoEditModal.tsx:84-97`, `EditorLeftPanel.tsx:~292` |
| 7 | P3 | Stale claims in comments/aria | `EditorTopBar.tsx:30`, `PreviewStage.tsx:49`, `frames.tsx:90` |

### Verified working — do not touch, do not regress

- Real playback: `PlaybackClock` + WebAudio engine (time advances, `AUDIO LIVE` badge)
- Compositor preview renders the project (measured 100% painted)
- Export produces a real H.264 + AAC MP4 (ffprobe-verified: 720×1280, 12 s / 360 frames; and 22 s / 660 frames with audio)
- Timeline drag-move, drag-trim, razor split, cross-track drag, snapping
- Inspector commits transform / speed / colour / audio / text / transitions / keyframes
- Master auto-edit styling ops survive validation (26/26, regression-tested in `src/ai/__tests__/masterEditIntegrity.test.ts`)
- Real audio analysis drives beat markers
- Settings: 13 provider presets, key save/test/clear, task routing, free-model list
- Command palette, keyboard shortcuts, undo/redo, project library persistence, real file import

---

## Dependency graph

```
WP1 (shell + home)   ─────────────────────────┐
WP2 (panel split) ──► WP3 (transitions) ──────┤
                  ├─► WP4 (motion)            ├─► WP7 (verification gate)
                  └─► WP5 (captions)          │
WP6 (fake media)   ───────────────────────────┘
```

- **WP1, WP2, WP6** may run in parallel.
- **WP3 / WP4 / WP5 must start only after WP2 lands** — they edit files WP2 creates.
- Gemini owns WP1 → then WP3 → then WP5. Qwen owns WP2 → then WP6 → then WP4.

---

## Design law (non-negotiable)

Monochrome ink/paper (`#080808` / `#f2f0ea`), Bricolage Grotesque + JetBrains Mono, hairline rules, 2px radii. **No gradients, no purple, no glass, no emoji.** Semantic colour only for record / danger / success / warning. Never claim a capability the code cannot perform.

---

## WP1 — Fix shell routing + Home open-project + stale claims

**Owner:** Gemini · **Files:** `src/ui/shell/AppShell.tsx`, `src/ui/screens/HomeScreen.tsx`, `src/ui/editor/EditorTopBar.tsx`, `src/ui/editor/PreviewStage.tsx`, `src/ui/frames.tsx`, `src/ui/mock.ts`

1. **Delete the placeholder branch** in `AppShell.tsx` (~line 192: `screen !== 'home' && screen !== 'editor'`). Every `AppScreen` must map to exactly one real screen. Remove imports that become unused.
2. Ensure no route can render twice and unknown hashes fall back to `home`.
3. **Wire Home → `openProjectFile()`**: replace the `disabled` button (~184-192) with an enabled one calling `onOpenProjectFile?: () => Promise<void>`. In `AppShell.tsx` implement it with `openProjectFile()` from `@/core/persist`, then `loadProject` → `saveProjectToLibrary` → `navigate('editor')`. Show the returned `message` in a toast on failure; do not navigate. Remove the "M2" title.
4. **Stale claims:** correct the `EditorTopBar.tsx` doc comment (undo/redo *are* wired), `PreviewStage.tsx` doc (compositor *is* wired), `frames.tsx:90` aria-label, and the `mock.ts` header.

**Done when:** `.shell-placeholder` count is 0 on all five routes; `#/export` full-page height ≤ ~1000px; Open-project loads a valid file and rejects an invalid one honestly; `grep -ri "arrives with" src/ui` is empty; baseline green.

---

## WP2 — Split `EditorLeftPanel.tsx` into per-panel modules

**Owner:** Qwen · **Files:** `src/ui/editor/EditorLeftPanel.tsx` (becomes a thin container) + new `src/ui/editor/panels/`

The file is 785 lines and holds three fake panels; WP3/4/5 would collide there.

1. Move each panel to `src/ui/editor/panels/`: `MediaPanel.tsx`, `AgentPanel.tsx`, `AutoEditPanel.tsx`, `MotionPanel.tsx`, `CaptionsPanel.tsx`, `TransitionsPanel.tsx`, plus `panels/index.ts`.
2. **Behaviour must not change** at this step — still the current stubs.
3. `EditorLeftPanel.tsx` keeps `EditorLeftPanelProps`, `PANEL_META`, the `count` logic and the panel switch. Delete unused imports.
4. Move panel-local CSS only; do not restyle.

**Done when:** no behaviour change, `EditorLeftPanel.tsx` under ~180 lines, baseline green, and you have published each new panel's export signature for WP3/4/5.

---

## WP3 — Real Transitions panel

**Owner:** Gemini (after WP2) · **Files:** `src/ui/editor/panels/TransitionsPanel.tsx`

1. Replace `MOCK_TRANSITIONS` with the real `TransitionType` union from `src/core/types.ts`: `cut | fade | dip | wipe-left | wipe-right | slide-up | zoom-in`. Reuse the labels already in `Inspector.tsx`.
2. Show the selected clip and an **In / Out** edge toggle (default In).
3. Row select sets pending state; **Apply** calls `setTransition(clipId, edge, type === 'cut' ? null : { type, duration })` with a duration slider (0.1–2.0 s, default 0.4).
4. No selection → Apply disabled with "Select a clip first".
5. `setTransition === false` → honest reason: "Transition needs room on the neighbouring clip — trim it or shorten the fade."

**Done when:** Apply *Cross fade* → `transitionIn.type === 'fade'`; *Cut* → `transitionIn === null`; no `MOCK_TRANSITIONS` in the UI.

---

## WP4 — Real Motion panel

**Owner:** Qwen (after WP2) · **Files:** `src/ui/editor/panels/MotionPanel.tsx` (+ `panels/MotionThumbnail.tsx` if extracted)

1. Use `getMotionCatalog()` and real categories from `@/motion` — **not** `MOCK_MOTION_TEMPLATES`.
2. Draw each tile with `renderThumbnailDataUrl(templateId)` from `@/motion/thumbnails`, cached in state (mirror `MotionScreen.tsx`'s `Thumbnail`).
3. Clicking a tile inserts a motion clip at the playhead: resolve/create an `overlay` track, then `addClip({ op:'add_clip', trackId, kind:'motion', start: playhead, duration: template.defaultDuration, motion:{ templateId, params: defaults, in:'easeOut', out:'easeIn' }, label: template.name })`. Success toast names template + start time; failure shows the real reason.
4. Keep the "Open Motion Studio" button. Delete the "placeholders" note.

**Done when:** tiles show distinct real thumbnails; a tile click adds `kind === 'motion'` with the right `templateId` on the overlay lane; no `MOCK_MOTION_TEMPLATES` in the UI.

---

## WP5 — Real Captions panel

**Owner:** Gemini (after WP2) · **Files:** `src/ui/editor/panels/CaptionsPanel.tsx`

1. Read the real caption clip (`clips.find(c => c.kind === 'caption')`) and list its real `caption.cues`.
2. **Add cue** → append `{ start: playhead, end: playhead + 2, text: 'New caption' }` via `setClipProps`; if no caption clip exists, create it with `applyOps([{ op:'add_captions', cues, style }])`.
3. **Edit cue** → inline text input committing on blur (no toast).
4. **Delete cue** → per-row control committing the filtered list.
5. **Transcribe audio** → enable and reuse the path in `CaptionsScreen.tsx`: `readSourceBytes(sourceForAsset(asset))` → `createTranscriber()({ audio, mimeType, filename })` → commit cues. Nothing to transcribe → disabled with a reason. Provider errors → verbatim.

**Done when:** add/edit/delete cue all persist; transcribe without a routed provider gives an actionable error; no "arrives with the caption model" string remains.

---

## WP6 — Remove fabricated media from auto-edit

**Owner:** Qwen (parallel) · **Files:** `src/ui/editor/AutoEditModal.tsx`, `src/ui/editor/panels/AutoEditPanel.tsx`

1. Delete the `MOCK_ASSETS` → `MediaAsset` seeding (~84-97) and the rail-panel copy (~292); drop both imports.
2. No decodable video → do **not** fabricate. Keep the modal open, show an inline notice with two real actions: "Import footage" (calls `pickAndImportMedia()` then continues) and "Cancel". Run button disabled with a reason tooltip.
3. Rewrite the warning banner to the true requirement: "Auto-Edit needs at least one video with audio for beat and ducking analysis."

**Done when:** zero media → "Cut Like a Master" cannot create clips; after import every auto-edited clip's `mediaId` resolves to an asset with `url`/`path`/`assetKey`; `grep -rn "MOCK_ASSETS" src/ui/editor` is empty; preview shows decoded video, not slates.

---

## WP7 — Verification gate

**Owner:** Lead / verifier (last)

```
pnpm typecheck
pnpm test
pnpm build:web
```

Plus two permanent scripts:

**A. `scripts/audit-completeness.mjs`** — for `home, import, editor, motion, captions, export, settings`: `.shell-placeholder === 0`, exactly one top-level screen container, sane `scrollHeight`, zero console errors.

**B. `scripts/audit-panels.mjs`** (uses `tests/fixtures/test-10s.mp4`):
- Motion: tile click → clips +1, `kind === 'motion'`
- Transitions: apply *Cross fade* → `transitionIn.type === 'fade'`
- Captions: add cue → cues +1; edit text persists
- Auto-edit on empty project → refused with explanation, clips unchanged
- Import → auto-edit → monitor canvas >50% painted (not a slate)

Finally extend `scripts/smoke-full.mjs` with the placeholder assertion and require **11/11**. The earlier 10/10 passed while a placeholder was visible, because it only looked at viewport-height screenshots — the new assertion exists so that cannot happen again.

---

## Rules for every agent

1. **No new mocks, no new stub toasts.** If something cannot be finished, leave it honestly unavailable and say why in the panel.
2. Touch only your work package's files. Contract files — `src/core/types.ts`, `src/core/schema.ts`, `src/core/renderer.ts`, `src/ai/types.ts`, `src/motion/types.ts`, `src/platform/types.ts` — are **Lead-owned**; request a change instead of editing.
3. Do not modify `package.json`, do not run `pnpm install`, do not touch `docs/legacy/`.
4. TypeScript strict-clean: no `any`, no `@ts-ignore`, no non-null-assertion shortcuts in new code.
5. Reuse existing engines (`src/core`, `src/media`, `src/motion`, `src/ai`, `src/export`). Do not reimplement decode / render / plan logic.
6. After your package run `pnpm typecheck && pnpm test` and report the counts. **Do not commit** — the Lead commits.
7. Report: files changed, what you verified by running it, and anything unfinished with the reason.

---

## Out of scope (deliberately)

- **Native packaging** — `package:win`, `package:linux`, `cap:sync` + APK have never been executed here. Needs a real build on each target and a packaged-app smoke test.
- **Export performance** — headless software encoding runs ~3–6 fps; hardware-accelerated numbers are unmeasured.
- **Bundled demo clip** so first-run auto-edit works with no import — decide after WP6; it adds a binary asset to the repo.
