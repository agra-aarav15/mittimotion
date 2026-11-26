/**
 * The frozen `mm` Motion SDK for Mode 2 code-script reels.
 *
 * `renderScriptModule` re-establishes a TOP-LEFT design space before a script
 * runs (the compositor had translated the origin to the frame centre), so every
 * `mm.*` helper here draws in plain stage coordinates: `(0, 0)` is the top-left
 * corner of `mm.stage`, `x` grows right and `y` grows down. Scripts that talk to
 * the raw context must wrap those calls in `mm.stageSpace(ctx, fn)`.
 *
 * Everything in this module is pure maths plus canvas calls on the context the
 * script passes in: no timers, no DOM, no `Math.random`, no external assets, so
 * preview and export produce identical pixels for the same (script, time, size).
 *
 * The high-level helpers exist so 30–80 lines of generated JavaScript land as a
 * studio-grade frame instead of a rectangle: backgrounds, kinetic type, cards,
 * bento grids, code/terminal/browser/phone frames, charts and callouts — all in
 * the warm obsidian / ivory / terracotta house palette.
 */
import type { MotionSceneTheme, MotionParamSchema } from '../../core/types';
import {
  clamp,
  clamp01,
  ease,
  hash01,
  lerp,
  mapRange,
  smoothstep,
  spring,
  textReveal,
} from '../anim';
import {
  FONT_MONO,
  FONT_UI,
  drawParagraph,
  fitText,
  measureText as measureTextWidth,
  withAlpha,
  wrapText,
  type FontSpec,
} from '../draw';
import type { MotionSize } from '../types';
import {
  drawAuroraBg,
  drawBeamsBg,
  drawBlob,
  drawBlurReveal,
  drawCrosshair,
  drawCrtWarpBg,
  drawCurvedLoop,
  drawDecryptedText,
  drawDock,
  drawDotGridBg,
  drawGlassSurface,
  drawGlitchText,
  drawGradientText,
  drawGridDistortionBg,
  drawIridescenceBg,
  drawLightningBg,
  drawMagicBento,
  drawMarquee,
  drawRibbons,
  drawRotatingText,
  drawShinyText,
  drawSilkBg,
  drawSparkBurst,
  drawSplitFlapText,
  drawSplitPop,
  drawSpotlightCard,
  drawStarfieldBg,
  drawStepper,
  drawSvgPath,
  drawTiltedCard,
  drawTrueFocusText,
  drawWavesBg,
  type RbAuroraOptions,
  type RbBeamsOptions,
  type RbBlobOptions,
  type RbBlurRevealOptions,
  type RbCrosshairOptions,
  type RbCrtWarpOptions,
  type RbCurvedLoopOptions,
  type RbDecryptedTextOptions,
  type RbDockOptions,
  type RbDotGridOptions,
  type RbGlassSurfaceOptions,
  type RbGlitchTextOptions,
  type RbGradientTextOptions,
  type RbGridDistortionOptions,
  type RbIridescenceOptions,
  type RbLightningOptions,
  type RbMagicBentoOptions,
  type RbMarqueeOptions,
  type RbRibbonsOptions,
  type RbRotatingTextOptions,
  type RbShinyTextOptions,
  type RbSilkOptions,
  type RbSparkBurstOptions,
  type RbSplitFlapOptions,
  type RbSplitPopOptions,
  type RbSpotlightCardOptions,
  type RbStarfieldOptions,
  type RbStepperOptions,
  type RbSvgPathOptions,
  type RbTiltedCardOptions,
  type RbTrueFocusOptions,
  type RbWavesOptions,
} from '../reactBits';

export type { MotionSceneTheme, MotionParamSchema };

// ---------------------------------------------------------------------------
// palette + design space
// ---------------------------------------------------------------------------

/** The one house palette: warm obsidian, ivory and terracotta. No purple/cyan. */
export const MM_DEFAULT_THEME: MotionSceneTheme = {
  bgPrimary: '#0f0e0d',
  bgSecondary: '#12100e',
  surface: '#1b1816',
  border: '#2e2925',
  textPrimary: '#f3ede4',
  textMuted: '#a89e93',
  accent: '#ff6a1a',
  accentBright: '#f0a077',
  fontDisplay: 'Bricolage Grotesque',
  fontBody: 'Bricolage Grotesque',
  fontMono: 'JetBrains Mono',
};

/** Stable design spaces per aspect (the plan's 1920x1080 / 1080x1920 / 1080x1080). */
export const MM_DESIGN_SPACES = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
  tall: { width: 1080, height: 1350 },
} as const;

/** Pick the design space whose aspect is closest to `size`. */
export function designSpaceForSize(size: MotionSize): { width: number; height: number } {
  const width = Number.isFinite(size.width) && size.width > 0 ? size.width : 1920;
  const height = Number.isFinite(size.height) && size.height > 0 ? size.height : 1080;
  const aspect = width / height;
  if (aspect >= 1.2) return { ...MM_DESIGN_SPACES.landscape };
  if (aspect <= 0.62) return { ...MM_DESIGN_SPACES.portrait };
  if (aspect < 0.92) return { ...MM_DESIGN_SPACES.tall };
  return { ...MM_DESIGN_SPACES.square };
}

// ---------------------------------------------------------------------------
// types
// ---------------------------------------------------------------------------

export interface MotionSdkStage {
  width: number;
  height: number;
  cx: number;
  cy: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** 3% safe inset (matches the house safe area). */
  safe: number;
  aspect: number;
}

export type MotionSdkEaseName =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'cubicOut'
  | 'expoOut'
  | 'backOut';

export type MotionSdkEasing = (t: number) => number;

export interface MotionSdkCamera {
  zoom?: number;
  x?: number;
  y?: number;
  /** degrees */
  rotation?: number;
  /** shake intensity in design px, or a full shake spec */
  shake?: number | { amplitude?: number; frequency?: number; seed?: number; time?: number };
}

export interface MotionSdkRng {
  (): number;
}

export interface MotionSdkEasings {
  linear: MotionSdkEasing;
  easeIn: MotionSdkEasing;
  easeOut: MotionSdkEasing;
  easeInOut: MotionSdkEasing;
  cubicOut: MotionSdkEasing;
  expoOut: MotionSdkEasing;
  backOut: MotionSdkEasing;
}

export interface MotionSdkThemeOptions {
  theme?: Partial<MotionSceneTheme>;
}

export interface MotionSdkTextOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  size?: number;
  color?: string;
  align?: 'left' | 'center' | 'right';
  weight?: number;
  family?: string;
  maxWidth?: number;
  maxLines?: number;
  lineHeight?: number;
  alpha?: number;
  uppercase?: boolean;
  tracking?: number;
}

export interface MotionSdkKineticOptions extends MotionSdkTextOptions {
  /** 0..1 reveal progress for the whole block. */
  progress?: number;
  mode?: 'word' | 'char' | 'line';
  /** 0..0.9 fraction of the window used to stagger the tokens. */
  stagger?: number;
}

export interface MotionSdkParagraphOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  size?: number;
  color?: string;
  width?: number;
  lineHeight?: number;
  align?: 'left' | 'center' | 'right';
  weight?: number;
  family?: string;
  alpha?: number;
}

export interface MotionSdkBadgeOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  size?: number;
  color?: string;
  bg?: string;
  align?: 'left' | 'center' | 'right';
  alpha?: number;
  family?: string;
  weight?: number;
  uppercase?: boolean;
}

export interface MotionSdkCounterOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  from?: number;
  to?: number;
  progress?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  size?: number;
  color?: string;
  label?: string;
  labelSize?: number;
}

export interface MotionSdkBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MotionSdkCardOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  kicker?: string;
  headline?: string;
  subtitle?: string;
  icon?: string;
  progress?: number;
  accent?: string;
  alpha?: number;
}

export interface MotionSdkBentoCell {
  kicker?: string;
  metric?: string;
  headline?: string;
  subtitle?: string;
}

export interface MotionSdkBentoOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cells?: MotionSdkBentoCell[];
  columns?: number;
  gap?: number;
}

export interface MotionSdkWindowOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  title?: string;
  filename?: string;
  language?: string;
  url?: string;
  lines?: string[];
  code?: string;
  /** 0..1 line reveal */
  reveal?: number;
  startLine?: number;
  highlightLines?: number[];
  alpha?: number;
}

export interface MotionSdkCursorOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  size?: number;
  progress?: number;
  click?: boolean;
  label?: string;
  color?: string;
  alpha?: number;
}

export interface MotionSdkBarsOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  labels?: string[];
  values?: number[];
  progress?: number;
  max?: number;
  unit?: string;
  color?: string;
  highlight?: number;
}

export interface MotionSdkSparklineOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  values?: number[];
  progress?: number;
  color?: string;
  fill?: boolean;
}

export interface MotionSdkRingOptions extends MotionSdkThemeOptions {
  x?: number;
  y?: number;
  radius?: number;
  progress?: number;
  color?: string;
  trackColor?: string;
  label?: string;
  thickness?: number;
}

export interface MotionSdkDrawOptions {
  color?: string;
  alpha?: number;
  fill?: string | null;
  stroke?: string | null;
  lineWidth?: number;
}

export interface MotionSdkLineWipeOptions {
  x?: number;
  y?: number;
  width?: number;
  progress?: number;
  color?: string;
  thickness?: number;
  alpha?: number;
}

export interface MotionSdkArrowOptions {
  color?: string;
  lineWidth?: number;
  headSize?: number;
  progress?: number;
  alpha?: number;
}

export interface MotionSdkStageSpaceOptions {
  ctx: CanvasRenderingContext2D;
}

export interface MotionSdkOptions {
  width: number;
  height: number;
}

/** The frozen SDK object handed to every script file as `mm`. */
export interface MotionSdk {
  stage: MotionSdkStage;
  theme: MotionSceneTheme;
  clamp(value: number, min: number, max: number): number;
  lerp(a: number, b: number, t: number): number;
  remap(value: number, inMin: number, inMax: number, outMin: number, outMax: number): number;
  smoothstep(t: number): number;
  spring(t: number, options?: { stiffness?: number; damping?: number; mass?: number; from?: number; to?: number }): number;
  interpolate(
    t: number,
    inRange: readonly [number, number],
    outRange: readonly [number, number],
    easing?: MotionSdkEaseName | MotionSdkEasing,
  ): number;
  sequence(t: number, start: number, duration: number): number;
  stagger(
    t: number,
    index: number,
    count: number,
    options?: { step?: number; stagger?: number; spread?: number; start?: number; duration?: number; easing?: MotionSdkEaseName | MotionSdkEasing },
  ): number;
  easings: MotionSdkEasings;
  rng(seed?: number): MotionSdkRng;
  noise1D(x: number, seed?: number): number;
  stageSpace<T>(ctx: CanvasRenderingContext2D, fn: () => T): T;
  withCamera<T>(ctx: CanvasRenderingContext2D, camera: MotionSdkCamera, fn: () => T): T;
  bg: {
    solid(ctx: CanvasRenderingContext2D, color?: string): void;
    gradient(ctx: CanvasRenderingContext2D, options?: { from?: string; to?: string; angle?: number; theme?: Partial<MotionSceneTheme> }): void;
    grid(ctx: CanvasRenderingContext2D, options?: { spacing?: number; scroll?: number; alpha?: number; color?: string; dot?: boolean }): void;
    particles(
      ctx: CanvasRenderingContext2D,
      options?: { count?: number; seed?: number; speed?: number; style?: 'dust' | 'sparks' | 'confetti'; color?: string; time?: number; alpha?: number },
    ): void;
    aurora(ctx: CanvasRenderingContext2D, options?: RbAuroraOptions): void;
    silk(ctx: CanvasRenderingContext2D, options?: RbSilkOptions): void;
    beams(ctx: CanvasRenderingContext2D, options?: RbBeamsOptions): void;
    dotGrid(ctx: CanvasRenderingContext2D, options?: RbDotGridOptions): void;
    waves(ctx: CanvasRenderingContext2D, options?: RbWavesOptions): void;
    gridDistortion(ctx: CanvasRenderingContext2D, options?: RbGridDistortionOptions): void;
    crtWarp(ctx: CanvasRenderingContext2D, options?: RbCrtWarpOptions): void;
    iridescence(ctx: CanvasRenderingContext2D, options?: RbIridescenceOptions): void;
    lightning(ctx: CanvasRenderingContext2D, options?: RbLightningOptions): void;
    starfield(ctx: CanvasRenderingContext2D, options?: RbStarfieldOptions): void;
  };
  text: {
    title(ctx: CanvasRenderingContext2D, text: string, options?: MotionSdkTextOptions): void;
    kinetic(ctx: CanvasRenderingContext2D, text: string, options?: MotionSdkKineticOptions): void;
    paragraph(ctx: CanvasRenderingContext2D, text: string, options?: MotionSdkParagraphOptions): void;
    badge(ctx: CanvasRenderingContext2D, text: string, options?: MotionSdkBadgeOptions): void;
    counter(ctx: CanvasRenderingContext2D, options?: MotionSdkCounterOptions): void;
    blurReveal(ctx: CanvasRenderingContext2D, text: string, options?: RbBlurRevealOptions): void;
    splitPop(ctx: CanvasRenderingContext2D, text: string, options?: RbSplitPopOptions): void;
    decrypted(ctx: CanvasRenderingContext2D, text: string, options?: RbDecryptedTextOptions): void;
    shiny(ctx: CanvasRenderingContext2D, text: string, options?: RbShinyTextOptions): void;
    gradient(ctx: CanvasRenderingContext2D, text: string, options?: RbGradientTextOptions): void;
    glitch(ctx: CanvasRenderingContext2D, text: string, options?: RbGlitchTextOptions): void;
    curvedLoop(ctx: CanvasRenderingContext2D, text: string, options?: RbCurvedLoopOptions): void;
    splitFlap(ctx: CanvasRenderingContext2D, text: string, options?: RbSplitFlapOptions): void;
    rotating(ctx: CanvasRenderingContext2D, options?: RbRotatingTextOptions): void;
    trueFocus(ctx: CanvasRenderingContext2D, text: string, options?: RbTrueFocusOptions): void;
  };
  ui: {
    card(ctx: CanvasRenderingContext2D, options?: MotionSdkCardOptions): void;
    bentoGrid(ctx: CanvasRenderingContext2D, options?: MotionSdkBentoOptions): void;
    codeWindow(ctx: CanvasRenderingContext2D, options?: MotionSdkWindowOptions): void;
    terminal(ctx: CanvasRenderingContext2D, options?: MotionSdkWindowOptions): void;
    browserFrame(ctx: CanvasRenderingContext2D, options?: MotionSdkWindowOptions): void;
    phoneFrame(ctx: CanvasRenderingContext2D, options?: MotionSdkWindowOptions): void;
    cursor(ctx: CanvasRenderingContext2D, options?: MotionSdkCursorOptions): void;
    spotlightCard(ctx: CanvasRenderingContext2D, options?: RbSpotlightCardOptions): void;
    tiltedCard(ctx: CanvasRenderingContext2D, options?: RbTiltedCardOptions): void;
    glassSurface(ctx: CanvasRenderingContext2D, options?: RbGlassSurfaceOptions): void;
    magicBento(ctx: CanvasRenderingContext2D, options?: RbMagicBentoOptions): void;
    dock(ctx: CanvasRenderingContext2D, options?: RbDockOptions): void;
    marquee(ctx: CanvasRenderingContext2D, options?: RbMarqueeOptions): void;
    stepper(ctx: CanvasRenderingContext2D, options?: RbStepperOptions): void;
  };
  chart: {
    bars(ctx: CanvasRenderingContext2D, options?: MotionSdkBarsOptions): void;
    sparkline(ctx: CanvasRenderingContext2D, options?: MotionSdkSparklineOptions): void;
    ringProgress(ctx: CanvasRenderingContext2D, options?: MotionSdkRingOptions): void;
  };
  draw: {
    roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r?: number, options?: MotionSdkDrawOptions): void;
    pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, options?: MotionSdkDrawOptions): void;
    arrow(ctx: CanvasRenderingContext2D, from: { x: number; y: number }, to: { x: number; y: number }, options?: MotionSdkArrowOptions): void;
    glowCircle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color?: string, options?: { alpha?: number; core?: boolean }): void;
    lineWipe(
      ctx: CanvasRenderingContext2D,
      optionsOrX?: MotionSdkLineWipeOptions | number,
      y?: number,
      width?: number,
      progress?: number,
      color?: string,
    ): void;
    svgPath(ctx: CanvasRenderingContext2D, d: string, options?: RbSvgPathOptions): void;
    blob(ctx: CanvasRenderingContext2D, options?: RbBlobOptions): void;
    ribbons(ctx: CanvasRenderingContext2D, options?: RbRibbonsOptions): void;
    crosshair(ctx: CanvasRenderingContext2D, options?: RbCrosshairOptions): void;
    sparkBurst(ctx: CanvasRenderingContext2D, options?: RbSparkBurstOptions): void;
  };
}

// ---------------------------------------------------------------------------
// tiny coercion helpers (scripts are plain JS: never trust a value)
// ---------------------------------------------------------------------------

function num(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

/** Coerce an untrusted script value to display text. */
function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((entry) => asText(entry)).join(' ');
  return '';
}

function list(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => asText(entry));
}

function numbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const out: number[] = [];
  for (const entry of value) {
    const numeric = num(entry, Number.NaN);
    if (Number.isFinite(numeric)) out.push(numeric);
  }
  return out;
}

function resolveTheme(theme?: Partial<MotionSceneTheme>): MotionSceneTheme {
  return { ...MM_DEFAULT_THEME, ...(theme ?? {}) };
}

function fontString(size: number, weight: number, family: string): string {
  return `${Math.round(weight)} ${Math.max(1, Math.round(size * 100) / 100)}px ${family}`;
}

// ---------------------------------------------------------------------------
// easing + randomness
// ---------------------------------------------------------------------------

function easeInCubic(t: number): number {
  const v = clamp01(t);
  return v * v * v;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeInOutCubic(t: number): number {
  const v = clamp01(t);
  return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
}

function expoOut(t: number): number {
  const v = clamp01(t);
  return v >= 1 ? 1 : 1 - Math.pow(2, -10 * v);
}

function backOut(t: number): number {
  const v = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(v - 1, 3) + c1 * Math.pow(v - 1, 2);
}

export const MM_EASINGS: MotionSdkEasings = {
  linear: (t) => clamp01(t),
  easeIn: easeInCubic,
  easeOut: easeOutCubic,
  easeInOut: easeInOutCubic,
  cubicOut: easeOutCubic,
  expoOut,
  backOut,
};

function resolveEasing(easing?: MotionSdkEaseName | MotionSdkEasing): MotionSdkEasing {
  if (typeof easing === 'function') return easing;
  if (typeof easing === 'string' && easing in MM_EASINGS) return MM_EASINGS[easing];
  return MM_EASINGS.linear;
}

/** Deterministic 32-bit seed scramble. */
function scramble(seed: number): number {
  let x = Math.floor(Number.isFinite(seed) ? seed : 1) | 0;
  x = Math.imul(x ^ (x >>> 16), 2246822507);
  x = Math.imul(x ^ (x >>> 13), 3266489909);
  return (x ^ (x >>> 16)) >>> 0;
}

function createRng(seed: number): MotionSdkRng {
  let state = scramble(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noise1D(x: number, seed = 0): number {
  const position = Number.isFinite(x) ? x : 0;
  const i = Math.floor(position);
  const f = position - i;
  const a = hash01(i * 374761393 + seed * 668265263);
  const b = hash01((i + 1) * 374761393 + seed * 668265263);
  return lerp(a, b, smoothstep(f));
}

// ---------------------------------------------------------------------------
// canvas primitives (only methods every context implements)
// ---------------------------------------------------------------------------

/**
 * Rounded-rectangle path built from line segments, so it works on every 2D
 * context — including the headless test harness that has no `roundRect`/`arcTo`.
 */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(num(r, 0), Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (radius <= 0.01) {
    ctx.rect(x, y, w, h);
    return;
  }
  const steps = 6;
  const corner = (cx: number, cy: number, start: number): void => {
    for (let index = 0; index <= steps; index += 1) {
      const angle = start + (Math.PI / 2) * (index / steps);
      ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    }
  };
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  corner(x + w - radius, y + radius, -Math.PI / 2);
  ctx.lineTo(x + w, y + h - radius);
  corner(x + w - radius, y + h - radius, 0);
  ctx.lineTo(x + radius, y + h);
  corner(x + radius, y + h - radius, Math.PI / 2);
  ctx.lineTo(x, y + radius);
  corner(x + radius, y + radius, Math.PI);
  ctx.closePath();
}

function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  alpha = 1,
): void {
  ctx.save();
  ctx.fillStyle = withAlpha(color, clamp01(alpha));
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

function strokeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  lineWidth: number,
  alpha = 1,
): void {
  ctx.save();
  ctx.strokeStyle = withAlpha(color, clamp01(alpha));
  ctx.lineWidth = Math.max(0.5, lineWidth);
  roundRectPath(ctx, x, y, w, h, r);
  ctx.stroke();
  ctx.restore();
}

function fillCircle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha = 1,
): void {
  if (r <= 0) return;
  ctx.save();
  ctx.fillStyle = withAlpha(color, clamp01(alpha));
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function strokeLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth: number,
  alpha = 1,
): void {
  ctx.save();
  ctx.strokeStyle = withAlpha(color, clamp01(alpha));
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function fillRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  alpha = 1,
): void {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.fillStyle = withAlpha(color, clamp01(alpha));
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawLabel(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  options: {
    size: number;
    weight?: number;
    family?: string;
    color: string;
    align?: 'left' | 'center' | 'right';
    baseline?: 'top' | 'middle' | 'bottom' | 'alphabetic';
    alpha?: number;
    maxWidth?: number;
  },
): void {
  const content = options.maxWidth !== undefined && options.maxWidth > 0
    ? fitText(ctx, value, {
        maxWidth: options.maxWidth,
        maxLines: 1,
        startSize: options.size,
        minSize: Math.max(8, options.size * 0.5),
        weight: options.weight,
        family: options.family,
      }).lines[0] ?? ''
    : value;
  if (!content) return;
  ctx.save();
  ctx.font = fontString(options.size, options.weight ?? 500, options.family ?? FONT_UI);
  ctx.fillStyle = withAlpha(options.color, clamp01(options.alpha ?? 1));
  ctx.textAlign = options.align ?? 'left';
  ctx.textBaseline = options.baseline ?? 'alphabetic';
  ctx.fillText(content, x, y);
  ctx.restore();
}

function measure(ctx: CanvasRenderingContext2D, value: string, font: FontSpec): number {
  return measureTextWidth(ctx, value, font);
}

// ---------------------------------------------------------------------------
// SDK factory
// ---------------------------------------------------------------------------

/** Build the frozen `mm` object for one design space. */
export function createMotionSdk(options: MotionSdkOptions): MotionSdk {
  const width = num(options.width, MM_DESIGN_SPACES.landscape.width);
  const height = num(options.height, MM_DESIGN_SPACES.landscape.height);
  const stage: MotionSdkStage = {
    width,
    height,
    cx: width / 2,
    cy: height / 2,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    safe: Math.min(width, height) * 0.03,
    aspect: width / height,
  };

  /** Scale shared with every helper so type/geometry stays proportional. */
  const unit = Math.min(width, height) / 1080;

  function staggerProgress(
    t: number,
    index: number,
    count: number,
    opts: { step?: number; stagger?: number; spread?: number; start?: number; duration?: number; easing?: MotionSdkEaseName | MotionSdkEasing } = {},
  ): number {
    const total = Math.max(1, Math.floor(num(count, 1)));
    const safeIndex = clamp(Math.floor(num(index, 0)), 0, total - 1);
    const start = num(opts.start, 0);
    const window = Math.max(0.0001, num(opts.duration, 1));
    const spreadAmount = clamp(num(opts.spread, num(opts.stagger, 0.6)), 0, 0.95);
    const step = num(opts.step, (spreadAmount * window) / Math.max(1, total - 1 || 1));
    const localStart = start + safeIndex * step;
    const localWindow = Math.max(0.0001, num(opts.step, 0) > 0 ? window - safeIndex * step : window * (1 - spreadAmount));
    return resolveEasing(opts.easing ?? 'easeOut')(clamp01((num(t, 0) - localStart) / localWindow));
  }

  const easings = MM_EASINGS;

  const bg = {
    solid(ctx: CanvasRenderingContext2D, color?: string): void {
      fillRect(ctx, 0, 0, stage.width, stage.height, str(color, MM_DEFAULT_THEME.bgPrimary));
    },

    gradient(
      ctx: CanvasRenderingContext2D,
      options: { from?: string; to?: string; angle?: number; theme?: Partial<MotionSceneTheme> } = {},
    ): void {
      const theme = resolveTheme(options.theme);
      const from = str(options.from, theme.bgSecondary);
      const to = str(options.to, theme.bgPrimary);
      const angle = (num(options.angle, 135) * Math.PI) / 180;
      const dx = Math.cos(angle) * stage.width;
      const dy = Math.sin(angle) * stage.height;
      const originX = stage.cx - dx / 2;
      const originY = stage.cy - dy / 2;
      ctx.save();
      const createGradient = ctx.createLinearGradient;
      if (typeof createGradient === 'function') {
        const gradient = ctx.createLinearGradient(originX, originY, originX + dx, originY + dy);
        gradient.addColorStop(0, from);
        gradient.addColorStop(1, to);
        ctx.fillStyle = gradient;
      } else {
        ctx.fillStyle = from;
      }
      ctx.fillRect(0, 0, stage.width, stage.height);
      ctx.restore();
    },

    grid(
      ctx: CanvasRenderingContext2D,
      options: { spacing?: number; scroll?: number; alpha?: number; color?: string; dot?: boolean } = {},
    ): void {
      const spacing = Math.max(8, num(options.spacing, 96 * unit));
      const offset = ((num(options.scroll, 0) % spacing) + spacing) % spacing;
      const alpha = clamp01(num(options.alpha, 0.16));
      const color = str(options.color, MM_DEFAULT_THEME.textMuted);
      if (options.dot) {
        for (let x = offset; x <= stage.width; x += spacing) {
          for (let y = offset; y <= stage.height; y += spacing) {
            fillCircle(ctx, x, y, Math.max(0.6, 1.4 * unit), color, alpha);
          }
        }
        return;
      }
      const line = Math.max(0.5, 1 * unit);
      for (let x = offset; x <= stage.width; x += spacing) fillRect(ctx, x, 0, line, stage.height, color, alpha);
      for (let y = offset; y <= stage.height; y += spacing) fillRect(ctx, 0, y, stage.width, line, color, alpha);
    },

    particles(
      ctx: CanvasRenderingContext2D,
      options: { count?: number; seed?: number; speed?: number; style?: 'dust' | 'sparks' | 'confetti'; color?: string; time?: number; alpha?: number } = {},
    ): void {
      const theme = resolveTheme();
      const count = clamp(Math.floor(num(options.count, 70)), 0, 600);
      const random = createRng(num(options.seed, 7));
      const style = options.style === 'sparks' || options.style === 'confetti' ? options.style : 'dust';
      const speed = num(options.speed, 24 * unit);
      const time = num(options.time, 0);
      const alpha = clamp01(num(options.alpha, 0.5));
      const baseColor = str(options.color, style === 'sparks' ? theme.accent : theme.textMuted);
      for (let index = 0; index < count; index += 1) {
        const seedX = random();
        const seedY = random();
        const size = 1 + random() * (style === 'confetti' ? 5 : 3) * unit;
        const drift = speed * (style === 'dust' ? 0.35 : 1);
        const y = ((seedY * stage.height - time * drift) % stage.height + stage.height) % stage.height;
        const x = seedX * stage.width + Math.sin(time * 0.6 + index) * (style === 'dust' ? 6 * unit : 14 * unit);
        if (style === 'confetti') {
          fillRect(ctx, x, y, size * 1.6, size * 2.4, index % 3 === 0 ? theme.accentBright : baseColor, alpha);
        } else {
          fillCircle(ctx, x, y, size, baseColor, style === 'sparks' ? Math.min(1, alpha + 0.25) : alpha * 0.8);
        }
      }
    },

    aurora(ctx: CanvasRenderingContext2D, options?: RbAuroraOptions): void {
      drawAuroraBg(ctx, stage, options);
    },
    silk(ctx: CanvasRenderingContext2D, options?: RbSilkOptions): void {
      drawSilkBg(ctx, stage, options);
    },
    beams(ctx: CanvasRenderingContext2D, options?: RbBeamsOptions): void {
      drawBeamsBg(ctx, stage, options);
    },
    dotGrid(ctx: CanvasRenderingContext2D, options?: RbDotGridOptions): void {
      drawDotGridBg(ctx, stage, options);
    },
    waves(ctx: CanvasRenderingContext2D, options?: RbWavesOptions): void {
      drawWavesBg(ctx, stage, options);
    },
    gridDistortion(ctx: CanvasRenderingContext2D, options?: RbGridDistortionOptions): void {
      drawGridDistortionBg(ctx, stage, options);
    },
    crtWarp(ctx: CanvasRenderingContext2D, options?: RbCrtWarpOptions): void {
      drawCrtWarpBg(ctx, stage, options);
    },
    iridescence(ctx: CanvasRenderingContext2D, options?: RbIridescenceOptions): void {
      drawIridescenceBg(ctx, stage, options);
    },
    lightning(ctx: CanvasRenderingContext2D, options?: RbLightningOptions): void {
      drawLightningBg(ctx, stage, options);
    },
    starfield(ctx: CanvasRenderingContext2D, options?: RbStarfieldOptions): void {
      drawStarfieldBg(ctx, stage, options);
    },
  };

  const text = {
    title(ctx: CanvasRenderingContext2D, value: string, options: MotionSdkTextOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const content = asText(value);
      if (!content) return;
      const size = Math.max(10, num(options.size, stage.height * 0.085));
      const weight = num(options.weight, 700);
      const family = str(options.family, FONT_UI);
      const align = options.align ?? 'center';
      const x = num(options.x, stage.cx);
      const y = num(options.y, stage.cy);
      const maxWidth = num(options.maxWidth, stage.width * 0.86);
      const layout = fitText(ctx, options.uppercase ? content.toUpperCase() : content, {
        maxWidth,
        maxLines: Math.max(1, Math.floor(num(options.maxLines, 3))),
        startSize: size,
        minSize: Math.max(10, size * 0.45),
        weight,
        family,
        lineHeight: num(options.lineHeight, 1.06 * size),
      });
      const alpha = clamp01(num(options.alpha, 1));
      let cursorY = y - layout.height / 2 + layout.lineHeight / 2;
      for (const line of layout.lines) {
        if (line) {
          drawLabel(ctx, line, x, cursorY, {
            size: layout.size,
            weight,
            family,
            color: str(options.color, theme.textPrimary),
            align,
            baseline: 'middle',
            alpha,
          });
        }
        cursorY += layout.lineHeight;
      }
    },

    kinetic(ctx: CanvasRenderingContext2D, value: string, options: MotionSdkKineticOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const content = asText(value);
      if (!content) return;
      const size = Math.max(10, num(options.size, stage.height * 0.07));
      const weight = num(options.weight, 700);
      const family = str(options.family, FONT_UI);
      const align = options.align ?? 'center';
      const x = num(options.x, stage.cx);
      const maxWidth = num(options.maxWidth, stage.width * 0.86);
      const progress = clamp01(num(options.progress, 1));
      const reveal = clamp(num(options.stagger, 0.45), 0, 0.9);
      const color = str(options.color, theme.textPrimary);
      const alpha = clamp01(num(options.alpha, 1));
      const mode = options.mode === 'char' || options.mode === 'line' ? options.mode : 'word';
      const font: FontSpec = { size, weight, family };
      const layout = wrapText(ctx, content, { maxWidth, font, lineHeight: size * 1.12 });

      // Flatten the wrapped layout into tokens so staggering is global.
      const tokens: Array<{ value: string; line: number }> = [];
      layout.lines.forEach((line, lineIndex) => {
        if (mode === 'line') {
          tokens.push({ value: line, line: lineIndex });
          return;
        }
        if (mode === 'char') {
          for (const char of Array.from(line)) tokens.push({ value: char, line: lineIndex });
          return;
        }
        for (const word of line.split(/\s+/).filter(Boolean)) tokens.push({ value: word, line: lineIndex });
      });
      const count = Math.max(1, tokens.length);
      const lineWidths = layout.lines.map((line) => measure(ctx, line, font));
      const blockHeight = layout.lines.length * layout.lineHeight;
      let cursorY = num(options.y, stage.cy) - blockHeight / 2 + layout.lineHeight / 2;
      let tokenIndex = 0;
      for (let lineIndex = 0; lineIndex < layout.lines.length; lineIndex += 1) {
        const lineWidth = lineWidths[lineIndex] ?? 0;
        let cursorX = align === 'center' ? x - lineWidth / 2 : align === 'right' ? x - lineWidth : x;
        const lineTokens = tokens.filter((token) => token.line === lineIndex);
        if (mode !== 'char') cursorX = align === 'center' ? x - lineWidth / 2 : align === 'right' ? x - lineWidth : x;
        for (const token of lineTokens) {
          const local = resolveEasing('easeOut')(
            clamp01((progress - (tokenIndex / count) * reveal) / Math.max(0.1, 1 - reveal)),
          );
          if (local > 0.001) {
            const rise = (1 - local) * size * 0.5;
            drawLabel(ctx, token.value, cursorX, cursorY + rise, {
              size,
              weight,
              family,
              color,
              align: 'left',
              baseline: 'middle',
              alpha: alpha * local,
            });
          }
          cursorX += measure(ctx, token.value, font) + (mode === 'word' ? measure(ctx, ' ', font) : 0);
          tokenIndex += 1;
        }
        cursorY += layout.lineHeight;
      }
    },

    paragraph(ctx: CanvasRenderingContext2D, value: string, options: MotionSdkParagraphOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const content = asText(value);
      if (!content) return;
      const size = Math.max(8, num(options.size, stage.height * 0.03));
      drawParagraph(ctx, content, num(options.x, stage.safe * 2), num(options.y, stage.cy), {
        maxWidth: num(options.width, stage.width * 0.7),
        font: { size, weight: num(options.weight, 400), family: str(options.family, FONT_UI) },
        color: str(options.color, theme.textMuted),
        lineHeight: num(options.lineHeight, size * 1.45),
        align: options.align ?? 'left',
        alpha: clamp01(num(options.alpha, 1)),
      });
    },

    badge(ctx: CanvasRenderingContext2D, value: string, options: MotionSdkBadgeOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const content = asText(value);
      if (!content) return;
      const size = Math.max(8, num(options.size, 22 * unit));
      const family = str(options.family, FONT_MONO);
      const weight = num(options.weight, 600);
      const align = options.align ?? 'center';
      const alpha = clamp01(num(options.alpha, 1));
      const label = options.uppercase === false ? content : content.toUpperCase();
      const track = size * 0.14;
      const textWidth = measure(ctx, label, { size, weight, family }) + track * (label.length - 1);
      const padX = size * 0.9;
      const padY = size * 0.55;
      const boxWidth = textWidth + padX * 2;
      const boxHeight = size + padY * 2;
      const anchorX = num(options.x, stage.cx);
      const left = align === 'center' ? anchorX - boxWidth / 2 : align === 'right' ? anchorX - boxWidth : anchorX;
      const top = num(options.y, stage.cy) - boxHeight / 2;
      const bg = str(options.bg, theme.surface);
      fillRoundRect(ctx, left, top, boxWidth, boxHeight, boxHeight / 2, bg, alpha);
      strokeRoundRect(ctx, left, top, boxWidth, boxHeight, boxHeight / 2, theme.border, Math.max(1, unit), alpha);
      // Manual tracking so the mono caps read as a technical label.
      let cursorX = left + padX;
      const baseline = top + boxHeight / 2;
      for (const char of Array.from(label)) {
        drawLabel(ctx, char, cursorX, baseline, {
          size,
          weight,
          family,
          color: str(options.color, theme.textPrimary),
          align: 'left',
          baseline: 'middle',
          alpha,
        });
        cursorX += measure(ctx, char, { size, weight, family }) + track;
      }
    },

    counter(ctx: CanvasRenderingContext2D, options: MotionSdkCounterOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const progress = clamp01(num(options.progress, 1));
      const value = ease('easeOut', progress) * (num(options.to, 0) - num(options.from, 0)) + num(options.from, 0);
      const decimals = clamp(Math.round(num(options.decimals, 0)), 0, 6);
      const size = Math.max(12, num(options.size, stage.height * 0.12));
      const color = str(options.color, theme.textPrimary);
      const x = num(options.x, stage.cx);
      const y = num(options.y, stage.cy);
      const rendered = `${str(options.prefix, '')}${value.toFixed(decimals)}${str(options.suffix, '')}`;
      drawLabel(ctx, rendered, x, y, {
        size,
        weight: 700,
        family: FONT_UI,
        color,
        align: 'center',
        baseline: 'middle',
        maxWidth: stage.width * 0.8,
      });
      const label = str(options.label, '');
      if (label) {
        drawLabel(ctx, label.toUpperCase(), x, y + size * 0.78, {
          size: Math.max(8, num(options.labelSize, size * 0.2)),
          weight: 600,
          family: FONT_MONO,
          color: theme.textMuted,
          align: 'center',
          baseline: 'middle',
          maxWidth: stage.width * 0.7,
        });
      }
    },

    blurReveal(ctx: CanvasRenderingContext2D, value: string, options?: RbBlurRevealOptions): void {
      drawBlurReveal(ctx, stage, value, options);
    },
    splitPop(ctx: CanvasRenderingContext2D, value: string, options?: RbSplitPopOptions): void {
      drawSplitPop(ctx, stage, value, options);
    },
    decrypted(ctx: CanvasRenderingContext2D, value: string, options?: RbDecryptedTextOptions): void {
      drawDecryptedText(ctx, stage, value, options);
    },
    shiny(ctx: CanvasRenderingContext2D, value: string, options?: RbShinyTextOptions): void {
      drawShinyText(ctx, stage, value, options);
    },
    gradient(ctx: CanvasRenderingContext2D, value: string, options?: RbGradientTextOptions): void {
      drawGradientText(ctx, stage, value, options);
    },
    glitch(ctx: CanvasRenderingContext2D, value: string, options?: RbGlitchTextOptions): void {
      drawGlitchText(ctx, stage, value, options);
    },
    curvedLoop(ctx: CanvasRenderingContext2D, value: string, options?: RbCurvedLoopOptions): void {
      drawCurvedLoop(ctx, stage, value, options);
    },
    splitFlap(ctx: CanvasRenderingContext2D, value: string, options?: RbSplitFlapOptions): void {
      drawSplitFlapText(ctx, stage, value, options);
    },
    rotating(ctx: CanvasRenderingContext2D, options?: RbRotatingTextOptions): void {
      drawRotatingText(ctx, stage, options);
    },
    trueFocus(ctx: CanvasRenderingContext2D, value: string, options?: RbTrueFocusOptions): void {
      drawTrueFocusText(ctx, stage, value, options);
    },
  };

  function chrome(
    ctx: CanvasRenderingContext2D,
    box: MotionSdkBox,
    theme: MotionSceneTheme,
    radius: number,
    alpha: number,
  ): void {
    fillRoundRect(ctx, box.x, box.y, box.width, box.height, radius, theme.surface, alpha);
    strokeRoundRect(ctx, box.x, box.y, box.width, box.height, radius, theme.border, Math.max(1, unit), alpha);
  }

  function contentLines(
    ctx: CanvasRenderingContext2D,
    lines: string[],
    left: number,
    top: number,
    lineWidth: number,
    size: number,
    color: string,
    reveal: number,
    alpha: number,
    lineHeight: number,
  ): void {
    const visible = Math.ceil(clamp01(reveal) * lines.length);
    for (let index = 0; index < lines.length && index < visible; index += 1) {
      drawLabel(ctx, lines[index], left, top + index * lineHeight, {
        size,
        weight: 400,
        family: FONT_MONO,
        color,
        align: 'left',
        baseline: 'middle',
        alpha,
        maxWidth: lineWidth,
      });
    }
  }

  const ui = {
    card(ctx: CanvasRenderingContext2D, options: MotionSdkCardOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const box: MotionSdkBox = {
        x: num(options.x, stage.cx - stage.width * 0.35),
        y: num(options.y, stage.cy - stage.height * 0.2),
        width: Math.max(1, num(options.width, stage.width * 0.7)),
        height: Math.max(1, num(options.height, stage.height * 0.4)),
      };
      const alpha = clamp01(num(options.alpha, 1));
      const radius = 22 * unit;
      chrome(ctx, box, theme, radius, alpha);
      const pad = box.width * 0.07;
      const progress = clamp01(num(options.progress, 0));
      const kicker = str(options.kicker, '');
      if (kicker) {
        drawLabel(ctx, kicker.toUpperCase(), box.x + pad, box.y + pad, {
          size: 20 * unit,
          weight: 600,
          family: FONT_MONO,
          color: theme.accent,
          align: 'left',
          baseline: 'middle',
          alpha,
          maxWidth: box.width - pad * 2,
        });
      }
      const headline = str(options.headline, '');
      if (headline) {
        drawLabel(ctx, headline, box.x + pad, box.y + box.height * 0.42, {
          size: box.height * 0.2,
          weight: 700,
          family: FONT_UI,
          color: theme.textPrimary,
          align: 'left',
          baseline: 'middle',
          alpha,
          maxWidth: box.width - pad * 2 - (options.icon ? box.height * 0.28 : 0),
        });
      }
      const subtitle = str(options.subtitle, '');
      if (subtitle) {
        drawLabel(ctx, subtitle, box.x + pad, box.y + box.height * 0.62, {
          size: box.height * 0.085,
          weight: 400,
          family: FONT_UI,
          color: theme.textMuted,
          align: 'left',
          baseline: 'middle',
          alpha,
          maxWidth: box.width - pad * 2,
        });
      }
      if (options.icon) {
        const radiusIcon = box.height * 0.1;
        fillCircle(ctx, box.x + box.width - pad - radiusIcon, box.y + pad + radiusIcon, radiusIcon, theme.accent, alpha);
      }
      if (progress > 0) {
        const trackY = box.y + box.height - pad;
        const trackWidth = box.width - pad * 2;
        fillRoundRect(ctx, box.x + pad, trackY, trackWidth, 6 * unit, 3 * unit, theme.border, alpha);
        fillRoundRect(ctx, box.x + pad, trackY, trackWidth * progress, 6 * unit, 3 * unit, str(options.accent, theme.accent), alpha);
      }
    },

    bentoGrid(ctx: CanvasRenderingContext2D, options: MotionSdkBentoOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const cells = Array.isArray(options.cells) ? options.cells : [];
      if (cells.length === 0) return;
      const x = num(options.x, stage.safe * 2);
      const y = num(options.y, stage.cy - stage.height * 0.22);
      const width = Math.max(1, num(options.width, stage.width - stage.safe * 4));
      const height = Math.max(1, num(options.height, stage.height * 0.44));
      const columns = clamp(Math.floor(num(options.columns, cells.length === 4 ? 2 : Math.min(2, cells.length))), 1, 4);
      const gap = Math.max(0, num(options.gap, 24 * unit));
      const rows = Math.ceil(cells.length / columns);
      const cellWidth = (width - gap * (columns - 1)) / columns;
      const cellHeight = (height - gap * (rows - 1)) / rows;
      cells.forEach((cell, index) => {
        const column = index % columns;
        const row = Math.floor(index / columns);
        ui.card(ctx, {
          theme: options.theme,
          x: x + column * (cellWidth + gap),
          y: y + row * (cellHeight + gap),
          width: cellWidth,
          height: cellHeight,
          kicker: cell.kicker,
          headline: cell.metric ?? cell.headline,
          subtitle: cell.subtitle,
          icon: '•',
        });
      });
    },

    codeWindow(ctx: CanvasRenderingContext2D, options: MotionSdkWindowOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const box: MotionSdkBox = {
        x: num(options.x, stage.cx - stage.width * 0.38),
        y: num(options.y, stage.cy - stage.height * 0.26),
        width: Math.max(1, num(options.width, stage.width * 0.76)),
        height: Math.max(1, num(options.height, stage.height * 0.52)),
      };
      const alpha = clamp01(num(options.alpha, 1));
      const radius = 18 * unit;
      chrome(ctx, box, theme, radius, alpha);
      const barHeight = box.height * 0.1;
      fillRect(ctx, box.x, box.y, box.width, barHeight, theme.bgSecondary, alpha);
      const dot = Math.max(2, barHeight * 0.18);
      for (let index = 0; index < 3; index += 1) {
        fillCircle(ctx, box.x + barHeight * 0.5 + index * dot * 2.6, box.y + barHeight / 2, dot, index === 0 ? theme.accent : theme.border, alpha);
      }
      const filename = str(options.filename, '');
      if (filename) {
        drawLabel(ctx, filename, box.x + box.width / 2, box.y + barHeight / 2, {
          size: barHeight * 0.44,
          weight: 500,
          family: FONT_MONO,
          color: theme.textMuted,
          align: 'center',
          baseline: 'middle',
          alpha,
          maxWidth: box.width * 0.5,
        });
      }
      const rawLines = options.lines ? list(options.lines) : asText(options.code ?? '').split('\n');
      const lines = rawLines.length > 0 ? rawLines : [''];
      const gutter = box.width * 0.08;
      const size = Math.min(box.height * 0.06, box.width * 0.03);
      const lineHeight = size * 1.6;
      const top = box.y + barHeight + lineHeight * 0.8;
      const reveal = num(options.reveal, 1);
      const visible = Math.ceil(clamp01(reveal) * lines.length);
      const startLine = Math.floor(num(options.startLine, 1));
      const highlight = Array.isArray(options.highlightLines) ? options.highlightLines : [];
      for (let index = 0; index < lines.length && index < visible; index += 1) {
        const lineY = top + index * lineHeight;
        if (highlight.includes(index + startLine)) {
          fillRect(ctx, box.x + gutter * 0.4, lineY - lineHeight / 2, box.width - gutter * 0.8, lineHeight, theme.accent, 0.12 * alpha);
        }
        drawLabel(ctx, String(index + startLine), box.x + gutter * 0.8, lineY, {
          size: size * 0.85,
          weight: 400,
          family: FONT_MONO,
          color: withAlpha(theme.textMuted, 0.6),
          align: 'right',
          baseline: 'middle',
          alpha,
        });
        drawLabel(ctx, lines[index], box.x + gutter, lineY, {
          size,
          weight: 400,
          family: FONT_MONO,
          color: theme.textPrimary,
          align: 'left',
          baseline: 'middle',
          alpha,
          maxWidth: box.width - gutter - box.width * 0.04,
        });
      }
    },

    terminal(ctx: CanvasRenderingContext2D, options: MotionSdkWindowOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const box: MotionSdkBox = {
        x: num(options.x, stage.cx - stage.width * 0.36),
        y: num(options.y, stage.cy - stage.height * 0.24),
        width: Math.max(1, num(options.width, stage.width * 0.72)),
        height: Math.max(1, num(options.height, stage.height * 0.48)),
      };
      const alpha = clamp01(num(options.alpha, 1));
      const radius = 16 * unit;
      chrome(ctx, box, theme, radius, alpha);
      const barHeight = box.height * 0.11;
      fillRect(ctx, box.x, box.y, box.width, barHeight, theme.bgSecondary, alpha);
      const title = str(options.title, 'bash');
      drawLabel(ctx, title, box.x + box.width * 0.05, box.y + barHeight / 2, {
        size: barHeight * 0.42,
        weight: 500,
        family: FONT_MONO,
        color: theme.textMuted,
        align: 'left',
        baseline: 'middle',
        alpha,
      });
      const lines = options.lines ? list(options.lines) : [];
      const size = Math.min(box.height * 0.07, box.width * 0.032);
      const lineHeight = size * 1.65;
      const top = box.y + barHeight + lineHeight * 0.9;
      const visible = Math.ceil(clamp01(num(options.reveal, 1)) * lines.length);
      for (let index = 0; index < lines.length && index < visible; index += 1) {
        const prompt = index % 2 === 0 ? '$' : '>';
        drawLabel(ctx, `${prompt} ${lines[index]}`, box.x + box.width * 0.05, top + index * lineHeight, {
          size,
          weight: 400,
          family: FONT_MONO,
          color: index % 2 === 0 ? theme.textPrimary : theme.textMuted,
          align: 'left',
          baseline: 'middle',
          alpha,
          maxWidth: box.width * 0.9,
        });
      }
      if (visible < lines.length) {
        fillRect(ctx, box.x + box.width * 0.05, top + visible * lineHeight - size * 0.6, size * 0.6, size * 1.2, theme.accent, alpha);
      }
    },

    browserFrame(ctx: CanvasRenderingContext2D, options: MotionSdkWindowOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const box: MotionSdkBox = {
        x: num(options.x, stage.cx - stage.width * 0.4),
        y: num(options.y, stage.cy - stage.height * 0.28),
        width: Math.max(1, num(options.width, stage.width * 0.8)),
        height: Math.max(1, num(options.height, stage.height * 0.56)),
      };
      const alpha = clamp01(num(options.alpha, 1));
      const radius = 18 * unit;
      chrome(ctx, box, theme, radius, alpha);
      const barHeight = box.height * 0.11;
      fillRect(ctx, box.x, box.y, box.width, barHeight, theme.bgSecondary, alpha);
      const pillHeight = barHeight * 0.52;
      fillRoundRect(ctx, box.x + box.width * 0.06, box.y + (barHeight - pillHeight) / 2, box.width * 0.78, pillHeight, pillHeight / 2, theme.bgPrimary, alpha);
      drawLabel(ctx, str(options.url, str(options.title, 'mittimotion.app')), box.x + box.width * 0.09, box.y + barHeight / 2, {
        size: pillHeight * 0.6,
        weight: 400,
        family: FONT_MONO,
        color: theme.textMuted,
        align: 'left',
        baseline: 'middle',
        alpha,
        maxWidth: box.width * 0.7,
      });
      const lines = options.lines ? list(options.lines) : [];
      const size = Math.min(box.height * 0.07, box.width * 0.03);
      const lineHeight = size * 1.7;
      contentLines(
        ctx,
        lines,
        box.x + box.width * 0.06,
        box.y + barHeight + lineHeight,
        box.width * 0.88,
        size,
        theme.textPrimary,
        num(options.reveal, 1),
        alpha,
        lineHeight,
      );
    },

    phoneFrame(ctx: CanvasRenderingContext2D, options: MotionSdkWindowOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const height = Math.max(1, num(options.height, stage.height * 0.6));
      const width = Math.max(1, num(options.width, height * 0.48));
      const box: MotionSdkBox = {
        x: num(options.x, stage.cx - width / 2),
        y: num(options.y, stage.cy - height / 2),
        width,
        height,
      };
      const alpha = clamp01(num(options.alpha, 1));
      const radius = Math.min(width * 0.12, 42 * unit);
      chrome(ctx, box, theme, radius, alpha);
      const inset = width * 0.05;
      fillRoundRect(ctx, box.x + inset, box.y + inset, box.width - inset * 2, box.height - inset * 2, radius * 0.8, theme.bgPrimary, alpha);
      const notchWidth = width * 0.34;
      fillRoundRect(ctx, box.x + (box.width - notchWidth) / 2, box.y + inset * 1.2, notchWidth, inset * 0.8, inset * 0.4, theme.bgSecondary, alpha);
      const title = str(options.title, '');
      if (title) {
        drawLabel(ctx, title, box.x + box.width / 2, box.y + box.height * 0.2, {
          size: width * 0.1,
          weight: 700,
          family: FONT_UI,
          color: theme.textPrimary,
          align: 'center',
          baseline: 'middle',
          alpha,
          maxWidth: box.width * 0.8,
        });
      }
      const lines = options.lines ? list(options.lines) : [];
      const size = width * 0.06;
      const lineHeight = size * 1.8;
      contentLines(
        ctx,
        lines,
        box.x + inset * 1.6,
        box.y + box.height * 0.32,
        box.width - inset * 3.2,
        size,
        theme.textMuted,
        num(options.reveal, 1),
        alpha,
        lineHeight,
      );
    },

    cursor(ctx: CanvasRenderingContext2D, options: MotionSdkCursorOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const size = Math.max(8, num(options.size, 34 * unit));
      const x = num(options.x, stage.cx);
      const y = num(options.y, stage.cy);
      const color = str(options.color, theme.textPrimary);
      const alpha = clamp01(num(options.alpha, 1));
      const pointer = (offsetX: number, offsetY: number): void => {
        ctx.save();
        ctx.fillStyle = withAlpha(color, alpha);
        ctx.beginPath();
        ctx.moveTo(x + offsetX, y + offsetY);
        ctx.lineTo(x + offsetX + size * 0.62, y + offsetY + size * 0.72);
        ctx.lineTo(x + offsetX + size * 0.28, y + offsetY + size * 0.76);
        ctx.lineTo(x + offsetX + size * 0.5, y + offsetY + size * 1.18);
        ctx.lineTo(x + offsetX + size * 0.3, y + offsetY + size * 1.26);
        ctx.lineTo(x + offsetX + size * 0.1, y + offsetY + size * 0.84);
        ctx.lineTo(x + offsetX - size * 0.16, y + offsetY + size * 1.02);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };
      if (options.click) {
        const ring = size * (0.9 + clamp01(num(options.progress, 1)) * 1.4);
        strokeRoundRect(ctx, x - ring / 2, y - ring / 2, ring, ring, ring / 2, theme.accent, Math.max(1, 2 * unit), alpha * 0.7);
      }
      pointer(0, 0);
      const label = str(options.label, '');
      if (label) {
        const padX = size * 0.35;
        const padY = size * 0.24;
        const labelSize = size * 0.44;
        const textWidth = measure(ctx, label, { size: labelSize, weight: 600, family: FONT_MONO });
        const boxWidth = textWidth + padX * 2;
        const boxHeight = labelSize + padY * 2;
        fillRoundRect(ctx, x + size * 0.6, y + size * 0.6, boxWidth, boxHeight, boxHeight / 2, theme.accent, alpha);
        drawLabel(ctx, label, x + size * 0.6 + boxWidth / 2, y + size * 0.6 + boxHeight / 2, {
          size: labelSize,
          weight: 600,
          family: FONT_MONO,
          color: theme.bgPrimary,
          align: 'center',
          baseline: 'middle',
          alpha,
        });
      }
    },

    spotlightCard(ctx: CanvasRenderingContext2D, options?: RbSpotlightCardOptions): void {
      drawSpotlightCard(ctx, stage, options);
    },
    tiltedCard(ctx: CanvasRenderingContext2D, options?: RbTiltedCardOptions): void {
      drawTiltedCard(ctx, stage, options);
    },
    glassSurface(ctx: CanvasRenderingContext2D, options?: RbGlassSurfaceOptions): void {
      drawGlassSurface(ctx, stage, options);
    },
    magicBento(ctx: CanvasRenderingContext2D, options?: RbMagicBentoOptions): void {
      drawMagicBento(ctx, stage, options);
    },
    dock(ctx: CanvasRenderingContext2D, options?: RbDockOptions): void {
      drawDock(ctx, stage, options);
    },
    marquee(ctx: CanvasRenderingContext2D, options?: RbMarqueeOptions): void {
      drawMarquee(ctx, stage, options);
    },
    stepper(ctx: CanvasRenderingContext2D, options?: RbStepperOptions): void {
      drawStepper(ctx, stage, options);
    },
  };

  const chart = {
    bars(ctx: CanvasRenderingContext2D, options: MotionSdkBarsOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const values = numbers(options.values);
      if (values.length === 0) return;
      const labels = list(options.labels);
      const box: MotionSdkBox = {
        x: num(options.x, stage.cx - stage.width * 0.32),
        y: num(options.y, stage.cy - stage.height * 0.18),
        width: Math.max(1, num(options.width, stage.width * 0.64)),
        height: Math.max(1, num(options.height, stage.height * 0.36)),
      };
      const progress = clamp01(num(options.progress, 1));
      const max = Math.max(num(options.max, 0), ...values.map((value) => Math.abs(value)), 1);
      const gap = box.width * 0.02;
      const barWidth = (box.width - gap * (values.length - 1)) / values.length;
      const baseY = box.y + box.height;
      fillRect(ctx, box.x, baseY, box.width, Math.max(1, 2 * unit), theme.border, 0.9);
      values.forEach((value, index) => {
        const barHeight = (Math.abs(value) / max) * box.height * progress;
        const x = box.x + index * (barWidth + gap);
        const highlight = index === options.highlight;
        fillRoundRect(
          ctx,
          x,
          baseY - barHeight,
          barWidth,
          Math.max(0.5, barHeight),
          Math.min(barWidth / 2, 8 * unit),
          highlight ? theme.accentBright : str(options.color, theme.accent),
          highlight ? 1 : 0.85,
        );
        const label = labels[index];
        if (label) {
          drawLabel(ctx, label, x + barWidth / 2, baseY + box.height * 0.12, {
            size: Math.max(8, box.height * 0.09),
            weight: 500,
            family: FONT_MONO,
            color: theme.textMuted,
            align: 'center',
            baseline: 'middle',
            maxWidth: barWidth * 1.1,
          });
        }
      });
      const unitLabel = str(options.unit, '');
      if (unitLabel) {
        drawLabel(ctx, unitLabel, box.x, box.y - box.height * 0.08, {
          size: Math.max(8, box.height * 0.08),
          weight: 500,
          family: FONT_MONO,
          color: theme.textMuted,
          align: 'left',
          baseline: 'middle',
        });
      }
    },

    sparkline(ctx: CanvasRenderingContext2D, options: MotionSdkSparklineOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const values = numbers(options.values);
      if (values.length < 2) return;
      const box: MotionSdkBox = {
        x: num(options.x, stage.safe * 2),
        y: num(options.y, stage.cy),
        width: Math.max(1, num(options.width, stage.width * 0.5)),
        height: Math.max(1, num(options.height, stage.height * 0.16)),
      };
      const min = Math.min(...values);
      const max = Math.max(...values);
      const span = max - min || 1;
      const progress = clamp01(num(options.progress, 1));
      const visible = Math.max(2, Math.ceil(progress * values.length));
      const points = values.slice(0, visible).map((value, index) => ({
        x: box.x + (index / (values.length - 1)) * box.width,
        y: box.y + box.height - ((value - min) / span) * box.height,
      }));
      const color = str(options.color, theme.accent);
      if (options.fill) {
        ctx.save();
        ctx.fillStyle = withAlpha(color, 0.16);
        ctx.beginPath();
        ctx.moveTo(points[0].x, box.y + box.height);
        for (const point of points) ctx.lineTo(point.x, point.y);
        ctx.lineTo(points[points.length - 1].x, box.y + box.height);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, 3 * unit);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length; index += 1) ctx.lineTo(points[index].x, points[index].y);
      ctx.stroke();
      ctx.restore();
      const last = points[points.length - 1];
      fillCircle(ctx, last.x, last.y, Math.max(2, 5 * unit), color, 1);
    },

    ringProgress(ctx: CanvasRenderingContext2D, options: MotionSdkRingOptions = {}): void {
      const theme = resolveTheme(options.theme);
      const radius = Math.max(1, num(options.radius, stage.height * 0.14));
      const x = num(options.x, stage.cx);
      const y = num(options.y, stage.cy);
      const thickness = Math.max(1, num(options.thickness, radius * 0.16));
      const progress = clamp01(num(options.progress, 1));
      const track = str(options.trackColor, theme.border);
      const color = str(options.color, theme.accent);
      const stroke = (from: number, to: number, strokeColor: string): void => {
        if (Math.abs(to - from) < 0.0001) return;
        ctx.save();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = thickness;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(x, y, radius, from, to);
        ctx.stroke();
        ctx.restore();
      };
      const start = -Math.PI / 2;
      stroke(start, start + Math.PI * 2, track);
      stroke(start, start + Math.PI * 2 * progress, color);
      const label = str(options.label, `${Math.round(progress * 100)}%`);
      drawLabel(ctx, label, x, y, {
        size: radius * 0.42,
        weight: 700,
        family: FONT_UI,
        color: theme.textPrimary,
        align: 'center',
        baseline: 'middle',
        maxWidth: radius * 1.6,
      });
    },
  };

  const draw = {
    roundRect(
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      r = 0,
      options: MotionSdkDrawOptions = {},
    ): void {
      const fill = options.fill === null ? null : str(options.fill, str(options.color, ''));
      ctx.save();
      roundRectPath(ctx, x, y, w, h, r);
      if (fill) {
        ctx.fillStyle = withAlpha(fill, clamp01(num(options.alpha, 1)));
        ctx.fill();
      }
      const stroke = options.stroke === null ? null : str(options.stroke, '');
      if (stroke) {
        ctx.strokeStyle = withAlpha(stroke, clamp01(num(options.alpha, 1)));
        ctx.lineWidth = Math.max(0.5, num(options.lineWidth, 1));
        roundRectPath(ctx, x, y, w, h, r);
        ctx.stroke();
      }
      ctx.restore();
    },

    pill(
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      options: MotionSdkDrawOptions = {},
    ): void {
      draw.roundRect(ctx, x, y, w, h, h / 2, options);
    },

    arrow(
      ctx: CanvasRenderingContext2D,
      from: { x: number; y: number },
      to: { x: number; y: number },
      options: MotionSdkArrowOptions = {},
    ): void {
      const theme = MM_DEFAULT_THEME;
      const startX = num(from?.x, 0);
      const startY = num(from?.y, 0);
      const endX = num(to?.x, 0);
      const endY = num(to?.y, 0);
      const progress = clamp01(num(options.progress, 1));
      if (progress <= 0) return;
      const tipX = lerp(startX, endX, progress);
      const tipY = lerp(startY, endY, progress);
      const color = str(options.color, theme.accent);
      const lineWidth = Math.max(1, num(options.lineWidth, 4 * unit));
      const alpha = clamp01(num(options.alpha, 1));
      strokeLine(ctx, startX, startY, tipX, tipY, color, lineWidth, alpha);
      if (progress > 0.98) {
        const angle = Math.atan2(endY - startY, endX - startX);
        const head = Math.max(4, num(options.headSize, 18 * unit));
        const spread = Math.PI / 7;
        ctx.save();
        ctx.strokeStyle = withAlpha(color, alpha);
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(endX - Math.cos(angle - spread) * head, endY - Math.sin(angle - spread) * head);
        ctx.lineTo(endX, endY);
        ctx.lineTo(endX - Math.cos(angle + spread) * head, endY - Math.sin(angle + spread) * head);
        ctx.stroke();
        ctx.restore();
      }
    },

    glowCircle(
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      r: number,
      color?: string,
      options: { alpha?: number; core?: boolean } = {},
    ): void {
      const theme = MM_DEFAULT_THEME;
      const radius = Math.max(1, num(r, 10));
      const tint = str(color, theme.accent);
      const alpha = clamp01(num(options.alpha, 0.85));
      const createGradient = ctx.createRadialGradient;
      ctx.save();
      if (typeof createGradient === 'function') {
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, withAlpha(tint, alpha));
        gradient.addColorStop(0.55, withAlpha(tint, alpha * 0.35));
        gradient.addColorStop(1, withAlpha(tint, 0));
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      } else {
        fillCircle(ctx, x, y, radius, tint, alpha * 0.4);
      }
      ctx.restore();
      if (options.core !== false) fillCircle(ctx, x, y, radius * 0.32, tint, alpha);
    },

    lineWipe(
      ctx: CanvasRenderingContext2D,
      optionsOrX: MotionSdkLineWipeOptions | number = {},
      y?: number,
      width?: number,
      progress?: number,
      color?: string,
    ): void {
      const options: MotionSdkLineWipeOptions =
        typeof optionsOrX === 'number'
          ? { x: optionsOrX, y, width, progress, color }
          : optionsOrX ?? {};
      const total = Math.max(1, num(options.width, stage.width * 0.4));
      const amount = clamp01(num(options.progress, 1));
      if (amount <= 0) return;
      const x = num(options.x, stage.cx - total / 2);
      const lineY = num(options.y, stage.cy);
      const thickness = Math.max(1, num(options.thickness, 4 * unit));
      fillRect(
        ctx,
        x,
        lineY - thickness / 2,
        total * amount,
        thickness,
        str(options.color, MM_DEFAULT_THEME.accent),
        clamp01(num(options.alpha, 1)),
      );
    },

    svgPath(ctx: CanvasRenderingContext2D, d: string, options?: RbSvgPathOptions): void {
      drawSvgPath(ctx, stage, d, options);
    },
    blob(ctx: CanvasRenderingContext2D, options?: RbBlobOptions): void {
      drawBlob(ctx, stage, options);
    },
    ribbons(ctx: CanvasRenderingContext2D, options?: RbRibbonsOptions): void {
      drawRibbons(ctx, stage, options);
    },
    crosshair(ctx: CanvasRenderingContext2D, options?: RbCrosshairOptions): void {
      drawCrosshair(ctx, stage, options);
    },
    sparkBurst(ctx: CanvasRenderingContext2D, options?: RbSparkBurstOptions): void {
      drawSparkBurst(ctx, stage, options);
    },
  };

  const sdk: MotionSdk = {
    stage,
    theme: MM_DEFAULT_THEME,
    clamp: (value, min, max) => clamp(num(value, min), num(min, 0), num(max, 1)),
    lerp: (a, b, t) => lerp(num(a, 0), num(b, 0), clamp01(num(t, 0))),
    remap: (value, inMin, inMax, outMin, outMax) =>
      mapRange(num(value, 0), num(inMin, 0), num(inMax, 1), num(outMin, 0), num(outMax, 1)),
    smoothstep: (t) => smoothstep(num(t, 0)),
    spring: (t, options = {}) => {
      const base = spring(num(t, 0), { stiffness: num(options.stiffness, 170), damping: num(options.damping, 14) });
      const from = num(options.from, 0);
      const to = num(options.to, 1);
      return from + (to - from) * base;
    },
    interpolate: (t, inRange, outRange, easing) => {
      const time = num(t, 0);
      const t0 = num(inRange?.[0], 0);
      const t1 = num(inRange?.[1], 1);
      const v0 = num(outRange?.[0], 0);
      const v1 = num(outRange?.[1], 1);
      const local = t1 === t0 ? 0 : clamp01((time - t0) / (t1 - t0));
      return v0 + (v1 - v0) * resolveEasing(easing)(local);
    },
    sequence: (t, start, durationSpan) => {
      const span = Math.max(0.0001, num(durationSpan, 1));
      return clamp01((num(t, 0) - num(start, 0)) / span);
    },
    stagger: staggerProgress,
    easings,
    rng: (seed) => createRng(num(seed, 1)),
    noise1D: (x, seed) => noise1D(num(x, 0), num(seed, 0)),
    stageSpace: <T>(_ctx: CanvasRenderingContext2D, fn: () => T): T => fn(),
    withCamera: <T>(ctx: CanvasRenderingContext2D, camera: MotionSdkCamera, fn: () => T): T => {
      const zoom = num(camera?.zoom, 1);
      const offsetX = num(camera?.x, 0);
      const offsetY = num(camera?.y, 0);
      const rotation = (num(camera?.rotation, 0) * Math.PI) / 180;
      let shakeX = 0;
      let shakeY = 0;
      const shakeSpec = camera?.shake;
      if (typeof shakeSpec === 'number') {
        const amount = num(shakeSpec, 0);
        shakeX = Math.sin(amount * 12.9898) * amount * 0.5;
        shakeY = Math.cos(amount * 78.233) * amount * 0.5;
      } else if (shakeSpec && typeof shakeSpec === 'object') {
        const amplitude = num(shakeSpec.amplitude, 0);
        const frequency = num(shakeSpec.frequency, 18);
        const time = num(shakeSpec.time, 0);
        const seed = num(shakeSpec.seed, 0);
        const phase = time * frequency + seed * 12.9898;
        shakeX = Math.sin(phase * 1.7) * Math.cos(phase * 0.9) * amplitude;
        shakeY = Math.sin(phase * 2.3 + 1.7) * amplitude * 0.7;
      }
      ctx.save();
      try {
        ctx.translate(stage.cx, stage.cy);
        if (rotation !== 0) ctx.rotate(rotation);
        if (zoom !== 1) ctx.scale(zoom, zoom);
        ctx.translate(-stage.cx + offsetX + shakeX, -stage.cy + offsetY + shakeY);
        return fn();
      } finally {
        ctx.restore();
      }
    },
    bg,
    text,
    ui,
    chart,
    draw,
  };

  return Object.freeze(sdk) as MotionSdk;
}

/** Convenience wrapper: build the SDK straight from a render size. */
export function createMotionSdkForSize(size: MotionSize): MotionSdk {
  const space = designSpaceForSize(size);
  return createMotionSdk(space);
}

// ---------------------------------------------------------------------------
// system prompt
// ---------------------------------------------------------------------------

/**
 * Human/model-readable contract for the frozen SDK. Kept here (next to the
 * implementation) so the Code Studio's "Ask AI to fix" action and the compiler
 * prompts cannot drift from what actually exists at runtime.
 */
export const MM_SDK_SYSTEM_PROMPT = `MittiMotion Motion SDK (mm) — Mode 2 multi-file JavaScript contract.

COORDINATES (READ FIRST)
The compositor has already translated the canvas origin to the CENTRE of the frame. renderScriptModule then
re-establishes a TOP-LEFT design space for you: (0,0) is the top-left corner of mm.stage, x grows right, y grows
down, and mm.stage.width / mm.stage.height are the design dimensions (1920x1080 landscape, 1080x1920 portrait,
1080x1080 square). Every mm.* helper draws in that space. If you call the raw 2D context, wrap those calls in
mm.stageSpace(ctx, () => { ... }); NEVER assume (0,0) is the top-left of the raw context, and never draw at
negative coordinates expecting the frame centre.

TIME
render(api) is called once per frame with:
  api = { ctx, t, duration, progress, frame, fps, width, height, cx, cy, aspect, params, mm, theme, helpers }
t is seconds since the clip start (0..duration) and progress is t/duration (0..1). Everything must be a pure
function of (t, duration, params, size): no Date.now, no Math.random (use mm.rng(seed)), no network, no DOM.

MATH + TIME HELPERS
  mm.clamp(v,min,max)  mm.lerp(a,b,t)  mm.remap(v,inMin,inMax,outMin,outMax)  mm.smoothstep(t)
  mm.spring(t,{stiffness,damping,mass,from,to})         -> eased 0..1 (or from..to)
  mm.interpolate(t,[t0,t1],[v0,v1],easing?)             -> eased value
  mm.sequence(t,start,duration)                          -> 0..1 local progress
  mm.stagger(t,index,count,{step,stagger,spread,start,duration,easing})
  mm.easings.{linear,easeIn,easeOut,easeInOut,cubicOut,expoOut,backOut}
  mm.rng(seed) -> () => 0..1        mm.noise1D(x,seed) -> 0..1

STAGE + CAMERA
  mm.stage = { width, height, cx, cy, left, top, right, bottom, safe, aspect }
  mm.withCamera(ctx,{zoom,x,y,rotation,shake},fn)   // rotation in degrees, shake = px or {amplitude,time,...}

BACKGROUNDS  (fill the whole stage unless noted)
  mm.bg.solid(ctx,color)
  mm.bg.gradient(ctx,{from,to,angle})
  mm.bg.grid(ctx,{spacing,scroll,alpha,color,dot})
  mm.bg.particles(ctx,{count,seed,speed,style:'dust'|'sparks'|'confetti',time})
  mm.bg.aurora(ctx,{time,progress,speed,amplitude,colors,baseColor,alpha,theme})
  mm.bg.silk(ctx,{time,progress,speed,layers,color,secondaryColor,alpha,theme})
  mm.bg.beams(ctx,{time,progress,count,angle,color,alpha,speed,theme})
  mm.bg.dotGrid(ctx,{time,progress,spacing,dotRadius,color,activeColor,originX,originY,alpha})
  mm.bg.waves(ctx,{time,progress,lines,amplitude,frequency,color,alpha,theme})
  mm.bg.gridDistortion(ctx,{time,progress,spacing,strength,color,alpha})
  mm.bg.crtWarp(ctx,{time,progress,scanlineSpacing,curvature,rollSpeed,color,alpha})
  mm.bg.iridescence(ctx,{time,progress,speed,colors,alpha})
  mm.bg.lightning(ctx,{time,progress,seed,branches,color,alpha,x})
  mm.bg.starfield(ctx,{time,progress,count,speed,seed,color,alpha})

TEXT  ((x,y) is the ANCHOR; align defaults to 'center', baseline is middle)
  mm.text.title(ctx,text,{x,y,size,color,align,weight,maxWidth,maxLines,lineHeight,alpha,uppercase})
  mm.text.kinetic(ctx,text,{x,y,size,color,align,progress,mode:'word'|'char'|'line',stagger,maxWidth})
  mm.text.paragraph(ctx,text,{x,y,size,color,width,lineHeight,align,weight,alpha})
  mm.text.badge(ctx,text,{x,y,size,color,bg,align,alpha})
  mm.text.counter(ctx,{x,y,from,to,progress,decimals,prefix,suffix,size,color,label})
  mm.text.blurReveal(ctx,text,{x,y,size,color,align,progress,mode:'word'|'char',stagger,direction:'up'|'down',blurAmount})
  mm.text.splitPop(ctx,text,{x,y,size,color,align,progress,mode:'char'|'word',stagger,stiffness,damping,tiltDeg})
  mm.text.decrypted(ctx,text,{x,y,size,color,accentColor,align,progress,seed,revealMode:'sequential'|'random'})
  mm.text.shiny(ctx,text,{x,y,size,color,shineColor,align,progress,time,speed,shineWidth})
  mm.text.gradient(ctx,text,{x,y,size,colors,align,progress,time})
  mm.text.glitch(ctx,text,{x,y,size,color,colorA,colorB,align,time,progress,intensity,seed})
  mm.text.curvedLoop(ctx,text,{x,y,size,color,progress,time,curve:'wave'|'arc',amplitude,frequency,radius})
  mm.text.splitFlap(ctx,text,{x,y,size,color,tileColor,accentColor,progress,seed})
  mm.text.rotating(ctx,{words,x,y,size,color,pillColor,progress})
  mm.text.trueFocus(ctx,text,{x,y,size,color,focusColor,dimAlpha,progress})

UI  ((x,y) is the TOP-LEFT of the box)
  mm.ui.card(ctx,{x,y,width,height,kicker,headline,subtitle,icon,progress,theme})
  mm.ui.bentoGrid(ctx,{x,y,width,height,cells:[{kicker,metric,subtitle}],columns,gap,theme})
  mm.ui.codeWindow(ctx,{x,y,width,height,filename,language,code,lines,reveal,startLine,highlightLines,theme})
  mm.ui.terminal(ctx,{x,y,width,height,title,lines,reveal,theme})
  mm.ui.browserFrame(ctx,{x,y,width,height,url,lines,reveal,theme})
  mm.ui.phoneFrame(ctx,{x,y,width,height,title,lines,reveal,theme})
  mm.ui.cursor(ctx,{x,y,size,progress,click,label,color})
  mm.ui.spotlightCard(ctx,{x,y,width,height,kicker,headline,subtitle,spotlightColor,spotX,spotY,progress,time,theme})
  mm.ui.tiltedCard(ctx,{x,y,width,height,kicker,headline,subtitle,badge,tiltX,tiltY,progress,time,theme})
  mm.ui.glassSurface(ctx,{x,y,width,height,radius,tint,borderColor,sheenProgress,title,subtitle,alpha,theme})
  mm.ui.magicBento(ctx,{x,y,width,height,cells,columns,gap,progress,time,spotlightColor,theme})
  mm.ui.dock(ctx,{x,y,width,height,items,activeIndex,progress,theme})
  mm.ui.marquee(ctx,{x,y,width,height,items,progress,time,speed,theme})
  mm.ui.stepper(ctx,{x,y,width,steps,progress,activeStep,theme})

CHARTS  ((x,y) is the TOP-LEFT of the plot box)
  mm.chart.bars(ctx,{x,y,width,height,labels,values,progress,max,unit,highlight,theme})
  mm.chart.sparkline(ctx,{x,y,width,height,values,progress,color,fill,theme})
  mm.chart.ringProgress(ctx,{x,y,radius,progress,color,trackColor,label,thickness,theme})

DRAW
  mm.draw.roundRect(ctx,x,y,w,h,r,{fill,stroke,lineWidth})   // fills when \`fill\`/\`color\` is given
  mm.draw.pill(ctx,x,y,w,h,{fill,stroke})
  mm.draw.arrow(ctx,{x,y},{x,y},{color,lineWidth,headSize,progress})
  mm.draw.glowCircle(ctx,x,y,r,color,{alpha,core})
  mm.draw.lineWipe(ctx,{x,y,width,progress,color,thickness})
  mm.draw.svgPath(ctx,d,{x,y,scale,rotation,progress,stroke,fill,lineWidth,alpha})
  mm.draw.blob(ctx,{x,y,radius,time,progress,seed,color,stroke,alpha})
  mm.draw.ribbons(ctx,{time,progress,count,color,secondaryColor,alpha})
  mm.draw.crosshair(ctx,{x,y,radius,progress,color,alpha})
  mm.draw.sparkBurst(ctx,{x,y,radius,count,progress,seed,color,alpha})

MODULES
Each file is CommonJS-lite: require('./theme.js') / require('./helpers.js') resolve inside the bundle and
module.exports is honoured; ES-module \`export function render(api) {}\` and \`export const params = [...]\` are
also accepted. The entry file (masterComposition.js) must export render(api); scene files export render(api),
renderScene(ctx, api) or a { render } object, and may declare \`params\` (MotionParamSchema[]) which the
Inspector renders as live controls.

RULES
Deterministic and self-contained: no network, no DOM (window/document/fetch/process are undefined), no timers,
no eval/new Function. Palette: warm obsidian #0f0e0d / #12100e, ivory #f3ede4, muted #a89e93, terracotta
#ff6a1a / #f0a077. NEVER purple, violet or neon cyan. Keep each scene file 60-140 lines, draw the background
first, then real content on top (the validator requires at least two non-background draw operations per frame),
and keep text inside the frame bounds.`;
