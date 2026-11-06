/**
 * Public motion-graphics API.
 *
 * UI should import from '@/motion' (or '@/motion/registry' for the hot path).
 * AI layer: registry + catalog + validate are the three modules you need.
 */
export type {
  EaseName,
  MotionCategory,
  MotionParam,
  MotionRegistry,
  MotionSize,
  MotionTemplate,
  MotionTemplateSummary,
  MotionValidationIssue,
} from './types';
export type { MotionInstance } from '../core/types';

export * from './anim';
export * from './values';
export * from './registry';
export * from './drawer';
export * from './validate';
export * from './catalog';
export * from './thumbnails';
