/**
 * Motion param schemas + coercion shared by templates, validation and the
 * catalog. A param is a typed key/value with a declared default and range; the
 * AI planner and the studio UI both edit the same declarations.
 *
 * Coercion here is total: it always returns a value of the declared type. The
 * richer validation (issues/warnings/repair) lives in validate.ts.
 */
import type { MotionInstance } from '../core/types';
import type { EaseName, MotionParam } from './types';
import { clamp } from './anim';

export type MotionParamValue = string | number | boolean;

/** Default palette: paper type on ink rules. Monochrome by design. */
export const DEFAULT_COLOR = '#F2F0EA';
export const DEFAULT_ACCENT = '#080808';
export const DEFAULT_TEXT_COLOR = DEFAULT_COLOR;

/** Default easing when an editor or AI omits `in` / `out`. */
export const DEFAULT_EASE_IN: EaseName = 'easeOut';
export const DEFAULT_EASE_OUT: EaseName = 'easeIn';

export type MotionAlign = 'left' | 'center' | 'right';

// ---------------------------------------------------------------------------
// declared param factory helpers
// ---------------------------------------------------------------------------

export function textParam(
  key: string,
  label: string,
  fallback: string,
): MotionParam {
  return { key, label, type: 'text', default: fallback };
}

export function numberParam(
  key: string,
  label: string,
  fallback: number,
  min: number,
  max: number,
  step = 1,
): MotionParam {
  return { key, label, type: 'number', default: fallback, min, max, step };
}

export function booleanParam(key: string, label: string, fallback: boolean): MotionParam {
  return { key, label, type: 'boolean', default: fallback };
}

export function colorParam(
  key = 'color',
  label = 'Type colour',
  fallback: string = DEFAULT_COLOR,
): MotionParam {
  return { key, label, type: 'color', default: fallback };
}

export function accentParam(
  key = 'accent',
  label = 'Ink / accent',
  fallback: string = DEFAULT_ACCENT,
): MotionParam {
  return { key, label, type: 'color', default: fallback };
}

export function selectParam(
  key: string,
  label: string,
  fallback: string,
  options: string[],
): MotionParam {
  return { key, label, type: 'select', default: fallback, options };
}

export function positionParam(fallback = 'center', options: string[] = ['top', 'center', 'bottom']): MotionParam {
  return selectParam('position', 'Position', fallback, options);
}

export function alignParam(
  fallback: MotionAlign = 'left',
  options: string[] = ['left', 'center', 'right'],
): MotionParam {
  return selectParam('align', 'Alignment', fallback, options);
}

// ---------------------------------------------------------------------------
// coercion
// ---------------------------------------------------------------------------

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const MAX_TEXT_LENGTH = 480;

/** True for the CSS colour shapes we accept (hex, rgb/hsl functions, a few names). */
export function isCssColor(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) return true;
  if (/^(?:rgb|rgba|hsl|hsla)\(\s*[0-9.%\s,/-]+\)$/i.test(trimmed)) return true;
  if (/^[a-z]{3,20}$/i.test(trimmed)) {
    return !['gradient', 'url', 'var', 'inherit', 'initial', 'unset'].includes(trimmed.toLowerCase());
  }
  return false;
}

function fallbackValue(param: MotionParam): MotionParamValue {
  const fallback = param.default;
  if (param.type === 'number') {
    const numeric = typeof fallback === 'number' ? fallback : Number(fallback);
    return Number.isFinite(numeric) ? numeric : 0;
  }
  if (param.type === 'boolean') return fallback === true || fallback === 'true';
  return String(fallback ?? '');
}

function coerceNumber(param: MotionParam, raw: unknown): number {
  const fallback = Number(fallbackValue(param));
  const numeric = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(numeric)) return fallback;
  let value = numeric;
  const min = param.min;
  const max = param.max;
  if (min !== undefined) value = Math.max(min, value);
  if (max !== undefined) value = Math.min(max, value);
  const step = param.step;
  if (step !== undefined && step > 0 && min !== undefined) {
    const snapped = min + Math.round((value - min) / step) * step;
    value = Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min, snapped));
    value = Number(value.toFixed(6));
  }
  return value;
}

/**
 * Coerce one raw value to the param's declared type. Never throws; invalid
 * values fall back to the declared default (validation reports the issue).
 */
export function coerceParamValue(param: MotionParam, raw: unknown): MotionParamValue {
  if (raw === undefined || raw === null) return fallbackValue(param);
  switch (param.type) {
    case 'text': {
      if (typeof raw === 'string') {
        return raw.replace(CONTROL_CHARS, '').slice(0, MAX_TEXT_LENGTH);
      }
      if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
      return fallbackValue(param);
    }
    case 'number':
      return coerceNumber(param, raw);
    case 'boolean': {
      if (typeof raw === 'boolean') return raw;
      if (typeof raw === 'number') return raw !== 0;
      if (typeof raw === 'string') {
        const value = raw.trim().toLowerCase();
        if (value === 'true' || value === '1' || value === 'yes' || value === 'on') return true;
        if (value === 'false' || value === '0' || value === 'no' || value === 'off') return false;
      }
      return fallbackValue(param);
    }
    case 'select': {
      const value = String(raw).trim();
      const options = param.options ?? [];
      if (options.includes(value)) return value;
      const caseInsensitive = options.find((option) => option.toLowerCase() === value.toLowerCase());
      if (caseInsensitive) return caseInsensitive;
      return fallbackValue(param);
    }
    case 'color': {
      const value = String(raw).trim();
      return isCssColor(value) ? value : fallbackValue(param);
    }
    default:
      return fallbackValue(param);
  }
}

/** The declared defaults of a template's param list. */
export function paramDefaults(params: readonly MotionParam[]): Record<string, MotionParamValue> {
  const defaults: Record<string, MotionParamValue> = {};
  for (const param of params) defaults[param.key] = coerceParamValue(param, undefined);
  return defaults;
}

// ---------------------------------------------------------------------------
// resolved params
// ---------------------------------------------------------------------------

/**
 * A safe view over an instance's params: declared params always resolve (to
 * clamped declared defaults if missing/invalid), unknown params are ignored by
 * templates. Drawing never crashes on a partial instance.
 */
export class ResolvedParams {
  private readonly values: Record<string, MotionParamValue>;

  constructor(values: Record<string, MotionParamValue>) {
    this.values = values;
  }

  raw(key: string): MotionParamValue | undefined {
    return this.values[key];
  }

  text(key: string, fallback = ''): string {
    const value = this.values[key];
    return typeof value === 'string' ? value : fallback;
  }

  number(key: string, fallback = 0): number {
    const value = this.values[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  bool(key: string, fallback = false): boolean {
    const value = this.values[key];
    return typeof value === 'boolean' ? value : fallback;
  }

  select(key: string, options: readonly string[], fallback: string): string {
    const value = this.values[key];
    return typeof value === 'string' && options.includes(value) ? value : fallback;
  }

  color(key: string, fallback: string): string {
    const value = this.values[key];
    return typeof value === 'string' && isCssColor(value) ? value : fallback;
  }
}

/** Resolve a (possibly partial) instance against declared params, defensively. */
export function resolveParams(
  instance: MotionInstance,
  params: readonly MotionParam[],
): ResolvedParams {
  const values: Record<string, MotionParamValue> = {};
  const provided = instance.params ?? {};
  for (const param of params) {
    const raw = Object.prototype.hasOwnProperty.call(provided, param.key)
      ? provided[param.key]
      : undefined;
    values[param.key] = coerceParamValue(param, raw);
  }
  return new ResolvedParams(values);
}

// ---------------------------------------------------------------------------
// shared style
// ---------------------------------------------------------------------------

export interface MotionBaseStyle {
  color: string;
  accent: string;
  align: MotionAlign;
  position: string;
}

const ALIGNS: readonly MotionAlign[] = ['left', 'center', 'right'];

/** Common colour/alignment/position style every template understands. */
export function baseStyle(
  instance: MotionInstance,
  defaults: Partial<MotionBaseStyle> = {},
): MotionBaseStyle {
  const params = instance.params ?? {};
  const color = typeof params.color === 'string' && isCssColor(params.color) ? params.color : defaults.color ?? DEFAULT_COLOR;
  const accent =
    typeof params.accent === 'string' && isCssColor(params.accent) ? params.accent : defaults.accent ?? DEFAULT_ACCENT;
  const alignValue = typeof params.align === 'string' ? params.align.toLowerCase() : '';
  const align = (ALIGNS as readonly string[]).includes(alignValue)
    ? (alignValue as MotionAlign)
    : defaults.align ?? 'left';
  const position =
    typeof params.position === 'string' && params.position.trim()
      ? params.position.trim()
      : defaults.position ?? 'center';
  return { color, accent, align, position };
}

/** Scale factor from the 1080px reference design (min(width, height) / 1080). */
export function motionScale(width: number, height: number): number {
  return clamp(Math.min(width, height) / 1080, 0.25, 4);
}
