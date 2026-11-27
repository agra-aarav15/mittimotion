# Repo adoptions — November 2026

Ten repositories were suggested as material for MittiMotion. Each was read properly — license,
file tree, and the actual source of the mechanisms that mattered — and then **re-implemented as
our own TypeScript**. No repository is vendored, no code was copied wholesale, and no runtime
dependency was added. Where a technique came from someone else's published method, it is credited
here and the numbers we use are documented next to the code.

The rule that decided every entry: a mechanism is worth taking only if it survives being described
without its author's stack. MotionClone does not (PyTorch + CUDA + unlicensed weights); the
HyperFrames seek barrier does (two hundred lines of event plumbing).

| Repository | License | Verdict | What we took |
| --- | --- | --- | --- |
| [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes) | Apache-2.0 | Adopted | Seek-completion barrier, asset-readiness gate, preview/export parity gate |
| [kajisho5/ffmpeg-skill](https://github.com/kajisho5/ffmpeg-skill) | MIT | Adopted | FFmpeg job vocabulary, three-state capability probe, progress protocol |
| [openai/whisper](https://github.com/openai/whisper) | MIT | Adopted | Model tier ladder, word-level timing plumbing |
| [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp) | Unlicense (binary is GPLv3+) | Adopted | Resolve-then-download URL import |
| [AgriciDaniel/claude-shorts](https://github.com/AgriciDaniel/claude-shorts) | MIT | Adopted | Five-dimension hook rubric, sentence boundary snapping |
| [kurbaitaev/ghost-editor](https://github.com/kurbaitaev/ghost-editor) | MIT | Adopted | Speech islands + pause classification, retake alignment, caption safe zones |
| [iart-ai/motion-skills](https://github.com/iart-ai/motion-skills) | MIT | Format only | The skill file format — the repo ships no skills |
| [zhuyansen/awesome-claude-video-skills](https://github.com/zhuyansen/awesome-claude-video-skills) | CC0 (index) | Reference | Confirmed the format; nothing to copy |
| [CloudAI-X/threejs-skills](https://github.com/CloudAI-X/threejs-skills) | MIT | Not now | Markdown reference for a future 3D backend; ships no code |
| [LPengYang/MotionClone](https://github.com/LPengYang/MotionClone) | None | Rejected | Unlicensed PyTorch research code; nothing runnable here |

## What each one actually changed

### Deterministic frame capture — HyperFrames

Two mechanisms, both folded into the existing render path rather than bolted beside it:

- `src/core/render/seekBarrier.ts` — one deduplicated `mm-seek` dispatch per target time, with a
  **synchronous** `waitUntil(hold)` window so a hold can never be registered too late, named holds
  (video frame, image decode, motion sample, texture upload), and an explicit `sourceInjected()`
  re-dispatch when a `<video>` element arrives after the seek.
- `src/core/render/readiness.ts` — a load-manager style gate that the export path awaits before it
  captures, so a frame is never written from a blank or stale texture.

Wired in `src/ui/editor/PreviewCanvas.tsx`, `src/media/decode.ts` and `src/export/mp4.ts`.
`src/core/render/__tests__/captureParity.test.ts` renders the same moment through the preview and
the export path and compares pixels — an early capture is measurably different, which is the whole
point of the barrier.

### Optional FFmpeg bridge — ffmpeg-skill

We did not adopt its Python wrappers. We adopted its discipline:

- `electron/mediaTools.mjs` — binary resolution (bundled → configured → `PATH`), a cached
  capability probe over `-encoders`/`-filters`, and an argv-only runner that streams
  `-progress pipe:1` back as throttled percent + speed. `available` / `missing` / **`unknown`** are
  three distinct states, because a parse change must never silently disable a feature.
- `src/export/ffmpegJobs.ts` — pure job builders: lossless and frame-exact trim, concat, audio
  replace with loudness normalisation (social `-14`, podcast `-16`, broadcast `-23`), subtitle
  burn-in, 9:16 reframe (crop-to-fill or blurred pad), speed change. A hardware encoder is chosen
  only when the probe proved it exists.
- `src/media/urlImport.ts` — the yt-dlp resolve-then-download planner.

**ffmpeg and yt-dlp are not bundled.** Shipping a GPL ffmpeg build or the GPLv3+ PyInstaller
`yt-dlp.exe` inside our AGPL application is legal but obligates us to ship corresponding source for
those binaries. Keeping them as externally installed, separately invoked tools keeps that boundary
where it belongs, and the UI says so plainly when a binary is absent.

### Local transcription ladder — whisper

`src/ai/analysis/localWhisper.ts` gained a typed tier table (tiny → distil-large-v3) with footprint,
speed, English-only and word-timestamp capabilities, plus a picker driven by a device hint and
available memory. Word timings now reach captions when the engine can provide them, and fall back to
segment timing when it cannot. Nothing is downloaded without an explicit user action.

### Shorts heuristics — claude-shorts and ghost-editor

- `src/ai/moments.ts` — the flat keyword score became a five-dimension rubric (hook 0.30, coherence
  0.25, emotion 0.20, value 0.15, payoff 0.10, threshold 60) with a hook-archetype table, so a
  candidate now carries its breakdown and a sentence explaining the verdict. The legacy `score`
  stays for existing callers.
- `src/ai/autocut/boundarySnap.ts` — clips start on a sentence-start word and extend to the next
  sentence end when it is within 3s, ±300ms pad, clamped to 5–60s.
- `src/ai/autocut/vad.ts` — speech islands from an adaptive floor (8th percentile + 14dB) instead of
  a fixed dBFS gate; pauses classified `silent` or `sound`; clicks under 50ms bridged.
- `src/ai/autocut/offlineSilenceCut.ts` — cuts pauses longer than 0.26s down to ~0.18s, snapped to
  the 30fps grid, with an `in_word` guard that refuses to cut inside a word.
- `src/ai/autocut/takes.ts` — local alignment over word tokens finds repeated takes of the same
  line, tolerates inflection, and prefers the later take (`people warm up`).
- `src/ai/captions/safezone.ts` — platform chrome (Reels, TikTok, Shorts) with a placement ladder
  (below the chin → above the head → lower face) and 70px hysteresis so captions stop hopping.

### Skills — the two "skill" repos

Neither repository contains skill files: one is a hub for 19 separate packs, the other is a curated
index. What they do define is the **format**, and that format is good: frontmatter whose
`description` is a literal list of user phrasings (it is the retrieval index), a body small enough
to load on demand, and `references/` linked from the body.

So we wrote our own library: ten skills under `skills/`, loaded at build time by
`src/ai/skills/index.ts` (`?raw` imports, no filesystem at runtime, works in web and Android),
selected by a pure deterministic scorer in `src/ai/skills/selector.ts` (trigger phrases first, tool
overlap second, hard cap of two, ~4k-token budget), reachable by the model through the `load_skill`
tool, and published to external clients as MCP prompts (`prompts/list` + `prompts/get`) with
`electron/skills.mjs` reading the same directory on the desktop.

Skills deliberately never restate the scene/script/component contracts in
`src/ai/motionCompiler/prompts.ts`. They add taste, timing and verification guidance only; two
copies of a JSON contract would drift and the repair prompt would then repair toward the wrong one.

### Rejected: MotionClone

No license, PyTorch + CUDA + multi-gigabyte diffusion checkpoints, and a rendering model that has no
overlap with a Canvas2D/WebGL2 compositor. The only portable idea (extract a motion fingerprint once
and reuse it as a guidance signal) is already what a motion preset is. Excluded on purpose.

### Deferred: a Three.js motion backend

`threejs-skills` is markdown, and its useful content is a list of API-rot traps for three.js r186
and WebGPURenderer. A Three.js layer would add several hundred kilobytes to the main bundle for a
capability we have not designed yet, so it stays a documented option rather than a dependency.

## Honest limits of this round

- No face detection exists, so caption placement uses the safe-area fallback band and the subject
  box is a parameter waiting for a detector; auto-reframe is not advertised as subject tracking.
- FFmpeg export is desktop-only and requires the user's own binary; web and Android keep the
  built-in encoder.
- The retake aligner has no UI surface yet: it is a tested engine, not a button.
- Pause `kind` (`silent`/`sound`) is reported but does not change the cut decision yet.
- Word timing quality depends entirely on the engine that produced the transcript.

## Verify it yourself

```bash
pnpm test            # unit + integration suite
pnpm run typecheck
pnpm run build
pnpm run mcp:smoke   # exercises the MCP server incl. the skill prompts
pnpm run cap:apk     # Android debug APK, signed and aligned
```