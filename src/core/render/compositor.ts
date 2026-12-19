/**
 * Deterministic Canvas2D compositor.
 *
 * `render(ctx, input)` is a pure function of the project and time: same input
 * means same pixels. It reads nothing from the DOM except the frames supplied
 * by the injected FrameSource, so preview (video elements) and export
 * (WebCodecs frames) share exactly this code path.
 *
 * Per-clip pipeline, in contract order:
 *
 *   source frame -> chroma key -> mask -> grade -> effects
 *     -> transform / opacity -> blend onto lower layers -> transitions
 *
 * Clips that need layer-local work (key, mask, grade, effects, a non-normal
 * blend mode or a transition) are composed on a pooled offscreen layer and then
 * blitted onto the output frame with the right `globalCompositeOperation`.
 * Simple clips still draw straight through, so the fast path stays a single
 * `drawImage`.
 *
 * Layer order is the timeline row order, bottom-to-top: video, overlay,
 * text/shape/motion, captions. Audio clips are not drawn.
 */
import { clipsAtTime, DEFAULT_TEXT_STYLE, trackById } from '../project';
import { resolveNumericProp } from '../keyframes';
import { resolveGrade } from '../types';
import {
  clipTransitionEffect,
  crossPartner,
  crossSampleTime,
  findCrossTransition,
  IDENTITY_EFFECT,
  type CrossTransition,
  type TransitionEffect,
} from '../transitions';
import type { FrameRenderer, FrameSize, MotionWord, RenderInput } from '../renderer';
import type { BlendMode, Clip, Grade, Project } from '../types';
import { clamp, clamp01 } from '../util';
import {
  acquireScratch,
  beginFrame,
  endFrame,
  readPixels,
  releaseScratch,
  supportsScratchLayers,
  type ScratchContext,
} from './canvas';
import { captionBounds, drawCaptionClip } from './captions';
import { fadeFactorFor } from './color';
import { applyEffects } from './effects';
import {
  applyGrade,
  createGradeFilter,
  gradeLutFor,
  gradeSignature,
  buildGradeLut,
  isNeutralGrade,
} from './grade';
import {
  clipGeometry,
  frameRect,
  geometryBounds,
  getSourceSize,
  projectScale,
  type Rect,
} from './geometry';
import { drawSafeZones } from './guides';
import { applyChromaKey, applyMask } from './mask';
import { clipSourceTime } from './speed';
import { drawTextClip } from './text';

const TRANSPARENT_THRESHOLD = 0.001;
/** Hard cap on nested offscreen layers so a pathological project cannot blow up. */
const MAX_LAYER_DEPTH = 6;

function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Map a contract blend mode onto a Canvas2D composite operation. */
export function blendCompositeOperation(blend: BlendMode | undefined): GlobalCompositeOperation {
  switch (blend) {
    case 'multiply':
      return 'multiply';
    case 'screen':
      return 'screen';
    case 'overlay':
      return 'overlay';
    case 'lighten':
      return 'lighten';
    case 'darken':
      return 'darken';
    case 'color-dodge':
      return 'color-dodge';
    case 'soft-light':
      return 'soft-light';
    case 'hard-light':
      return 'hard-light';
    case 'difference':
      return 'difference';
    case 'exclusion':
      return 'exclusion';
    case 'add':
      return 'lighter';
    case 'normal':
    default:
      return 'source-over';
  }
}

/** True when a clip field forces it onto its own offscreen layer. */
function needsLayer(clip: Clip): boolean {
  if (clip.chroma && clip.chroma.enabled !== false) return true;
  if (clip.mask) return true;
  if (clip.grade && !isNeutralGrade(resolveGrade(clip.grade))) return true;
  if (!clip.grade && clip.color && !isNeutralGrade(legacyColorGrade(clip))) return true;
  if (clip.effects && clip.effects.some((effect) => effect.enabled !== false && effect.amount > 0)) return true;
  if (clip.blend && clip.blend !== 'normal') return true;
  return false;
}

/**
 * Legacy per-clip `ColorAdjust` folded into a grade.
 *
 * `clip.color` predates the full `Grade`; when a clip has no `grade` its
 * brightness/contrast/saturation are treated as a grade so old projects keep
 * rendering (and so the fast `ctx.filter` path still has one source of truth).
 */
export function legacyColorGrade(clip: Clip): Grade {
  const color = clip.color;
  return resolveGrade(
    color
      ? {
          // `exposure` is stored as the neutral-1 multiplier offset, so the
          // legacy brightness survives the round trip through createGradeFilter.
          exposure: color.brightness - 1,
          contrast: color.contrast,
          saturation: color.saturation,
        }
      : undefined,
  );
}

/** Grade for a clip: the full grade when set, else the legacy colour adjust. */
export function effectiveGrade(clip: Clip): Grade {
  if (clip.grade) return resolveGrade(clip.grade);
  return legacyColorGrade(clip);
}

interface GraderState {
  disabled?: boolean;
}

export class CanvasFrameRenderer implements FrameRenderer {
  /** Clips visible at a time, bottom-to-top (contract method). */
  activeClips(project: Project, time: number): Clip[] {
    return clipsAtTime(project, time);
  }

  render(ctx: CanvasRenderingContext2D, input: RenderInput): void {
    const { project, time, size } = input;
    const width = size.width;
    const height = size.height;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    if (!Number.isFinite(time)) return;

    const host = ctx as unknown as ScratchContext;
    ctx.fillStyle = project.settings.background || '#000000';
    ctx.fillRect(0, 0, width, height);

    beginFrame(host);
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.filter = 'none';

      const drawn = new Set<string>();
      for (const clip of this.activeClips(project, time)) {
        if (drawn.has(clip.id)) continue;
        const track = trackById(project, clip.trackId);
        if (!track || track.hidden) continue;
        if (clip.kind === 'audio') continue;
        this.drawClip(ctx, clip, input, drawn, {});
      }

      if (input.showGuides) drawSafeZones(ctx, size);
    } finally {
      ctx.restore();
      endFrame(host);
    }
  }

  // -------------------------------------------------------------------------
  // one clip
  // -------------------------------------------------------------------------

  /** Draw one clip, using the cross-cut path when a transition is active. */
  private drawClip(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    input: RenderInput,
    drawn: Set<string>,
    state: GraderState,
  ): void {
    const { time, size } = input;
    const cross = findCrossTransition(input.project.clips, clip, time, size);
    if (cross && cross.left && cross.right) {
      const left = cross.left;
      const right = cross.right;
      drawn.add(left.id);
      drawn.add(right.id);
      this.drawCrossTransition(ctx, cross, input, state);
      return;
    }
    drawn.add(clip.id);
    const opacity = this.clipOpacity(clip, time);
    const effect = clipTransitionEffect(clip, time, size);
    if (opacity <= TRANSPARENT_THRESHOLD && effect.matteAlpha <= TRANSPARENT_THRESHOLD) return;
    this.renderSingleClip(ctx, clip, time, opacity, effect, input, state);
  }

  /** Opacity for a clip at a timeline time (transform keyframes + fades). */
  private clipOpacity(clip: Clip, time: number): number {
    const localTime = clamp(time - clip.start, 0, clip.duration);
    const fade = fadeFactorFor(clip, localTime);
    return clamp01(resolveNumericProp(clip, 'opacity', localTime, clip.opacity)) * fade;
  }

  /**
   * Draw a clip that has no cross-cut partner: its own content with the edge
   * transition character applied.
   */
  private renderSingleClip(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    time: number,
    opacity: number,
    effect: TransitionEffect,
    input: RenderInput,
    state: GraderState,
  ): void {
    const { size } = input;
    const host = ctx as unknown as ScratchContext;
    const localTime = clamp(time - clip.start, 0, clip.duration);
    const wanted = opacity * effect.alpha;
    if (wanted <= TRANSPARENT_THRESHOLD && effect.matteAlpha <= TRANSPARENT_THRESHOLD) return;

    ctx.save();
    try {
      if (effect.rect) {
        ctx.beginPath();
        ctx.rect(effect.rect.x, effect.rect.y, effect.rect.width, effect.rect.height);
        ctx.clip();
      }
      applyShapeClip(ctx, effect.clip, size);
      if (effect.scale !== 1 || effect.offsetX !== 0 || effect.offsetY !== 0) {
        const centreX = size.width / 2;
        const centreY = size.height / 2;
        ctx.translate(centreX + effect.offsetX, centreY + effect.offsetY);
        if (effect.rotate !== 0) ctx.rotate(degreesToRadians(effect.rotate));
        ctx.scale(effect.scale, effect.scale);
        ctx.translate(-centreX, -centreY);
      }
      ctx.globalAlpha = clamp01(wanted);

      // A blurred transition needs its own layer, because ctx.filter applies to
      // the content draw, not to the frame that is already there.
      const smear = panBlurAmount(clip, effect);
      const wantsLayer = needsLayer(clip) || effect.blur > 0.5 || smear > 0.5;
      let bounds: Rect | null = null;
      if (wantsLayer) {
        const layer = this.acquireLayer(host, input, state);
        if (layer) {
          try {
            this.drawContent(layer.ctx, clip, time, localTime, input, effect, state);
            if (smear > 0.5) applyPanBlur(layer.ctx, size, smear);
            else if (effect.blur > 0.5) applyBlurLayer(layer.ctx, size, effect.blur);
            ctx.filter = 'none';
            // Per-clip blend modes composite the finished layer onto what is
            // underneath it; the content itself is always drawn source-over.
            ctx.globalCompositeOperation = blendCompositeOperation(clip.blend);
            ctx.drawImage(layer.canvas, 0, 0, size.width, size.height);
          } finally {
            releaseScratch(host, layer);
          }
          bounds = this.clipBounds(clip, input, localTime);
        } else {
          bounds = this.drawContentDirect(ctx, clip, time, localTime, input, effect, state);
        }
      } else {
        bounds = this.drawContentDirect(ctx, clip, time, localTime, input, effect, state);
      }

      if (effect.overlay && effect.overlay.alpha > 0) {
        ctx.filter = 'none';
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = clamp01(effect.overlay.alpha);
        ctx.fillStyle = effect.overlay.color;
        ctx.fillRect(0, 0, size.width, size.height);
      }

      // 'dip' transitions paint the project background (or their own matte
      // colour) over the clip itself.
      if (effect.matteAlpha > TRANSPARENT_THRESHOLD) {
        const matte = bounds ?? frameRect(size);
        ctx.filter = 'none';
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = clamp01(effect.matteAlpha);
        ctx.fillStyle = effect.matteColor ?? (input.project.settings.background || '#000000');
        ctx.fillRect(matte.x, matte.y, matte.width, matte.height);
      }
    } finally {
      ctx.restore();
    }
  }

  /**
   * The clip's own content on its own layer: chroma key, mask, grade, effects,
   * then the media/text/... draw and its per-clip blend mode.
   */
  private drawContent(
    layer: CanvasRenderingContext2D,
    clip: Clip,
    time: number,
    localTime: number,
    input: RenderInput,
    effect: TransitionEffect,
    state: GraderState,
  ): void {
    const host = layer as unknown as ScratchContext;
    const { size } = input;
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'source-over';
    layer.filter = 'none';
    layer.clearRect(0, 0, size.width, size.height);

    this.drawContentDirect(layer, clip, time, localTime, input, effect, state);

    layer.save();
    try {
      layer.setTransform(1, 0, 0, 1, 0, 0);
      layer.globalAlpha = 1;
      layer.globalCompositeOperation = 'source-over';
      layer.filter = 'none';
      this.applyLocalStack(host, clip, localTime, input, state);
    } catch {
      // A failed post pass must never take the frame down: keep what we have.
    } finally {
      layer.restore();
    }
  }

  /** Draw the clip's raw content (source frame / text / shape / motion). */
  private drawContentDirect(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    time: number,
    localTime: number,
    input: RenderInput,
    effect: TransitionEffect,
    state: GraderState,
  ): Rect | null {
    const { project, size } = input;
    switch (clip.kind) {
      case 'video':
      case 'image':
        return this.drawMediaClip(ctx, clip, input, localTime, time, state);
      case 'text':
        return drawTextClip(ctx, clip, localTime, project, size);
      case 'caption':
        return captionBounds(drawCaptionClip(ctx, clip, time, project, size));
      case 'motion':
        return this.drawMotionClip(ctx, clip, input, localTime, time);
      case 'shape':
        return this.drawShapeClip(ctx, clip, project, size);
      case 'audio':
      default:
        return null;
    }
  }

  /** Post passes applied on the clip's own layer, in contract order. */
  private applyLocalStack(
    layer: ScratchContext,
    clip: Clip,
    localTime: number,
    input: RenderInput,
    state: GraderState,
  ): void {
    const { size } = input;
    if (clip.chroma && clip.chroma.enabled !== false) {
      applyChromaKey(layer, size.width, size.height, clip.chroma);
    }
    if (clip.mask) {
      applyMask(layer, size.width, size.height, clip.mask);
    }
    if (clip.grade || clip.color) {
      const grade = effectiveGrade(clip);
      if (!isNeutralGrade(grade)) {
        applyGrade(layer, size.width, size.height, grade, {
          seedKey: clip.id,
          timeSec: localTime,
          layerWidth: layer.canvas.width,
          layerHeight: layer.canvas.height,
        });
      }
    }
    if (clip.effects && clip.effects.length > 0) {
      applyEffects(layer, size.width, size.height, clip.effects, localTime, {
        seedKey: clip.id,
        layerWidth: layer.canvas.width,
        layerHeight: layer.canvas.height,
      });
    }
  }

  // -------------------------------------------------------------------------
  // across a cut
  // -------------------------------------------------------------------------

  /**
   * Render two adjacent clips as one blended frame.
   *
   * The outgoing panel is drawn first and the incoming panel on top: the
   * incoming character (alpha, wipe rect, slide offset, shape clip) decides
   * which part of the frame it covers, and the outgoing character decides where
   * the old clip survives. Nothing is cleared, so the transition composites over
   * the background and any lower tracks exactly like a single clip does.
   */
  private drawCrossTransition(
    ctx: CanvasRenderingContext2D,
    cross: CrossTransition,
    input: RenderInput,
    state: GraderState,
  ): void {
    const { project, time } = input;
    const background = project.settings.background || '#000000';
    const panels: Array<{ clip: Clip | null; effect: TransitionEffect; side: 'left' | 'right' }> = [
      { clip: cross.left, effect: cross.outgoing, side: 'left' },
      { clip: cross.right, effect: cross.incoming, side: 'right' },
    ];
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      for (const panel of panels) {
        if (!panel.clip) continue;
        const opacity = this.crossPanelAlpha(panel.clip, cross, panel.side, time);
        if (opacity <= TRANSPARENT_THRESHOLD) continue;
        this.drawPanel(ctx, panel.clip, cross, panel.effect, opacity, input, state, background);
      }
    } finally {
      ctx.restore();
    }
  }

  /** Opacity of one panel of a cross transition (own fades + transition mix). */
  private crossPanelAlpha(
    clip: Clip | null,
    cross: CrossTransition,
    side: 'left' | 'right',
    time: number,
  ): number {
    if (!clip) return 0;
    const local = clamp(time - clip.start, 0, clip.duration);
    // Fades/keyframes are sampled on the transition side of the cut; the
    // transition's own alpha carries the timing.
    const own = clamp01(resolveNumericProp(clip, 'opacity', local, clip.opacity)) * fadeFactorFor(clip, local);
    const effect = side === 'left' ? cross.outgoing : cross.incoming;
    return clamp01(own * effect.alpha);
  }

  /**
   * Draw one transition panel.
   *
   * Each panel is painted on its own output-sized layer (so a clip-local blur or
   * grade cannot leak into the other panel) and blitted source-over. Without a
   * scratch layer the panel draws straight through instead.
   */
  private drawPanel(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    cross: CrossTransition,
    effect: TransitionEffect,
    opacity: number,
    input: RenderInput,
    state: GraderState,
    background: string,
  ): void {
    const { size, time } = input;
    const host = ctx as unknown as ScratchContext;
    const side: 'left' | 'right' = cross.left?.id === clip.id ? 'left' : 'right';
    const sampleTime = crossSampleTime(cross, time, side);
    const localTime = clamp(sampleTime - clip.start, 0, clip.duration);

    const layer = this.acquireLayer(host, input, state);
    const target = (layer ? layer.ctx : ctx) as CanvasRenderingContext2D;
    if (layer) {
      const lctx = layer.ctx;
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.globalAlpha = 1;
      lctx.globalCompositeOperation = 'source-over';
      lctx.filter = 'none';
      lctx.clearRect(0, 0, size.width, size.height);
    }
    try {
      this.paintPanel(target, clip, effect, opacity, sampleTime, localTime, input, state, background);
      if (layer) {
        ctx.save();
        try {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
          ctx.filter = 'none';
          ctx.drawImage(layer.canvas, 0, 0, size.width, size.height);
        } finally {
          ctx.restore();
        }
      }
    } finally {
      if (layer) releaseScratch(host, layer);
    }
  }

  /** Paint one panel: card, content, clip-local stack, overlay and matte. */
  private paintPanel(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    effect: TransitionEffect,
    opacity: number,
    sampleTime: number,
    localTime: number,
    input: RenderInput,
    state: GraderState,
    background: string,
  ): void {
    const { size } = input;
    const alpha = clamp01(opacity);
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      // Region / shape clips are evaluated in output space, before the panel
      // transform, so they describe where the panel lives on screen.
      if (effect.rect) {
        ctx.beginPath();
        ctx.rect(effect.rect.x, effect.rect.y, effect.rect.width, effect.rect.height);
        ctx.clip();
      }
      applyShapeClip(ctx, effect.clip, size);
      const transformed =
        effect.scale !== 1 || effect.offsetX !== 0 || effect.offsetY !== 0 || effect.rotate !== 0;
      if (transformed) {
        const centreX = size.width / 2;
        const centreY = size.height / 2;
        ctx.translate(centreX + effect.offsetX, centreY + effect.offsetY);
        if (effect.rotate !== 0) ctx.rotate(degreesToRadians(effect.rotate));
        ctx.scale(effect.scale, effect.scale);
        ctx.translate(-centreX, -centreY);
      }
      // The opaque card for a hard transition lives inside the panel's region,
      // so it never paints over the other panel. Overlay clips (motion, text,
      // caption) are transparent by nature: they must composite over the lower
      // tracks instead of painting a solid plate that hides them.
      const opaqueContent = clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'shape';
      const plate = opaqueContent ? panelPlate(effect, background) : null;
      if (plate) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = plate;
        ctx.fillRect(0, 0, size.width, size.height);
      }
      // A panel sampled at the cut sits on the outgoing clip's end (exit alpha 0)
      // or the incoming clip's first frame (enter alpha 0). Hold motion overlays
      // inside their visible window during a whip so both scenes show content.
      let panelLocalTime = localTime;
      if (
        clip.kind === 'motion' &&
        (effect.type === 'whip-pan-left' || effect.type === 'whip-pan-right')
      ) {
        const edge = clamp(clip.duration * 0.3, 0.14, 0.55);
        const visibleStart = Math.min(clip.duration, edge + 0.02);
        const visibleEnd = Math.max(visibleStart, clip.duration - edge - 0.02);
        panelLocalTime = clamp(localTime, visibleStart, visibleEnd);
      }
      ctx.globalAlpha = alpha;
      this.drawContentDirect(ctx, clip, sampleTime, panelLocalTime, input, effect, state);
      // Clip-local passes (chroma, mask, grade, effects) run in layer space,
      // not through the panel transform.
      ctx.save();
      try {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.applyLocalStack(ctx as unknown as ScratchContext, clip, localTime, input, state);
      } finally {
        ctx.restore();
      }
      const panelSmear = panBlurAmount(clip, effect);
      if (panelSmear > 0.5) applyPanBlur(ctx, size, panelSmear);
      else if (effect.blur > 0.5) applyBlurLayer(ctx, size, effect.blur);
      if (effect.overlay && effect.overlay.alpha > 0) {
        ctx.save();
        try {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = clamp01(effect.overlay.alpha);
          ctx.fillStyle = effect.overlay.color;
          ctx.fillRect(0, 0, size.width, size.height);
        } finally {
          ctx.restore();
        }
      }
      if (effect.matteAlpha > TRANSPARENT_THRESHOLD) {
        ctx.save();
        try {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = clamp01(effect.matteAlpha);
          ctx.fillStyle = effect.matteColor ?? background;
          ctx.fillRect(0, 0, size.width, size.height);
        } finally {
          ctx.restore();
        }
      }
    } finally {
      ctx.restore();
    }
  }

  // -------------------------------------------------------------------------
  // clip content
  // -------------------------------------------------------------------------

  /** Cover-fit a decoded frame into the frame, with transform + colour filter. */
  private drawMediaClip(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    input: RenderInput,
    localTime: number,
    sampleTime: number,
    state: GraderState,
  ): Rect | null {
    const source = input.source;
    const sourceTime = clipSourceTime(clip, sampleTime);
    const frame = source.getFrame(clip, sourceTime, input.size);
    if (!frame) return null;

    const sourceSize = getSourceSize(frame);
    const geometry = clipGeometry(
      clip,
      sourceSize.width > 0 && sourceSize.height > 0 ? sourceSize : null,
      input.project,
      input.size,
    );

    ctx.save();
    try {
      const filter = state.disabled
        ? 'none'
        : createGradeFilter(effectiveGrade(clip));
      if (filter !== 'none') ctx.filter = filter;
      ctx.translate(geometry.centreX, geometry.centreY);
      if (geometry.rotation !== 0) ctx.rotate(degreesToRadians(geometry.rotation));
      ctx.drawImage(frame, -geometry.width / 2, -geometry.height / 2, geometry.width, geometry.height);
    } finally {
      ctx.restore();
    }
    return geometryBounds(geometry);
  }

  /** Shape clips: backdrop shapes fill the frame; others draw a marked block. */
  private drawShapeClip(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    project: Project,
    size: FrameSize,
  ): Rect {
    const scale = projectScale(project, size);
    const isBackdrop =
      clip.label?.toLowerCase().includes('backdrop') ||
      clip.label?.toLowerCase().includes('bg') ||
      clip.label?.toLowerCase().includes('full');
    const width = (isBackdrop ? size.width : Math.max(1, size.width * 0.4)) * Math.abs(clip.transform.scale);
    const height = (isBackdrop ? size.height : Math.max(1, size.height * 0.22)) * Math.abs(clip.transform.scale);
    const centreX = size.width / 2 + clip.transform.x * scale;
    const centreY = size.height / 2 + clip.transform.y * scale;

    ctx.save();
    try {
      ctx.translate(centreX, centreY);
      if (clip.transform.rotation !== 0) ctx.rotate(degreesToRadians(clip.transform.rotation));
      if (isBackdrop) {
        const grad = ctx.createLinearGradient(0, -height / 2, 0, height / 2);
        grad.addColorStop(0, '#0f172a');
        grad.addColorStop(0.5, '#1e293b');
        grad.addColorStop(1, '#090d16');
        ctx.fillStyle = grad;
        ctx.fillRect(-width / 2, -height / 2, width, height);
      } else {
        ctx.fillStyle = clip.text?.background ?? '#f2f0ea';
        ctx.fillRect(-width / 2, -height / 2, width, height);
        ctx.strokeStyle = clip.text?.color ?? 'rgba(8, 8, 8, 0.9)';
        ctx.lineWidth = Math.max(1, size.width / 1080);
        ctx.strokeRect(-width / 2, -height / 2, width, height);
      }
    } finally {
      ctx.restore();
    }
    return { x: centreX - width / 2, y: centreY - height / 2, width, height };
  }

  /** Motion clips draw through the injected MotionDrawer (src/motion). */
  private drawMotionClip(
    ctx: CanvasRenderingContext2D,
    clip: Clip,
    input: RenderInput,
    localTime: number,
    time: number,
  ): Rect | null {
    const instance = clip.motion;
    if (!instance) return null;
    if (!input.motion.has(instance.templateId)) return null;
    const scale = projectScale(input.project, input.size);
    ctx.save();
    try {
      ctx.translate(
        input.size.width / 2 + clip.transform.x * scale,
        input.size.height / 2 + clip.transform.y * scale,
      );
      if (clip.transform.rotation !== 0) ctx.rotate(degreesToRadians(clip.transform.rotation));
      if (clip.transform.scale !== 1) ctx.scale(clip.transform.scale, clip.transform.scale);
      // A split-screen graphic shows the footage it sits on: the topmost video /
      // image clip under it (the template reads that as the "visual" and keeps
      // the bottom speaker window clear). Fetched from the same source and the
      // same seek time the media clips use, so preview, export and the test
      // canvas all pass a real frame — or null, and the template draws its design.
      const media = this.motionMediaFrame(clip, time, input);
      const words = motionTranscriptWords(input.project, clip);
      input.motion.draw(
        ctx,
        instance,
        localTime,
        input.size,
        clip.duration,
        media ?? undefined,
        words.length > 0 ? words : undefined,
      );
    } finally {
      ctx.restore();
    }
    return frameRect(input.size);
  }

  /** The source frame a motion clip draws with, or null when there is none. */
  private motionMediaFrame(clip: Clip, time: number, input: RenderInput): CanvasImageSource | null {
    const media = underlyingMediaClip(clip, input.project, time);
    if (!media) return null;
    // clipSourceTime carries the speed; sample at timeline time, not at the
    // motion clip's own local time, so a trimmed or shifted clip still matches.
    const sourceTime = clipSourceTime(media, time);
    try {
      return input.source.getFrame(media, sourceTime, input.size);
    } catch {
      // A throwing source must not take the graphic down with it.
      return null;
    }
  }

  /** Bounds of a clip's content (used for mattes). */
  private clipBounds(clip: Clip, input: RenderInput, localTime: number): Rect | null {
    void localTime;
    if (clip.kind === 'text' || clip.kind === 'caption' || clip.kind === 'motion') {
      return frameRect(input.size);
    }
    if (clip.kind === 'shape') {
      return frameRect(input.size);
    }
    return frameRect(input.size);
  }

  // -------------------------------------------------------------------------
  // layers
  // -------------------------------------------------------------------------

  /** Acquire an output-sized offscreen layer, or null when unavailable. */
  private acquireLayer(
    host: ScratchContext,
    input: RenderInput,
    state: GraderState,
  ): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: CanvasRenderingContext2D } | null {
    if (state.disabled) return null;
    if (!supportsScratchLayers()) return null;
    return acquireScratch(host, input.size.width, input.size.height);
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Apply a transition shape clip in output-space pixels. */
function applyShapeClip(
  ctx: CanvasRenderingContext2D,
  clip: TransitionEffect['clip'],
  size: FrameSize,
): void {
  if (!clip) return;
  const cx = clip.cx * size.width;
  const cy = clip.cy * size.height;
  if (clip.kind === 'split') {
    // A central band whose width grows with `value`; at 1 it is the full frame.
    const half = (clamp01(clip.value) * size.width) / 2;
    const left = Math.max(0, Math.min(size.width, cx - half));
    const right = Math.max(0, Math.min(size.width, cx + half));
    ctx.beginPath();
    ctx.rect(left, 0, Math.max(0, right - left), size.height);
    ctx.clip();
    return;
  }
  const outer = Math.hypot(size.width, size.height) / 2;
  const radius = Math.max(0, clamp01(clip.value) * outer);
  ctx.beginPath();
  // An inverted circle clips to the frame *minus* the circle; even-odd does
  // that with two subpaths in one clip call.
  if (clip.invert) ctx.rect(0, 0, size.width, size.height);
  const arc = (ctx as unknown as { arc?: (x: number, y: number, r: number, a: number, b: number) => void }).arc;
  if (typeof arc === 'function') {
    arc.call(ctx, cx, cy, radius, 0, Math.PI * 2);
  } else {
    ctx.rect(cx - radius, cy - radius, radius * 2, radius * 2);
  }
  ctx.clip(clip.invert ? 'evenodd' : 'nonzero');
}

/** Blur a whole layer through a filtered copy (null-safe for test contexts). */
function applyBlurLayer(ctx: CanvasRenderingContext2D, size: FrameSize, radius: number): void {
  if (radius <= 0.5) return;
  const host = ctx as unknown as ScratchContext;
  const layer = acquireScratch(host, size.width, size.height);
  if (!layer) return;
  try {
    const scratch = layer.ctx as unknown as ScratchContext;
    scratch.setTransform(1, 0, 0, 1, 0, 0);
    scratch.globalAlpha = 1;
    scratch.globalCompositeOperation = 'source-over';
    scratch.clearRect(0, 0, size.width, size.height);
    scratch.filter = `blur(${radius.toFixed(2)}px)`;
    scratch.drawImage(ctx.canvas as unknown as CanvasImageSource, 0, 0, size.width, size.height);
    scratch.filter = 'none';
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'copy';
      ctx.filter = 'none';
      ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, size.width, size.height);
    } finally {
      ctx.restore();
    }
  } finally {
    releaseScratch(host, layer);
  }
}

/**
 * Pan-blur radius for one clip.
 *
 * Footage takes the full shutter smear: that is what sells the whip. Overlay
 * type (motion, text, caption) rides the pan on the transition's own offset and
 * takes a lighter smear, so the headline stays readable through the pass
 * instead of dissolving into the band. Melting the type is the single thing
 * that most makes a whip pan look like a glitch rather than motion.
 */
export function panBlurAmount(clip: Clip, effect: TransitionEffect): number {
  const radius = effect.panBlur ?? 0;
  if (radius <= 0.5) return 0;
  if (clip.kind === 'motion' || clip.kind === 'text' || clip.kind === 'caption') {
    return radius * 0.4;
  }
  return radius;
}

/**
 * Horizontal motion smear for whip pans, integrated like an open shutter.
 *
 * Two hard-offset trail copies read as a printed double: crisp type gains a
 * second ghost glyph 15 px to the side instead of smearing. A real pan blur is
 * a dense integration across the shutter interval, so this walks a set of taps
 * from -radius to +radius and blends them as a weighted average with a
 * triangular falloff (the centre sample strongest, tails fading) — the alpha
 * profile a real shutter produces.
 *
 * Taps are accumulated at half resolution. A smear carries no detail finer than
 * a couple of pixels, so full-res copies buy nothing and cost four times the
 * fill; the bilinear upscale at the end also fuses neighbouring tap edges so
 * high-contrast type reads as continuous motion rather than striped slices.
 * Taps are spaced ~1.5 px apart in that half-res space and accumulate
 * additively against the total weight, so the result is the exact weighted mean
 * and an opaque panel stays opaque at the seam.
 */
const PAN_BLUR_SAMPLE_SCALE = 0.5;
const PAN_BLUR_MAX_TAPS = 21;

function panBlurTapCount(radius: number): number {
  const taps = Math.ceil((radius * 2 * PAN_BLUR_SAMPLE_SCALE) / 1.5) + 1;
  // Odd count so the centre of the shutter is sampled exactly.
  const odd = taps % 2 === 0 ? taps - 1 : taps;
  return clamp(odd, 5, PAN_BLUR_MAX_TAPS);
}

function applyPanBlur(ctx: CanvasRenderingContext2D, size: FrameSize, radius: number): void {
  if (radius <= 0.5) return;
  const host = ctx as unknown as ScratchContext;
  const accWidth = Math.max(1, Math.round(size.width * PAN_BLUR_SAMPLE_SCALE));
  const accHeight = Math.max(1, Math.round(size.height * PAN_BLUR_SAMPLE_SCALE));
  const layer = acquireScratch(host, accWidth, accHeight);
  if (!layer) return;
  try {
    const scratch = layer.ctx as unknown as ScratchContext;
    const source = ctx.canvas as unknown as CanvasImageSource;
    scratch.setTransform(1, 0, 0, 1, 0, 0);
    scratch.globalAlpha = 1;
    // Additive accumulation of normalised taps is an exact weighted average of
    // the samples, so an opaque panel stays exactly opaque instead of thinning
    // out across the source-over passes.
    scratch.globalCompositeOperation = 'lighter';
    scratch.filter = 'none';
    scratch.clearRect(0, 0, accWidth, accHeight);
    const taps = panBlurTapCount(radius);
    const weights: number[] = [];
    let total = 0;
    for (let tap = 0; tap < taps; tap += 1) {
      const w = 1 - Math.abs((tap / (taps - 1)) * 2 - 1) * 0.85;
      weights.push(w);
      total += w;
    }
    for (let tap = 0; tap < taps; tap += 1) {
      const t = tap / (taps - 1);
      const dx = radius * (t * 2 - 1) * PAN_BLUR_SAMPLE_SCALE;
      scratch.globalAlpha = clamp01(weights[tap] / total);
      scratch.drawImage(source, dx, 0, accWidth, accHeight);
    }
    scratch.globalAlpha = 1;
    scratch.globalCompositeOperation = 'source-over';
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'copy';
      // No filter on the final blit: a blurred draw would fade the frame edges
      // to transparent and open a dark ring around the whole picture mid-whip.
      ctx.filter = 'none';
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, size.width, size.height);
    } finally {
      ctx.restore();
    }
  } finally {
    releaseScratch(host, layer);
  }
}

/**
 * The flat card drawn under a transition panel: `null` means "show the lower
 * layers", a colour means "this panel is opaque".
 *
 * Only the geometric transitions carry a card. The alpha-based ones (fade,
 * dissolve, dips, blur, flash, glitch, light-leak) mix with what is underneath.
 */
function panelPlate(effect: TransitionEffect, background: string): string | null {
  switch (effect.type) {
    case 'wipe-right':
    case 'wipe-left':
    case 'wipe-up':
    case 'wipe-down':
    case 'slide-up':
    case 'slide-down':
    case 'slide-left':
    case 'slide-right':
    case 'push-left':
    case 'push-right':
    case 'circle-open':
    case 'circle-close':
    case 'split-open':
    case 'page-turn':
    case 'whip-pan-left':
    case 'whip-pan-right':
    case 'film-burn':
      break;
    default:
      return null;
  }
  if (effect.overlay && effect.overlay.alpha > 0) {
    return blendPlate(background, effect.overlay.color, effect.overlay.alpha);
  }
  return background;
}

interface TranscriptWordCache {
  /** caption clips array that produced `absolute`; a new array invalidates the cache */
  clips: Project['clips'];
  /** project-absolute word starts, sorted once */
  absolute: MotionWord[];
  /** clip-local lists keyed by the motion clip, reused across draw frames */
  local: WeakMap<Clip, { start: number; words: MotionWord[] }>;
}

const transcriptWordCache = new WeakMap<Project, TranscriptWordCache>();

/** Transcript words from every caption clip, sorted once per project transcript. */
function transcriptWordsFor(project: Project): TranscriptWordCache {
  const cached = transcriptWordCache.get(project);
  if (cached && cached.clips === project.clips) return cached;
  const words: MotionWord[] = [];
  for (const clip of project.clips) {
    if (clip.kind !== 'caption' || !clip.caption) continue;
    for (const cue of clip.caption.cues) {
      for (const word of cue.words ?? []) {
        if (Number.isFinite(word.start) && word.text) words.push({ start: word.start, word: word.text });
      }
    }
  }
  words.sort((a, b) => a.start - b.start);
  const entry: TranscriptWordCache = { clips: project.clips, absolute: words, local: new WeakMap() };
  transcriptWordCache.set(project, entry);
  return entry;
}

/**
 * Transcript words for a motion clip, in clip-local time. Templates compare
 * word anchors with clip-local time, so subtract the clip's timeline start.
 * The absolute list and each clip's shifted list are computed once and reused.
 */
function motionTranscriptWords(project: Project, clip: Clip): MotionWord[] {
  const entry = transcriptWordsFor(project);
  if (clip.start === 0) return entry.absolute;
  const cached = entry.local.get(clip);
  if (cached && cached.start === clip.start) return cached.words;
  const words = entry.absolute.map((word) => ({
    start: Math.round((word.start - clip.start) * 1e6) / 1e6,
    word: word.word,
  }));
  entry.local.set(clip, { start: clip.start, words });
  return words;
}

/**
 * The picture a motion clip borrows: the topmost video/image clip under it, or
 * — when the overlay sits on its own track above the picture — the topmost
 * video/image clip of the whole timeline that is visible at `time`. The same
 * rule clipsAtTime uses, so the choice never disagrees with the frame.
 */
function underlyingMediaClip(clip: Clip, project: Project, time: number): Clip | null {
  const ordered = clipsAtTime(project, time);
  const selfIndex = ordered.findIndex((item) => item.id === clip.id);
  const isPicture = (item: Clip): boolean =>
    item.id !== clip.id && (item.kind === 'video' || item.kind === 'image');
  // nearest picture below this graphic in paint order
  for (let index = selfIndex - 1; selfIndex > 0 && index >= 0; index -= 1) {
    if (isPicture(ordered[index])) return ordered[index];
  }
  // an overlay above every picture track still borrows the topmost picture
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    if (isPicture(ordered[index])) return ordered[index];
  }
  return null;
}

/** Pre-blend a colour overlay into a solid plate colour. */
function blendPlate(under: string, color: string, alpha: number): string {
  const parsed = /^#?([0-9a-f]{6})$/i.exec(under.trim());
  const base = parsed ? parsed[1] : '000000';
  const overlay = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  const top = overlay ? overlay[1] : 'ffffff';
  const a = clamp01(alpha);
  const channel = (index: number): string => {
    const from = Number.parseInt(base.slice(index, index + 2), 16);
    const to = Number.parseInt(top.slice(index, index + 2), 16);
    return Math.round(from + (to - from) * a)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(2)}${channel(4)}`;
}

export function createFrameRenderer(): FrameRenderer {
  return new CanvasFrameRenderer();
}

/** Shared stateless renderer: safe for React components to call directly. */
export const defaultFrameRenderer: FrameRenderer = createFrameRenderer();

/** Convenience: render one frame with the shared renderer. */
export function renderFrame(ctx: CanvasRenderingContext2D, input: RenderInput): void {
  defaultFrameRenderer.render(ctx, input);
}

/** Re-exported so UI code can draw the same guides over a paused canvas. */
export { drawSafeZones } from './guides';
export { getSourceSize, projectScale } from './geometry';
export { drawTextClip } from './text';
export { drawCaptionClip } from './captions';

/** Text defaults are useful to the inspector when creating a text clip. */
export { DEFAULT_TEXT_STYLE };

/** Utility kept for callers that need to union visual bounds. */
export { unionRect as unionVisualBounds };

/** Extra exports used by tests and tooling. */
export { clipSourceTime } from './speed';
export { gradeLutFor, gradeSignature, buildGradeLut, createGradeFilter, applyGrade } from './grade';
export { applyEffects, SUPPORTED_EFFECT_IDS } from './effects';
export { applyMask, applyChromaKey } from './mask';
export { readPixels, writePixels } from './canvas';
