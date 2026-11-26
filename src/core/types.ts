/**
 * MittiMotion v2 core data model.
 *
 * This file is a CONTRACT between subsystems. The Lead owns it until M2;
 * after that editor-core owns it. Change it only by agreement, and keep
 * src/core/schema.ts in sync (parity test lives in tests/).
 */

export type TrackKind = 'video' | 'overlay' | 'audio' | 'caption' | 'text';

export type EaseName = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'spring' | 'hold';

export interface Keyframe {
  /** time relative to clip start, seconds */
  t: number;
  v: number;
  ease?: EaseName;
}

export type AnimatableProp =
  | 'x'
  | 'y'
  | 'scale'
  | 'rotation'
  | 'opacity'
  | 'volume'
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'fontSize'
  /* full grade props are animatable too, so a look can be keyframed */
  | 'exposure'
  | 'vibrance'
  | 'temperature'
  | 'tint'
  | 'highlights'
  | 'shadows'
  /* time remap: a speed ramp is a keyframe list on this prop */
  | 'speed';

export interface Transform {
  /** pixels offset from centre, output-space units */
  x: number;
  y: number;
  /** 1 = fit content */
  scale: number;
  /** degrees */
  rotation: number;
}

export interface ColorAdjust {
  brightness: number; // 1 = neutral
  contrast: number; // 1 = neutral
  saturation: number; // 1 = neutral
}

/** One channel triple: lift / gamma / gain. 1 = neutral, 0..2 usable. */
export interface RgbTriple {
  r: number;
  g: number;
  b: number;
}

/**
 * Full colour grade (Filmora-class: basic + wheels + HSL + looks).
 * Every field is neutral by default, so `DEFAULT_GRADE` changes nothing.
 */
export interface Grade {
  exposure: number; // -1..1
  contrast: number; // 1 = neutral
  saturation: number; // 1 = neutral
  vibrance: number; // 1 = neutral
  temperature: number; // -1 (cool) .. 1 (warm)
  tint: number; // -1 (green) .. 1 (magenta)
  highlights: number; // -1..1
  shadows: number; // -1..1
  whites: number; // -1..1
  blacks: number; // -1..1
  /** 3-way colour wheels */
  lift: RgbTriple;
  gamma: RgbTriple;
  gain: RgbTriple;
  /** -180..180 degrees, global hue rotation */
  hue: number;
  /** 0..1 film effects */
  vignette: number;
  grain: number;
  fade: number;
  sharpen: number;
  /** look id from the look catalog, applied under the manual values */
  look?: string;
  /** built-in or imported .cube LUT id */
  lutId?: string;
  /** 0..1 LUT mix intensity */
  lutAmount?: number;
}

/** Filter / effect instances stacked on a clip, rendered in order. */
export type EffectId =
  | 'blur'
  | 'sharpen'
  | 'glow'
  | 'bloom'
  | 'halation'
  | 'grain'
  | 'vhs'
  | 'chroma-split'
  | 'light-leak'
  | 'glitch'
  | 'mirror'
  | 'kaleidoscope'
  | 'fisheye'
  | 'directional-blur'
  | 'pixelate'
  | 'halftone'
  | 'scanlines'
  | 'duotone'
  | 'vignette'
  | 'zoom-blur'
  | 'film-burn'
  | 'flicker';

export interface EffectInstance {
  /** instance id, unique inside a clip */
  id: string;
  effectId: EffectId;
  enabled: boolean;
  /** 0..1 strength for every effect; params refine it */
  amount: number;
  params?: Record<string, number | string | boolean>;
}

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'lighten'
  | 'darken'
  | 'color-dodge'
  | 'soft-light'
  | 'hard-light'
  | 'difference'
  | 'exclusion'
  | 'add';

export type MaskShape = 'rect' | 'ellipse' | 'triangle' | 'linear' | 'star';

/** Geometry mask. Values are normalised to the output frame (0..1). */
export interface Mask {
  shape: MaskShape;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0..1 soft edge */
  feather: number;
  /** 0..1 corner rounding, rect only */
  roundness: number;
  /** degrees, rotates the mask around its centre */
  rotation: number;
  /** degrees, linear masks only: 0 = left to right */
  angle: number;
  invert: boolean;
}

export type ChromaKeyColor = 'green' | 'blue' | 'custom';

/** Green/blue screen removal. Thresholds are 0..1. */
export interface ChromaKey {
  enabled: boolean;
  color: ChromaKeyColor;
  /** custom key colour when color === 'custom' */
  custom: string;
  tolerance: number;
  softness: number;
  spill: number;
  /** how much of the keyed edge to choke, 0..1 */
  choke: number;
}

/** One point of a speed ramp. `t` is relative to the clip start, `v` is rate. */
export interface SpeedPoint {
  t: number;
  v: number;
  ease?: EaseName;
}

export interface SpeedRamp {
  points: SpeedPoint[];
}

export type TransitionType =
  | 'cut'
  | 'fade'
  | 'dip'
  | 'dip-white'
  | 'dissolve'
  | 'blur-dissolve'
  | 'wipe-left'
  | 'wipe-right'
  | 'wipe-up'
  | 'wipe-down'
  | 'slide-up'
  | 'slide-down'
  | 'slide-left'
  | 'slide-right'
  | 'push-left'
  | 'push-right'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-punch'
  | 'spin'
  | 'circle-open'
  | 'circle-close'
  | 'split-open'
  | 'page-turn'
  | 'whip-pan-left'
  | 'whip-pan-right'
  | 'flash'
  | 'glitch'
  | 'light-leak'
  | 'film-burn';

export interface Transition {
  type: TransitionType;
  /** seconds */
  duration: number;
}

export interface TextStyle {
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  align: 'left' | 'center' | 'right';
  color: string;
  lineHeight: number;
  letterSpacing: number;
  background: string | null;
  padding: number;
  shadow: boolean;
  uppercase: boolean;
}

export interface CaptionWord {
  start: number;
  end: number;
  text: string;
}

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
  words?: CaptionWord[];
}

export type CaptionPresetId = 'clean' | 'bold' | 'boxed' | 'karaoke' | 'minimal' | 'hormozi' | 'bounce';

export interface CaptionStyle {
  preset: CaptionPresetId;
  fontSize: number;
  color: string;
  background: string | null;
  highlightColor: string | null;
  positionY: number; // 0 = top, 1 = bottom
  uppercase: boolean;
}

// ---------------------------------------------------------------------------
// Programmatic motion studio: Mode 1 declarative Scene Graph DSL and
// Mode 2 multi-file Code-Script SDK. Both render through the same
// MotionDrawer -> Compositor path so preview and export are pixel-identical.
// ---------------------------------------------------------------------------

/** Template id of the declarative JSON scene graph engine (Mode 1). */
export const CUSTOM_SCENE_TEMPLATE_ID = 'custom-scene-dsl';
/** Template id of the multi-file JavaScript code-script engine (Mode 2). */
export const CUSTOM_SCRIPT_TEMPLATE_ID = 'custom-code-script';
/** Template id of deterministic SVG/HTML component capture (Mode 3). */
export const CUSTOM_COMPONENT_TEMPLATE_ID = 'custom-component-svg';

export interface MotionComponentHtml {
  version: 1;
  title: string;
  html: string;
  css?: string;
  width?: number;
  height?: number;
  paramSchema?: MotionParamSchema[];
}

export type MotionParamType = 'text' | 'number' | 'color' | 'boolean' | 'select';

/** One editor-exposed parameter of a generated scene or script module. */
export interface MotionParamSchema {
  key: string;
  label: string;
  type: MotionParamType;
  default: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

/** A keyframed camera / animatable channel sample. */
export interface MotionCameraKey {
  t: number;
  v: number;
  ease?: EaseName;
}

/**
 * Camera rig of a scene. Every channel is optional; a missing channel keeps the
 * neutral value (zoom 1, x 0, y 0, rotation 0).
 */
export interface MotionCameraTrack {
  zoom?: MotionCameraKey[];
  x?: MotionCameraKey[];
  y?: MotionCameraKey[];
  rotation?: MotionCameraKey[];
  /** Damped additive shake, active between `start` and `end` seconds. */
  shake?: { intensity: number; frequency?: number; start?: number; end?: number };
}

/** Every layer kind the Mode 1 renderer understands. */
export type MotionSceneLayerKind =
  | 'background'
  | 'gridBackground'
  | 'particleField'
  | 'kineticText'
  | 'bentoCard'
  | 'codeBlock'
  | 'terminalWindow'
  | 'barChart'
  | 'lineChart'
  | 'counter'
  | 'badge'
  | 'vectorShape'
  | 'arrowCallout'
  | 'deviceMockup'
  | 'cursorClick';

export type MotionSceneEnterType =
  | 'springPop'
  | 'slideUp'
  | 'slideDown'
  | 'slideLeft'
  | 'slideRight'
  | 'wipe'
  | 'typewriter'
  | 'blurIn'
  | 'fade';

export type MotionSceneExitType = 'fade' | 'slideDown' | 'slideUp' | 'scaleOut';

export interface MotionSceneEnter {
  type: MotionSceneEnterType;
  duration?: number;
  delay?: number;
  stagger?: number;
  stiffness?: number;
  damping?: number;
  mass?: number;
}

export interface MotionSceneExit {
  type: MotionSceneExitType;
  duration?: number;
}

/**
 * One animated layer. Geometry is in the scene's design space: `x`/`y` are
 * normalized offsets from the centre of the frame and `width`/`height` are
 * normalized fractions of the frame, so a spec is resolution independent.
 */
export interface MotionSceneLayer {
  id: string;
  kind: MotionSceneLayerKind;
  /** Seconds relative to the start of the scene. */
  start: number;
  /** Seconds. */
  duration: number;
  x?: number;
  y?: number;
  /** normalized 0..1 of frame width */
  width?: number;
  /** normalized 0..1 of frame height */
  height?: number;
  scale?: number;
  /** degrees */
  rotation?: number;
  opacity?: number;
  enter?: MotionSceneEnter;
  exit?: MotionSceneExit;
  /** Kind-specific props, validated per kind with safe fallbacks. */
  props: Record<string, unknown>;
}

/** Art direction shared by every scene of a reel. */
export interface MotionSceneTheme {
  bgPrimary: string;
  bgSecondary: string;
  surface: string;
  border: string;
  textPrimary: string;
  textMuted: string;
  accent: string;
  accentBright: string;
  fontDisplay?: string;
  fontBody?: string;
  fontMono?: string;
}

/** Mode 1 payload: a complete, declarative, validated scene graph. */
export interface MotionSceneSpec {
  version: 1;
  title: string;
  theme: MotionSceneTheme;
  camera?: MotionCameraTrack;
  layers: MotionSceneLayer[];
  paramSchema?: MotionParamSchema[];
}

export type MotionScriptFileRole = 'theme' | 'helpers' | 'scene' | 'entry';

/** One source file of a Mode 2 module. */
export interface MotionScriptFile {
  /** e.g. 'theme.js', 'helpers.js', 'scenes/scene1.js', 'masterComposition.js' */
  path: string;
  role: MotionScriptFileRole;
  code: string;
}

/** Beat metadata used for timeline markers / scene splitting. */
export interface MotionScriptScene {
  id: string;
  title: string;
  start: number;
  duration: number;
}

/** Mode 2 payload: a coordinated multi-file JavaScript module. */
export interface MotionScriptModule {
  version: 1;
  title: string;
  /** Path of the entry file, e.g. 'masterComposition.js'. */
  entry: string;
  files: MotionScriptFile[];
  paramSchema?: MotionParamSchema[];
  scenes?: MotionScriptScene[];
}

export interface MotionInstance {
  templateId: string;
  params: Record<string, string | number | boolean>;
  in: EaseName;
  out: EaseName;
  /** template-specific style overrides */
  style?: Record<string, string | number | boolean>;
  /** Mode 1 payload (templateId 'custom-scene-dsl'). */
  sceneSpec?: MotionSceneSpec;
  /** Mode 2 payload (templateId 'custom-code-script'). */
  scriptModule?: MotionScriptModule;
  /** Mode 3 payload (templateId 'custom-component-svg'). */
  componentHtml?: MotionComponentHtml;
}

export type ClipKind = 'video' | 'image' | 'audio' | 'text' | 'shape' | 'caption' | 'motion';

/** Vector elements: shapes, stickers, bars, frames, callouts. */
export type ShapeKind =
  | 'rect'
  | 'ellipse'
  | 'triangle'
  | 'star'
  | 'ring'
  | 'line'
  | 'arrow'
  | 'frame'
  | 'highlight'
  | 'progress'
  | 'speech-bubble'
  | 'grid'
  | 'backdrop'
  | 'icon';

export interface ShapeStyle {
  kind: ShapeKind;
  fill: string;
  stroke: string | null;
  strokeWidth: number;
  /** 0..1 corner rounding for rect/frame */
  radius: number;
  /** 0..1 for progress bars */
  progress: number;
  /** seconds of wipe-draw on entrance */
  drawOn: number;
  /** icon registry name when kind === 'icon' */
  icon?: string;
}

export interface Clip {
  id: string;
  trackId: string;
  kind: ClipKind;
  /** source media, required for video/image/audio */
  mediaId?: string;
  /** timeline position, seconds */
  start: number;
  /** timeline duration, seconds */
  duration: number;
  /** source in-point, seconds */
  in: number;
  /** playback rate (1 = normal) */
  speed: number;
  transform: Transform;
  opacity: number;
  /** 0..1 for audio clips */
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
  color?: ColorAdjust;
  /** full grade; missing fields fall back to DEFAULT_GRADE */
  grade?: Partial<Grade>;
  /** filter/effect stack, applied in order */
  effects?: EffectInstance[];
  /** 0..1 geometry mask, cropped to the shape */
  mask?: Mask | null;
  /** green/blue screen key */
  chroma?: ChromaKey | null;
  /** how this clip composites onto the layers under it */
  blend?: BlendMode;
  /** time remap curve; when set it wins over `speed` */
  speedRamp?: SpeedRamp | null;
  /** shape/sticker styling for kind === 'shape' */
  shape?: ShapeStyle;
  transitionIn?: Transition | null;
  transitionOut?: Transition | null;
  /** text clips */
  text?: TextStyle;
  /** caption clips: cue list in timeline time */
  caption?: { cues: CaptionCue[]; style: CaptionStyle };
  /** motion graphic clips (and optional motion on text clips) */
  motion?: MotionInstance;
  /** keyframed properties; values are relative to clip start */
  keyframes?: Partial<Record<AnimatableProp, Keyframe[]>>;
  label?: string;
}

/** Per-track mixer settings (audio tracks and any track carrying audio). */
export interface TrackAudio {
  volume: number; // 0..2
  pan: number; // -1..1
  /** automatically duck under speech/voiceover */
  duck: boolean;
  duckAmount: number; // 0..1
  duckRelease: number; // seconds
  eqLow: number; // -1..1
  eqMid: number; // -1..1
  eqHigh: number; // -1..1
  denoise: number; // 0..1
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  /** row height in px at zoom 1 */
  height: number;
  /** missing fields fall back to DEFAULT_TRACK_AUDIO */
  audio?: Partial<TrackAudio>;
}

export type MediaKind = 'video' | 'audio' | 'image';

export interface MediaAsset {
  id: string;
  kind: MediaKind;
  name: string;
  fileName: string;
  /** desktop absolute path (reference, not a copy) */
  path?: string;
  /** session-only object URL (web/dev) */
  url?: string;
  /** android app-storage key */
  assetKey?: string;
  duration: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio?: boolean;
  sampleRate?: number;
  channels?: number;
  /** normalised waveform peaks (0..1), ~2000 buckets */
  peaks?: number[];
  thumbnailDataUrl?: string;
  importedAt: number;
}

export interface Marker {
  id: string;
  time: number;
  label: string;
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
  sampleRate: number;
  background: string;
}

export interface Project {
  schemaVersion: 2;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  settings: ProjectSettings;
  tracks: Track[];
  clips: Clip[];
  media: MediaAsset[];
  markers: Marker[];
  meta?: Record<string, unknown>;
}

export const DEFAULT_SETTINGS: ProjectSettings = {
  width: 1080,
  height: 1920,
  fps: 30,
  sampleRate: 48000,
  background: '#000000',
};

export const DEFAULT_FONT_FAMILY =
  "'Bricolage Grotesque Variable', 'Bricolage Grotesque', system-ui, sans-serif";

export const DEFAULT_TEXT_STYLE: TextStyle = {
  text: 'Text',
  fontFamily: DEFAULT_FONT_FAMILY,
  fontSize: 96,
  fontWeight: 600,
  align: 'center',
  color: '#f2f0ea',
  lineHeight: 1.08,
  letterSpacing: -1,
  background: null,
  padding: 12,
  shadow: false,
  uppercase: false,
};

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  preset: 'clean',
  fontSize: 64,
  color: '#f2f0ea',
  background: null,
  highlightColor: null,
  positionY: 0.86,
  uppercase: false,
};

export const DEFAULT_TRACKS: Track[] = [
  { id: 'caption', kind: 'caption', name: 'Captions', muted: false, hidden: false, locked: false, height: 44 },
  { id: 'overlay', kind: 'overlay', name: 'Overlay', muted: false, hidden: false, locked: false, height: 56 },
  { id: 'video', kind: 'video', name: 'Video', muted: false, hidden: false, locked: false, height: 72 },
  { id: 'audio', kind: 'audio', name: 'Audio', muted: false, hidden: false, locked: false, height: 56 },
];

export const DEFAULT_GRADE: Grade = {
  exposure: 0,
  contrast: 1,
  saturation: 1,
  vibrance: 1,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  lift: { r: 1, g: 1, b: 1 },
  gamma: { r: 1, g: 1, b: 1 },
  gain: { r: 1, g: 1, b: 1 },
  hue: 0,
  vignette: 0,
  grain: 0,
  fade: 0,
  sharpen: 0,
};

export const DEFAULT_TRACK_AUDIO: TrackAudio = {
  volume: 1,
  pan: 0,
  duck: false,
  duckAmount: 0.7,
  duckRelease: 0.4,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  denoise: 0,
};

/** Merge a partial clip grade onto the neutral grade. */
export function resolveGrade(partial?: Partial<Grade> | null): Grade {
  if (!partial) return DEFAULT_GRADE;
  return {
    ...DEFAULT_GRADE,
    ...partial,
    lift: { ...DEFAULT_GRADE.lift, ...(partial.lift ?? {}) },
    gamma: { ...DEFAULT_GRADE.gamma, ...(partial.gamma ?? {}) },
    gain: { ...DEFAULT_GRADE.gain, ...(partial.gain ?? {}) },
  };
}

/** Merge a partial track mixer onto the neutral mixer. */
export function resolveTrackAudio(partial?: Partial<TrackAudio> | null): TrackAudio {
  if (!partial) return DEFAULT_TRACK_AUDIO;
  return { ...DEFAULT_TRACK_AUDIO, ...partial };
}

export const DEFAULT_SHAPE: ShapeStyle = {
  kind: 'rect',
  fill: '#e07a4f',
  stroke: null,
  strokeWidth: 0,
  radius: 0.12,
  progress: 1,
  drawOn: 0.3,
};

export const DEFAULT_CLIP: Omit<Clip, 'id' | 'trackId' | 'kind'> = {
  start: 0,
  duration: 3,
  in: 0,
  speed: 1,
  transform: { x: 0, y: 0, scale: 1, rotation: 0 },
  opacity: 1,
  volume: 1,
  muted: false,
  fadeIn: 0,
  fadeOut: 0,
  color: undefined,
  transitionIn: null,
  transitionOut: null,
};

/** Aspect-ratio presets used by the import/brief and export screens. */
export const ASPECT_PRESETS = [
  { id: 'vertical', label: 'Vertical 9:16', width: 1080, height: 1920 },
  { id: 'landscape', label: 'Landscape 16:9', width: 1920, height: 1080 },
  { id: 'square', label: 'Square 1:1', width: 1080, height: 1080 },
  { id: 'portrait', label: 'Portrait 4:5', width: 1080, height: 1350 },
] as const;

// ---------------------------------------------------------------------------
// AI edit plan: the ONLY thing models are allowed to emit.
// The store applies it as one undoable transaction after validation.
// ---------------------------------------------------------------------------

export interface AddClipOp {
  op: 'add_clip';
  trackId: string;
  kind: ClipKind;
  /**
   * Optional caller-chosen id. Lets one plan add a clip and then address it with
   * update_clip/move_clip in the same batch (the master auto-editor relies on it).
   * Falls back to a generated id when omitted or already taken.
   */
  id?: string;
  mediaId?: string;
  start: number;
  duration: number;
  in?: number;
  speed?: number;
  text?: Partial<TextStyle>;
  motion?: Partial<MotionInstance>;
  transitionIn?: Transition | null;
  label?: string;
}

export interface UpdateClipOp {
  op: 'update_clip';
  clipId: string;
  props: Partial<Clip>;
}

export interface RemoveClipOp {
  op: 'remove_clip';
  clipId: string;
}

export interface MoveClipOp {
  op: 'move_clip';
  clipId: string;
  start: number;
  trackId?: string;
}

export interface SplitClipOp {
  op: 'split_clip';
  clipId: string;
  at: number;
}

export interface SetTransitionOp {
  op: 'set_transition';
  clipId: string;
  edge: 'in' | 'out';
  transition: Transition | null;
}

export interface AddMotionOp {
  op: 'add_motion';
  templateId: string;
  start: number;
  duration: number;
  params?: Record<string, string | number | boolean>;
  trackId?: string;
  /** Mode 1 declarative scene graph (templateId 'custom-scene-dsl'). */
  sceneSpec?: MotionSceneSpec;
  /** Mode 2 multi-file code module (templateId 'custom-code-script'). */
  scriptModule?: MotionScriptModule;
  /** Mode 3 HTML/SVG component payload (templateId 'custom-component-svg'). */
  componentHtml?: MotionComponentHtml;
  /** Optional clip label; falls back to the spec/module title, then templateId. */
  label?: string;
}

export interface AddCaptionsOp {
  op: 'add_captions';
  cues: CaptionCue[];
  style?: Partial<CaptionStyle>;
}

export interface SetAudioOp {
  op: 'set_audio';
  clipId: string;
  volume?: number;
  muted?: boolean;
}

export interface ApplyStyleOp {
  op: 'apply_style';
  styleId: string;
  options?: Record<string, unknown>;
}

export interface AddTrackOp {
  op: 'add_track';
  kind: TrackKind;
  name?: string;
}

export interface SetProjectSettingsOp {
  op: 'set_project_settings';
  settings: Partial<ProjectSettings>;
}

export interface ApplyGradeOp {
  op: 'apply_grade';
  clipId: string;
  grade: Partial<Grade>;
  /** merge onto the existing grade instead of replacing it */
  merge?: boolean;
}

export interface AddEffectOp {
  op: 'add_effect';
  clipId: string;
  effectId: EffectId;
  amount?: number;
  params?: Record<string, number | string | boolean>;
}

export interface RemoveEffectOp {
  op: 'remove_effect';
  clipId: string;
  effectId: EffectId;
}

export interface SetMaskOp {
  op: 'set_mask';
  clipId: string;
  mask: Mask | null;
}

export interface SetChromaOp {
  op: 'set_chroma';
  clipId: string;
  chroma: ChromaKey | null;
}

export interface SetBlendOp {
  op: 'set_blend';
  clipId: string;
  blend: BlendMode;
}

export interface SetSpeedRampOp {
  op: 'set_speed_ramp';
  clipId: string;
  points: SpeedPoint[] | null;
}

export interface AddTitleOp {
  op: 'add_title';
  titleId: string;
  start: number;
  duration: number;
  text?: string;
  trackId?: string;
}

export interface AddShapeOp {
  op: 'add_shape';
  shape: Partial<ShapeStyle>;
  start: number;
  duration: number;
  trackId?: string;
  transform?: Partial<Transform>;
  label?: string;
}

export interface SplitScreenOp {
  op: 'split_screen';
  layoutId: string;
  clipIds: string[];
  /** span the layout over this window; defaults to the selection's own span */
  start?: number;
  duration?: number;
}

export interface SetTrackAudioOp {
  op: 'set_track_audio';
  trackId: string;
  audio: Partial<TrackAudio>;
}

export interface ApplyVibeOp {
  op: 'apply_vibe';
  vibeId: string;
  options?: {
    intensity?: number;
    targetDurationSec?: number;
    /** audio clip to pace and duck against */
    musicClipId?: string;
    /** default: 'all' */
    applyTo?: 'all' | 'selection';
    keepTitles?: boolean;
  };
}

export type EditOp =
  | AddClipOp
  | UpdateClipOp
  | RemoveClipOp
  | MoveClipOp
  | SplitClipOp
  | SetTransitionOp
  | AddMotionOp
  | AddCaptionsOp
  | SetAudioOp
  | ApplyStyleOp
  | AddTrackOp
  | SetProjectSettingsOp
  | ApplyGradeOp
  | AddEffectOp
  | RemoveEffectOp
  | SetMaskOp
  | SetChromaOp
  | SetBlendOp
  | SetSpeedRampOp
  | AddTitleOp
  | AddShapeOp
  | SplitScreenOp
  | SetTrackAudioOp
  | ApplyVibeOp;

export interface EditPlan {
  planVersion: 1;
  summary: string;
  questions?: string[];
  warnings?: string[];
  ops: EditOp[];
}
