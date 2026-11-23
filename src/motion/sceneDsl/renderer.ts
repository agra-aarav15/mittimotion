/**
 * Mode 1 renderer: evaluates a declarative `MotionSceneSpec` and paints it.
 *
 * FROZEN PUBLIC API — the registry wrapper and the compiler's Stage-4 validator
 * call exactly `renderSceneSpec(ctx, instance, localTime, duration, size)`.
 *
 * Coordinate contract (critical): the compositor has already translated the
 * origin to the CENTRE of the canvas before calling us
 * (`src/core/render/compositor.ts` `drawMotionClip`). Inside our `ctx.save()`
 * we translate by `(-size.width / 2, -size.height / 2)` and then draw in a
 * virtual design space (`1080x1920` portrait, `1920x1080` landscape,
 * `1080x1080` square) scaled uniformly into the real size.
 *
 * Purity: no clock, no `Math.random`, no DOM access beyond the passed context.
 * The same `(instance, localTime, duration, size)` always produces the same
 * pixels; a malformed spec renders nothing and never throws.
 */
import type {
  MotionCameraKey,
  MotionCameraTrack,
  MotionInstance,
  MotionSceneLayer,
  MotionSceneLayerKind,
  MotionSceneSpec,
  MotionSceneTheme,
} from '../../core/types';
import type { MotionSize } from '../types';
import { clamp, clamp01, ease, shake as shakeOffset } from '../anim';
import { DEFAULT_SCENE_THEME, paramSchemaDefaults } from '../../core/programmatic';
import { LAYER_DEFAULT_SIZE, layerSeed, renderSceneLayer, revealRect, type LayerBox, type SceneLayerInput } from './layers';
import { solveSpring } from './spring';

// ---------------------------------------------------------------------------
// total readers (garbage-tolerant)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown, fallback: number, min = -1e9, max = 1e9): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return clamp(numeric, min, max);
}

// ---------------------------------------------------------------------------
// design space
// ---------------------------------------------------------------------------

/** The virtual design space a real frame size maps onto. */
export function resolveDesignSpace(size: MotionSize): { width: number; height: number } {
  const width = finite(size?.width, 1920, 1, 100_000);
  const height = finite(size?.height, 1080, 1, 100_000);
  if (Math.abs(width - height) < 0.5) return { width: 1080, height: 1080 };
  return width > height ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
}

// ---------------------------------------------------------------------------
// theme + params
// ---------------------------------------------------------------------------

const THEME_STRING_KEYS: ReadonlyArray<keyof MotionSceneTheme> = [
  'bgPrimary',
  'bgSecondary',
  'surface',
  'border',
  'textPrimary',
  'textMuted',
  'accent',
  'accentBright',
  'fontDisplay',
  'fontBody',
  'fontMono',
];

/** Fill a partial/garbage theme with the warm house palette. */
export function resolveSceneTheme(raw: unknown): MotionSceneTheme {
  const theme: MotionSceneTheme = { ...DEFAULT_SCENE_THEME };
  if (!isRecord(raw)) return theme;
  for (const key of THEME_STRING_KEYS) {
    const value = raw[key];
    if (typeof value === 'string' && value.trim()) theme[key] = value.trim();
  }
  return theme;
}

/** Parameter schema defaults with the instance's own overrides applied. */
export function resolveSceneParams(
  instance: MotionInstance,
  spec: MotionSceneSpec,
): Record<string, string | number | boolean> {
  const params = { ...paramSchemaDefaults(spec.paramSchema) };
  if (!isRecord(instance?.params)) return params;
  for (const [key, value] of Object.entries(instance.params)) {
    if (typeof value === 'boolean') params[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) params[key] = value;
    else if (typeof value === 'string') params[key] = value;
  }
  return params;
}

// ---------------------------------------------------------------------------
// camera
// ---------------------------------------------------------------------------

/**
 * Sample a keyframed camera channel. Keys are sorted defensively; the easing on
 * the target key drives its segment. Missing/garbage channels return the
 * neutral fallback.
 */
export function sampleCameraChannel(
  keys: MotionCameraKey[] | undefined,
  time: number,
  fallback: number,
): number {
  const clean: Array<{ t: number; v: number; ease: MotionCameraKey['ease'] }> = [];
  if (Array.isArray(keys)) {
    for (const key of keys) {
      if (!isRecord(key)) continue;
      const t = finite(key.t, Number.NaN);
      const v = finite(key.v, Number.NaN);
      if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
      clean.push({ t, v, ease: key.ease });
    }
  }
  if (clean.length === 0) return fallback;
  clean.sort((a, b) => a.t - b.t);
  const when = finite(time, clean[0].t);
  if (when <= clean[0].t) return clean[0].v;
  for (let index = 0; index < clean.length - 1; index += 1) {
    const a = clean[index];
    const b = clean[index + 1];
    if (when > b.t) continue;
    const span = b.t - a.t;
    const local = span <= 0 ? 1 : clamp01((when - a.t) / span);
    const eased = ease(b.ease ?? 'easeInOut', local);
    return a.v + (b.v - a.v) * eased;
  }
  return clean[clean.length - 1].v;
}

/** Damped additive shake inside its declared window (deterministic sine mix). */
function cameraShake(track: MotionCameraTrack | undefined, time: number, designWidth: number): { x: number; y: number } {
  const config = track?.shake;
  if (!isRecord(config)) return { x: 0, y: 0 };
  const intensity = finite(config.intensity, 0, 0, 0.2);
  if (intensity <= 0) return { x: 0, y: 0 };
  const start = finite(config.start, 0, -1e6, 1e6);
  const end = finite(config.end, Number.POSITIVE_INFINITY, start, 1e6);
  if (time < start || time > end) return { x: 0, y: 0 };
  const window = Math.max(0.05, end - start);
  const envelope = Math.sin(Math.PI * clamp01((time - start) / window));
  const frequency = finite(config.frequency, 18, 0.1, 120);
  const amplitude = intensity * designWidth * envelope;
  return shakeOffset(time, { amplitude, frequency, seed: 7 });
}

// ---------------------------------------------------------------------------
// layer animation (enter / exit)
// ---------------------------------------------------------------------------

interface LayerAnimation {
  alpha: number;
  scale: number;
  dx: number;
  dy: number;
  reveal: number;
  wipe: boolean;
}

function resolveLayerAnimation(
  layer: MotionSceneLayer,
  time: number,
  start: number,
  duration: number,
): LayerAnimation {
  const anim: LayerAnimation = { alpha: 1, scale: 1, dx: 0, dy: 0, reveal: 1, wipe: false };
  // A missing enter block means "already on screen". Only an explicit enter
  // animates in; fading everything by default made early frames look empty.
  const entered = isRecord(layer.enter) && typeof layer.enter.type === 'string' ? layer.enter : undefined;
  if (entered) {
    const waited = Math.max(0, finite(entered.delay, 0, 0, 600));
    const enterDuration = Math.max(0.05, finite(entered.duration, 0.6, 0.05, 600));
    const enterProgress = clamp01((time - start - waited) / enterDuration);
    const type = entered.type;

    switch (type) {
    case 'springPop': {
      const pop = solveSpring(enterProgress * enterDuration, {
        stiffness: finite(entered?.stiffness, 150, 1, 1e6),
        damping: finite(entered?.damping, 16, 0, 1e6),
        mass: finite(entered?.mass, 1, 0.0001, 1e6),
        from: 0,
        to: 1,
      });
      anim.scale = 0.82 + 0.18 * pop;
      anim.alpha = clamp01(enterProgress * 2.2);
      break;
    }
    case 'slideUp': {
      const eased = ease('easeOut', enterProgress);
      anim.dy = (1 - eased) * enterDuration * 60;
      anim.alpha = clamp01(eased * 1.4);
      break;
    }
    case 'slideDown': {
      const eased = ease('easeOut', enterProgress);
      anim.dy = -(1 - eased) * enterDuration * 60;
      anim.alpha = clamp01(eased * 1.4);
      break;
    }
    case 'slideLeft': {
      const eased = ease('easeOut', enterProgress);
      anim.dx = (1 - eased) * enterDuration * 80;
      anim.alpha = clamp01(eased * 1.4);
      break;
    }
    case 'slideRight': {
      const eased = ease('easeOut', enterProgress);
      anim.dx = -(1 - eased) * enterDuration * 80;
      anim.alpha = clamp01(eased * 1.4);
      break;
    }
    case 'wipe':
      anim.reveal = ease('easeOut', enterProgress);
      anim.wipe = true;
      anim.alpha = 1;
      break;
    case 'typewriter':
      anim.reveal = enterProgress;
      break;
    case 'blurIn': {
      const eased = ease('easeOut', enterProgress);
      anim.alpha = eased;
      anim.scale = 1.03 - 0.03 * eased;
      break;
    }
    case 'fade':
    default:
      anim.alpha = ease('easeOut', enterProgress);
      break;
    }
  }

  const exited = isRecord(layer.exit) ? layer.exit : undefined;
  if (exited) {
    const exitDuration = Math.max(0.05, finite(exited.duration, 0.4, 0.05, 600));
    const exitProgress = clamp01((start + duration - time) / exitDuration);
    const type2 = typeof exited.type === 'string' ? exited.type : 'fade';
    if (type2 === 'slideDown') anim.dy += (1 - exitProgress) * exitDuration * 60;
    if (type2 === 'slideUp') anim.dy -= (1 - exitProgress) * exitDuration * 60;
    if (type2 === 'scaleOut') anim.scale *= 0.9 + 0.1 * exitProgress;
    anim.alpha *= ease('easeInOut', exitProgress);
  }

  anim.alpha = clamp01(anim.alpha);
  anim.scale = clamp(anim.scale, 0.05, 3);
  return anim;
}

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------

function layerBox(
  layer: MotionSceneLayer,
  design: { width: number; height: number },
): LayerBox {
  const kind = layer.kind as MotionSceneLayerKind;
  const defaults = LAYER_DEFAULT_SIZE[kind] ?? { width: 0.5, height: 0.3 };
  const widthFraction = clamp(finite(layer.width, defaults.width, 0.01, 2), 0.01, 2);
  const heightFraction = clamp(finite(layer.height, defaults.height, 0.01, 2), 0.01, 2);
  const offsetX = clamp(finite(layer.x, 0, -1.5, 1.5), -1.5, 1.5);
  const offsetY = clamp(finite(layer.y, 0, -1.5, 1.5), -1.5, 1.5);
  const width = widthFraction * design.width;
  const height = heightFraction * design.height;
  const centreX = design.width / 2 + offsetX * design.width;
  const centreY = design.height / 2 + offsetY * design.height;
  return { x: centreX - width / 2, y: centreY - height / 2, width, height };
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

const TIME_EPSILON = 1e-4;

/**
 * Draw one Mode 1 frame. Never throws: a missing or malformed `sceneSpec`, an
 * unknown layer kind or a broken layer is simply skipped.
 */
export function renderSceneSpec(
  ctx: CanvasRenderingContext2D,
  instance: MotionInstance,
  localTime: number,
  duration: number,
  size: MotionSize,
): void {
  if (!ctx) return;
  const spec = isRecord(instance) && isRecord(instance.sceneSpec) ? (instance.sceneSpec as MotionSceneSpec) : null;
  if (!spec) return;
  const rawLayers = Array.isArray(spec.layers) ? spec.layers : null;
  if (!rawLayers || rawLayers.length === 0) return;

  const design = resolveDesignSpace(size);
  const total = finite(duration, 1, 0.0001, 3600);
  const time = clamp(finite(localTime, 0, -1, total + 1), 0, total);
  const theme = resolveSceneTheme(spec.theme);
  const params = resolveSceneParams(instance, spec);
  const accent = typeof params.accent === 'string' && params.accent.trim() ? params.accent.trim() : theme.accent;
  const intensity = clamp(typeof params.intensity === 'number' ? params.intensity : 1, 0.2, 2);
  const frameWidth = finite(size?.width, design.width, 1, 100_000);
  const frameHeight = finite(size?.height, design.height, 1, 100_000);
  const scale = Math.min(frameWidth / design.width, frameHeight / design.height) || 1;

  ctx.save();
  try {
    // Compositor origin is the canvas centre -> back to the top-left corner.
    ctx.translate(-frameWidth / 2, -frameHeight / 2);
    ctx.scale(scale, scale);
    // Centre the design box inside the real frame (letterboxing).
    ctx.translate((frameWidth / scale - design.width) / 2, (frameHeight / scale - design.height) / 2);

    // Camera rig: orbit around the design-space centre, then pan in frame
    // fractions, then the damped shake offset.
    const zoom = clamp(sampleCameraChannel(spec.camera?.zoom, time, 1), 0.2, 8);
    const panX = clamp(sampleCameraChannel(spec.camera?.x, time, 0), -2, 2);
    const panY = clamp(sampleCameraChannel(spec.camera?.y, time, 0), -2, 2);
    const rotation = clamp(sampleCameraChannel(spec.camera?.rotation, time, 0), -180, 180);
    const shake = cameraShake(spec.camera, time, design.width);
    ctx.translate(design.width / 2, design.height / 2);
    if (rotation !== 0) ctx.rotate((rotation * Math.PI) / 180);
    if (zoom !== 1) ctx.scale(zoom, zoom);
    ctx.translate(-design.width / 2 + panX * design.width * 0.5 + shake.x, -design.height / 2 + panY * design.height * 0.5 + shake.y);

    for (let index = 0; index < rawLayers.length; index += 1) {
      const layer = rawLayers[index];
      if (!isRecord(layer) || typeof layer.kind !== 'string') continue;
      if (!(layer.kind in LAYER_DEFAULT_SIZE)) continue;
      const start = finite(layer.start, 0, 0, total);
      const layerDuration = finite(layer.duration, 0, 0, total);
      const span = layerDuration > 0 ? Math.min(layerDuration, total - start) : Math.max(0.01, total - start);
      if (span <= 0) continue;
      // Active in [start, start + duration); the epsilon keeps the very last
      // export frame from dropping a layer that ends exactly on the duration.
      if (time < start - TIME_EPSILON || time > start + span + TIME_EPSILON) continue;

      drawLayer(ctx, instance, spec as MotionSceneSpec, layer as MotionSceneLayer, index, {
        time,
        start,
        span,
        total,
        design,
        theme,
        params,
        accent,
        intensity,
        frameWidth,
        frameHeight,
      });
    }
  } catch {
    // A malformed spec must never break the compositor or the exporter.
  } finally {
    ctx.restore();
  }
}

interface DrawLayerInput {
  time: number;
  start: number;
  span: number;
  total: number;
  design: { width: number; height: number };
  theme: MotionSceneTheme;
  params: Record<string, string | number | boolean>;
  accent: string;
  intensity: number;
  frameWidth: number;
  frameHeight: number;
}

function drawLayer(
  ctx: CanvasRenderingContext2D,
  instance: MotionInstance,
  spec: MotionSceneSpec,
  layer: MotionSceneLayer,
  index: number,
  input: DrawLayerInput,
): void {
  const { time, start, span, total, design, theme, params, accent, intensity, frameWidth, frameHeight } = input;
  const box = layerBox(layer, design);
  const anim = resolveLayerAnimation(layer, time, start, span);
  const progress = clamp01((time - start) / span);
  // With no explicit enter block the layer is on screen immediately, so its
  // progressive content (typewriter, line/char reveal) follows its own window.
  const hasEnter = isRecord(layer.enter) && typeof layer.enter.type === 'string';
  const reveal = hasEnter ? anim.reveal : progress;
  const opacity = clamp01(finite(layer.opacity, 1, 0, 1)) * anim.alpha;
  if (opacity <= 0.001) return;

  // Param overrides win over the spec's own props.
  const props: Record<string, unknown> = { ...(isRecord(layer.props) ? layer.props : {}), ...params };

  const centreX = box.x + box.width / 2;
  const centreY = box.y + box.height / 2;
  const rotation = clamp(finite(layer.rotation, 0, -720, 720), -720, 720);
  const baseScale = clamp(finite(layer.scale, 1, 0.05, 6), 0.05, 6);
  const layerScale = 1 + (baseScale - 1) * intensity;

  ctx.save();
  try {
    ctx.globalAlpha = clamp01(ctx.globalAlpha) * opacity;
    // Rotate/scale about the layer centre, but draw in ABSOLUTE design
    // coordinates: the translate back means every canvas call carries real
    // 0..frame geometry, which is what the compiler's recording validator
    // (it does not apply transforms) and the export path both expect.
    ctx.translate(centreX + anim.dx * intensity, centreY + anim.dy * intensity);
    if (rotation !== 0) ctx.rotate((rotation * Math.PI) / 180);
    const scale = layerScale * anim.scale;
    if (scale !== 1) ctx.scale(scale, scale);
    ctx.translate(-centreX, -centreY);

    if (anim.wipe) {
      const revealed = revealRect(box, anim.reveal);
      ctx.beginPath();
      ctx.rect(revealed.x, revealed.y, revealed.width, revealed.height);
      ctx.clip();
    }

    const layerInput: SceneLayerInput = {
      ctx,
      box,
      frameWidth: design.width,
      frameHeight: design.height,
      time,
      sceneProgress: clamp01(total > 0 ? time / total : 0),
      progress,
      reveal,
      duration: span,
      theme,
      props,
      accent,
      intensity,
      opacity,
      layer,
      seed: layerSeed(layer, spec.title ?? '', index),
    };
    void instance;
    void frameWidth;
    void frameHeight;
    renderSceneLayer(layerInput);
  } catch {
    // One broken layer must not blank the rest of the frame.
  } finally {
    ctx.restore();
  }
}
