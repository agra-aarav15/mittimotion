// MittiMotion motion engine — pure JS, no React.
// Owns the timeline model, the media registry, canvas rendering,
// the playback clock, editing operations and builtin edit styles.

const W = 1280;
const H = 720;
const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const TRACKS = ['v1', 's1', 't1'];
// Design law: monochrome only. Any color coming from outside is filtered to this palette.
const PALETTE = ['#fafafa', '#ffffff', '#fff', '#a3a3a3', '#0a0a0a', '#000000', '#000'];

function num(v, d = 0) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : d;
}
function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}
function r2(v) {
  return Math.round(v * 100) / 100;
}

export function createEngine() {
  const mediaReg = new Map(); // id -> {id, name, kind, el, url, file, duration, w, h, ready}
  let clips = [];
  let mid = 0;
  let cid = 0;

  let canvas = null;
  let ctx = null;
  let playing = false;
  let time = 0;
  let rafId = 0;
  let lastFrame = 0;
  let activeVideos = new Set();
  const listeners = new Set();

  // ---------------------------------------------------------------- helpers

  function sanitizeProps(p) {
    const out = {};
    if (!p || typeof p !== 'object') return out;
    if (typeof p.text === 'string') out.text = p.text.slice(0, 400);
    if (typeof p.color === 'string' && PALETTE.includes(p.color.toLowerCase())) {
      out.color = p.color.toLowerCase();
    }
    for (const k of ['fontSize', 'x', 'y', 'width', 'height', 'opacity', 'fadeIn', 'fadeOut']) {
      if (p[k] === undefined || p[k] === null) continue;
      const n = parseFloat(p[k]);
      if (Number.isFinite(n)) out[k] = n;
    }
    if (out.opacity !== undefined) out.opacity = clamp(out.opacity, 0, 1);
    if (out.fontSize !== undefined) out.fontSize = clamp(out.fontSize, 8, 400);
    if (out.fadeIn !== undefined) out.fadeIn = Math.max(0, out.fadeIn);
    if (out.fadeOut !== undefined) out.fadeOut = Math.max(0, out.fadeOut);
    return out;
  }

  function defaultProps(type) {
    if (type === 'text') return { text: 'YOUR TEXT', fontSize: 56, x: 80, y: 560, opacity: 1 };
    if (type === 'rect') return { x: 80, y: 520, width: 640, height: 150, opacity: 0.9, color: '#fafafa' };
    return {};
  }

  function getDuration() {
    let d = 0;
    for (const c of clips) d = Math.max(d, c.start + c.duration);
    return r2(d);
  }

  function notify(changed) {
    const snap = { time, playing, duration: getDuration(), changed: !!changed };
    for (const fn of listeners) {
      try { fn(snap); } catch (e) { /* listener errors never break the loop */ }
    }
  }

  function touch() {
    if (ctx) draw(time);
    notify(true);
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // ------------------------------------------------------------- rendering

  function trySeek(el, t) {
    if (el.seeking) return; // throttle: never queue seeks on top of each other
    try { el.currentTime = t; } catch (e) { /* ignore */ }
  }

  function safePlay(el) {
    const p = el.play();
    if (p && p.catch) p.catch(() => {});
  }

  function drawCover(m, alpha) {
    const mw = m.w || W;
    const mh = m.h || H;
    const s = Math.max(W / mw, H / mh); // cover-fit
    const dw = mw * s;
    const dh = mh * s;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(m.el, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
  }

  // Draw the frame at time t onto the attached canvas. Track order:
  // v1 media at the bottom, s1 shapes over it, t1 text on top.
  function draw(t) {
    if (!ctx) return;
    ctx.fillStyle = '#000000'; // letterbox black
    ctx.fillRect(0, 0, W, H);

    const order = { v1: 0, s1: 1, t1: 2 };
    const vis = [];
    for (const c of clips) {
      if (t >= c.start - 1e-6 && t < c.start + c.duration - 1e-6) vis.push(c);
    }
    vis.sort((a, b) => (order[a.track] ?? 3) - (order[b.track] ?? 3));

    const nowActive = new Set();
    for (const c of vis) {
      let alpha = 1;
      const fi = num(c.props.fadeIn);
      const fo = num(c.props.fadeOut);
      if (fi > 0 && t < c.start + fi) alpha = Math.min(alpha, (t - c.start) / fi);
      const end = c.start + c.duration;
      if (fo > 0 && t > end - fo) alpha = Math.min(alpha, (end - t) / fo);
      alpha = clamp(alpha, 0, 1);
      if (alpha <= 0) continue;

      if (c.type === 'video' || c.type === 'image') {
        const m = mediaReg.get(c.mediaId);
        if (!m) continue;
        if (m.kind === 'video') {
          const el = m.el;
          nowActive.add(el);
          const target = clamp(t - c.start + (c.in || 0), 0, Math.max(0, (m.duration || 0) - 0.05));
          if (playing) {
            if (el.paused) {
              if (Math.abs(el.currentTime - target) > 0.05) trySeek(el, target);
              safePlay(el);
            } else if (Math.abs(el.currentTime - target) > 0.06) {
              trySeek(el, target); // throttled corrective resync
            }
          } else {
            if (!el.paused) { try { el.pause(); } catch (e) { /* ignore */ } }
            if (Math.abs(el.currentTime - target) > 0.05) trySeek(el, target);
          }
          if (el.readyState >= 2) drawCover(m, alpha);
        } else {
          drawCover(m, alpha);
        }
      } else if (c.type === 'rect') {
        const p = c.props;
        ctx.save();
        ctx.globalAlpha = alpha * (p.opacity == null ? 1 : clamp(p.opacity, 0, 1));
        ctx.fillStyle = p.color || '#0a0a0a';
        ctx.fillRect(num(p.x), num(p.y), num(p.width, W) || W, num(p.height, H) || H);
        ctx.restore();
      } else if (c.type === 'text') {
        const p = c.props;
        const size = clamp(num(p.fontSize, 56), 8, 400);
        ctx.save();
        ctx.globalAlpha = alpha * (p.opacity == null ? 1 : clamp(p.opacity, 0, 1));
        ctx.fillStyle = p.color || '#fafafa';
        ctx.font = '700 ' + size + 'px ' + FONT_STACK;
        ctx.textBaseline = 'top';
        const lines = String(p.text == null ? '' : p.text).split('\n');
        const lh = size * 1.15;
        for (let i = 0; i < lines.length; i++) {
          ctx.fillText(lines[i], num(p.x, 80), num(p.y, 560) + i * lh);
        }
        ctx.restore();
      }
    }

    // pause any video element that is no longer under the playhead
    for (const el of activeVideos) {
      if (!nowActive.has(el)) { try { el.pause(); } catch (e) { /* ignore */ } }
    }
    activeVideos = nowActive;
  }

  // -------------------------------------------------------------- playback

  function loop(now) {
    if (!playing) return;
    const dt = Math.min(0.25, (now - lastFrame) / 1000);
    lastFrame = now;
    time += dt;
    const dur = getDuration();
    if (time >= dur) {
      time = dur;
      playing = false;
    }
    draw(time);
    notify(false);
    if (playing) rafId = requestAnimationFrame(loop);
  }

  function play() {
    const dur = getDuration();
    if (dur <= 0) return;
    if (time >= dur - 0.01) time = 0; // restart from the top at the end
    if (playing) return;
    playing = true;
    lastFrame = performance.now();
    rafId = requestAnimationFrame(loop);
    notify(false);
  }

  function pause() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(rafId);
    for (const m of mediaReg.values()) {
      if (m.kind === 'video') { try { m.el.pause(); } catch (e) { /* ignore */ } }
    }
    notify(false);
  }

  function toggle() {
    if (playing) pause();
    else play();
  }

  function seek(t) {
    time = clamp(num(t), 0, getDuration());
    if (ctx) draw(time);
    notify(false);
  }

  // ----------------------------------------------------------------- media

  function addMedia(file) {
    return new Promise((resolve, reject) => {
      const kind = /^video\//.test(file.type) ? 'video' : /^image\//.test(file.type) ? 'image' : null;
      if (!kind) {
        reject({ message: 'Only video or image files can be imported.' });
        return;
      }
      const id = 'm' + ++mid;
      const url = URL.createObjectURL(file);
      const el = kind === 'video' ? document.createElement('video') : new Image();
      const rec = { id, name: file.name || 'media', kind, el, url, file, duration: 0, w: 0, h: 0, ready: false };
      if (kind === 'video') {
        el.muted = true; // muted + preload so playback and export just work
        el.preload = 'auto';
        el.playsInline = true;
      }
      function finish() {
        if (rec.ready) return;
        rec.ready = true;
        rec.w = (kind === 'video' ? el.videoWidth : el.naturalWidth) || 0;
        rec.h = (kind === 'video' ? el.videoHeight : el.naturalHeight) || 0;
        rec.duration = kind === 'video' && isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
        mediaReg.set(id, rec);
        el.addEventListener('seeked', () => { if (!playing) draw(time); });
        touch();
        resolve({ id, name: rec.name, kind, duration: rec.duration, w: rec.w, h: rec.h });
      }
      el.onerror = () => reject({ message: 'Could not decode "' + rec.name + '" — try a standard MP4/WebM/JPG/PNG file.' });
      if (kind === 'video') {
        el.addEventListener('loadedmetadata', () => {
          if (isFinite(el.duration) && el.duration > 0) { finish(); return; }
          // Some streamed files report Infinity until forced to seek far ahead.
          el.addEventListener('durationchange', function onDur() {
            el.removeEventListener('durationchange', onDur);
            finish();
          });
          try { el.currentTime = 1e7; } catch (e) { finish(); }
          setTimeout(finish, 4000);
        });
      } else {
        el.addEventListener('load', finish);
      }
      el.src = url;
    });
  }

  function getMediaList() {
    return [...mediaReg.values()].map((m) => ({ id: m.id, name: m.name, kind: m.kind, duration: m.duration, w: m.w, h: m.h }));
  }

  function getMediaFile(id) {
    const m = mediaReg.get(id);
    return m ? m.file : null;
  }

  // ------------------------------------------------------------ operations

  function addClip(p = {}) {
    const type = ['video', 'image', 'text', 'rect'].includes(p.type) ? p.type : 'text';
    const track = TRACKS.includes(p.track) ? p.track : (type === 'text' ? 't1' : type === 'rect' ? 's1' : 'v1');
    const clip = {
      id: 'c' + ++cid,
      track,
      type,
      name: String(p.name || type).slice(0, 60),
      start: Math.max(0, r2(num(p.start))),
      duration: Math.max(0.2, r2(num(p.duration, 3))),
      in: Math.max(0, r2(num(p.in))),
      mediaId: p.mediaId || null,
      props: { ...defaultProps(type), ...sanitizeProps(p.props) },
    };
    clips.push(clip);
    touch();
    return clip;
  }

  function addToTimeline(mediaId) {
    const m = mediaReg.get(mediaId);
    if (!m) return null;
    let end = 0;
    for (const c of clips) if (c.track === 'v1') end = Math.max(end, c.start + c.duration);
    const dur = m.kind === 'video' ? (m.duration > 0 ? m.duration : 5) : 4;
    return addClip({ track: 'v1', type: m.kind, name: m.name, start: r2(end), duration: r2(dur), in: 0, mediaId: m.id, props: {} });
  }

  function splitAt(t, track) {
    const c = clips.find((k) => k.track === track && t > k.start + 0.05 && t < k.start + k.duration - 0.05);
    if (!c) return null;
    const left = { ...c, props: { ...c.props }, duration: r2(t - c.start) };
    const right = {
      ...c,
      id: 'c' + ++cid,
      props: { ...c.props },
      start: r2(t),
      duration: r2(c.start + c.duration - t),
      in: r2(c.in + (t - c.start)),
    };
    clips.splice(clips.indexOf(c), 1, left, right);
    touch();
    return [left, right];
  }

  function removeClip(id) {
    const i = clips.findIndex((c) => c.id === id);
    if (i >= 0) {
      clips.splice(i, 1);
      touch();
    }
  }

  function moveClip(id, newStart, newTrack) {
    const c = clips.find((k) => k.id === id);
    if (!c) return null;
    c.start = Math.max(0, r2(num(newStart, c.start)));
    if (newTrack && TRACKS.includes(newTrack)) c.track = newTrack;
    touch();
    return c;
  }

  function trimClip(id, newIn, newDuration) {
    const c = clips.find((k) => k.id === id);
    if (!c) return null;
    let inV = Math.max(0, r2(num(newIn, c.in)));
    let dur = Math.max(0.2, r2(num(newDuration, c.duration)));
    if (c.mediaId) {
      const m = mediaReg.get(c.mediaId);
      if (m && m.kind === 'video' && m.duration > 0) {
        inV = Math.min(inV, Math.max(0, m.duration - 0.1));
        dur = Math.min(dur, Math.max(0.2, m.duration - inV));
      }
    }
    c.in = inV;
    c.duration = dur;
    touch();
    return c;
  }

  function renameClip(id, name) {
    const c = clips.find((k) => k.id === id);
    if (c) {
      c.name = String(name || '').slice(0, 60);
      touch();
    }
  }

  function setClipProps(id, patch) {
    const c = clips.find((k) => k.id === id);
    if (!c) return;
    c.props = { ...c.props, ...sanitizeProps(patch) };
    touch();
  }

  // Replace the whole timeline from an AI-style plan. Clips of type
  // video/image are bound to known media (the imported source by default).
  function applyPlan(plan, opts = {}) {
    const raw = Array.isArray(plan && plan.clips) ? plan.clips : [];
    const next = [];
    for (const c of raw.slice(0, 400)) {
      if (!c || typeof c !== 'object') continue;
      const type = ['video', 'image', 'text', 'rect'].includes(c.type) ? c.type : 'video';
      const track = type === 'text' ? 't1' : type === 'rect' ? 's1' : 'v1';
      let mediaId = null;
      if (type === 'video' || type === 'image') {
        const cand = c.mediaId && mediaReg.get(c.mediaId) ? c.mediaId : opts.defaultMediaId;
        const rec = cand ? mediaReg.get(cand) : null;
        if (!rec || rec.kind !== type) continue; // cannot render media we do not have
        mediaId = cand;
      }
      let start = Math.max(0, r2(num(c.start)));
      let dur = Math.max(0.2, r2(num(c.duration, 2)));
      let inV = Math.max(0, r2(num(c.in)));
      if (mediaId) {
        const m = mediaReg.get(mediaId);
        if (m.kind === 'video' && m.duration > 0) {
          inV = Math.min(inV, Math.max(0, m.duration - 0.1));
          dur = Math.min(dur, Math.max(0.2, m.duration - inV));
        }
      }
      start = Math.max(0, start);
      next.push({
        id: 'c' + ++cid,
        track,
        type,
        name: String(c.name || type).slice(0, 48),
        start,
        duration: dur,
        in: inV,
        mediaId,
        props: { ...defaultProps(type), ...sanitizeProps(c.props) },
      });
    }
    if (!next.length) {
      throw { message: 'No clips in that plan matched your imported media — timeline left unchanged.' };
    }
    clips = next;
    time = clamp(time, 0, getDuration());
    touch();
    return next.length;
  }

  // ------------------------------------------------------- builtin styles

  function mk(track, type, name, start, duration, inV, mediaId, props) {
    return { track, type, name, start, duration, in: inV, mediaId, props };
  }

  function applyStyle(name, opts = {}) {
    let m = opts.mediaId ? mediaReg.get(opts.mediaId) : null;
    if (!m || m.kind !== 'video') {
      m = [...mediaReg.values()].find((r) => r.kind === 'video' && r.duration > 0) || null;
    }
    if (!m) throw { message: 'Import a video first — builtin styles lay edits over your footage.' };
    const d = Math.max(3, m.duration || 8);
    const cl = [mk('v1', 'video', 'Footage', 0, d, 0, m.id, {})];

    if (name === 'punchy') {
      // PUNCHY SHORT: title card 1.2s + 3 text beats over the video.
      cl.push(mk('s1', 'rect', 'Title scrim', 0, 1.5, 0, null, { x: 0, y: 0, width: 1280, height: 720, opacity: 0.55, color: '#0a0a0a', fadeIn: 0.2, fadeOut: 0.2 }));
      cl.push(mk('t1', 'text', 'Title', 0, 1.5, 0, null, { text: 'YOUR TITLE', fontSize: 96, x: 96, y: 300, opacity: 1, fadeIn: 0.2, fadeOut: 0.2 }));
      const span = Math.max(0.1, d - 4.0);
      ['BEAT ONE', 'BEAT TWO', 'BEAT THREE'].forEach((txt, i) => {
        const f = [0.25, 0.55, 0.85][i];
        const st = Math.min(Math.max(0, d - 1.9), 2.0 + f * span);
        cl.push(mk('s1', 'rect', 'Beat scrim ' + (i + 1), st, 1.7, 0, null, { x: 0, y: 540, width: 760, height: 140, opacity: 0.5, color: '#0a0a0a', fadeIn: 0.15, fadeOut: 0.15 }));
        cl.push(mk('t1', 'text', 'Beat ' + (i + 1), st, 1.7, 0, null, { text: txt, fontSize: 52, x: 48, y: 585, opacity: 1, fadeIn: 0.15, fadeOut: 0.15 }));
      });
    } else {
      // CLEAN REEL: slow title fade + end card.
      const titleDur = Math.min(3.5, Math.max(2, d * 0.3));
      cl.push(mk('t1', 'text', 'Title', 0, titleDur, 0, null, { text: 'YOUR TITLE', fontSize: 72, x: 96, y: 96, opacity: 1, fadeIn: 1.1, fadeOut: 0.7 }));
      const endStart = Math.max(titleDur + 0.4, d - 2.6);
      const endDur = Math.max(1.4, d - endStart);
      cl.push(mk('s1', 'rect', 'End card', endStart, endDur, 0, null, { x: 0, y: 0, width: 1280, height: 720, opacity: 0.92, color: '#0a0a0a', fadeIn: 0.5, fadeOut: 0.4 }));
      cl.push(mk('t1', 'text', 'End text', endStart, endDur, 0, null, { text: 'THANKS FOR WATCHING', fontSize: 44, x: 380, y: 340, opacity: 1, fadeIn: 0.6, fadeOut: 0.3 }));
    }

    applyPlan({ clips: cl }, { defaultMediaId: m.id });
    seek(0);
  }

  // ------------------------------------------------------------------- api

  return {
    attach(canvasEl) {
      canvas = canvasEl || null;
      ctx = canvas ? canvas.getContext('2d') : null;
      if (ctx) draw(time);
    },
    addMedia,
    getMediaList,
    getMediaFile,
    addToTimeline,
    getClips: () => clips.slice(),
    getDuration,
    getTime: () => time,
    isPlaying: () => playing,
    play,
    pause,
    toggle,
    seek,
    subscribe,
    addClip,
    splitAt,
    removeClip,
    moveClip,
    trimClip,
    renameClip,
    setClipProps,
    applyPlan,
    applyStyle,
  };
}
