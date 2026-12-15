# Silence cut: reference skill vs `src/ai/autocut`

Reference read: `artemnovitckii/claude-editing-skills` (`kit/reel.py`,
`skills/split-screen/build.py`). That repo has **no** `skills/pro-video-edit/`, and
`raw.githubusercontent.com` returns 404 for its `build.py`, so the comparison below is
against the standard ffmpeg `silencedetect` → `select`/`trim` pipeline as described in
the task, not against a file we could read.

1. **Detection.** ffmpeg runs one global `silencedetect=noise=<dB>:d=<sec>` pass with hand-picked constants; `src/ai/autocut/vad.ts` calibrates an adaptive noise floor per take (speech must clear it by 14 dB, `DEFAULT_SPEECH_OVER_FLOOR_DB`).
2. **Boundaries.** `select`/`trim` cuts at detected silence edges on raw sample positions; autocut keeps `TRIM_TAIL=0.11 s` after speech and `TRIM_LEAD=0.07 s` before the next word, then snaps to the 30 fps grid.
3. **Word safety.** Energy silence detection cannot see a pause inside a word; autocut receives word timings and refuses any cut leaving less than `IN_WORD_MARGIN_SEC=0.1 s` of a word on either side.
4. **Rhythm.** ffmpeg cuts every silence over the threshold; autocut requires `MIN_SILENCE=0.26 s`, keeps at least `MIN_KEEP=0.25 s`, and punches in 1.12× every second cut.
5. **Padding / verification.** Both pad both sides of speech, but autocut also enforces `MIN_CUT=0.04 s`, caps the plan at 200 ops, and returns measured islands/pauses/stats that `select`/`trim` does not report.

**Decision: no change to `src/ai/autocut/`.** The reference pipeline is not tighter (no word guard, no frame snap) and does not keep a better pad on both sides of speech than our 0.11/0.07 s pair.
