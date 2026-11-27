---
name: deterministic-scene-authoring
description: |
  the render flickers between frames
  make the scene deterministic
  the same frame looks different each time
  remove randomness from the scene
  the preview does not match the export
  make this scene reproducible
  the particles jump around
version: 1
tools: add_motion_scene, validate_frames
---

# Deterministic scene authoring

Use this when a scene must render identically in the browser preview, the headless frame
check and the final export. The scene-spec and script-module contracts in the system
prompt define the payload shape; this skill covers the purity guarantee those contracts
assume.

## The invariant

Every frame is a pure function of `(frame, seed)`:

```
frame -> { visuals }
```

Nothing else may influence the output. Write it as a mental test: rendering frame 240
twice, in any order, on any machine, must produce byte-identical pixels.

## Forbidden inputs

- `Date.now()`, `performance.now()`, `new Date()` - time comes from `frame / fps`.
- `Math.random()` and any seeded-but-global source - use the seeded generator the script
  contract exposes, created once per scene from the declared seed.
- `setTimeout`, `setInterval`, `requestAnimationFrame`, animation loops driven by
  wall-clock deltas.
- Module-level mutable state that accumulates (`state.t += dt`). Recompute from `t`.
- Iteration-order dependence: `Object.keys` order, `Set`/`Map` insertion order, and
  locale-sensitive calls such as `toLocaleString`, `localeCompare` or date formatting with
  a default locale.
- Network, DOM, font loading, and anything read from the environment.

## Clamp and quantize

1. Clamp every interpolation result to its declared range before drawing, and clamp the
   eased progress to `0..1` so a spring cannot overshoot past the layout box.
2. Round geometry to whole pixels at the final draw step only, never in the interpolation
   chain, so intermediate maths stays precise.
3. Quantize randomness once per scene: derive particle positions from `rng(seed)` at
   layout time, not per frame, so they cannot re-roll.
4. Keep durations in frames internally and convert to seconds exactly once, at the
   boundary the contract expects.

## Verification

- Render the same frame twice and compare hashes; they must match.
- Render frame 0 and the last frame: neither may be blank, and they must differ.
- Render with two different seeds: layout may differ, timing bands may not.
- Check that scrubbing backwards produces the same pixels as scrubbing forwards.
