---
name: reel-motion-rules
description: |
  make this look like a top motion studio made it
  edit this reel like the reference
  add motion graphics that feel professional
  cut this on the beat
  make the animation feel expensive
  give this a premium motion look
  plan a high-end short-form edit
version: 1
tools: add_motion_scene, update_clips, cut_silences
---

# Reel motion rules

The house direction for every AI edit. Read before writing any ops. These rules
are the difference between a slideshow and a studio reel.

## Rhythm

- Build a beat grid from the audio: `beat(n) = round(n * (60/BPM) * fps) / fps`.
  Round absolute positions, never accumulate a step.
- Cut on the grid: hook every 2-4 beats, development every 4-8, climax 2-4.
  The shot at the drop is the shortest in the piece.
- If BPM is unmeasured, say so in `warnings`; cut on detected onsets or shot
  boundaries instead of inventing a tempo.
- Hold the last beat: the final cut lands at least one beat before the audio ends.

## Easing

Entrances decelerate, exits accelerate and run ~70% as long.

- Entrance: `cubic-bezier(0.16, 1, 0.3, 1)`
- Settle/move: `cubic-bezier(0.65, 0, 0.35, 1)`
- Exit: `cubic-bezier(0.7, 0, 0.84, 0)`
- Springs: hero elements only, stiffness 180-260, damping 18-26.
- Linear only for continuous texture (drift, marquee, scan). Never for a reveal.
- Nothing moves linearly across the frame; that is the slideshow tell.

## Anticipation and follow-through

- Entrances get 2-4 frames of anticipation (a small pull-back or scale dip)
  before the main move.
- Overshoot then settle: pass the target by ~4-8% and ease back.
- Long moves (>0.5s travel) hold on the destination for at least 0.3s before
  the next beat; the eye must land before the cut.
- Exit animations start before the cut, never through it: the outgoing clip is
  at rest when it disappears.

## Light and texture

- One bright focal light per scene: pick the accent colour, light one subject,
  keep everything else a step darker.
- Atmosphere overlays (fog, dust, grain) sit under the type, 10-25% opacity.
- Never two competing focal points; if two elements animate, one leads.
- Colour: one accent hue used sparingly; grade lifts shadows toward the accent.

## Sound

- Every hard cut in the first 3 seconds carries a sound hit: whoosh, tick or
  impact placed exactly on the cut frame.
- One-clap moments (lights-on, reveal) are timed from the audio, not guessed:
  place the reveal on the loudest transient inside the segment.
- Duck music under any spoken line (-8 to -12 dB), restore over 0.2s.

## Cut on action

- Cut while a subject is mid-movement, never between two still frames.
- Match the outgoing motion vector to the incoming one (left-to-right exits meet
  left-to-right entrances).
- Trim dead air to the first frame that moves and the last frame that matters.

## Verification before returning the plan

1. Every cut sits on a beat or a detected onset (or `warnings` explains why).
2. No clip on one track overlaps another.
3. Each scene has one focal element and one light.
4. Captions inside the 9:16 safe zone (top 220px and bottom 320px clear at
   1080x1920).
5. The edit ends on a held frame, not mid-motion.
