import React, { useEffect, useRef, useState } from 'react';
import { createEngine } from './engine.js';
import { editVideo, getGeminiKey, setGeminiKey } from './ai.js';

const TRACKS = [
  { id: 'v1', label: 'V1', sub: 'Video' },
  { id: 's1', label: 'S1', sub: 'Shapes' },
  { id: 't1', label: 'T1', sub: 'Text' },
];

function fmt(t) {
  const x = Math.max(0, t || 0);
  const m = Math.floor(x / 60);
  const s = x - m * 60;
  return m + ':' + (s < 9.95 ? '0' : '') + s.toFixed(1);
}

function fmtLabel(s) {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m + ':' + String(r).padStart(2, '0');
}

const IconPlay = () => (
  <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
    <path d="M1.5 1.2v9.6L10 6z" fill="currentColor" />
  </svg>
);
const IconPause = () => (
  <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
    <path d="M1.5 1h2.6v10H1.5zM6.9 1h2.6v10H6.9z" fill="currentColor" />
  </svg>
);

function Field({ label, children }) {
  return (
    <div className="field">
      <span className="tag">{label}</span>
      {children}
    </div>
  );
}

function Num({ label, value, step, min, onChange }) {
  return (
    <Field label={label}>
      <input
        className="input"
        type="number"
        value={value}
        step={step == null ? 1 : step}
        min={min == null ? 0 : min}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          onChange(Number.isFinite(v) ? v : 0);
        }}
      />
    </Field>
  );
}

export default function App() {
  const engineRef = useRef(null);
  if (!engineRef.current) engineRef.current = createEngine();
  const engine = engineRef.current;

  const canvasRef = useRef(null);
  const importRef = useRef(null);
  const exportWatch = useRef(null);

  const [mediaList, setMediaList] = useState([]);
  const [clips, setClips] = useState([]);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState(null);
  const [projectName, setProjectName] = useState('Untitled project');
  const [apiKey, setApiKey] = useState(() => getGeminiKey());
  const [keyDraft, setKeyDraft] = useState('');
  const [prompt, setPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState(null);
  const [exportMsg, setExportMsg] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [zoom, setZoom] = useState(60);
  const [primaryVideo, setPrimaryVideo] = useState(null);
  const [mediaErr, setMediaErr] = useState('');

  useEffect(() => {
    engine.attach(canvasRef.current);
    const un = engine.subscribe((s) => {
      setTime(s.time);
      setPlaying(s.playing);
      if (s.changed) {
        setClips(engine.getClips());
        setDuration(engine.getDuration());
        setMediaList(engine.getMediaList());
      }
      const rec = exportWatch.current;
      if (rec && !s.playing && s.duration > 0) {
        exportWatch.current = null;
        setTimeout(() => {
          try { if (rec.state !== 'inactive') rec.stop(); } catch (e) { /* ignore */ }
        }, 350);
      }
    });
    return () => { un(); };
  }, [engine]);

  useEffect(() => {
    function onKey(e) {
      const tag = document.activeElement ? document.activeElement.tagName : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selected) {
          engine.removeClip(selected);
          setSelected(null);
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        engine.toggle();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, selected]);

  const selClip = clips.find((c) => c.id === selected) || null;

  // ------------------------------------------------------------- handlers

  async function onImport(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setMediaErr('');
    for (const f of files) {
      try {
        const m = await engine.addMedia(f);
        if (m.kind === 'video') setPrimaryVideo(m.id);
      } catch (err) {
        setMediaErr((err && err.message) || 'Could not import that file.');
      }
    }
  }

  function addToTimeline(mediaId) {
    const c = engine.addToTimeline(mediaId);
    if (c) setSelected(c.id);
  }

  function saveKey() {
    const k = keyDraft.trim();
    if (!k) return;
    setGeminiKey(k);
    setApiKey(k);
    setKeyDraft('');
    setAiStatus(null);
  }

  function clearKey() {
    setGeminiKey('');
    setApiKey('');
  }

  async function runAI() {
    if (aiBusy || !apiKey) return;
    setAiBusy(true);
    setAiStatus(null);
    try {
      const file = primaryVideo ? engine.getMediaFile(primaryVideo) : null;
      const plan = await editVideo({
        file,
        prompt,
        timeline: { clips: engine.getClips(), duration: engine.getDuration() },
      });
      const count = engine.applyPlan(plan, { defaultMediaId: primaryVideo });
      engine.seek(0);
      setAiStatus({ ok: true, text: 'Plan applied — ' + count + ' clips on the timeline.' });
    } catch (err) {
      setAiStatus({ ok: false, text: (err && err.message) || 'AI edit failed.' });
    } finally {
      setAiBusy(false);
    }
  }

  function applyStyle(name) {
    try {
      engine.applyStyle(name, primaryVideo ? { mediaId: primaryVideo } : {});
      setSelected(null);
      setAiStatus({ ok: true, text: 'Style applied — tweak anything on the timeline.' });
    } catch (err) {
      setAiStatus({ ok: false, text: (err && err.message) || 'Could not apply that style.' });
    }
  }

  function splitAtPlayhead() {
    const t = engine.getTime();
    const sel = clips.find((c) => c.id === selected);
    if (sel && t > sel.start + 0.05 && t < sel.start + sel.duration - 0.05) {
      engine.splitAt(t, sel.track);
    } else {
      TRACKS.forEach((tr) => engine.splitAt(t, tr.id));
    }
  }

  function addText() {
    const c = engine.addClip({
      type: 'text',
      track: 't1',
      name: 'Text',
      start: engine.getTime(),
      duration: 3,
      props: { text: 'YOUR TEXT', fontSize: 56, x: 80, y: 560, opacity: 1 },
    });
    setSelected(c.id);
  }

  function addShape() {
    const c = engine.addClip({
      type: 'rect',
      track: 's1',
      name: 'Shape',
      start: engine.getTime(),
      duration: 3,
      props: { x: 80, y: 520, width: 640, height: 150, opacity: 0.9, color: '#fafafa' },
    });
    setSelected(c.id);
  }

  function exportVideo() {
    if (exporting) return;
    const d = engine.getDuration();
    if (d <= 0) {
      setExportMsg({ ok: false, text: 'Timeline is empty — add clips first.' });
      return;
    }
    const canvas = canvasRef.current;
    const mimes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mime = window.MediaRecorder ? mimes.find((m) => MediaRecorder.isTypeSupported(m)) : null;
    if (!mime || !canvas || !canvas.captureStream) {
      setExportMsg({ ok: false, text: 'This browser cannot record canvas video.' });
      return;
    }
    let rec;
    try {
      rec = new MediaRecorder(canvas.captureStream(30), { mimeType: mime, videoBitsPerSecond: 8000000 });
    } catch (e) {
      setExportMsg({ ok: false, text: 'Could not start the recorder.' });
      return;
    }
    const chunks = [];
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mittimotion.webm';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setExporting(false);
      setExportMsg({ ok: true, text: 'Saved mittimotion.webm (silent).' });
    };
    exportWatch.current = rec;
    setExporting(true);
    setExportMsg(null);
    engine.seek(0);
    requestAnimationFrame(() => {
      rec.start(200);
      engine.play();
    });
  }

  function exportProject() {
    const data = {
      app: 'mittimotion',
      version: 1,
      name: projectName,
      duration: engine.getDuration(),
      media: engine.getMediaList().map(({ id, name, kind, duration: d, w, h }) => ({ id, name, kind, duration: d, w, h })),
      clips: engine.getClips(),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mittimotion-project.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setExportMsg({ ok: true, text: 'Project JSON saved.' });
  }

  // ------------------------------------------------------------- timeline

  const pps = zoom; // pixels per second
  const contentSeconds = Math.max(duration + 6, 30);
  const contentW = Math.round(contentSeconds * pps);
  const labelEvery = pps >= 48 ? 1 : pps >= 24 ? 2 : 5;

  function scrubFromEvent(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = (e.clientX - rect.left) / pps;
    engine.seek(Math.max(0, Math.min(t, engine.getDuration())));
  }

  function onRulerDown(e) {
    e.preventDefault();
    if (engine.isPlaying()) engine.pause();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const mv = (ev) => scrubFromEvent(ev);
    const up = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    scrubFromEvent(e);
  }

  function onClipDown(e, clip, mode) {
    e.stopPropagation();
    e.preventDefault();
    setSelected(clip.id);
    const startX = e.clientX;
    const p0 = { start: clip.start, duration: clip.duration, in: clip.in };
    const snap = (v) => Math.round(v * 10) / 10;
    const mv = (ev) => {
      const dt = (ev.clientX - startX) / pps;
      if (mode === 'move') {
        engine.moveClip(clip.id, Math.max(0, snap(p0.start + dt)), clip.track);
      } else {
        engine.trimClip(clip.id, p0.in, Math.max(0.2, snap(p0.duration + dt)));
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  }

  // ----------------------------------------------------------------- view

  return (
    <div className="app">
      <header className="header">
        <span className="wordmark">Mitti<span className="wm-dim">Motion</span></span>
        <input
          className="project-name"
          value={projectName}
          spellCheck={false}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Project name"
        />
        <div className="header-spacer" />
        {apiKey ? (
          <div className="chip chip-ok key-chip">
            <span>Gemini key set</span>
            <button className="chip-x" onClick={clearKey} title="Remove the stored key">Clear</button>
          </div>
        ) : (
          <div className="key-row">
            <input
              className="input key-input"
              type="password"
              autoComplete="off"
              placeholder="Paste Gemini API key"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') saveKey(); }}
            />
            <button className="btn" onClick={saveKey} disabled={!keyDraft.trim()}>Save key</button>
          </div>
        )}
        <button className="btn btn-ghost" onClick={exportProject}>Project JSON</button>
        <div className="export-wrap">
          <button className="btn btn-primary" onClick={exportVideo} disabled={exporting}>
            {exporting ? 'Recording' : 'Export'}
          </button>
          <span className="export-note">Video export (silent)</span>
        </div>
      </header>

      <div className="mid">
        <aside className="media-panel">
          <div className="panel-head">
            <span className="tag">Media</span>
            <button className="btn btn-ghost" onClick={() => importRef.current && importRef.current.click()}>Import</button>
          </div>
          <div className="media-list">
            {mediaList.length === 0 && (
              <p className="empty">No media yet. Import a video or image, then click it to place it on the timeline.</p>
            )}
            {mediaList.map((m) => (
              <button key={m.id} className="media-item" onClick={() => addToTimeline(m.id)} title="Click to add to the timeline">
                <span className="media-name">{m.name}</span>
                <span className="media-meta">
                  <span className="kind">{m.kind}</span>
                  <span className="dur">{m.kind === 'video' ? fmt(m.duration) : (m.w + 'x' + m.h)}</span>
                </span>
              </button>
            ))}
          </div>
          {mediaErr && <div className="panel-err">{mediaErr}</div>}
          <input ref={importRef} type="file" accept="video/*,image/*" multiple hidden onChange={onImport} />
        </aside>

        <main className="preview">
          <div className="preview-stage">
            <canvas ref={canvasRef} width={1280} height={720} />
          </div>
          <div className="transport">
            <button className="play-btn" onClick={() => engine.toggle()} title={playing ? 'Pause' : 'Play'}>
              {playing ? <IconPause /> : <IconPlay />}
            </button>
            <span className="time">{fmt(time)} / {fmt(duration)}</span>
            <input
              type="range"
              min={0}
              max={Math.max(duration, 0.1)}
              step={0.05}
              value={Math.min(time, duration)}
              disabled={duration <= 0}
              onChange={(e) => engine.seek(parseFloat(e.target.value))}
              aria-label="Scrub"
            />
          </div>
        </main>

        <aside className="inspector">
          <div className="panel-head">
            <span className="tag">Inspector</span>
            {selClip && (
              <button className="btn btn-ghost" onClick={() => { engine.removeClip(selClip.id); setSelected(null); }}>Delete</button>
            )}
          </div>
          <div className="inspector-body">
            {!selClip && <p className="empty">Select a clip on the timeline to edit it.</p>}
            {selClip && (
              <>
                <Field label="Name">
                  <input className="input" value={selClip.name} onChange={(e) => engine.renameClip(selClip.id, e.target.value)} />
                </Field>
                <div className="readout">
                  <div><span className="tag">Start</span><b>{fmt(selClip.start)}</b></div>
                  <div><span className="tag">Duration</span><b>{fmt(selClip.duration)}</b></div>
                </div>
                {(selClip.type === 'video' || selClip.type === 'image') && (
                  <p className="empty">Media clip — drag it on the timeline or drag its right edge to trim.</p>
                )}
                {selClip.type === 'text' && (
                  <>
                    <Field label="Text">
                      <textarea
                        className="textarea"
                        rows={2}
                        value={selClip.props.text || ''}
                        onChange={(e) => engine.setClipProps(selClip.id, { text: e.target.value })}
                      />
                    </Field>
                    <div className="field-row">
                      <Num label="Font size" value={selClip.props.fontSize == null ? 56 : selClip.props.fontSize} onChange={(v) => engine.setClipProps(selClip.id, { fontSize: v })} />
                      <Num label="Opacity" value={selClip.props.opacity == null ? 1 : selClip.props.opacity} step={0.05} onChange={(v) => engine.setClipProps(selClip.id, { opacity: v })} />
                    </div>
                    <div className="field-row">
                      <Num label="X" value={selClip.props.x == null ? 80 : selClip.props.x} min={-4000} onChange={(v) => engine.setClipProps(selClip.id, { x: v })} />
                      <Num label="Y" value={selClip.props.y == null ? 560 : selClip.props.y} min={-4000} onChange={(v) => engine.setClipProps(selClip.id, { y: v })} />
                    </div>
                  </>
                )}
                {selClip.type === 'rect' && (
                  <>
                    <div className="field-row">
                      <Num label="X" value={selClip.props.x == null ? 80 : selClip.props.x} min={-4000} onChange={(v) => engine.setClipProps(selClip.id, { x: v })} />
                      <Num label="Y" value={selClip.props.y == null ? 520 : selClip.props.y} min={-4000} onChange={(v) => engine.setClipProps(selClip.id, { y: v })} />
                    </div>
                    <div className="field-row">
                      <Num label="Width" value={selClip.props.width == null ? 640 : selClip.props.width} min={1} onChange={(v) => engine.setClipProps(selClip.id, { width: v })} />
                      <Num label="Height" value={selClip.props.height == null ? 150 : selClip.props.height} min={1} onChange={(v) => engine.setClipProps(selClip.id, { height: v })} />
                    </div>
                    <Num label="Opacity" value={selClip.props.opacity == null ? 0.9 : selClip.props.opacity} step={0.05} onChange={(v) => engine.setClipProps(selClip.id, { opacity: v })} />
                  </>
                )}
              </>
            )}
          </div>
        </aside>
      </div>

      <section className="timeline">
        <div className="tl-toolbar">
          <button className="btn btn-ghost" onClick={splitAtPlayhead}>Split at playhead</button>
          <button className="btn btn-ghost" onClick={addText}>Add text</button>
          <button className="btn btn-ghost" onClick={addShape}>Add shape</button>
          <div className="tl-spacer" />
          {(exportMsg || exporting) && (
            <span className={'status' + (exportMsg && !exportMsg.ok ? ' err' : '')}>
              {exportMsg ? exportMsg.text : 'Recording timeline...'}
            </span>
          )}
          <button className="btn btn-ghost btn-icon" onClick={() => setZoom((z) => Math.max(20, z - 20))} title="Zoom out">-</button>
          <span className="zoom-val">{zoom}</span>
          <button className="btn btn-ghost btn-icon" onClick={() => setZoom((z) => Math.min(200, z + 20))} title="Zoom in">+</button>
        </div>

        <div className="tl-body">
          <div className="tl-gutter">
            <div className="tl-gutter-ruler" />
            {TRACKS.map((tr) => (
              <div key={tr.id} className="tl-gutter-row">
                <span className="g-label">{tr.label}</span>
                <span className="g-sub">{tr.sub}</span>
              </div>
            ))}
          </div>
          <div className="tl-scroll">
            <div className="tl-content" style={{ width: contentW }}>
              <div className="tl-ruler" onPointerDown={onRulerDown}>
                {Array.from({ length: Math.ceil(contentSeconds) + 1 }, (_, i) => (
                  <React.Fragment key={i}>
                    <div className={'tick' + (i % labelEvery === 0 ? ' tick-major' : '')} style={{ left: i * pps }} />
                    {i % labelEvery === 0 && (
                      <span className="tick-label" style={{ left: i * pps + 5 }}>{fmtLabel(i)}</span>
                    )}
                  </React.Fragment>
                ))}
              </div>
              {TRACKS.map((tr) => (
                <div key={tr.id} className="tl-track" onPointerDown={() => setSelected(null)}>
                  {clips.filter((c) => c.track === tr.id).map((c) => (
                    <div
                      key={c.id}
                      className={'clip clip-' + c.type + (selected === c.id ? ' sel' : '')}
                      style={{ left: c.start * pps, width: Math.max(10, c.duration * pps) }}
                      onPointerDown={(e) => onClipDown(e, c, 'move')}
                      title={c.name + ' — ' + fmt(c.start) + ' to ' + fmt(c.start + c.duration)}
                    >
                      <span className="clip-label">{c.type === 'text' ? (c.props.text || c.name) : c.name}</span>
                      <span className="clip-handle" onPointerDown={(e) => onClipDown(e, c, 'trim')} />
                    </div>
                  ))}
                </div>
              ))}
              <div className="playhead" style={{ left: time * pps }} />
            </div>
          </div>
        </div>

        <div className="ai-panel">
          <div className="ai-main">
            <textarea
              className="textarea ai-prompt"
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe the edit — e.g. keep the best 20 seconds, cut the shaky parts, add a title and two text beats."
            />
            <div className="ai-side">
              <button className="btn btn-primary" onClick={runAI} disabled={aiBusy || !apiKey || exporting}>
                {aiBusy ? 'Thinking' : 'Edit with AI'}
              </button>
              {!apiKey && (
                <span className="ai-hint">Set a free Gemini key (aistudio.google.com) to unlock prompt editing.</span>
              )}
            </div>
          </div>
          <div className="ai-bottom">
            <span className="tag">Built-in styles — no key</span>
            <button className="btn btn-ghost" onClick={() => applyStyle('punchy')}>Punchy short</button>
            <button className="btn btn-ghost" onClick={() => applyStyle('clean')}>Clean reel</button>
            {aiStatus && <span className={'status' + (aiStatus.ok ? '' : ' err')}>{aiStatus.text}</span>}
          </div>
        </div>
      </section>
    </div>
  );
}
