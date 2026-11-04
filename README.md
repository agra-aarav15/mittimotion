# MittiMotion

**A free, local-first AI video editor for Windows, Linux and Android.**

Import footage. Type the edit you want — or click a style. MittiMotion builds an editable timeline with
cuts, captions, transitions and motion graphics, then you refine every frame by hand. No account, no
cloud, no subscription, no upload. Bring your own AI key from any provider; it stays on your device.

> **Status: v2 rebuild in progress.** The v0.1 in-browser editor is archived at git tag `v0.1.0`.
> v2 is being rebuilt from scratch as a local-first desktop/mobile app. Until v2 ships, the code in
> `main` is under construction and not yet a usable editor.

## What v2 is

- **Real manual editing** — multi-track timeline, trim/split/ripple, speed, transitions, keyframed
  transforms, colour, text and shapes, captions, audio mixing, undo/redo, project files.
- **AI editing agent** — any provider key (OpenAI-compatible + custom base URL, Gemini, Anthropic,
  local models), free models first-class. Plans are validated JSON edits the user reviews before
  applying, and every AI edit is one undo step.
- **Motion graphics** — hand-designed deterministic templates plus AI-generated motion graphics
  (titles, lower thirds, callouts, counters, end cards) that render identically in preview and export.
- **Auto Clips** — long video in, vertical captioned clips out, with smart reframe and motion titles.
- **Local-first** — no servers, no accounts, no telemetry. H.264/AAC MP4 export via WebCodecs.

## Development

```bash
pnpm install
pnpm dev            # http://127.0.0.1:5174
pnpm dev:desktop    # Vite + Electron window
pnpm typecheck
pnpm test
pnpm fixtures       # generate test media with ffmpeg
```

See [docs/BUILD.md](docs/BUILD.md) for the engineering contract, and the approved v2 build plan for scope.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).
