# MittiMotion v2 — engineering contract

This file is the source of truth for everyone building v2. Read it before writing code.
It is short on purpose. If something here is wrong, message the Lead — do not silently diverge.

## What we are building

MittiMotion v2 is a **free, local-first, cross-platform AI video editor** for Windows, Linux and Android.
It has two halves that share one deterministic timeline model:

1. **A real manual editor** — multi-track timeline, trim/split/ripple, speed, transitions, keyframed
   transforms, colour, text/shapes, captions, audio mixing, project files, undo/redo, MP4 export.
2. **An AI editing agent** — any provider key (OpenAI-compatible + custom base URL, Gemini, Anthropic,
   local models), that plans cuts, captions, motion graphics and full auto-edits, then applies the plan
   as one undoable transaction the user can review and edit by hand.

No accounts. No cloud. No telemetry. No fake data or fake progress. Keys stay on the device and are
only sent to the provider the user chose.

## Non-negotiables

- **Honest UI.** Never claim a capability that does not work. Label unsupported codecs, mobile limits,
  silent/limited export paths, provider quality and unverified AI paths plainly.
- **Deterministic rendering.** `renderFrame(project, t)` is a pure function of the project and time.
  Preview and export must produce the same pixels (export may be higher resolution).
- **TypeScript strict.** No `any` in public contracts; no `@ts-ignore` without a comment explaining why.
- **No new runtime dependencies** without Lead approval (root `package.json` is Lead-owned).
- **Monochrome, editorial design.** See design direction below. No purple/blue, no gradients, no glass
  cards, no emoji, no stock "AI sparkle".
- **Never output key material** to console, project files, error messages or AI prompts.

## Stack

| Layer | Choice |
|---|---|
| UI | React 19 + TypeScript + Vite 7 |
| State | Zustand store in `src/core/store.ts` + command layer (undo/redo) |
| Validation | zod (contracts in `src/core/schema.ts`) |
| Preview renderer | Canvas2D compositor in `src/core/render/` |
| Decode/encode | WebCodecs + `mediabunny` (demux/mux, AAC) in `src/media/`, `src/export/` |
| Audio | WebAudio graph (preview) + `OfflineAudioContext` (export mix) in `src/media/audio/` |
| Desktop shell | Electron (`electron/`), CJS preload, custom `mitti-media://` protocol, `safeStorage` |
| Mobile shell | Capacitor (`android/`), Capacitor HTTP for CORS-free AI calls |
| AI | `src/ai/` provider adapters, capability catalog, agent runtime, edit-plan validation |
| Motion | `src/motion/` template registry + pure draw functions, deterministic per frame |
| Tests | Vitest (unit), Playwright (E2E), `ffprobe` verification script |

Environment facts (this machine): Windows 11, Node 24.14, pnpm 11.13, ffmpeg 9.0.2 on PATH,
Android SDK at `C:\Users\AUSU\AppData\Local\Android\Sdk` (NDK 27, platforms 34/36, build-tools 34–36,
JDK 21). No Android emulator and no Linux machine — Android is tested on a real phone, Linux via CI.

## Commands

```bash
pnpm dev              # Vite web app at http://127.0.0.1:5174 (only the Lead runs this)
pnpm typecheck        # tsc --noEmit
pnpm test             # vitest run
pnpm build:web        # production web build
pnpm dev:desktop      # Vite + Electron window (Lead runs this)
pnpm fixtures         # generate tests/fixtures/*.mp4 with ffmpeg
```

Never run `pnpm install` (Lead owns dependencies), `git commit` (Lead owns git), or start a second dev
server on port 5174. Use `pnpm typecheck` + `pnpm test` to verify your own work.

## Repo layout and ownership (write scopes)

| Path | Owner | Contents |
|---|---|---|
| `src/core/**` | editor-core | model ops, store, commands/undo, renderer, keyframes, transitions, playback clock |
| `src/design/**`, `src/ui/**` | ui-design | tokens, base CSS, components, screens, responsive layouts |
| `src/media/**`, `src/export/**` | media-export | probe, import, decode cache, waveforms, audio engine, export pipeline |
| `src/ai/**` | ai-layer | providers, adapters, key storage hooks, capability catalog, agent runtime, analysis, planner |
| `src/motion/**` | motion-graphics | template library, motion spec validation, animation primitives |
| `src/platform/**`, `electron/**`, `android/**`, `scripts/**`, `.github/**`, `capacitor.config.ts` | platform-shell | OS bridge, Electron, Capacitor, build/CI scripts |
| `src/app/**` (except contracts) | Lead | app composition, routing's wiring, integration |
| `src/core/types.ts`, `src/core/schema.ts`, `src/core/renderer.ts`, `src/media/types.ts`, `src/ai/types.ts`, `src/motion/types.ts`, `src/platform/types.ts` | Lead | **contracts — do not edit without Lead agreement** |
| `tests/**`, `e2e/**`, `docs/**` | verifier + Lead | tests, fixtures, docs |

Files in your scope are yours. If you need a change outside your scope, message the Lead with the exact
change — do not edit it yourself. Shared files (`package.json`, contracts, index.html) are Lead-owned.

## Contracts (already written — import, don't duplicate)

- `src/core/types.ts` — Project v2, Clip, Track, MediaAsset, Keyframe, EditPlan/EditOp, defaults.
- `src/core/schema.ts` — zod schemas, `safeParseProject`, `parseEditPlan`, `extractJsonObject`.
- `src/core/renderer.ts` — `FrameRenderer`, `FrameSource`, `MotionDrawer`, `PlaybackClock` interfaces.
- `src/media/types.ts` — probe/import/frame-source/audio engine/export job interfaces + presets.
- `src/ai/types.ts` — provider config, adapters, chat protocol, analysis, `PlanContext`, `AgentRuntime`.
- `src/motion/types.ts` — `MotionTemplate` (pure `draw`), registry, params.
- `src/platform/types.ts` — `PlatformBridge` (the only way to talk to the OS), `window.mitti`.

The store and AI apply-plan flow are the integration points between subsystems:
`useEditorStore` exposes `project`, `selection`, `playback`, and command actions; AI plans are applied
with `applyEditPlan(plan)` as exactly one undo step.

## Design direction (ui-design owns the details)

Ground truth: the owner's portfolio, [aarav.runs-on.dev](https://aarav.runs-on.dev) — Bricolage Grotesque,
monochrome ink/paper, hairline rules, film grain, editorial type, hand-coded feel.

`src/design/tokens.css` already defines the palette, type and motion tokens. Extend it; keep it monochrome.
Colour may appear only for semantic states (error/record/success) and for media content itself.

Anti-slop checklist (design review rejects if violated):
no gradient heroes, no purple/blue, no glassmorphism, no emoji, no stock icon grid, no fake testimonials,
no "magic AI" copy, no lorem ipsum, no giant rounded cards everywhere. Prefer hairlines, generous space,
big editorial type in empty states, real data, honest words.

Competitor references (layout/interaction patterns only — do not copy pixels):
`docs/design-refs/` has Vugola, OpusClip, Vizard and ClipCut screens. Vugola is the benchmark for the
AI-agent flow; OpusClip for editor depth; CapCut for timeline interactions.

## Working rules for teammates

1. Read this file, the contracts you will use, and your task description. Inspect the repo before writing.
2. Claim your task on the shared board (`team_task_*`) before starting; complete it only when your
   deliverables compile, tests pass, and you have run `pnpm typecheck`.
3. Stay inside your write scope. Small shared edits → ask the Lead.
4. Run `pnpm typecheck` and relevant tests before reporting. Do not report success without evidence.
5. Report back concisely: what changed (files), what was verified (commands + result), what is blocked,
   and what the Lead should integrate next. No prose padding.
6. UI work must be visually checked: after the app runs, capture/inspect the actual screen; do not claim
   "looks good" without seeing it (Playwright screenshot or the Lead's dev server).
7. Never git commit, never install packages, never edit root configs or contracts.
8. If AI output or a provider is involved, always label unverified states honestly in the UI.

## Milestone map

| Milestone | Content |
|---|---|
| M0 | scaffold, contracts, Electron window, fixtures, team stand-up (Lead) |
| M1 | design tokens + Home + Editor screens (Gate A: owner approval) |
| M2 | editor core: timeline model/store/commands/renderer/preview/save/undo (Windows dev build) |
| M3 | media engine: import/probe/decode, audio, export MP4 + Windows installer (Gate B: owner tries build) |
| M4 | AI: providers/keys/settings, agent panel, plan review/apply, keyless styles |
| M5 | analysis + Auto Clips + smart reframe + captions + motion templates + AI motion generation |
| M6 | Android shell + touch layout + on-device verification; Linux CI builds |
| M7 | hardening, performance, docs, release v2.0.0 |

Each milestone ships with evidence: commands run, test output, screenshots, exported files + `ffprobe`
output, installer/APK paths.
