---
name: kinetic-typography
description: |
  animate this headline
  kinetic text on the hook
  make the title pop in
  the words should reveal one by one
  karaoke style heading
  typeset this title bigger
  the text animation looks cheap
version: 1
tools: add_motion_scene
---

# Kinetic typography

Use this for any scene where words are the design. The layer contract in the system
prompt lists the reveal modes and their options; this skill is about choosing among them
and timing the result so it reads.

## Choosing a reveal

| Situation | Mode | Why |
| --- | --- | --- |
| Hook of 2-5 words | Word-by-word rise, 40-60ms apart | Pace matches speech; each word lands. |
| Sentence being read | Line wipe, once per line | The eye follows the reveal instead of racing it. |
| Code, terminal, config | Typewriter per character | The convention already means "being written". |
| Soft brand or product line | Blur-in over the whole line | Gentle, no competing motion. |
| Code path only | Spring pop per word, low overshoot | Use when the SDK supports springs; keep overshoot under 4%. |

One mode per scene. Mixing a wipe with a typewriter in the same frame reads as a bug.

## Karaoke timing

- A word's active window is its speech window, taken from the caption cues or the audio
  onset; do not divide a line evenly across its words.
- The highlight must switch exactly at the word start, with no cross-fade longer than
  80ms between words.
- If captions and a karaoke headline both exist, they consume the same word windows, so
  they can never disagree.
- Leave the final word highlighted for at least 0.4s after speech ends; switching off on
  the last syllable throws the reader off the sentence.

## Layout and sizing

- Set `maxWidth` to 0.72 of frame width at 16:9 and 0.84 at 9:16 so the wrap points stay
  stable across renders.
- Maximum three lines at 9:16, two lines at 16:9. Beyond that, cut copy.
- Keep the display-to-body ratio at 2.2x or higher; a headline close in size to its
  kicker reads as a paragraph.
- Letter-spacing goes slightly negative on display sizes (-0.01em to -0.02em) and slightly
  positive on small uppercase kickers (+0.06em to +0.12em). Never both at once.
- Left-align multi-line display text. Centred display copy breaks its own line rhythm as
  lines grow.

## Reading speed

Budget 0.33s per word (about 3 words per second) for any text that is not also spoken.

- Compute `holdSeconds = words * 0.33` and keep the word fully visible for that long.
- Spoken text may move faster, but never faster than the speech itself.
- If a line needs more time than the beat has, split it across two beats rather than
  speeding up the reveal.

## Quality bar

Render a still at the moment the last word lands. If that frame cannot be read on its own,
the timing is wrong regardless of how the motion looks in playback.
