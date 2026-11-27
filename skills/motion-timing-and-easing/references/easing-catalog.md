# Easing catalog

Deeper reference for `motion-timing-and-easing`. Loaded only when the body asks for it.

## Spring to curve mapping

The normalized `mm.spring` helper takes `{ stiffness, damping, mass }`. When a target
engine only accepts a cubic-bezier, use the closest curve instead of inventing one:

| Feel | Spring | Curve |
| --- | --- | --- |
| Crisp settle | stiffness 260, damping 26 | `cubic-bezier(0.16, 1, 0.3, 1)` |
| Soft settle | stiffness 180, damping 22 | `cubic-bezier(0.22, 1, 0.36, 1)` |
| Weighted drop | stiffness 140, damping 18 | `cubic-bezier(0.34, 1.2, 0.64, 1)` (small overshoot) |
| Hard stop | stiffness 320, damping 32 | `cubic-bezier(0.2, 0, 0, 1)` |

Overshoot above 4% of travel is a bounce; keep it for a single hero element per piece
and never for text that is being read.

## Frame conversions

At 24fps one frame is 41.7ms; at 30fps, 33.3ms; at 60fps, 16.7ms. Round timing to whole
frames so a re-render cannot shift a landing by a sub-frame amount:

```
frames = round(seconds * fps)
seconds = frames / fps
```

A 40ms stagger is exactly one frame at 24fps and one frame at 30fps (33ms is closer than
67ms), so a stagger below 33ms is invisible on a 30fps delivery.

## Duration derivation

When a beat must fill an exact beat length `B` seconds with an entrance, a hold and an
exit: `exit = 0.3 * B`, `entrance = min(0.8, 0.45 * B)`, `hold = B - entrance - exit`.
If `hold` falls below 0.5s, shorten the exit first, then the entrance; never cut the hold
below 0.4s, because a frame grab of that beat has to be legible.
