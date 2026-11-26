/**
 * Mode 1 layer library: the fifteen declarative layer kinds of the scene-graph
 * DSL, drawn with real Canvas 2D craft (rounded squircles, hairline borders,
 * AA strokes, clipping, warm-obsidian gradients) and strictly deterministic
 * maths.
 *
 * Coordinate contract: the renderer has already scaled into the scene's design
 * space (1080x1920 / 1920x1080 / 1080x1080), so `input.box` is an ABSOLUTE rect
 * in design coordinates (`0..frameWidth`, `0..frameHeight`). Layer rotation and
 * scale still pivot on the box centre (the renderer wraps the call in the
 * matching transform). Full-frame kinds (background, gridBackground,
 * particleField, arrowCallout, cursorClick) get the whole frame as their box.
 *
 * Palette: only the warm Mitti world — obsidian, ivory, terracotta. Named
 * colours in a spec (`accent`, `surface`, `border`, `text`, `muted`, `bg`) are
 * resolved through the scene theme, so a reel keeps one art direction.
 */
import type { MotionSceneLayer, MotionSceneLayerKind, MotionSceneTheme } from '../../core/types';
import { clamp, clamp01, ease, formatNumber, maskReveal } from '../anim';
import { FONT_MONO, FONT_UI, setFont, withAlpha } from '../draw';
import {
  drawAuroraBg,
  drawBeamsBg,
  drawBlurReveal,
  drawCrosshair,
  drawCrtWarpBg,
  drawCurvedLoop,
  drawDecryptedText,
  drawDotGridBg,
  drawGlassSurface,
  drawGlitchText,
  drawGradientText,
  drawGridDistortionBg,
  drawIridescenceBg,
  drawShinyText,
  drawSilkBg,
  drawSparkBurst,
  drawSplitFlapText,
  drawSplitPop,
  drawSpotlightCard,
  drawSvgPath,
  drawTiltedCard,
  drawTrueFocusText,
  drawWavesBg,
  type ReactBitsStage,
} from '../reactBits';
import { createRng, hashSeed, solveSpring } from './spring';

// ---------------------------------------------------------------------------
// input contract
// ---------------------------------------------------------------------------

export interface LayerBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SceneLayerInput {
  ctx: CanvasRenderingContext2D;
  /** Absolute design-space rect for this layer. */
  box: LayerBox;
  /** Design-space frame size (1080x1920 / 1920x1080 / 1080x1080). */
  frameWidth: number;
  frameHeight: number;
  /** Seconds since the scene started. */
  time: number;
  /** 0..1 across the whole scene. */
  sceneProgress: number;
  /** 0..1 across this layer's own time window. */
  progress: number;
  /** Reveal progress for progressive kinds (typewriter enter, line reveal). */
  reveal: number;
  duration: number;
  theme: MotionSceneTheme;
  /** Effective props: spec props with the instance's param overrides applied. */
  props: Record<string, unknown>;
  accent: string;
  /** Motion intensity parameter, 0.2..2 (default 1). */
  intensity: number;
  opacity: number;
  layer: MotionSceneLayer;
  seed: number;
}

export type SceneLayerRenderer = (input: SceneLayerInput) => void;

// ---------------------------------------------------------------------------
// prop readers (total: never throw, never return NaN)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numProp(props: Record<string, unknown>, key: string, fallback: number, min = -1e9, max = 1e9): number {
  const raw = props[key];
  const numeric = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(numeric)) return fallback;
  return clamp(numeric, min, max);
}

function strProp(props: Record<string, unknown>, key: string, fallback: string, max = 400): string {
  const raw = props[key];
  if (typeof raw !== 'string') return fallback;
  const clean = raw.replace(/\u0000/g, '');
  return clean.length > max ? clean.slice(0, max) : clean;
}

function boolProp(props: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const raw = props[key];
  if (typeof raw === 'boolean') return raw;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}

function arrProp(props: Record<string, unknown>, key: string): unknown[] {
  const raw = props[key];
  return Array.isArray(raw) ? raw : [];
}

function stringList(props: Record<string, unknown>, key: string): string[] {
  return arrProp(props, key)
    .map((entry) => (typeof entry === 'string' ? entry.replace(/\u0000/g, '') : typeof entry === 'number' ? String(entry) : ''))
    .filter((entry) => entry.length > 0);
}

function numberList(props: Record<string, unknown>, key: string): number[] {
  return arrProp(props, key)
    .map((entry) => (typeof entry === 'number' ? entry : Number(entry)))
    .filter((entry) => Number.isFinite(entry));
}

function pointProp(props: Record<string, unknown>, key: string, fallback: { x: number; y: number }): { x: number; y: number } {
  const raw = props[key];
  if (!isRecord(raw)) return fallback;
  const x = typeof raw.x === 'number' && Number.isFinite(raw.x) ? clamp(raw.x, -4, 4) : fallback.x;
  const y = typeof raw.y === 'number' && Number.isFinite(raw.y) ? clamp(raw.y, -4, 4) : fallback.y;
  return { x, y };
}

// ---------------------------------------------------------------------------
// colour
// ---------------------------------------------------------------------------

const NAMED_COLORS: Record<string, keyof MotionSceneTheme> = {
  accent: 'accent',
  accentbright: 'accentBright',
  'accent-bright': 'accentBright',
  surface: 'surface',
  border: 'border',
  text: 'textPrimary',
  textprimary: 'textPrimary',
  muted: 'textMuted',
  textmuted: 'textMuted',
  bg: 'bgPrimary',
  background: 'bgPrimary',
  ink: 'bgPrimary',
};

/** Resolve a spec colour: named theme token, or the literal value. */
export function resolveColor(value: unknown, theme: MotionSceneTheme, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const raw = value.trim();
  if (!raw) return fallback;
  const token = NAMED_COLORS[raw.toLowerCase()];
  if (token) {
    const resolved = theme[token];
    return typeof resolved === 'string' && resolved ? resolved : fallback;
  }
  return /^[#a-zA-Z0-9(),.%\s-]+$/.test(raw) ? raw : fallback;
}

/** Colour used for text sitting on an accent fill (dark warm ink). */
function accentInk(theme: MotionSceneTheme): string {
  return theme.bgPrimary;
}

// ---------------------------------------------------------------------------
// geometry + paint helpers
// ---------------------------------------------------------------------------

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: string | CanvasGradient,
): void {
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  stroke: string,
  lineWidth = 1,
): void {
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

/** Soft elevation for real canvases; the headless recorder simply ignores it. */
function withShadow(
  ctx: CanvasRenderingContext2D,
  blur: number,
  offsetY: number,
  draw: () => void,
  color = 'rgba(0, 0, 0, 0.45)',
): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = Math.max(0, blur);
  ctx.shadowOffsetY = offsetY;
  draw();
  ctx.restore();
}

function fillCircle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, fill: string | CanvasGradient): void {
  if (r <= 0) return;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function fillPlate(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string | CanvasGradient): void {
  if (w <= 0 || h <= 0) return;
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, w, h);
}

function linearGradient(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  stops: Array<[number, string]>,
): CanvasGradient {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [offset, color] of stops) gradient.addColorStop(clamp01(offset), color);
  return gradient;
}

function radialGradient(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r0: number,
  r1: number,
  stops: Array<[number, string]>,
): CanvasGradient {
  const gradient = ctx.createRadialGradient(cx, cy, Math.max(0, r0), cx, cy, Math.max(0.01, r1));
  for (const [offset, color] of stops) gradient.addColorStop(clamp01(offset), color);
  return gradient;
}

/** Vertical bevel: lighter at the top edge, darker at the bottom. */
function surfaceGradient(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: MotionSceneTheme,
): CanvasGradient {
  return linearGradient(ctx, x, y, x, y + h, [
    [0, withAlpha(theme.surface, 1)],
    [1, withAlpha(theme.bgSecondary, 1)],
  ]);
}

function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, outer: number, inner: number, points: number): void {
  ctx.beginPath();
  const total = Math.max(3, Math.round(points)) * 2;
  for (let index = 0; index < total; index += 1) {
    const angle = (Math.PI / (total / 2)) * index - Math.PI / 2;
    const radius = index % 2 === 0 ? outer : inner;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function blobPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, seed: number): void {
  const rng = createRng(seed);
  const points = 18;
  ctx.beginPath();
  for (let index = 0; index <= points; index += 1) {
    const angle = (index / points) * Math.PI * 2;
    const wobble = 0.82 + rng() * 0.3;
    const x = cx + Math.cos(angle) * rx * wobble;
    const y = cy + Math.sin(angle) * ry * wobble;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function trianglePath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy + ry);
  ctx.lineTo(cx - rx, cy + ry);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------

/** Font metrics for measuring; colour is not needed to measure a run. */
interface FontRun {
  size: number;
  weight?: number;
  family?: string;
  tracking?: number;
}

interface TextRun extends FontRun {
  color: string;
  align?: 'left' | 'center' | 'right';
  baseline?: 'alphabetic' | 'top' | 'middle' | 'bottom';
  alpha?: number;
  maxWidth?: number;
}

function runWidth(ctx: CanvasRenderingContext2D, text: string, run: FontRun): number {
  if (!text) return 0;
  setFont(ctx, { size: run.size, weight: run.weight, family: run.family });
  const tracking = run.tracking ?? 0;
  if (tracking === 0) return ctx.measureText(text).width;
  let width = 0;
  for (const char of Array.from(text)) width += ctx.measureText(char).width + tracking;
  return Math.max(0, width - tracking);
}

/** Draw a single run of text; tracking is manual so every engine agrees. */
function drawRun(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, run: TextRun): void {
  if (!text) return;
  ctx.save();
  setFont(ctx, { size: run.size, weight: run.weight, family: run.family });
  ctx.fillStyle = run.color;
  ctx.globalAlpha = clamp01((Number.isFinite(ctx.globalAlpha) ? ctx.globalAlpha : 1) * clamp01(run.alpha ?? 1));
  ctx.textAlign = run.align ?? 'left';
  ctx.textBaseline = run.baseline ?? 'alphabetic';
  const tracking = run.tracking ?? 0;
  if (tracking !== 0) {
    const width = runWidth(ctx, text, run);
    let cursor = x;
    if (run.align === 'center') cursor = x - width / 2;
    else if (run.align === 'right') cursor = x - width;
    for (const char of Array.from(text)) {
      ctx.textAlign = 'left';
      ctx.fillText(char, cursor, y);
      cursor += ctx.measureText(char).width + tracking;
    }
    ctx.restore();
    return;
  }
  if (run.maxWidth && run.maxWidth > 0) ctx.fillText(text, x, y, run.maxWidth);
  else ctx.fillText(text, x, y);
  ctx.restore();
}

/** Greedy wrap for kinetic text; returns lines of tokens. */
function wrapTokens(
  ctx: CanvasRenderingContext2D,
  tokens: KineticToken[],
  maxWidth: number,
  run: TextRun,
  spaceWidth: number,
): KineticToken[][] {
  const lines: KineticToken[][] = [];
  let current: KineticToken[] = [];
  let width = 0;
  for (const token of tokens) {
    const tokenWidth = runWidth(ctx, token.text, run);
    const needed = current.length === 0 ? tokenWidth : width + spaceWidth + tokenWidth;
    if (current.length > 0 && needed > maxWidth) {
      lines.push(current);
      current = [token];
      width = tokenWidth;
    } else {
      current.push(token);
      width = needed;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

// ---------------------------------------------------------------------------
// kinetic text parsing
// ---------------------------------------------------------------------------

export interface KineticToken {
  text: string;
  /** `*marked*` words render in the accent (and get a pill when karaoke). */
  accent: boolean;
}

/**
 * Split copy into kinetic tokens. `*asterisk*` marks an accent word; the
 * markers themselves never render.
 */
export function parseKineticWords(text: string): KineticToken[] {
  const tokens: KineticToken[] = [];
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    const marked = word.length > 2 && word.startsWith('*') && word.endsWith('*');
    tokens.push({ text: marked ? word.slice(1, -1) : word, accent: marked });
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// code tokenizer
// ---------------------------------------------------------------------------

export type CodeTokenKind = 'plain' | 'keyword' | 'string' | 'number' | 'comment' | 'type' | 'function' | 'punctuation';

export interface CodeToken {
  text: string;
  kind: CodeTokenKind;
}

const CODE_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'of', 'in', 'new', 'class',
  'extends', 'import', 'from', 'export', 'default', 'await', 'async', 'try', 'catch', 'finally', 'throw',
  'typeof', 'instanceof', 'this', 'null', 'undefined', 'true', 'false', 'def', 'elif', 'None', 'True',
  'False', 'lambda', 'yield', 'with', 'as', 'pass', 'raise', 'not', 'and', 'or', 'is', 'elif', 'global',
  'local', 'interface', 'type', 'enum', 'implements', 'public', 'private', 'protected', 'readonly', 'static',
  'void', 'int', 'float', 'string', 'bool', 'echo', 'cd', 'sudo', 'npm', 'pnpm', 'node', 'python', 'git',
]);

const PUNCTUATION = new Set(['{', '}', '(', ')', '[', ']', ';', ',', '.', ':', '=', '+', '-', '*', '/', '<', '>', '!', '&', '|', '?']);

/** Word characters we treat as one identifier run. */
const IDENT_START = /[A-Za-z_$#@]/;
const IDENT_BODY = /[A-Za-z0-9_$.#@-]/;

/**
 * Lightweight, dependency-free syntax tokenizer. It is deliberately lossless:
 * concatenating every token's `text` returns the original code exactly (the
 * test suite asserts this), so a reveal can never drop or invent a character.
 */
export function tokeniseCode(code: string, language = 'javascript'): CodeToken[] {
  const tokens: CodeToken[] = [];
  const text = typeof code === 'string' ? code : '';
  const push = (value: string, kind: CodeTokenKind): void => {
    if (value) tokens.push({ text: value, kind });
  };
  let index = 0;
  while (index < text.length) {
    const char = text[index];

    // Line comments: // and # (plus the bash shebang line).
    if ((char === '/' && text[index + 1] === '/') || char === '#') {
      let end = text.indexOf('\n', index);
      if (end === -1) end = text.length;
      push(text.slice(index, end), 'comment');
      index = end;
      continue;
    }
    // Block comments.
    if (char === '/' && text[index + 1] === '*') {
      const close = text.indexOf('*/', index + 2);
      const end = close === -1 ? text.length : close + 2;
      push(text.slice(index, end), 'comment');
      index = end;
      continue;
    }
    // Strings and template literals (no interpolation parsing: reveal-safe).
    if (char === '"' || char === "'" || char === '`') {
      let cursor = index + 1;
      while (cursor < text.length) {
        if (text[cursor] === '\\') {
          cursor += 2;
          continue;
        }
        if (text[cursor] === char) {
          cursor += 1;
          break;
        }
        if (text[cursor] === '\n' && char !== '`') break;
        cursor += 1;
      }
      push(text.slice(index, Math.min(cursor, text.length)), 'string');
      index = Math.min(cursor, text.length);
      continue;
    }
    // Numbers.
    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(text[index + 1] ?? ''))) {
      let cursor = index;
      while (cursor < text.length && /[0-9._xXa-fA-F]/.test(text[cursor])) cursor += 1;
      push(text.slice(index, cursor), 'number');
      index = cursor;
      continue;
    }
    // Identifiers: keyword, type, function call, or plain word.
    if (IDENT_START.test(char)) {
      let cursor = index;
      while (cursor < text.length && IDENT_BODY.test(text[cursor])) cursor += 1;
      // A `-` is only part of the word when followed by a letter (kebab ids).
      while (cursor > index && text[cursor - 1] === '-') cursor -= 1;
      const word = text.slice(index, cursor);
      let lookahead = cursor;
      while (lookahead < text.length && text[lookahead] === ' ') lookahead += 1;
      const kind: CodeTokenKind = CODE_KEYWORDS.has(word)
        ? 'keyword'
        : text[lookahead] === '('
          ? 'function'
          : /^[A-Z]/.test(word)
            ? 'type'
            : language === 'bash' || language === 'shell'
              ? 'function'
              : 'plain';
      push(word, kind);
      index = cursor;
      continue;
    }
    // Punctuation.
    if (PUNCTUATION.has(char)) {
      push(char, 'punctuation');
      index += 1;
      continue;
    }
    push(char, 'plain');
    index += 1;
  }
  return tokens;
}

function codeTokenColor(kind: CodeTokenKind, theme: MotionSceneTheme): string {
  switch (kind) {
    case 'keyword':
      return theme.accentBright;
    case 'string':
      return withAlpha(theme.textPrimary, 0.92);
    case 'number':
      return theme.accent;
    case 'comment':
      return withAlpha(theme.textMuted, 0.75);
    case 'type':
      return withAlpha(theme.textPrimary, 1);
    case 'function':
      return theme.accent;
    case 'punctuation':
      return withAlpha(theme.textMuted, 0.9);
    default:
      return withAlpha(theme.textPrimary, 0.92);
  }
}

// ---------------------------------------------------------------------------
// 1 + 2. backgrounds
// ---------------------------------------------------------------------------

const renderBackground: SceneLayerRenderer = ({ ctx, box, frameWidth, frameHeight, theme, time, accent, progress, props }) => {
  const kind = strProp(props, 'variant', 'linear');
  const stage: ReactBitsStage = {
    width: frameWidth,
    height: frameHeight,
    cx: frameWidth / 2,
    cy: frameHeight / 2,
    safe: Math.min(frameWidth, frameHeight) * 0.03,
  };
  if (kind === 'aurora') {
    drawAuroraBg(ctx, stage, { time, progress, theme, colors: stringList(props, 'colors'), baseColor: theme.bgPrimary });
    return;
  }
  if (kind === 'silk') {
    drawSilkBg(ctx, stage, { time, progress, theme, secondaryColor: accent });
    return;
  }
  if (kind === 'beams') {
    drawBeamsBg(ctx, stage, { time, progress, theme, color: accent });
    return;
  }
  if (kind === 'waves') {
    fillPlate(ctx, box.x, box.y, box.width, box.height, theme.bgPrimary);
    drawWavesBg(ctx, stage, { time, progress, theme, color: accent });
    return;
  }
  if (kind === 'iridescence') {
    drawIridescenceBg(ctx, stage, { time, progress, theme });
    return;
  }
  const angle = numProp(props, 'angle', 118, -720, 720) * (Math.PI / 180);
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;
  const drift = Math.sin(progress * Math.PI) * 0.02;

  // Base plate.
  fillPlate(ctx, x, y, w, h, theme.bgPrimary);

  if (kind === 'solid') {
    fillPlate(ctx, x, y, w, h, linearGradient(ctx, x, y, x, y + h, [
      [0, withAlpha(theme.bgSecondary, 1)],
      [1, withAlpha(theme.bgPrimary, 1)],
    ]));
  } else if (kind === 'radial') {
    const gradient = radialGradient(ctx, x + w * (0.5 + drift), y + h * 0.36, 0, Math.max(w, h) * 0.85, [
      [0, withAlpha(theme.bgSecondary, 1)],
      [0.55, withAlpha(theme.bgPrimary, 1)],
      [1, withAlpha(theme.bgPrimary, 1)],
    ]);
    fillPlate(ctx, x, y, w, h, gradient);
    // A warm ambient orb behind the content.
    const orb = radialGradient(ctx, x + w * 0.3, y + h * 0.22, 0, Math.max(w, h) * 0.42, [
      [0, withAlpha(accent, 0.16)],
      [0.6, withAlpha(accent, 0.04)],
      [1, withAlpha(accent, 0)],
    ]);
    fillPlate(ctx, x, y, w, h, orb);
  } else {
    // linear (default): a diagonal warm gradient.
    const dx = Math.cos(angle) * w * 0.5;
    const dy = Math.sin(angle) * h * 0.5;
    fillPlate(ctx, x, y, w, h, linearGradient(ctx, x + w / 2 - dx, y + h / 2 - dy, x + w / 2 + dx, y + h / 2 + dy, [
      [0, withAlpha(theme.bgSecondary, 1)],
      [0.55, withAlpha(theme.bgPrimary, 1)],
      [1, withAlpha(theme.bgPrimary, 1)],
    ]));
    const orb = radialGradient(ctx, x + w * 0.72, y + h * 0.18, 0, Math.max(w, h) * 0.5, [
      [0, withAlpha(accent, 0.14)],
      [0.55, withAlpha(accent, 0.03)],
      [1, withAlpha(accent, 0)],
    ]);
    fillPlate(ctx, x, y, w, h, orb);
  }

  // Vignette keeps the eye on the centre of the frame.
  const vignette = radialGradient(ctx, x + w / 2, y + h / 2, Math.min(w, h) * 0.28, Math.max(w, h) * 0.72, [
    [0, 'rgba(0,0,0,0)'],
    [1, 'rgba(0,0,0,0.42)'],
  ]);
  fillPlate(ctx, x, y, w, h, vignette);

  // Faint top sheen, like light on a matte screen.
  fillPlate(ctx, x, y, w, h * 0.18, linearGradient(ctx, x, y, x, y + h * 0.18, [
    [0, 'rgba(245, 236, 224, 0.035)'],
    [1, 'rgba(245, 236, 224, 0)'],
  ]));

  // Cinematic edge falloff: a bottom shade plus two side bands. They are part
  // of the plate's craft, and they keep a frame visibly composed even at the
  // very end of a scene once the foreground layers have exited.
  fillPlate(ctx, x, y + h * 0.84, w, h * 0.16, linearGradient(ctx, x, y + h * 0.84, x, y + h, [
    [0, 'rgba(0, 0, 0, 0)'],
    [1, 'rgba(0, 0, 0, 0.38)'],
  ]));
  fillPlate(ctx, x, y, w * 0.06, h, linearGradient(ctx, x, y, x + w * 0.06, y, [
    [0, 'rgba(0, 0, 0, 0.32)'],
    [1, 'rgba(0, 0, 0, 0)'],
  ]));
  fillPlate(ctx, x + w * 0.94, y, w * 0.06, h, linearGradient(ctx, x + w * 0.94, y, x + w, y, [
    [0, 'rgba(0, 0, 0, 0)'],
    [1, 'rgba(0, 0, 0, 0.32)'],
  ]));

  void time;
};

const renderGridBackground: SceneLayerRenderer = ({ ctx, box, frameWidth, frameHeight, theme, accent, time, progress, props }) => {
  const variant = strProp(props, 'variant', '');
  const stage: ReactBitsStage = {
    width: frameWidth,
    height: frameHeight,
    cx: frameWidth / 2,
    cy: frameHeight / 2,
    safe: Math.min(frameWidth, frameHeight) * 0.03,
  };
  if (variant === 'dotGrid') {
    drawDotGridBg(ctx, stage, { time, progress, spacing: numProp(props, 'spacing', 56, 12, 400), activeColor: accent, theme });
    return;
  }
  if (variant === 'gridDistortion') {
    drawGridDistortionBg(ctx, stage, { time, progress, spacing: numProp(props, 'spacing', 84, 16, 400), theme });
    return;
  }
  if (variant === 'crtWarp') {
    drawCrtWarpBg(ctx, stage, { time, progress, color: accent, theme });
    return;
  }
  const spacing = numProp(props, 'spacing', 64, 8, 400);
  const perspective = strProp(props, 'perspective', 'flat') === 'perspective';
  const scrollSpeed = numProp(props, 'scrollSpeed', 0.4, -8, 8);
  const dot = boolProp(props, 'dot', false);
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;
  const lineColor = withAlpha(theme.textPrimary, 0.07);
  const accentColor = withAlpha(accent, 0.16);
  const scroll = (time * scrollSpeed * spacing) % spacing;

  if (perspective) {
    const horizon = y + h * 0.42;
    const vanishX = x + w * 0.5;
    // Converging verticals.
    for (let index = -8; index <= 8; index += 1) {
      const offset = (index / 8) * w * 0.85;
      ctx.strokeStyle = index % 2 === 0 ? lineColor : accentColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(vanishX + offset * 1.6, y + h);
      ctx.lineTo(vanishX + offset * 0.12, horizon);
      ctx.stroke();
    }
    // Horizontals with perspective compression.
    for (let step = 0; step < 10; step += 1) {
      const t = ((step / 10) + scroll / Math.max(1, spacing * 10)) % 1;
      const lineY = horizon + Math.pow(t, 2.1) * (y + h - horizon);
      ctx.strokeStyle = step % 3 === 0 ? accentColor : lineColor;
      ctx.beginPath();
      ctx.moveTo(x, lineY);
      ctx.lineTo(x + w, lineY);
      ctx.stroke();
    }
    // Horizon glow + perspective node rows: chunky enough to read at export
    // scale, and the anchor points that give the grid real presence.
    const nodeRadius = Math.max(3, spacing * 0.08);
    fillPlate(ctx, x, horizon - nodeRadius * 0.3, w, Math.max(3, h * 0.012), withAlpha(accent, 0.25));
    for (let row = 0; row < 4; row += 1) {
      const rowT = 0.12 + row * 0.26;
      const rowY = horizon + Math.pow(rowT, 1.6) * (y + h - horizon);
      const step = Math.max(48, w / 12);
      for (let nodeX = x + step * 0.5; nodeX <= x + w - step * 0.25; nodeX += step) {
        fillCircle(ctx, nodeX, rowY, nodeRadius * (0.55 + row * 0.18), withAlpha(accent, 0.22 - row * 0.04));
      }
    }
  } else {
    // Flat orthographic grid, scrolling with time.
    for (let lineX = x - spacing + (scroll % spacing); lineX <= x + w; lineX += spacing) {
      if (dot) fillCircle(ctx, lineX, y + h / 2, 1.6, withAlpha(theme.textPrimary, 0.12));
      else {
        ctx.strokeStyle = Math.round((lineX - x) / spacing) % 4 === 0 ? accentColor : lineColor;
        ctx.beginPath();
        ctx.moveTo(lineX, y);
        ctx.lineTo(lineX, y + h);
        ctx.stroke();
      }
    }
    for (let lineY = y - spacing + (scroll % spacing); lineY <= y + h; lineY += spacing) {
      if (dot) fillCircle(ctx, x + w / 2, lineY, 1.6, withAlpha(theme.textPrimary, 0.12));
      else {
        ctx.strokeStyle = lineColor;
        ctx.beginPath();
        ctx.moveTo(x, lineY);
        ctx.lineTo(x + w, lineY);
        ctx.stroke();
      }
    }
    // Ambient node dots at every other intersection: warm anchors that keep the
    // grid legible on a dark plate (and give the layer real pixel presence).
    // The step is floored so a tiny `spacing` can never explode the op budget.
    const nodeStep = Math.max(spacing * 2, Math.max(w, h) / 22);
    const nodeRadius = dot ? 2 : Math.max(2, spacing * 0.06);
    for (let nodeX = x + (scroll % nodeStep); nodeX <= x + w; nodeX += nodeStep) {
      for (let nodeY = y + (scroll % nodeStep); nodeY <= y + h; nodeY += nodeStep) {
        fillCircle(ctx, nodeX, nodeY, nodeRadius, withAlpha(accent, dot ? 0.3 : 0.16));
      }
    }
    // Vignette so the grid fades at the edges.
    const vignette = radialGradient(ctx, x + w / 2, y + h / 2, Math.min(w, h) * 0.2, Math.max(w, h) * 0.7, [
      [0, 'rgba(0,0,0,0)'],
      [1, 'rgba(0,0,0,0.35)'],
    ]);
    fillPlate(ctx, x, y, w, h, vignette);
  }
  void progress;
};

// ---------------------------------------------------------------------------
// 3. particle field
// ---------------------------------------------------------------------------

const renderParticleField: SceneLayerRenderer = ({ ctx, box, theme, accent, time, props }) => {
  const count = Math.round(numProp(props, 'count', 40, 0, 400));
  const style = strProp(props, 'style', 'dust');
  const speed = numProp(props, 'speed', 0.3, 0, 8);
  const seed = numProp(props, 'seed', 1, -1e9, 1e9);
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;
  const rng = createRng(Math.floor(seed) + 7919);

  for (let index = 0; index < count; index += 1) {
    const depth = 0.25 + rng() * 0.75;
    const startX = x + rng() * w;
    const startY = y + rng() * h;
    const size = (style === 'confetti' ? 3 : style === 'sparks' ? 2 : 1.6) * (0.6 + depth);
    const phase = rng() * Math.PI * 2;

    const travel = h + 48;
    const drift = time * speed * (18 + depth * 46);
    let drawY = startY + drift;
    drawY = y - 24 + ((drawY - (y - 24)) % travel + travel) % travel;
    const drawX = startX + Math.sin(time * 0.8 + phase) * (6 + depth * 14);
    const alpha = (style === 'dust' ? 0.1 + depth * 0.22 : 0.35 + depth * 0.5) * (0.7 + 0.3 * Math.sin(time + phase));

    if (style === 'sparks') {
      fillPlate(ctx, drawX, drawY, size * 0.8, size * 4.2, withAlpha(accent, alpha));
    } else if (style === 'confetti') {
      ctx.save();
      ctx.translate(drawX, drawY);
      ctx.rotate(phase + time * (0.6 + depth));
      const color = index % 3 === 0 ? theme.accentBright : index % 3 === 1 ? accent : theme.textPrimary;
      ctx.fillStyle = withAlpha(color, alpha * 0.85);
      ctx.fillRect(-size, -size * 0.5, size * 2, size);
      ctx.restore();
    } else {
      fillCircle(ctx, drawX, drawY, size, withAlpha(index % 4 === 0 ? accent : theme.textPrimary, alpha));
    }
  }
};

// ---------------------------------------------------------------------------
// 4. kinetic text
// ---------------------------------------------------------------------------

const renderKineticText: SceneLayerRenderer = (input) => {
  const { ctx, box, frameWidth, frameHeight, theme, accent, props, reveal, progress, time, layer, seed } = input;
  const text = strProp(props, 'text', '');
  if (!text.trim()) return;

  const mode = strProp(props, 'mode', 'word');
  const revealMode = strProp(props, 'reveal', strProp(props, 'effect', 'slideUp'));
  const align = ((): 'left' | 'center' | 'right' => {
    const value = strProp(props, 'align', 'center');
    return value === 'left' || value === 'right' ? value : 'center';
  })();
  const size = numProp(props, 'size', 72, 8, 420);
  const stage: ReactBitsStage = {
    width: frameWidth,
    height: frameHeight,
    cx: box.x + box.width / 2,
    cy: box.y + box.height / 2,
    safe: Math.min(frameWidth, frameHeight) * 0.03,
  };
  const anchorX = align === 'center' ? box.x + box.width / 2 : align === 'right' ? box.x + box.width : box.x;
  const anchorY = box.y + box.height / 2;
  const rbProgress = clamp01(Math.max(progress, reveal));

  if (revealMode === 'blurReveal') {
    drawBlurReveal(ctx, stage, text, { x: anchorX, y: anchorY, size, align, maxWidth: box.width, progress: rbProgress, mode: mode === 'char' ? 'char' : 'word', theme });
    return;
  }
  if (revealMode === 'splitPop') {
    drawSplitPop(ctx, stage, text, { x: anchorX, y: anchorY, size, align, maxWidth: box.width, progress: rbProgress, mode: mode === 'word' ? 'word' : 'char', theme });
    return;
  }
  if (revealMode === 'decrypted') {
    drawDecryptedText(ctx, stage, text, { x: anchorX, y: anchorY, size, align, progress: rbProgress, seed, accentColor: accent, theme });
    return;
  }
  if (revealMode === 'shiny') {
    drawShinyText(ctx, stage, text, { x: anchorX, y: anchorY, size, align, progress: rbProgress, time, shineColor: theme.textPrimary, theme });
    return;
  }
  if (revealMode === 'gradient') {
    drawGradientText(ctx, stage, text, { x: anchorX, y: anchorY, size, align, progress: rbProgress, time, theme });
    return;
  }
  if (revealMode === 'glitch') {
    drawGlitchText(ctx, stage, text, { x: anchorX, y: anchorY, size, align, progress: rbProgress, time, seed, colorA: accent, theme });
    return;
  }
  if (revealMode === 'curvedLoop') {
    drawCurvedLoop(ctx, stage, text, { x: anchorX, y: anchorY, size, maxWidth: box.width, progress: rbProgress, time, theme });
    return;
  }
  if (revealMode === 'splitFlap') {
    drawSplitFlapText(ctx, stage, text, { x: anchorX, y: anchorY, size, progress: rbProgress, seed, accentColor: accent, theme });
    return;
  }
  if (revealMode === 'trueFocus') {
    drawTrueFocusText(ctx, stage, text, { x: anchorX, y: anchorY, size, progress: rbProgress, time, focusColor: accent, theme });
    return;
  }
  const karaoke = boolProp(props, 'karaoke', false);
  const letterSpacing = numProp(props, 'letterSpacing', 0, -6, 24);
  const requestedWidth = numProp(props, 'maxWidth', box.width, 0, 100000);
  const maxWidth = requestedWidth > 1.5 ? Math.min(requestedWidth, box.width) : box.width * Math.max(0.2, requestedWidth);
  const family = theme.fontDisplay ?? FONT_UI;
  const weight = 600;
  const run: TextRun = {
    size,
    weight,
    family,
    color: theme.textPrimary,
    align,
    baseline: 'middle',
    tracking: letterSpacing,
  };
  const lineHeight = size * 1.14;
  const spaceWidth = runWidth(ctx, ' ', run);

  // Split into tokens by mode.
  let tokens: KineticToken[];
  if (mode === 'char') tokens = Array.from(text.replace(/\s+/g, ' ')).map((char) => ({ text: char, accent: false }));
  else if (mode === 'line') tokens = text.split(/\r?\n/).filter((line) => line.length > 0).map((line) => ({ text: line, accent: line.startsWith('*') && line.endsWith('*') }));
  else tokens = parseKineticWords(text);
  if (tokens.length === 0) return;
  // Strip line-mode accent markers.
  if (mode === 'line') tokens = tokens.map((token) => ({ text: token.accent ? token.text.slice(1, -1) : token.text, accent: token.accent }));

  const lines = mode === 'line'
    ? tokens.map((token) => [token])
    : wrapTokens(ctx, tokens, maxWidth, run, spaceWidth);
  const totalHeight = lines.length * lineHeight;
  const startY = box.y + box.height / 2 - totalHeight / 2 + lineHeight / 2;

  // Typewriter ignores per-token stagger: it types the whole block in order.
  const typedChars = revealMode === 'typewriter' ? Math.floor(clamp01(reveal) * tokens.reduce((sum, token) => sum + token.text.length, 0)) : -1;
  let typedCursor = 0;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const lineY = startY + lineIndex * lineHeight;
    const lineWidth = line.reduce((sum, token, tokenIndex) => sum + runWidth(ctx, token.text, run) + (tokenIndex > 0 ? spaceWidth : 0), 0);
    let cursorX = align === 'center' ? box.x + box.width / 2 - lineWidth / 2 : align === 'right' ? box.x + box.width - lineWidth : box.x;

    for (let tokenIndex = 0; tokenIndex < line.length; tokenIndex += 1) {
      const token = line[tokenIndex];
      const globalIndex = tokens.indexOf(token);
      const tokenWidth = runWidth(ctx, token.text, run);
      const local = clamp01((clamp01(progress) - (globalIndex / Math.max(1, tokens.length)) * 0.5) / 0.5);
      const eased = ease('easeOut', local);
      const pop = ease('spring', local);

      let visibleText = token.text;
      if (typedChars >= 0) {
        const start = typedCursor;
        const end = typedCursor + token.text.length;
        typedCursor = end;
        if (typedChars <= start) visibleText = '';
        else if (typedChars < end) visibleText = token.text.slice(0, typedChars - start);
      }
      if (!visibleText) {
        cursorX += tokenWidth + spaceWidth;
        continue;
      }

      const marked = token.accent || (karaoke && eased > 0.62);
      const pillWidth = tokenWidth + size * 0.34;
      const pillHeight = size * 1.02;

      // Karaoke / accent pill behind the word.
      if (marked && (karaoke || token.accent)) {
        fillRoundRect(ctx, cursorX - size * 0.17, lineY - pillHeight / 2, pillWidth, pillHeight, pillHeight * 0.28, withAlpha(accent, token.accent ? 0.95 : 0.8));
      }

      const color = marked ? (token.accent ? accentInk(theme) : theme.textPrimary) : theme.textPrimary;
      const alpha = typedChars >= 0 ? 1 : clamp01(pop * 1.3) * (revealMode === 'fade' ? eased : 1);

      ctx.save();
      const tokenCenterX = cursorX + tokenWidth / 2;
      let offsetY = 0;
      if (revealMode === 'slideUp') offsetY = (1 - eased) * lineHeight * 0.55;
      if (revealMode === 'springPop') {
        ctx.translate(tokenCenterX, lineY + offsetY);
        const scale = 0.72 + 0.28 * pop;
        ctx.scale(scale, scale);
        ctx.translate(-tokenCenterX, -(lineY + offsetY));
      }
      if (revealMode === 'wipe') {
        const rect = { x: cursorX - 2, y: lineY - lineHeight * 0.7, width: Math.max(1, tokenWidth * eased), height: lineHeight * 1.4 };
        ctx.beginPath();
        ctx.rect(rect.x, rect.y, rect.width, rect.height);
        ctx.clip();
      }
      drawRun(ctx, visibleText, cursorX, lineY + offsetY, { ...run, color, alpha });
      if (marked && token.accent && karaoke) drawRun(ctx, visibleText, cursorX, lineY + offsetY, { ...run, color, alpha: 1 });
      ctx.restore();

      cursorX += tokenWidth + spaceWidth;
    }
  }

  // Blinking block cursor while a typewriter is still typing.
  if (revealMode === 'typewriter' && reveal < 1) {
    const blinkOn = Math.floor(input.time * 2) % 2 === 0;
    if (blinkOn) {
      const caretX = box.x + box.width / 2 + runWidth(ctx, text, run) / 2;
      fillPlate(ctx, caretX + 2, startY - size * 0.5, Math.max(2, size * 0.09), size, withAlpha(accent, 0.9));
    }
  }
  void layer;
};

// ---------------------------------------------------------------------------
// 5. bento card
// ---------------------------------------------------------------------------

const renderBentoCard: SceneLayerRenderer = ({ ctx, box, frameWidth, frameHeight, theme, accent, props, progress, reveal, time }) => {
  const variant = strProp(props, 'variant', '');
  const stage: ReactBitsStage = {
    width: frameWidth,
    height: frameHeight,
    cx: frameWidth / 2,
    cy: frameHeight / 2,
    safe: Math.min(frameWidth, frameHeight) * 0.03,
  };
  if (variant === 'spotlightCard') {
    drawSpotlightCard(ctx, stage, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      kicker: strProp(props, 'kicker', ''),
      headline: strProp(props, 'metric', strProp(props, 'headline', '')),
      subtitle: strProp(props, 'subtitle', ''),
      spotlightColor: accent,
      progress,
      time,
      theme,
    });
    return;
  }
  if (variant === 'tiltedCard') {
    drawTiltedCard(ctx, stage, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      kicker: strProp(props, 'kicker', ''),
      headline: strProp(props, 'metric', strProp(props, 'headline', '')),
      subtitle: strProp(props, 'subtitle', ''),
      badge: strProp(props, 'badge', ''),
      progress,
      time,
      theme,
    });
    return;
  }
  if (variant === 'glassSurface') {
    drawGlassSurface(ctx, stage, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      title: strProp(props, 'metric', strProp(props, 'headline', '')),
      subtitle: strProp(props, 'subtitle', ''),
      sheenProgress: progress,
      theme,
    });
    return;
  }
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;
  const radius = Math.min(w, h) * 0.08;
  const kicker = strProp(props, 'kicker', '');
  const metric = strProp(props, 'metric', '');
  const headline = strProp(props, 'headline', strProp(props, 'note', ''));
  const subtitle = strProp(props, 'subtitle', '');
  const icon = strProp(props, 'icon', 'spark');
  const progressValue = numProp(props, 'progress', 0.5, 0, 1);
  const sparkline = numberList(props, 'sparkline');
  const appear = ease('easeOut', clamp01(reveal));
  const grown = solveSpring(clamp01(progress) * 0.9, { stiffness: 140, damping: 17, from: 0, to: progressValue });

  // Elevated plate.
  withShadow(ctx, Math.max(8, h * 0.12), Math.max(2, h * 0.04), () => {
    fillRoundRect(ctx, x, y, w, h, radius, surfaceGradient(ctx, x, y, w, h, theme));
  });
  strokeRoundRect(ctx, x, y, w, h, radius, withAlpha(theme.border, 0.9), 1);
  // Top border highlight.
  fillRoundRect(ctx, x + radius * 0.6, y + 1, w - radius * 1.2, 1.4, 1, withAlpha(theme.textPrimary, 0.1));

  // Icon badge.
  const badgeSize = Math.min(w, h) * 0.2;
  const badgeX = x + w * 0.08;
  const badgeY = y + h * 0.1;
  fillRoundRect(ctx, badgeX, badgeY, badgeSize, badgeSize, badgeSize * 0.3, withAlpha(accent, 0.16));
  drawIconGlyph(ctx, icon, badgeX + badgeSize / 2, badgeY + badgeSize / 2, badgeSize * 0.28, accent);

  // Kicker.
  if (kicker) {
    drawRun(ctx, kicker, x + w * 0.08, badgeY + badgeSize + h * 0.09, {
      size: Math.max(9, h * 0.055),
      weight: 500,
      family: theme.fontMono ?? FONT_MONO,
      color: theme.textMuted,
      tracking: Math.max(1, h * 0.006),
      alpha: appear,
    });
  }

  // Metric headline.
  if (metric) {
    drawRun(ctx, metric, x + w * 0.08, y + h * 0.62, {
      size: Math.max(18, h * 0.24),
      weight: 600,
      family: theme.fontDisplay ?? FONT_UI,
      color: theme.textPrimary,
      alpha: appear,
    });
  }
  if (headline) {
    drawRun(ctx, headline, x + w * 0.08, y + h * 0.52, {
      size: Math.max(10, h * 0.075),
      weight: 500,
      family: theme.fontBody ?? FONT_UI,
      color: withAlpha(theme.textPrimary, 0.88),
      alpha: appear,
    });
  } else if (subtitle) {
    drawRun(ctx, subtitle, x + w * 0.08, y + h * 0.52, {
      size: Math.max(10, h * 0.075),
      weight: 500,
      family: theme.fontBody ?? FONT_UI,
      color: withAlpha(theme.textPrimary, 0.88),
      alpha: appear,
    });
  }

  // Progress track.
  const trackY = y + h * 0.78;
  const trackW = w * 0.84;
  const trackX = x + w * 0.08;
  const trackH = Math.max(3, h * 0.03);
  fillRoundRect(ctx, trackX, trackY, trackW, trackH, trackH / 2, withAlpha(theme.border, 0.9));
  fillRoundRect(ctx, trackX, trackY, Math.max(trackH, trackW * clamp01(grown)), trackH, trackH / 2, accent);

  // Sparkline.
  if (sparkline.length >= 2) {
    const sparkH = Math.max(6, h * 0.1);
    const sparkY = y + h * 0.9;
    const max = Math.max(...sparkline, 0.0001);
    const min = Math.min(...sparkline);
    const span = Math.max(0.0001, max - min);
    const points = sparkline.map((value, index) => ({
      x: trackX + (index / (sparkline.length - 1)) * trackW,
      y: sparkY - ((value - min) / span) * sparkH,
    }));
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1];
      const to = points[index];
      fillPlate(ctx, Math.min(from.x, to.x), Math.min(from.y, to.y), Math.max(1.4, Math.abs(to.x - from.x)), 1.4, withAlpha(accent, 0.75 * appear));
    }
    const last = points[points.length - 1];
    fillCircle(ctx, last.x, last.y, Math.max(2, h * 0.016), withAlpha(accent, appear));
  } else if (subtitle && headline) {
    drawRun(ctx, subtitle, x + w * 0.08, y + h * 0.9, {
      size: Math.max(9, h * 0.05),
      family: theme.fontBody ?? FONT_UI,
      color: theme.textMuted,
      alpha: appear,
    });
  }
};

/** Simple warm glyph set for bento icon badges (no external assets). */
function drawIconGlyph(ctx: CanvasRenderingContext2D, name: string, cx: number, cy: number, size: number, accent: string): void {
  if (name === 'bolt' || name === 'spark' || name === 'zap') {
    ctx.beginPath();
    ctx.moveTo(cx + size * 0.15, cy - size);
    ctx.lineTo(cx - size * 0.45, cy + size * 0.12);
    ctx.lineTo(cx + size * 0.02, cy + size * 0.12);
    ctx.lineTo(cx - size * 0.12, cy + size);
    ctx.lineTo(cx + size * 0.5, cy - size * 0.1);
    ctx.lineTo(cx + size * 0.04, cy - size * 0.1);
    ctx.closePath();
    ctx.fillStyle = accent;
    ctx.fill();
    return;
  }
  if (name === 'chart' || name === 'growth') {
    fillPlate(ctx, cx - size * 0.7, cy + size * 0.2, size * 0.36, size * 0.7, accent);
    fillPlate(ctx, cx - size * 0.18, cy - size * 0.25, size * 0.36, size * 1.15, accent);
    fillPlate(ctx, cx + size * 0.34, cy - size * 0.6, size * 0.36, size * 1.5, accent);
    return;
  }
  fillCircle(ctx, cx, cy, size * 0.62, withAlpha(accent, 0.9));
  fillCircle(ctx, cx, cy, size * 0.3, accentInkPlaceholder);
}

const accentInkPlaceholder = 'rgba(15, 14, 13, 0.9)';

// ---------------------------------------------------------------------------
// 6 + 7. code block and terminal window
// ---------------------------------------------------------------------------

function drawWindowChrome(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: MotionSceneTheme,
  title: string,
): { bodyY: number; bodyH: number } {
  const radius = Math.min(w, h) * 0.06;
  withShadow(ctx, Math.max(8, h * 0.1), Math.max(2, h * 0.03), () => {
    fillRoundRect(ctx, x, y, w, h, radius, surfaceGradient(ctx, x, y, w, h, theme));
  });
  strokeRoundRect(ctx, x, y, w, h, radius, withAlpha(theme.border, 0.9), 1);
  const barH = Math.max(18, h * 0.12);
  fillRoundRect(ctx, x, y, w, barH, radius, withAlpha(theme.bgSecondary, 0.96));
  fillPlate(ctx, x + radius * 0.4, y + barH - 1, w - radius * 0.8, 1, withAlpha(theme.border, 0.8));

  // Window dots: warm, never neon.
  const dotR = Math.max(2.4, barH * 0.13);
  const dotY = y + barH / 2;
  const dotColors = [withAlpha(theme.accent, 0.95), withAlpha(theme.textPrimary, 0.35), withAlpha(theme.textPrimary, 0.2)];
  for (let index = 0; index < 3; index += 1) {
    fillCircle(ctx, x + barH * (0.42 + index * 0.42), dotY, dotR, dotColors[index]);
  }
  // Filename tab.
  if (title) {
    drawRun(ctx, title, x + w / 2, dotY, {
      size: Math.max(9, barH * 0.44),
      weight: 500,
      family: theme.fontMono ?? FONT_MONO,
      color: withAlpha(theme.textPrimary, 0.85),
      align: 'center',
      baseline: 'middle',
    });
  }
  return { bodyY: y + barH, bodyH: h - barH };
}

const renderCodeBlock: SceneLayerRenderer = ({ ctx, box, theme, accent, props, reveal }) => {
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;
  const filename = strProp(props, 'filename', 'scene.js');
  const language = strProp(props, 'language', 'javascript');
  const code = strProp(props, 'code', '', 6000);
  const revealMode = strProp(props, 'reveal', 'lines');
  const highlightLines = numberList(props, 'highlightLines').map((value) => Math.round(value));
  const { bodyY, bodyH } = drawWindowChrome(ctx, x, y, w, h, theme, filename);

  const lines = code.replace(/\r/g, '').split('\n');
  const visibleLines = Math.max(1, lines.length);
  const fontSize = clamp(Math.min(bodyW(w) / Math.max(12, maxLineLength(lines)) * 0.56, bodyH / (visibleLines * 1.55)), 8, 30);
  const lineHeight = fontSize * 1.5;
  const padding = Math.max(8, w * 0.035);
  const gutter = fontSize * 2.1;
  const typedChars = revealMode === 'chars' ? Math.floor(clamp01(reveal) * code.length) : -1;
  let charsSeen = 0;

  // Active line highlight bar.
  const activeLine = typedChars >= 0
    ? lines.findIndex((line) => {
        const end = charsSeen + line.length + 1;
        const hit = typedChars >= charsSeen && typedChars < end;
        charsSeen = end;
        return hit;
      })
    : Math.min(lines.length - 1, Math.floor(clamp01(reveal) * lines.length));

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, bodyY, w, bodyH);
  ctx.clip();
  if (activeLine >= 0) {
    fillPlate(ctx, x, bodyY + padding + activeLine * lineHeight - lineHeight * 0.12, w, lineHeight, withAlpha(accent, 0.08));
  }
  for (let index = 0; index < lines.length; index += 1) {
    const lineY = bodyY + padding + index * lineHeight + fontSize * 0.5;
    if (lineY > bodyY + bodyH + lineHeight) break;
    const lineVisible = revealMode === 'chars'
      ? typedChars >= charsSeen
      : clamp01(reveal) * lines.length >= index;
    const lineText = revealMode === 'chars' && typedChars >= 0
      ? lines[index].slice(0, Math.max(0, typedChars - charsSeen))
      : lines[index];
    const strong = highlightLines.includes(index + 1);
    // Gutter number.
    drawRun(ctx, String(index + 1), x + padding + gutter, lineY, {
      size: fontSize * 0.82,
      family: theme.fontMono ?? FONT_MONO,
      color: withAlpha(theme.textMuted, strong ? 0.95 : 0.6),
      align: 'right',
      baseline: 'middle',
      alpha: lineVisible ? 1 : 0.25,
    });
    if (lineVisible && lineText) {
      const tokens = tokeniseCode(lineText, language);
      let cursor = x + padding + gutter + fontSize * 0.8;
      for (const token of tokens) {
        const color = codeTokenColor(token.kind, theme);
        drawRun(ctx, token.text, cursor, lineY, {
          size: fontSize,
          family: theme.fontMono ?? FONT_MONO,
          color: strong ? withAlpha(color, 1) : withAlpha(color, 0.92),
          baseline: 'middle',
        });
        cursor += runWidth(ctx, token.text, { size: fontSize, family: theme.fontMono ?? FONT_MONO });
      }
    }
  }
  ctx.restore();

  // Blinking block cursor at the reveal tip.
  if (reveal < 1 && Math.floor(reveal * 2) % 2 === 0) {
    const caretLine = Math.max(0, Math.min(lines.length - 1, activeLine));
    const lineY = bodyY + padding + caretLine * lineHeight + fontSize * 0.5;
    const prefix = revealMode === 'chars' && typedChars >= 0 ? lines[caretLine].slice(0, Math.max(0, typedChars - charsBefore(lines, caretLine))) : '';
    const caretX = x + padding + gutter + fontSize * 0.8 + runWidth(ctx, prefix, { size: fontSize, family: theme.fontMono ?? FONT_MONO });
    fillPlate(ctx, caretX + 1, lineY - fontSize * 0.55, fontSize * 0.5, fontSize * 1.1, withAlpha(accent, 0.9));
  }
};

function bodyW(width: number): number {
  return Math.max(40, width);
}

function maxLineLength(lines: string[]): number {
  let max = 1;
  for (const line of lines) max = Math.max(max, line.length);
  return max;
}

function charsBefore(lines: string[], index: number): number {
  let total = 0;
  for (let cursor = 0; cursor < index; cursor += 1) total += lines[cursor].length + 1;
  return total;
}

const renderTerminalWindow: SceneLayerRenderer = ({ ctx, box, theme, accent, props, reveal }) => {
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;
  const title = strProp(props, 'title', 'zsh — mitti');
  const prompt = strProp(props, 'prompt', '$');
  const lines = stringList(props, 'lines');
  const cursor = boolProp(props, 'cursor', true);
  const revealMode = strProp(props, 'reveal', 'lines');
  const { bodyY, bodyH } = drawWindowChrome(ctx, x, y, w, h, theme, title);

  const rows = lines.length > 0 ? lines : [`${prompt} `];
  const fontSize = clamp(Math.min(w / Math.max(24, maxLineLength(rows) + prompt.length + 4) * 0.6, bodyH / (rows.length * 1.9)), 8, 26);
  const lineHeight = fontSize * 1.65;
  const padding = Math.max(8, w * 0.04);
  const visible = revealMode === 'chars' ? rows.length : Math.ceil(clamp01(reveal) * rows.length);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, bodyY, w, bodyH);
  ctx.clip();
  for (let index = 0; index < rows.length; index += 1) {
    const lineY = bodyY + padding + index * lineHeight + fontSize * 0.5;
    if (lineY > bodyY + bodyH) break;
    const shown = index < visible;
    const alpha = shown ? 1 : 0.16;
    const isCommand = index === 0;
    const label = isCommand ? `${prompt} ${rows[index]}` : rows[index];
    drawRun(ctx, label, x + padding, lineY, {
      size: fontSize,
      weight: isCommand ? 500 : 400,
      family: theme.fontMono ?? FONT_MONO,
      color: isCommand ? accent : withAlpha(theme.textPrimary, 0.88),
      baseline: 'middle',
      alpha,
    });
    if (index === rows.length - 1 && cursor && clamp01(reveal) < 1 && Math.floor(reveal * 2) % 2 === 0) {
      const labelWidth = runWidth(ctx, label, { size: fontSize, family: theme.fontMono ?? FONT_MONO });
      fillPlate(ctx, x + padding + labelWidth + fontSize * 0.3, lineY - fontSize * 0.55, fontSize * 0.5, fontSize * 1.1, withAlpha(accent, 0.9));
    }
  }
  ctx.restore();
};

// ---------------------------------------------------------------------------
// 8 + 9. charts
// ---------------------------------------------------------------------------

function chartFrame(
  ctx: CanvasRenderingContext2D,
  box: LayerBox,
  theme: MotionSceneTheme,
  title: string,
): { plot: LayerBox; titleY: number } {
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;
  const titleSize = Math.max(10, h * 0.09);
  if (title) {
    drawRun(ctx, title, x, y + titleSize * 0.8, {
      size: titleSize,
      weight: 500,
      family: theme.fontMono ?? FONT_MONO,
      color: theme.textMuted,
      tracking: Math.max(0.5, titleSize * 0.06),
    });
  }
  const top = y + titleSize * 1.9;
  const plot: LayerBox = { x, y: top, width: w, height: Math.max(20, y + h - top) };
  // Baseline + hairline grid.
  fillPlate(ctx, plot.x, plot.y + plot.height, plot.width, 1, withAlpha(theme.border, 1));
  for (let step = 1; step <= 3; step += 1) {
    const lineY = plot.y + (plot.height * step) / 4;
    fillPlate(ctx, plot.x, lineY, plot.width, 1, withAlpha(theme.border, 0.4));
  }
  return { plot, titleY: y + titleSize };
}

const renderBarChart: SceneLayerRenderer = ({ ctx, box, theme, accent, props, progress }) => {
  const title = strProp(props, 'title', '');
  const labels = stringList(props, 'labels');
  const values = numberList(props, 'values');
  const unit = strProp(props, 'unit', '');
  const { plot } = chartFrame(ctx, box, theme, title);
  const count = Math.max(1, Math.min(values.length || labels.length || 1, 12));
  if (values.length === 0) return;
  const max = Math.max(...values.map((value) => Math.abs(value)), 0.0001);
  const gap = plot.width * 0.06;
  const slot = (plot.width - gap * (count + 1)) / count;
  const barWidth = Math.max(4, Math.min(slot, plot.width / (count * 1.9)));
  const labelSize = Math.max(8, plot.height * 0.09);
  const baseY = plot.y + plot.height;

  for (let index = 0; index < count; index += 1) {
    const value = values[index] ?? 0;
    const growth = solveSpring(clamp01((progress - index * 0.06) / 0.7) * 0.8, { stiffness: 130, damping: 16, from: 0, to: 1 });
    const barH = Math.max(1, (Math.abs(value) / max) * plot.height * 0.86 * clamp01(growth));
    const barX = plot.x + gap + index * (slot + gap) + (slot - barWidth) / 2;
    const barY = baseY - barH;
    const isMax = Math.abs(value) >= max - 0.0001;
    fillRoundRect(ctx, barX, barY, barWidth, barH, Math.min(barWidth * 0.28, 8), isMax ? accent : withAlpha(theme.surface, 1));
    if (!isMax) strokeRoundRect(ctx, barX, barY, barWidth, barH, Math.min(barWidth * 0.28, 8), withAlpha(theme.border, 0.9), 1);
    // Top cap highlight.
    fillRoundRect(ctx, barX, barY, barWidth, Math.max(1.5, barWidth * 0.1), 1.5, withAlpha(isMax ? theme.accentBright : theme.textPrimary, 0.5));
    // Value callout.
    if (barH > labelSize * 1.6) {
      drawRun(ctx, `${formatNumber(value)}${unit}`, barX + barWidth / 2, barY - labelSize * 0.7, {
        size: labelSize,
        weight: 500,
        family: theme.fontMono ?? FONT_MONO,
        color: isMax ? accent : withAlpha(theme.textPrimary, 0.85),
        align: 'center',
        baseline: 'middle',
      });
    }
    // Axis label.
    const label = labels[index] ?? String(index + 1);
    drawRun(ctx, label, barX + barWidth / 2, baseY + labelSize * 1.1, {
      size: labelSize * 0.85,
      family: theme.fontBody ?? FONT_UI,
      color: theme.textMuted,
      align: 'center',
      baseline: 'middle',
    });
  }
};

const renderLineChart: SceneLayerRenderer = ({ ctx, box, theme, accent, props, progress }) => {
  const title = strProp(props, 'title', '');
  const values = numberList(props, 'values');
  const labels = stringList(props, 'labels');
  const unit = strProp(props, 'unit', '');
  const showEndpoint = boolProp(props, 'showEndpoint', true);
  const { plot } = chartFrame(ctx, box, theme, title);
  if (values.length < 2) return;

  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = Math.max(0.0001, max - min);
  const labelSize = Math.max(8, plot.height * 0.09);
  const points = values.map((value, index) => ({
    x: plot.x + (index / (values.length - 1)) * plot.width,
    y: plot.y + plot.height - ((value - min) / span) * plot.height * 0.86 - plot.height * 0.05,
  }));

  const drawn = clamp01(ease('easeOut', progress));
  const tipIndex = Math.max(1, Math.floor(drawn * (points.length - 1)) + 1);

  // Area under the drawn curve.
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.x, plot.y - plot.height * 0.1, plot.width, plot.height * 1.15);
  ctx.clip();
  for (let index = 1; index < Math.min(tipIndex + 1, points.length); index += 1) {
    const from = points[index - 1];
    const to = points[index];
    const steps = 6;
    for (let step = 1; step <= steps; step += 1) {
      const t0 = (step - 1) / steps;
      const t1 = step / steps;
      const y0 = from.y + (to.y - from.y) * t0;
      const y1 = from.y + (to.y - from.y) * t1;
      const x0 = from.x + (to.x - from.x) * t0;
      const x1 = from.x + (to.x - from.x) * t1;
      fillPlate(ctx, x0, Math.min(y0, y1), Math.max(0.6, x1 - x0), Math.abs(y1 - y0) + 0.6, withAlpha(accent, 0.7));
      fillPlate(ctx, x0, Math.min(y0, y1), Math.max(0.6, x1 - x0), Math.max(0, plot.y + plot.height - Math.min(y0, y1)), withAlpha(accent, 0.07));
    }
  }
  ctx.restore();

  // Endpoint dot + callout.
  const tip = points[Math.min(tipIndex, points.length - 1)];
  if (showEndpoint && drawn > 0.05) {
    const glow = radialGradient(ctx, tip.x, tip.y, 0, Math.max(10, plot.height * 0.12), [
      [0, withAlpha(accent, 0.5)],
      [1, withAlpha(accent, 0)],
    ]);
    fillCircle(ctx, tip.x, tip.y, Math.max(10, plot.height * 0.12), glow);
    fillCircle(ctx, tip.x, tip.y, Math.max(2.5, plot.height * 0.02), theme.textPrimary);
    const value = values[Math.min(tipIndex, values.length - 1)];
    drawRun(ctx, `${formatNumber(value)}${unit}`, tip.x, tip.y - labelSize * 1.5, {
      size: labelSize,
      weight: 500,
      family: theme.fontMono ?? FONT_MONO,
      color: accent,
      align: 'center',
      baseline: 'middle',
    });
  }

  // Axis labels (first / middle / last to avoid collisions).
  const tickIndexes = [0, Math.floor((points.length - 1) / 2), points.length - 1];
  for (const index of new Set(tickIndexes)) {
    const label = labels[index] ?? String(index + 1);
    drawRun(ctx, label, points[index].x, plot.y + plot.height + labelSize * 1.1, {
      size: labelSize * 0.85,
      family: theme.fontBody ?? FONT_UI,
      color: theme.textMuted,
      align: index === 0 ? 'left' : index === points.length - 1 ? 'right' : 'center',
      baseline: 'middle',
    });
  }
};

// ---------------------------------------------------------------------------
// 10. counter
// ---------------------------------------------------------------------------

const renderCounter: SceneLayerRenderer = ({ ctx, box, theme, accent, props, progress }) => {
  const from = numProp(props, 'from', 0);
  const to = numProp(props, 'to', 100);
  const prefix = strProp(props, 'prefix', '');
  const suffix = strProp(props, 'suffix', '');
  const label = strProp(props, 'label', '');
  const decimals = Math.round(numProp(props, 'decimals', 0, 0, 6));
  const size = numProp(props, 'size', 140, 12, 600);
  const eased = solveSpring(clamp01(progress) * 0.9, { stiffness: 120, damping: 18, from: 0, to: 1 });
  const value = from + (to - from) * clamp01(eased);
  const display = `${prefix}${formatNumber(value, { decimals, thousands: true })}${suffix}`;

  drawRun(ctx, display, box.x + box.width / 2, box.y + box.height * 0.46, {
    size,
    weight: 600,
    family: theme.fontDisplay ?? FONT_UI,
    color: theme.textPrimary,
    align: 'center',
    baseline: 'middle',
  });
  // Accent underline that grows with the count.
  const ruleY = box.y + box.height * 0.72;
  fillPlate(ctx, box.x + box.width * 0.5 - box.width * 0.16, ruleY, box.width * 0.32 * clamp01(eased), Math.max(2, size * 0.02), accent);
  if (label) {
    drawRun(ctx, label, box.x + box.width / 2, box.y + box.height * 0.86, {
      size: Math.max(10, Math.min(size * 0.2, box.height * 0.14)),
      family: theme.fontMono ?? FONT_MONO,
      color: theme.textMuted,
      align: 'center',
      baseline: 'middle',
      tracking: 1,
    });
  }
};

// ---------------------------------------------------------------------------
// 11. badge
// ---------------------------------------------------------------------------

const renderBadge: SceneLayerRenderer = ({ ctx, box, theme, accent, props, reveal }) => {
  const text = strProp(props, 'text', '');
  if (!text) return;
  const variant = strProp(props, 'variant', 'pill');
  const size = Math.max(10, Math.min(box.height * 0.5, box.width * 0.16));
  const width = Math.min(box.width, runWidth(ctx, text, { size, family: theme.fontMono ?? FONT_MONO, tracking: size * 0.08 }) + size * 1.6);
  const height = size * 1.9;
  const x = box.x + (box.width - width) / 2;
  const y = box.y + (box.height - height) / 2;
  const pop = ease('spring', clamp01(reveal));
  ctx.save();
  ctx.translate(x + width / 2, y + height / 2);
  ctx.scale(0.8 + 0.2 * pop, 0.8 + 0.2 * pop);
  ctx.translate(-(x + width / 2), -(y + height / 2));
  if (variant === 'solid') {
    fillRoundRect(ctx, x, y, width, height, height / 2, withAlpha(theme.surface, 1));
    strokeRoundRect(ctx, x, y, width, height, height / 2, withAlpha(theme.border, 1), 1);
  } else if (variant === 'outline') {
    strokeRoundRect(ctx, x, y, width, height, height / 2, withAlpha(accent, 0.9), 1.5);
  } else {
    fillRoundRect(ctx, x, y, width, height, height / 2, withAlpha(accent, 0.95));
  }
  const ink = variant === 'pill' ? accentInk(theme) : theme.textPrimary;
  drawRun(ctx, text, x + width / 2, y + height / 2, {
    size,
    weight: 500,
    family: theme.fontMono ?? FONT_MONO,
    color: ink,
    align: 'center',
    baseline: 'middle',
    tracking: Math.max(1, size * 0.08),
  });
  ctx.restore();
};

// ---------------------------------------------------------------------------
// 12. vector shape
// ---------------------------------------------------------------------------

const renderVectorShape: SceneLayerRenderer = ({ ctx, box, frameWidth, frameHeight, theme, accent, props, seed, progress, reveal }) => {
  const shape = strProp(props, 'shape', 'rect');
  const stage: ReactBitsStage = {
    width: frameWidth,
    height: frameHeight,
    cx: frameWidth / 2,
    cy: frameHeight / 2,
    safe: Math.min(frameWidth, frameHeight) * 0.03,
  };
  if (shape === 'svgPath') {
    const d = strProp(props, 'd', 'M 0 0 L 100 0 L 100 100 Z', 4000);
    drawSvgPath(ctx, stage, d, {
      x: box.x,
      y: box.y,
      scale: numProp(props, 'scale', Math.min(box.width, box.height) / 100, 0.01, 100),
      progress: clamp01(Math.max(progress, reveal)),
      stroke: props.stroke === null ? null : resolveColor(props.stroke, theme, accent),
      fill: typeof props.fill === 'string' ? resolveColor(props.fill, theme, accent) : null,
      lineWidth: numProp(props, 'lineWidth', 4, 0.5, 64),
      theme,
    });
    return;
  }
  if (shape === 'crosshair') {
    drawCrosshair(ctx, stage, {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      radius: Math.min(box.width, box.height) * 0.45,
      progress: clamp01(Math.max(progress, reveal)),
      color: accent,
      theme,
    });
    return;
  }
  if (shape === 'sparkBurst') {
    drawSparkBurst(ctx, stage, {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      radius: Math.min(box.width, box.height) * 0.48,
      progress,
      seed,
      color: accent,
      theme,
    });
    return;
  }
  const fill = resolveColor(props.fill, theme, withAlpha(accent, 0.95));
  const strokeValue = props.stroke;
  const hasStroke = strokeValue === true || (typeof strokeValue === 'string' && strokeValue.trim().length > 0);
  const stroke = hasStroke
    ? strokeValue === true ? withAlpha(theme.textPrimary, 0.7) : resolveColor(strokeValue, theme, withAlpha(theme.textPrimary, 0.7))
    : withAlpha(theme.border, 0.9);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const rx = box.width / 2;
  const ry = box.height / 2;

  if (shape === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (hasStroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(1, Math.min(rx, ry) * 0.08);
      ctx.stroke();
    }
    return;
  }
  if (shape === 'triangle') {
    trianglePath(ctx, cx, cy, rx, ry);
    ctx.fillStyle = fill;
    ctx.fill();
    if (hasStroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(1, Math.min(rx, ry) * 0.08);
      ctx.stroke();
    }
    return;
  }
  if (shape === 'star') {
    starPath(ctx, cx, cy, Math.min(rx, ry), Math.min(rx, ry) * 0.46, 5);
    ctx.fillStyle = fill;
    ctx.fill();
    return;
  }
  if (shape === 'blob') {
    blobPath(ctx, cx, cy, rx, ry, seed);
    ctx.fillStyle = fill;
    ctx.fill();
    return;
  }
  if (shape === 'ring') {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.58, ry * 0.58, 0, 0, Math.PI * 2);
    ctx.fillStyle = theme.bgPrimary;
    ctx.fill();
    if (hasStroke) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(1, Math.min(rx, ry) * 0.06);
      ctx.stroke();
    }
    return;
  }
  // rect (rounded squircle).
  fillRoundRect(ctx, box.x, box.y, box.width, box.height, Math.min(rx, ry) * 0.22, fill);
  if (hasStroke) strokeRoundRect(ctx, box.x, box.y, box.width, box.height, Math.min(rx, ry) * 0.22, stroke, Math.max(1, Math.min(rx, ry) * 0.06));
};

// ---------------------------------------------------------------------------
// 13. arrow callout
// ---------------------------------------------------------------------------

const renderArrowCallout: SceneLayerRenderer = ({ ctx, box, theme, accent, props, reveal, progress }) => {
  const from = pointProp(props, 'from', { x: -0.2, y: 0 });
  const to = pointProp(props, 'to', { x: 0.2, y: 0 });
  const label = strProp(props, 'label', '');
  const curve = numProp(props, 'curve', 0.15, -1, 1);
  void progress;

  // Normalized offsets from the frame centre -> layer space.
  const start = { x: box.x + box.width / 2 + from.x * box.width, y: box.y + box.height / 2 + from.y * box.height };
  const end = { x: box.x + box.width / 2 + to.x * box.width, y: box.y + box.height / 2 + to.y * box.height };
  const drawn = clamp01(ease('easeOut', reveal));
  const samples = 24;
  const points: Array<{ x: number; y: number }> = [];
  for (let index = 0; index <= samples; index += 1) {
    const t = index / samples;
    const bend = Math.sin(t * Math.PI) * curve * Math.hypot(end.x - start.x, end.y - start.y) * 0.6;
    points.push({
      x: start.x + (end.x - start.x) * t - Math.sin(Math.PI * t) * 0 + bend * (end.y === start.y ? 1 : 0) * 0,
      y: start.y + (end.y - start.y) * t - bend,
    });
  }
  const tipIndex = Math.max(1, Math.floor(drawn * samples));
  // Stroke the visible part as thin plates so every engine rasterises it.
  for (let index = 1; index <= tipIndex; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const steps = 3;
    for (let step = 0; step < steps; step += 1) {
      const t0 = step / steps;
      const t1 = (step + 1) / steps;
      const x0 = a.x + (b.x - a.x) * t0;
      const y0 = a.y + (b.y - a.y) * t0;
      const x1 = a.x + (b.x - a.x) * t1;
      const y1 = a.y + (b.y - a.y) * t1;
      const length = Math.hypot(x1 - x0, y1 - y0);
      if (length <= 0) continue;
      ctx.save();
      ctx.translate(x0, y0);
      ctx.rotate(Math.atan2(y1 - y0, x1 - x0));
      ctx.fillStyle = withAlpha(accent, 0.92);
      ctx.fillRect(0, -1.6, length + 1.6, 3.2);
      ctx.restore();
    }
  }
  // Start marker + arrowhead.
  fillCircle(ctx, start.x, start.y, Math.max(4, box.width * 0.006), withAlpha(theme.textPrimary, 0.9));
  const tip = points[Math.min(tipIndex, points.length - 1)];
  const prev = points[Math.max(0, Math.min(tipIndex, points.length - 1) - 1)];
  const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x);
  const head = Math.max(8, box.width * 0.016);
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(tip.x - Math.cos(angle - 0.4) * head, tip.y - Math.sin(angle - 0.4) * head);
  ctx.lineTo(tip.x - Math.cos(angle + 0.4) * head, tip.y - Math.sin(angle + 0.4) * head);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();

  if (label) {
    const mid = points[Math.floor(points.length / 2)];
    const size = Math.max(11, box.height * 0.035);
    const width = runWidth(ctx, label, { size, family: theme.fontMono ?? FONT_MONO }) + size * 1.4;
    const height = size * 1.9;
    fillRoundRect(ctx, mid.x - width / 2, mid.y - height / 2, width, height, height / 2, withAlpha(theme.bgSecondary, 0.94));
    strokeRoundRect(ctx, mid.x - width / 2, mid.y - height / 2, width, height, height / 2, withAlpha(theme.border, 1), 1);
    drawRun(ctx, label, mid.x, mid.y, {
      size,
      family: theme.fontMono ?? FONT_MONO,
      color: theme.textPrimary,
      align: 'center',
      baseline: 'middle',
    });
  }
};

// ---------------------------------------------------------------------------
// 14. device mockup
// ---------------------------------------------------------------------------

const renderDeviceMockup: SceneLayerRenderer = ({ ctx, box, theme, accent, props, reveal }) => {
  const device = strProp(props, 'device', 'phone');
  const title = strProp(props, 'title', '');
  const lines = stringList(props, 'lines');
  const appear = ease('easeOut', clamp01(reveal));
  const x = box.x;
  const y = box.y;
  const w = box.width;
  const h = box.height;

  if (device === 'browser') {
    const radius = Math.min(w, h) * 0.06;
    withShadow(ctx, Math.max(10, h * 0.1), Math.max(2, h * 0.03), () => {
      fillRoundRect(ctx, x, y, w, h, radius, surfaceGradient(ctx, x, y, w, h, theme));
    });
    strokeRoundRect(ctx, x, y, w, h, radius, withAlpha(theme.border, 1), 1);
    const barH = Math.max(16, h * 0.13);
    fillRoundRect(ctx, x, y, w, barH, radius, withAlpha(theme.bgSecondary, 0.95));
    const dotY = y + barH / 2;
    for (let index = 0; index < 3; index += 1) {
      fillCircle(ctx, x + barH * (0.5 + index * 0.4), dotY, Math.max(2, barH * 0.1), withAlpha(theme.textPrimary, 0.28));
    }
    // URL / title pill.
    const pillX = x + w * 0.22;
    const pillW = w * 0.56;
    fillRoundRect(ctx, pillX, y + barH * 0.2, pillW, barH * 0.6, barH * 0.3, withAlpha(theme.bgPrimary, 0.7));
    if (title) {
      drawRun(ctx, title, pillX + pillW / 2, dotY, {
        size: Math.max(8, barH * 0.34),
        family: theme.fontMono ?? FONT_MONO,
        color: theme.textMuted,
        align: 'center',
        baseline: 'middle',
      });
    }
    // Content rows that "load" in with the reveal.
    const rowTop = y + barH + h * 0.1;
    const rowH = Math.max(8, h * 0.09);
    const rows = lines.length > 0 ? lines : ['', '', ''];
    for (let index = 0; index < rows.length; index += 1) {
      const rowY = rowTop + index * rowH * 1.7;
      if (rowY > y + h - rowH) break;
      const rowReveal = clamp01((appear - index * 0.12) / 0.7);
      const rowW = (w * 0.82) * rowReveal;
      fillRoundRect(ctx, x + w * 0.09, rowY, rowW, rowH, rowH * 0.28, index === 0 ? withAlpha(accent, 0.85) : withAlpha(theme.surface, 1));
      if (index !== 0) strokeRoundRect(ctx, x + w * 0.09, rowY, rowW, rowH, rowH * 0.28, withAlpha(theme.border, 0.8), 1);
    }
    return;
  }

  // phone
  const radius = Math.min(w, h) * 0.12;
  withShadow(ctx, Math.max(12, w * 0.12), Math.max(2, h * 0.02), () => {
    fillRoundRect(ctx, x, y, w, h, radius, withAlpha(theme.bgSecondary, 1));
  });
  strokeRoundRect(ctx, x, y, w, h, radius, withAlpha(theme.border, 1), 1.5);
  const inset = Math.min(w, h) * 0.045;
  fillRoundRect(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, radius * 0.8, linearGradient(ctx, x, y, x + w, y + h, [
    [0, withAlpha(theme.surface, 1)],
    [1, withAlpha(theme.bgPrimary, 1)],
  ]));
  // Notch.
  const notchW = w * 0.34;
  fillRoundRect(ctx, x + (w - notchW) / 2, y + inset, notchW, Math.max(6, h * 0.022), Math.max(3, h * 0.011), withAlpha(theme.bgPrimary, 1));
  // Screen content.
  const screenX = x + inset * 1.8;
  const screenW = w - inset * 3.6;
  const contentTop = y + h * 0.18;
  if (title) {
    drawRun(ctx, title, x + w / 2, contentTop, {
      size: Math.max(10, w * 0.1),
      weight: 600,
      family: theme.fontDisplay ?? FONT_UI,
      color: theme.textPrimary,
      align: 'center',
      baseline: 'middle',
    });
  }
  const rows = lines.length > 0 ? lines : ['', '', ''];
  for (let index = 0; index < rows.length; index += 1) {
    const rowY = contentTop + h * 0.09 + index * h * 0.075;
    if (rowY > y + h * 0.82) break;
    const rowReveal = clamp01((appear - index * 0.1) / 0.7);
    fillRoundRect(ctx, screenX, rowY, screenW * rowReveal, Math.max(5, h * 0.03), 4, index === 0 ? withAlpha(accent, 0.85) : withAlpha(theme.surface, 1));
  }
  // Home indicator.
  fillRoundRect(ctx, x + w * 0.36, y + h - inset * 1.6, w * 0.28, Math.max(2, h * 0.006), 2, withAlpha(theme.textPrimary, 0.4));
};

// ---------------------------------------------------------------------------
// 15. cursor click
// ---------------------------------------------------------------------------

const renderCursorClick: SceneLayerRenderer = ({ ctx, box, theme, accent, props, progress, reveal }) => {
  const waypoints = arrProp(props, 'waypoints')
    .map((entry) => (isRecord(entry) ? {
      x: typeof entry.x === 'number' && Number.isFinite(entry.x) ? clamp(entry.x, -4, 4) : 0,
      y: typeof entry.y === 'number' && Number.isFinite(entry.y) ? clamp(entry.y, -4, 4) : 0,
      t: typeof entry.t === 'number' && Number.isFinite(entry.t) ? clamp(entry.t, 0, 1) : 0,
    } : null))
    .filter((entry): entry is { x: number; y: number; t: number } => entry !== null)
    .sort((a, b) => a.t - b.t);
  const clickAt = numProp(props, 'clickAt', 0.6, 0, 1);
  const label = strProp(props, 'label', '');
  const p = clamp01(Math.max(progress, reveal));
  if (waypoints.length === 0) return;

  const frameCenterX = box.x + box.width / 2;
  const frameCenterY = box.y + box.height / 2;
  const toPx = (point: { x: number; y: number }): { x: number; y: number } => ({
    x: frameCenterX + point.x * box.width,
    y: frameCenterY + point.y * box.height,
  });

  // Interpolate along the waypoint path in order.
  let cursor = toPx(waypoints[0]);
  const last = waypoints[waypoints.length - 1];
  if (p >= last.t) cursor = toPx(last);
  else {
    for (let index = 0; index < waypoints.length - 1; index += 1) {
      const a = waypoints[index];
      const b = waypoints[index + 1];
      if (p < a.t || p > b.t) continue;
      const span = Math.max(1e-4, b.t - a.t);
      const local = clamp01((p - a.t) / span);
      const eased = ease('easeInOut', local);
      const from = toPx(a);
      const to = toPx(b);
      cursor = { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased };
      break;
    }
  }

  // Click ripple rings after the click moment.
  if (p >= clickAt) {
    const ripple = clamp01((p - clickAt) / Math.max(0.05, 1 - clickAt));
    const base = Math.max(14, box.width * 0.03);
    for (let ring = 0; ring < 3; ring += 1) {
      const local = ripple - ring * 0.22;
      if (local <= 0 || local >= 1) continue;
      const radius = base + local * base * 2.6;
      ctx.beginPath();
      ctx.arc(cursor.x, cursor.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(accent, (1 - local) * 0.6);
      ctx.lineWidth = Math.max(1, base * 0.14 * (1 - local));
      ctx.stroke();
    }
    fillCircle(ctx, cursor.x, cursor.y, base * 0.5 * (1 - ripple), withAlpha(accent, 0.5 * (1 - ripple)));
  }

  // Pointer: a warm ivory arrow with a dark outline.
  const scale = Math.max(1, box.width * 0.0022);
  ctx.save();
  ctx.translate(cursor.x, cursor.y);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 26);
  ctx.lineTo(7, 19.5);
  ctx.lineTo(12, 30);
  ctx.lineTo(17, 27.5);
  ctx.lineTo(12, 17);
  ctx.lineTo(21, 16);
  ctx.closePath();
  ctx.fillStyle = theme.textPrimary;
  ctx.fill();
  ctx.strokeStyle = withAlpha(theme.bgPrimary, 0.85);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  if (label) {
    const size = Math.max(11, box.width * 0.018);
    const width = runWidth(ctx, label, { size, family: theme.fontMono ?? FONT_MONO }) + size * 1.6;
    const height = size * 2;
    const x = cursor.x + size * 1.7;
    const y = cursor.y + size * 0.4;
    fillRoundRect(ctx, x, y, width, height, height / 2, withAlpha(theme.bgSecondary, 0.95));
    strokeRoundRect(ctx, x, y, width, height, height / 2, withAlpha(theme.border, 1), 1);
    drawRun(ctx, label, x + width / 2, y + height / 2, {
      size,
      family: theme.fontMono ?? FONT_MONO,
      color: theme.textPrimary,
      align: 'center',
      baseline: 'middle',
    });
  }
};

// ---------------------------------------------------------------------------
// registry
// ---------------------------------------------------------------------------

export const SCENE_LAYER_RENDERERS: Record<MotionSceneLayerKind, SceneLayerRenderer> = {
  background: renderBackground,
  gridBackground: renderGridBackground,
  particleField: renderParticleField,
  kineticText: renderKineticText,
  bentoCard: renderBentoCard,
  codeBlock: renderCodeBlock,
  terminalWindow: renderTerminalWindow,
  barChart: renderBarChart,
  lineChart: renderLineChart,
  counter: renderCounter,
  badge: renderBadge,
  vectorShape: renderVectorShape,
  arrowCallout: renderArrowCallout,
  deviceMockup: renderDeviceMockup,
  cursorClick: renderCursorClick,
};

/** Default box fractions per kind, used when a layer omits width/height. */
export const LAYER_DEFAULT_SIZE: Record<MotionSceneLayerKind, { width: number; height: number }> = {
  background: { width: 1, height: 1 },
  gridBackground: { width: 1, height: 1 },
  particleField: { width: 1, height: 1 },
  kineticText: { width: 0.84, height: 0.3 },
  bentoCard: { width: 0.28, height: 0.34 },
  codeBlock: { width: 0.78, height: 0.44 },
  terminalWindow: { width: 0.74, height: 0.36 },
  barChart: { width: 0.62, height: 0.42 },
  lineChart: { width: 0.62, height: 0.42 },
  counter: { width: 0.6, height: 0.3 },
  badge: { width: 0.34, height: 0.09 },
  vectorShape: { width: 0.2, height: 0.24 },
  arrowCallout: { width: 1, height: 1 },
  deviceMockup: { width: 0.5, height: 0.62 },
  cursorClick: { width: 1, height: 1 },
};

/** Draw one layer. Unknown kinds are ignored; a broken layer cannot throw. */
export function renderSceneLayer(input: SceneLayerInput): void {
  const renderer = SCENE_LAYER_RENDERERS[input.layer.kind];
  if (!renderer) return;
  renderer(input);
}

/** Deterministic per-layer seed so particle/shape jitter is stable per layer. */
export function layerSeed(layer: MotionSceneLayer, specTitle: string, index: number): number {
  return hashSeed(`${specTitle}:${layer.id}:${layer.kind}:${index}`);
}

/** Helper used by mask-based reveals (exported for the renderer's wipe enter). */
export function revealRect(box: LayerBox, progress: number): { x: number; y: number; width: number; height: number } {
  return maskReveal(progress, { x: box.x, y: box.y, width: box.width, height: box.height }, { direction: 'left' });
}
