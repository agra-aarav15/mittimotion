/**
 * App wiring for AutoCut.
 *
 * The engine in ./index.ts is deliberately dependency-free. This module is the
 * one place that touches the real app: it analyses the project's media, scores
 * moments, and routes the plan through the normal planner (so free providers,
 * Ollama and local CLI providers all work unchanged).
 *
 * Everything here degrades honestly: a missing transcript, missing audio
 * analysis or a provider that is down turns into a plain-language warning on the
 * result, never a silent guess.
 */
import type { MediaAnalysis, MomentCandidate, ProviderConfig } from '../types';
import type { Project } from '../../core/types';
import { analyzeProjectForMasterEdit } from '../masterEdit/analyze';
import { scoreMoments } from '../moments';
import { buildPlanContext, planner } from '../planner';
import { ensureProviderStoreReady, providerStore } from '../store';
import type { AutoCutAnalysis, AutoCutProgressEvent, AutoCutRuntime, AutoCutSource } from './types';

/** Peaks in the loudness curve, as audio events the engine can reason about. */
function loudnessPeaks(loudness: number[] | undefined): { time: number; kind: 'peak'; strength: number }[] {
  if (!loudness || loudness.length === 0) return [];
  const peaks: { time: number; kind: 'peak'; strength: number }[] = [];
  for (let index = 1; index < loudness.length - 1; index += 1) {
    const value = loudness[index];
    if (value >= 0.6 && value >= loudness[index - 1] && value >= loudness[index + 1]) {
      // One peak per 3s window is plenty for a brief.
      if (peaks.length > 0 && index - peaks[peaks.length - 1].time < 3) continue;
      peaks.push({ time: index, kind: 'peak', strength: Math.min(1, value) });
    }
  }
  return peaks;
}

/** MediaAnalysis -> AutoCutAnalysis, recording every missing layer. */
export function toAutoCutAnalysis(
  analysis: MediaAnalysis | undefined,
  moments: MomentCandidate[],
  source: AutoCutSource,
): AutoCutAnalysis {
  const warnings: string[] = [];
  if (!analysis) {
    warnings.push('Audio and shot analysis were unavailable; the cut is based on the model’s reading of the project only.');
  }
  const transcript = analysis?.transcript;
  if (!transcript || transcript.length === 0) {
    warnings.push('No transcript — cutting from shot boundaries and audio energy instead of speech.');
  }
  const shots = analysis?.shots?.shots ?? [];
  if (shots.length === 0) warnings.push('No shot changes detected in this source.');
  const audio = analysis?.audio;
  if (!audio) warnings.push('No audio analysis for this source.');
  for (const note of analysis?.notes ?? []) warnings.push(note);

  const audioEvents: AutoCutAnalysis['audioEvents'] = [
    ...(audio?.silence ?? []).map((range) => ({
      time: range.start,
      kind: 'silence' as const,
      strength: Math.min(1, Math.max(0, (range.end - range.start) / 8)),
    })),
    ...loudnessPeaks(audio?.loudness),
  ].sort((a, b) => a.time - b.time);

  return {
    duration: source.duration,
    transcript: transcript && transcript.length > 0 ? transcript : undefined,
    shots,
    audioEvents,
    moments,
    warnings,
  };
}

export interface AutoCutRuntimeInput {
  project: Project;
  source: AutoCutSource;
  signal?: AbortSignal;
  onProgress?: (event: AutoCutProgressEvent) => void;
  /** cap on how many moments the model is shown */
  maxMoments?: number;
}

/**
 * Build the real runtime. The engine calls these three functions; nothing else
 * in the app is involved.
 */
export function createAutoCutRuntime(input: AutoCutRuntimeInput): AutoCutRuntime {
  const { project, source, signal, onProgress } = input;

  return {
    signal,
    onProgress,

    async hasProvider(): Promise<boolean> {
      await ensureProviderStoreReady();
      const usable = providerStore.ordered().filter((provider: ProviderConfig) => provider.enabled);
      if (usable.length === 0) return false;
      // A CLI provider is only usable where the desktop bridge can spawn it; the
      // adapter reports that itself, so an enabled row is enough here.
      return true;
    },

    async analyse(activeSource: AutoCutSource): Promise<AutoCutAnalysis> {
      const analysis = await analyzeProjectForMasterEdit(project, { signal });
      const moments = scoreMoments({
        ...(analysis ? { analysis } : {}),
        media: project.media,
        ...(analysis?.transcript ? { transcript: analysis.transcript } : {}),
        sourceDuration: activeSource.duration,
      });
      const limited = input.maxMoments ? moments.slice(0, input.maxMoments) : moments;
      return toAutoCutAnalysis(analysis, limited, activeSource);
    },

    async plan({ prompt, constraints, signal: planSignal }) {
      const context = buildPlanContext({
        project,
        prompt,
        mode: 'auto-edit',
        ...(constraints.targetDurationSec !== undefined ? { targetDuration: constraints.targetDurationSec } : {}),
      });
      const result = await planner.plan(context, planSignal ?? signal);
      return {
        plan: result.plan,
        providerId: result.providerId,
        model: result.model,
        warnings: result.warnings,
      };
    },
  };
}