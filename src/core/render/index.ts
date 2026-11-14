/**
 * Renderer barrel.
 *
 * The compositor is DOM-free: it only ever touches the CanvasRenderingContext2D
 * passed to `render` plus the injected FrameSource / MotionDrawer. Unit tests
 * and the export pipeline can therefore run without a browser document.
 *
 * Offscreen layers (grading, effects, masks, chroma key, cross transitions) go
 * through `setScratchFactory`, so a host without a DOM (tests, headless export)
 * can still exercise the real pixel pipeline.
 */
export {
  CanvasFrameRenderer,
  createFrameRenderer,
  defaultFrameRenderer,
  renderFrame,
  blendCompositeOperation,
  effectiveGrade,
  legacyColorGrade,
} from './compositor';
export {
  clipGeometry,
  coverScale,
  mediaSizeForClip,
  projectScale,
  getSourceSize,
  pointInClipGeometry,
  geometryBounds,
} from './geometry';
export type { ClipGeometry, Rect } from './geometry';
export { drawSafeZones } from './guides';
export { drawTextClip, buildTextLayout, buildFont } from './text';
export type { TextLayout, TextLayoutLine } from './text';
export { drawCaptionClip, layoutCaptionCue, captionBounds } from './captions';
export type { CaptionLayout } from './captions';
export { colorFilterFor, fadeFactorFor } from './color';
export {
  applyGrade,
  applyBloom,
  applyGrain,
  applyLightLeak,
  applySharpen,
  applyVignette,
  buildGradeLut,
  clearGradeLutCache,
  createGradeFilter,
  gradeLutCacheSize,
  gradeLutFor,
  gradeSignature,
  isNeutralGrade,
} from './grade';
export type { ApplyGradeOptions, GradeLut } from './grade';
export {
  applyEffects,
  applyOneEffect,
  createSeededRandom,
  effectSeed,
  parseColor,
  SUPPORTED_EFFECT_IDS,
} from './effects';
export type { ApplyEffectsOptions, EffectContext } from './effects';
export { applyChromaKey, applyMask, chromaKeyColor, chromaKeyDistance, maskGeometry, maskShapePath } from './mask';
export type { ChromaKeyResult, MaskGeometry } from './mask';
export { clipSourceTime, buildSpeedRampTable, clearSpeedRampCache, integrateRate, rampSignature } from './speed';
export type { SpeedRampTable } from './speed';
export {
  acquireScratch,
  beginFrame,
  createImageData,
  createPixelBuffer,
  endFrame,
  filteredBlit,
  getScratchFactory,
  readPixels,
  releaseScratch,
  setScratchFactory,
  supportsScratchLayers,
  withScratch,
  writePixels,
} from './canvas';
export type { PixelBuffer, ScratchCanvas, ScratchContext, ScratchFactory } from './canvas';
