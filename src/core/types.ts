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
  | 'fontSize';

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

export type TransitionType = 'cut' | 'fade' | 'dip' | 'wipe-left' | 'wipe-right' | 'slide-up' | 'zoom-in';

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

export type CaptionPresetId = 'clean' | 'bold' | 'boxed' | 'karaoke' | 'minimal';

export interface CaptionStyle {
  preset: CaptionPresetId;
  fontSize: number;
  color: string;
  background: string | null;
  highlightColor: string | null;
  positionY: number; // 0 = top, 1 = bottom
  uppercase: boolean;
}

export interface MotionInstance {
  templateId: string;
  params: Record<string, string | number | boolean>;
  in: EaseName;
  out: EaseName;
  /** template-specific style overrides */
  style?: Record<string, string | number | boolean>;
}

export type ClipKind = 'video' | 'image' | 'audio' | 'text' | 'shape' | 'caption' | 'motion';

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

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  /** row height in px at zoom 1 */
  height: number;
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
  | SetProjectSettingsOp;

export interface EditPlan {
  planVersion: 1;
  summary: string;
  questions?: string[];
  warnings?: string[];
  ops: EditOp[];
}
