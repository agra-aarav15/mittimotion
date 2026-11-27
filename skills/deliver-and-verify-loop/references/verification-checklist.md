# Verification checklist

Deeper reference for `deliver-and-verify-loop`. Loaded only when the body asks for it.

## Stage 1 - before rendering

- Frame settings are final: width, height, fps, background.
- Every clip's `start + duration` fits the timeline; no negative or zero durations.
- Every programmatic scene passes the 5-frame validator with zero diagnostics.
- Caption cues end no later than the last clip on their track.

## Stage 2 - frame checks

Record for each sampled frame: index, timestamp, file size, and a pixel hash. Then:

| Check | Failure looks like |
| --- | --- |
| Frame has a subject | mean luminance within 4-96% of range |
| Frame is not a duplicate | hash differs from the previous sample |
| Text is inside the safe area | bounding box of the brightest text cluster |
| Palette matches the theme | dominant hue stays in the warm band, no stray neon |

## Stage 3 - artifact checks

```
requested: WxH, fps, durationSec
measured:  probe(output) -> { width, height, fps, durationSec, frameCount }
expect:    width == W and height == H
expect:    abs(fps - fpsRequested) < 0.01
expect:    frameCount == round(durationSec * fps) +/- 1
```

## Stage 4 - delivery note

One short paragraph: what was rendered, the measured values, which checks ran, and any
check that was skipped with the reason. Never pad it with adjectives; the numbers are the
report.
