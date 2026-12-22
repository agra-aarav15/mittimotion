# MittiMotion skill library

First-party directing skills for the AI Director. The description block in each
`SKILL.md` frontmatter is the trigger list: the literal user phrasings that should select
it. That list is the cheap always-loaded surface - the body is only pulled in when a skill
is selected (agent) or requested (MCP prompt).

Selection rules live in `src/ai/skills/selector.ts`: an explicit name or `@mention`
hard-selects, otherwise a skill is scored by trigger-phrase hits and then by overlap with
the tool the planner is about to call. At most two skills are injected per request, and
the total injected text stays under the token budget. Every skill body must stay under
6 KB; the size guard is enforced by `src/ai/__tests__/skills.test.ts`.

| Skill | Use it for | Tools it pairs with |
| --- | --- | --- |
| `motion-timing-and-easing` | Duration bands, cubic-bezier values, 40-80ms stagger under a 700ms total cap. | add_motion_scene, update_clips |
| `motion-direction` | One motion language per piece; hero/support/texture tiers; the restraint pass. | add_motion_scene, apply_color_look |
| `beat-sync-cuts` | `frames_per_beat = (60/BPM)*fps`, cuts on 2/4/8-beat phrases, speed ramps that land on the drop. | cut_silences, update_clips |
| `narrative-pacing-arc` | Establish/develop/climax/resolve shares, with shot lengths that shorten into the climax. | add_motion_scene, update_clips |
| `deterministic-scene-authoring` | Every frame a pure function of (frame, seed); no wall-clock, no unseeded randomness, clamped interpolation. | add_motion_scene, validate_frames |
| `deliver-and-verify-loop` | Start/mid/end stills, contact sheet, measured WxH/fps/duration before calling a render done. | validate_frames |
| `vertical-safe-area` | 9:16 and 4:5 safe zones, overflow handling, cross-aspect delivery. | add_motion_scene, add_captions |
| `kinetic-typography` | Reveal mode choice, karaoke word windows, `maxWidth` and reading speed. | add_motion_scene |
| `caption-word-sync` | Word-level cue windows derived from speech, plus the 80ms drift budget. | add_captions |
| `data-to-chart` | Exact numbers on every frame, labels recomputed from the series, no interpolation drift. | add_motion_scene |
| `reel-motion-rules` | The house rules every AI edit is planned against: beat grid, easing curves, anticipation, one focal light, sound hits, cut on action. | add_motion_scene, update_clips, cut_silences |

## Layout

```
skills/
  README.md              this index
  <slug>/SKILL.md        frontmatter (name, description, version, tools) + body
  <slug>/references/*.md deeper material, loaded only when the body links it
```

## Frontmatter schema

```yaml
---
name: <slug matching the directory name>
description: |        # one trigger phrase per line, at least 3
  <user phrasing>
version: 1            # digits with up to two dot groups
tools: add_motion_scene, update_clips   # optional, agent tool names
---
```

Unknown keys, a missing key, a name that disagrees with the directory, fewer than three
trigger phrases, or a body over 6 KB all fail the load loudly rather than dropping the
skill. The same parser rules are implemented for the renderer bundle
(`src/ai/skills/types.ts`, Vite `?raw` imports) and for the MCP server
(`electron/skills.mjs`, read from disk).
