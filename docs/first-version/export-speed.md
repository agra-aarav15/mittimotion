# Browser export speed: before and after

Same 20 s project for every run: the 3 test fixtures imported in a blank project, one AI
sentence ("make a 20 second hype cut from these clips") applied -> 19 clips, 20.00 s,
1080x1920. Event: export with the built-in (browser) encoder, preset Vertical 1080p:
H.264 High, 12 Mbps target, AAC 128 kbps, 30 fps, 1080x1920. Browser: headless Chromium
(Playwright) against the dev server at http://127.0.0.1:5174. Wall time is measured from
the Export button click to the finished download.

## Results

| Run | Wall time | decode | encode | render | audio | mux | File |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Before (`timing-baseline.json` / `timing-baseline.log`) | **153.0 s** | 138.2 s | 9.8 s | 3.4 s | 0.8 s | 0.2 s | `bench-baseline-1080x1920.mp4`, 16,312,004 bytes |
| After (`timing-final.json` / `timing-final.log`) | **28.5 s** | 13.9 s | 10.1 s | 3.4 s | 0.5 s | 0.1 s | `bench-final-1080x1920.mp4`, 16,365,516 bytes |
| After, full probe run (`timing-probe.json`) | **26.4 s** | 12.3 s | 9.7 s | 3.3 s | 0.5 s | 0.1 s | `mittimotion-1080x1920.mp4`, 16,365,516 bytes |

5.4x faster for the benchmark run; 5.8x in the probe run. Decode went from 90% of the
time to about half. Machine load moves encode/render by a few seconds; under load runs
landed between 28 s and 45 s, still under the 60 s target.

Output checks on `mittimotion-1080x1920.mp4` (the probe export):

- H.264 High, 1080x1920, 30/1 fps, video bitrate 6.42 Mbps (VBR, 12 Mbps target), AAC LC 128 kbps
- duration 20.01 s, 600 frames, 16,365,516 bytes
- `ffmpeg -v error -i file -f null -` -> exit 0, 0 bytes of errors

The landscape preset from the same probe (`mittimotion-1920x1080.mp4`) is also clean:
1920x1080 H.264 High 30 fps, AAC 128 kbps, 20.01 s, 20,659,183 bytes, decode exit 0.

## What changed

`src/media/decode.ts`: export mode used to call `CanvasSink.getCanvas(t)` for every
frame of every clip. Each call starts a new WebCodecs decoder and decodes from the
previous key frame, so a 600-frame export decoded the same packets hundreds of times.
Export mode now uses one long-lived decode cursor per media asset
(`ExportFrameReader` over `CanvasSink.canvases()`):

- one decoder per asset stays open and walks forward one frame per request (the sink
  pre-decodes ahead); a frame is drawn to a pool canvas only when pulled
- the last 6 decoded frames stay buffered, so two timeline frames on the same source
  frame share one decode
- the stream restarts only when the timeline jumps back or ahead by more than 1 s
- the pool has 8 canvases, so a frame handed to the compositor is never overwritten
  before it is drawn

`src/export/mp4.ts`: the exporter reports where the time went (`ExportProfile`:
audio / decode / render / encode / mux / total) through the optional `onProfile`
callback; `ExportScreen` logs it in dev. Nothing else about the encoder changed: same
codec, bitrate target, key frame interval, latency mode, fps and resolution.

## Tried and rejected

- `hardwareAcceleration: 'prefer-hardware'` on the encoder: in this headless Chromium
  the export stalled and wrote no file within 9 minutes. Removed.
- `hardwareAcceleration: 'prefer-hardware'` on the decoder: the decoder produced no
  frames (1 MB file of black, 0 pulls). Removed.
- Prefetching the next frame during `videoTrack.add()`: no wall-time gain and a
  `VideoSample` garbage-collected warning on the console. Removed.
- Handing the decoded `VideoFrame` straight to the compositor instead of a pool
  canvas: render went from 3.4 s to 31.9 s. Removed.

## Quality check (before vs after)

`ffmpeg ... -lavfi "[0:v][1:v]ssim"` between `bench-baseline-1080x1920.mp4` and
`bench-final-1080x1920.mp4`: SSIM All 0.9965 (Y 0.9952). 593 of 600 frames match
closely; 7 frames differ at slide transitions (around 11 s, 14.7 s and 19 s). Frame
strips `strip-base-*.jpg` / `strip-final-*.jpg` show why: the old export drew a black
hole where the outgoing clip should be during the slide, because its frame was not in
the old cache; the new export draws the outgoing frame. Same codec/bitrate/fps/size,
no quality loss.

## Checks that now guard this

- `scripts/first-version-probe.mjs`: new check "20s browser export is under 60s"
  (`EXPORT_TARGET_MS = 60000`); fails if the 20 s browser export takes 60 s or more.
  Run result: `probe.log` 22/22 PASS (export 26.4 s wall).
- `scripts/long-flow-probe.mjs`: longer clips in `fixtures/` (22 s, 18 s, 16 s), import,
  reload, AI cut "make a 25 second hype cut from these clips" -> 25.00 s, export
  1080x1920 and 1920x1080, ffmpeg decode and frame extraction. Run result:
  `long-flow.log` 22/22 PASS (vertical 35.1 s, landscape 37.1 s, both 25.00 s, decode
  clean, captions burned in: `long-frame-*-1s.jpg`, `long-frame-*-14s.jpg`).
- `scripts/export-bench.mjs <tag> [--presets vertical,landscape]`: repeatable wall-time
  + profile benchmark used for the before/after numbers above.
- `scripts/long-fixtures.mjs`: regenerates `fixtures/fairway-long-{a,b,c}.mp4`.

## Proof files in this folder

- `timing-baseline.json`, `timing-final.json`, `timing-probe.json`, `timing-long.json`, `timing-*.log`
- `bench-baseline-1080x1920.mp4`, `bench-final-1080x1920.mp4`
- `mittimotion-1080x1920.mp4`, `mittimotion-1920x1080.mp4` (20 s cut, after)
- `long-1080x1920.mp4`, `long-1920x1080.mp4` (25 s cut, after)
- `export-frame-{vertical,vertical-14s,landscape,landscape-14s}.jpg` (frames from the 20 s exports)
- `long-frame-{vertical,landscape}-{1s,14s}.jpg` (frames from the 25 s long-set exports)
- `08-after-reload.png`, `09-export-vertical.png`, `10-export-landscape.png`,
  `long-01-imported.png`, `long-02-after-reload.png`, `long-03-ai-timeline.png`,
  `long-04-export-vertical.png`, `long-05-export-landscape.png`
- `probe-result.json`, `probe.log`, `long-flow-result.json`, `long-flow.log`
