/**
 * Motion graphics contract: template library, MotionSpec validation, drawing.
 * Owned by motion-graphics (src/motion). The compositor calls MotionDrawer.
 */
import type { EaseName, MotionInstance } from '../core/types';
import type { MotionWord } from '../core/renderer';

export type MotionCategory =
  | 'title'
  | 'lower-third'
  | 'caption'
  | 'callout'
  | 'overlay'
  | 'end-card'
  | 'data'
  | 'transition';

export interface MotionParam {
  key: string;
  label: string;
  type: 'text' | 'number' | 'color' | 'select' | 'boolean';
  default: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
}

export interface MotionSize {
  width: number;
  height: number;
}

export interface MotionTemplate {
  id: string;
  name: string;
  category: MotionCategory;
  description: string;
  defaultDuration: number;
  minDuration: number;
  maxDuration: number;
  params: MotionParam[];
  /**
   * Draw one frame. Must be pure: same (instance, localTime, size) = same pixels.
   * `localTime` is seconds from the start of the motion graphic.
   *
   * `media` is the decoded source frame the template may place (the split-screen
   * card does). It is optional: when it is absent the template draws its own
   * design instead, so every existing caller keeps compiling and drawing.
   * Only the source frame is passed, not its grade or transform — those belong
   * to the media clip, not to the graphic that borrows its pixels.
   */
  draw(
    ctx: CanvasRenderingContext2D,
    instance: MotionInstance,
    localTime: number,
    duration: number,
    size: MotionSize,
    media?: CanvasImageSource | null,
    /** transcript word timings for word-anchored cues; optional */
    words?: readonly MotionWord[],
  ): void;
}

export interface MotionRegistry {
  list(): MotionTemplate[];
  get(id: string): MotionTemplate | undefined;
  has(id: string): boolean;
}

export interface MotionValidationIssue {
  path: string;
  message: string;
}

export interface MotionTemplateSummary {
  id: string;
  name: string;
  category: MotionCategory;
  description: string;
  params: MotionParam[];
  defaultDuration: number;
}

export type {
  EaseName,
  MotionCameraKey,
  MotionCameraTrack,
  MotionInstance,
  MotionParamSchema,
  MotionParamType,
  MotionSceneEnter,
  MotionSceneEnterType,
  MotionSceneExit,
  MotionSceneExitType,
  MotionSceneLayer,
  MotionSceneLayerKind,
  MotionSceneSpec,
  MotionSceneTheme,
  MotionScriptFile,
  MotionScriptFileRole,
  MotionScriptModule,
  MotionScriptScene,
} from '../core/types';

/** Template ids of the two programmatic engines (Mode 1 DSL, Mode 2 code). */
export { CUSTOM_SCENE_TEMPLATE_ID, CUSTOM_SCRIPT_TEMPLATE_ID } from '../core/types';
