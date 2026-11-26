/**
 * Mode 3 rasterizer: a deterministic, dependency-free SVG subset painted
 * straight onto a Canvas 2D context.
 *
 * Why a subset instead of `<foreignObject>`: a generated motion clip has to draw
 * the *same pixels* in the live preview, in the timeline thumbnail and inside the
 * WebCodecs MP4 export. Rasterising HTML through an `<img>` would be async, would
 * re-render differently per browser engine, and would silently draw nothing in
 * Node tests. A small, total SVG interpreter is synchronous, engine-independent
 * and testable.
 *
 * Supported: `svg`, `g`, `rect`, `circle`, `ellipse`, `line`, `polyline`,
 * `polygon`, `path`, `text`, `tspan`, `linearGradient`, `radialGradient` (via
 * `fill="url(#id)"`), presentation attributes, an inline `style` attribute,
 * `transform="translate() rotate() scale() matrix()"`, and the template
 * placeholders `{{param}}`, `{{progress}}`, `{{t}}`.
 *
 * Path commands: M L H V C S Q T Z (absolute and relative). Elliptical arcs are
 * approximated with a straight segment — documented, never silent: models are
 * told to prefer curves and primitives.
 */

export interface SvgRenderOptions {
  /** Design-space size the document is laid out in. */
  width: number;
  height: number;
  /** Seconds since the clip start (exposed to templates as {{t}}). */
  time?: number;
  /** 0..1 clip progress (exposed to templates as {{progress}}). */
  progress?: number;
  /** Clip parameters substituted into `{{key}}` placeholders. */
  params?: Record<string, string | number | boolean>;
  /** Draw-call ceiling so a pathological document can never hang a frame. */
  maxOps?: number;
}

/** Hard ceiling on painted primitives per frame. */
export const MAX_SVG_OPS = 4_000;

/* -------------------------------------------------------------------------- */
/* templating                                                                 */
/* -------------------------------------------------------------------------- */

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Math.round(value * 1000) / 1000);
}

/** Substitute `{{key}}`, `{{progress}}` and `{{t}}` placeholders. */
export function interpolateSvgTemplate(
  source: string,
  options: Pick<SvgRenderOptions, 'params' | 'progress' | 'time'> = {},
): string {
  const params = options.params ?? {};
  return source.replace(/\{\{\s*([\w.:-]+)\s*\}\}/g, (match, rawKey: string) => {
    if (rawKey === 'progress') return formatNumber(options.progress ?? 0);
    if (rawKey === 't') return formatNumber(options.time ?? 0);
    const value = params[rawKey];
    if (value === undefined || value === null) return match;
    if (typeof value === 'number') return formatNumber(value);
    return String(value);
  });
}

/* -------------------------------------------------------------------------- */
/* tiny XML tree                                                              */
/* -------------------------------------------------------------------------- */

export interface SvgElement {
  tag: string;
  attrs: Record<string, string>;
  children: SvgElement[];
  /** text content of text/tspan elements */
  text: string;
}

const TAG_PATTERN = /<(\/)?([A-Za-z][\w:.-]*)((?:\s+[^\s/>=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/)?>/g;
const ATTR_PATTERN = /([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!source) return attrs;
  ATTR_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_PATTERN.exec(source)) !== null) {
    const name = match[1];
    if (!name || name === '/') continue;
    attrs[name.toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

/** Parse an SVG document into a shallow element tree (total, never throws). */
export function parseSvg(source: string): SvgElement | null {
  const stack: SvgElement[] = [];
  let root: SvgElement | null = null;
  let cursor = 0;
  TAG_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushText = (raw: string) => {
    const text = decodeEntities(raw).trim();
    if (!text) return;
    const parent = stack[stack.length - 1];
    if (!parent) return;
    parent.text = parent.text ? `${parent.text} ${text}` : text;
  };

  while ((match = TAG_PATTERN.exec(source)) !== null) {
    if (match.index > cursor) pushText(source.slice(cursor, match.index));
    cursor = TAG_PATTERN.lastIndex;

    const closing = Boolean(match[1]);
    const tag = (match[2] ?? '').toLowerCase();
    const selfClosing = Boolean(match[4]) || closing;
    if (!tag) continue;

    if (closing) {
      // Pop up to the matching open tag; unmatched closers are ignored.
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index].tag === tag) {
          stack.length = index;
          break;
        }
      }
      continue;
    }

    const element: SvgElement = { tag, attrs: parseAttrs(match[3] ?? ''), children: [], text: '' };
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.children.push(element);
    } else if (!root) {
      root = element;
    }
    if (!selfClosing) stack.push(element);
  }

  return root;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_all, code: string) => String.fromCodePoint(Number(code) || 32))
    .replace(/&amp;/g, '&');
}

/* -------------------------------------------------------------------------- */
/* numbers, colours, paint                                                    */
/* -------------------------------------------------------------------------- */

function num(value: string | undefined, fallback = 0): number {
  if (!value) return fallback;
  const cleaned = value.trim();
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Length in user units; percentages resolve against `relative`. */
function length(value: string | undefined, relative: number, fallback = 0): number {
  if (!value) return fallback;
  const cleaned = value.trim();
  if (cleaned.endsWith('%')) {
    const pct = Number.parseFloat(cleaned.slice(0, -1));
    return Number.isFinite(pct) ? (pct / 100) * relative : fallback;
  }
  return num(cleaned, fallback);
}

interface Paint {
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  opacity: number;
  fillOpacity: number;
  strokeOpacity: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
}

function styleMap(element: SvgElement): Record<string, string> {
  const out: Record<string, string> = {};
  const inline = element.attrs.style;
  if (!inline) return out;
  for (const part of inline.split(';')) {
    const [rawKey, ...rest] = part.split(':');
    if (!rawKey || rest.length === 0) continue;
    out[rawKey.trim().toLowerCase()] = rest.join(':').trim();
  }
  return out;
}

function resolvePaint(element: SvgElement, inherited: Paint, gradients: Map<string, SvgElement>): Paint {
  const style = styleMap(element);
  const attr = (key: string): string | undefined => style[key] ?? element.attrs[key];

  const fillAttr = attr('fill');
  const strokeAttr = attr('stroke');
  const paint: Paint = { ...inherited };

  if (fillAttr !== undefined) {
    paint.fill = fillAttr === 'none' ? null : resolveGradientRef(fillAttr, gradients) ?? fillAttr;
  }
  if (strokeAttr !== undefined) {
    paint.stroke = strokeAttr === 'none' ? null : resolveGradientRef(strokeAttr, gradients) ?? strokeAttr;
  }
  const strokeWidth = attr('stroke-width');
  if (strokeWidth !== undefined) paint.strokeWidth = num(strokeWidth, inherited.strokeWidth);
  const opacity = attr('opacity');
  if (opacity !== undefined) paint.opacity = clamp01(num(opacity, 1));
  const fillOpacity = attr('fill-opacity');
  if (fillOpacity !== undefined) paint.fillOpacity = clamp01(num(fillOpacity, 1));
  const strokeOpacity = attr('stroke-opacity');
  if (strokeOpacity !== undefined) paint.strokeOpacity = clamp01(num(strokeOpacity, 1));
  const cap = attr('stroke-linecap');
  if (cap === 'round' || cap === 'square' || cap === 'butt') paint.lineCap = cap;
  const join = attr('stroke-linejoin');
  if (join === 'round' || join === 'bevel' || join === 'miter') paint.lineJoin = join;
  return paint;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** `url(#id)` -> a gradient marker the painter resolves against the live ctx. */
function resolveGradientRef(value: string, gradients: Map<string, SvgElement>): string | null {
  const match = /^url\(\s*#([^)\s]+)\s*\)$/.exec(value.trim());
  if (!match) return null;
  const element = gradients.get(match[1]);
  if (!element) return null;
  return `__gradient__${match[1]}`;
}

/* -------------------------------------------------------------------------- */
/* transforms                                                                 */
/* -------------------------------------------------------------------------- */

function applyTransform(ctx: CanvasRenderingContext2D, transform: string | undefined): void {
  if (!transform) return;
  const canTransform = typeof ctx.transform === 'function';
  const pattern = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(transform)) !== null) {
    const values = match[2]
      .split(/[\s,]+/)
      .map((part) => Number.parseFloat(part))
      .filter((value) => Number.isFinite(value));
    switch (match[1]) {
      case 'matrix':
        if (canTransform && values.length >= 6) {
          ctx.transform(values[0], values[1], values[2], values[3], values[4], values[5]);
        }
        break;
      case 'translate':
        ctx.translate(values[0] ?? 0, values[1] ?? 0);
        break;
      case 'scale':
        ctx.scale(values[0] ?? 1, values[1] ?? values[0] ?? 1);
        break;
      case 'rotate': {
        const radians = ((values[0] ?? 0) * Math.PI) / 180;
        if (values.length >= 3) {
          ctx.translate(values[1], values[2]);
          ctx.rotate(radians);
          ctx.translate(-values[1], -values[2]);
        } else {
          ctx.rotate(radians);
        }
        break;
      }
      case 'skewX':
        if (canTransform) ctx.transform(1, 0, Math.tan(((values[0] ?? 0) * Math.PI) / 180), 1, 0, 0);
        break;
      case 'skewY':
        if (canTransform) ctx.transform(1, Math.tan(((values[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0);
        break;
      default:
        break;
    }
  }
}

/**
 * Curve calls guarded per canvas implementation.
 *
 * Real browser canvases have every path call; the software/recording contexts
 * used by tests and the frame validator may not. Degrading a curve to a line
 * keeps the frame drawable instead of losing the whole document to a throw.
 */
function curveTo(
  ctx: CanvasRenderingContext2D,
  control1X: number,
  control1Y: number,
  control2X: number,
  control2Y: number,
  x: number,
  y: number,
): void {
  if (typeof ctx.bezierCurveTo === 'function') {
    ctx.bezierCurveTo(control1X, control1Y, control2X, control2Y, x, y);
    return;
  }
  ctx.lineTo(x, y);
}

function quadTo(
  ctx: CanvasRenderingContext2D,
  controlX: number,
  controlY: number,
  x: number,
  y: number,
): void {
  if (typeof ctx.quadraticCurveTo === 'function') {
    ctx.quadraticCurveTo(controlX, controlY, x, y);
    return;
  }
  ctx.lineTo(x, y);
}

/* -------------------------------------------------------------------------- */
/* path data                                                                  */
/* -------------------------------------------------------------------------- */

interface PathBuild {
  commands: Array<{ type: string; values: number[] }>;
}

const PATH_TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;

function tokenizePath(data: string): PathBuild {
  const commands: PathBuild['commands'] = [];
  let current: { type: string; values: number[] } | null = null;
  let match: RegExpExecArray | null;
  PATH_TOKEN.lastIndex = 0;
  while ((match = PATH_TOKEN.exec(data)) !== null) {
    if (match[1]) {
      current = { type: match[1], values: [] };
      commands.push(current);
    } else if (match[2] && current) {
      current.values.push(Number.parseFloat(match[2]));
    }
  }
  return { commands };
}

/** Paint a path `d` attribute. Returns false when nothing was drawn. */
export function traceSvgPath(ctx: CanvasRenderingContext2D, data: string): boolean {
  const { commands } = tokenizePath(data);
  if (commands.length === 0) return false;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastControlX = 0;
  let lastControlY = 0;
  let drew = false;
  ctx.beginPath();

  for (const command of commands) {
    const type = command.type;
    const relative = type === type.toLowerCase();
    const upper = type.toUpperCase();
    const v = command.values;
    const absolute = (x: number, y: number): [number, number] =>
      relative ? [cx + x, cy + y] : [x, y];

    switch (upper) {
      case 'M': {
        for (let index = 0; index + 1 < v.length; index += 2) {
          const [x, y] = absolute(v[index], v[index + 1]);
          if (index === 0) {
            ctx.moveTo(x, y);
            startX = x;
            startY = y;
            drew = true;
          } else {
            ctx.lineTo(x, y);
          }
          cx = x;
          cy = y;
        }
        break;
      }
      case 'L': {
        for (let index = 0; index + 1 < v.length; index += 2) {
          const [x, y] = absolute(v[index], v[index + 1]);
          ctx.lineTo(x, y);
          cx = x;
          cy = y;
          drew = true;
        }
        break;
      }
      case 'H': {
        for (const value of v) {
          const x = relative ? cx + value : value;
          ctx.lineTo(x, cy);
          cx = x;
          drew = true;
        }
        break;
      }
      case 'V': {
        for (const value of v) {
          const y = relative ? cy + value : value;
          ctx.lineTo(cx, y);
          cy = y;
          drew = true;
        }
        break;
      }
      case 'C': {
        for (let index = 0; index + 5 < v.length; index += 6) {
          const [x1, y1] = absolute(v[index], v[index + 1]);
          const [x2, y2] = absolute(v[index + 2], v[index + 3]);
          const [x, y] = absolute(v[index + 4], v[index + 5]);
          curveTo(ctx, x1, y1, x2, y2, x, y);
          lastControlX = x2;
          lastControlY = y2;
          cx = x;
          cy = y;
          drew = true;
        }
        break;
      }
      case 'S': {
        for (let index = 0; index + 3 < v.length; index += 4) {
          const reflectedX = 2 * cx - lastControlX;
          const reflectedY = 2 * cy - lastControlY;
          const [x2, y2] = absolute(v[index], v[index + 1]);
          const [x, y] = absolute(v[index + 2], v[index + 3]);
          curveTo(ctx, reflectedX, reflectedY, x2, y2, x, y);
          lastControlX = x2;
          lastControlY = y2;
          cx = x;
          cy = y;
          drew = true;
        }
        break;
      }
      case 'Q': {
        for (let index = 0; index + 3 < v.length; index += 4) {
          const [qx, qy] = absolute(v[index], v[index + 1]);
          const [x, y] = absolute(v[index + 2], v[index + 3]);
          quadTo(ctx, qx, qy, x, y);
          lastControlX = qx;
          lastControlY = qy;
          cx = x;
          cy = y;
          drew = true;
        }
        break;
      }
      case 'T': {
        for (let index = 0; index + 1 < v.length; index += 2) {
          const reflectedX = 2 * cx - lastControlX;
          const reflectedY = 2 * cy - lastControlY;
          const [x, y] = absolute(v[index], v[index + 1]);
          quadTo(ctx, reflectedX, reflectedY, x, y);
          lastControlX = reflectedX;
          lastControlY = reflectedY;
          cx = x;
          cy = y;
          drew = true;
        }
        break;
      }
      case 'A': {
        // Elliptical arcs fall back to a straight segment (documented limit).
        for (let index = 0; index + 6 < v.length; index += 7) {
          const [x, y] = absolute(v[index + 5], v[index + 6]);
          ctx.lineTo(x, y);
          cx = x;
          cy = y;
          drew = true;
        }
        break;
      }
      case 'Z': {
        ctx.closePath();
        cx = startX;
        cy = startY;
        drew = true;
        break;
      }
      default:
        break;
    }
  }
  return drew;
}

/* -------------------------------------------------------------------------- */
/* painter                                                                    */
/* -------------------------------------------------------------------------- */

interface PaintState {
  width: number;
  height: number;
  opCount: number;
  maxOps: number;
  gradients: Map<string, SvgElement>;
  completed?: boolean;
}

function paintGradient(
  ctx: CanvasRenderingContext2D,
  state: PaintState,
  element: SvgElement,
  fill: string,
): string | CanvasGradient | null {
  const id = fill.replace('__gradient__', '');
  const def = state.gradients.get(id);
  if (!def) return null;
  const stops: Array<{ offset: number; color: string; opacity: number }> = [];
  for (const child of def.children) {
    if (child.tag !== 'stop') continue;
    const style = styleMap(child);
    const rawOffset = child.attrs.offset ?? '0';
    const offset = rawOffset.trim().endsWith('%') ? clamp01(num(rawOffset) / 100) : clamp01(num(rawOffset));
    const color = style['stop-color'] ?? child.attrs['stop-color'] ?? '#000000';
    const stopOpacity = clamp01(num(style['stop-opacity'] ?? child.attrs['stop-opacity'], 1));
    stops.push({ offset, color, opacity: stopOpacity });
  }
  if (stops.length === 0) return null;
  stops.sort((a, b) => a.offset - b.offset);

  let gradient: CanvasGradient;
  // SVG gradient coordinates are fractions of the object's bounding box unless
  // `gradientUnits="userSpaceOnUse"` opts into user units.
  const userSpace = (def.attrs.gradientunits ?? '').toLowerCase() === 'userspaceonuse';
  const coordinate = (raw: string | undefined, axis: 'x' | 'y', fallback: number): number => {
    if (raw === undefined) return fallback;
    const trimmed = raw.trim();
    if (trimmed.endsWith('%')) return (num(trimmed) / 100) * (axis === 'x' ? state.width : state.height);
    const parsed = num(trimmed, NaN);
    if (!Number.isFinite(parsed)) return fallback;
    if (userSpace) return parsed;
    return parsed * (axis === 'x' ? state.width : state.height);
  };

  if (def.tag === 'radialgradient' && typeof ctx.createRadialGradient === 'function') {
    const cx = coordinate(def.attrs.cx, 'x', state.width / 2);
    const cy = coordinate(def.attrs.cy, 'y', state.height / 2);
    const r = coordinate(def.attrs.r, 'x', Math.max(state.width, state.height) / 2);
    gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(0.001, r));
  } else if (def.tag === 'radialgradient') {
    // No radial support on this canvas (software/validator contexts): fall back
    // to a linear sweep between the same stops rather than dropping the paint.
    gradient = ctx.createLinearGradient(0, 0, state.width, state.height);
  } else {
    const x1 = coordinate(def.attrs.x1, 'x', 0);
    const y1 = coordinate(def.attrs.y1, 'y', 0);
    const x2 = coordinate(def.attrs.x2, 'x', state.width);
    const y2 = coordinate(def.attrs.y2, 'y', 0);
    gradient = ctx.createLinearGradient(x1, y1, x2, y2);
  }
  for (const stop of stops) {
    gradient.addColorStop(stop.offset, withAlpha(stop.color, stop.opacity));
  }
  return gradient;
}

/** Append an alpha channel to a colour without needing DOM colour parsing. */
export function withAlpha(color: string, alpha: number): string {
  if (alpha >= 1) return color;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    const raw = hex[1];
    const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
    const r = Number.parseInt(full.slice(0, 2), 16);
    const g = Number.parseInt(full.slice(2, 4), 16);
    const b = Number.parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(color.trim());
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length >= 3) {
      return `rgba(${Number.parseFloat(parts[0])}, ${Number.parseFloat(parts[1])}, ${Number.parseFloat(parts[2])}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
    }
  }
  return color;
}

function fillWith(
  ctx: CanvasRenderingContext2D,
  state: PaintState,
  paint: Paint,
  fill: string | null,
): void {
  if (!fill) {
    ctx.fillStyle = 'rgba(0,0,0,0)';
    return;
  }
  if (fill.startsWith('__gradient__')) {
    const gradient = paintGradient(ctx, state, state.gradients.get(fill.replace('__gradient__', ''))!, fill);
    ctx.fillStyle = gradient ?? 'transparent';
    return;
  }
  ctx.fillStyle = withAlpha(fill, paint.fillOpacity * paint.opacity);
}

function strokeWith(
  ctx: CanvasRenderingContext2D,
  state: PaintState,
  paint: Paint,
): boolean {
  if (!paint.stroke) return false;
  if (paint.stroke.startsWith('__gradient__')) {
    const gradient = paintGradient(ctx, state, state.gradients.get(paint.stroke.replace('__gradient__', ''))!, paint.stroke);
    ctx.strokeStyle = gradient ?? 'transparent';
  } else {
    ctx.strokeStyle = withAlpha(paint.stroke, paint.strokeOpacity * paint.opacity);
  }
  ctx.lineWidth = Math.max(0, paint.strokeWidth);
  ctx.lineCap = paint.lineCap;
  ctx.lineJoin = paint.lineJoin;
  if (ctx.lineWidth <= 0) return false;
  ctx.stroke();
  return true;
}

function fillRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  rx: number,
  ry: number,
): void {
  ctx.beginPath();
  if (rx > 0 || ry > 0) {
    const radiusX = Math.min(Math.abs(width) / 2, rx);
    const radiusY = Math.min(Math.abs(height) / 2, ry);
    const right = x + width;
    const bottom = y + height;
    ctx.moveTo(x + radiusX, y);
    ctx.lineTo(right - radiusX, y);
    quadTo(ctx, right, y, right, y + radiusY);
    ctx.lineTo(right, bottom - radiusY);
    quadTo(ctx, right, bottom, right - radiusX, bottom);
    ctx.lineTo(x + radiusX, bottom);
    quadTo(ctx, x, bottom, x, bottom - radiusY);
    ctx.lineTo(x, y + radiusY);
    quadTo(ctx, x, y, x + radiusX, y);
  } else {
    ctx.rect(x, y, width, height);
  }
  ctx.closePath();
}

function paintText(
  ctx: CanvasRenderingContext2D,
  state: PaintState,
  element: SvgElement,
  paint: Paint,
): void {
  const style = styleMap(element);
  const attr = (key: string): string | undefined => style[key] ?? element.attrs[key];
  const fontSize = length(attr('font-size'), state.height, state.height * 0.06);
  const family = attr('font-family') ?? "'Bricolage Grotesque Variable', system-ui, sans-serif";
  const weight = attr('font-weight') ?? '600';
  const anchor = attr('text-anchor') ?? 'start';
  const letterSpacing = num(attr('letter-spacing'), 0);
  const x = length(element.attrs.x, state.width, 0);
  const y = length(element.attrs.y, state.height, 0);
  ctx.font = `${weight} ${Math.max(1, fontSize)}px ${family}`;
  ctx.textAlign = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = `${letterSpacing}px`;

  const content = element.text.trim();
  fillWith(ctx, state, paint, paint.fill);
  if (content && paint.fill) ctx.fillText(content, x, y);
  if (content && paint.stroke) {
    ctx.lineWidth = Math.max(0, paint.strokeWidth);
    if (ctx.lineWidth > 0 && typeof ctx.strokeText === 'function') {
      ctx.strokeStyle = paint.stroke.startsWith('__gradient__')
        ? withAlpha('#000000', 0)
        : withAlpha(paint.stroke, paint.strokeOpacity * paint.opacity);
      if (!paint.stroke.startsWith('__gradient__')) ctx.strokeText(content, x, y);
    }
  }
  ctx.letterSpacing = '0px';

  // tspan children carry their own y offsets for multi-line labels.
  for (const child of element.children) {
    if (child.tag !== 'tspan') continue;
    const childText = child.text.trim();
    if (!childText) continue;
    const childPaint = resolvePaint(child, paint, state.gradients);
    const childX = child.attrs.x !== undefined ? length(child.attrs.x, state.width, x) : x;
    const childY = child.attrs.y !== undefined ? length(child.attrs.y, state.height, y) : y;
    fillWith(ctx, state, childPaint, childPaint.fill);
    if (childPaint.fill) ctx.fillText(childText, childX, childY);
  }
}

function paintElement(
  ctx: CanvasRenderingContext2D,
  state: PaintState,
  element: SvgElement,
  inherited: Paint,
): void {
  if (state.opCount >= state.maxOps) return;
  const tag = element.tag;

  if (tag === 'defs' || tag === 'lineargradient' || tag === 'radialgradient' || tag === 'title' || tag === 'desc') {
    return;
  }

  const paint = resolvePaint(element, inherited, state.gradients);
  ctx.save();
  applyTransform(ctx, element.attrs.transform);

  switch (tag) {
    case 'svg':
    case 'g':
    case 'symbol':
      for (const child of element.children) paintElement(ctx, state, child, paint);
      break;
    case 'rect': {
      const width = length(element.attrs.width, state.width, 0);
      const height = length(element.attrs.height, state.height, 0);
      const x = length(element.attrs.x, state.width, 0);
      const y = length(element.attrs.y, state.height, 0);
      const rx = length(element.attrs.rx, state.width, 0);
      const ry = element.attrs.ry !== undefined ? length(element.attrs.ry, state.height, rx) : rx;
      fillRectPath(ctx, x, y, width, height, rx, ry);
      state.opCount += 1;
      if (paint.fill) {
        fillWith(ctx, state, paint, paint.fill);
        ctx.fill();
      }
      strokeWith(ctx, state, paint);
      break;
    }
    case 'circle':
    case 'ellipse': {
      const cx = length(element.attrs.cx, state.width, 0);
      const cy = length(element.attrs.cy, state.height, 0);
      const rx =
        tag === 'circle'
          ? length(element.attrs.r, state.width, 0)
          : length(element.attrs.rx, state.width, 0);
      const ry =
        tag === 'circle'
          ? length(element.attrs.r, state.height, 0)
          : length(element.attrs.ry, state.height, 0);
      if (rx <= 0 || ry <= 0) break;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.abs(rx), Math.abs(ry), 0, 0, Math.PI * 2);
      state.opCount += 1;
      if (paint.fill) {
        fillWith(ctx, state, paint, paint.fill);
        ctx.fill();
      }
      strokeWith(ctx, state, paint);
      break;
    }
    case 'line': {
      const x1 = length(element.attrs.x1, state.width, 0);
      const y1 = length(element.attrs.y1, state.height, 0);
      const x2 = length(element.attrs.x2, state.width, 0);
      const y2 = length(element.attrs.y2, state.height, 0);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      state.opCount += 1;
      strokeWith(ctx, state, paint);
      break;
    }
    case 'polyline':
    case 'polygon': {
      const points = (element.attrs.points ?? '')
        .split(/[\s,]+/)
        .map((part) => Number.parseFloat(part))
        .filter((value) => Number.isFinite(value));
      if (points.length < 4) break;
      ctx.beginPath();
      ctx.moveTo(points[0], points[1]);
      for (let index = 2; index + 1 < points.length; index += 2) ctx.lineTo(points[index], points[index + 1]);
      if (tag === 'polygon') ctx.closePath();
      state.opCount += 1;
      if (paint.fill && tag === 'polygon') {
        fillWith(ctx, state, paint, paint.fill);
        ctx.fill();
      }
      strokeWith(ctx, state, paint);
      break;
    }
    case 'path': {
      const drew = traceSvgPath(ctx, element.attrs.d ?? '');
      if (!drew) break;
      state.opCount += 1;
      if (paint.fill) {
        fillWith(ctx, state, paint, paint.fill);
        ctx.fill();
      }
      strokeWith(ctx, state, paint);
      break;
    }
    case 'text': {
      paintText(ctx, state, element, paint);
      state.opCount += 1;
      break;
    }
    case 'use': {
      // `use` needs the referenced node; resolve one level through the tree.
      break;
    }
    default: {
      for (const child of element.children) paintElement(ctx, state, child, paint);
      break;
    }
  }

  ctx.restore();
}

function collectGradients(root: SvgElement, into: Map<string, SvgElement>): void {
  if (root.tag === 'lineargradient' || root.tag === 'radialgradient') {
    const id = root.attrs.id;
    if (id) into.set(id, root);
  }
  for (const child of root.children) collectGradients(child, into);
}

/**
 * Paint an SVG document into `(0, 0, options.width, options.height)` of `ctx`.
 *
 * Total: malformed markup, unknown elements and runaway documents paint what
 * they can and never throw or hang a frame.
 */
export function renderSvgDocument(
  ctx: CanvasRenderingContext2D,
  source: string,
  options: SvgRenderOptions,
): boolean {
  const width = Number.isFinite(options.width) && options.width > 0 ? options.width : 1920;
  const height = Number.isFinite(options.height) && options.height > 0 ? options.height : 1080;
  const interpolated = interpolateSvgTemplate(source, options);
  const root = parseSvg(interpolated);
  if (!root) return false;

  const gradients = new Map<string, SvgElement>();
  collectGradients(root, gradients);

  const state: PaintState = {
    width,
    height,
    opCount: 0,
    maxOps: Math.max(1, options.maxOps ?? MAX_SVG_OPS),
    gradients,
  };

  // A viewBox on the root maps the author's coordinate space onto our frame.
  const viewBox = root.attrs.viewbox ?? root.attrs.viewBox;
  ctx.save();
  if (viewBox) {
    const [minX, minY, boxWidth, boxHeight] = viewBox
      .split(/[\s,]+/)
      .map((part) => Number.parseFloat(part));
    if (
      Number.isFinite(minX) &&
      Number.isFinite(minY) &&
      Number.isFinite(boxWidth) &&
      Number.isFinite(boxHeight) &&
      boxWidth > 0 &&
      boxHeight > 0
    ) {
      const scale = Math.min(width / boxWidth, height / boxHeight);
      const offsetX = (width - boxWidth * scale) / 2 - minX * scale;
      const offsetY = (height - boxHeight * scale) / 2 - minY * scale;
      ctx.translate(offsetX, offsetY);
      ctx.scale(scale, scale);
      state.width = boxWidth;
      state.height = boxHeight;
    }
  }

  const basePaint: Paint = {
    fill: '#f3ede4',
    stroke: null,
    strokeWidth: 1,
    opacity: 1,
    fillOpacity: 1,
    strokeOpacity: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
  };

  try {
    for (const child of root.children) paintElement(ctx, state, child, basePaint);
    if (root.children.length === 0) paintElement(ctx, state, root, basePaint);
  } catch {
    // A malformed document paints what it can; the frame stays renderable.
  } finally {
    ctx.restore();
  }

  return state.opCount > 0;
}