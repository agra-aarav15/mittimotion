/**
 * Prompt construction for the planning model.
 *
 * The system prompt is the contract: the model may only return ONE EditPlan
 * JSON object, using the real media/track/template ids given in the context.
 * Everything the model needs to be concrete is serialized here; everything the
 * app cannot promise (unknown templates, made-up fill, raw project JSON) is
 * explicitly forbidden.
 */
import type { EditPlan, Project } from '../core/types';
import type { MotionParam } from '../motion/types';
import type { ChatMessage, MediaAnalysis, MomentCandidate, PlanContext } from './types';
import { DEFAULT_SETTINGS } from '../core/types';

export const MAX_PLAN_OPS = 200;

export type PlanMode = PlanContext['mode'];

/**
 * Motion template metadata as the planner sees it. Structurally compatible with
 * `MotionTemplateSummary` and with motion-graphics' richer catalog entries
 * (which also carry duration ranges).
 */
export interface PromptMotionTemplate {
  id: string;
  name?: string;
  category: string;
  description: string;
  defaultDuration: number;
  minDuration?: number;
  maxDuration?: number;
  params?: MotionParam[];
}

export interface PlannerPromptOptions {
  mode: PlanMode;
  /** hard cap on clips the plan may create */
  maxClips?: number;
  /** hard cap on ops (schema max is 200) */
  maxPlanOps?: number;
  /** available motion templates; empty/undefined disables add_motion */
  motionTemplates?: PromptMotionTemplate[];
  /** keyless style preset ids, when the app has any */
  styleIds?: string[];
  /** requested output length in seconds */
  targetDuration?: number;
  /** extra mode-specific instruction (chunked planning) */
  extraInstructions?: string;
}

const MODE_INSTRUCTIONS: Record<PlanMode, string> = {
  'auto-clips':
    'MODE auto-clips: pick the strongest moments from the supplied source media and analysis, then build a compact vertical edit from them. ' +
    'Return add_clip ops for video/audio clips with accurate `in` points. Prefer 5-12 clips unless asked otherwise.',
  'auto-edit':
    'MODE auto-edit: build a complete edit from the brief. Arrange the supplied media into a polished vertical video, add titles/captions/motion only when the context lists available templates or caption ops fit the brief.',
  're-edit':
    'MODE re-edit: the timeline already exists. Change ONLY what the brief asks for (trim, reorder, restyle, add or remove elements). ' +
    'Reference existing clips by their `clipId`; do not rebuild the whole timeline unless explicitly asked.',
  chat: 'MODE chat: the user is talking to the editing assistant. Emit a plan only if they want the timeline changed; otherwise reply through `questions`/`summary` without ops.',
};

function formatCap(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : 'not set';
}

function formatMotionTemplates(entries: PromptMotionTemplate[] | undefined): string {
  if (!entries || entries.length === 0) {
    return 'MOTION TEMPLATES: none available in this build. Do NOT emit `add_motion` ops.';
  }
  const lines = entries.map((entry) => {
    const params = (entry.params ?? [])
      .map((param) => {
        const bits = [`${param.key}:${param.type}`];
        bits.push(`default=${JSON.stringify(param.default)}`);
        if (param.min !== undefined || param.max !== undefined) {
          bits.push(`range=${param.min ?? '…'}..${param.max ?? '…'}`);
        }
        if (param.options && param.options.length) bits.push(`options=${param.options.join('|')}`);
        return `${param.key}(${bits.join(',')})`;
      })
      .join(' ');
    return `- templateId="${entry.id}" category=${entry.category} duration=${entry.defaultDuration}s` +
      (entry.minDuration !== undefined || entry.maxDuration !== undefined ? ` (allowed ${entry.minDuration ?? '?'}..${entry.maxDuration ?? '?'}s)` : '') +
      ` — ${entry.description}` + (params ? `\n  params: ${params}` : '');
  });
  return ['MOTION TEMPLATES (only these ids may be used):', ...lines].join('\n');
}

/**
 * The exact EditPlan contract, written for a model. Kept in sync manually with
 * src/core/types.ts — the zod schema in src/core/schema.ts is the enforcement.
 */
export function editPlanFormatReference(): string {
  return `OUTPUT (ONE JSON object, nothing else):
{
  "planVersion": 1,
  "summary": "one plain sentence describing the edit",
  "questions": ["optional questions if essential info is missing"],
  "warnings": ["optional honest caveats for the user"],
  "ops": [ ...ops in apply order... ]
}

OPS — use only these shapes (all times are seconds as numbers, timeline starts at 0):
- {"op":"add_clip","trackId":<track id>,"kind":"video|image|audio|text|shape|caption|motion","mediaId":<media id for video/image/audio>,"start":0,"duration":3,"in":0,"speed":1,"label":"..."}
  text clips also take: "text":{"text":"...","fontSize":64,"align":"center","color":"#f2f0ea","uppercase":true}
- {"op":"update_clip","clipId":"<existing clip id>","props":{ ...any of start,duration,in,speed,transform,opacity,volume,muted,fadeIn,fadeOut,color,transitionIn,transitionOut,text,motion,keyframes,label }}
- {"op":"remove_clip","clipId":"<existing clip id>"}
- {"op":"move_clip","clipId":"<existing clip id>","start":12.5,"trackId":"<optional track id>"}
- {"op":"split_clip","clipId":"<existing clip id>","at":<timeline seconds strictly inside the clip>}
- {"op":"set_transition","clipId":"<existing clip id>","edge":"in|out","transition":{"type":"fade|dip|wipe-left|wipe-right|slide-up|zoom-in","duration":0.4} | null}
- {"op":"add_motion","templateId":"<id from MOTION TEMPLATES>","start":4,"duration":2.5,"params":{"text":"Aarav"},"trackId":"<overlay track id, optional>"}
- {"op":"add_captions","cues":[{"start":0.2,"end":1.8,"text":"hello","words":[{"start":0.2,"end":0.5,"text":"hello"}]}],"style":{"preset":"clean|bold|boxed|karaoke|minimal"}}
- {"op":"set_audio","clipId":"<existing clip id>","volume":0.8,"muted":false}
- {"op":"apply_style","styleId":"<id from STYLE PRESETS>","options":{}}
- {"op":"add_track","kind":"video|overlay|audio|caption|text","name":"..."}
- {"op":"set_project_settings","settings":{"width":1080,"height":1920,"fps":30}}`;
}

/** Build the system prompt shared by every planning/repair request. */
export function buildPlannerSystemPrompt(options: PlannerPromptOptions): string {
  const maxClips = formatCap(options.maxClips);
  const maxOps = Math.min(options.maxPlanOps ?? MAX_PLAN_OPS, MAX_PLAN_OPS);
  const defaultSettings = `${DEFAULT_SETTINGS.width}x${DEFAULT_SETTINGS.height}@${DEFAULT_SETTINGS.fps}fps (9:16 vertical)`;
  const styleLine =
    options.styleIds && options.styleIds.length > 0
      ? `STYLE PRESETS (only these ids): ${options.styleIds.join(', ')}`
      : 'STYLE PRESETS: none in this build. Do NOT emit `apply_style`.';

  return `You are the edit planner inside MittiMotion, a free local-first video editor. You plan edits; you never edit files or run code.

You may ONLY output ONE EditPlan JSON object. Never output a project file, HTML, code, markdown fences or commentary. The app validates and applies your plan as a single undoable step, and anything invalid is dropped.

${editPlanFormatReference()}

HARD RULES
1. Use ONLY media ids copied from MEDIA and track ids copied from TRACKS in the context. Never invent ids, file paths, URLs or API keys.
2. add_clip for kind video/image/audio MUST include mediaId and a positive duration. For video/audio: 0 <= in, and in + duration*speed <= the media duration. Images may be held for any reasonable duration.
3. Do not overlap clips on the same track. Times must be numbers in seconds; do not write timecode strings like "00:04".
4. Project default is ${defaultSettings}. Only emit set_project_settings if the brief asks for a different aspect ratio or fps.
5. Text clips require text.text. Keep text short (<= 60 characters per title, <= 90 per caption line). Caption cues must be sorted, non-overlapping, with end > start.
6. For add_motion: use only a templateId from MOTION TEMPLATES, with params that exist in that template's params and duration inside its allowed range. If no templates are listed, emit no add_motion ops.
7. update_clip/move_clip/remove_clip/split_clip/set_transition/set_audio must reference existing clip ids from CLIPS.
8. Caps for this request: at most ${maxClips} clips added, at most ${maxOps} ops. Prefer a small number of confident cuts over dozens of fragments.
9. If essential information is missing (e.g. no media, no idea what to cut), return an EditPlan with "ops": [] and explain in "questions". Do not invent footage, transcripts or analysis.
10. Never mention, request or repeat API keys. Never claim results you cannot know.
11. ${styleLine}
12. ${formatMotionTemplates(options.motionTemplates)}

${MODE_INSTRUCTIONS[options.mode]}
${options.targetDuration ? `TARGET LENGTH: about ${options.targetDuration} seconds total.` : ''}
${options.extraInstructions ?? ''}

Return the JSON object now.`;
}

// ---------------------------------------------------------------------------
// Context serialization
// ---------------------------------------------------------------------------

const MAX_MEDIA = 120;
const MAX_CLIPS = 240;
const MAX_MARKERS = 40;
const MAX_CANDIDATES = 40;
const MAX_TRANSCRIPT_CHARS = 12_000;

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function projectDuration(project: Project): number {
  let end = 0;
  for (const clip of project.clips) end = Math.max(end, clip.start + clip.duration);
  return round(end, 3);
}

export interface SerializedProject {
  name: string;
  settings: { width: number; height: number; fps: number; sampleRate: number; background: string };
  duration: number;
  tracks: { id: string; kind: string; name: string }[];
  media: Record<string, unknown>[];
  clips: Record<string, unknown>[];
  markers: { time: number; label: string }[];
  counts: { media: number; clips: number; tracks: number };
}

/** Compact, bounded project view for the prompt. Never includes file paths. */
export function serializeProjectForPrompt(project: Project): SerializedProject {
  const media = project.media.slice(0, MAX_MEDIA).map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    duration: round(asset.duration),
    ...(asset.width ? { width: asset.width } : {}),
    ...(asset.height ? { height: asset.height } : {}),
    ...(asset.hasAudio !== undefined ? { hasAudio: asset.hasAudio } : {}),
  }));
  const clips = project.clips.slice(0, MAX_CLIPS).map((clip) => {
    const entry: Record<string, unknown> = {
      id: clip.id,
      trackId: clip.trackId,
      kind: clip.kind,
      start: round(clip.start),
      duration: round(clip.duration),
    };
    if (clip.mediaId) entry.mediaId = clip.mediaId;
    if (clip.in !== 0) entry.in = round(clip.in);
    if (clip.speed !== 1) entry.speed = clip.speed;
    if (clip.label) entry.label = clip.label;
    if (clip.text?.text) entry.text = clip.text.text.slice(0, 60);
    if (clip.motion) entry.motion = { templateId: clip.motion.templateId };
    return entry;
  });
  return {
    name: project.name,
    settings: {
      width: project.settings.width,
      height: project.settings.height,
      fps: project.settings.fps,
      sampleRate: project.settings.sampleRate,
      background: project.settings.background,
    },
    duration: projectDuration(project),
    tracks: project.tracks.map((track) => ({ id: track.id, kind: track.kind, name: track.name })),
    media,
    clips,
    markers: project.markers.slice(0, MAX_MARKERS).map((marker) => ({ time: round(marker.time), label: marker.label })),
    counts: { media: project.media.length, clips: project.clips.length, tracks: project.tracks.length },
  };
}

export function serializeCandidates(candidates: MomentCandidate[] | undefined): string {
  if (!candidates || candidates.length === 0) return '';
  const rows = candidates.slice(0, MAX_CANDIDATES).map((candidate) => ({
    start: round(candidate.start),
    duration: round(candidate.duration),
    score: round(candidate.score, 2),
    reason: candidate.reason,
    ...(candidate.title ? { title: candidate.title } : {}),
  }));
  return `CANDIDATE MOMENTS (recommended picks from local analysis):\n${JSON.stringify(rows)}`;
}

export function serializeAnalysis(analysis: MediaAnalysis | undefined): string {
  if (!analysis) return '';
  const parts: string[] = [];
  if (analysis.shots) {
    const shots = analysis.shots.shots.slice(0, 120).map((time) => round(time, 2));
    parts.push(`shot boundaries (source seconds): ${JSON.stringify(shots)}`);
  }
  if (analysis.audio) {
    const beats = analysis.audio.beats.slice(0, 160).map((time) => round(time, 2));
    parts.push(`beats: ${JSON.stringify(beats)}`);
    const silence = analysis.audio.silence.slice(0, 60).map((range) => [round(range.start, 2), round(range.end, 2)]);
    parts.push(`silence ranges: ${JSON.stringify(silence)}`);
    if (analysis.audio.loudness.length > 0) {
      const loudness = analysis.audio.loudness.slice(0, 240).map((value) => round(value, 2));
      parts.push(`per-second loudness (0-1): ${JSON.stringify(loudness)}`);
    }
  }
  if (analysis.transcript && analysis.transcript.length > 0) {
    let text = '';
    for (const segment of analysis.transcript) {
      const line = `[${round(segment.start, 2)}-${round(segment.end, 2)}] ${segment.text.trim()}`;
      if (text.length + line.length > MAX_TRANSCRIPT_CHARS) {
        text += '\n[transcript truncated]';
        break;
      }
      text += `${line}\n`;
    }
    parts.push(`transcript (source seconds):\n${text.trim()}`);
  }
  if (analysis.notes && analysis.notes.length > 0) {
    parts.push(`analysis notes: ${analysis.notes.slice(0, 10).join(' | ')}`);
  }
  return parts.length > 0 ? `ANALYSIS:\n${parts.join('\n')}` : '';
}

export interface PlannerContextSections {
  project: string;
  analysis: string;
  candidates: string;
  selection: string;
  mode: string;
}

/** Build the user-turn context text (no images; images attach separately). */
export function buildPlannerContextText(ctx: PlanContext, options: PlannerPromptOptions): string {
  const project = serializeProjectForPrompt(ctx.project);
  const selected = ctx.selectedClipIds && ctx.selectedClipIds.length > 0 ? ctx.selectedClipIds : [];
  const framesNote =
    ctx.frames && ctx.frames.length > 0
      ? `FRAMES: ${ctx.frames.length} sampled frame(s) attached at source/timeline times ${JSON.stringify(
          ctx.frames.map((frame) => round(frame.time, 2)),
        )}. Use them only to understand content; do not cite them as ids.`
      : 'FRAMES: none attached.';
  const sections = [
    `USER BRIEF:\n${ctx.prompt.trim() || '(no brief — make a tasteful short edit)'}`,
    `MODE: ${options.mode}`,
    `CAPS: max ${options.maxClips ?? 'unset'} clips, max ${Math.min(options.maxPlanOps ?? MAX_PLAN_OPS, MAX_PLAN_OPS)} ops, target ${
      ctx.targetDuration ?? options.targetDuration ?? 'unset'
    } seconds.`,
    `PROJECT:\n${JSON.stringify(project, null, 1)}`,
    serializeAnalysis(ctx.mediaAnalysis),
    serializeCandidates(ctx.candidates),
    selected.length > 0 ? `SELECTED CLIPS (focus of this request): ${JSON.stringify(selected)}` : '',
    framesNote,
    'Return the single EditPlan JSON object now. No markdown.',
  ];
  return sections.filter(Boolean).join('\n\n');
}

/** Build the full planning conversation: system prompt + one user turn (with frames). */
export function buildPlannerMessages(ctx: PlanContext, options: PlannerPromptOptions): ChatMessage[] {
  const images = (ctx.frames ?? []).map((frame) => frame.image);
  const userMessage: ChatMessage = {
    role: 'user',
    content: buildPlannerContextText(ctx, options),
    ...(images.length > 0 ? { images } : {}),
  };
  return [{ role: 'system', content: buildPlannerSystemPrompt(options) }, userMessage];
}

/** Follow-up turn used by the repair loop; includes the invalid output. */
export function buildRepairMessages(
  ctx: PlanContext,
  options: PlannerPromptOptions,
  previousResponse: string,
  issues: string[],
): ChatMessage[] {
  const base = buildPlannerMessages(ctx, {
    ...options,
    extraInstructions:
      `${options.extraInstructions ?? ''}\nThis is a REPAIR turn: your previous answer failed validation. Fix every listed issue and return the complete corrected EditPlan JSON object.`.trim(),
  });
  const clipped = previousResponse.length > 8_000 ? `${previousResponse.slice(0, 8_000)}\n…[truncated]` : previousResponse;
  const repair: ChatMessage = {
    role: 'user',
    content: `Your previous answer was rejected by the EditPlan validator.

VALIDATION ISSUES:
${issues.slice(0, 12).map((issue) => `- ${issue}`).join('\n')}

Your previous answer (for reference):
${clipped}

Return the complete corrected EditPlan JSON object only. Do not apologise, do not explain, do not use markdown fences.`,
  };
  return [...base, { role: 'assistant', content: clipped }, repair];
}

/** Rough token estimate used for context-budget and UI cost hints (chars / 4). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Rough token estimate for a chat message including image parts. */
export function estimateMessageTokens(message: ChatMessage): number {
  const imageTokens = (message.images?.length ?? 0) * 500;
  return estimateTokens(message.content) + imageTokens;
}

export function totalTokenEstimate(messages: ChatMessage[]): number {
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

/** Validate that a plan object is structurally an EditPlan before zod runs. */
export function looksLikeEditPlan(value: unknown): value is Partial<EditPlan> {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.planVersion === 1 && Array.isArray(record.ops);
}
