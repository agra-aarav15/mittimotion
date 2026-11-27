---
name: vertical-safe-area
description: |
  make this for tiktok
  my captions get cut off on reels
  give me a 9:16 version
  the text is too close to the edge
  make this fit a phone screen
  it gets cropped in the feed
  make a 4:5 cut
version: 1
tools: add_motion_scene, add_captions
---

# Vertical safe area

Use this whenever the delivery frame is taller than it is wide. A 1080x1920 frame looks
like it has more room than it does: the platform draws chrome over the top, captions or a
call to action over the bottom, and the feed may crop the sides during playback.

## Safe zones

Work from the frame's own pixels, and treat the design space as the contract defines it.

| Frame | Keep critical content inside | Reserved |
| --- | --- | --- |
| 9:16 (1080x1920) | 84% of width, centred; 10% to 82% of height | Top 10% for platform chrome, bottom 18% for captions/CTA |
| 4:5 (1080x1350) | 88% of width, centred; 8% to 86% of height | Top 8%, bottom 14% |
| 1:1 (1080x1080) | 86% of width; 8% to 88% of height | Top and bottom 8% |

The centre band between 30% and 60% of height is the only region guaranteed readable in
every feed crop. Put the hero headline there; never put it in the top or bottom decile.

## Text rules

- Captions: maximum three lines at 9:16 and two at 4:5, at 4-6% of frame height per line.
- A single headline may occupy at most two lines at 9:16; longer copy is a design error,
  not a font-size problem.
- Minimum legible size is 28px at 1080 width on the short edge of the text box. Below
  that, shorten the copy instead of shrinking further.
- Keep a 0.75 line-height gap between stacked text blocks, and never let a card's border
  pass within 24px of a text box.

## Overflow handling

1. Measure the longest string that can appear - real names, real numbers, the worst-case
   caption - not the design string.
2. Constrain the text box with the contract's `maxWidth` option before changing the font
   size, so the wrap point is deliberate.
3. If it still overflows, reduce font size in whole steps down to the 28px floor.
4. If it still overflows at the floor, cut words. Never let the renderer clip a glyph.
5. Re-check after any palette or layout change: a wider typeface may overflow a box that
   previously fit.

## Cross-aspect delivery

When the same piece ships at 16:9 and 9:16, keep the layout decisions in one place and
switch the safe-zone table per aspect rather than hand-nudging each scene. Re-render the
vertical cut and inspect the contact sheet at phone scale before calling it done.
