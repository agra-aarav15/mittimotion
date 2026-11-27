---
name: deliver-and-verify-loop
description: |
  check the export before I send it
  verify the render came out right
  the still frames look wrong
  prove the output duration
  did the render actually work
  grab frames from the finished video
  check the export settings
version: 1
tools: validate_frames
---

# Deliver and verify loop

Use this before telling anyone a render is done. "The file exists" is not verification;
an encode can write a valid container whose dimensions, frame rate or duration differ from
what was asked for. Measure the artifact, compare it to the request, and report the
numbers.

## What to render

1. **Three stills** - `frame 0`, `mid = round((duration / 2) * fps)`, and the last frame.
   Start, middle and end catch the three failures that matter: a blank opening, a dead
   middle, and an unresolved ending.
2. **A contact sheet** - six frames at 0%, 20%, 40%, 60%, 80% and 100%. Use it to check
   rhythm and hierarchy at a glance before watching the whole piece.
3. **The full encode** when the piece is short enough that the check is cheap. Watch it at
   normal speed once, muted, then once with sound.

See [verification checklist](references/verification-checklist.md) for the per-stage
assertions and the exact measurements to record.

## Assertions on the artifact

- **Real geometry**: read width and height from the decoded output, not from the project
  object. They must equal the requested frame exactly.
- **Real frame rate**: decoded fps equals the project fps. A mismatch means a dropped or
  duplicated frame path, not a rounding detail.
- **Real duration**: `|measured - requested| <= 1 / fps`. Anything larger is a truncated
  encode or a tail frame that never rendered.
- **Real audio** (when there is any): the last word is audible, and audio and video end
  within two frames of each other.
- **Distinctness**: at least 4 of the 6 contact-sheet frames differ from each other by
  more than a few percent of pixels. Identical frames mean a scene froze.
- **Legibility**: the longest text string in the piece is inside the safe area at the
  smallest output size, not just at the design size.

## Reporting

Report file path, measured width x height, measured fps, measured duration, and which
checks passed. If any assertion fails, say which one, quote the measured value against
the requested value, and stop - do not describe the piece as delivered. A partially
verified render is an unverified render.
