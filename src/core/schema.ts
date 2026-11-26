/**
 * Runtime validation for the project model and AI edit plans.
 *
 * The approved build plan uses zod so that AI output (untrusted) can never
 * corrupt a project. Keep this file in sync with src/core/types.ts.
 */
import { z } from 'zod';
import type { EditOp, EditPlan, Project } from './types';

const easeSchema = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring', 'hold']);

const keyframeSchema = z.object({
  t: z.number().nonnegative(),
  v: z.number(),
  ease: easeSchema.optional(),
});

const transformSchema = z.object({
  x: z.number(),
  y: z.number(),
  scale: z.number(),
  rotation: z.number(),
});

const colorSchema = z.object({
  brightness: z.number(),
  contrast: z.number(),
  saturation: z.number(),
});

const rgbTripleSchema = z.object({ r: z.number(), g: z.number(), b: z.number() });

/** Full grade. Every field is optional here: a clip only stores what it overrides. */
const gradeSchema = z.object({
  exposure: z.number().optional(),
  contrast: z.number().optional(),
  saturation: z.number().optional(),
  vibrance: z.number().optional(),
  temperature: z.number().min(-1).max(1).optional(),
  tint: z.number().min(-1).max(1).optional(),
  highlights: z.number().min(-1).max(1).optional(),
  shadows: z.number().min(-1).max(1).optional(),
  whites: z.number().min(-1).max(1).optional(),
  blacks: z.number().min(-1).max(1).optional(),
  lift: rgbTripleSchema.partial().optional(),
  gamma: rgbTripleSchema.partial().optional(),
  gain: rgbTripleSchema.partial().optional(),
  hue: z.number().min(-180).max(180).optional(),
  vignette: z.number().min(0).max(1).optional(),
  grain: z.number().min(0).max(1).optional(),
  fade: z.number().min(0).max(1).optional(),
  sharpen: z.number().min(0).max(1).optional(),
  look: z.string().optional(),
  lutId: z.string().optional(),
  lutAmount: z.number().min(0).max(1).optional(),
});

const effectInstanceSchema = z.object({
  id: z.string().min(1),
  effectId: z.enum([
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
  ]),
  enabled: z.boolean(),
  amount: z.number().min(0).max(1),
  params: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
});

const maskSchema = z.object({
  shape: z.enum(['rect', 'ellipse', 'triangle', 'linear', 'star']),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  feather: z.number().min(0).max(1),
  roundness: z.number().min(0).max(1),
  rotation: z.number(),
  angle: z.number(),
  invert: z.boolean(),
});

const chromaSchema = z.object({
  enabled: z.boolean(),
  color: z.enum(['green', 'blue', 'custom']),
  custom: z.string(),
  tolerance: z.number().min(0).max(1),
  softness: z.number().min(0).max(1),
  spill: z.number().min(0).max(1),
  choke: z.number().min(0).max(1),
});

const speedRampSchema = z.object({
  points: z.array(z.object({ t: z.number().nonnegative(), v: z.number().positive(), ease: easeSchema.optional() })),
});

const blendSchema = z.enum([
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
]);

const shapeStyleSchema = z.object({
  kind: z.enum([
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
  ]),
  fill: z.string(),
  stroke: z.string().nullable(),
  strokeWidth: z.number(),
  radius: z.number(),
  progress: z.number(),
  drawOn: z.number(),
  icon: z.string().optional(),
});

const transitionTypes = [
  'cut',
  'fade',
  'dip',
  'dip-white',
  'dissolve',
  'blur-dissolve',
  'wipe-left',
  'wipe-right',
  'wipe-up',
  'wipe-down',
  'slide-up',
  'slide-down',
  'slide-left',
  'slide-right',
  'push-left',
  'push-right',
  'zoom-in',
  'zoom-out',
  'zoom-punch',
  'spin',
  'circle-open',
  'circle-close',
  'split-open',
  'page-turn',
  'whip-pan-left',
  'whip-pan-right',
  'flash',
  'glitch',
  'light-leak',
  'film-burn',
] as const;

const transitionSchema = z.object({
  type: z.enum(transitionTypes),
  duration: z.number().positive(),
});

const textStyleSchema = z.object({
  text: z.string(),
  fontFamily: z.string(),
  fontSize: z.number().positive(),
  fontWeight: z.number(),
  align: z.enum(['left', 'center', 'right']),
  color: z.string(),
  lineHeight: z.number().positive(),
  letterSpacing: z.number(),
  background: z.string().nullable(),
  padding: z.number(),
  shadow: z.boolean(),
  uppercase: z.boolean(),
});

const captionWordSchema = z.object({ start: z.number(), end: z.number(), text: z.string() });
const captionCueSchema = z.object({
  start: z.number(),
  end: z.number(),
  text: z.string(),
  words: z.array(captionWordSchema).optional(),
});
const captionStyleSchema = z.object({
  preset: z.enum(['clean', 'bold', 'boxed', 'karaoke', 'minimal', 'hormozi', 'bounce']),
  fontSize: z.number().positive(),
  color: z.string(),
  background: z.string().nullable(),
  highlightColor: z.string().nullable(),
  positionY: z.number(),
  uppercase: z.boolean(),
});

const motionParamSchema = z.object({
  key: z.string(),
  label: z.string(),
  type: z.enum(['text', 'number', 'color', 'boolean', 'select']),
  default: z.union([z.string(), z.number(), z.boolean()]),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  options: z.array(z.string()).optional(),
});

const cameraKeySchema = z.object({ t: z.number(), v: z.number(), ease: easeSchema.optional() });

const cameraTrackSchema = z.object({
  zoom: z.array(cameraKeySchema).optional(),
  x: z.array(cameraKeySchema).optional(),
  y: z.array(cameraKeySchema).optional(),
  rotation: z.array(cameraKeySchema).optional(),
  shake: z
    .object({
      intensity: z.number(),
      frequency: z.number().optional(),
      start: z.number().optional(),
      end: z.number().optional(),
    })
    .optional(),
});

const sceneEnterSchema = z.object({
  type: z.enum([
    'springPop',
    'slideUp',
    'slideDown',
    'slideLeft',
    'slideRight',
    'wipe',
    'typewriter',
    'blurIn',
    'fade',
  ]),
  duration: z.number().optional(),
  delay: z.number().optional(),
  stagger: z.number().optional(),
  stiffness: z.number().optional(),
  damping: z.number().optional(),
  mass: z.number().optional(),
});

const sceneExitSchema = z.object({
  type: z.enum(['fade', 'slideDown', 'slideUp', 'scaleOut']),
  duration: z.number().optional(),
});

const sceneLayerSchema = z.object({
  id: z.string(),
  kind: z.enum([
    'background',
    'gridBackground',
    'particleField',
    'kineticText',
    'bentoCard',
    'codeBlock',
    'terminalWindow',
    'barChart',
    'lineChart',
    'counter',
    'badge',
    'vectorShape',
    'arrowCallout',
    'deviceMockup',
    'cursorClick',
  ]),
  start: z.number(),
  duration: z.number(),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  scale: z.number().optional(),
  rotation: z.number().optional(),
  opacity: z.number().optional(),
  enter: sceneEnterSchema.optional(),
  exit: sceneExitSchema.optional(),
  props: z.record(z.unknown()),
});

const sceneThemeSchema = z.object({
  bgPrimary: z.string(),
  bgSecondary: z.string(),
  surface: z.string(),
  border: z.string(),
  textPrimary: z.string(),
  textMuted: z.string(),
  accent: z.string(),
  accentBright: z.string(),
  fontDisplay: z.string().optional(),
  fontBody: z.string().optional(),
  fontMono: z.string().optional(),
});

/**
 * Mode 1 payload. Bounds mirror src/core/programmatic.ts: a project file may
 * carry a scene graph, but never an unbounded one. `version` is lenient on
 * purpose — the command layer repairs it to the literal 1 it stores.
 */
const sceneSpecSchema = z.object({
  version: z.number().optional(),
  title: z.string(),
  theme: sceneThemeSchema,
  camera: cameraTrackSchema.optional(),
  layers: z.array(sceneLayerSchema).max(400),
  paramSchema: z.array(motionParamSchema).max(128).optional(),
});

const scriptFileSchema = z.object({
  path: z.string(),
  role: z.enum(['theme', 'helpers', 'scene', 'entry']),
  code: z.string().max(400_000),
});

/** Mode 2 payload: a coordinated multi-file JavaScript module. */
const scriptModuleSchema = z.object({
  version: z.number().optional(),
  title: z.string(),
  entry: z.string(),
  files: z.array(scriptFileSchema).max(128),
  paramSchema: z.array(motionParamSchema).max(128).optional(),
  scenes: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        start: z.number(),
        duration: z.number(),
      }),
    )
    .max(400)
    .optional(),
});

const componentHtmlSchema = z.object({
  version: z.number().optional(),
  title: z.string(),
  html: z.string().max(400_000),
  css: z.string().max(120_000).optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  paramSchema: z.array(motionParamSchema).max(128).optional(),
});

const motionSchema = z.object({
  templateId: z.string(),
  params: z.record(z.union([z.string(), z.number(), z.boolean()])),
  in: easeSchema,
  out: easeSchema,
  style: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
  sceneSpec: sceneSpecSchema.nullable().optional(),
  scriptModule: scriptModuleSchema.nullable().optional(),
  componentHtml: componentHtmlSchema.nullable().optional(),
});

export const clipSchema = z.object({
  id: z.string().min(1),
  trackId: z.string().min(1),
  kind: z.enum(['video', 'image', 'audio', 'text', 'shape', 'caption', 'motion']),
  mediaId: z.string().optional(),
  start: z.number().nonnegative(),
  duration: z.number().positive(),
  in: z.number().nonnegative(),
  speed: z.number().positive(),
  transform: transformSchema,
  opacity: z.number(),
  volume: z.number(),
  muted: z.boolean(),
  fadeIn: z.number().nonnegative(),
  fadeOut: z.number().nonnegative(),
  color: colorSchema.optional(),
  grade: gradeSchema.optional(),
  effects: z.array(effectInstanceSchema).optional(),
  mask: maskSchema.nullable().optional(),
  chroma: chromaSchema.nullable().optional(),
  blend: blendSchema.optional(),
  speedRamp: speedRampSchema.nullable().optional(),
  shape: shapeStyleSchema.optional(),
  transitionIn: transitionSchema.nullable().optional(),
  transitionOut: transitionSchema.nullable().optional(),
  text: textStyleSchema.optional(),
  caption: z.object({ cues: z.array(captionCueSchema), style: captionStyleSchema }).optional(),
  motion: motionSchema.optional(),
  keyframes: z.record(z.array(keyframeSchema)).optional(),
  label: z.string().optional(),
});

export const trackAudioSchema = z.object({
  volume: z.number().min(0).max(2).optional(),
  pan: z.number().min(-1).max(1).optional(),
  duck: z.boolean().optional(),
  duckAmount: z.number().min(0).max(1).optional(),
  duckRelease: z.number().min(0).max(5).optional(),
  eqLow: z.number().min(-1).max(1).optional(),
  eqMid: z.number().min(-1).max(1).optional(),
  eqHigh: z.number().min(-1).max(1).optional(),
  denoise: z.number().min(0).max(1).optional(),
});

export const trackSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['video', 'overlay', 'audio', 'caption', 'text']),
  name: z.string(),
  muted: z.boolean(),
  hidden: z.boolean(),
  locked: z.boolean(),
  height: z.number().positive(),
  audio: trackAudioSchema.optional(),
});

export const mediaSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['video', 'audio', 'image']),
  name: z.string(),
  fileName: z.string(),
  path: z.string().optional(),
  url: z.string().optional(),
  assetKey: z.string().optional(),
  duration: z.number().nonnegative(),
  width: z.number().optional(),
  height: z.number().optional(),
  fps: z.number().optional(),
  videoCodec: z.string().optional(),
  audioCodec: z.string().optional(),
  hasAudio: z.boolean().optional(),
  sampleRate: z.number().optional(),
  channels: z.number().optional(),
  peaks: z.array(z.number()).optional(),
  thumbnailDataUrl: z.string().optional(),
  importedAt: z.number(),
});

export const projectSchema = z.object({
  schemaVersion: z.literal(2),
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  settings: z.object({
    width: z.number().positive(),
    height: z.number().positive(),
    fps: z.number().positive(),
    sampleRate: z.number().positive(),
    background: z.string(),
  }),
  tracks: z.array(trackSchema),
  clips: z.array(clipSchema),
  media: z.array(mediaSchema),
  markers: z.array(z.object({ id: z.string(), time: z.number(), label: z.string() })),
  meta: z.record(z.unknown()).optional(),
});

export type ParsedProject = z.infer<typeof projectSchema>;

/** Parse + repair common AI/project mistakes: missing arrays, unknown keys are stripped. */
export function parseProject(value: unknown): Project {
  return projectSchema.parse(value) as Project;
}

/** Safe parse that returns readable issues instead of throwing. */
export function safeParseProject(value: unknown):
  | { ok: true; project: Project }
  | { ok: false; issues: string[] } {
  const res = projectSchema.safeParse(value);
  if (res.success) return { ok: true, project: res.data as Project };
  return {
    ok: false,
    issues: res.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

// ---- edit plans -----------------------------------------------------------

const transitionArg = transitionSchema.nullable();

const editOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add_clip'),
    trackId: z.string(),
    kind: z.enum(['video', 'image', 'audio', 'text', 'shape', 'caption', 'motion']),
    id: z.string().min(1).optional(),
    mediaId: z.string().optional(),
    start: z.number().nonnegative(),
    duration: z.number().positive(),
    in: z.number().nonnegative().optional(),
    speed: z.number().positive().optional(),
    text: textStyleSchema.partial().optional(),
    motion: motionSchema.partial().optional(),
    transitionIn: transitionArg.optional(),
    label: z.string().optional(),
  }),
  z.object({ op: z.literal('update_clip'), clipId: z.string(), props: z.record(z.unknown()) }),
  z.object({ op: z.literal('remove_clip'), clipId: z.string() }),
  z.object({ op: z.literal('move_clip'), clipId: z.string(), start: z.number(), trackId: z.string().optional() }),
  z.object({ op: z.literal('split_clip'), clipId: z.string(), at: z.number() }),
  z.object({
    op: z.literal('set_transition'),
    clipId: z.string(),
    edge: z.enum(['in', 'out']),
    transition: transitionArg,
  }),
  z.object({
    op: z.literal('add_motion'),
    templateId: z.string(),
    start: z.number(),
    duration: z.number().positive(),
    params: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
    trackId: z.string().optional(),
    sceneSpec: sceneSpecSchema.nullable().optional(),
    scriptModule: scriptModuleSchema.nullable().optional(),
    componentHtml: componentHtmlSchema.nullable().optional(),
    label: z.string().optional(),
  }),
  z.object({
    op: z.literal('add_captions'),
    cues: z.array(captionCueSchema),
    style: captionStyleSchema.partial().optional(),
  }),
  z.object({ op: z.literal('set_audio'), clipId: z.string(), volume: z.number().optional(), muted: z.boolean().optional() }),
  z.object({ op: z.literal('apply_style'), styleId: z.string(), options: z.record(z.unknown()).optional() }),
  z.object({ op: z.literal('add_track'), kind: z.enum(['video', 'overlay', 'audio', 'caption', 'text']), name: z.string().optional() }),
  z.object({
    op: z.literal('set_project_settings'),
    settings: z.object({
      width: z.number().positive().optional(),
      height: z.number().positive().optional(),
      fps: z.number().positive().optional(),
      sampleRate: z.number().positive().optional(),
      background: z.string().optional(),
    }),
  }),
  z.object({
    op: z.literal('apply_grade'),
    clipId: z.string(),
    grade: gradeSchema,
    merge: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('add_effect'),
    clipId: z.string(),
    effectId: effectInstanceSchema.shape.effectId,
    amount: z.number().min(0).max(1).optional(),
    params: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
  }),
  z.object({
    op: z.literal('remove_effect'),
    clipId: z.string(),
    effectId: effectInstanceSchema.shape.effectId,
  }),
  z.object({ op: z.literal('set_mask'), clipId: z.string(), mask: maskSchema.nullable() }),
  z.object({ op: z.literal('set_chroma'), clipId: z.string(), chroma: chromaSchema.nullable() }),
  z.object({ op: z.literal('set_blend'), clipId: z.string(), blend: blendSchema }),
  z.object({ op: z.literal('set_speed_ramp'), clipId: z.string(), points: speedRampSchema.shape.points.nullable() }),
  z.object({
    op: z.literal('add_title'),
    titleId: z.string(),
    start: z.number().nonnegative(),
    duration: z.number().positive(),
    text: z.string().optional(),
    trackId: z.string().optional(),
  }),
  z.object({
    op: z.literal('add_shape'),
    shape: shapeStyleSchema.partial(),
    start: z.number().nonnegative(),
    duration: z.number().positive(),
    trackId: z.string().optional(),
    transform: transformSchema.partial().optional(),
    label: z.string().optional(),
  }),
  z.object({
    op: z.literal('split_screen'),
    layoutId: z.string(),
    clipIds: z.array(z.string()).min(1).max(6),
    start: z.number().nonnegative().optional(),
    duration: z.number().positive().optional(),
  }),
  z.object({ op: z.literal('set_track_audio'), trackId: z.string(), audio: trackAudioSchema }),
  z.object({
    op: z.literal('apply_vibe'),
    vibeId: z.string(),
    options: z
      .object({
        intensity: z.number().min(0).max(1).optional(),
        targetDurationSec: z.number().positive().optional(),
        musicClipId: z.string().optional(),
        applyTo: z.enum(['all', 'selection']).optional(),
        keepTitles: z.boolean().optional(),
      })
      .optional(),
  }),
]);

export const editPlanSchema = z.object({
  planVersion: z.literal(1),
  summary: z.string(),
  questions: z.array(z.string()).optional(),
  warnings: z.array(z.string()).optional(),
  ops: z.array(editOpSchema).max(200),
});

export function parseEditPlan(value: unknown):
  | { ok: true; plan: EditPlan }
  | { ok: false; issues: string[] } {
  const res = editPlanSchema.safeParse(value);
  if (res.success) return { ok: true, plan: res.data as EditPlan };
  return {
    ok: false,
    issues: res.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

/**
 * Validate ONE edit op.
 *
 * External agents (MCP clients, the conversational agent) address operations one
 * at a time, so they need the same guarantee `parseEditPlan` gives a whole plan:
 * an untrusted object either becomes a typed `EditOp` or reports exactly why not.
 */
export function parseEditOp(value: unknown):
  | { ok: true; op: EditOp }
  | { ok: false; issues: string[] } {
  const res = editOpSchema.safeParse(value);
  if (res.success) return { ok: true, op: res.data as EditOp };
  return {
    ok: false,
    issues: res.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

/** Extract the first JSON object from a possibly-chatty model response. */
export function extractJsonObject(text: string): unknown | null {
  const cleaned = text
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    /* fall through */
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}
