---
name: motion-timing-and-easing
description: |
  make the motion feel snappier
  how long should the hook animation be
  the entrance feels sluggish
  ease this entrance properly
  the timing feels off
  speed up the animation
  hold this frame a beat longer
version: 1
tools: add_motion_scene, update_clips
---

# Motion timing and easing

Use this when a beat is designed by feel and has to become numbers. The scene-spec,
script-module and component contracts in the system prompt define the payload shape;
this skill only supplies the timing judgement that goes inside them. Name those
contracts, never restate them.

## Duration bands

| Role | Duration | Notes |
| --- | --- | --- |
| Micro feedback (state, tick, dot) | 0.12-0.20s | Must read as instant. |
| Entrance of a support element | 0.28-0.45s | Cards, kickers, chart axes. |
| Entrance of the hero element | 0.50-0.80s | The one thing the beat is about. |
| Hold after the entrance | 0.60-1.20s | The reader needs a still frame. |
| Exit | 0.25-0.40s | Roughly 0.6x the entrance, never longer. |

Total continuous motion per beat should stay under 40% of the beat length. A 3s beat
therefore moves for about 1.2s and is still for the rest; a beat that moves for all 3s
reads as noise, not craft.

## Easing

Use these cubic-bezier values directly when the engine takes a curve:

- Entrance (decelerate in): `cubic-bezier(0.16, 1, 0.3, 1)`
- Soft premium settle: `cubic-bezier(0.22, 1, 0.36, 1)`
- Reposition / move: `cubic-bezier(0.65, 0, 0.35, 1)`
- Exit (accelerate out): `cubic-bezier(0.7, 0, 0.84, 0)`
- Snappy UI state: `cubic-bezier(0.3, 0, 0.2, 1)`

Rules that matter more than the exact curve:

1. Never ease-in an entrance. Anything arriving on screen decelerates.
2. Exits accelerate and are shorter than the entrance that introduced them.
3. Springs belong to hero elements only, with stiffness 180-260 and damping 18-26.
   Bouncing chrome looks cheap. See [easing catalog](references/easing-catalog.md) for the
   spring-to-curve mapping and the frame-count conversions.
4. Linear is reserved for continuous texture (background drift, a marquee, a scanning
   line), never for a reveal.

## Stagger

Siblings (menu rows, bento cells, list items, chart bars) enter 40-80ms apart.

- Use 40-55ms for dense groups of 5 or more items.
- Use 60-80ms for small groups of 2-4 items.
- Cap the whole staggered reveal at about 700ms: `step = min(80, 700 / (count - 1))` ms.
  Ten bars at 80ms would land the last one at 720ms, so the step shrinks instead.
- Order the stagger along reading direction (left to right, top to bottom), never by
  data value, so the eye travels once.

## Sanity checks before you ship a beat

- The hero lands inside the first 0.8s of the scene.
- Every animated layer's start + duration fits inside the scene; trim the motion, not
  the scene.
- Replay the beat at 0.25x: if two elements arrive at the same moment, offset one.
- The last 0.4s of the beat is still, so a frame grab is readable.
