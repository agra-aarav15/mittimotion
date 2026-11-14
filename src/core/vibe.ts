/**
 * The vibe planner: turn a vibe recipe into an edit plan.
 *
 * This is the spine of the product. A vibe is a named recipe (grade + look +
 * transition + effects + title + pacing); `planVibe` turns that recipe into
 * ordinary EditOps against the user's actual clips, so the result goes through
 * the same validated, undoable transaction path as every other edit.
 *
 * It is pure: no store, no catalog import, no wall clock. The caller resolves
 * the `VibeDef` (from the vibe catalog) and may pass analysed beats.
 */
import type {
  ApplyGradeOp,
  EditOp,
  EditPlan,
  Grade,
  Project,
  TransitionType,
} from './types';
import { DEFAULT_GRADE } from './types';
import type { VibeDef } from './catalog/types';

export interface VibePlanOptions {
  /** how strongly the look is applied, 0..1 (default 1) */
  intensity?: number;
  /** when set, re-time the cut towards this total length */
  targetDurationSec?: number;
  /** clip ids to treat as the visual sequence; defaults to every visual clip */
  clipIds?: string[];
  /** audio clip to pace and duck against */
  musicClipId?: string;
  /** detected beat times in seconds (already on the project timeline) */
  beats?: number[];
  /** keep the titles the user already placed */
  keepTitles?: boolean;
}

export interface VibePlanResult {
  plan: EditPlan;
  /** clips the plan touches, in timeline order */
  orderedClipIds: string[];
  /** what the pacing pass decided, for an honest UI readout */
  pacing: {
    beforeSec: number;
    afterSec: number;
    cutCount: number;
    averageCutSec: number;
    snappedToBeats: boolean;
  };
}

const VISUAL_KINDS = new Set(['video', 'image', 'motion', 'shape']);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Scale a grade's distance from neutral by `intensity` (1 = as authored). */
export function scaleGrade(grade: Partial<Grade>, intensity: number): Partial<Grade> {
  const k = clamp(intensity, 0, 1);
  const mix = (value: number | undefined, neutral: number): number | undefined =>
    value == null ? undefined : neutral + (value - neutral) * k;
  const triple = (t: Partial<Grade['lift']> | undefined) =>
    t
      ? {
          r: 1 + ((t.r ?? 1) - 1) * k,
          g: 1 + ((t.g ?? 1) - 1) * k,
          b: 1 + ((t.b ?? 1) - 1) * k,
        }
      : undefined;

  const out: Partial<Grade> = {};
  const scalar: Array<[keyof Grade, number]> = [
    ['exposure', DEFAULT_GRADE.exposure],
    ['contrast', DEFAULT_GRADE.contrast],
    ['saturation', DEFAULT_GRADE.saturation],
    ['vibrance', DEFAULT_GRADE.vibrance],
    ['temperature', DEFAULT_GRADE.temperature],
    ['tint', DEFAULT_GRADE.tint],
    ['highlights', DEFAULT_GRADE.highlights],
    ['shadows', DEFAULT_GRADE.shadows],
    ['whites', DEFAULT_GRADE.whites],
    ['blacks', DEFAULT_GRADE.blacks],
    ['hue', DEFAULT_GRADE.hue],
    ['vignette', DEFAULT_GRADE.vignette],
    ['grain', DEFAULT_GRADE.grain],
    ['fade', DEFAULT_GRADE.fade],
    ['sharpen', DEFAULT_GRADE.sharpen],
  ];
  for (const [key, neutral] of scalar) {
    const value = mix(grade[key] as number | undefined, neutral);
    if (value != null) (out as Record<string, unknown>)[key] = value;
  }
  const lift = triple(grade.lift);
  const gamma = triple(grade.gamma);
  const gain = triple(grade.gain);
  if (lift) out.lift = lift;
  if (gamma) out.gamma = gamma;
  if (gain) out.gain = gain;
  if (grade.look) out.look = grade.look;
  return out;
}

/** Clips the vibe should restyle, in timeline order. */
export function vibeTargetClips(project: Project, clipIds?: string[]): Project['clips'] {
  const wanted = clipIds && clipIds.length > 0 ? new Set(clipIds) : null;
  return project.clips
    .filter((clip) => VISUAL_KINDS.has(clip.kind))
    .filter((clip) => (wanted ? wanted.has(clip.id) : true))
    .slice()
    .sort((a, b) => a.start - b.start);
}

/** Nearest beat to `time`, or null when nothing is within `tolerance`. */
export function nearestBeat(beats: number[], time: number, tolerance = 0.25): number | null {
  let best: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const beat of beats) {
    const distance = Math.abs(beat - time);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = beat;
    }
  }
  return best != null && bestDistance <= tolerance ? best : null;
}

/**
 * Re-time a run of clips to the vibe's pacing.
 * Returns new start/duration pairs in order; the total length is honest about
 * what it could achieve (clips are trimmed, never stretched past their source).
 */
export function paceSequence(
  clips: Array<{ id: string; start: number; duration: number; in: number }>,
  vibe: VibeDef,
  options: VibePlanOptions,
): {
  layout: Array<{ id: string; start: number; duration: number; in: number }>;
  cutCount: number;
  averageCutSec: number;
  snappedToBeats: boolean;
} {
  const { cutMin, cutMax } = vibe.pacing;
  const beats = options.beats ?? [];
  const anchor = clips.length > 0 ? clips[0].start : 0;

  // Target length drives the cut size when the user asked for one.
  const natural = clips.reduce((sum, clip) => sum + clamp(clip.duration, cutMin, cutMax), 0);
  const target = options.targetDurationSec && options.targetDurationSec > 0 ? options.targetDurationSec : natural;
  const average = clips.length > 0 ? target / clips.length : 0;
  const cut = clamp(clips.length > 0 ? average : cutMax, cutMin, cutMax);

  const layout: Array<{ id: string; start: number; duration: number; in: number }> = [];
  let cursor = anchor;
  let snapped = false;
  const useBeats = vibe.pacing.beatSync && beats.length > 0;
  // Beat-synced cutting: every boundary is a beat, so the cut lands on the
  // music instead of near it. The last clip falls back to the style length.
  const sortedBeats = useBeats ? [...beats].sort((a, b) => a - b).filter((beat) => beat >= anchor - 1e-6) : [];

  for (let index = 0; index < clips.length; index += 1) {
    const clip = clips[index];
    const styleCut = clamp(Math.min(cut, clip.duration), 0.1, clip.duration);
    let duration = styleCut;
    let start = cursor;

    if (useBeats) {
      const beatStart = nearestBeat(sortedBeats, start, 0.35);
      if (beatStart != null) {
        start = Math.max(anchor, beatStart);
        snapped = true;
      }
      const minEnd = start + cutMin;
      const maxEnd = start + cutMax;
      const nextBeat = sortedBeats.find((beat) => beat > minEnd - 1e-6 && beat <= maxEnd + 1e-6);
      if (nextBeat != null) {
        duration = clamp(Math.min(nextBeat - start, clip.duration), 0.1, clip.duration);
        snapped = true;
      }
    }

    layout.push({ id: clip.id, start, duration, in: clip.in });
    cursor = start + duration;
  }

  return {
    layout,
    cutCount: layout.length,
    averageCutSec: layout.length > 0 ? layout.reduce((sum, item) => sum + item.duration, 0) / layout.length : 0,
    snappedToBeats: snapped,
  };
}

const TRANSITION_NOTE: Record<TransitionType, string> = {
  cut: 'hard cuts',
  fade: 'slow fades',
  dip: 'dips to black',
  'dip-white': 'dips through white',
  dissolve: 'dissolves',
  'blur-dissolve': 'blur dissolves',
  'wipe-left': 'left wipes',
  'wipe-right': 'right wipes',
  'wipe-up': 'up wipes',
  'wipe-down': 'down wipes',
  'slide-up': 'slides up',
  'slide-down': 'slides down',
  'slide-left': 'slides left',
  'slide-right': 'slides right',
  'push-left': 'left pushes',
  'push-right': 'right pushes',
  'zoom-in': 'zooms in',
  'zoom-out': 'zooms out',
  'zoom-punch': 'zoom punches',
  spin: 'spins',
  'circle-open': 'circle reveals',
  'circle-close': 'circle closes',
  'split-open': 'split reveals',
  'page-turn': 'page turns',
  'whip-pan-left': 'left whip pans',
  'whip-pan-right': 'right whip pans',
  flash: 'flash frames',
  glitch: 'glitch cuts',
  'light-leak': 'light leaks',
  'film-burn': 'film burns',
};

/**
 * Build the full plan for a vibe: restyle, restyle pacing, add the title bed,
 * and duck the music. Nothing is applied here — the store validates and applies
 * the plan as one undoable step.
 */
export function planVibe(project: Project, vibe: VibeDef, options: VibePlanOptions = {}): VibePlanResult {
  const intensity = options.intensity ?? 1;
  const clips = vibeTargetClips(project, options.clipIds);
  const ops: EditOp[] = [];
  const warnings: string[] = [];

  if (clips.length === 0) {
    return {
      plan: {
        planVersion: 1,
        summary: `Nothing to restyle for ${vibe.name}.`,
        warnings: ['No video, image or motion clips are on the timeline yet.'],
        ops: [],
      },
      orderedClipIds: [],
      pacing: { beforeSec: 0, afterSec: 0, cutCount: 0, averageCutSec: 0, snappedToBeats: false },
    };
  }

  // 1. grade + look
  if (Object.keys(vibe.grade).length > 0 || vibe.look) {
    const grade = scaleGrade({ ...vibe.grade, ...(vibe.look ? { look: vibe.look } : {}) }, intensity);
    for (const clip of clips) {
      const op: ApplyGradeOp = { op: 'apply_grade', clipId: clip.id, grade, merge: true };
      ops.push(op);
    }
  }

  // 2. texture / effects
  for (const effect of vibe.effects) {
    const amount = clamp(effect.amount * intensity, 0, 1);
    for (const clip of clips) {
      ops.push({ op: 'add_effect', clipId: clip.id, effectId: effect.effectId, amount });
    }
  }

  // 3. transitions at every cut inside the run
  if (vibe.transition.type !== 'cut') {
    for (let index = 1; index < clips.length; index += 1) {
      ops.push({
        op: 'set_transition',
        clipId: clips[index].id,
        edge: 'in',
        transition: { type: vibe.transition.type, duration: vibe.transition.duration },
      });
    }
  }

  // 4. pacing
  const beforeSec =
    clips.reduce((sum, clip) => sum + clip.duration, 0) || 0;
  const paced = paceSequence(
    clips.map((clip) => ({ id: clip.id, start: clip.start, duration: clip.duration, in: clip.in })),
    vibe,
    options,
  );
  for (const item of paced.layout) {
    const original = clips.find((clip) => clip.id === item.id);
    if (!original) continue;
    if (Math.abs(original.start - item.start) < 0.01 && Math.abs(original.duration - item.duration) < 0.01) {
      continue;
    }
    ops.push({ op: 'move_clip', clipId: item.id, start: item.start });
    ops.push({ op: 'update_clip', clipId: item.id, props: { duration: item.duration, in: item.in } });
  }

  // 5. title bed
  if (vibe.titleId && !options.keepTitles) {
    const first = paced.layout[0];
    if (first) {
      ops.push({
        op: 'add_title',
        titleId: vibe.titleId,
        start: first.start,
        duration: Math.min(4, first.duration),
      });
    }
  }

  // 6. music: pace against the bed and duck it under speech
  if (options.musicClipId) {
    const music = project.clips.find((clip) => clip.id === options.musicClipId);
    if (music) {
      ops.push({ op: 'set_audio', clipId: music.id, volume: clamp(0.85 * intensity, 0.2, 1), muted: false });
      ops.push({
        op: 'set_track_audio',
        trackId: music.trackId,
        audio: { duck: true, duckAmount: 0.75, duckRelease: 0.35 },
      });
    } else {
      warnings.push('The chosen music clip is no longer on the timeline, so nothing was ducked.');
    }
  } else {
    warnings.push('No music clip was chosen, so pacing used the style length and nothing was ducked.');
  }

  if (vibe.pacing.beatSync && (!options.beats || options.beats.length === 0)) {
    warnings.push('No beats were detected, so cuts were paced by the style length instead.');
  }
  if (intensity < 1) {
    warnings.push(`Applied at ${Math.round(intensity * 100)}% intensity.`);
  }

  const afterSec = paced.layout.reduce((sum, item) => sum + item.duration, 0);
  const summary =
    `${vibe.name}: ${clips.length} clips restyled, ${TRANSITION_NOTE[vibe.transition.type]}` +
    `${paced.cutCount > 1 ? `, ${paced.cutCount} cuts averaging ${paced.averageCutSec.toFixed(1)}s` : ''}` +
    `${vibe.look ? `, ${vibe.look} look` : ''}.`;

  return {
    plan: {
      planVersion: 1,
      summary,
      warnings: warnings.length > 0 ? warnings : undefined,
      ops,
    },
    orderedClipIds: clips.map((clip) => clip.id),
    pacing: {
      beforeSec,
      afterSec,
      cutCount: paced.cutCount,
      averageCutSec: paced.averageCutSec,
      snappedToBeats: paced.snappedToBeats,
    },
  };
}
