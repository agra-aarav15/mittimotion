# MittiMotion — Build Brief 2026 (read this first)

Single source of truth for the current build push. If this file and a task
description disagree, **this file wins**; if something is truly ambiguous,
message the Lead instead of guessing.

---

## 0. Non-negotiables

- **Do not invent features, claims or data.** If something is not wired, it
  says so in the UI.
- **No `any`, no `@ts-ignore`, no `@ts-expect-error`.** Typecheck must pass.
- **Do not commit.** The Lead reviews the final diff.
- **Only write files inside your assigned write scope.** Overlap causes lost
  work. If you need a file outside your scope, message the Lead.
- **Do not add npm dependencies.** Everything must work with what is installed.
- Keep `pnpm test` at **383 passing** (do not weaken tests to make them pass;
  if a test is genuinely wrong, report it to the Lead).

---

## 1. Design direction — "Rounded Cinematic Pro-Tool"

The interface today is *skeletal and boxy*. Root causes, verified in
`src/design/tokens.css`:

| Problem | Current value | Why it reads as broken |
| --- | --- | --- |
| Almost no rounding | `--radius-xs: 2px`, `--radius-sm: 4px`, `--radius: 6px` | Every surface is a hard rectangle |
| No elevation | *no shadow tokens exist at all* | Panels cannot float; nothing has depth |
| No accent colour | monochrome ink/paper only | Nothing can read as branded or alive |
| No surface warmth | pure `#080808` / `#0f0f0f` | Cold, flat, unfinished |

**The fix — in three words: round, lift, warm.**

- **Round.** Radius ladder `8 / 12 / 16 / 24 / pill`. Cards and panels get
  12–16, dialogs 24, inner elements use *nested* radius (outer minus padding).
  Never `3px` next to a `16px` parent.
- **Lift.** A real 3-level elevation system using neutral shadows (never pure
  black, never coloured glow). Depth comes from
  **surface ladder + shadow + hairline top-highlight** together.
- **Neutral graphite.** Surfaces are a neutral dark ramp (`#0b0b0c → #131315 →
  #1a1a1d → #232328`) with the faintest cool cast, and text leans warm-paper so
  the dark never reads blue. This is what separates a grading suite from a
  spreadsheet. Sample any pixel of the chrome: it must be grey, not tinted.

### One accent — "Scope Cyan", with off-white primary actions

The accent comes from the instruments in the room, not from a trend: the trace
on a waveform monitor. It is a **single** accent, used rarely. Primary actions
are deliberately **not** coloured — they are off-white from the ramp, so the
brightest thing on a screen is the one action that matters. This is what stops
the interface from reading as black-plus-one-colour.

| Token | Value | Its ONLY job |
| --- | --- | --- |
| `--accent` | `#45C8DE` (instrument cyan) | Selection, active tool, progress, the one live figure |
| `--accent-soft` | `rgba(69,200,222,0.14)` | Tinted fills behind the accent |
| `--accent-line` | `rgba(69,200,222,0.34)` | Hairline on an accent-tinted surface |
| `--accent-ink` | `#05242B` | Text on an accent fill |
| `--frost` | `#E9EDF1` | Primary buttons and the primary action only |
| `--frost-ink` | `#0B0D0F` | Text on frost |
| `--ring` | `rgba(69,200,222,0.65)` | Keyboard focus ring |

Contrast: accent on surface-2 is **9.4:1**, frost ink on frost is **17:1**, so
both pass WCAG AAA for text.

**Banned, permanently:**
- Gold/amber as an accent ("tungsten" is retired: it made every screen read as
  black-and-gold bicolor). `--warning` keeps amber because it means something.
- Purple, violet, indigo, magenta — the universal AI-slop signal.
- Any gradient that crosses hues (blue→purple→pink).
- Gradient text.
- Coloured neon glows, coloured shadows, radial colour washes behind content.
- Blue-violet "AI" gradients of any kind.

A neutral gradient *within one tone* is allowed for a single subtle
top-highlight on a surface. Nothing else.

---

## 2. What is being built in this push

### A. UI redesign (Lead owns)

Redesign tokens, primitives and all screens. Scope of files:
`src/design/**`, `src/ui/primitives/primitives.css`, `src/ui/editor/editor.css`,
`src/ui/screens/screens.css`, `src/ui/shell/shell.css`, other `*.css` under
`src/ui/`.

**Also fix a real bug:** at a 1600px viewport `#/editor` renders 1632px wide —
horizontal overflow. Reproduce with `node scripts/verify-errors.mjs`.

### B. CLI providers (cli-backend + cli-ui)

Many providers have no HTTP API but ship a CLI (`claude`, `gemini`, `codex`,
`ollama`, `llm`, `aichat`). The user wants to add a provider by typing a
**command** and have the app ping it and use it.

**Where it can work:** only the Electron desktop build can spawn processes.
A browser tab cannot. So:

- `src/platform/types.ts` gets an optional `runCli(request)` capability.
- The Electron bridge implements it with `child_process.spawn` using an
  **argument array, never `shell: true`**.
- The web bridge reports `canRunCli: false` and the Settings UI explains why
  in plain words.

**Security rules, mandatory:**
- `spawn(command, argsArray, { shell: false })` — never build a shell string.
- Hard timeout (default 120s, configurable), hard stdout/stderr cap (e.g. 2MB).
- Kill the whole process tree on abort/timeout.
- Never log the command's environment or any API key.
- Never write the command into a project file.

### C. AutoCut — chat-directed full-length edit (autocut-engine + autocut-ui)

Filmora's AutoCut takes a long video and produces a finished cut. Here it is
**conversational**: the user writes something like _"cut me a 60s reel of the
best parts"_, and the app plans and applies a real `EditPlan`.

Pipeline:
1. **Understand the source** — transcript with timestamps, shot boundaries,
   audio energy/silence. Reuse what exists in `src/ai/analysis/**`; do not
   re-implement decoding.
2. **Plan** — send the analysis summary + the user's instruction to a planner
   model, constrained to emit an `EditPlan` (already validated with zod in
   `src/ai/planner.ts` / `src/ai/planValidate.ts`). Reuse the repair loop.
3. **Apply** — commit via the existing store command layer, so it is undoable
   in one step.
4. **Be honest** — with no provider configured, the UI says what is missing and
   offers the fix. It must never fabricate media or fake a successful cut.

**Free-model path is the point.** The feature must work with free tiers
(Gemini free tier, OpenRouter `:free` models), local Ollama, and CLI providers.

---

## 2D. THE CLI BRIDGE CONTRACT — agreed, do not deviate

Two agents implement two halves of this. **This shape is frozen.** If you need
it changed, message the Lead; do not change it unilaterally.

```ts
// src/platform/types.ts  (cli-backend owns this addition to the Lead-owned file)

/** One invocation of a local CLI as an AI provider. */
export interface CliRunRequest {
  /** executable only, e.g. "claude", "gemini", "ollama". No shell syntax. */
  command: string;
  /** argument vector. May contain the literal token "{prompt}". */
  args: string[];
  /** how the prompt reaches the process */
  promptMode: 'stdin' | 'arg';
  /** the prompt text itself */
  prompt: string;
  /** working directory; defaults to the app's cwd */
  cwd?: string;
  /** milliseconds; defaults to 120_000, hard max 600_000 */
  timeoutMs?: number;
}

export interface CliRunResult {
  ok: boolean;
  /** exit code, or null when killed/timed out */
  code: number | null;
  stdout: string;
  stderr: string;
  /** true when the timeout or an abort killed it */
  timedOut: boolean;
  /** wall clock milliseconds */
  durationMs: number;
}

/** Optional on PlatformBridge. Absent/false ⇒ this platform cannot run CLIs. */
export interface CliCapability {
  canRunCli: boolean;
  /** plain-language reason when canRunCli is false */
  cliReason?: string;
  runCli(request: CliRunRequest): Promise<CliRunResult>;
  /** run a harmless version probe to prove the CLI exists */
  pingCli(command: string, pingArgs?: string[]): Promise<CliRunResult>;
}
```

Runtime rules — these are security requirements, not preferences:

- `spawn(command, args, { shell: false, windowsHide: true })`. **Never** a
  shell string, never `shell: true`, never interpolating the prompt into a
  command line that a shell will parse.
- Reject a `command` containing any of `` ; & | > < ` $ ( ) { } `` or whitespace.
- Cap stdout at 2 MB and stderr at 256 KB; on overflow kill and return a
  structured error rather than buffering forever.
- On timeout or abort, kill the **entire process tree**
  (`taskkill /pid <pid> /T /F` on Windows, `process.kill(-pid)` elsewhere).
- Never log the child's environment or any secret.
- Web and Capacitor bridges: `canRunCli: false`, reason
  `"CLI providers need the desktop build — a browser tab cannot run local commands."`

## 3. Contracts the Lead owns — do not edit

- `src/core/types.ts`, `src/core/schema.ts`, `src/core/renderer.ts`
- `src/ai/types.ts`
- `src/platform/types.ts` — **exception:** `cli-backend` may add the optional
  `runCli` capability to this file, and only that.
- `package.json`

---

## 4. How to prove your work

Run and paste the actual output — never a summary of it:

```bash
pnpm exec tsc --noEmit      # must be silent
pnpm test                   # must be 383 passing
pnpm run build:web          # must succeed
node scripts/verify-errors.mjs   # every route OK, no overflow
```

Report: files changed, command output, anything you could not do and why.