# MittiMotion — handoff prompt

Hand this whole file to your coding agent as the first message. It is everything the agent needs to know about the project, what exists today, where it must go, and the rules it must never break.

## What this project is

MittiMotion is a free, in-browser, AI-driven video editor owned by Aarav (10th grade, Prayagraj, India). It gives you a Filmora-style timeline — tracks, timestamps, a playhead, a live preview — that runs entirely in the browser with zero servers. You import your own video, and either click a built-in edit style or (with a free key) type a prompt; the AI returns an edit plan of cuts, reordering and text overlays with exact timings, and fills the timeline. Every AI edit stays fully manual afterward: drag clips, trim edges, split at the playhead, add text and shapes. It is AGPL-3.0, version 0.1.0. "Clean is the symbol."

## What exists today (be honest)

Real, working v0.1 capabilities:

- Filmora-style timeline: three fixed tracks — `v1` (video/image), `s1` (shapes/rects), `t1` (text) — with a time ruler, draggable playhead, horizontal scroll and zoom.
- Import your own video or image; click a media item to place it on `v1`.
- Two built-in edit styles that need no key and no network: **Punchy short** (title card + 3 text beats) and **Clean reel** (slow title fade + end card), in `engine.applyStyle()`.
- Optional Gemini key, pasted into the header and stored only in `localStorage` under `mitti_gemini_key`, unlocks the **"Edit with AI"** panel (`src/ai.js`, model `gemini-2.0-flash`). Gemini watches the clip and returns a plan of clips; the engine replaces the timeline with it.
- Manual editing: move clips, trim the right edge, split at the playhead, delete, add text clips and rect shapes, edit text/font size/position/opacity/fades in the inspector.
- Canvas preview is 1280x720, cover-fit, black letterbox; track order is v1 (bottom), s1, t1 (top); `fadeIn`/`fadeOut` props fade opacity.
- **Silent WebM export**: the timeline plays once while the canvas is recorded via `MediaRecorder` (`canvas.captureStream(30)`) to `mittimotion.webm`.
- **Project JSON** export saves the timeline (`{app, version:1, name, duration, media, clips}`) as editable data.

The real limits — state these plainly, never hide them:

- The render model has **only three tracks and no audio track at all**; imported video elements are forced `muted = true`. There is no sound anywhere: playback is silent and **the exported WebM has no audio track**.
- The AI path is capped at **18 MB per clip** (`MAX_BYTES` in `src/ai.js`) because the free Gemini tier takes inline video; larger files must be cut first.
- There are **no transitions, no speed change, no keyframes, and no colour controls** yet. The only motion effects are per-clip `fadeIn`/`fadeOut` opacity ramps. Colors are clamped to a tiny monochrome palette.
- **Desktop-only**: laid out for 1280px-wide screens (`styles.css`).
- Manual editing always works with no key, no account, no network.

## The vision

MittiMotion must become a **full-fledged video editing app** — it should have **all the features a manual editor has**, the way Filmora or Premiere do: multiple video tracks, audio tracks with mute and volume, transitions, speed ramps, keyframed transforms, colour grading, captions, and an export that carries picture and sound together.

At the same time, **free models must be able to do absolutely astonishing edits** — the AI path has to produce genuinely impressive results, not toy demos. A free key should be enough for scene-aware cutting, beat-synced edits, auto-captions and prompt-based re-edits that a viewer would call real editing.

All of this while keeping the honest framing that already exists: it runs **entirely in the browser, zero servers**, and manual editing works with no key, no account, no network.

## The next milestone, in small steps

Do these in order. Each step is small, verifiable, and must be finished end-to-end before the next begins.

### Step 1 — Audio (an audio track, per-clip volume, export with sound)

What to do:
- Teach `src/engine.js` to import audio as a first-class media kind (add `audio/*` alongside video/image in `addMedia`), with its own `duration`. Update the `media`/`kind` handling and `getMediaList`.
- Add an audio track to the model: extend `TRACKS` in `src/engine.js` **and** the parallel `TRACKS` array in `src/App.jsx` (they are duplicated — keep them in sync), add `a1` to the draw/track order and to the track gutter. A clip type `audio` should reference a `mediaId`, reuse `start`/`duration`/`in`, and carry `props.volume` (0–1) and `props.mute` (bool).
- Play audio in sync with the engine clock: keep an `Audio` element per audio media in the media registry; in the playback loop, start/stop/seek it like the video elements already are, and apply `volume`/`mute` from the clip under the playhead. Respect `fadeIn`/`fadeOut` as gain ramps.
- Extend export in `src/App.jsx` so the recorded WebM includes audio: build a mixed audio stream (e.g. `AudioContext` + `MediaStreamAudioDestinationNode`, or route the media elements) and combine it with `canvas.captureStream(30)` into one `MediaStream` before `new MediaRecorder(...)`. Keep the existing silent path as a fallback and label it as such.

Files: `src/engine.js`, `src/App.jsx`, `src/styles.css` (monochrome `clip-audio` styling; inspector fields for volume/mute).

Done-criterion: import an audio file, place it on the audio track, press play and hear it in sync with the video; set clip volume and mute and hear the change; click Export and open `mittimotion.webm` in a player — it plays video **and** audio in sync. If the browser cannot mix audio, the UI must say the export is silent instead of pretending otherwise.

### Step 2 — Real editing depth (transitions, speed, keyframes, colour)

What to do:
- Transitions between adjacent clips on a track: e.g. `props.transitionIn`/`transitionOut` (`'cut' | 'fade' | 'dip'` + seconds), rendered in `draw()` as opacity/black dips. Non-destructive.
- Speed change: `props.speed` on a clip; video playback uses `el.playbackRate` and the timeline duration maps source time through the speed factor.
- Keyframed transforms for text/shapes/images: allow `props.x`, `y`, `opacity` (and scale) to be either a number or an array of `{t, value}` keyframes; interpolate in `draw()`.
- Basic colour: `props.brightness`, `contrast`, `saturation` applied with `ctx.filter` around the media draw.
- All of it must live in the timeline JSON (`getClips()` / `applyPlan`) so saves and loads round-trip, and must be editable from the inspector in `src/App.jsx`.

Files: `src/engine.js` (the bulk — `sanitizeProps`, `draw`, `trimClip`, `applyPlan`), `src/App.jsx` (inspector controls).

Done-criterion: on a clip, apply a fade transition, set speed to 2x, keyframe a text position, and raise brightness — all four take effect in the preview, survive a Project-JSON save/load, and do not alter the source file.

### Step 3 — Lift the AI cap (long clips work)

What to do:
- In `src/ai.js`, stop rejecting files over 18 MB. Chunk the source into scene-aware or fixed-length windows small enough for inline upload, send each chunk to Gemini as a separate request, then reassemble the returned clips into one plan with offsets applied. Sequential requests (respect the free-tier rate limit; back off on 429).
- If a whole file still cannot be sent, fall back to sending sampled frames per window and documenting the method. Keep the plan normalized by the existing `normalizePlan`.
- Report progress to the UI (which chunk of how many) via the existing status string.

Files: `src/ai.js` (the bulk), `src/App.jsx` (progress text; remove the "under 18 MB" hint).

Done-criterion: a clip well over 18 MB with a free key produces a coherent edit plan across its full length, and the timeline spans past the first 18 MB instead of showing the old limit error.

### Step 4 — Free-model "astonishing edits"

What to do:
- **Scene-cut detection**: analyze frames on the canvas (or sampled video frames) to detect shot boundaries, and let prompts like "cut on the scene changes" use them.
- **Beat-synced cuts**: read the audio track with a WebAudio `AnalyserNode`, detect beats/energy peaks, and offer "cut on the beat".
- **Auto-captions**: send audio/frames to the model (or use its transcription) to generate timed `t1` text clips, placed automatically.
- **Prompt-based re-edits of an existing timeline**: pass the current timeline as context and let a prompt modify it (not only rebuild from scratch), e.g. "make the middle faster" or "move the title to the end".
- All of this must keep working with a free key and must not add a server.

Files: `src/ai.js`, `src/engine.js` (helpers for scene/beat detection, timeline sampling), `src/App.jsx` (prompt affordances and status).

Done-criterion: with a free key on a normal clip, you can (a) cut on detected scene changes, (b) cut on detected beats, (c) generate auto-captions that land in sync, and (d) issue a prompt that edits the existing timeline without wiping it. Each result is visibly more than a toy.

### Step 5 — Multi-track compositing and titles/overlays polish

What to do:
- Allow more than one video track (e.g. `v1`,`v2`) and real compositing order/blend modes in `draw()`, with overlays and picture-in-picture.
- Title/overlay presets and a small set of tasteful monochrome title styles, plus alignment and safe-margin guides.
- Keep everything in the timeline JSON and editable.

Files: `src/engine.js` (`TRACKS`, draw order, blend handling), `src/App.jsx` (`TRACKS` mirror, timeline gutter, inspector), `src/styles.css`.

Done-criterion: place a second video track as a picture-in-picture overlay over the first, add a title preset, and export a file where the compositing is visible and in sync.

## Standing rules (never break)

- **Monochrome UI only.** Black, white and grey. No blue, no colour accents, no 3D, no gradients, no emojis anywhere — not in code, UI, or docs. Colors entering from AI plans are filtered to the tiny monochrome `PALETTE` in `engine.js`. "Clean is the symbol."
- **Free for everyone, forever.** No servers, no accounts, no backend. Everything runs in the browser. A free key is optional and stored only in `localStorage`.
- **Honest labels only.** Never claim a feature that does not work. Say plainly when export is silent, when a file-size or model cap applies, and when something is desktop-only.
- **Minimal runtime dependencies.** Keep `src/engine.js` (engine) and `src/ai.js` (AI bridge) as framework-free plain-JS modules. The only runtime deps are React and React DOM; do not add more without a strong reason.
- **Simple enough for a 10th-grader to read and maintain.** Plain words in comments and UI. Small functions. No clever abstractions.
- **Work in small verified steps.** Run the app (`npm run dev`) and actually export a file before claiming a step is done. Do not mark anything complete on assumption.

## How to start

Run these exact commands from the project root:

```bash
cd F:\Projects\mittimotion
npm install
npm run dev      # Vite is pinned to http://localhost:5174
```

Open `http://localhost:5174`, import a short video, click "Punchy short", press play, then Export and confirm `mittimotion.webm` downloads (it will be silent — that is today's truth).

Then begin **Step 1 — Audio**. Read `src/engine.js` and `src/App.jsx` first; note that `TRACKS` is defined in both and must be kept in sync. When Step 1's done-criterion passes (an exported file with sound in sync), report back before starting Step 2.