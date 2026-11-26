/**
 * 5 React-Bits-inspired deterministic Canvas-2D SVG & vector draw primitives.
 *
 * Includes `parseSvgPath` + `drawSvgPath` supporting M/m, L/l, H/h, V/v,
 * C/c, S/s, Q/q, T/t, Z/z with progressive arc-length stroke draw-on.
 */
import type { MotionSceneTheme } from '../../core/types';
import {
  clamp,
  clamp01,
  lerp,
  rbCreateRng,
  rbFillCircle,
  rbNum,
  rbResolveTheme,
  rbStr,
  rbStrokeLine,
  rbUnit,
  withAlpha,
  type ReactBitsStage,
} from './common';

export interface SvgPoint {
  x: number;
  y: number;
}

export interface SvgPolyline {
  points: SvgPoint[];
  closed: boolean;
  length: number;
}

export interface RbSvgPathOptions {
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  progress?: number;
  stroke?: string | null;
  fill?: string | null;
  lineWidth?: number;
  alpha?: number;
  fillFade?: boolean;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbBlobOptions {
  x?: number;
  y?: number;
  radius?: number;
  time?: number;
  progress?: number;
  seed?: number;
  color?: string;
  stroke?: string | null;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbRibbonsOptions {
  time?: number;
  progress?: number;
  count?: number;
  color?: string;
  secondaryColor?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbCrosshairOptions {
  x?: number;
  y?: number;
  radius?: number;
  progress?: number;
  time?: number;
  color?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

export interface RbSparkBurstOptions {
  x?: number;
  y?: number;
  radius?: number;
  count?: number;
  progress?: number;
  seed?: number;
  color?: string;
  alpha?: number;
  theme?: Partial<MotionSceneTheme>;
}

// ---------------------------------------------------------------------------
// SVG Path parser + polyline flattener (M/L/H/V/C/S/Q/T/Z)
// ---------------------------------------------------------------------------

const SVG_TOKEN_RE = /([a-zA-Z])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g;

function sampleQuadratic(p0: SvgPoint, p1: SvgPoint, p2: SvgPoint, steps = 12): SvgPoint[] {
  const out: SvgPoint[] = [];
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const mt = 1 - t;
    out.push({
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    });
  }
  return out;
}

function sampleCubic(p0: SvgPoint, p1: SvgPoint, p2: SvgPoint, p3: SvgPoint, steps = 16): SvgPoint[] {
  const out: SvgPoint[] = [];
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    out.push({
      x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
      y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
    });
  }
  return out;
}

function polylineLength(pts: SvgPoint[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return total;
}

/**
 * Parse an SVG `d` path string (`M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, Z/z`)
 * into flattened polylines with precomputed arc lengths.
 */
export function parseSvgPath(d: string): SvgPolyline[] {
  if (typeof d !== 'string' || !d.trim()) return [];
  const tokens: string[] = [];
  SVG_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SVG_TOKEN_RE.exec(d)) !== null) {
    tokens.push(match[0]);
  }

  const subpaths: SvgPolyline[] = [];
  let current: SvgPoint[] = [];
  let closed = false;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCmd = '';
  let lastC2: SvgPoint | null = null;
  let lastQ1: SvgPoint | null = null;
  let idx = 0;

  const flush = (): void => {
    if (current.length > 0) {
      subpaths.push({
        points: current,
        closed,
        length: polylineLength(current),
      });
    }
    current = [];
    closed = false;
  };

  const hasNum = (): boolean => idx < tokens.length && !/^[a-zA-Z]$/.test(tokens[idx]);
  const nextNum = (): number => {
    const val = Number.parseFloat(tokens[idx++] ?? '0');
    return Number.isFinite(val) ? val : 0;
  };

  let cmd = '';
  while (idx < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[idx])) {
      cmd = tokens[idx++];
    } else if (!cmd) {
      idx += 1;
      continue;
    }

    const rel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'Z') {
      if (current.length > 0) {
        current.push({ x: sx, y: sy });
        cx = sx;
        cy = sy;
        closed = true;
      }
      lastCmd = upper;
      lastC2 = null;
      lastQ1 = null;
      cmd = '';
      continue;
    }

    if (upper === 'M') {
      let first = true;
      while (hasNum()) {
        const nx = nextNum() + (rel ? cx : 0);
        const ny = nextNum() + (rel ? cy : 0);
        if (first) {
          flush();
          cx = nx;
          cy = ny;
          sx = nx;
          sy = ny;
          current.push({ x: cx, y: cy });
          first = false;
          // Implicit subsequent pairs in M/m behave as L/l per SVG spec
          cmd = rel ? 'l' : 'L';
        } else {
          cx = nx;
          cy = ny;
          current.push({ x: cx, y: cy });
        }
      }
      lastCmd = 'M';
      lastC2 = null;
      lastQ1 = null;
      continue;
    }

    if (upper === 'L') {
      while (hasNum()) {
        cx = nextNum() + (rel ? cx : 0);
        cy = nextNum() + (rel ? cy : 0);
        if (current.length === 0) current.push({ x: cx, y: cy });
        else current.push({ x: cx, y: cy });
      }
      lastCmd = upper;
      lastC2 = null;
      lastQ1 = null;
      continue;
    }

    if (upper === 'H') {
      while (hasNum()) {
        cx = nextNum() + (rel ? cx : 0);
        current.push({ x: cx, y: cy });
      }
      lastCmd = upper;
      lastC2 = null;
      lastQ1 = null;
      continue;
    }

    if (upper === 'V') {
      while (hasNum()) {
        cy = nextNum() + (rel ? cy : 0);
        current.push({ x: cx, y: cy });
      }
      lastCmd = upper;
      lastC2 = null;
      lastQ1 = null;
      continue;
    }

    if (upper === 'C') {
      while (hasNum()) {
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x2 = nextNum() + (rel ? cx : 0);
        const y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        const pts = sampleCubic({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y });
        current.push(...pts);
        cx = x;
        cy = y;
        lastC2 = { x: x2, y: y2 };
      }
      lastCmd = upper;
      lastQ1 = null;
      continue;
    }

    if (upper === 'S') {
      while (hasNum()) {
        const rx = lastCmd === 'C' || lastCmd === 'S' ? 2 * cx - (lastC2?.x ?? cx) : cx;
        const ry = lastCmd === 'C' || lastCmd === 'S' ? 2 * cy - (lastC2?.y ?? cy) : cy;
        const x2 = nextNum() + (rel ? cx : 0);
        const y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        const pts = sampleCubic({ x: cx, y: cy }, { x: rx, y: ry }, { x: x2, y: y2 }, { x, y });
        current.push(...pts);
        cx = x;
        cy = y;
        lastC2 = { x: x2, y: y2 };
        lastCmd = upper;
      }
      lastQ1 = null;
      continue;
    }

    if (upper === 'Q') {
      while (hasNum()) {
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        const pts = sampleQuadratic({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y });
        current.push(...pts);
        cx = x;
        cy = y;
        lastQ1 = { x: x1, y: y1 };
      }
      lastCmd = upper;
      lastC2 = null;
      continue;
    }

    if (upper === 'T') {
      while (hasNum()) {
        const rx = lastCmd === 'Q' || lastCmd === 'T' ? 2 * cx - (lastQ1?.x ?? cx) : cx;
        const ry = lastCmd === 'Q' || lastCmd === 'T' ? 2 * cy - (lastQ1?.y ?? cy) : cy;
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        const pts = sampleQuadratic({ x: cx, y: cy }, { x: rx, y: ry }, { x, y });
        current.push(...pts);
        cx = x;
        cy = y;
        lastQ1 = { x: rx, y: ry };
        lastCmd = upper;
      }
      lastC2 = null;
      continue;
    }

    // Unsupported command: advance past numeric args safely
    while (hasNum()) nextNum();
  }

  flush();
  return subpaths;
}

/** 1. svgPath: parse SVG path string and draw progressively with `progress`. */
export function drawSvgPath(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  d: string,
  options: RbSvgPathOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const subpaths = parseSvgPath(d);
  if (subpaths.length === 0) return;

  const progress = clamp01(rbNum(options.progress, 1));
  if (progress <= 0) return;

  const x = rbNum(options.x, 0);
  const y = rbNum(options.y, 0);
  const scale = rbNum(options.scale, 1);
  const rot = (rbNum(options.rotation, 0) * Math.PI) / 180;
  const alpha = clamp01(rbNum(options.alpha, 1));
  const stroke = options.stroke === null ? null : rbStr(options.stroke, theme.accent);
  const fill = options.fill ? rbStr(options.fill, '') : null;
  const lineWidth = Math.max(1, rbNum(options.lineWidth, 4 * rbUnit(stage)));
  const totalLen = subpaths.reduce((sum, sp) => sum + sp.length, 0);
  let remaining = totalLen * progress;

  ctx.save();
  if (x !== 0 || y !== 0) ctx.translate(x, y);
  if (rot !== 0) ctx.rotate(rot);
  if (scale !== 1) ctx.scale(scale, scale);

  if (fill && (options.fillFade === false || progress > 0.55)) {
    const fillAlpha = options.fillFade === false ? alpha : alpha * clamp01((progress - 0.55) / 0.45);
    ctx.save();
    ctx.fillStyle = withAlpha(fill, fillAlpha);
    ctx.beginPath();
    for (const sp of subpaths) {
      if (sp.points.length < 3) continue;
      ctx.moveTo(sp.points[0].x, sp.points[0].y);
      for (let i = 1; i < sp.points.length; i += 1) {
        ctx.lineTo(sp.points[i].x, sp.points[i].y);
      }
      if (sp.closed) ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  }

  if (stroke && remaining > 0) {
    ctx.strokeStyle = withAlpha(stroke, alpha);
    ctx.lineWidth = lineWidth / Math.max(0.05, Math.abs(scale));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const sp of subpaths) {
      if (sp.points.length < 2 || remaining <= 0) break;
      ctx.beginPath();
      ctx.moveTo(sp.points[0].x, sp.points[0].y);
      let drawn = false;
      for (let i = 1; i < sp.points.length; i += 1) {
        const a = sp.points[i - 1];
        const b = sp.points[i];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen <= 0.0001) continue;
        if (remaining >= segLen) {
          ctx.lineTo(b.x, b.y);
          remaining -= segLen;
          drawn = true;
        } else {
          const frac = remaining / segLen;
          ctx.lineTo(lerp(a.x, b.x, frac), lerp(a.y, b.y, frac));
          remaining = 0;
          drawn = true;
          break;
        }
      }
      if (drawn) ctx.stroke();
    }
  }

  ctx.restore();
}

/** 2. Organic animated harmonic blob shape. */
export function drawBlob(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbBlobOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const cx = rbNum(options.x, stage.cx);
  const cy = rbNum(options.y, stage.cy);
  const radius = Math.max(8, rbNum(options.radius, Math.min(stage.width, stage.height) * 0.22));
  const t = rbNum(options.time, rbNum(options.progress, 0) * 6);
  const seed = Math.floor(rbNum(options.seed, 13));
  const color = rbStr(options.color, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 0.28));
  const steps = 36;

  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const ang = (i / steps) * Math.PI * 2;
    const wobble =
      1 +
      0.14 * Math.sin(ang * 3 + t * 1.4 + seed) +
      0.08 * Math.cos(ang * 5 - t * 1.9 + seed * 0.7);
    const px = cx + Math.cos(ang) * radius * wobble;
    const py = cy + Math.sin(ang) * radius * wobble;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = withAlpha(color, alpha);
  ctx.fill();
  if (options.stroke) {
    ctx.strokeStyle = withAlpha(rbStr(options.stroke, theme.accentBright), clamp01(alpha * 1.6));
    ctx.lineWidth = Math.max(1, 2 * rbUnit(stage));
    ctx.stroke();
  }
  ctx.restore();
}

/** 3. Ribbons: flowing multi-strand tapered ribbon curves. */
export function drawRibbons(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbRibbonsOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const t = rbNum(options.time, rbNum(options.progress, 0) * 6);
  const count = clamp(Math.floor(rbNum(options.count, 4)), 1, 8);
  const color = rbStr(options.color, theme.accent);
  const secondary = rbStr(options.secondaryColor, theme.accentBright);
  const alpha = clamp01(rbNum(options.alpha, 0.55));
  const u = rbUnit(stage);
  const steps = 28;

  for (let r = 0; r < count; r += 1) {
    const col = r % 2 === 0 ? color : secondary;
    ctx.save();
    ctx.strokeStyle = withAlpha(col, alpha * (0.45 + 0.45 * (r / Math.max(1, count))));
    ctx.lineWidth = Math.max(1.5, (5 - r * 0.6) * u);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const f = i / steps;
      const px = lerp(-stage.width * 0.05, stage.width * 1.05, f);
      const py =
        stage.cy +
        Math.sin(f * Math.PI * 2.2 + t * 1.1 + r * 0.7) * stage.height * 0.18 +
        Math.cos(f * Math.PI * 1.4 - t * 0.8 + r * 1.2) * stage.height * 0.09;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }
}

/** 4. Crosshair: precision animated HUD targeting reticle. */
export function drawCrosshair(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbCrosshairOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const cx = rbNum(options.x, stage.cx);
  const cy = rbNum(options.y, stage.cy);
  const r = Math.max(12, rbNum(options.radius, 52 * rbUnit(stage)));
  const p = clamp01(rbNum(options.progress, 1));
  const color = rbStr(options.color, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 0.85));
  const lw = Math.max(1, 2 * rbUnit(stage));
  const spread = r * (1.35 - 0.35 * p);

  ctx.save();
  ctx.strokeStyle = withAlpha(color, alpha * 0.6);
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(cx, cy, spread * 0.65, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  rbStrokeLine(ctx, cx - spread, cy, cx - spread * 0.3, cy, color, lw, alpha);
  rbStrokeLine(ctx, cx + spread * 0.3, cy, cx + spread, cy, color, lw, alpha);
  rbStrokeLine(ctx, cx, cy - spread, cx, cy - spread * 0.3, color, lw, alpha);
  rbStrokeLine(ctx, cx, cy + spread * 0.3, cx, cy + spread, color, lw, alpha);
  rbFillCircle(ctx, cx, cy, Math.max(2, 3.5 * rbUnit(stage)), theme.textPrimary, alpha);
}

/** 5. SparkBurst: radial deterministic spark burst driven by `progress`. */
export function drawSparkBurst(
  ctx: CanvasRenderingContext2D,
  stage: ReactBitsStage,
  options: RbSparkBurstOptions = {},
): void {
  const theme = rbResolveTheme(options.theme);
  const cx = rbNum(options.x, stage.cx);
  const cy = rbNum(options.y, stage.cy);
  const maxR = Math.max(12, rbNum(options.radius, 180 * rbUnit(stage)));
  const count = clamp(Math.floor(rbNum(options.count, 18)), 4, 64);
  const p = clamp01(rbNum(options.progress, 0.5));
  if (p <= 0 || p >= 1) return;
  const color = rbStr(options.color, theme.accent);
  const alpha = clamp01(rbNum(options.alpha, 1)) * (1 - p);
  const rng = rbCreateRng(Math.floor(rbNum(options.seed, 53)));
  const lw = Math.max(1.5, 3 * rbUnit(stage));

  for (let i = 0; i < count; i += 1) {
    const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.25;
    const lenFactor = 0.6 + rng() * 0.55;
    const inner = maxR * p * 0.55 * lenFactor;
    const outer = maxR * Math.min(1, p * 1.1) * lenFactor;
    rbStrokeLine(
      ctx,
      cx + Math.cos(ang) * inner,
      cy + Math.sin(ang) * inner,
      cx + Math.cos(ang) * outer,
      cy + Math.sin(ang) * outer,
      i % 2 === 0 ? color : theme.accentBright,
      lw,
      alpha,
    );
  }
}
