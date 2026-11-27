# MittiMotion

**A free, local-first AI video editor for Windows, Linux and Android.**

Import footage. Type the edit you want — or click a style. MittiMotion builds an editable timeline with
cuts, captions, transitions and motion graphics, then you refine every frame by hand. No account, no
cloud, no subscription, no upload. Bring your own AI key from any provider; it stays on your device.

## Downloads

Grab the latest Windows `.exe` (Installer or Portable), Android `.apk`, and Linux `.AppImage` / `.deb` packages from [**GitHub Releases**](https://github.com/agra-aarav15/mittimotion/releases/latest).

## What MittiMotion includes

- **Real manual editing** — multi-track timeline with real filmstrips and waveforms, trim/split/ripple,
  drag-and-drop transitions, speed, keyframed transforms, on-canvas gizmos, colour wheels, LUTs, WebGL
  effects, scopes, text and shapes, captions, audio mixing, voiceover, undo/redo, project files.
- **AI editing agent** — any provider key (OpenAI-compatible + custom base URL, Gemini, Anthropic,
  local models, or a local CLI), free models first-class. Plans are validated JSON edits you review
  before applying, and every AI edit is one undo step.
- **Motion graphics, three ways** — deterministic scene DSL, a frozen JavaScript `mm` SDK, and
  self-contained SVG scenes, all rendered through one compositor so preview and export match. Ten
  built-in skills teach the agent timing, easing, beat-sync, safe areas and verification.
- **Auto Clips** — long video in, vertical captioned clips out: adaptive speech-island silence
  removal, retake alignment, hook scoring, sentence-boundary snapping, platform safe-zone captions.
- **Local-first** — no servers, no accounts, no telemetry. H.264/AAC MP4 export via WebCodecs, and a
  built-in MCP server so other tools can drive the editor over loopback.
- **Optional desktop power tools** — if you already have `ffmpeg` / `yt-dlp` installed, MittiMotion
  detects them and offers hardware-accelerated FFmpeg export (with loudness normalisation and subtitle
  burn-in) and paste-a-URL footage import. Both are strictly optional; nothing is bundled and the web
  and Android builds keep the built-in encoder.

The technologies borrowed from ten open-source repositories — and the two we deliberately rejected —
are documented with their licenses in [docs/REPO-ADOPTIONS.md](docs/REPO-ADOPTIONS.md).

## Development

```bash
pnpm install
pnpm dev            # http://127.0.0.1:5174
pnpm dev:desktop    # Vite + Electron window
pnpm typecheck
pnpm test
pnpm build          # typecheck + production web bundle
pnpm mcp:smoke      # exercise the built-in MCP server
pnpm cap:apk        # Android debug APK (build, sign, verify)
pnpm package:win    # Windows installer + portable exe
pnpm fixtures       # generate test media with ffmpeg
```

See [docs/BUILD.md](docs/BUILD.md) for the engineering contract, and the approved v2 build plan for scope.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).
