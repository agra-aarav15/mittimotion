/**
 * Static UI data for screen design.
 *
 * The core store has landed and the live app runs from it: Home reads the
 * project library, the editor renders the store's project, and screens that
 * take props fall back to these exports only when mounted standalone (see
 * src/ui/dev/preview.tsx). What remains here is:
 *
 * - design-time data with no store equivalent (MOCK_ASPECTS,
 *   MOCK_CAPTION_PRESETS, MOCK_MARKERS, mockPeaks),
 * - standalone-mount fallbacks for HomeScreen and EditorScreen, and
 * - lists still feeding the left-rail stub panels (MOCK_MOTION_*,
 *   MOCK_TRANSITIONS) and Auto-Edit's sample media (MOCK_ASSETS).
 *
 * The last group is a known defect tracked in docs/REMEDIATION.md
 * (WP3–WP6): those panels must read real registry/store data, and
 * Auto-Edit must never fabricate media with no bytes. Until a work package
 * replaces them, anything rendered from these exports is labelled in the UI
 * as what it is — structure, not footage.
 *
 * Types below mirror the contract shapes in src/core/types.ts so swaps stay
 * mechanical.
 */
import type {
  EditPlan,
  MediaKind,
  TrackKind,
  TransitionType,
  CaptionPresetId,
} from '@/core/types';

/* -------------------------------------------------------------------------- */
/* Projects                                                                   */
/* -------------------------------------------------------------------------- */

export interface UiProjectSummary {
  id: string;
  name: string;
  aspectId: 'vertical' | 'landscape' | 'square' | 'portrait';
  aspectLabel: string;
  resolution: string;
  fps: number;
  durationSec: number;
  clipCount: number;
  mediaCount: number;
  updatedLabel: string;
  createdAtLabel: string;
}

export const MOCK_PROJECTS: UiProjectSummary[] = [
  {
    id: 'prj_prayagraj',
    name: 'A Week in Prayagraj',
    aspectId: 'vertical',
    aspectLabel: 'Vertical 9:16',
    resolution: '1080 × 1920',
    fps: 30,
    durationSec: 72,
    clipCount: 8,
    mediaCount: 5,
    updatedLabel: 'Edited 2 hours ago',
    createdAtLabel: 'Started 28 Oct',
  },
  {
    id: 'prj_kurti',
    name: 'Kurti drop — teaser',
    aspectId: 'landscape',
    aspectLabel: 'Landscape 16:9',
    resolution: '1920 × 1080',
    fps: 30,
    durationSec: 38,
    clipCount: 9,
    mediaCount: 11,
    updatedLabel: 'Edited yesterday',
    createdAtLabel: 'Started 21 Oct',
  },
  {
    id: 'prj_shop',
    name: 'Shop tour, one take',
    aspectId: 'square',
    aspectLabel: 'Square 1:1',
    resolution: '1080 × 1080',
    fps: 30,
    durationSec: 0,
    clipCount: 0,
    mediaCount: 0,
    updatedLabel: 'Created 12 Oct',
    createdAtLabel: 'Started 12 Oct',
  },
];

export interface UiAspectPreset {
  id: 'vertical' | 'landscape' | 'square' | 'portrait';
  label: string;
  dimensions: string;
  ratio: string;
}

/** Mirrors ASPECT_PRESETS in src/core/types.ts; UI-only arrangement. */
export const MOCK_ASPECTS: UiAspectPreset[] = [
  { id: 'landscape', label: 'Landscape Cinema', dimensions: '1920 × 1080', ratio: '16:9' },
  { id: 'vertical', label: 'Vertical Reels', dimensions: '1080 × 1920', ratio: '9:16' },
  { id: 'square', label: 'Square Feed', dimensions: '1080 × 1080', ratio: '1:1' },
  { id: 'portrait', label: 'Portrait Social', dimensions: '1080 × 1350', ratio: '4:5' },
];

/* -------------------------------------------------------------------------- */
/* Media bin                                                                  */
/* -------------------------------------------------------------------------- */

export interface UiAsset {
  id: string;
  name: string;
  kind: MediaKind;
  durationSec: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio?: boolean;
  thumbnailDataUrl?: string;
  seed: number;
}

export const MOCK_ASSETS: UiAsset[] = [
  {
    id: 'ast_4821',
    name: 'IMG_4821.MOV',
    kind: 'video',
    durationSec: 24.5,
    width: 1080,
    height: 1920,
    fps: 30,
    videoCodec: 'H.264',
    hasAudio: true,
    seed: 3,
  },
  {
    id: 'ast_interview',
    name: 'interview_wide.mp4',
    kind: 'video',
    durationSec: 41.2,
    width: 1920,
    height: 1080,
    fps: 30,
    videoCodec: 'H.264',
    audioCodec: 'AAC',
    hasAudio: true,
    seed: 8,
  },
  {
    id: 'ast_street',
    name: 'b_roll_street.mp4',
    kind: 'video',
    durationSec: 18.6,
    width: 1080,
    height: 1920,
    fps: 30,
    videoCodec: 'H.264',
    hasAudio: false,
    seed: 14,
  },
  {
    id: 'ast_4834',
    name: 'IMG_4834.MOV',
    kind: 'video',
    durationSec: 12.3,
    width: 1080,
    height: 1920,
    fps: 30,
    videoCodec: 'H.264',
    hasAudio: true,
    seed: 21,
  },
  {
    id: 'ast_poster',
    name: 'poster_frame.png',
    kind: 'image',
    durationSec: 0,
    width: 1080,
    height: 1920,
    seed: 26,
  },
  {
    id: 'ast_room',
    name: 'room_tone.wav',
    kind: 'audio',
    durationSec: 39.2,
    audioCodec: 'PCM 16',
    hasAudio: true,
    seed: 33,
  },
];

/* -------------------------------------------------------------------------- */
/* Timeline                                                                   */
/* -------------------------------------------------------------------------- */

export interface UiTrack {
  id: string;
  kind: TrackKind;
  name: string;
  height: number;
  muted?: boolean;
  locked?: boolean;
}

/** Track heights mirror DEFAULT_TRACKS in src/core/types.ts, plus a second
 *  audio track so music and voice can sit on separate lanes like a real edit. */
export const MOCK_TRACKS: UiTrack[] = [
  { id: 'caption', kind: 'caption', name: 'Captions', height: 40 },
  { id: 'overlay', kind: 'overlay', name: 'Overlay', height: 52 },
  { id: 'video', kind: 'video', name: 'Video', height: 66 },
  { id: 'audio', kind: 'audio', name: 'Music', height: 50 },
  { id: 'voice', kind: 'audio', name: 'Voice', height: 50 },
];

export type UiClipKind = 'video' | 'motion' | 'caption' | 'audio' | 'text' | 'image';

export interface UiClip {
  id: string;
  trackId: string;
  kind: UiClipKind;
  label: string;
  startSec: number;
  durationSec: number;
  /** stable seed for drawn stills / waveform shapes */
  seed: number;
  selected?: boolean;
  hasKeyframes?: boolean;
  motionTemplateId?: string;
  inSec?: number;
  /** Normalized 0..1 peak amplitudes sliced to this clip's [in, in + duration] window */
  peaks?: number[];
  /** Normalized 0..1 positions within [0, duration] where keyframes actually exist */
  keyframeFractions?: number[];
  /** Real frame still for the timeline thumbnail, when the source asset has one */
  thumbnailUrl?: string;
}

export const MOCK_CLIPS: UiClip[] = [
  // video track
  { id: 'cl_01', trackId: 'video', kind: 'video', label: 'IMG_4821', startSec: 0, durationSec: 9.5, seed: 3 },
  {
    id: 'cl_02',
    trackId: 'video',
    kind: 'video',
    label: 'interview_wide',
    startSec: 9.5,
    durationSec: 9.7,
    seed: 8,
    selected: true,
    hasKeyframes: true,
  },
  { id: 'cl_03', trackId: 'video', kind: 'video', label: 'b_roll_street', startSec: 19.2, durationSec: 8.8, seed: 14 },
  { id: 'cl_04', trackId: 'video', kind: 'video', label: 'IMG_4834', startSec: 28.0, durationSec: 9.6, seed: 21 },
  { id: 'cl_05', trackId: 'video', kind: 'video', label: 'aria_close', startSec: 37.6, durationSec: 11.3, seed: 26 },
  { id: 'cl_06', trackId: 'video', kind: 'video', label: 'b_roll_cafe', startSec: 48.9, durationSec: 8.3, seed: 31 },
  { id: 'cl_07', trackId: 'video', kind: 'video', label: 'sunset_wide', startSec: 57.2, durationSec: 11.2, seed: 38 },
  { id: 'cl_08', trackId: 'video', kind: 'image', label: 'poster_frame', startSec: 68.4, durationSec: 3.6, seed: 44 },
  // overlay track (motion graphics)
  {
    id: 'cl_m1',
    trackId: 'overlay',
    kind: 'motion',
    label: 'lower-third',
    startSec: 9.6,
    durationSec: 4.2,
    seed: 5,
    motionTemplateId: 'lower-third',
  },
  {
    id: 'cl_m2',
    trackId: 'overlay',
    kind: 'text',
    label: 'chapter: the light',
    startSec: 57.6,
    durationSec: 3.6,
    seed: 12,
  },
  // captions
  { id: 'cap_01', trackId: 'caption', kind: 'caption', label: 'we walk until the light', startSec: 1.2, durationSec: 3.6, seed: 1 },
  { id: 'cap_02', trackId: 'caption', kind: 'caption', label: 'the light goes at six', startSec: 5.2, durationSec: 3.4, seed: 2 },
  { id: 'cap_03', trackId: 'caption', kind: 'caption', label: 'no one was in a hurry', startSec: 9.8, durationSec: 3.6, seed: 3 },
  { id: 'cap_04', trackId: 'caption', kind: 'caption', label: 'except the river', startSec: 19.4, durationSec: 3.2, seed: 4 },
  // audio: music bed on its own lane, voice on another
  { id: 'aud_01', trackId: 'audio', kind: 'audio', label: 'music_bed.wav', startSec: 0, durationSec: 72, seed: 7, hasKeyframes: true },
  { id: 'aud_02', trackId: 'voice', kind: 'audio', label: 'voiceover_01.wav', startSec: 1.2, durationSec: 68.4, seed: 9 },
];

export interface UiMarker {
  id: string;
  timeSec: number;
  label: string;
}

export const MOCK_MARKERS: UiMarker[] = [
  { id: 'mk_1', timeSec: 0, label: 'intro' },
  { id: 'mk_2', timeSec: 9.5, label: 'hook' },
  { id: 'mk_3', timeSec: 28.0, label: 'cut 2' },
  { id: 'mk_4', timeSec: 57.2, label: 'ending' },
];

export const MOCK_PLAYHEAD_SEC = 12.4;
export const MOCK_PROJECT_DURATION_SEC = 72;
export const MOCK_FPS = 30;

/** Waveform-ish peaks for a clip placeholder. Deterministic, not audio. */
export function mockPeaks(seed: number, buckets = 160): number[] {
  let a = seed * 2654435761;
  const rand = () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
  const peaks: number[] = [];
  let envelope = 0.4;
  for (let i = 0; i < buckets; i += 1) {
    envelope += (rand() - 0.5) * 0.18;
    envelope = Math.min(1, Math.max(0.12, envelope));
    const beat = Math.sin((i / buckets) * Math.PI * 7) * 0.18;
    peaks.push(Math.min(1, Math.max(0.04, envelope * 0.7 + Math.abs(beat) + rand() * 0.16)));
  }
  return peaks;
}

/* -------------------------------------------------------------------------- */
/* Transitions / captions / motion                                            */
/* -------------------------------------------------------------------------- */

export const MOCK_TRANSITIONS: { id: TransitionType; label: string; note: string }[] = [
  { id: 'cut', label: 'Cut', note: 'No interpolation between clips' },
  { id: 'fade', label: 'Fade', note: 'Opacity crossfade' },
  { id: 'dip', label: 'Dip', note: 'Through the project background colour' },
  { id: 'wipe-left', label: 'Wipe left', note: 'Hard edge travels left' },
  { id: 'wipe-right', label: 'Wipe right', note: 'Hard edge travels right' },
  { id: 'slide-up', label: 'Slide up', note: 'Outgoing clip slides up' },
  { id: 'zoom-in', label: 'Zoom in', note: 'Scale push on the incoming clip' },
];

export interface UiCaptionPreset {
  id: CaptionPresetId;
  label: string;
  description: string;
  sample: string;
}

export const MOCK_CAPTION_PRESETS: UiCaptionPreset[] = [
  { id: 'clean', label: 'Clean', description: 'Regular weight, no box, bottom third', sample: 'the light goes at six' },
  { id: 'bold', label: 'Bold', description: 'Heavy weight, uppercase, tight leading', sample: 'THE LIGHT GOES AT SIX' },
  { id: 'boxed', label: 'Boxed', description: 'Paper box behind the line', sample: 'the light goes at six' },
  { id: 'karaoke', label: 'Karaoke', description: 'Word-by-word highlight, needs word timings', sample: 'the light goes at six' },
  { id: 'minimal', label: 'Minimal', description: 'Small mono caption in the lower corner', sample: 'the light goes at six' },
];

export interface UiMotionCategory {
  id: string;
  label: string;
}

export const MOCK_MOTION_CATEGORIES: UiMotionCategory[] = [
  { id: 'title', label: 'Titles' },
  { id: 'lower-third', label: 'Lower thirds' },
  { id: 'caption', label: 'Caption bars' },
  { id: 'callout', label: 'Callouts' },
  { id: 'end-card', label: 'End cards' },
  { id: 'overlay', label: 'Overlays' },
];

export interface UiMotionTemplate {
  id: string;
  name: string;
  category: string;
  durationSec: number;
  seed: number;
  description: string;
}

/**
 * Display metadata only. The real templates come from the motion registry
 * (src/motion/registry.ts) once motion-graphics lands; ids here match the
 * planned template ids in task-5 so the swap is direct.
 */
export const MOCK_MOTION_TEMPLATES: UiMotionTemplate[] = [
  { id: 'kinetic-title', name: 'Kinetic title', category: 'title', durationSec: 3, seed: 2, description: 'Two-line display type, stagger reveal' },
  { id: 'lower-third', name: 'Lower third', category: 'lower-third', durationSec: 4, seed: 5, description: 'Name + role on a hairline rule' },
  { id: 'nameplate', name: 'Nameplate', category: 'lower-third', durationSec: 3.5, seed: 7, description: 'Tracked mono name, paper block' },
  { id: 'subtitle-bar', name: 'Subtitle bar', category: 'caption', durationSec: 4, seed: 9, description: 'Single line with a thin underline' },
  { id: 'stat-counter', name: 'Stat counter', category: 'data', durationSec: 3, seed: 11, description: 'Number counts up on a mono grid' },
  { id: 'quote-card', name: 'Quote card', category: 'title', durationSec: 5, seed: 13, description: 'Editorial quote with attribution rule' },
  { id: 'chapter-marker', name: 'Chapter marker', category: 'title', durationSec: 2.5, seed: 15, description: 'Index number and chapter line' },
  { id: 'end-card', name: 'End card', category: 'end-card', durationSec: 4, seed: 17, description: 'Wordmark and one line of type' },
  { id: 'callout-arrow', name: 'Callout arrow', category: 'callout', durationSec: 3, seed: 19, description: 'Hand-drawn arrow and label' },
  { id: 'cursor-highlight', name: 'Cursor highlight', category: 'callout', durationSec: 3, seed: 21, description: 'Spotlight follows a point' },
  { id: 'progress-bar', name: 'Progress bar', category: 'overlay', durationSec: 6, seed: 23, description: 'Hairline progress against a chapter' },
  { id: 'logo-bug', name: 'Logo bug', category: 'overlay', durationSec: 8, seed: 25, description: 'Small persistent mark, safe-area aware' },
];

/* -------------------------------------------------------------------------- */
/* Edit plan (example, clearly labelled in the UI)                            */
/* -------------------------------------------------------------------------- */

/**
 * A structurally real EditPlan, used to design the review screen before the AI
 * layer exists. The screen labels it "example" — it is never presented as the
 * result of a model run.
 */
export const MOCK_EXAMPLE_PLAN: EditPlan = {
  planVersion: 1,
  summary: 'Cut the first two minutes into a 32-second vertical teaser: keep the walk, drop the intro, add captions and two lower thirds.',
  questions: ['Should the teaser keep the original voiceover or use captions only?'],
  warnings: ['The plan references a transition that needs 0.6s of extra handle on clip 4.'],
  ops: [
    { op: 'set_project_settings', settings: { width: 1080, height: 1920, fps: 30 } },
    { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'ast_4821', start: 0, duration: 4.2, in: 2.4, label: 'opening walk' },
    { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'ast_street', start: 4.2, duration: 3.8, in: 0.4, label: 'street' },
    { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'ast_interview', start: 8, duration: 6.4, in: 12.2, label: 'interview' },
    { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'ast_4834', start: 14.4, duration: 5.2, in: 1.8, label: 'close' },
    { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'ast_street', start: 19.6, duration: 3.4, in: 9.1, label: 'street 2' },
    { op: 'add_clip', trackId: 'video', kind: 'video', mediaId: 'ast_4821', start: 23, duration: 4, in: 17.2, label: 'walk out' },
    { op: 'add_motion', templateId: 'kinetic-title', start: 0.2, duration: 3, trackId: 'overlay', params: { text: 'A WEEK IN PRAYAGRAJ' } },
    { op: 'add_motion', templateId: 'lower-third', start: 9.4, duration: 4, trackId: 'overlay', params: { name: 'Aarav', role: 'Filmmaker' } },
    { op: 'add_motion', templateId: 'end-card', start: 27, duration: 3, trackId: 'overlay', params: { text: 'Keep the light.' } },
    { op: 'set_transition', clipId: 'cl_02', edge: 'in', transition: { type: 'fade', duration: 0.4 } },
    { op: 'add_track', kind: 'caption', name: 'Captions' },
  ],
};

/* -------------------------------------------------------------------------- */
/* Providers (settings screen, no keys)                                       */
/* -------------------------------------------------------------------------- */

export interface UiProviderPreset {
  id: string;
  label: string;
  adapter: string;
  baseUrl: string;
  note: string;
  status: 'not-configured';
}

/**
 * Presets only. Nothing here is connected, tested or verified; the UI says so.
 * Once src/ai/catalog.ts lands these read from the provider catalog.
 */
export const MOCK_PROVIDER_PRESETS: UiProviderPreset[] = [
  { id: 'openai-compatible', label: 'OpenAI-compatible', adapter: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', note: 'OpenAI, OpenRouter, Groq, DeepSeek, Together, Ollama, LM Studio', status: 'not-configured' },
  { id: 'gemini', label: 'Google Gemini', adapter: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', note: 'Free tier available; model list depends on your key', status: 'not-configured' },
  { id: 'anthropic', label: 'Anthropic', adapter: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', note: 'Claude models; no free tier', status: 'not-configured' },
  { id: 'local', label: 'Local model', adapter: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', note: 'Ollama or LM Studio on this machine; no key needed', status: 'not-configured' },
];
