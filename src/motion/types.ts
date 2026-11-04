/**
 * Motion graphics contract: template library, MotionSpec validation, drawing.
 * Owned by motion-graphics (src/motion). The compositor calls MotionDrawer.
 */
import type { EaseName, MotionInstance } from '../core/types';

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
   */
  draw(
    ctx: CanvasRenderingContext2D,
    instance: MotionInstance,
    localTime: number,
    duration: number,
    size: MotionSize,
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

export type { EaseName, MotionInstance };
