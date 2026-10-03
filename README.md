# MittiMotion

MittiMotion is a free, in-browser, AI-driven video editor: a Filmora-style timeline (tracks, timestamps, playhead, preview) that runs entirely in your browser with zero servers. Import your own video, type a prompt, and Gemini watches the clip and returns an edit plan — cuts, reordering and text overlays with exact timings — that fills the timeline automatically. Every edit stays fully manual too: drag clips, trim edges, split at the playhead, and tweak text and shapes in the inspector.

## The free path

- **No key needed** — two built-in edit styles work out of the box: **Punchy short** (title card + 3 text beats over your footage) and **Clean reel** (slow title fade + end card). Import a video, click a style, done.
- **Prompt brain (optional)** — grab a free Gemini API key from [aistudio.google.com](https://aistudio.google.com), paste it into the header chip (it is stored only in your browser's localStorage), and the "Edit with AI" panel opens up: describe the edit, Gemini watches your video and rebuilds the timeline.

## Run it

```bash
npm install
npm run dev      # http://localhost:5174
npm run build    # production build in dist/
```

## Honest limits

- **AI requests are capped at 18 MB per clip** — the free Gemini tier takes inline video, so larger files must be cut or exported shorter first.
- **Video export is silent** — export plays the timeline once while recording the canvas to a WebM (`mittimotion.webm`); no audio track for now. "Project JSON" saves the timeline as editable data instead.
- **Desktop tool** — designed for 1280px-wide screens and up.
- Manual editing always works without any key, any account, any network.

## Stack

Vite + React 18, plain JSX, one stylesheet, no other runtime dependencies. The rendering/editing core (`src/engine.js`) and the Gemini bridge (`src/ai.js`) are framework-free modules.

## License

Released under the **GNU Affero General Public License v3.0** (AGPL-3.0). See [https://www.gnu.org/licenses/agpl-3.0.html](https://www.gnu.org/licenses/agpl-3.0.html).
