/**
 * Catalog shapes shared by the library tabs (titles, transitions, effects,
 * elements, looks, layouts, vibes).
 *
 * These are DATA contracts only: `src/core/catalog/*.ts` holds the entries.
 * Everything here must stay JSON-serialisable so a vibe or a layout can be
 * described by a model and applied by the store.
 */
import type {
  CaptionPresetId,
  EaseName,
  EffectId,
  Grade,
  ShapeStyle,
  ShapeKind,
  TextStyle,
  TransitionType,
} from '../types';

export type CatalogFamily =
  | 'basic'
  | 'motion'
  | 'light'
  | 'glitch'
  | 'shape'
  | 'blur'
  | 'texture'
  | 'distort'
  | 'stylize'
  | 'cinematic'
  | 'film'
  | 'vintage'
  | 'clean'
  | 'bold';

/** A colour look: a named, reusable set of grade values. */
export interface LookDef {
  id: string;
  name: string;
  family: CatalogFamily;
  /** one-line description of what it does to the image */
  note: string;
  grade: Partial<Grade>;
}

export interface TransitionDef {
  id: TransitionType;
  name: string;
  family: CatalogFamily;
  /** recommended duration in seconds when applied by a click */
  duration: number;
  /** short human hint, e.g. "left to right" */
  hint?: string;
}

export interface EffectParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  unit?: string;
}

export interface EffectDef {
  id: EffectId;
  name: string;
  family: CatalogFamily;
  note: string;
  defaultAmount: number;
  params: EffectParamDef[];
}

export interface TitleAnimation {
  in: EaseName;
  out: EaseName;
  /** optional motion template id that carries the visual */
  motionId?: string;
}

export interface TitleDef {
  id: string;
  name: string;
  family: 'opener' | 'lower-third' | 'caption' | 'credit' | 'callout';
  note: string;
  /** sample copy shown in the browser and used when inserted */
  sampleText: string;
  defaultDuration: number;
  textStyle: Partial<TextStyle>;
  animation: TitleAnimation;
}

export interface ElementDef {
  id: string;
  name: string;
  family: 'shape' | 'sticker' | 'frame' | 'social' | 'callout';
  note: string;
  shape: Partial<ShapeStyle> & { kind: ShapeKind };
  defaultDuration: number;
}

export interface LayoutSlot {
  /** normalised rect in output space */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutDef {
  id: string;
  name: string;
  family: 'split' | 'pip' | 'grid';
  slots: number;
  note: string;
  rects: LayoutSlot[];
  /** gap between slots, normalised */
  gap: number;
}

export interface VibeEffect {
  effectId: EffectId;
  amount: number;
}

export interface VibeDef {
  id: string;
  name: string;
  tagline: string;
  /** words the matcher uses when a user types a free-text vibe */
  keywords: string[];
  grade: Partial<Grade>;
  look?: string;
  transition: { type: TransitionType; duration: number };
  titleId?: string;
  captionPreset?: CaptionPresetId;
  effects: VibeEffect[];
  pacing: {
    /** seconds, shortest and longest cut */
    cutMin: number;
    cutMax: number;
    /** lock cuts to the music's detected beats when music is present */
    beatSync: boolean;
  };
}

/** Result of matching a free-text vibe against the catalog. */
export interface VibeMatch {
  vibe: VibeDef;
  score: number;
  reason: string;
}