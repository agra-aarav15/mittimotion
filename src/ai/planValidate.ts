/**
 * Semantic validation/repair of an AI-produced EditPlan against the actual
 * project. Zod (`parseEditPlan`) already guarantees the *shape*; this layer
 * guarantees the *content*: ids exist, durations fit the media, tracks/kinds
 * match, templates exist. Invalid ops are dropped with an honest warning —
 * nothing is invented to fill a gap.
 */
import type {
  AddCaptionsOp,
  AddClipOp,
  AddMotionOp,
  CaptionCue,
  EditOp,
  EditPlan,
  Project,
  TrackKind,
} from '../core/types';
import type { PromptMotionTemplate } from './prompt';
import { DEFAULT_SETTINGS } from '../core/types';
import { CUSTOM_SCENE_TEMPLATE_ID, CUSTOM_SCRIPT_TEMPLATE_ID } from '../core/types';
import { isProgrammaticTemplateId, sanitiseSceneSpec, sanitiseScriptModule } from '../core/programmatic';

export interface PlanValidationContext {
  project: Project;
  maxClips?: number;
  maxPlanOps?: number;
  motionTemplates?: PromptMotionTemplate[];
  styleIds?: string[];
  targetDuration?: number;
}

export interface PlanValidationResult {
  plan: EditPlan;
  warnings: string[];
}

const MAX_SCHEMA_OPS = 200;
const MAX_CAPTION_CUES = 600;
const MAX_TRACKS = 16;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clipEnd(start: number, duration: number): number {
  return start + duration;
}

function findTrackForKind(project: Project, kind: EditOp): string | null {
  if (kind.op !== 'add_clip') return null;
  const candidates: TrackKind[] =
    kind.kind === 'video' || kind.kind === 'image'
      ? ['video', 'overlay']
      : kind.kind === 'audio'
        ? ['audio']
        : kind.kind === 'caption'
          ? ['caption']
          : kind.kind === 'motion'
            ? ['overlay', 'video']
            : ['text', 'overlay'];
  for (const trackKind of candidates) {
    const track = project.tracks.find((entry) => entry.kind === trackKind);
    if (track) return track.id;
  }
  return null;
}

/**
 * Validate and repair a structurally-valid EditPlan against the project.
 * Returns a new plan; the input is not mutated.
 */
export function validatePlanAgainstProject(plan: EditPlan, context: PlanValidationContext): PlanValidationResult {
  const { project } = context;
  const warnings: string[] = [];
  const mediaById = new Map(project.media.map((asset) => [asset.id, asset]));
  const trackById = new Map(project.tracks.map((track) => [track.id, track]));
  const clipById = new Map(project.clips.map((clip) => [clip.id, clip]));
  const motionById = new Map((context.motionTemplates ?? []).map((template) => [template.id, template]));
  const styleIds = new Set(context.styleIds ?? []);
  const maxClips = context.maxClips ?? Number.POSITIVE_INFINITY;
  const maxOps = Math.min(context.maxPlanOps ?? MAX_SCHEMA_OPS, MAX_SCHEMA_OPS);

  const inputOps: EditOp[] = Array.isArray(plan.ops) ? plan.ops : [];
  let ops = inputOps;
  if (ops.length > maxOps) {
    warnings.push(`Plan had ${ops.length} ops; only the first ${maxOps} were kept (limit ${maxOps}).`);
    ops = ops.slice(0, maxOps);
  }

  const repaired: EditOp[] = [];
  let addedClips = 0;
  let clipCapWarned = false;
  let trackCapWarned = false;
  let addedTracks = project.tracks.length;

  const repairAddClip = (op: AddClipOp): EditOp | null => {
    let trackId = op.trackId;
    if (!trackById.has(trackId)) {
      const mapped = findTrackForKind(project, op);
      if (!mapped) {
        warnings.push(`Dropped add_clip: track "${trackId}" does not exist and there is no ${op.kind} track.`);
        return null;
      }
      warnings.push(`add_clip track "${trackId}" did not exist; placed on "${mapped}".`);
      trackId = mapped;
    }

    const mediaKinds = op.kind === 'video' || op.kind === 'image' || op.kind === 'audio';
    const media = op.mediaId ? mediaById.get(op.mediaId) : undefined;
    if (mediaKinds && (!op.mediaId || !media)) {
      warnings.push(
        op.mediaId
          ? `Dropped add_clip: media "${op.mediaId}" is not in this project.`
          : `Dropped ${op.kind} add_clip: it has no mediaId.`,
      );
      return null;
    }
    if (op.kind === 'text' && !(op.text?.text ?? '').trim()) {
      warnings.push('Dropped text add_clip: it has no text.');
      return null;
    }
    if (op.kind === 'motion' && !(op.motion?.templateId ?? '').trim()) {
      warnings.push('Dropped motion add_clip: it has no templateId. Use add_motion instead.');
      return null;
    }

    let start = op.start;
    if (!Number.isFinite(start) || start < 0) {
      warnings.push(`add_clip start ${op.start} is invalid; placed at 0.`);
      start = 0;
    }
    let inPoint = op.in ?? 0;
    if (!Number.isFinite(inPoint) || inPoint < 0) {
      warnings.push('add_clip in-point was negative; clamped to 0.');
      inPoint = 0;
    }
    const speed = op.speed && op.speed > 0 ? op.speed : 1;
    let duration = op.duration;

    if (media && (op.kind === 'video' || op.kind === 'audio') && media.duration > 0) {
      if (inPoint >= media.duration) {
        warnings.push(`add_clip in-point ${inPoint}s is past the end of "${media.name}" (${media.duration}s); reset to 0.`);
        inPoint = 0;
      }
      const available = Math.max(0, media.duration - inPoint);
      const maxTimelineDuration = available / speed;
      if (duration > maxTimelineDuration + 1e-6) {
        const clamped = round3(Math.max(0.1, maxTimelineDuration));
        warnings.push(
          `add_clip duration ${round3(duration)}s exceeds the ${round3(available)}s available in "${media.name}"; clamped to ${clamped}s.`,
        );
        duration = clamped;
      }
    } else if (op.kind === 'image' && duration > 600) {
      warnings.push('Image clip duration was longer than 10 minutes; clamped to 600s.');
      duration = 600;
    }
    if (!Number.isFinite(duration) || duration <= 0.05) {
      warnings.push('Dropped add_clip: duration must be a positive number of seconds.');
      return null;
    }

    if (addedClips >= maxClips) {
      if (!clipCapWarned) {
        warnings.push(`Plan exceeded the clip cap (${maxClips}); extra add_clip ops were dropped.`);
        clipCapWarned = true;
      }
      return null;
    }
    addedClips += 1;
    const id = typeof op.id === 'string' && op.id.length > 0 ? op.id : undefined;
    if (id) {
      // Register the pending clip so later ops in this same batch (update_clip,
      // move_clip, remove_clip) resolve against it. The stored value is only used
      // for existence/geometry lookups, so a lightweight stand-in is enough.
      if (clipById.has(id)) {
        warnings.push(`add_clip id "${id}" is already in use; a generated id will be used instead.`);
      } else {
        clipById.set(id, {
          id,
          trackId,
          kind: op.kind,
          start: round3(start),
          duration: round3(duration),
          in: round3(inPoint),
          speed,
        } as Project['clips'][number]);
      }
    }
    return { ...op, id, trackId, start: round3(start), duration: round3(duration), in: round3(inPoint), speed };
  };

  const repairAddMotion = (op: AddMotionOp): EditOp | null => {
    let start = Number.isFinite(op.start) ? op.start : 0;
    if (start < 0) {
      warnings.push('add_motion start was negative; placed at 0.');
      start = 0;
    }
    let duration = op.duration;
    const template = motionById.get(op.templateId);
    const programmatic = isProgrammaticTemplateId(op.templateId);
    if (!programmatic && context.motionTemplates && context.motionTemplates.length > 0 && !template) {
      warnings.push(`Dropped add_motion: template "${op.templateId}" is not in the template library.`);
      return null;
    }
    if (programmatic) {
      // The two programmatic engines carry their own payload; the template
      // library does not need to know about them. A payload-less op is not
      // drawable, so it is dropped with the reason the model needs to fix.
      const sceneSpec = op.templateId === CUSTOM_SCENE_TEMPLATE_ID ? sanitiseSceneSpec(op.sceneSpec) : undefined;
      const scriptModule = op.templateId === CUSTOM_SCRIPT_TEMPLATE_ID ? sanitiseScriptModule(op.scriptModule) : undefined;
      if (!sceneSpec && !scriptModule) {
        warnings.push(
          `Dropped add_motion "${op.templateId}": it needs a valid ${
            op.templateId === CUSTOM_SCENE_TEMPLATE_ID ? 'sceneSpec' : 'scriptModule'
          }.`,
        );
        return null;
      }
      op = { ...op, ...(sceneSpec ? { sceneSpec } : {}), ...(scriptModule ? { scriptModule } : {}) };
      if (!Number.isFinite(duration) || duration <= 0) {
        warnings.push('add_motion duration must be positive; used 8s.');
        duration = 8;
      } else if (duration < 0.5) {
        warnings.push(`add_motion duration ${round3(duration)}s raised to 0.5s.`);
        duration = 0.5;
      } else if (duration > 600) {
        warnings.push(`add_motion duration ${round3(duration)}s clamped to 600s.`);
        duration = 600;
      }
      const declared = new Set(
        (sceneSpec?.paramSchema ?? scriptModule?.paramSchema ?? []).map((param) => param.key),
      );
      if (op.params) {
        const filtered: Record<string, string | number | boolean> = {};
        let extras = 0;
        for (const [key, value] of Object.entries(op.params)) {
          const primitive =
            typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
          if (!primitive) continue;
          if (!declared.has(key)) {
            // Undeclared params are allowed (a generated scene reads its own
            // keys) but bounded, so a runaway model cannot bloat the project.
            if (extras >= 64) {
              warnings.push(`add_motion param "${key}" dropped: at most 64 undeclared params are kept.`);
              continue;
            }
            extras += 1;
          }
          filtered[key] = value;
        }
        op = { ...op, params: filtered };
      }
    } else if (template) {
      const min = template.minDuration ?? 0.4;
      const max = template.maxDuration ?? 30;
      if (duration < min) {
        warnings.push(`add_motion duration ${round3(duration)}s raised to the template minimum ${min}s.`);
        duration = min;
      } else if (duration > max) {
        warnings.push(`add_motion duration ${round3(duration)}s clamped to the template maximum ${max}s.`);
        duration = max;
      }
      if (op.params) {
        const allowed = new Set((template.params ?? []).map((param) => param.key));
        const filtered: Record<string, string | number | boolean> = {};
        for (const [key, value] of Object.entries(op.params)) {
          if (allowed.has(key)) filtered[key] = value;
          else warnings.push(`add_motion param "${key}" is not part of "${op.templateId}"; dropped.`);
        }
        op = { ...op, params: filtered };
      }
    } else if (!Number.isFinite(duration) || duration <= 0) {
      warnings.push('Dropped add_motion: duration must be positive.');
      return null;
    }
    let trackId = op.trackId;
    if (trackId && !trackById.has(trackId)) {
      const fallback = project.tracks.find((track) => track.kind === 'overlay') ?? project.tracks.find((track) => track.kind === 'video');
      if (!fallback) {
        warnings.push('Dropped add_motion: no overlay track available.');
        return null;
      }
      warnings.push(`add_motion track "${trackId}" did not exist; placed on "${fallback.id}".`);
      trackId = fallback.id;
    }
    return { ...op, start: round3(start), duration: round3(duration), ...(trackId ? { trackId } : {}) };
  };

  const repairCaptions = (op: AddCaptionsOp): EditOp | null => {
    const cues: CaptionCue[] = [];
    for (const cue of op.cues.slice(0, MAX_CAPTION_CUES)) {
      if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end)) continue;
      if (cue.end <= cue.start) continue;
      if (cue.start < 0) continue;
      if (!cue.text.trim()) continue;
      cues.push({ ...cue, start: round3(cue.start), end: round3(cue.end) });
    }
    if (cues.length !== op.cues.length) {
      warnings.push(`Dropped ${op.cues.length - cues.length} caption cue(s) with invalid or empty timing/text.`);
    }
    if (cues.length === 0) {
      warnings.push('Dropped add_captions: no valid cues.');
      return null;
    }
    cues.sort((a, b) => a.start - b.start);
    return { ...op, cues };
  };

  for (const op of ops) {
    switch (op.op) {
      case 'add_clip': {
        const next = repairAddClip(op);
        if (next) repaired.push(next);
        break;
      }
      case 'add_motion': {
        const next = repairAddMotion(op);
        if (next) repaired.push(next);
        break;
      }
      case 'add_captions': {
        const next = repairCaptions(op);
        if (next) repaired.push(next);
        break;
      }
      case 'update_clip': {
        if (!clipById.has(op.clipId)) {
          warnings.push(`Dropped update_clip: clip "${op.clipId}" is not in the timeline.`);
          break;
        }
        const props: Record<string, unknown> = { ...(op.props as Record<string, unknown>) };
        delete props.id;
        delete props.kind;
        delete props.mediaId;
        delete props.trackId;
        if (typeof props.duration === 'number' && props.duration <= 0) {
          warnings.push('update_clip duration was not positive; property dropped.');
          delete props.duration;
        }
        repaired.push({ ...op, props: props as Partial<import('../core/types').Clip> });
        break;
      }
      case 'remove_clip': {
        if (!clipById.has(op.clipId)) {
          warnings.push(`Dropped remove_clip: clip "${op.clipId}" is not in the timeline.`);
          break;
        }
        repaired.push(op);
        break;
      }
      case 'move_clip': {
        const clip = clipById.get(op.clipId);
        if (!clip) {
          warnings.push(`Dropped move_clip: clip "${op.clipId}" is not in the timeline.`);
          break;
        }
        let start = op.start;
        if (!Number.isFinite(start) || start < 0) {
          warnings.push('move_clip start was negative; clamped to 0.');
          start = 0;
        }
        let trackId = op.trackId;
        if (trackId && !trackById.has(trackId)) {
          warnings.push(`move_clip track "${trackId}" does not exist; kept the clip's current track.`);
          trackId = undefined;
        }
        repaired.push({ ...op, start: round3(start), ...(trackId ? { trackId } : {}) });
        break;
      }
      case 'split_clip': {
        const clip = clipById.get(op.clipId);
        if (!clip) {
          warnings.push(`Dropped split_clip: clip "${op.clipId}" is not in the timeline.`);
          break;
        }
        const at = op.at;
        if (!Number.isFinite(at) || at <= clip.start + 1e-3 || at >= clipEnd(clip.start, clip.duration) - 1e-3) {
          warnings.push(
            `Dropped split_clip: ${at}s is not strictly inside clip "${clip.id}" (${round3(clip.start)}..${round3(clipEnd(clip.start, clip.duration))}s).`,
          );
          break;
        }
        repaired.push({ ...op, at: round3(at) });
        break;
      }
      case 'set_transition': {
        const clip = clipById.get(op.clipId);
        if (!clip) {
          warnings.push(`Dropped set_transition: clip "${op.clipId}" is not in the timeline.`);
          break;
        }
        if (op.transition && op.transition.duration > clip.duration) {
          const clamped = round3(Math.max(0.1, clip.duration / 2));
          warnings.push(`Transition duration clamped to ${clamped}s to fit clip "${clip.id}".`);
          repaired.push({ ...op, transition: { ...op.transition, duration: clamped } });
          break;
        }
        repaired.push(op);
        break;
      }
      case 'set_audio': {
        if (!clipById.has(op.clipId)) {
          warnings.push(`Dropped set_audio: clip "${op.clipId}" is not in the timeline.`);
          break;
        }
        let volume = op.volume;
        if (typeof volume === 'number' && (volume < 0 || volume > 1)) {
          const clamped = Math.min(1, Math.max(0, volume));
          warnings.push(`set_audio volume ${volume} clamped to ${clamped}.`);
          volume = clamped;
        }
        repaired.push({ ...op, ...(volume !== undefined ? { volume } : {}) });
        break;
      }
      case 'apply_style': {
        if (styleIds.size === 0) {
          warnings.push('Dropped apply_style: no style presets are available in this build.');
          break;
        }
        if (!styleIds.has(op.styleId)) {
          warnings.push(`Dropped apply_style: unknown style "${op.styleId}".`);
          break;
        }
        repaired.push(op);
        break;
      }
      case 'add_track': {
        if (addedTracks >= MAX_TRACKS) {
          if (!trackCapWarned) {
            warnings.push(`Track cap (${MAX_TRACKS}) reached; extra add_track ops were dropped.`);
            trackCapWarned = true;
          }
          break;
        }
        addedTracks += 1;
        repaired.push(op);
        break;
      }
      case 'set_project_settings': {
        const settings: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(op.settings)) {
          if (value === undefined) continue;
          if (key === 'background') {
            if (typeof value === 'string') settings[key] = value;
            continue;
          }
          if (typeof value === 'number' && Number.isFinite(value) && value > 0) settings[key] = value;
        }
        if (Object.keys(settings).length === 0) {
          warnings.push('Dropped set_project_settings: no valid values.');
          break;
        }
        repaired.push({ op: 'set_project_settings', settings });
        break;
      }
      default:
        // Unknown ops can only arrive from hand-edited JSON; drop them honestly.
        warnings.push(`Dropped unknown op "${(op as { op?: string }).op ?? 'unknown'}".`);
    }
  }

  // sanity check: does the requested 9:16 default still hold?
  const settingsOp = repaired.find((op) => op.op === 'set_project_settings');
  if (settingsOp && settingsOp.op === 'set_project_settings') {
    const width = settingsOp.settings.width ?? project.settings.width;
    const height = settingsOp.settings.height ?? project.settings.height;
    if (width >= height && project.settings.height > project.settings.width) {
      warnings.push('set_project_settings changes the project to a horizontal aspect ratio; the brief did not ask for that.');
    }
    if (width === DEFAULT_SETTINGS.width && height === DEFAULT_SETTINGS.height) {
      // explicit 9:16 request — fine, no warning
    }
  }

  const questions = (plan.questions ?? []).map((question) => question.trim()).filter((question) => question.length > 0).slice(0, 10);
  const modelWarnings = (plan.warnings ?? []).map((warning) => warning.trim()).filter((warning) => warning.length > 0).slice(0, 20);

  const summary = (plan.summary ?? '').trim() || (repaired.length > 0 ? 'AI edit plan' : 'No changes proposed');

  const result: EditPlan = {
    planVersion: 1,
    summary,
    ops: repaired,
    ...(questions.length > 0 ? { questions } : {}),
    ...(modelWarnings.length > 0 ? { warnings: modelWarnings } : {}),
  };

  return { plan: result, warnings };
}
