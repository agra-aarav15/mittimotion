/**
 * Immutable command layer.
 *
 * Every user action (and every AI edit plan) is turned into EditOps from
 * ./types.ts. `applyEditOp` returns a new project plus the inverse patches that
 * undo it; `applyTransaction` groups ops into one undoable unit and rolls back
 * atomically if one of them throws.
 *
 * The store keeps whole-project history snapshots (projects are small in M2),
 * but the inverse patches are the tested guarantee that apply and revert are
 * exact mirrors, and they are what the tests round-trip.
 *
 * Timeline policy:
 *  - clips on one track never overlap (layered content uses separate tracks);
 *    an edit that would overlap is pushed right / trimmed and a warning is
 *    returned instead of silently corrupting the timeline
 *  - locked tracks reject intrusive edits
 *  - audio/video clips cannot run past the end of their source media
 *  - transitions are edge effects clamped to half the clip duration
 */
import {
  DEFAULT_CAPTION_STYLE,
  DEFAULT_TEXT_STYLE,
  clipById,
  clipEnd,
  clipIndexById,
  clipsOnTrack,
  createClip,
  createTrack,
  defaultTrackIdForKind,
  findFreeStart,
  mediaById,
  newId,
  normaliseSettings,
  trackAcceptsClipKind,
  trackById,
  type NewClipInput,
} from './project';
import { normaliseKeyframes, splitKeyframes } from './keyframes';
import { clampTransition } from './transitions';
import { sanitiseComponentHtml, sanitiseSceneSpec, sanitiseScriptModule } from './programmatic';
import { findLayout } from './catalog/layouts';
import { VIBES } from './catalog/vibes';
import { findTitle } from './catalog/titles';
import { planVibe } from './vibe';
import type { LayoutDef, LayoutSlot, VibeDef } from './catalog/types';
import {
  DEFAULT_GRADE,
  DEFAULT_SHAPE,
  type AnimatableProp,
  type BlendMode,
  type CaptionCue,
  type CaptionStyle,
  type ChromaKey,
  type ChromaKeyColor,
  type Clip,
  type ClipKind,
  type ColorAdjust,
  type EditOp,
  type EaseName,
  type EffectId,
  type EffectInstance,
  type Grade,
  type Keyframe,
  type Mask,
  type MaskShape,
  type MediaAsset,
  type MotionInstance,
  type Project,
  type ProjectSettings,
  type RgbTriple,
  type ShapeKind,
  type ShapeStyle,
  type SpeedPoint,
  type SpeedRamp,
  type TextStyle,
  type Track,
  type TrackAudio,
  type TrackKind,
  type Transition,
  type Transform,
} from './types';
import {
  clamp,
  clamp01,
  deepClone,
  deepEqual,
  EPSILON,
  MAX_CLIP_DURATION,
  MIN_CLIP_DURATION,
  roundTime,
  clampClipDuration,
  clampSpeed,
} from './util';

// ---------------------------------------------------------------------------
// new-model constants (mirror the documented ranges in ./types.ts)
// ---------------------------------------------------------------------------

const EFFECT_IDS: EffectId[] = [
  'blur',
  'sharpen',
  'glow',
  'bloom',
  'halation',
  'grain',
  'vhs',
  'chroma-split',
  'light-leak',
  'glitch',
  'mirror',
  'kaleidoscope',
  'fisheye',
  'directional-blur',
  'pixelate',
  'halftone',
  'scanlines',
  'duotone',
  'vignette',
  'zoom-blur',
  'film-burn',
  'flicker',
];

const BLEND_MODES: BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'lighten',
  'darken',
  'color-dodge',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'add',
];

const MASK_SHAPES: MaskShape[] = ['rect', 'ellipse', 'triangle', 'linear', 'star'];

const CHROMA_COLORS: ChromaKeyColor[] = ['green', 'blue', 'custom'];

const SHAPE_KINDS: ShapeKind[] = [
  'rect',
  'ellipse',
  'triangle',
  'star',
  'ring',
  'line',
  'arrow',
  'frame',
  'highlight',
  'progress',
  'speech-bubble',
  'grid',
  'backdrop',
  'icon',
];

/** Fields the grade guards know about; anything else is dropped. */
const GRADE_TOP_KEYS = [
  'exposure',
  'contrast',
  'saturation',
  'vibrance',
  'temperature',
  'tint',
  'highlights',
  'shadows',
  'whites',
  'blacks',
  'hue',
  'vignette',
  'grain',
  'fade',
  'sharpen',
] as const;

type GradeNumberKey = (typeof GRADE_TOP_KEYS)[number];

/** Grade field -> [min, max], straight from the comments in ./types.ts. */
const GRADE_RANGES: Record<GradeNumberKey, [number, number]> = {
  exposure: [-1, 1],
  contrast: [0, 3],
  saturation: [0, 3],
  vibrance: [0, 3],
  temperature: [-1, 1],
  tint: [-1, 1],
  highlights: [-1, 1],
  shadows: [-1, 1],
  whites: [-1, 1],
  blacks: [-1, 1],
  hue: [-180, 180],
  vignette: [0, 1],
  grain: [0, 1],
  fade: [0, 1],
  sharpen: [0, 1],
};

/** Track mixer field -> [min, max], straight from the comments in ./types.ts. */
const TRACK_AUDIO_RANGES: Record<keyof Omit<TrackAudio, 'duck'>, [number, number]> = {
  volume: [0, 2],
  pan: [-1, 1],
  duckAmount: [0, 1],
  duckRelease: [0, 5],
  eqLow: [-1, 1],
  eqMid: [-1, 1],
  eqHigh: [-1, 1],
  denoise: [0, 1],
};

/** Fallback split-screen geometry, used when a layout id is not in the catalog. */
const BUILTIN_SPLIT_LAYOUTS: Record<string, LayoutDef> = {
  'side-by-side': {
    id: 'side-by-side',
    name: 'Side by Side',
    family: 'split',
    slots: 2,
    note: 'Two equal frames, left and right.',
    rects: [
      { x: 0, y: 0, w: 0.49, h: 1 },
      { x: 0.51, y: 0, w: 0.49, h: 1 },
    ],
    gap: 0.02,
  },
  'stacked-pair': {
    id: 'stacked-pair',
    name: 'Stacked Pair',
    family: 'split',
    slots: 2,
    note: 'Two equal frames, one above the other.',
    rects: [
      { x: 0, y: 0, w: 1, h: 0.49 },
      { x: 0, y: 0.51, w: 1, h: 0.49 },
    ],
    gap: 0.02,
  },
  'four-grid': {
    id: 'four-grid',
    name: 'Four Grid',
    family: 'grid',
    slots: 4,
    note: 'Even two-by-two grid.',
    rects: [
      { x: 0, y: 0, w: 0.49, h: 0.49 },
      { x: 0.51, y: 0, w: 0.49, h: 0.49 },
      { x: 0, y: 0.51, w: 0.49, h: 0.49 },
      { x: 0.51, y: 0.51, w: 0.49, h: 0.49 },
    ],
    gap: 0.02,
  },
  'three-across': {
    id: 'three-across',
    name: 'Three Across',
    family: 'split',
    slots: 3,
    note: 'Three equal vertical frames.',
    rects: [
      { x: 0, y: 0, w: 0.32, h: 1 },
      { x: 0.34, y: 0, w: 0.32, h: 1 },
      { x: 0.68, y: 0, w: 0.32, h: 1 },
    ],
    gap: 0.02,
  },
  'pip-corner': {
    id: 'pip-corner',
    name: 'Corner Pip',
    family: 'pip',
    slots: 2,
    note: 'Full frame with a small inset bottom right.',
    rects: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.68, y: 0.68, w: 0.28, h: 0.28 },
    ],
    gap: 0.02,
  },
};

// ---------------------------------------------------------------------------
// undo patches
// ---------------------------------------------------------------------------

/** One reversible change to a project. Revert applies the list in reverse. */
export type InversePatch =
  | { type: 'deleteClip'; clipId: string }
  | { type: 'restoreClip'; clip: Clip; index: number }
  | { type: 'deleteTrack'; trackId: string }
  | { type: 'restoreTrack'; track: Track; index: number }
  | { type: 'restoreSettings'; settings: ProjectSettings }
  | { type: 'restoreMeta'; meta: Record<string, unknown> | undefined }
  /** Whole-project swap: used by ops that touch too many clips to patch one by one. */
  | { type: 'restoreProject'; project: Project };

export interface ApplyResult {
  project: Project;
  /** true when the project actually changed */
  changed: boolean;
  patches: InversePatch[];
  warnings: string[];
  createdClipIds: string[];
  createdTrackIds: string[];
}

export interface TransactionOutcome {
  project: Project;
  changed: boolean;
  patches: InversePatch[];
  warnings: string[];
  createdClipIds: string[];
  createdTrackIds: string[];
  appliedOps: EditOp[];
}

function noChange(project: Project, warnings: string[] = []): ApplyResult {
  return {
    project,
    changed: false,
    patches: [],
    warnings,
    createdClipIds: [],
    createdTrackIds: [],
  };
}

function changed(project: Project, patches: InversePatch[], warnings: string[] = []): ApplyResult {
  return {
    project,
    changed: true,
    patches,
    warnings,
    createdClipIds: [],
    createdTrackIds: [],
  };
}

// ---------------------------------------------------------------------------
// small immutable project edits
// ---------------------------------------------------------------------------

function replaceClipInProject(project: Project, clip: Clip): Project {
  return { ...project, clips: project.clips.map((item) => (item.id === clip.id ? clip : item)) };
}

function appendClip(project: Project, clip: Clip): Project {
  return { ...project, clips: [...project.clips, clip] };
}

function insertClipAt(project: Project, clip: Clip, index: number): Project {
  const clips = [...project.clips];
  clips.splice(clamp(index, 0, clips.length), 0, clip);
  return { ...project, clips };
}

function withoutClip(project: Project, clipId: string): Project {
  return { ...project, clips: project.clips.filter((clip) => clip.id !== clipId) };
}

function appendTrack(project: Project, track: Track): Project {
  return { ...project, tracks: [...project.tracks, track] };
}

function withoutTrack(project: Project, trackId: string): Project {
  return {
    ...project,
    tracks: project.tracks.filter((track) => track.id !== trackId),
    clips: project.clips.filter((clip) => clip.trackId !== trackId),
  };
}

/** Restore a previously removed clip at its old array index. */
function restoreClipAt(project: Project, clip: Clip, index: number): Project {
  const clips = project.clips.filter((item) => item.id !== clip.id);
  clips.splice(clamp(index, 0, clips.length), 0, clip);
  return { ...project, clips };
}

/** Restore a previously removed track at its old array index. */
function restoreTrackAt(project: Project, track: Track, index: number): Project {
  const tracks = project.tracks.filter((item) => item.id !== track.id);
  tracks.splice(clamp(index, 0, tracks.length), 0, track);
  return { ...project, tracks };
}

// ---------------------------------------------------------------------------
// normalisation guards: the model must stay valid no matter who wrote the op
// ---------------------------------------------------------------------------

function normaliseTransform(transform: Partial<Transform> | undefined, base: Transform): Transform {
  const merged = { ...base, ...(transform ?? {}) };
  return {
    x: Number.isFinite(merged.x) ? merged.x : base.x,
    y: Number.isFinite(merged.y) ? merged.y : base.y,
    scale: clamp(Number.isFinite(merged.scale) ? merged.scale : base.scale, 0.01, 100),
    rotation: clamp(Number.isFinite(merged.rotation) ? merged.rotation : base.rotation, -100000, 100000),
  };
}

function normaliseColor(color: ColorAdjust | undefined, base: ColorAdjust | undefined): ColorAdjust | undefined {
  if (!color && !base) return undefined;
  const merged = { ...(base ?? { brightness: 1, contrast: 1, saturation: 1 }), ...(color ?? {}) };
  return {
    brightness: clamp(Number.isFinite(merged.brightness) ? merged.brightness : 1, 0, 3),
    contrast: clamp(Number.isFinite(merged.contrast) ? merged.contrast : 1, 0, 3),
    saturation: clamp(Number.isFinite(merged.saturation) ? merged.saturation : 1, 0, 3),
  };
}

function normaliseTextStyle(input: Partial<TextStyle> | undefined, base: TextStyle): TextStyle {
  const merged: TextStyle = { ...base, ...(input ?? {}) };
  const align = merged.align === 'left' || merged.align === 'right' ? merged.align : 'center';
  return {
    text: typeof merged.text === 'string' ? merged.text : base.text,
    fontFamily:
      typeof merged.fontFamily === 'string' && merged.fontFamily.trim() ? merged.fontFamily : base.fontFamily,
    fontSize: clamp(Number.isFinite(merged.fontSize) ? merged.fontSize : base.fontSize, 4, 1000),
    fontWeight: clamp(Number.isFinite(merged.fontWeight) ? merged.fontWeight : base.fontWeight, 100, 900),
    align,
    color: typeof merged.color === 'string' ? merged.color : base.color,
    lineHeight: clamp(Number.isFinite(merged.lineHeight) ? merged.lineHeight : base.lineHeight, 0.5, 4),
    letterSpacing: clamp(Number.isFinite(merged.letterSpacing) ? merged.letterSpacing : base.letterSpacing, -50, 200),
    background: typeof merged.background === 'string' ? merged.background : null,
    padding: clamp(Number.isFinite(merged.padding) ? merged.padding : base.padding, 0, 400),
    shadow: Boolean(merged.shadow),
    uppercase: Boolean(merged.uppercase),
  };
}

function normaliseCaptionStyle(input: Partial<CaptionStyle> | undefined, base: CaptionStyle): CaptionStyle {
  const merged: CaptionStyle = { ...base, ...(input ?? {}) };
  const presets = ['clean', 'bold', 'boxed', 'karaoke', 'minimal', 'hormozi', 'bounce'] as const;
  const preset = (presets as readonly string[]).includes(merged.preset) ? merged.preset : base.preset;
  return {
    preset,
    fontSize: clamp(Number.isFinite(merged.fontSize) ? merged.fontSize : base.fontSize, 4, 1000),
    color: typeof merged.color === 'string' ? merged.color : base.color,
    background: typeof merged.background === 'string' ? merged.background : null,
    highlightColor: typeof merged.highlightColor === 'string' ? merged.highlightColor : null,
    positionY: clamp(Number.isFinite(merged.positionY) ? merged.positionY : base.positionY, 0, 1),
    uppercase: Boolean(merged.uppercase),
  };
}

function normaliseCues(cues: CaptionCue[] | undefined): CaptionCue[] {
  if (!Array.isArray(cues)) return [];
  const clean: CaptionCue[] = [];
  for (const cue of cues) {
    if (!cue || !Number.isFinite(cue.start) || !Number.isFinite(cue.end)) continue;
    const start = roundTime(Math.max(0, cue.start));
    const end = roundTime(Math.max(start, cue.end));
    if (end - start <= EPSILON) continue;
    const words = Array.isArray(cue.words)
      ? cue.words
          .filter((word) => word && Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start)
          .map((word) => ({
            start: roundTime(Math.max(0, word.start)),
            end: roundTime(Math.max(0, word.end)),
            text: typeof word.text === 'string' ? word.text : '',
          }))
          .filter((word) => word.text.length > 0)
          .sort((a, b) => a.start - b.start)
      : undefined;
    const text =
      typeof cue.text === 'string' && cue.text.length > 0
        ? cue.text
        : (words ?? []).map((word) => word.text).join(' ');
    clean.push({ start, end, text, ...(words && words.length > 0 ? { words } : {}) });
  }
  return clean.sort((a, b) => a.start - b.start);
}

const EASE_NAMES: EaseName[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring', 'hold'];

function normaliseMotion(
  motion: Partial<MotionInstance> | undefined,
  base?: MotionInstance,
): MotionInstance | undefined {
  if (!motion && !base) return undefined;
  const merged = {
    templateId: motion?.templateId ?? base?.templateId ?? '',
    params: { ...(base?.params ?? {}), ...(motion?.params ?? {}) },
    in: motion?.in ?? base?.in ?? 'easeOut',
    out: motion?.out ?? base?.out ?? 'easeIn',
    style: motion?.style !== undefined ? { ...(base?.style ?? {}), ...motion.style } : base?.style,
    // Programmatic payloads travel with the instance. `null` explicitly clears
    // one (useful when switching an existing clip to a different engine);
    // `undefined` keeps the base value.
    sceneSpec:
      motion?.sceneSpec === null
        ? undefined
        : motion?.sceneSpec !== undefined
          ? sanitiseSceneSpec(motion.sceneSpec)
          : base?.sceneSpec,
    scriptModule:
      motion?.scriptModule === null
        ? undefined
        : motion?.scriptModule !== undefined
          ? sanitiseScriptModule(motion.scriptModule)
          : base?.scriptModule,
    componentHtml:
      motion?.componentHtml === null
        ? undefined
        : motion?.componentHtml !== undefined
          ? sanitiseComponentHtml(motion.componentHtml)
          : base?.componentHtml,
  };
  if (!merged.templateId) return undefined;
  const cleanParams: MotionInstance['params'] = {};
  for (const [key, value] of Object.entries(merged.params)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      cleanParams[key] = value;
    }
  }
  return {
    templateId: merged.templateId,
    params: cleanParams,
    in: EASE_NAMES.includes(merged.in) ? merged.in : 'easeOut',
    out: EASE_NAMES.includes(merged.out) ? merged.out : 'easeIn',
    ...(merged.style ? { style: { ...merged.style } } : {}),
    ...(merged.sceneSpec ? { sceneSpec: merged.sceneSpec } : {}),
    ...(merged.scriptModule ? { scriptModule: merged.scriptModule } : {}),
    ...(merged.componentHtml ? { componentHtml: merged.componentHtml } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A grade patch where the wheels may be only half specified. */
type PartialGrade = Partial<Omit<Grade, 'lift' | 'gamma' | 'gain'>> & {
  lift?: Partial<RgbTriple>;
  gamma?: Partial<RgbTriple>;
  gain?: Partial<RgbTriple>;
};

/**
 * Guard a grade patch: unknown keys are dropped and every known value is clamped
 * to the range documented in ./types.ts. Returns undefined when nothing is left.
 *
 * This is the writable counterpart of `resolveGrade`: resolveGrade fills the
 * gaps with DEFAULT_GRADE for rendering, this one decides what a clip stores.
 */
export function normaliseGrade(partial?: Partial<Grade> | null): Partial<Grade> | undefined {
  if (!isRecord(partial)) return undefined;
  // `Object.entries` narrows each key to its own literal, so the writes stay typed.
  const numbers = Object.fromEntries(
    Object.entries(GRADE_RANGES).flatMap(([key, [min, max]]) => {
      const value = (partial as Record<string, unknown>)[key];
      return typeof value === 'number' && Number.isFinite(value) ? [[key, clamp(value, min, max)]] : [];
    }),
  ) as Partial<Record<GradeNumberKey, number>>;
  const out: PartialGrade = { ...numbers };
  for (const channel of ['lift', 'gamma', 'gain'] as const) {
    const triple = partial[channel];
    if (!isRecord(triple)) continue;
    const clean: Partial<RgbTriple> = {};
    for (const part of ['r', 'g', 'b'] as const) {
      const value = triple[part];
      if (typeof value === 'number' && Number.isFinite(value)) clean[part] = clamp(value, 0, 2);
    }
    if (Object.keys(clean).length === 0) continue;
    if (channel === 'lift') out.lift = clean;
    else if (channel === 'gamma') out.gamma = clean;
    else out.gain = clean;
  }
  if (typeof partial.look === 'string' && partial.look.length > 0) out.look = partial.look;
  if (typeof partial.lutId === 'string' && partial.lutId.length > 0) out.lutId = partial.lutId;
  if (typeof partial.lutAmount === 'number' && Number.isFinite(partial.lutAmount)) {
    out.lutAmount = clamp(partial.lutAmount, 0, 1);
  }
  return Object.keys(out).length > 0 ? (out as unknown as Partial<Grade>) : undefined;
}

/** Scale a grade around neutral: 0 leaves it neutral, 1 is the full look. */
function scaleGradeTowardNeutral(partial: Partial<Grade> | undefined, intensity: number): Partial<Grade> | undefined {
  const clean = normaliseGrade(partial);
  if (!clean) return undefined;
  const amount = clamp01(intensity);
  if (amount >= 1) return clean;
  const numbers = Object.fromEntries(
    GRADE_TOP_KEYS.flatMap((key) => {
      const value = clean[key];
      if (typeof value !== 'number') return [];
      const neutral = DEFAULT_GRADE[key];
      return [[key, neutral + (value - neutral) * amount]];
    }),
  ) as Partial<Record<GradeNumberKey, number>>;
  const out: PartialGrade = { ...numbers };
  for (const channel of ['lift', 'gamma', 'gain'] as const) {
    const triple = clean[channel];
    if (!triple) continue;
    const base = DEFAULT_GRADE[channel];
    const scaledTriple = {
      r: base.r + ((triple.r ?? base.r) - base.r) * amount,
      g: base.g + ((triple.g ?? base.g) - base.g) * amount,
      b: base.b + ((triple.b ?? base.b) - base.b) * amount,
    };
    if (channel === 'lift') out.lift = scaledTriple;
    else if (channel === 'gamma') out.gamma = scaledTriple;
    else out.gain = scaledTriple;
  }
  const scaled = normaliseGrade(out as Partial<Grade>);
  if (!scaled) return undefined;
  if (clean.look && amount >= 0.5) scaled.look = clean.look;
  return scaled;
}

function sameGrade(a: Partial<Grade> | undefined, b: Partial<Grade> | undefined): boolean {
  return deepEqual(a ?? null, b ?? null);
}

function normaliseShapeStyle(
  input: Partial<ShapeStyle> | undefined,
  base: ShapeStyle = DEFAULT_SHAPE,
): ShapeStyle {
  const merged: Partial<ShapeStyle> = { ...base, ...(input ?? {}) };
  const mergedKind = merged.kind;
  const kind = mergedKind !== undefined && SHAPE_KINDS.includes(mergedKind) ? mergedKind : base.kind;
  const mergedIcon = merged.icon;
  const icon = typeof mergedIcon === 'string' && mergedIcon.length > 0 ? mergedIcon : undefined;
  const strokeWidth = merged.strokeWidth;
  const radius = merged.radius;
  const progress = merged.progress;
  const drawOn = merged.drawOn;
  return {
    kind,
    fill: typeof merged.fill === 'string' ? merged.fill : base.fill,
    stroke: typeof merged.stroke === 'string' ? merged.stroke : null,
    // 0..4 output-space units: enough for a heavy frame, not enough to swallow the shape.
    strokeWidth: clamp(Number.isFinite(strokeWidth) ? (strokeWidth as number) : base.strokeWidth, 0, 4),
    radius: clamp01(Number.isFinite(radius) ? (radius as number) : base.radius),
    progress: clamp01(Number.isFinite(progress) ? (progress as number) : base.progress),
    drawOn: clamp(Number.isFinite(drawOn) ? (drawOn as number) : base.drawOn, 0, 60),
    ...(icon ? { icon } : {}),
  };
}

function normaliseMask(input: Mask | null | undefined, base?: Mask | null): Mask | null {
  if (input === null) return null;
  if (!isRecord(input)) return base ?? null;
  const merged = { ...(base ?? {}), ...input } as Partial<Mask>;
  const mergedShape = merged.shape;
  const shape = mergedShape !== undefined && MASK_SHAPES.includes(mergedShape) ? mergedShape : 'rect';
  const centreX = Number.isFinite(merged.x) ? (merged.x as number) : 0.5;
  const centreY = Number.isFinite(merged.y) ? (merged.y as number) : 0.5;
  const width = Number.isFinite(merged.w) ? (merged.w as number) : 1;
  const height = Number.isFinite(merged.h) ? (merged.h as number) : 1;
  return {
    shape,
    // x/y are the mask centre and w/h its size, all normalised to the frame.
    x: clamp01(centreX),
    y: clamp01(centreY),
    w: clamp01(width),
    h: clamp01(height),
    feather: clamp01(Number.isFinite(merged.feather) ? (merged.feather as number) : 0),
    roundness: clamp01(Number.isFinite(merged.roundness) ? (merged.roundness as number) : 0),
    rotation: clamp(Number.isFinite(merged.rotation) ? (merged.rotation as number) : 0, -360, 360),
    angle: clamp(Number.isFinite(merged.angle) ? (merged.angle as number) : 0, -360, 360),
    invert: Boolean(merged.invert),
  };
}

function normaliseChromaInput(
  input: ChromaKey | null | undefined,
  base?: ChromaKey | null,
): ChromaKey | null {
  if (input === null) return null;
  if (!isRecord(input)) return base ?? null;
  const merged = { ...(base ?? {}), ...input } as Partial<ChromaKey>;
  const mergedColor = merged.color;
  const color = mergedColor !== undefined && CHROMA_COLORS.includes(mergedColor) ? mergedColor : 'green';
  return {
    enabled: merged.enabled === undefined ? true : Boolean(merged.enabled),
    color,
    custom: typeof merged.custom === 'string' && merged.custom.length > 0 ? merged.custom : '#00b140',
    tolerance: clamp01(Number.isFinite(merged.tolerance) ? (merged.tolerance as number) : 0.35),
    softness: clamp01(Number.isFinite(merged.softness) ? (merged.softness as number) : 0.15),
    spill: clamp01(Number.isFinite(merged.spill) ? (merged.spill as number) : 0.2),
    choke: clamp01(Number.isFinite(merged.choke) ? (merged.choke as number) : 0),
  };
}

/**
 * Guard one speed-ramp point list: `t` is >= 0 and `v` > 0 (both required by the
 * schema), the points are sorted by time and the rate is clamped to the project's
 * speed range. Returns null when nothing usable is left.
 */
function normaliseSpeedPoints(points: SpeedPoint[] | undefined | null): SpeedPoint[] | null {
  if (!Array.isArray(points)) return null;
  const clean: SpeedPoint[] = [];
  for (const point of points) {
    if (!isRecord(point)) continue;
    const t = point.t;
    const v = point.v;
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
    const ease = EASE_NAMES.includes(point.ease as EaseName) ? (point.ease as EaseName) : undefined;
    clean.push({ t: roundTime(t), v: clampSpeed(v), ...(ease ? { ease } : {}) });
  }
  if (clean.length === 0) return null;
  return clean.sort((a, b) => a.t - b.t);
}

/** Merge one effect list, replacing an existing instance of the same effectId. */
function mergeEffectInstance(
  effects: EffectInstance[] | undefined,
  incoming: EffectInstance,
): EffectInstance[] {
  const list = (effects ?? []).filter((instance) => instance.effectId !== incoming.effectId);
  list.push(incoming);
  return list;
}

function normaliseEffectInstance(input: EffectInstance): EffectInstance {
  const params: Record<string, number | string | boolean> = {};
  for (const [key, value] of Object.entries(input.params ?? {})) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      params[key] = value;
    }
  }
  return {
    id: input.id,
    effectId: input.effectId,
    enabled: input.enabled !== false,
    amount: clamp01(Number.isFinite(input.amount) ? input.amount : 0.5),
    ...(Object.keys(params).length > 0 ? { params } : {}),
  };
}

/** Guard a partial effect list: unknown ids are dropped, values clamped. */
function normaliseEffectList(effects: EffectInstance[] | undefined): EffectInstance[] | undefined {
  if (!Array.isArray(effects)) return undefined;
  const seen = new Set<string>();
  const clean: EffectInstance[] = [];
  effects.forEach((effect, index) => {
    if (!effect || typeof effect !== 'object') return;
    if (!EFFECT_IDS.includes(effect.effectId)) return;
    let id = typeof effect.id === 'string' && effect.id.length > 0 ? effect.id : `${effect.effectId}-${index}`;
    if (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    clean.push(normaliseEffectInstance({ ...effect, id }));
  });
  return clean.length > 0 ? clean : undefined;
}

/** Guard a partial track mixer onto the track's current values. */
function normaliseTrackAudio(input: Partial<TrackAudio> | undefined, base?: Partial<TrackAudio>): Partial<TrackAudio> {
  const merged: Partial<TrackAudio> = { ...(base ?? {}), ...(input ?? {}) };
  const out: Partial<TrackAudio> = {};
  const write = (key: keyof Omit<TrackAudio, 'duck'>, value: number | undefined): void => {
    const [min, max] = TRACK_AUDIO_RANGES[key];
    out[key] = clamp(value as number, min, max);
  };
  for (const key of Object.keys(TRACK_AUDIO_RANGES) as (keyof Omit<TrackAudio, 'duck'>)[]) {
    const value = merged[key];
    if (typeof value === 'number' && Number.isFinite(value)) write(key, value);
  }
  const duck = merged.duck;
  if (duck !== undefined) out.duck = Boolean(duck);
  return out;
}

/** Every clip field the op layer is allowed to patch (identity fields excluded). */
type ClipFieldPatch = Partial<
  Pick<
    Clip,
    | 'transform'
    | 'opacity'
    | 'volume'
    | 'muted'
    | 'fadeIn'
    | 'fadeOut'
    | 'label'
    | 'color'
    | 'grade'
    | 'effects'
    | 'mask'
    | 'chroma'
    | 'blend'
    | 'speedRamp'
    | 'shape'
    | 'text'
    | 'caption'
    | 'motion'
    | 'keyframes'
    | 'transitionIn'
    | 'transitionOut'
  >
>;

/**
 * Apply a validated field patch to a clip, returning a fresh normalised clip.
 * Shared by `update_clip` and by every new property op so their guards cannot
 * drift apart.
 */
function applyClipFields(base: Clip, patch: ClipFieldPatch): Clip {
  const next: Clip = deepClone(base);
  const has = (key: keyof ClipFieldPatch): boolean => Object.prototype.hasOwnProperty.call(patch, key);

  if (has('transform') && patch.transform) {
    next.transform = normaliseTransform({ ...next.transform, ...patch.transform }, next.transform);
  }
  if (has('opacity') && Number.isFinite(patch.opacity)) next.opacity = clamp01(patch.opacity as number);
  if (has('volume') && Number.isFinite(patch.volume)) next.volume = clamp01(patch.volume as number);
  if (has('muted')) next.muted = Boolean(patch.muted);
  if (has('fadeIn') && Number.isFinite(patch.fadeIn)) next.fadeIn = Math.max(0, patch.fadeIn as number);
  if (has('fadeOut') && Number.isFinite(patch.fadeOut)) next.fadeOut = Math.max(0, patch.fadeOut as number);
  if (has('label')) next.label = typeof patch.label === 'string' ? patch.label : undefined;
  if (has('color')) next.color = normaliseColor(patch.color ?? undefined, next.color);
  if (has('grade')) {
    const grade = normaliseGrade(patch.grade);
    if (grade) next.grade = grade;
    else delete next.grade;
  }
  if (has('effects')) {
    const effects = normaliseEffectList(patch.effects);
    if (effects) next.effects = effects;
    else delete next.effects;
  }
  if (has('mask')) next.mask = patch.mask === null ? null : normaliseMask(patch.mask, next.mask);
  if (has('chroma')) next.chroma = patch.chroma === null ? null : normaliseChromaInput(patch.chroma, next.chroma);
  if (has('blend')) {
    const blend = patch.blend;
    if (blend !== undefined && BLEND_MODES.includes(blend)) next.blend = blend;
    else delete next.blend;
  }
  if (has('speedRamp')) next.speedRamp = resolveSpeedRamp(base, patch.speedRamp ?? null);
  if (has('shape')) next.shape = normaliseShapeStyle(patch.shape, next.shape ?? DEFAULT_SHAPE);
  if (has('text')) next.text = normaliseTextStyle(patch.text, next.text ?? DEFAULT_TEXT_STYLE);
  if (has('caption')) {
    const caption = patch.caption;
    const captionBase = next.caption ?? { cues: [], style: { ...DEFAULT_CAPTION_STYLE } };
    next.caption = {
      cues: caption ? normaliseCues(caption.cues) : captionBase.cues,
      style: normaliseCaptionStyle(caption?.style, captionBase.style),
    };
  }
  if (has('motion')) {
    const motion = normaliseMotion(patch.motion, next.motion);
    if (motion) next.motion = motion;
    else delete next.motion;
  }
  if (has('keyframes')) next.keyframes = normaliseKeyframes(patch.keyframes);
  if (has('transitionIn')) next.transitionIn = patch.transitionIn ?? null;
  if (has('transitionOut')) next.transitionOut = patch.transitionOut ?? null;

  if (next.color === undefined) delete next.color;
  if (next.grade === undefined) delete next.grade;
  if (next.effects === undefined) delete next.effects;
  if (next.shape === undefined) delete next.shape;
  if (next.keyframes === undefined) delete next.keyframes;
  return normaliseClip(next);
}

/**
 * Resolve the ramp a clip should store, keeping `speed` as the fallback value.
 * A ramp owns the time remap, so any `speed` keyframes are dropped with a warning.
 */
function resolveSpeedRamp(clip: Clip, ramp: SpeedRamp | null): SpeedRamp | null {
  if (!ramp) return null;
  const points = normaliseSpeedPoints(ramp.points);
  if (!points || points.length === 0) return null;
  // A ramp cannot run past the clip it belongs to.
  const maxT = clip.duration;
  const clamped = points.map((point) => (point.t > maxT ? { ...point, t: roundTime(maxT) } : point));
  return { points: clamped };
}

function warnSpeedKeyframes(clip: Clip, ramp: SpeedRamp | null): string[] {
  if (!ramp?.points?.length) return [];
  return (clip.keyframes?.speed?.length ?? 0) > 0
    ? [`set_speed_ramp: "speed" keyframes on clip "${clip.id}" are ignored while a ramp is set`]
    : [];
}

/** Apply every structural guard to a clip, returning a fresh object. */
export function normaliseClip(clip: Clip): Clip {
  const duration = clampClipDuration(clip.duration);
  const start = roundTime(clamp(clip.start, 0, MAX_CLIP_DURATION));
  const speed = clampSpeed(clip.speed);
  const inPoint = roundTime(Math.max(0, Number.isFinite(clip.in) ? clip.in : 0));

  let fadeIn = roundTime(clamp(Number.isFinite(clip.fadeIn) ? clip.fadeIn : 0, 0, duration));
  let fadeOut = roundTime(clamp(Number.isFinite(clip.fadeOut) ? clip.fadeOut : 0, 0, duration));
  // Fades can meet but must not cross in the middle of a very short clip.
  if (fadeIn + fadeOut > duration + EPSILON) {
    const scale = duration / (fadeIn + fadeOut);
    fadeIn = roundTime(fadeIn * scale);
    fadeOut = roundTime(fadeOut * scale);
  }

  const next: Clip = {
    ...clip,
    start,
    duration,
    in: inPoint,
    speed,
    transform: normaliseTransform(clip.transform, { x: 0, y: 0, scale: 1, rotation: 0 }),
    opacity: clamp01(Number.isFinite(clip.opacity) ? clip.opacity : 1),
    volume: clamp01(Number.isFinite(clip.volume) ? clip.volume : 1),
    muted: Boolean(clip.muted),
    fadeIn,
    fadeOut,
    color: normaliseColor(clip.color, undefined),
    transitionIn: clampTransition(duration, clip.transitionIn),
    transitionOut: clampTransition(duration, clip.transitionOut),
    keyframes: normaliseKeyframes(clip.keyframes),
  };

  if (clip.kind === 'text' || (clip.text !== undefined && next.text !== undefined)) {
    next.text = normaliseTextStyle(clip.text, DEFAULT_TEXT_STYLE);
  }
  if (clip.kind === 'caption' || clip.caption !== undefined) {
    const baseStyle = clip.caption?.style ?? DEFAULT_CAPTION_STYLE;
    next.caption = {
      cues: normaliseCues(clip.caption?.cues),
      style: normaliseCaptionStyle(baseStyle, DEFAULT_CAPTION_STYLE),
    };
  }
  if (clip.motion !== undefined || next.motion !== undefined) {
    const motion = normaliseMotion(clip.motion);
    if (motion) next.motion = motion;
    else delete next.motion;
  }

  // ---- grade / effects / keying / blending / shape -------------------------
  if (clip.grade !== undefined) {
    const grade = normaliseGrade(clip.grade);
    if (grade) next.grade = grade;
    else delete next.grade;
  }
  if (clip.effects !== undefined) {
    const effects = normaliseEffectList(clip.effects);
    if (effects) next.effects = effects;
    else delete next.effects;
  }
  if (clip.mask !== undefined) {
    // `null` is a real value: it means "no mask", and dropping it would make a
    // cleared mask indistinguishable from an unset one.
    next.mask = clip.mask === null ? null : normaliseMask(clip.mask, null);
  }
  if (clip.chroma !== undefined) {
    next.chroma = clip.chroma === null ? null : normaliseChromaInput(clip.chroma, null);
  }
  if (clip.blend !== undefined) {
    if (BLEND_MODES.includes(clip.blend)) next.blend = clip.blend;
    else delete next.blend;
  }
  if (clip.speedRamp !== undefined) {
    next.speedRamp = clip.speedRamp === null ? null : resolveSpeedRamp({ ...next, duration }, clip.speedRamp);
  }
  if (clip.shape !== undefined) next.shape = normaliseShapeStyle(clip.shape, DEFAULT_SHAPE);

  if (typeof next.label !== 'string' || next.label.length === 0) delete next.label;
  // NB: no blanket "drop undefined keys" pass here — it would also delete the
  // explicit nulls that mean "cleared".
  return next;
}

// ---------------------------------------------------------------------------
// op helpers
// ---------------------------------------------------------------------------

interface TrackResolution {
  trackId?: string;
  warnings: string[];
  /** track created as a fallback, when the project had none */
  createdTrack?: Track;
}

/** Find the track an op should use, falling back to a sensible default. */
function resolveTrackForKind(
  project: Project,
  requestedTrackId: string | undefined,
  kind: ClipKind,
  allowCreate: false | TrackKind = false,
): TrackResolution {
  const requested = requestedTrackId ? trackById(project, requestedTrackId) : undefined;
  if (requested && trackAcceptsClipKind(requested.kind, kind)) {
    return { trackId: requested.id, warnings: [] };
  }
  const fallbackId = defaultTrackIdForKind(project, kind);
  if (fallbackId) {
    return {
      trackId: fallbackId,
      warnings: [
        requested
          ? `track "${requested.id}" cannot hold ${kind} clips; using "${fallbackId}"`
          : `no track provided for ${kind} clip; using "${fallbackId}"`,
      ],
    };
  }
  if (allowCreate !== false) {
    const track = createTrack(allowCreate);
    return {
      trackId: track.id,
      warnings: [`no ${allowCreate} track found for ${kind} clip; created one`],
      createdTrack: track,
    };
  }
  return { warnings: [`no track can hold a ${kind} clip`] };
}

function lockedTrackWarning(project: Project, trackId: string | undefined): string | null {
  if (!trackId) return null;
  const track = trackById(project, trackId);
  if (track?.locked) return `track "${track.name}" is locked`;
  return null;
}

interface MediaClamp {
  clip: Clip;
  warnings: string[];
  skip?: boolean;
}

/** Media clips may not run past the end of their source. */
function clampToMedia(project: Project, clip: Clip): MediaClamp {
  const warnings: string[] = [];
  if (!clip.mediaId) return { clip, warnings };
  const media = mediaById(project, clip.mediaId);
  if (!media) return { clip, warnings: [`media "${clip.mediaId}" not found`], skip: true };
  if (clip.kind !== 'video' && clip.kind !== 'audio') return { clip, warnings };
  if (media.duration <= EPSILON) return { clip, warnings };

  let inPoint = clip.in;
  const maxIn = Math.max(0, media.duration - MIN_CLIP_DURATION * clip.speed);
  if (inPoint > maxIn) {
    inPoint = roundTime(maxIn);
    warnings.push(`in-point clamped to the end of the source`);
  }
  const maxDuration = roundTime((media.duration - inPoint) / clip.speed);
  if (maxDuration < MIN_CLIP_DURATION) {
    return { clip, warnings: [...warnings, `source is shorter than the shortest clip`], skip: true };
  }
  let duration = clip.duration;
  if (duration > maxDuration) {
    duration = maxDuration;
    warnings.push(`clip trimmed to the end of the source media`);
  }
  return { clip: { ...clip, in: inPoint, duration: roundTime(duration) }, warnings };
}

/**
 * Keep a clip inside the empty space of its track. The previous clip's end and
 * the next clip's start are hard boundaries; the returned clip is either valid
 * or too short to keep (skip=true).
 */
function clampToNeighbours(
  project: Project,
  clip: Clip,
  original: Clip,
): { clip: Clip; warnings: string[]; skip?: boolean } {
  const warnings: string[] = [];
  const siblings = clipsOnTrack(project, clip.trackId).filter((item) => item.id !== clip.id);
  let start = clip.start;
  let end = clip.start + clip.duration;

  // Extending to the left cannot touch the previous clip.
  if (start < original.start - EPSILON) {
    const previousEnd = siblings.reduce((limit, sibling) => {
      if (sibling.start < original.start + EPSILON && clipEnd(sibling) > limit) return clipEnd(sibling);
      return limit;
    }, 0);
    if (start < previousEnd - EPSILON) {
      start = previousEnd;
      warnings.push('trim clamped to the previous clip');
    }
  }
  if (start < 0) {
    start = 0;
    warnings.push('clip clamped to the start of the timeline');
  }

  // The right edge cannot touch the next clip.
  const nextStart = siblings.reduce((limit, sibling) => {
    if (sibling.start >= start + EPSILON && sibling.start < limit) return sibling.start;
    return limit;
  }, Number.POSITIVE_INFINITY);
  if (Number.isFinite(nextStart) && end > nextStart - EPSILON) {
    end = nextStart;
    warnings.push('trim clamped to the next clip');
  }

  const duration = roundTime(end - start);
  if (duration < MIN_CLIP_DURATION) {
    return { clip, warnings: [...warnings, 'clip would be shorter than the minimum duration'], skip: true };
  }
  return { clip: { ...clip, start: roundTime(start), duration }, warnings };
}

/** Split caption cues at an absolute timeline time, clipping straddling cues. */
function splitCues(cues: CaptionCue[], at: number): { left: CaptionCue[]; right: CaptionCue[] } {
  const left: CaptionCue[] = [];
  const right: CaptionCue[] = [];
  for (const cue of cues) {
    if (cue.start < at - EPSILON) {
      const end = Math.min(cue.end, at);
      if (end > cue.start + EPSILON) {
        const words = cue.words?.filter((word) => word.start < at - EPSILON).map((word) => ({ ...word, end: Math.min(word.end, at) }));
        left.push({ start: cue.start, end, text: cue.text, ...(words && words.length > 0 ? { words } : {}) });
      }
    }
    if (cue.end > at + EPSILON) {
      const start = Math.max(cue.start, at);
      if (cue.end > start + EPSILON) {
        const words = cue.words?.filter((word) => word.end > at + EPSILON).map((word) => ({ ...word, start: Math.max(word.start, at) }));
        right.push({ start, end: cue.end, text: cue.text, ...(words && words.length > 0 ? { words } : {}) });
      }
    }
  }
  return { left, right };
}

/** Build the two clips that replace `clip` when splitting at a local time. */
function splitClipData(clip: Clip, localTime: number): { left: Clip; right: Clip } {
  const at = roundTime(clip.start + localTime);
  const rightDuration = roundTime(clip.duration - localTime);
  const left: Clip = deepClone(clip);
  const right: Clip = {
    ...deepClone(clip),
    id: makeClipId(),
    start: at,
    duration: rightDuration,
    in: roundTime(clip.in + localTime * clip.speed),
  };

  left.duration = roundTime(localTime);
  left.fadeOut = 0;
  left.fadeIn = Math.min(left.fadeIn, left.duration);
  left.transitionIn = clampTransition(left.duration, clip.transitionIn);
  left.transitionOut = null;

  right.fadeIn = 0;
  right.fadeOut = Math.min(right.fadeOut, right.duration);
  right.transitionIn = null;
  right.transitionOut = clampTransition(right.duration, clip.transitionOut);

  // Keyframes move with the media on both halves.
  const props = Object.keys(clip.keyframes ?? {}) as AnimatableProp[];
  if (props.length > 0) {
    left.keyframes = {};
    right.keyframes = {};
    for (const prop of props) {
      const { left: leftFrames, right: rightFrames } = splitKeyframes(clip.keyframes?.[prop], localTime);
      if (leftFrames.length > 0) (left.keyframes as Record<string, Keyframe[]>)[prop] = leftFrames;
      if (rightFrames.length > 0) (right.keyframes as Record<string, Keyframe[]>)[prop] = rightFrames;
    }
  }

  // Caption cues stay on the timeline, so they are cut at the split time.
  if (clip.caption) {
    const { left: leftCues, right: rightCues } = splitCues(clip.caption.cues, at);
    left.caption = { style: deepClone(clip.caption.style), cues: leftCues };
    right.caption = { style: deepClone(clip.caption.style), cues: rightCues };
  }

  return { left: normaliseClip(left), right: normaliseClip(right) };
}

function makeClipId(): string {
  return newId('clip');
}

/** Exposed for tests and timeline split previews. */
export function splitClipDataForTest(clip: Clip, localTime: number): { left: Clip; right: Clip } {
  return splitClipData(clip, localTime);
}

// ---------------------------------------------------------------------------
// individual op implementations
// ---------------------------------------------------------------------------

function applyAddClip(project: Project, op: Extract<EditOp, { op: 'add_clip' }>): ApplyResult {
  const warnings: string[] = [];
  if (!Number.isFinite(op.start) || !Number.isFinite(op.duration)) {
    return noChange(project, ['add_clip rejected: start/duration must be numbers']);
  }
  if (op.duration <= 0) return noChange(project, ['add_clip rejected: duration must be positive']);

  const resolution = resolveTrackForKind(project, op.trackId, op.kind);
  warnings.push(...resolution.warnings);
  if (!resolution.trackId) return noChange(project, warnings);
  const locked = lockedTrackWarning(project, resolution.trackId);
  if (locked) return noChange(project, [...warnings, locked]);
  if (resolution.createdTrack) project = appendTrack(project, resolution.createdTrack);

  if (op.kind === 'video' || op.kind === 'image' || op.kind === 'audio') {
    if (!op.mediaId || !mediaById(project, op.mediaId)) {
      return noChange(project, [...warnings, `add_clip rejected: media "${op.mediaId ?? ''}" not found`]);
    }
  }
  if (op.kind === 'motion' && !op.motion?.templateId) {
    return noChange(project, [...warnings, 'add_clip rejected: a motion clip needs motion.templateId']);
  }

  const text = op.text ? normaliseTextStyle(op.text, DEFAULT_TEXT_STYLE) : undefined;
  const motion = normaliseMotion(op.motion);
  // A plan may pre-assign an id so later ops in the same batch can address the
  // clip. If that id is already taken, fall back to a generated one.
  const requestedId = typeof op.id === 'string' && op.id.length > 0 ? op.id : undefined;
  let clipId = requestedId;
  if (clipId && clipById(project, clipId)) {
    warnings.push(`add_clip: id "${clipId}" already exists, a fresh id was generated`);
    clipId = undefined;
  }
  const input: NewClipInput = {
    id: clipId,
    trackId: resolution.trackId,
    kind: op.kind,
    mediaId: op.mediaId,
    start: op.start,
    duration: op.duration,
    in: op.in,
    speed: op.speed,
    transitionIn: op.transitionIn ?? null,
    text: op.kind === 'text' ? (text ?? { ...DEFAULT_TEXT_STYLE }) : text,
    motion: op.kind === 'motion' ? motion : undefined,
    label: op.label,
  };
  let clip = normaliseClip(createClip(input));

  const mediaClamp = clampToMedia(project, clip);
  warnings.push(...mediaClamp.warnings);
  if (mediaClamp.skip) return noChange(project, warnings);
  clip = mediaClamp.clip;

  const freeStart = findFreeStart(project, clip.trackId, clip.start, clip.duration);
  if (Math.abs(freeStart - clip.start) > EPSILON) {
    clip = { ...clip, start: freeStart };
    warnings.push(`clip moved to ${freeStart.toFixed(2)}s to avoid overlapping clips`);
  }

  const nextProject = appendClip(project, clip);
  const result = changed(nextProject, [{ type: 'deleteClip', clipId: clip.id }], warnings);
  result.createdClipIds.push(clip.id);
  if (resolution.createdTrack) result.createdTrackIds.push(resolution.createdTrack.id);
  return result;
}

function applyUpdateClip(project: Project, op: Extract<EditOp, { op: 'update_clip' }>): ApplyResult {
  const warnings: string[] = [];
  const original = clipById(project, op.clipId);
  if (!original) return noChange(project, [`update_clip: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, original.trackId);
  if (locked) return noChange(project, [locked]);
  const props = op.props ?? {};
  if (typeof props !== 'object' || props === null) return noChange(project, ['update_clip: props must be an object']);

  const index = clipIndexById(project, original.id);
  let next: Clip = deepClone(original);
  let trackId = original.trackId;

  const has = (key: keyof Clip): boolean => Object.prototype.hasOwnProperty.call(props, key);

  // Identity fields can never be patched directly.
  if (has('id')) warnings.push('update_clip: id is immutable and was ignored');
  if (has('kind')) warnings.push('update_clip: kind is immutable and was ignored');

  if (has('trackId')) {
    const requested = trackById(project, String(props.trackId));
    if (requested && trackAcceptsClipKind(requested.kind, original.kind)) {
      if (requested.locked) return noChange(project, [...warnings, `track "${requested.name}" is locked`]);
      trackId = requested.id;
    } else {
      warnings.push('update_clip: target track cannot hold this clip kind; kept the old track');
    }
  }

  if (has('mediaId')) {
    const mediaId = props.mediaId;
    if (typeof mediaId === 'string' && mediaById(project, mediaId)) next.mediaId = mediaId;
    else if (mediaId === undefined) delete next.mediaId;
    else warnings.push(`update_clip: media "${String(mediaId)}" not found; ignored`);
  }
  if (has('start') && Number.isFinite(props.start)) next.start = roundTime(clamp(props.start as number, 0, MAX_CLIP_DURATION));
  if (has('duration') && Number.isFinite(props.duration)) next.duration = clampClipDuration(props.duration as number);
  if (has('in') && Number.isFinite(props.in)) next.in = roundTime(Math.max(0, props.in as number));
  if (has('speed') && Number.isFinite(props.speed)) next.speed = clampSpeed(props.speed as number);
  // Everything that is a plain property (grade, effects, mask, chroma, blend,
  // speedRamp, shape, ...) goes through the same guards the new ops use.
  next = applyClipFields(next, props as ClipFieldPatch);
  next.trackId = trackId;
  next = normaliseClip(next);

  // Re-clamp against media length (trim beyond the source is rejected).
  const mediaClamp = clampToMedia(project, next);
  warnings.push(...mediaClamp.warnings);
  if (mediaClamp.skip) return noChange(project, warnings);
  next = mediaClamp.clip;

  // Re-clamp against neighbouring clips when the edges moved.
  const edgesMoved =
    Math.abs(next.start - original.start) > EPSILON || Math.abs(next.duration - original.duration) > EPSILON;
  if (edgesMoved) {
    const clampResult = clampToNeighbours(project, next, original);
    warnings.push(...clampResult.warnings);
    if (clampResult.skip) return noChange(project, warnings);
    next = normaliseClip(clampResult.clip);
  }

  // Moving to another track must find empty space there too.
  if (next.trackId !== original.trackId) {
    const freeStart = findFreeStart(project, next.trackId, next.start, next.duration, original.id);
    if (Math.abs(freeStart - next.start) > EPSILON) {
      next.start = freeStart;
      warnings.push(`clip moved to ${freeStart.toFixed(2)}s to fit the target track`);
    }
  }

  if (deepEqual(next, original)) return noChange(project, warnings);
  const nextProject = replaceClipInProject(project, next);
  return changed(nextProject, [{ type: 'restoreClip', clip: original, index }], warnings);
}

function applyRemoveClip(project: Project, op: Extract<EditOp, { op: 'remove_clip' }>): ApplyResult {
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`remove_clip: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return noChange(project, [locked]);
  const index = clipIndexById(project, clip.id);
  return changed(withoutClip(project, clip.id), [{ type: 'restoreClip', clip, index }]);
}

function applyMoveClip(project: Project, op: Extract<EditOp, { op: 'move_clip' }>): ApplyResult {
  const warnings: string[] = [];
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`move_clip: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return noChange(project, [locked]);
  if (!Number.isFinite(op.start)) return noChange(project, ['move_clip: start must be a number']);

  let trackId = clip.trackId;
  if (op.trackId !== undefined && op.trackId !== clip.trackId) {
    const target = trackById(project, op.trackId);
    if (target && trackAcceptsClipKind(target.kind, clip.kind)) {
      if (target.locked) return noChange(project, [`track "${target.name}" is locked`]);
      trackId = target.id;
    } else {
      warnings.push('move_clip: target track cannot hold this clip kind; kept the old track');
    }
  }

  let start = roundTime(clamp(op.start, 0, MAX_CLIP_DURATION));
  if (start < 0) start = 0;
  const freeStart = findFreeStart(project, trackId, start, clip.duration, clip.id);
  if (Math.abs(freeStart - start) > EPSILON) {
    start = freeStart;
    warnings.push(`clip moved to ${freeStart.toFixed(2)}s to avoid overlapping clips`);
  }
  if (start === clip.start && trackId === clip.trackId) return noChange(project, warnings);

  const index = clipIndexById(project, clip.id);
  const next: Clip = { ...clip, start, trackId };
  return changed(replaceClipInProject(project, next), [{ type: 'restoreClip', clip, index }], warnings);
}

function applySplitClip(project: Project, op: Extract<EditOp, { op: 'split_clip' }>): ApplyResult {
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`split_clip: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return noChange(project, [locked]);
  if (!Number.isFinite(op.at)) return noChange(project, ['split_clip: split time must be a number']);

  const at = roundTime(op.at);
  const localTime = roundTime(at - clip.start);
  if (localTime < MIN_CLIP_DURATION - EPSILON || clip.duration - localTime < MIN_CLIP_DURATION - EPSILON) {
    return noChange(project, [
      `split_clip: ${localTime.toFixed(3)}s is too close to the clip boundary to split`,
    ]);
  }

  const { left, right } = splitClipData(clip, localTime);
  const index = clipIndexById(project, clip.id);
  let nextProject = replaceClipInProject(project, left);
  nextProject = insertClipAt(nextProject, right, index + 1);
  const result = changed(
    nextProject,
    [
      { type: 'restoreClip', clip, index },
      { type: 'deleteClip', clipId: right.id },
    ],
    [],
  );
  result.createdClipIds.push(right.id);
  return result;
}

function applySetTransition(project: Project, op: Extract<EditOp, { op: 'set_transition' }>): ApplyResult {
  const warnings: string[] = [];
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`set_transition: clip "${op.clipId}" not found`]);
  if (op.edge !== 'in' && op.edge !== 'out') return noChange(project, ['set_transition: edge must be in/out']);
  if (op.transition === null) {
    const next = {
      ...clip,
      transitionIn: op.edge === 'in' ? null : clip.transitionIn,
      transitionOut: op.edge === 'out' ? null : clip.transitionOut,
    };
    return deepEqual(next, clip) ? noChange(project, warnings) : changed(replaceClipInProject(project, next), [
      { type: 'restoreClip', clip, index: clipIndexById(project, clip.id) },
    ]);
  }
  const clamped = clampTransition(clip.duration, op.transition);
  if (!clamped) {
    warnings.push('set_transition: duration does not fit the clip; transition removed');
  }
  const next = {
    ...clip,
    transitionIn: op.edge === 'in' ? clamped : clip.transitionIn,
    transitionOut: op.edge === 'out' ? clamped : clip.transitionOut,
  };
  if (deepEqual(next, clip)) return noChange(project, warnings);
  return changed(replaceClipInProject(project, next), [
    { type: 'restoreClip', clip, index: clipIndexById(project, clip.id) },
  ], warnings);
}

function applyAddMotion(project: Project, op: Extract<EditOp, { op: 'add_motion' }>): ApplyResult {
  const warnings: string[] = [];
  if (!Number.isFinite(op.start) || !Number.isFinite(op.duration) || op.duration <= 0) {
    return noChange(project, ['add_motion rejected: start/duration must be positive numbers']);
  }
  if (typeof op.templateId !== 'string' || op.templateId.length === 0) {
    return noChange(project, ['add_motion rejected: templateId is required']);
  }
  const resolution = resolveTrackForKind(project, op.trackId, 'motion', 'overlay');
  warnings.push(...resolution.warnings);
  if (!resolution.trackId) return noChange(project, warnings);
  if (resolution.createdTrack) project = appendTrack(project, resolution.createdTrack);

  const motionInstance = normaliseMotion({
    templateId: op.templateId,
    params: op.params ?? {},
    in: 'easeOut',
    out: 'easeIn',
    ...(op.sceneSpec !== undefined ? { sceneSpec: op.sceneSpec } : {}),
    ...(op.scriptModule !== undefined ? { scriptModule: op.scriptModule } : {}),
    ...(op.componentHtml !== undefined ? { componentHtml: op.componentHtml } : {}),
  });
  if (!motionInstance) return noChange(project, [...warnings, 'add_motion rejected: invalid template']);
  if (!resolution.trackId) return noChange(project, warnings);

  const duration = clampClipDuration(op.duration);
  const start = findFreeStart(project, resolution.trackId, op.start, duration);
  if (Math.abs(start - op.start) > EPSILON) warnings.push(`motion moved to ${start.toFixed(2)}s to fit the track`);
  const clip = normaliseClip(
    createClip({
      trackId: resolution.trackId,
      kind: 'motion',
      start,
      duration,
      motion: motionInstance,
      label:
        op.label ??
        motionInstance.sceneSpec?.title ??
        motionInstance.scriptModule?.title ??
        motionInstance.componentHtml?.title ??
        op.templateId,
    }),
  );
  const nextProject = appendClip(project, clip);
  const result = changed(nextProject, [{ type: 'deleteClip', clipId: clip.id }], warnings);
  result.createdClipIds.push(clip.id);
  if (resolution.createdTrack) result.createdTrackIds.push(resolution.createdTrack.id);
  return result;
}

function applyAddCaptions(project: Project, op: Extract<EditOp, { op: 'add_captions' }>): ApplyResult {
  const warnings: string[] = [];
  const cues = normaliseCues(op.cues);
  if (cues.length === 0) return noChange(project, ['add_captions: no usable cues']);
  let workProject = project;

  // Captions need a caption track; create one when the project has none.
  let captionTrack = project.tracks.find((track) => track.kind === 'caption');
  const createdTrack = !captionTrack ? createTrack('caption') : undefined;
  if (createdTrack) {
    workProject = appendTrack(workProject, createdTrack);
    captionTrack = createdTrack;
    warnings.push('add_captions: no caption track found; created one');
  }
  if (!captionTrack) return noChange(project, warnings);
  if (captionTrack.locked) return noChange(project, [...warnings, `caption track is locked`]);

  const start = roundTime(cues[0].start);
  const end = roundTime(cues.reduce((max, cue) => Math.max(max, cue.end), 0));
  const duration = clampClipDuration(Math.max(MIN_CLIP_DURATION, end - start));
  const style = normaliseCaptionStyle(op.style, DEFAULT_CAPTION_STYLE);
  const patches: InversePatch[] = createdTrack ? [{ type: 'deleteTrack', trackId: createdTrack.id }] : [];

  // Replace caption clips that overlap the new cue span; captions are one story.
  const overlapping = clipsOnTrack(workProject, captionTrack.id).filter(
    (clip) => clip.kind === 'caption' && clip.start < end + EPSILON && clipEnd(clip) > start - EPSILON,
  );
  const indexById = new Map(workProject.clips.map((clip, index) => [clip.id, index]));
  const reusable = overlapping.length === 1 ? overlapping[0] : undefined;
  if (reusable) {
    const originalIndex = indexById.get(reusable.id) ?? 0;
    patches.push({ type: 'restoreClip', clip: reusable, index: originalIndex });
    const updated = normaliseClip({ ...reusable, start, duration, caption: { cues, style } });
    workProject = replaceClipInProject(workProject, updated);
    return changed(workProject, patches, warnings);
  }

  for (const clip of overlapping) {
    patches.push({ type: 'restoreClip', clip, index: indexById.get(clip.id) ?? 0 });
    workProject = withoutClip(workProject, clip.id);
  }

  const freeStart = findFreeStart(workProject, captionTrack.id, start, duration);
  if (Math.abs(freeStart - start) > EPSILON) warnings.push(`captions moved to ${freeStart.toFixed(2)}s to fit the track`);
  const clip = normaliseClip(
    createClip({
      trackId: captionTrack.id,
      kind: 'caption',
      start: freeStart,
      duration,
      label: 'Captions',
      caption: { cues, style },
    }),
  );
  const nextProject = appendClip(workProject, clip);
  patches.push({ type: 'deleteClip', clipId: clip.id });
  const result = changed(nextProject, patches, warnings);
  result.createdClipIds.push(clip.id);
  if (createdTrack) result.createdTrackIds.push(createdTrack.id);
  return result;
}

function applySetAudio(project: Project, op: Extract<EditOp, { op: 'set_audio' }>): ApplyResult {
  const warnings: string[] = [];
  const clip = clipById(project, op.clipId);
  if (!clip) return noChange(project, [`set_audio: clip "${op.clipId}" not found`]);
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return noChange(project, [locked]);
  const next = { ...clip };
  let touched = false;
  if (op.volume !== undefined && Number.isFinite(op.volume)) {
    next.volume = clamp01(op.volume);
    touched = true;
  }
  if (op.muted !== undefined) {
    next.muted = Boolean(op.muted);
    touched = true;
  }
  if (!touched) return noChange(project, ['set_audio: nothing to change']);
  if (deepEqual(next, clip)) return noChange(project, warnings);
  return changed(replaceClipInProject(project, next), [
    { type: 'restoreClip', clip, index: clipIndexById(project, clip.id) },
  ], warnings);
}

function applyApplyStyle(project: Project, op: Extract<EditOp, { op: 'apply_style' }>): ApplyResult {
  if (typeof op.styleId !== 'string' || op.styleId.length === 0) {
    return noChange(project, ['apply_style: styleId is required']);
  }
  const meta: Record<string, unknown> = {
    ...(project.meta ?? {}),
    appliedStyle: { styleId: op.styleId, options: { ...(op.options ?? {}) } },
  };
  return changed({ ...project, meta }, [{ type: 'restoreMeta', meta: project.meta }]);
}

function applyAddTrack(project: Project, op: Extract<EditOp, { op: 'add_track' }>): ApplyResult {
  const kinds: TrackKind[] = ['video', 'overlay', 'audio', 'caption', 'text'];
  if (!kinds.includes(op.kind)) return noChange(project, [`add_track: unknown track kind "${String(op.kind)}"`]);
  const track = createTrack(op.kind, op.name ? { name: op.name } : {});
  const nextProject = appendTrack(project, track);
  const result = changed(nextProject, [{ type: 'deleteTrack', trackId: track.id }], []);
  result.createdTrackIds.push(track.id);
  return result;
}

function applySetProjectSettings(
  project: Project,
  op: Extract<EditOp, { op: 'set_project_settings' }>,
): ApplyResult {
  if (!op.settings || typeof op.settings !== 'object') {
    return noChange(project, ['set_project_settings: settings object is required']);
  }
  const settings = normaliseSettings({ ...project.settings, ...op.settings });
  if (deepEqual(settings, project.settings)) return noChange(project, []);
  return changed({ ...project, settings }, [{ type: 'restoreSettings', settings: project.settings }]);
}

// ---------------------------------------------------------------------------
// new-model ops: grade, effects, keying, blend, speed ramp, shape, layout, vibe
// ---------------------------------------------------------------------------

const GRADE_OP_LABEL = 'apply_grade';
const CLIP_OP_LABEL = 'clip';
const TRACK_AUDIO_OP_LABEL = 'set_track_audio';

/** The one clip a single-clip op addresses, with the locked-track guard applied. */
function resolveOpClip(
  project: Project,
  clipId: string,
  label: string,
): { clip: Clip } | { result: ApplyResult } {
  const clip = clipById(project, clipId);
  if (!clip) return { result: noChange(project, [`${label}: clip "${clipId}" not found`]) };
  const locked = lockedTrackWarning(project, clip.trackId);
  if (locked) return { result: noChange(project, [locked]) };
  return { clip };
}

function isOpClip(value: { clip: Clip } | { result: ApplyResult }): value is { clip: Clip } {
  return 'clip' in value;
}

/** Replace one clip and hand back the patch that restores the original. */
function withPatchedClip(project: Project, original: Clip, next: Clip, warnings: string[] = []): ApplyResult {
  const index = clipIndexById(project, original.id);
  if (deepEqual(next, original)) return noChange(project, warnings);
  return changed(replaceClipInProject(project, next), [{ type: 'restoreClip', clip: original, index }], warnings);
}

/**
 * The full single-clip pipeline used by the property ops: guard the field patch,
 * re-clamp against the source media, then keep the edges inside the empty space
 * of the track. Never moves a clip in time on its own.
 */
function applyClipPatch(
  project: Project,
  original: Clip,
  patch: ClipFieldPatch,
  warnings: string[] = [],
): ApplyResult {
  const index = clipIndexById(project, original.id);
  let next = applyClipFields(original, patch);

  const mediaClamp = clampToMedia(project, next);
  warnings.push(...mediaClamp.warnings);
  if (mediaClamp.skip) return noChange(project, warnings);
  next = mediaClamp.clip;

  const edgesMoved =
    Math.abs(next.start - original.start) > EPSILON || Math.abs(next.duration - original.duration) > EPSILON;
  if (edgesMoved) {
    const clampResult = clampToNeighbours(project, next, original);
    warnings.push(...clampResult.warnings);
    if (clampResult.skip) return noChange(project, warnings);
    next = normaliseClip(clampResult.clip);
  }

  if (deepEqual(next, original)) return noChange(project, warnings);
  return changed(replaceClipInProject(project, next), [{ type: 'restoreClip', clip: original, index }], warnings);
}

/** Merge a patch onto a track mixer, clamped to the documented ranges. */
function withPatchedTrackAudio(
  project: Project,
  trackId: string,
  patch: Partial<TrackAudio>,
  label: string,
): ApplyResult {
  const track = trackById(project, trackId);
  if (!track) return noChange(project, [`${label}: track "${trackId}" not found`]);
  if (track.locked) return noChange(project, [`${label}: track "${track.name}" is locked`]);
  const audio = normaliseTrackAudio(patch, track.audio);
  if (Object.keys(audio).length === 0) return noChange(project, [`${label}: no known mixer fields to apply`]);
  const next: Track = { ...track, audio };
  if (deepEqual(next, track)) return noChange(project, []);
  return changed(
    { ...project, tracks: project.tracks.map((item) => (item.id === track.id ? next : item)) },
    [{ type: 'restoreTrack', track, index: project.tracks.findIndex((item) => item.id === track.id) }],
  );
}

function isKnownEffectId(effectId: unknown): effectId is EffectId {
  return typeof effectId === 'string' && EFFECT_IDS.includes(effectId as EffectId);
}

/** Merge one grade patch onto another, wheels included, keeping explicit looks. */
function mergeGrades(base: Partial<Grade> | undefined, incoming: Partial<Grade>): Partial<Grade> | undefined {
  const merged: Partial<Grade> = { ...(base ?? {}), ...incoming };
  for (const channel of ['lift', 'gamma', 'gain'] as const) {
    const fromBase = base?.[channel];
    const fromIncoming = incoming[channel];
    if (fromBase && fromIncoming) merged[channel] = { ...fromBase, ...fromIncoming };
    else if (fromIncoming) merged[channel] = fromIncoming;
  }
  const clean = normaliseGrade(merged);
  if (clean) {
    // normaliseGrade does not carry the look through an empty grade, so restore it.
    if (incoming.look) clean.look = incoming.look;
    else if (base?.look) clean.look = base.look;
  }
  return clean;
}

/** apply_grade: merge onto (or replace) the clip's partial grade. */
function applyApplyGrade(project: Project, op: Extract<EditOp, { op: 'apply_grade' }>): ApplyResult {
  const resolved = resolveOpClip(project, op.clipId, GRADE_OP_LABEL);
  if (!isOpClip(resolved)) return resolved.result;
  const clip = resolved.clip;

  const incoming = normaliseGrade(op.grade);
  if (!incoming) return noChange(project, [`${GRADE_OP_LABEL}: no known grade fields to apply`]);

  const merge = op.merge !== false;
  const nextGrade = merge
    ? mergeGrades(clip.grade, incoming)
    : mergeGrades(undefined, { ...incoming, ...(op.grade.look ? { look: op.grade.look } : {}) });
  if (sameGrade(nextGrade, clip.grade)) return noChange(project, []);
  return applyClipPatch(project, clip, { grade: nextGrade });
}

/** add_effect: push an instance, replacing any instance of the same effect. */
function applyAddEffect(project: Project, op: Extract<EditOp, { op: 'add_effect' }>): ApplyResult {
  const resolved = resolveOpClip(project, op.clipId, 'add_effect');
  if (!isOpClip(resolved)) return resolved.result;
  const clip = resolved.clip;

  if (!isKnownEffectId(op.effectId)) {
    return noChange(project, [`add_effect: unknown effect "${String(op.effectId)}"`]);
  }
  const existing = (clip.effects ?? []).find((effect) => effect.effectId === op.effectId);
  const warnings: string[] = [];
  if (existing) warnings.push(`add_effect: replaced the existing "${op.effectId}" instance`);

  const amount = op.amount === undefined ? existing?.amount ?? 0.5 : op.amount;
  const instance = normaliseEffectInstance({
    id: existing?.id ?? newId('fx'),
    effectId: op.effectId,
    enabled: true,
    amount: Number.isFinite(amount) ? amount : 0.5,
    params: { ...(existing?.params ?? {}), ...(op.params ?? {}) },
  });
  return applyClipPatch(project, clip, { effects: mergeEffectInstance(clip.effects, instance) }, warnings);
}

/** remove_effect: drop every instance of that effect id. */
function applyRemoveEffect(project: Project, op: Extract<EditOp, { op: 'remove_effect' }>): ApplyResult {
  const resolved = resolveOpClip(project, op.clipId, 'remove_effect');
  if (!isOpClip(resolved)) return resolved.result;
  const clip = resolved.clip;
  if (!isKnownEffectId(op.effectId)) {
    return noChange(project, [`remove_effect: unknown effect "${String(op.effectId)}"`]);
  }
  const remaining = (clip.effects ?? []).filter((effect) => effect.effectId !== op.effectId);
  if (remaining.length === (clip.effects ?? []).length) {
    return noChange(project, [`remove_effect: clip "${clip.id}" has no "${op.effectId}" instance`]);
  }
  return applyClipPatch(project, clip, { effects: remaining });
}

/** set_mask / set_chroma: set the value or clear it with null. */
function applySetMask(project: Project, op: Extract<EditOp, { op: 'set_mask' }>): ApplyResult {
  const resolved = resolveOpClip(project, op.clipId, 'set_mask');
  if (!isOpClip(resolved)) return resolved.result;
  const clip = resolved.clip;
  if (op.mask === null) {
    if (clip.mask === undefined || clip.mask === null) return noChange(project, []);
    return applyClipPatch(project, clip, { mask: null });
  }
  if (!isRecord(op.mask)) return noChange(project, ['set_mask: mask must be an object or null']);
  const next = normaliseMask(op.mask, null);
  if (!next) return noChange(project, ['set_mask: mask has no usable geometry']);
  return applyClipPatch(project, clip, { mask: next });
}

function applySetChroma(project: Project, op: Extract<EditOp, { op: 'set_chroma' }>): ApplyResult {
  const resolved = resolveOpClip(project, op.clipId, 'set_chroma');
  if (!isOpClip(resolved)) return resolved.result;
  const clip = resolved.clip;
  if (op.chroma === null) {
    if (clip.chroma === undefined || clip.chroma === null) return noChange(project, []);
    return applyClipPatch(project, clip, { chroma: null });
  }
  if (!isRecord(op.chroma)) return noChange(project, ['set_chroma: chroma must be an object or null']);
  const next = normaliseChromaInput(op.chroma, null);
  if (!next) return noChange(project, ['set_chroma: chroma has no usable settings']);
  return applyClipPatch(project, clip, { chroma: next });
}

/** set_blend: store the composite mode (unknown modes are rejected). */
function applySetBlend(project: Project, op: Extract<EditOp, { op: 'set_blend' }>): ApplyResult {
  const resolved = resolveOpClip(project, op.clipId, 'set_blend');
  if (!isOpClip(resolved)) return resolved.result;
  const clip = resolved.clip;
  if (!BLEND_MODES.includes(op.blend)) {
    return noChange(project, [`set_blend: unknown blend mode "${String(op.blend)}"`]);
  }
  if ((clip.blend ?? 'normal') === op.blend) return noChange(project, []);
  return applyClipPatch(project, clip, { blend: op.blend });
}

/** set_speed_ramp: store the ramp (sorted, clamped to the clip) or clear it. */
function applySetSpeedRamp(project: Project, op: Extract<EditOp, { op: 'set_speed_ramp' }>): ApplyResult {
  const resolved = resolveOpClip(project, op.clipId, 'set_speed_ramp');
  if (!isOpClip(resolved)) return resolved.result;
  const clip = resolved.clip;
  const warnings: string[] = [];

  if (op.points === null) {
    if (clip.speedRamp === undefined || clip.speedRamp === null) return noChange(project, []);
    // `speed` was never overwritten, so clearing the ramp needs no repair.
    return applyClipPatch(project, clip, { speedRamp: null });
  }
  if (!Array.isArray(op.points)) return noChange(project, ['set_speed_ramp: points must be an array or null']);
  const ramp = resolveSpeedRamp(clip, { points: op.points });
  if (!ramp) return noChange(project, ['set_speed_ramp: no usable points (need t >= 0 and v > 0)']);
  const dropped = (clip.keyframes?.speed?.length ?? 0) > 0;
  if (dropped) warnings.push(...warnSpeedKeyframes(clip, ramp));
  return applyClipPatch(project, clip, { speedRamp: ramp }, warnings);
}

/** add_title: a text clip on the text/overlay track with the DEFAULT_TEXT_STYLE. */
function applyAddTitle(project: Project, op: Extract<EditOp, { op: 'add_title' }>): ApplyResult {
  const warnings: string[] = [];
  if (typeof op.titleId !== 'string' || op.titleId.length === 0) {
    return noChange(project, ['add_title rejected: titleId is required']);
  }
  if (!Number.isFinite(op.start) || !Number.isFinite(op.duration)) {
    return noChange(project, ['add_title rejected: start/duration must be numbers']);
  }
  if (op.duration <= 0) return noChange(project, ['add_title rejected: duration must be positive']);

  const resolution = resolveTrackForKind(project, op.trackId, 'text');
  warnings.push(...resolution.warnings);
  if (!resolution.trackId) return noChange(project, warnings);
  const locked = lockedTrackWarning(project, resolution.trackId);
  if (locked) return noChange(project, [...warnings, locked]);
  if (resolution.createdTrack) project = appendTrack(project, resolution.createdTrack);

  // Resolve the title template here so one place owns the copy and the type
  // style: a title clip never lands with placeholder text.
  const template = findTitle(op.titleId);
  const text =
    template === undefined && op.text === undefined
      ? undefined
      : {
          ...(template?.textStyle ?? {}),
          text: op.text ?? template?.sampleText ?? DEFAULT_TEXT_STYLE.text,
        };
  const clip = normaliseClip(
    createClip({
      trackId: resolution.trackId,
      kind: 'text',
      start: op.start,
      duration: op.duration,
      text,
      label: op.titleId,
    }),
  );
  const start = findFreeStart(project, clip.trackId, clip.start, clip.duration);
  if (Math.abs(start - clip.start) > EPSILON) {
    warnings.push(`title moved to ${start.toFixed(2)}s to fit the track`);
    clip.start = roundTime(start);
  }
  const nextProject = appendClip(project, clip);
  const result = changed(nextProject, [{ type: 'deleteClip', clipId: clip.id }], warnings);
  result.createdClipIds.push(clip.id);
  if (resolution.createdTrack) result.createdTrackIds.push(resolution.createdTrack.id);
  return result;
}

/** add_shape: a shape clip with ShapeStyle defaults merged from the op. */
function applyAddShape(project: Project, op: Extract<EditOp, { op: 'add_shape' }>): ApplyResult {
  const warnings: string[] = [];
  if (!Number.isFinite(op.start) || !Number.isFinite(op.duration)) {
    return noChange(project, ['add_shape rejected: start/duration must be numbers']);
  }
  if (op.duration <= 0) return noChange(project, ['add_shape rejected: duration must be positive']);
  if (op.shape !== undefined && !isRecord(op.shape)) {
    return noChange(project, ['add_shape rejected: shape must be an object']);
  }
  const resolution = resolveTrackForKind(project, op.trackId, 'shape');
  warnings.push(...resolution.warnings);
  if (!resolution.trackId) return noChange(project, warnings);
  const locked = lockedTrackWarning(project, resolution.trackId);
  if (locked) return noChange(project, [...warnings, locked]);
  if (resolution.createdTrack) project = appendTrack(project, resolution.createdTrack);

  const shape = normaliseShapeStyle(op.shape, DEFAULT_SHAPE);
  const base = createClip({
    trackId: resolution.trackId,
    kind: 'shape',
    start: op.start,
    duration: op.duration,
    label: op.label ?? shape.kind,
  });
  const clip = normaliseClip({
    ...base,
    transform: normaliseTransform(op.transform, base.transform),
    shape,
  });
  const start = findFreeStart(project, clip.trackId, clip.start, clip.duration);
  if (Math.abs(start - clip.start) > EPSILON) {
    warnings.push(`shape moved to ${start.toFixed(2)}s to fit the track`);
    clip.start = roundTime(start);
  }
  const nextProject = appendClip(project, clip);
  const result = changed(nextProject, [{ type: 'deleteClip', clipId: clip.id }], warnings);
  result.createdClipIds.push(clip.id);
  if (resolution.createdTrack) result.createdTrackIds.push(resolution.createdTrack.id);
  return result;
}

/** Pick the layout geometry: catalog first, local fallback for unknown ids. */
function resolveSplitLayout(layoutId: string): { layout: LayoutDef; warnings: string[] } {
  const fromCatalog = findLayout(layoutId);
  if (fromCatalog) return { layout: fromCatalog, warnings: [] };
  const fallback = BUILTIN_SPLIT_LAYOUTS[layoutId];
  if (fallback) {
    return {
      layout: fallback,
      warnings: [`split_screen: layout "${layoutId}" came from the built-in fallback geometry`],
    };
  }
  return {
    layout: BUILTIN_SPLIT_LAYOUTS['side-by-side'],
    warnings: [`split_screen: unknown layout "${layoutId}"; used the two-up fallback`],
  };
}

function sameSlot(a: LayoutSlot, b: LayoutSlot): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/**
 * Turn layout slots into a clip transform (and, for inset slots, a mask). The
 * geometry is pure: no time is touched, only where the picture sits and how much
 * of it survives.
 */
export function applySplitScreenTransform(
  layout: LayoutDef,
  clipIds: string[],
  frame: { width: number; height: number },
): Array<{ clipId: string; patch: ClipFieldPatch }> {
  const width = Math.max(1, Number.isFinite(frame.width) ? frame.width : 1);
  const height = Math.max(1, Number.isFinite(frame.height) ? frame.height : 1);
  return clipIds.slice(0, layout.rects.length).map((clipId, index) => {
    const rect = layout.rects[index];
    const centreX = clamp01(rect.x + rect.w / 2);
    const centreY = clamp01(rect.y + rect.h / 2);
    const scale = Math.max(0.01, Math.min(rect.w, rect.h));
    const patch: ClipFieldPatch = {
      transform: {
        x: (centreX - 0.5) * width,
        y: (centreY - 0.5) * height,
        scale,
        rotation: 0,
      },
    };
    // A slot that does not fill the frame (a pip inset) gets a rect mask so the
    // picture cannot bleed outside its own slot.
    const inset = !sameSlot(rect, { x: 0, y: 0, w: 1, h: 1 });
    if (inset) {
      patch.mask = {
        shape: 'rect',
        x: centreX,
        y: centreY,
        w: rect.w,
        h: rect.h,
        feather: 0,
        roundness: 0,
        rotation: 0,
        angle: 0,
        invert: false,
      };
    }
    return { clipId, patch };
  });
}

/** split_screen: tile the given clips with a layout. Time is never touched. */
function applySplitScreen(project: Project, op: Extract<EditOp, { op: 'split_screen' }>): ApplyResult {
  const warnings: string[] = [];
  if (!Array.isArray(op.clipIds) || op.clipIds.length === 0) {
    return noChange(project, ['split_screen: clipIds is required']);
  }
  if (op.clipIds.length > 6) {
    return noChange(project, ['split_screen: at most six clips can share a layout']);
  }
  if (op.start !== undefined || op.duration !== undefined) {
    warnings.push('split_screen: start/duration are ignored; split_screen never moves clips in time');
  }

  const { layout, warnings: layoutWarnings } = resolveSplitLayout(op.layoutId);
  warnings.push(...layoutWarnings);
  if (op.clipIds.length > layout.rects.length) {
    warnings.push(
      `split_screen: layout "${layout.id}" has ${layout.rects.length} slots; extra clips were left untouched`,
    );
  }

  const placements = applySplitScreenTransform(layout, op.clipIds, project.settings);

  let working = project;
  const patches: InversePatch[] = [];
  let touched = 0;
  for (const placement of placements) {
    const clip = clipById(working, placement.clipId);
    if (!clip) {
      warnings.push(`split_screen: clip "${placement.clipId}" not found`);
      continue;
    }
    const locked = lockedTrackWarning(working, clip.trackId);
    if (locked) {
      warnings.push(`split_screen: ${locked}; clip "${clip.id}" was left untouched`);
      continue;
    }
    const next = applyClipFields(clip, placement.patch);
    if (deepEqual(next, clip)) continue;
    patches.push({ type: 'restoreClip', clip, index: clipIndexById(working, clip.id) });
    working = replaceClipInProject(working, next);
    touched += 1;
  }
  if (touched === 0) return noChange(project, warnings);
  return changed(working, patches, warnings);
}

/** set_track_audio: merge clamped mixer values into a track. */
function applySetTrackAudio(project: Project, op: Extract<EditOp, { op: 'set_track_audio' }>): ApplyResult {
  if (!op.audio || typeof op.audio !== 'object') {
    return noChange(project, ['set_track_audio: audio object is required']);
  }
  return withPatchedTrackAudio(project, op.trackId, op.audio, TRACK_AUDIO_OP_LABEL);
}

interface AppliedVibe {
  project: Project;
  warnings: string[];
}

/**
 * The pure heart of `apply_vibe`.
 *
 * Applies a vibe's grade, transition and effect stack to the chosen clips,
 * merging by effect id so repeated applications stay idempotent. Timing is left
 * alone on purpose: pacing and beat cutting belong to the cut planner, and this
 * helper only ever writes grade / effects / transitionIn / title copy.
 *
 * `titleId` is carried on the inserted clip as a label because the title catalog
 * lives in the caller; pass `options.titleText` to set real copy.
 */
/**
 * Apply a vibe recipe to a project.
 *
 * This is a thin, single-source wrapper over `planVibe`: the planner decides
 * everything (grade, look, effects, transitions, pacing, title bed, ducking) and
 * this function only runs the resulting ops through the normal appliers. That
 * way the plan a user previews in the Vibe panel is exactly the edit that lands.
 */
export function applyVibeToProject(
  project: Project,
  vibe: VibeDef,
  options: {
    intensity?: number;
    targetDurationSec?: number;
    musicClipId?: string;
    applyTo?: 'all' | 'selection';
    keepTitles?: boolean;
    /** pre-resolved title copy from the title catalog; not part of ApplyVibeOp */
    titleText?: string;
    /** clip ids the vibe should touch when applyTo === 'selection' */
    clipIds?: string[];
  } = {},
): AppliedVibe {
  const planned = planVibe(project, vibe, {
    ...(options.intensity === undefined ? {} : { intensity: options.intensity }),
    ...(options.targetDurationSec === undefined ? {} : { targetDurationSec: options.targetDurationSec }),
    ...(options.musicClipId === undefined ? {} : { musicClipId: options.musicClipId }),
    ...(options.keepTitles === undefined ? {} : { keepTitles: options.keepTitles }),
    ...(options.applyTo === 'selection' && options.clipIds ? { clipIds: options.clipIds } : {}),
  });

  const ops =
    options.titleText === undefined
      ? planned.plan.ops
      : planned.plan.ops.map((op) =>
          op.op === 'add_title' ? { ...op, text: options.titleText } : op,
        );

  let current = project;
  const warnings = [...(planned.plan.warnings ?? [])];
  for (const op of ops) {
    const result = applyEditOp(current, op);
    warnings.push(...result.warnings);
    if (result.changed) current = result.project;
  }
  return { project: current, warnings };
}

/** Look a vibe up in the catalog without depending on a helper the catalog may rename. */
function resolveVibeById(vibeId: string): VibeDef | undefined {
  return VIBES.find((vibe) => vibe.id === vibeId);
}

function applyApplyVibe(project: Project, op: Extract<EditOp, { op: 'apply_vibe' }>): ApplyResult {
  const { vibeId } = op;
  if (typeof vibeId !== 'string' || vibeId.length === 0) {
    return noChange(project, ['apply_vibe: vibeId is required']);
  }
  const vibe = resolveVibeById(vibeId);
  if (!vibe) return noChange(project, [`apply_vibe: vibe "${vibeId}" is not in the catalog`]);
  const options = op.options ?? {};
  const applied = applyVibeToProject(project, vibe, {
    intensity: options.intensity,
    targetDurationSec: options.targetDurationSec,
    musicClipId: options.musicClipId,
    applyTo: options.applyTo,
    keepTitles: options.keepTitles,
  });
  if (deepEqual(applied.project, project)) return noChange(project, applied.warnings);
  const result = changed(applied.project, [{ type: 'restoreProject', project }], applied.warnings);
  const before = new Set(project.clips.map((clip) => clip.id));
  result.createdClipIds.push(
    ...applied.project.clips.filter((clip) => !before.has(clip.id)).map((clip) => clip.id),
  );
  return result;
}

// ---------------------------------------------------------------------------
// public command entry points
// ---------------------------------------------------------------------------

/** Apply one EditOp immutably, returning the inverse patches needed to undo it. */
export function applyEditOp(project: Project, op: EditOp): ApplyResult {
  if (!op || typeof op !== 'object') return noChange(project, ['malformed edit operation']);
  switch (op.op) {
    case 'add_clip':
      return applyAddClip(project, op);
    case 'update_clip':
      return applyUpdateClip(project, op);
    case 'remove_clip':
      return applyRemoveClip(project, op);
    case 'move_clip':
      return applyMoveClip(project, op);
    case 'split_clip':
      return applySplitClip(project, op);
    case 'set_transition':
      return applySetTransition(project, op);
    case 'add_motion':
      return applyAddMotion(project, op);
    case 'add_captions':
      return applyAddCaptions(project, op);
    case 'set_audio':
      return applySetAudio(project, op);
    case 'apply_style':
      return applyApplyStyle(project, op);
    case 'add_track':
      return applyAddTrack(project, op);
    case 'set_project_settings':
      return applySetProjectSettings(project, op);
    case 'apply_grade':
      return applyApplyGrade(project, op);
    case 'add_effect':
      return applyAddEffect(project, op);
    case 'remove_effect':
      return applyRemoveEffect(project, op);
    case 'set_mask':
      return applySetMask(project, op);
    case 'set_chroma':
      return applySetChroma(project, op);
    case 'set_blend':
      return applySetBlend(project, op);
    case 'set_speed_ramp':
      return applySetSpeedRamp(project, op);
    case 'add_title':
      return applyAddTitle(project, op);
    case 'add_shape':
      return applyAddShape(project, op);
    case 'split_screen':
      return applySplitScreen(project, op);
    case 'set_track_audio':
      return applySetTrackAudio(project, op);
    case 'apply_vibe':
      return applyApplyVibe(project, op);
    default:
      return noChange(project, [`unsupported edit operation "${String((op as EditOp).op)}"`]);
  }
}

/** Revert the patches produced by `applyEditOp`, in reverse order. */
export function revertPatches(project: Project, patches: InversePatch[]): Project {
  let next = project;
  for (let index = patches.length - 1; index >= 0; index -= 1) {
    next = revertPatch(next, patches[index]);
  }
  return next;
}

function revertPatch(project: Project, patch: InversePatch): Project {
  switch (patch.type) {
    case 'deleteClip':
      return withoutClip(project, patch.clipId);
    case 'restoreClip':
      return restoreClipAt(project, deepClone(patch.clip), patch.index);
    case 'deleteTrack':
      return withoutTrack(project, patch.trackId);
    case 'restoreTrack':
      return restoreTrackAt(project, deepClone(patch.track), patch.index);
    case 'restoreSettings':
      return { ...project, settings: deepClone(patch.settings) };
    case 'restoreMeta':
      return { ...project, meta: patch.meta !== undefined ? deepClone(patch.meta) : undefined };
    case 'restoreProject':
      return deepClone(patch.project);
  }
}

/** Revert a single op result on top of the project it produced. */
export function revertApplyResult(project: Project, result: ApplyResult): Project {
  return revertPatches(project, result.patches);
}

/**
 * Apply a list of ops as one transaction. If an op throws, every applied op is
 * rolled back and the original project is returned — AI plans are atomic.
 */
export function applyTransaction(project: Project, ops: EditOp[]): TransactionOutcome {
  let working = project;
  const patches: InversePatch[] = [];
  const warnings: string[] = [];
  const createdClipIds: string[] = [];
  const createdTrackIds: string[] = [];
  const appliedOps: EditOp[] = [];

  for (const op of ops) {
    try {
      const result = applyEditOp(working, op);
      working = result.project;
      patches.push(...result.patches);
      warnings.push(...result.warnings);
      createdClipIds.push(...result.createdClipIds);
      createdTrackIds.push(...result.createdTrackIds);
      if (result.changed) appliedOps.push(op);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Roll back everything applied so far so the caller never sees half a plan.
      const rolledBack = revertPatches(working, patches);
      return {
        project,
        changed: false,
        patches: [],
        warnings: [...warnings, `transaction rolled back: ${message}`],
        createdClipIds: [],
        createdTrackIds: [],
        appliedOps: [],
      };
    }
  }

  const didChange = !deepEqual(working, project);
  return {
    project: didChange ? working : project,
    changed: didChange,
    patches: didChange ? patches : [],
    warnings,
    createdClipIds: didChange ? createdClipIds : [],
    createdTrackIds: didChange ? createdTrackIds : [],
    appliedOps: didChange ? appliedOps : [],
  };
}

// ---------------------------------------------------------------------------
// non-EditOp mutations used by store actions (undo handled by store snapshots)
// ---------------------------------------------------------------------------

/** Remove a track and every clip that lives on it. */
export function removeTrackCascade(project: Project, trackId: string): Project {
  return withoutTrack(project, trackId);
}

/** Update track flags (name, mute, hide, lock, height). */
export function updateTrackInProject(project: Project, trackId: string, patch: Partial<Track>): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => {
      if (track.id !== trackId) return track;
      const next: Track = { ...track };
      if (typeof patch.name === 'string' && patch.name.length > 0) next.name = patch.name;
      if (patch.muted !== undefined) next.muted = Boolean(patch.muted);
      if (patch.hidden !== undefined) next.hidden = Boolean(patch.hidden);
      if (patch.locked !== undefined) next.locked = Boolean(patch.locked);
      if (patch.height !== undefined && Number.isFinite(patch.height)) next.height = clamp(patch.height, 20, 400);
      return next;
    }),
  };
}

/** Duplicate a clip, placing the copy in the first free slot after it. */
export function duplicateClipInProject(
  project: Project,
  clipId: string,
): { project: Project; clip: Clip } | null {
  const source = clipById(project, clipId);
  if (!source) return null;
  const track = trackById(project, source.trackId);
  if (track?.locked) return null;
  const copy: Clip = normaliseClip({
    ...deepClone(source),
    id: makeClipId(),
    start: findFreeStart(project, source.trackId, clipEnd(source), source.duration),
    label: source.label,
  });
  return { project: appendClip(project, copy), clip: copy };
}

/** Add media assets to the bin (deduplicated by id). */
export function addMediaToProject(project: Project, assets: MediaAsset[]): Project {
  const existing = new Set(project.media.map((asset) => asset.id));
  const incoming = assets.filter((asset) => asset && typeof asset.id === 'string' && !existing.has(asset.id));
  if (incoming.length === 0) return project;
  return { ...project, media: [...project.media, ...incoming.map((asset) => deepClone(asset))] };
}

/** Remove a media asset and every clip using it (the timeline must stay valid). */
export function removeMediaFromProject(
  project: Project,
  mediaId: string,
): { project: Project; removedClipIds: string[] } {
  const removedClipIds = project.clips.filter((clip) => clip.mediaId === mediaId).map((clip) => clip.id);
  return {
    project: {
      ...project,
      media: project.media.filter((asset) => asset.id !== mediaId),
      clips: project.clips.filter((clip) => clip.mediaId !== mediaId),
    },
    removedClipIds,
  };
}

/** Rename the project. */
export function renameProjectInProject(project: Project, name: string): Project {
  const clean = name.trim() || 'Untitled';
  return clean === project.name ? project : { ...project, name: clean };
}

/** Replace the marker list (markers are simple and app-level for M2). */
export function setMarkersInProject(project: Project, markers: Project['markers']): Project {
  return { ...project, markers: deepClone(markers) };
}
