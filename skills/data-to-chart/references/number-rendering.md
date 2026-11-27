# Number rendering

Deeper reference for `data-to-chart`. Loaded only when the body asks for it.

## Formatting table

| Source precision | Display | Example |
| --- | --- | --- |
| integer | no decimals, comma groups | `12,480` |
| one decimal | one decimal, always | `3.5` |
| percentage, integer source | no decimals, `%` as its own element | `42` |
| percentage, decimal source | one decimal | `42.5` |
| very large | scaled unit plus exact value in caption | `1.4M` (`1,428,900`) |

## Rounding rules that keep label and geometry in agreement

1. Choose `decimals` once, from the source data, and use the same value for the axis, the
   label and the tooltip.
2. Round half away from zero, once, at the moment of display. Do not round in the
   interpolation chain.
3. When a label is scaled (`1.4M`), the threshold that switches from `999,999` to `1.0M`
   must be applied to the rounded value, so the display never shows `1,000.0K`.
4. The last-frame assertion compares the formatted label against the declared value after
   the same rounding step, so exact equality is checkable.

## Axis guidance

- Three to five ticks. More ticks than bars is noise.
- Start a bar axis at zero. Start a line axis at the data minimum minus 10% of range, and
  label it so a zoomed baseline is never mistaken for a zero baseline.
- Label the unit once on the axis, not on every tick.
