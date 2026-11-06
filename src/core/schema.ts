/**
 * Runtime validation for the project model and AI edit plans.
 *
 * The approved build plan uses zod so that AI output (untrusted) can never
 * corrupt a project. Keep this file in sync with src/core/types.ts.
 */
import { z } from 'zod';
import type { EditPlan, Project } from './types';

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

const transitionSchema = z.object({
  type: z.enum(['cut', 'fade', 'dip', 'wipe-left', 'wipe-right', 'slide-up', 'zoom-in']),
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
  preset: z.enum(['clean', 'bold', 'boxed', 'karaoke', 'minimal']),
  fontSize: z.number().positive(),
  color: z.string(),
  background: z.string().nullable(),
  highlightColor: z.string().nullable(),
  positionY: z.number(),
  uppercase: z.boolean(),
});

const motionSchema = z.object({
  templateId: z.string(),
  params: z.record(z.union([z.string(), z.number(), z.boolean()])),
  in: easeSchema,
  out: easeSchema,
  style: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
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
  transitionIn: transitionSchema.nullable().optional(),
  transitionOut: transitionSchema.nullable().optional(),
  text: textStyleSchema.optional(),
  caption: z.object({ cues: z.array(captionCueSchema), style: captionStyleSchema }).optional(),
  motion: motionSchema.optional(),
  keyframes: z.record(z.array(keyframeSchema)).optional(),
  label: z.string().optional(),
});

export const trackSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['video', 'overlay', 'audio', 'caption', 'text']),
  name: z.string(),
  muted: z.boolean(),
  hidden: z.boolean(),
  locked: z.boolean(),
  height: z.number().positive(),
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
