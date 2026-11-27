---
name: beat-sync-cuts
description: |
  cut this to the beat
  sync the clips to the music
  what bpm is this track
  land the transition on the drop
  the edit feels off the music
  cut on the drum hits
  make the cuts land with the song
version: 1
tools: cut_silences, update_clips
---

# Beat-sync cuts

Use this when a piece cuts to music. Guessing a grid by ear produces cuts that drift a
frame or two across a minute; computing the grid removes the drift entirely.

## The grid

```
frames_per_beat = (60 / BPM) * fps
beat_time(n)     = round(n * (60 / BPM) * fps) / fps
```

Compute every cut from the integer beat index, never by adding `frames_per_beat` to the
previous cut - rounding the step accumulates error, rounding the absolute position does
not. At 120 BPM and 30fps the beat is 15 frames exactly; at 92 BPM it is 19.57 frames, so
consecutive cuts land on 20, 39, 59, 78... and never drift off the track.

If BPM is unknown, do not invent one. Estimate from the audio if an analysis pass exists,
otherwise cut on the strongest transients you can detect and say the BPM was not
measured. Ask for the number when the piece is longer than one phrase.

## Phrase structure

Music groups in fours, so cut on 2, 4 or 8-beat phrases:

- 2-beat cuts: hook and climax only. Three or four in a row is the maximum before it
  reads as a stutter.
- 4-beat cuts: the default for a development section.
- 8-beat cuts: establishing shots and holds; never for two shots in a row unless the
  second one adds information.

Scene length in beats: hook 4, development 8 (repeated), climax 2-4, resolve 4. The sum
must equal the track length in beats; adjust the development, never the resolve.

## Speed ramp on the drop

A ramp that lands late is worse than no ramp.

1. Start the ramp at least 3-4 frames before the drop and ease in over that run.
2. Hold the peak speed through the drop frame, not into it.
3. Land the ramp-out exactly on a beat index - `beat_time(n)` from the grid, not
   `drop + 0.5s`.
4. Never ramp out through a cut; the outgoing clip should be at a constant speed when it
   disappears.
5. Keep the peak speed modest (1.6x-2.2x). Above that, motion blur becomes smear.

## Before you ship

- Every cut is within one frame of a multiple of 4 beats, or is a deliberate 2-beat
  accent in the hook or climax.
- The drop frame carries the shortest shot in the piece.
- The final cut lands at least one beat before the music ends, so the last frame holds.
- Report the BPM, the fps and the cut list in beats, so the next edit can be checked.
