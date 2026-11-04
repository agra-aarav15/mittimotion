/**
 * Renderer barrel.
 *
 * The compositor is DOM-free: it only ever touches the CanvasRenderingContext2D
 * passed to `render` plus the injected FrameSource / MotionDrawer. Unit tests
 * and the export pipeline can therefore run without a browser document.
 */
export {
  CanvasFrameRenderer,
  createFrameRenderer,
  defaultFrameRenderer,
  renderFrame,
} from './compositor';
export { clipGeometry, coverScale, mediaSizeForClip, projectScale, getSourceSize, pointInClipGeometry, geometryBounds } from './geometry';
export type { ClipGeometry, Rect } from './geometry';
export { drawSafeZones } from './guides';
export { drawTextClip, buildTextLayout, buildFont } from './text';
export type { TextLayout, TextLayoutLine } from './text';
export { drawCaptionClip, layoutCaptionCue, captionBounds } from './captions';
export type { CaptionLayout } from './captions';
export { colorFilterFor, fadeFactorFor } from './color';
