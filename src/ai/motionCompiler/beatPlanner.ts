/**
 * Stage 1 — Director / Beat Sheet.
 *
 * Turns the user prompt into a compact, validated beat sheet: title, palette,
 * typography and 3–7 contiguous scenes with archetypes. Any model can do this
 * well because the answer is small and the shape is rigid.
 *
 * The stage is *total*: a malformed answer is repaired where possible, and when
 * the model is unavailable (or the answer cannot be salvaged) the deterministic
 * local director takes over, so the pipeline always has a plan to work from.
 */
import { extractJsonObject } from '../../core/schema';
import { isAiError } from '../errors';
import { MOTION_BLUEPRINTS, getMotionBlueprint, matchMotionBlueprint, type MotionBlueprintId } from './blueprints';
import {
  HOUSE_PALETTE,
  HOUSE_TYPOGRAPHY,
  beatSheetSystemPrompt,
  beatSheetUserPrompt,
} from './prompts';
import { inferArchetypes, planSceneDurations, reelTitleFrom, synthesiseBeatSheet } from './fallbackScenes';
import {
  MOTION_SCENE_ARCHETYPES,
  type MotionBeatPalette,
  type MotionBeatScene,
  type MotionBeatSheet,
  type MotionCompletion,
  type MotionEngineUsed,
  type MotionReelRequest,
  type MotionSceneArchetype,
} from './types';

export interface BeatPlannerResult {
  beatSheet: MotionBeatSheet;
  warnings: string[];
  /** True when the local director produced the sheet. */
  usedFallback: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback: string, max = 240): string {
  if (typeof value !== 'string') return fallback;
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  return clean.length > max ? clean.slice(0, max) : clean;
}

function colour(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(clean) ? clean : fallback;
}

function numberOr(value: unknown, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function archetypeOf(value: unknown): MotionSceneArchetype | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const found = MOTION_SCENE_ARCHETYPES.find((entry) => entry === clean);
  if (found) return found;
  // Tolerate the model inventing a near miss ("bento", "code", "chart").
  const aliases: Array<[RegExp, MotionSceneArchetype]> = [
    [/hook|kinetic|intro|teaser/, 'kinetic-hook'],
    [/bento|feature|product|card/, 'product-bento'],
    [/code|cli|terminal|dev/, 'code-walkthrough'],
    [/metric|chart|data|stat|graph/, 'metrics-chart'],
    [/arch|flow|system|pipeline|diagram/, 'architecture-flow'],
    [/cta|outro|end|payoff|closing/, 'cta-outro'],
  ];
  for (const [pattern, alias] of aliases) {
    if (pattern.test(clean)) return alias;
  }
  return null;
}

function paletteOf(raw: unknown, fallbackPalette: MotionBeatPalette = HOUSE_PALETTE): MotionBeatPalette {
  if (!isRecord(raw)) return { ...fallbackPalette };
  return {
    bgPrimary: colour(raw.bgPrimary, fallbackPalette.bgPrimary),
    bgSecondary: colour(raw.bgSecondary, fallbackPalette.bgSecondary),
    surface: colour(raw.surface, fallbackPalette.surface),
    textPrimary: colour(raw.textPrimary, fallbackPalette.textPrimary),
    textMuted: colour(raw.textMuted, fallbackPalette.textMuted),
    accent: colour(raw.accent, fallbackPalette.accent),
    accentBright: colour(raw.accentBright, fallbackPalette.accentBright),
  };
}

function blueprintIdOf(raw: unknown, request: MotionReelRequest): MotionBlueprintId {
  if (request.blueprintId && MOTION_BLUEPRINTS.some((bp) => bp.id === request.blueprintId)) {
    return request.blueprintId;
  }
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    const match = MOTION_BLUEPRINTS.find((bp) => bp.id === clean);
    if (match) return match.id;
  }
  return matchMotionBlueprint(request.prompt).id;
}

function preferredEngineOf(raw: unknown): MotionEngineUsed | undefined {
  if (raw === 'code-sdk' || raw === 'scene-dsl' || raw === 'component-svg') return raw;
  return undefined;
}

/**
 * Repair a model beat sheet into the exact contract: contiguous scenes that sum
 * to the requested duration, whitelisted archetypes, sane titles.
 *
 * Returns `null` when there is nothing usable to repair.
 */
export function normaliseBeatSheet(raw: unknown, request: MotionReelRequest): MotionBeatSheet | null {
  if (!isRecord(raw)) return null;
  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  if (rawScenes.length === 0) return null;

  const total = Number.isFinite(request.durationSec) && request.durationSec > 2 ? request.durationSec : 15;
  const limited = rawScenes.slice(0, 7);
  const requested: number[] = [];
  for (const entry of limited) {
    if (!isRecord(entry)) {
      requested.push(NaN);
      continue;
    }
    requested.push(numberOr(entry.duration, NaN));
  }
  const usable = requested.filter((value) => Number.isFinite(value) && value > 0);
  const fallbackDurations = planSceneDurations(total, limited.length);
  const durations = requested.map((value, index) =>
    Number.isFinite(value) && value > 0 ? value : fallbackDurations[index] ?? total / limited.length,
  );
  // Scale to the requested total so the reel length is exactly what the user asked for.
  const sum = durations.reduce((acc, value) => acc + value, 0);
  const scale = sum > 0 && Number.isFinite(sum) ? total / sum : 1;
  const scaled = durations.map((value) => Math.max(0.5, Math.round(value * scale * 10) / 10));
  const drift = Math.round((total - scaled.reduce((acc, value) => acc + value, 0)) * 10) / 10;
  if (drift !== 0 && scaled.length > 0) {
    let longest = 0;
    for (let index = 1; index < scaled.length; index += 1) {
      if (scaled[index] > scaled[longest]) longest = index;
    }
    scaled[longest] = Math.max(0.5, Math.round((scaled[longest] + drift) * 10) / 10);
  }

  const bpId = blueprintIdOf(raw.blueprintId, request);
  const bp = getMotionBlueprint(bpId);
  const inferred = inferArchetypes(request.prompt);
  const scenes: MotionBeatScene[] = [];
  let start = 0;
  for (let index = 0; index < limited.length; index += 1) {
    const entry = isRecord(limited[index]) ? (limited[index] as Record<string, unknown>) : {};
    const archetype = archetypeOf(entry.sceneArchetype) ?? inferred[Math.min(index, inferred.length - 1)];
    const duration = scaled[index];
    const engineHint = preferredEngineOf(entry.preferredEngine);
    scenes.push({
      id: text(entry.id, `scene-${index + 1}`, 60).replace(/[^a-zA-Z0-9-_]/g, '-'),
      title: text(entry.title, `Scene ${index + 1}`),
      start: Math.round(start * 100) / 100,
      duration,
      visualHook: text(entry.visualHook, 'A layered motion beat.'),
      sceneArchetype: archetype,
      ...(typeof entry.narrationCaption === 'string' && entry.narrationCaption.trim()
        ? { narrationCaption: text(entry.narrationCaption, '', 200) }
        : {}),
      ...(engineHint ? { preferredEngine: engineHint } : {}),
    });
    start += duration;
  }
  // A hook/outro bookend reads better than an arbitrary middle scene in front.
  if (scenes.length >= 2 && scenes[0].sceneArchetype !== 'kinetic-hook') {
    scenes[0] = { ...scenes[0], sceneArchetype: 'kinetic-hook' };
  }
  const resolvedPalette = paletteOf(raw.palette, bp.palette);
  const resolvedTypography = {
    display: text(isRecord(raw.typography) ? raw.typography.display : '', bp.typography.display || HOUSE_TYPOGRAPHY.display, 80),
    body: text(isRecord(raw.typography) ? raw.typography.body : '', bp.typography.body || HOUSE_TYPOGRAPHY.body, 80),
    mono: text(isRecord(raw.typography) ? raw.typography.mono : '', bp.typography.mono || HOUSE_TYPOGRAPHY.mono, 80),
  };
  if (usable.length === 0) {
    // No usable durations at all: still a valid plan, but say so.
    return {
      title: text(raw.title, reelTitleFrom(request.prompt)),
      logline: text(raw.logline, ''),
      blueprintId: bpId,
      palette: resolvedPalette,
      typography: resolvedTypography,
      scenes,
    };
  }
  return {
    title: text(raw.title, reelTitleFrom(request.prompt)),
    logline: text(raw.logline, ''),
    blueprintId: bpId,
    palette: resolvedPalette,
    typography: resolvedTypography,
    scenes,
  };
}

/**
 * Stage 1 entry point. Never throws except on abort: a provider failure simply
 * falls back to the deterministic director with a warning.
 */
export async function planBeats(
  request: MotionReelRequest,
  complete: MotionCompletion,
): Promise<BeatPlannerResult> {
  const warnings: string[] = [];
  try {
    const text_ = await complete({
      system: beatSheetSystemPrompt(),
      user: beatSheetUserPrompt(request),
      json: true,
      maxTokens: 2_048,
      signal: request.signal,
    });
    const parsed = extractJsonObject(text_);
    const beatSheet = normaliseBeatSheet(parsed, request);
    if (beatSheet) return { beatSheet, warnings, usedFallback: false };
    warnings.push('Stage 1: the beat sheet could not be repaired; used the built-in director.');
  } catch (error) {
    if (isAiError(error) && error.kind === 'aborted') throw error;
    warnings.push(`Stage 1: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { beatSheet: synthesiseBeatSheet(request), warnings, usedFallback: true };
}
