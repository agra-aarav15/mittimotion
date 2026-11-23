/**
 * Instrumented, dependency-free 2D recording context.
 *
 * Stage 4 of the motion compiler must be able to execute a generated scene
 * headlessly — in Node/Vitest (no DOM), in Electron's main process, in the
 * browser and in the Android WebView — and answer five questions about it:
 *
 *   1. did it throw?
 *   2. did it pass NaN / Infinity into a canvas call?
 *   3. did it actually paint anything visible (not just a background)?
 *   4. did its text land inside the frame?
 *   5. how many draw operations did it issue (runaway guard)?
 *
 * A real software rasteriser is the wrong tool for that: it is slow, it needs
 * font metrics we do not have headlessly, and it cannot be shared between Node
 * and the WebView. Instead this records the *shape* of the frame — which calls
 * were made, with which (finite) arguments — which is exactly what the
 * validator's five checks need, and it runs at the speed of the scene itself.
 *
 * The pixel-exactness guarantees live in the engine test suites, which render
 * through the real {@link PixelCanvasContext} harness instead.
 */
import type { MotionFrameRenderer } from './types';

export interface RecordingStats {
  /** Every intercepted call. */
  totalOps: number;
  /** Calls that can put pixels on the canvas. */
  paintOps: number;
  /**
   * Paint calls that are not an opaque full-frame background fill. This is the
   * "did it draw something" signal: a scene that only paints its background is
   * visually empty even though `paintOps` is non-zero.
   */
  visiblePaintOps: number;
  /** Full-frame opaque fills (background layers). */
  backgroundFills: number;
  /** Non-finite numbers handed to a canvas call or style property. */
  nanArgs: string[];
  textDraws: number;
  textInsideBounds: number;
  textOutsideBounds: number;
  /** Call histogram, for diagnostics. */
  methodCalls: Record<string, number>;
  /** Anything the recorder itself could not handle (should stay empty). */
  errors: string[];
}

export interface RecordingContext {
  ctx: CanvasRenderingContext2D;
  stats: RecordingStats;
}

/** Calls that can paint. */
const PAINT_METHODS = new Set([
  'fill',
  'stroke',
  'fillRect',
  'strokeRect',
  'fillText',
  'strokeText',
  'drawImage',
  'putImageData',
]);

/** Calls that clear instead of paint. */
const CLEAR_METHODS = new Set(['clearRect']);

const STATE_DEFAULTS: Record<string, unknown> = {
  globalAlpha: 1,
  globalCompositeOperation: 'source-over',
  filter: 'none',
  imageSmoothingEnabled: true,
  imageSmoothingQuality: 'low',
  fillStyle: '#000000',
  strokeStyle: '#ffffff',
  lineWidth: 1,
  lineJoin: 'miter',
  lineCap: 'butt',
  lineDashOffset: 0,
  miterLimit: 10,
  font: '10px sans-serif',
  textAlign: 'start',
  textBaseline: 'alphabetic',
  direction: 'inherit',
  shadowBlur: 0,
  shadowColor: 'rgba(0,0,0,0)',
  shadowOffsetX: 0,
  shadowOffsetY: 0,
};

/** Style properties that must be finite numbers when assigned. */
const NUMERIC_PROPS = new Set([
  'globalAlpha',
  'lineWidth',
  'lineDashOffset',
  'miterLimit',
  'shadowBlur',
  'shadowOffsetX',
  'shadowOffsetY',
]);

function fontSizeFrom(font: unknown): number {
  if (typeof font !== 'string') return 10;
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  const size = match ? Number.parseFloat(match[1]) : 10;
  return Number.isFinite(size) && size > 0 ? size : 10;
}

/** Deterministic text width estimate (no font metrics headlessly). */
export function estimateTextWidth(text: string, font: unknown): number {
  return Math.max(0, text.length) * fontSizeFrom(font) * 0.5;
}

/**
 * Create an instrumented context that records what a scene draws.
 *
 * `width`/`height` are the frame dimensions the scene is being validated at;
 * the recorder uses them for the background and bounds checks.
 */
export function createRecordingContext(width: number, height: number): RecordingContext {
  const frameWidth = Math.max(1, Math.round(width));
  const frameHeight = Math.max(1, Math.round(height));

  const stats: RecordingStats = {
    totalOps: 0,
    paintOps: 0,
    visiblePaintOps: 0,
    backgroundFills: 0,
    nanArgs: [],
    textDraws: 0,
    textInsideBounds: 0,
    textOutsideBounds: 0,
    methodCalls: {},
    errors: [],
  };

  const state: Record<string, unknown> = { ...STATE_DEFAULTS };
  const stack: Array<Record<string, unknown>> = [];

  const bump = (name: string): void => {
    stats.totalOps += 1;
    stats.methodCalls[name] = (stats.methodCalls[name] ?? 0) + 1;
  };

  const inspectNumbers = (name: string, args: readonly unknown[]): void => {
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index];
      if (typeof arg === 'number') {
        if (!Number.isFinite(arg)) stats.nanArgs.push(`${name} arg[${index}]=${String(arg)}`);
      } else if (Array.isArray(arg)) {
        for (let inner = 0; inner < arg.length; inner += 1) {
          const value = arg[inner];
          if (typeof value === 'number' && !Number.isFinite(value)) {
            stats.nanArgs.push(`${name} arg[${index}][${inner}]=${String(value)}`);
          }
        }
      }
    }
  };

  /** Is this fillRect/fill an opaque full-frame background? */
  const isBackgroundFill = (name: string, args: readonly unknown[]): boolean => {
    if (name === 'fillRect') {
      const [x, y, w, h] = args as [unknown, unknown, unknown, unknown];
      if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number') {
        return false;
      }
      return x <= 0.5 && y <= 0.5 && w >= frameWidth - 0.5 && h >= frameHeight - 0.5;
    }
    return false;
  };

  const recordText = (text: unknown, x: unknown, y: unknown): void => {
    if (typeof text !== 'string' || !text) return;
    if (typeof x !== 'number' || typeof y !== 'number') return;
    stats.textDraws += 1;
    const size = fontSizeFrom(state.font);
    const measured = estimateTextWidth(text, state.font);
    const align = state.textAlign;
    let left = x;
    if (align === 'center') left = x - measured / 2;
    else if (align === 'right' || align === 'end') left = x - measured;
    const baseline = state.textBaseline;
    let top = y - size;
    if (baseline === 'middle') top = y - size / 2;
    else if (baseline === 'top' || baseline === 'hanging') top = y;
    else if (baseline === 'bottom' || baseline === 'ideographic') top = y - size;
    const right = left + measured;
    const bottom = top + size;
    const intersects = right > 0 && bottom > 0 && left < frameWidth && top < frameHeight;
    if (intersects) stats.textInsideBounds += 1;
    else stats.textOutsideBounds += 1;
  };

  const handle = (name: string, args: readonly unknown[]): unknown => {
    bump(name);
    inspectNumbers(name, args);
    switch (name) {
      case 'save':
        stack.push({ ...state });
        return undefined;
      case 'restore': {
        const previous = stack.pop();
        if (previous) {
          for (const key of Object.keys(state)) delete state[key];
          Object.assign(state, previous);
        }
        return undefined;
      }
      case 'fillText':
      case 'strokeText':
        recordText(args[0], args[1], args[2]);
        break;
      case 'measureText': {
        const text = typeof args[0] === 'string' ? args[0] : '';
        const textWidth = estimateTextWidth(text, state.font);
        const size = fontSizeFrom(state.font);
        return {
          width: textWidth,
          actualBoundingBoxLeft: 0,
          actualBoundingBoxRight: textWidth,
          actualBoundingBoxAscent: size * 0.75,
          actualBoundingBoxDescent: size * 0.25,
          fontBoundingBoxAscent: size * 0.8,
          fontBoundingBoxDescent: size * 0.2,
          alphabeticBaseline: 0,
          emHeightAscent: size * 0.8,
          emHeightDescent: size * 0.2,
          hangingBaseline: size * 0.8,
          ideographicBaseline: -size * 0.2,
        };
      }
      case 'createLinearGradient':
      case 'createRadialGradient':
      case 'createConicGradient':
        return { addColorStop: () => undefined };
      case 'createPattern':
        return null;
      case 'getImageData': {
        const sw = typeof args[2] === 'number' && args[2] > 0 ? Math.floor(args[2]) : 1;
        const sh = typeof args[3] === 'number' && args[3] > 0 ? Math.floor(args[3]) : 1;
        return { data: new Uint8ClampedArray(sw * sh * 4), width: sw, height: sh, colorSpace: 'srgb' };
      }
      case 'isPointInPath':
      case 'isPointInStroke':
        return false;
      case 'getLineDash':
        return [];
      case 'getTransform':
        return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
      default:
        break;
    }
    if (PAINT_METHODS.has(name)) {
      stats.paintOps += 1;
      if (isBackgroundFill(name, args)) stats.backgroundFills += 1;
      else stats.visiblePaintOps += 1;
    } else if (CLEAR_METHODS.has(name)) {
      stats.paintOps += 1;
    }
    return undefined;
  };

  const canvas = {
    width: frameWidth,
    height: frameHeight,
    videoWidth: frameWidth,
    videoHeight: frameHeight,
    getContext: (): unknown => proxy,
  };

  const proxy: CanvasRenderingContext2D = new Proxy({} as CanvasRenderingContext2D, {
    get(_target, property): unknown {
      if (typeof property !== 'string') return undefined;
      if (property === 'canvas') return canvas;
      if (property in state) return state[property];
      return (...args: unknown[]) => handle(property, args);
    },
    set(_target, property, value): boolean {
      if (typeof property !== 'string') return true;
      if (NUMERIC_PROPS.has(property) && typeof value === 'number' && !Number.isFinite(value)) {
        stats.nanArgs.push(`${property}=${String(value)}`);
      }
      state[property] = value;
      return true;
    },
    has(_target, property): boolean {
      return typeof property === 'string' && (property === 'canvas' || property in state);
    },
  });

  return { ctx: proxy, stats };
}

/**
 * Render one instance through `render` into a fresh recorder and hand back the
 * statistics. Never throws: a scene that explodes is reported through
 * `stats.errors` so the repair loop can carry the message to the model.
 */
export function recordFrame(
  render: MotionFrameRenderer,
  input: {
    instance: import('../../core/types').MotionInstance;
    localTime: number;
    duration: number;
    width: number;
    height: number;
  },
): RecordingStats {
  const recorder = createRecordingContext(input.width, input.height);
  try {
    render({
      ctx: recorder.ctx,
      instance: input.instance,
      localTime: input.localTime,
      duration: input.duration,
      width: input.width,
      height: input.height,
    });
  } catch (error) {
    stats_recordError(recorder.stats, error);
  }
  return recorder.stats;
}

function stats_recordError(stats: RecordingStats, error: unknown): void {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  stats.errors.push(message);
}
