/**
 * Stage 2 — Shared theme (design tokens).
 *
 * One token set for the whole reel: palette, typography and the shared helper
 * source that every scene script receives. Doing this once (instead of per
 * scene) is what makes scenes 1..N look art-directed by one studio, and it is
 * also why the per-scene prompts can stay short enough for small models.
 */
import { extractJsonObject } from '../../core/schema';
import { sanitiseSceneTheme } from '../../core/programmatic';
import type { MotionSceneTheme } from '../../core/types';
import { isAiError } from '../errors';
import { synthesiseTheme } from './fallbackScenes';
import { themeSystemPrompt, themeUserPrompt } from './prompts';
import type { MotionBeatSheet, MotionCompletion, MotionReelAspect } from './types';

export interface ThemeGeneratorResult {
  theme: MotionSceneTheme;
  warnings: string[];
  usedFallback: boolean;
}

/**
 * Source of the shared `theme.js` injected into every generated code bundle.
 * Deterministic, dependency-free and generated from the tokens that were
 * actually chosen, so the script sees exactly the theme the Inspector shows.
 */
export function themeSourceFor(theme: MotionSceneTheme): string {
  const tokens: Record<string, string> = {
    bgPrimary: theme.bgPrimary,
    bgSecondary: theme.bgSecondary,
    surface: theme.surface,
    border: theme.border,
    textPrimary: theme.textPrimary,
    textMuted: theme.textMuted,
    accent: theme.accent,
    accentBright: theme.accentBright,
    fontDisplay: theme.fontDisplay ?? 'Bricolage Grotesque',
    fontBody: theme.fontBody ?? 'Bricolage Grotesque',
    fontMono: theme.fontMono ?? 'JetBrains Mono',
  };
  const lines = Object.entries(tokens).map(([key, value]) => `  ${key}: ${JSON.stringify(value)},`);
  return ['// Shared design tokens for this reel.', 'module.exports = {', ...lines, '};', ''].join('\n');
}

/**
 * Source of the shared `helpers.js`: the small, boring utilities every scene
 * would otherwise re-invent (and get subtly wrong). Kept intentionally tiny so
 * a model can read the whole file inside the prompt budget.
 */
export function helpersSourceFor(): string {
  return [
    '// Shared helpers. Deterministic only: no Date.now, no Math.random.',
    'function clamp01(value) { return value < 0 ? 0 : value > 1 ? 1 : value; }',
    'function mix(a, b, t) { return a + (b - a) * clamp01(t); }',
    'function easeOutCubic(t) { const p = clamp01(t); return 1 - Math.pow(1 - p, 3); }',
    'function easeInOutCubic(t) { const p = clamp01(t); return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; }',
    'function shadow(ctx, color, blur, x, y) { ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.shadowOffsetX = x || 0; ctx.shadowOffsetY = y || 0; }',
    'function clearShadow(ctx) { ctx.shadowColor = "rgba(0,0,0,0)"; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; }',
    '// A stable pseudo-random stream for ambient motion.',
    'function rng(seed) { let state = (seed >>> 0) || 1; return function next() { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }',
    'module.exports = { clamp01, mix, easeOutCubic, easeInOutCubic, shadow, clearShadow, rng };',
    '',
  ].join('\n');
}

/**
 * Stage 2 entry point. Falls back to the beat sheet's own palette when no model
 * can answer, so the reel never loses its art direction.
 */
export async function generateTheme(
  beat: MotionBeatSheet,
  aspect: MotionReelAspect,
  complete: MotionCompletion,
  signal?: AbortSignal,
): Promise<ThemeGeneratorResult> {
  const warnings: string[] = [];
  try {
    const raw = await complete({
      system: themeSystemPrompt(),
      user: themeUserPrompt(beat, aspect),
      json: true,
      maxTokens: 1_200,
      signal,
    });
    const parsed = extractJsonObject(raw);
    const candidate = parsed && typeof parsed === 'object' && 'theme' in (parsed as Record<string, unknown>)
      ? (parsed as Record<string, unknown>).theme
      : parsed;
    if (candidate && typeof candidate === 'object') {
      const theme = sanitiseSceneTheme(candidate);
      // Keep the beat sheet's own palette when the model drifted away from it.
      const drifted = theme.bgPrimary === '#0f0e0d' && beat.palette.bgPrimary !== '#0f0e0d';
      if (!drifted) return { theme, warnings, usedFallback: false };
      warnings.push('Stage 2: the theme drifted from the house palette; kept the beat sheet palette.');
    } else {
      warnings.push('Stage 2: the theme answer had no usable tokens.');
    }
  } catch (error) {
    if (isAiError(error) && error.kind === 'aborted') throw error;
    warnings.push(`Stage 2: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { theme: synthesiseTheme(beat), warnings, usedFallback: true };
}
