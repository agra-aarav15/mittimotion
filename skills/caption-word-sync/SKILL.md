---
name: caption-word-sync
description: |
  captions drift behind the audio
  line up the subtitles with the speech
  word by word captions
  the subtitles are out of sync
  split these captions per word
  captions flash too fast to read
  the last line hangs on screen
version: 1
tools: add_captions
---

# Caption word sync

Use this whenever captions or subtitles are timed. Even division of a phrase across its
words is the single most common reason captions feel wrong: speech is not metronomic, so
"we" and "infrastructure" cannot share a slot.

## Deriving word windows

1. Start from speech, not from the cue: take word-level timings from the audio analysis or
   the existing transcript. If only phrase-level cues exist, split them using measured
   word durations; if no measurement exists, say so rather than pretending.
2. A word window is `[start_i, start_{i+1}]` within its cue, with the last word ending at
   the cue end. Clamp every window to the cue, then to the clip.
3. Minimum word duration 0.12s and maximum 0.90s. Below the minimum the word cannot be
   read; above the maximum the caption is stale. Clamp and flag it in the report.
4. Gaps shorter than 0.12s are swallowed into the previous word. Never leave a visible
   empty caption frame inside a spoken sentence.
5. Punctuation stays attached to the word it follows; it never owns a window.

## Cue shaping

- One cue equals one thought: maximum 32 characters or 5 words per line, two lines per
  cue at 9:16, one line preferred at 16:9.
- A cue may not span a cut. Split it at the cut and let the second half start with the new
  clip.
- Do not start a cue before 0.10s into a clip; viewers need that beat to register the new
  frame before reading.
- Keep the last cue of a section on screen for at least 0.4s after the final word, then
  clear it.

## Drift check

Compare each caption word start against its audio onset and report the worst absolute
error. The budget is 80ms - about two and a half frames at 30fps - for the whole piece.

- Under 80ms: acceptable, ship it.
- 80-160ms: re-derive the word windows from the onset list; even division usually explains
  the whole error.
- Above 160ms: the transcript and the audio do not match. Fix the transcript before
  touching cue timings, and say what you found.

Also confirm the caption track ends inside the timeline: a cue that outlives the last clip
will be cut mid-word by the renderer.
