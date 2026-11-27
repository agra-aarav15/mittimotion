---
name: data-to-chart
description: |
  turn these numbers into a chart
  the counter lands on the wrong value
  chart the growth rate
  show this metric over time
  the bar heights do not match the data
  animate a number up to the total
  make a graph from this table
version: 1
tools: add_motion_scene
---

# Data to chart

Use this for any scene whose subject is a number. Charts fail in two ways: the geometry
does not match the data, or the label disagrees with the geometry on some middle frame.
Both are avoidable with one rule: derive everything from the declared series, every frame.

## The single source of truth

Declare the series once as an array of exact values, then compute:

```
valueAt(p)  = interpolate the declared series at progress p   // p in 0..1
labelAt(p)  = format(valueAt(p), decimals)
geometry(t) = map(valueAt(p), [min, max], [0, extent])
```

The label is recomputed from `valueAt(p)` on every frame. It is never a separate tween,
never a pre-baked string, and never rounded for display and then used for geometry.

## No interpolation drift

- The final frame must display exactly the last declared value, and the tallest geometry
  must correspond to the maximum declared value - not to a smoothed approximation.
- A chart may not draw a value outside the declared range at any frame. Clamp the easing,
  not the data.
- Interpolate between adjacent declared points only; never fit a curve that overshoots the
  series. Overshoot is how a "revenue" line briefly shows a number the business never had.
- Counters and charts in the same scene must use the same series and the same progress.
  Two animated numbers that reach their targets on different frames look broken.

## Formatting

- Format with fixed, locale-independent rules: group thousands with a comma, always show
  the declared number of decimals, attach the unit as a separate styled element.
- Large values use a single scaled unit (`1.4M`) with the exact figure available in the
  caption or subtitle, so precision is not lost for the reader who wants it.
- Percentages are shown to one decimal only when the source data has that precision.
- Units never animate; only the number does. See
  [number rendering](references/number-rendering.md) for the formatting table and the
  rounding rules that keep label and geometry in agreement.

## Frame checks

Render the first, middle and last frame of the scene and assert:

1. Label at 0% equals the first declared value (after rounding).
2. Label at 100% equals the last declared value, exactly.
3. Label sequence is monotonic when the series is monotonic, with no backwards step.
4. Bar heights or point positions at 50% lie between the neighbouring declared values.

Report the series, the decimals used, and the values observed at 0%, 50% and 100%.
