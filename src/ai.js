// MittiMotion Gemini bridge — free-tier API, browser only, no servers.
// Key lives in localStorage under 'mitti_gemini_key'.

const KEY_STORAGE = 'mitti_gemini_key';
const MODEL = 'gemini-2.0-flash';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent';
const MAX_BYTES = 18 * 1024 * 1024; // hard client-side limit for inline video parts

export function getGeminiKey() {
  try { return localStorage.getItem(KEY_STORAGE) || ''; } catch (e) { return ''; }
}

export function setGeminiKey(key) {
  try {
    const k = String(key || '').trim();
    if (k) localStorage.setItem(KEY_STORAGE, k);
    else localStorage.removeItem(KEY_STORAGE);
  } catch (e) { /* storage unavailable — key just won't persist */ }
}

function toBase64(file) {
  return file.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(bin);
  });
}

function extractJson(text) {
  const t = String(text || '').replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw { message: 'Gemini did not return an edit plan — try rephrasing your prompt.' };
  let parsed;
  try {
    parsed = JSON.parse(t.slice(a, b + 1));
  } catch (e) {
    throw { message: 'Gemini returned a plan I could not parse — try running the edit again.' };
  }
  return parsed;
}

function nOr(v, d) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : d;
}

// Defensive normalization of the model's plan into engine-shaped clips.
function normalizePlan(plan) {
  const raw = Array.isArray(plan && plan.clips) ? plan.clips : [];
  const clips = [];
  for (const c of raw.slice(0, 200)) {
    if (!c || typeof c !== 'object') continue;
    let type = ['video', 'image', 'text', 'rect'].includes(c.type) ? c.type : null;
    const trackRaw = ['v1', 's1', 't1'].includes(c.track) ? c.track : null;
    if (!type) {
      if (trackRaw === 't1') type = 'text';
      else if (trackRaw === 's1') type = 'rect';
      else type = 'video';
    }
    const track = type === 'text' ? 't1' : type === 'rect' ? 's1' : 'v1';
    const props = c.props && typeof c.props === 'object' ? c.props : {};
    const clip = {
      track,
      type,
      name: String(c.name || (type === 'text' ? props.text || 'Text' : type)).slice(0, 48),
      start: Math.max(0, nOr(c.start, 0)),
      duration: Math.max(0.2, nOr(c.duration, 2)),
      in: Math.max(0, nOr(c.in, 0)),
      props: {
        text: typeof props.text === 'string' ? props.text : undefined,
        fontSize: props.fontSize !== undefined ? nOr(props.fontSize, undefined) : undefined,
        x: props.x !== undefined ? nOr(props.x, undefined) : undefined,
        y: props.y !== undefined ? nOr(props.y, undefined) : undefined,
        width: props.width !== undefined ? nOr(props.width, undefined) : undefined,
        height: props.height !== undefined ? nOr(props.height, undefined) : undefined,
        opacity: props.opacity !== undefined ? nOr(props.opacity, undefined) : undefined,
        fadeIn: props.fadeIn !== undefined ? nOr(props.fadeIn, undefined) : undefined,
        fadeOut: props.fadeOut !== undefined ? nOr(props.fadeOut, undefined) : undefined,
      },
    };
    if (c.mediaId) clip.mediaId = String(c.mediaId);
    clips.push(clip);
  }
  let duration = 0;
  for (const c of clips) duration = Math.max(duration, c.start + c.duration);
  return { clips, duration };
}

function buildPrompt(prompt, timeline, srcDuration) {
  const brief = String(prompt || '').trim() || 'Make it punchy: cut dead air, keep the strongest moments, add a short title and a few text beats.';
  const ctx = timeline && Array.isArray(timeline.clips) && timeline.clips.length
    ? JSON.stringify({ clips: timeline.clips, duration: timeline.duration })
    : 'empty timeline';
  return [
    'You are MittiMotion\'s video edit planner. Watch the attached video and return an edit plan.',
    '',
    'RESPOND WITH ONLY THIS JSON — no markdown, no fences, no commentary:',
    '{"clips":[{"track":"v1","type":"video","name":"Cut 1","start":0,"duration":3.5,"in":0,"props":{}}],"duration":10}',
    '',
    'RULES:',
    '- Canvas is 1280x720. All times are seconds, numbers only.',
    '- Track "v1", type "video": cut and reorder THIS source video. "in" is the offset in seconds into the source; "duration" is how long the segment plays on the timeline.',
    '- Track "t1", type "text": text overlays. props: text, fontSize (px), x, y (top-left px), opacity (0-1), optional fadeIn/fadeOut (seconds).',
    '- Track "s1", type "rect": rectangles used as backdrops or scrims. props: x, y, width, height, opacity, optional fadeIn/fadeOut.',
    '- Keep every clip inside the source length (' + srcDuration + 's). Do not overlap clips on the same track.',
    '- Keep it tasteful: a few cuts and a few short text overlays, not dozens.',
    '',
    'USER BRIEF: ' + brief,
    'CURRENT TIMELINE (context — rebuild it as needed): ' + ctx,
  ].join('\n');
}

// editVideo({file, prompt, timeline}) -> {clips, duration} normalized plan.
export async function editVideo({ file, prompt, timeline }) {
  if (!file) throw { message: 'Import a video first — the AI edits your own footage.' };
  if (file.size > MAX_BYTES) {
    throw { message: 'Use a clip under 18 MB — cut it first or export shorter.' };
  }
  const key = getGeminiKey();
  if (!key) throw { message: 'Set your free Gemini key first (top right).' };

  const srcDuration = (timeline && timeline.duration) || 0;
  const data = await toBase64(file);
  const body = {
    contents: [{
      parts: [
        { text: buildPrompt(prompt, timeline, srcDuration) },
        { inlineData: { mimeType: file.type || 'video/mp4', data } },
      ],
    }],
    generationConfig: {
      temperature: 0.3,
      responseMimeType: 'application/json',
    },
  };

  let res;
  try {
    res = await fetch(ENDPOINT + '?key=' + encodeURIComponent(key), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw { message: 'Could not reach Gemini — check your connection and try again.' };
  }

  if (res.status === 400) {
    throw { message: 'Gemini rejected the request (400) — the clip may be too long or in an odd format. Try a shorter, standard MP4.' };
  }
  if (res.status === 403) {
    throw { message: 'Gemini rejected your key (403). Double-check the API key from aistudio.google.com.' };
  }
  if (res.status === 429) {
    throw { message: 'Gemini rate limit hit (429) — wait a moment and run the edit again.' };
  }
  if (!res.ok) {
    throw { message: 'Gemini error ' + res.status + ' — try again in a moment.' };
  }

  let json;
  try {
    json = await res.json();
  } catch (e) {
    throw { message: 'Gemini sent a malformed response — try again.' };
  }
  const text = (json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts || [])
    .map((p) => p.text || '')
    .join('');
  if (!text) {
    const reason = json && json.promptFeedback && json.promptFeedback.blockReason;
    throw { message: reason
      ? 'Gemini blocked this request (' + reason + ') — try a different clip or prompt.'
      : 'Gemini returned an empty response — try again.' };
  }

  const plan = normalizePlan(extractJson(text));
  if (!plan.clips.length) {
    throw { message: 'Gemini returned an empty plan — try a more specific prompt.' };
  }
  return plan;
}
