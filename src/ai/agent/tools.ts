/**
 * Conversational Multi-Tool AI Agent — Tool Registry & Draft Executor.
 *
 * Every tool executes against a cloned draft `Project` using `applyEditOp` /
 * `applyTransaction` from `src/core/commands.ts` so the live Zustand store is
 * never mutated until the user clicks "Apply" (1 undoable transaction).
 */
import { applyTransaction } from '../../core/commands';
import { LOOKS } from '../../core/catalog/looks';
import { matchVibe, VIBES } from '../../core/catalog/vibes';
import { projectDuration } from '../../core/project';
import { parseEditOp } from '../../core/schema';
import {
  CUSTOM_COMPONENT_TEMPLATE_ID,
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  DEFAULT_CAPTION_STYLE,
  type CaptionCue,
  type CaptionPresetId,
  type Clip,
  type EditOp,
  type Grade,
  type MotionInstance,
  type Project,
  type TransitionType,
} from '../../core/types';
import { runMasterAutoEdit } from '../masterEdit';
import {
  getMotionBlueprint,
  matchMotionBlueprint,
  runMotionCompiler,
  validateMotionInstance,
  type MotionCompletion,
  type MotionReelAspect,
} from '../motionCompiler';
import {
  SKILLS,
  getSkill,
  hasSkillReference,
  loadSkillReference,
  skillLibraryLines,
} from '../skills';

export type AgentToolName =
  | 'inspect_timeline'
  | 'add_motion_scene'
  | 'cut_silences'
  | 'apply_color_look'
  | 'add_captions'
  | 'update_clips'
  | 'validate_frames'
  | 'load_skill';

export interface AgentToolExecution {
  id: string;
  name: AgentToolName;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  opsCount: number;
  durationMs: number;
  data?: Record<string, unknown>;
}

export interface AgentToolContext {
  draftProject: Project;
  playhead: number;
  selectedClipIds: string[];
  complete?: MotionCompletion;
  signal?: AbortSignal;
}

export interface AgentToolOutput {
  ok: boolean;
  summary: string;
  draftProject: Project;
  ops: EditOp[];
  data?: Record<string, unknown>;
}

export interface AgentToolSpec {
  name: AgentToolName;
  description: string;
  parameters: string;
}

export const AGENT_TOOL_SPECS: readonly AgentToolSpec[] = [
  {
    name: 'inspect_timeline',
    description: 'Inspect current project dimensions, fps, duration, tracks, clips, media bin assets, captions, and markers.',
    parameters: '{}',
  },
  {
    name: 'add_motion_scene',
    description: 'Compile and add one or more art-directed motion scenes (MotionSites blueprints) to the draft timeline.',
    parameters: '{ "prompt": string, "durationSec"?: number, "start"?: number, "blueprintId"?: string, "engine"?: "auto"|"code-sdk"|"scene-dsl"|"component-svg" }',
  },
  {
    name: 'cut_silences',
    description: 'Remove dead-air gaps and tighten silent pauses across timeline clips using local acoustic/timeline analysis.',
    parameters: '{ "minGapSec"?: number, "targetStyle"?: "talking-head-jump"|"viral-beat-sync" }',
  },
  {
    name: 'apply_color_look',
    description: 'Apply a curated color look / vibe / accent palette (e.g. obsidian, amber, teal-ember, warm film) to clips.',
    parameters: '{ "look": string, "intensity"?: number, "clipIds"?: string[] }',
  },
  {
    name: 'add_captions',
    description: 'Add timed caption cues (supports clean, bold, boxed, karaoke, minimal, hormozi, bounce presets).',
    parameters: '{ "text"?: string, "preset"?: "clean"|"bold"|"boxed"|"karaoke"|"minimal"|"hormozi"|"bounce", "cues"?: [{ "start": number, "end": number, "text": string }] }',
  },
  {
    name: 'update_clips',
    description: 'Modify existing clips: speed/duration (e.g. make hook faster), accent color, transitions between scenes, or explicit EditOps.',
    parameters: '{ "clipIndex"?: number, "clipId"?: string, "duration"?: number, "durationScale"?: number, "accent"?: string, "transitionIn"?: { "type": string, "duration": number }, "ops"?: EditOp[] }',
  },
  {
    name: 'validate_frames',
    description: 'Run headless 5-frame verification across all programmatic motion clips in the draft project.',
    parameters: '{ "clipIds"?: string[] }',
  },
  {
    name: 'load_skill',
    description:
      'Load one first-party Directing skill (house timing, layout and verification guidance) by name, optionally with one of its reference documents. Call with no name to list the library. Two skills are already selected per request; use this only when you need a third or a deeper reference.',
    parameters: '{ "name"?: string, "reference"?: string }',
  },
];

const NAMED_COLORS: Record<string, { accent: string; accentBright: string }> = {
  amber: { accent: '#f59e0b', accentBright: '#fcd34d' },
  gold: { accent: '#d6a96a', accentBright: '#edd1a3' },
  terracotta: { accent: '#ff6a1a', accentBright: '#f0a077' },
  orange: { accent: '#ff6a1a', accentBright: '#f0a077' },
  coral: { accent: '#ff6f3c', accentBright: '#ffa37c' },
  red: { accent: '#ff3b1d', accentBright: '#ff7659' },
  vermilion: { accent: '#ff3b1d', accentBright: '#ff7659' },
  emerald: { accent: '#10b981', accentBright: '#6ee7b7' },
  green: { accent: '#22c55e', accentBright: '#86efac' },
  blue: { accent: '#3b82f6', accentBright: '#93c5fd' },
  ivory: { accent: '#f3ede4', accentBright: '#ffffff' },
  white: { accent: '#f3ede4', accentBright: '#ffffff' },
};

export function resolveAccentColor(input: string): { accent: string; accentBright: string } | null {
  const clean = input.trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/i.test(clean)) {
    return { accent: clean, accentBright: clean };
  }
  for (const [name, pair] of Object.entries(NAMED_COLORS)) {
    if (clean.includes(name)) return pair;
  }
  return null;
}

function aspectForProject(project: Project): MotionReelAspect {
  const { width, height } = project.settings;
  if (height > width) return '9:16';
  if (Math.abs(width - height) <= Math.max(width, height) * 0.05) return '1:1';
  return '16:9';
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------

function toolInspectTimeline(ctx: AgentToolContext): AgentToolOutput {
  const project = ctx.draftProject;
  const sortedClips = [...project.clips].sort((a, b) => a.start - b.start);
  const summaryData = {
    name: project.name,
    settings: project.settings,
    durationSec: round2(projectDuration(project)),
    tracks: project.tracks.map((t) => ({ id: t.id, kind: t.kind, name: t.name })),
    clips: sortedClips.map((c, index) => ({
      index: index + 1,
      id: c.id,
      kind: c.kind,
      label: c.label || c.text?.text || c.motion?.templateId || c.id,
      trackId: c.trackId,
      start: round2(c.start),
      duration: round2(c.duration),
      speed: c.speed,
      hasGrade: Boolean(c.grade),
      look: c.grade?.look,
      transitionIn: c.transitionIn?.type,
      transitionOut: c.transitionOut?.type,
      motionTemplate: c.motion?.templateId,
      accent:
        (typeof c.motion?.params?.accent === 'string' && c.motion.params.accent) ||
        c.motion?.sceneSpec?.theme?.accent,
    })),
    mediaCount: project.media.length,
    media: project.media.slice(0, 20).map((m) => ({
      id: m.id,
      name: m.name,
      kind: m.kind,
      duration: round2(m.duration),
      hasAudio: m.hasAudio,
    })),
    captionCount: project.clips.filter((c) => c.kind === 'caption').length,
    markerCount: project.markers.length,
  };
  return {
    ok: true,
    summary: `Inspected timeline: ${sortedClips.length} clip(s), ${round2(projectDuration(project))}s total, ${project.media.length} media asset(s).`,
    draftProject: project,
    ops: [],
    data: summaryData,
  };
}

async function toolAddMotionScene(
  args: Record<string, unknown>,
  ctx: AgentToolContext,
): Promise<AgentToolOutput> {
  const prompt = typeof args.prompt === 'string' && args.prompt.trim()
    ? args.prompt.trim()
    : 'Confident product launch reel with kinetic typography';
  const durationSec = typeof args.durationSec === 'number' && Number.isFinite(args.durationSec)
    ? Math.max(3, Math.min(120, args.durationSec))
    : 15;
  const startOffset = typeof args.start === 'number' && Number.isFinite(args.start)
    ? Math.max(0, args.start)
    : ctx.draftProject.clips.length === 0
      ? 0
      : round2(projectDuration(ctx.draftProject));
  const blueprint = typeof args.blueprintId === 'string' && args.blueprintId.trim()
    ? getMotionBlueprint(args.blueprintId)
    : matchMotionBlueprint(prompt);
  const engine =
    args.engine === 'code-sdk' || args.engine === 'scene-dsl' || args.engine === 'component-svg'
      ? args.engine
      : 'auto';

  const compiled = await runMotionCompiler(
    {
      prompt,
      durationSec,
      aspect: aspectForProject(ctx.draftProject),
      engine,
      blueprintId: blueprint.id,
      context: {
        hasFootage: ctx.draftProject.media.some((m) => m.kind === 'video' || m.kind === 'image'),
        existingDurationSec: projectDuration(ctx.draftProject),
        mediaLabels: ctx.draftProject.media.slice(0, 8).map((m) => m.name),
      },
    },
    {
      ...(ctx.complete ? { complete: ctx.complete } : {}),
      signal: ctx.signal,
    },
  );

  const shiftedOps: EditOp[] = compiled.ops.map((op) => ({
    ...op,
    start: round2(op.start + startOffset),
  }));

  const tx = applyTransaction(ctx.draftProject, shiftedOps);
  if (!tx.changed) {
    return {
      ok: false,
      summary: `Motion compiler built ${compiled.scenes.length} scene(s) but none applied cleanly.`,
      draftProject: ctx.draftProject,
      ops: [],
      data: { warnings: tx.warnings },
    };
  }
  return {
    ok: true,
    summary: `Added ${tx.appliedOps.length} motion scene(s) using "${blueprint.name}" (${round2(durationSec)}s starting at ${startOffset}s).`,
    draftProject: tx.project,
    ops: tx.appliedOps,
    data: {
      blueprintId: blueprint.id,
      scenes: compiled.scenes.map((s) => ({ title: s.title, duration: s.duration, engine: s.engine, verified: s.verified })),
      createdClipIds: tx.createdClipIds,
    },
  };
}

async function toolCutSilences(
  args: Record<string, unknown>,
  ctx: AgentToolContext,
): Promise<AgentToolOutput> {
  const project = ctx.draftProject;
  const minGapSec = typeof args.minGapSec === 'number' && Number.isFinite(args.minGapSec) ? Math.max(0.05, args.minGapSec) : 0.25;
  const hasAudibleMedia = project.media.some((m) => m.hasAudio && m.duration > 0.5);

  if (hasAudibleMedia && project.media.some((m) => m.kind === 'video')) {
    try {
      const styleId = args.targetStyle === 'viral-beat-sync' ? 'viral-beat-sync' : 'talking-head-jump';
      const master = await runMasterAutoEdit(
        project,
        { styleId, engineMode: 'local-grammar-only' },
        { analyze: false },
      );
      if (master.plan.ops.length > 0) {
        const tx = applyTransaction(project, master.plan.ops);
        if (tx.changed) {
          return {
            ok: true,
            summary: `Tightened silences & pacing across ${tx.appliedOps.length} operation(s) (${styleId}).`,
            draftProject: tx.project,
            ops: tx.appliedOps,
            data: { styleId, warnings: tx.warnings },
          };
        }
      }
    } catch {
      // Fall through to gap compaction on existing timeline clips.
    }
  }

  // Timeline gap compaction: remove dead air > minGapSec between clips on each track.
  const ops: EditOp[] = [];
  for (const track of project.tracks) {
    const trackClips = project.clips
      .filter((c) => c.trackId === track.id)
      .sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const clip of trackClips) {
      if (clip.start - cursor > minGapSec) {
        ops.push({ op: 'move_clip', clipId: clip.id, start: round2(cursor) });
        cursor += clip.duration;
      } else {
        cursor = Math.max(cursor, clip.start + clip.duration);
      }
    }
  }

  if (ops.length === 0) {
    return {
      ok: true,
      summary: project.clips.length === 0
        ? 'Timeline is empty — no silent gaps or clips to trim.'
        : 'No silent gaps over 0.25s found between clips; timeline is already tight.',
      draftProject: project,
      ops: [],
    };
  }

  const tx = applyTransaction(project, ops);
  return {
    ok: tx.changed,
    summary: tx.changed
      ? `Closed ${tx.appliedOps.length} silent timeline gap(s) (> ${minGapSec}s).`
      : 'Could not compact timeline gaps.',
    draftProject: tx.project,
    ops: tx.appliedOps,
  };
}

function toolApplyColorLook(
  args: Record<string, unknown>,
  ctx: AgentToolContext,
): AgentToolOutput {
  const query = typeof args.look === 'string' && args.look.trim()
    ? args.look.trim()
    : typeof args.vibe === 'string' && args.vibe.trim()
      ? args.vibe.trim()
      : 'obsidian';
  const lower = query.toLowerCase();
  const intensity = typeof args.intensity === 'number' && Number.isFinite(args.intensity)
    ? Math.max(0.1, Math.min(1, args.intensity))
    : 0.85;

  const targetIds = Array.isArray(args.clipIds) && args.clipIds.length > 0
    ? new Set(args.clipIds.filter((id): id is string => typeof id === 'string'))
    : null;
  const targets = ctx.draftProject.clips.filter((c) => (!targetIds || targetIds.has(c.id)));

  // Match curated look or vibe
  const lookMatch =
    LOOKS.find((l) => l.id === lower || l.name.toLowerCase() === lower || lower.includes(l.id.replace('-', ' '))) ??
    (lower.includes('obsidian')
      ? LOOKS.find((l) => l.id === 'nightfall') ?? LOOKS[0]
      : lower.includes('amber') || lower.includes('warm')
        ? LOOKS.find((l) => l.id === 'amber-cinema') ?? LOOKS[0]
        : lower.includes('teal')
          ? LOOKS.find((l) => l.id === 'teal-ember') ?? LOOKS[0]
          : null);

  const vibeMatch = matchVibe(query)?.vibe ?? VIBES.find((v) => v.id === lower || v.name.toLowerCase().includes(lower));

  const ops: EditOp[] = [];
  const lookId = lookMatch?.id ?? vibeMatch?.look ?? 'amber-cinema';
  const gradePatch: Partial<Grade> = lookMatch
    ? { ...lookMatch.grade, look: lookMatch.id }
    : vibeMatch
      ? { ...vibeMatch.grade, look: vibeMatch.look }
      : { contrast: 1.12, shadows: -0.06, blacks: -0.04, gain: { r: 1.04, g: 1.0, b: 0.96 }, look: 'obsidian' };

  const bp = matchMotionBlueprint(query);

  for (const clip of targets) {
    if (clip.kind === 'video' || clip.kind === 'image') {
      ops.push({
        op: 'apply_grade',
        clipId: clip.id,
        grade: scaleGrade(gradePatch, intensity),
      });
    } else if (clip.kind === 'motion' && clip.motion) {
      const nextMotion = updateMotionTheme(clip.motion, {
        bgPrimary: bp.palette.bgPrimary,
        bgSecondary: bp.palette.bgSecondary,
        surface: bp.palette.surface,
        border: bp.palette.border,
        textPrimary: bp.palette.textPrimary,
        textMuted: bp.palette.textMuted,
        accent: bp.palette.accent,
        accentBright: bp.palette.accentBright,
      });
      ops.push({
        op: 'update_clip',
        clipId: clip.id,
        props: { motion: nextMotion },
      });
    }
  }

  if (ops.length === 0) {
    return {
      ok: false,
      summary: 'No clips on the timeline to apply a color look to.',
      draftProject: ctx.draftProject,
      ops: [],
    };
  }

  const tx = applyTransaction(ctx.draftProject, ops);
  return {
    ok: tx.changed,
    summary: tx.changed
      ? `Applied "${lookMatch?.name ?? vibeMatch?.name ?? bp.name}" look (${lookId}) to ${tx.appliedOps.length} clip(s).`
      : 'The look matched the existing clip values (no change needed).',
    draftProject: tx.project,
    ops: tx.appliedOps,
    data: { look: lookId, blueprint: bp.id },
  };
}

function scaleGrade(grade: Partial<Grade>, intensity: number): Partial<Grade> {
  if (intensity >= 0.99) return grade;
  const out: Partial<Grade> = { ...grade };
  const lerpOne = (v: number | undefined): number | undefined =>
    typeof v === 'number' ? round2(1 + (v - 1) * intensity) : undefined;
  const lerpZero = (v: number | undefined): number | undefined =>
    typeof v === 'number' ? round2(v * intensity) : undefined;
  if (out.exposure !== undefined) out.exposure = lerpZero(out.exposure);
  if (out.contrast !== undefined) out.contrast = lerpOne(out.contrast);
  if (out.saturation !== undefined) out.saturation = lerpOne(out.saturation);
  if (out.vibrance !== undefined) out.vibrance = lerpOne(out.vibrance);
  if (out.temperature !== undefined) out.temperature = lerpZero(out.temperature);
  if (out.highlights !== undefined) out.highlights = lerpZero(out.highlights);
  if (out.shadows !== undefined) out.shadows = lerpZero(out.shadows);
  if (out.vignette !== undefined) out.vignette = lerpZero(out.vignette);
  return out;
}

function updateMotionTheme(
  motion: MotionInstance,
  patch: Partial<{
    bgPrimary: string;
    bgSecondary: string;
    surface: string;
    border: string;
    textPrimary: string;
    textMuted: string;
    accent: string;
    accentBright: string;
  }>,
): MotionInstance {
  const nextParams = {
    ...(motion.params ?? {}),
    ...(patch.accent ? { accent: patch.accent } : {}),
  };
  let nextSceneSpec = motion.sceneSpec;
  if (nextSceneSpec) {
    nextSceneSpec = {
      ...nextSceneSpec,
      theme: { ...nextSceneSpec.theme, ...patch },
    };
  }
  let nextScriptModule = motion.scriptModule;
  if (nextScriptModule) {
    const themeFile = nextScriptModule.files.find((f) => f.path === 'theme.js');
    if (themeFile && patch.accent) {
      const merged = {
        bgPrimary: patch.bgPrimary ?? '#0f0e0d',
        bgSecondary: patch.bgSecondary ?? '#12100e',
        surface: patch.surface ?? '#1b1816',
        border: patch.border ?? '#2e2925',
        textPrimary: patch.textPrimary ?? '#f3ede4',
        textMuted: patch.textMuted ?? '#a89e93',
        accent: patch.accent,
        accentBright: patch.accentBright ?? patch.accent,
      };
      nextScriptModule = {
        ...nextScriptModule,
        files: nextScriptModule.files.map((f) =>
          f.path === 'theme.js'
            ? {
                ...f,
                code: `// Shared design tokens.\nmodule.exports = ${JSON.stringify(merged, null, 2)};\n`,
              }
            : f,
        ),
      };
    }
  }
  return {
    ...motion,
    params: nextParams,
    ...(nextSceneSpec ? { sceneSpec: nextSceneSpec } : {}),
    ...(nextScriptModule ? { scriptModule: nextScriptModule } : {}),
  };
}

function toolAddCaptions(
  args: Record<string, unknown>,
  ctx: AgentToolContext,
): AgentToolOutput {
  const presetRaw = typeof args.preset === 'string' ? args.preset.toLowerCase() : 'hormozi';
  const allowedPresets: readonly CaptionPresetId[] = ['clean', 'bold', 'boxed', 'karaoke', 'minimal', 'hormozi', 'bounce'];
  const preset: CaptionPresetId = allowedPresets.includes(presetRaw as CaptionPresetId)
    ? (presetRaw as CaptionPresetId)
    : 'hormozi';

  const cues: CaptionCue[] = [];
  if (Array.isArray(args.cues)) {
    for (const raw of args.cues) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const start = Number(item.start);
      const end = Number(item.end);
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) {
        cues.push({ start: round2(start), end: round2(end), text });
      }
    }
  }

  if (cues.length === 0) {
    const rawText = typeof args.text === 'string' && args.text.trim()
      ? args.text.trim()
      : ctx.draftProject.clips
          .filter((c) => c.label)
          .map((c) => c.label!)
          .join('. ');
    if (!rawText) {
      return {
        ok: false,
        summary: 'No speech transcript or caption text provided. Pass text/cues or transcribe audio first.',
        draftProject: ctx.draftProject,
        ops: [],
      };
    }
    const phrases = rawText
      .split(/[.!?\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const totalDur = Math.max(phrases.length * 2, projectDuration(ctx.draftProject) || phrases.length * 2.5);
    const slot = totalDur / Math.max(1, phrases.length);
    phrases.forEach((phrase, idx) => {
      const start = round2(idx * slot);
      const end = round2(Math.max(start + 0.5, (idx + 1) * slot - 0.05));
      const wordsRaw = phrase.split(/\s+/).filter(Boolean);
      const wordDur = (end - start) / Math.max(1, wordsRaw.length);
      cues.push({
        start,
        end,
        text: phrase,
        words: wordsRaw.map((w, wi) => ({
          text: w,
          start: round2(start + wi * wordDur),
          end: round2(start + (wi + 1) * wordDur),
        })),
      });
    });
  }

  const op: EditOp = {
    op: 'add_captions',
    cues,
    style: {
      ...DEFAULT_CAPTION_STYLE,
      preset,
      uppercase: preset === 'hormozi' || preset === 'bold',
    },
  };
  const tx = applyTransaction(ctx.draftProject, [op]);
  return {
    ok: tx.changed,
    summary: tx.changed
      ? `Added ${cues.length} caption cue(s) in "${preset}" style.`
      : 'Captions matched existing cues (no changes).',
    draftProject: tx.project,
    ops: tx.appliedOps,
  };
}

function toolUpdateClips(
  args: Record<string, unknown>,
  ctx: AgentToolContext,
): AgentToolOutput {
  const project = ctx.draftProject;
  const sortedClips = [...project.clips].sort((a, b) => a.start - b.start);
  const ops: EditOp[] = [];

  // 1) Explicit EditOps array from LLM
  if (Array.isArray(args.ops)) {
    for (const rawOp of args.ops) {
      const parsed = parseEditOp(rawOp);
      if (parsed.ok) ops.push(parsed.op);
    }
  }

  // 2) Semantic clip targeting (by clipId or 1-based clipIndex)
  const targetClip: Clip | undefined =
    typeof args.clipId === 'string'
      ? sortedClips.find((c) => c.id === args.clipId)
      : typeof args.clipIndex === 'number' && Number.isFinite(args.clipIndex)
        ? sortedClips[Math.max(0, Math.min(sortedClips.length - 1, Math.round(args.clipIndex) - 1))]
        : undefined;

  if (ops.length === 0) {
    // Accent color update across target clip or all motion clips
    if (typeof args.accent === 'string' && args.accent.trim()) {
      const resolved = resolveAccentColor(args.accent);
      const targets = targetClip ? [targetClip] : sortedClips.filter((c) => c.kind === 'motion');
      for (const clip of targets) {
        if (!clip.motion) continue;
        const nextMotion = updateMotionTheme(clip.motion, {
          accent: resolved?.accent ?? args.accent.trim(),
          accentBright: resolved?.accentBright ?? args.accent.trim(),
        });
        ops.push({ op: 'update_clip', clipId: clip.id, props: { motion: nextMotion } });
      }
    }

    // Duration / speed adjustment (e.g. "Make the hook faster")
    const scale = typeof args.durationScale === 'number' && Number.isFinite(args.durationScale)
      ? Math.max(0.25, Math.min(4, args.durationScale))
      : undefined;
    const explicitDuration = typeof args.duration === 'number' && Number.isFinite(args.duration)
      ? Math.max(0.3, Math.min(600, args.duration))
      : undefined;

    if ((scale !== undefined || explicitDuration !== undefined) && (targetClip || sortedClips[0])) {
      const clip = targetClip ?? sortedClips[0];
      const nextDur = round2(explicitDuration ?? Math.max(0.4, clip.duration * (scale ?? 1)));
      const delta = nextDur - clip.duration;
      ops.push({ op: 'update_clip', clipId: clip.id, props: { duration: nextDur } });
      // Shift subsequent clips on the same track so the reel stays contiguous!
      if (Math.abs(delta) > 0.01) {
        for (const sibling of sortedClips) {
          if (sibling.id !== clip.id && sibling.trackId === clip.trackId && sibling.start >= clip.start + clip.duration - 0.05) {
            ops.push({ op: 'move_clip', clipId: sibling.id, start: round2(Math.max(0, sibling.start + delta)) });
          }
        }
      }
    }

    // Transition in/out (e.g. "Add a transition before scene 3")
    if (args.transitionIn && typeof args.transitionIn === 'object') {
      const tr = args.transitionIn as Record<string, unknown>;
      const clip = targetClip ?? sortedClips[Math.min(2, sortedClips.length - 1)];
      if (clip) {
        const type = (typeof tr.type === 'string' ? tr.type : 'dissolve') as TransitionType;
        const duration = typeof tr.duration === 'number' && Number.isFinite(tr.duration)
          ? Math.max(0.1, Math.min(clip.duration / 2, tr.duration))
          : 0.45;
        ops.push({
          op: 'set_transition',
          clipId: clip.id,
          edge: 'in',
          transition: { type, duration: round2(duration) },
        });
      }
    }
  }

  if (ops.length === 0) {
    return {
      ok: false,
      summary: 'No matching clips or valid update parameters found.',
      draftProject: project,
      ops: [],
    };
  }

  const tx = applyTransaction(project, ops);
  return {
    ok: tx.changed,
    summary: tx.changed
      ? `Updated timeline with ${tx.appliedOps.length} operation(s).`
      : `No changes applied (${tx.warnings[0] ?? 'already up to date'}).`,
    draftProject: tx.project,
    ops: tx.appliedOps,
    data: { warnings: tx.warnings },
  };
}

function toolValidateFrames(
  args: Record<string, unknown>,
  ctx: AgentToolContext,
): AgentToolOutput {
  const project = ctx.draftProject;
  const filterIds = Array.isArray(args.clipIds)
    ? new Set(args.clipIds.filter((id): id is string => typeof id === 'string'))
    : null;
  const motionClips = project.clips.filter(
    (c) =>
      c.kind === 'motion' &&
      c.motion &&
      (!filterIds || filterIds.has(c.id)) &&
      (c.motion.templateId === CUSTOM_SCENE_TEMPLATE_ID ||
        c.motion.templateId === CUSTOM_SCRIPT_TEMPLATE_ID ||
        c.motion.templateId === CUSTOM_COMPONENT_TEMPLATE_ID ||
        Boolean(c.motion.sceneSpec) ||
        Boolean(c.motion.scriptModule)),
  );

  const issues: string[] = [];
  let passed = 0;

  for (const clip of motionClips) {
    if (!clip.motion) continue;
    const report = validateMotionInstance(clip.motion, {
      duration: Math.max(0.1, clip.duration),
      width: project.settings.width,
      height: project.settings.height,
    });
    if (report.ok) {
      passed += 1;
    } else {
      issues.push(`${clip.label || clip.id}: ${report.diagnostics}`);
    }
  }

  // Also check basic timeline integrity
  for (const clip of project.clips) {
    if (!Number.isFinite(clip.start) || clip.start < 0 || !Number.isFinite(clip.duration) || clip.duration <= 0) {
      issues.push(`Clip ${clip.id} has invalid timing (${clip.start}s..+${clip.duration}s).`);
    }
  }

  const ok = issues.length === 0;
  return {
    ok,
    summary: ok
      ? `Validated ${motionClips.length} programmatic scene(s) × 5 frames (${project.clips.length} total clips): 0 errors.`
      : `Validation found ${issues.length} issue(s) across ${motionClips.length} scene(s).`,
    draftProject: project,
    ops: [],
    data: {
      checkedMotionClips: motionClips.length,
      passedMotionClips: passed,
      totalClips: project.clips.length,
      issues,
    },
  };
}

// ---------------------------------------------------------------------------
// Skill library access
// ---------------------------------------------------------------------------

/**
 * Let the model pull a skill the selector did not choose (the 2-skill injection cap is a
 * prompt-budget decision, not a permission one), or read a skill's deeper reference.
 */
async function toolLoadSkill(
  args: Record<string, unknown>,
  ctx: AgentToolContext,
): Promise<AgentToolOutput> {
  const requested = typeof args.name === 'string' ? args.name.trim() : '';

  if (!requested) {
    return {
      ok: true,
      summary: `Skill library has ${SKILLS.length} skill(s): ${SKILLS.map((skill) => skill.name).join(', ')}.`,
      draftProject: ctx.draftProject,
      ops: [],
      data: { skills: skillLibraryLines() },
    };
  }

  const skill = getSkill(requested);
  if (!skill) {
    return {
      ok: false,
      summary: `Unknown skill "${requested}". Available: ${SKILLS.map((entry) => entry.name).join(', ')}.`,
      draftProject: ctx.draftProject,
      ops: [],
      data: { available: SKILLS.map((entry) => entry.name) },
    };
  }

  const referenceArg = typeof args.reference === 'string' ? args.reference.trim() : '';
  if (referenceArg) {
    if (!hasSkillReference(skill.name, referenceArg) || skill.linkedReferences.length === 0) {
      return {
        ok: false,
        summary:
          skill.linkedReferences.length === 0
            ? `Skill "${skill.name}" has no reference documents.`
            : `Skill "${skill.name}" has no reference "${referenceArg}". Available: ${skill.linkedReferences.join(', ')}.`,
        draftProject: ctx.draftProject,
        ops: [],
        data: { skill: skill.name, references: [...skill.linkedReferences] },
      };
    }
    const text = await loadSkillReference(skill.name, referenceArg);
    if (text === null) {
      return {
        ok: false,
        summary: `Reference "${referenceArg}" for skill "${skill.name}" could not be loaded.`,
        draftProject: ctx.draftProject,
        ops: [],
        data: { skill: skill.name, references: [...skill.linkedReferences] },
      };
    }
    return {
      ok: true,
      summary: `Loaded reference "${referenceArg}" for skill "${skill.name}".`,
      draftProject: ctx.draftProject,
      ops: [],
      data: { skill: skill.name, reference: referenceArg, body: text },
    };
  }

  return {
    ok: true,
    summary: `Loaded skill "${skill.name}" (v${skill.version}, ${skill.bodyBytes} bytes${
      skill.linkedReferences.length > 0 ? `, ${skill.linkedReferences.length} reference(s)` : ''
    }).`,
    draftProject: ctx.draftProject,
    ops: [],
    data: {
      skill: skill.name,
      version: skill.version,
      body: skill.body,
      ...(skill.linkedReferences.length > 0 ? { references: [...skill.linkedReferences] } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export async function executeAgentTool(
  name: AgentToolName,
  args: Record<string, unknown>,
  ctx: AgentToolContext,
): Promise<{ output: AgentToolOutput; execution: AgentToolExecution }> {
  const startedAt = Date.now();
  let output: AgentToolOutput;

  switch (name) {
    case 'inspect_timeline':
      output = toolInspectTimeline(ctx);
      break;
    case 'add_motion_scene':
      output = await toolAddMotionScene(args, ctx);
      break;
    case 'cut_silences':
      output = await toolCutSilences(args, ctx);
      break;
    case 'apply_color_look':
      output = toolApplyColorLook(args, ctx);
      break;
    case 'add_captions':
      output = toolAddCaptions(args, ctx);
      break;
    case 'update_clips':
      output = toolUpdateClips(args, ctx);
      break;
    case 'validate_frames':
      output = toolValidateFrames(args, ctx);
      break;
    case 'load_skill':
      output = await toolLoadSkill(args, ctx);
      break;
    default:
      output = {
        ok: false,
        summary: `Unknown tool "${String(name)}".`,
        draftProject: ctx.draftProject,
        ops: [],
      };
  }

  const durationMs = Math.max(1, Date.now() - startedAt);
  return {
    output,
    execution: {
      id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      args,
      ok: output.ok,
      summary: output.summary,
      opsCount: output.ops.length,
      durationMs,
      ...(output.data ? { data: output.data } : {}),
    },
  };
}

export function cloneDraftProject(project: Project): Project {
  // A draft is a deep copy the agent may edit freely; the live project is never
  // touched until the user applies the draft as one transaction.
  return typeof structuredClone === 'function'
    ? structuredClone(project)
    : (JSON.parse(JSON.stringify(project)) as Project);
}
