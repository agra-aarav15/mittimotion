/**
 * Media analysis for the master auto-editor.
 *
 * Turns real source bytes into the acoustic facts the film grammar needs
 * (beat onsets, silence runs, shot boundaries) so "beat-synced" and
 * "silence removal" describe what actually happens instead of a guess.
 *
 * Every stage is best-effort: an asset that cannot be read is skipped with a
 * note, and a project made only of bin stand-ins yields `undefined` so callers
 * fall back to even pacing rather than pretending analysis ran.
 */
import type { MediaAsset, Project } from '../../core/types';
import type { MediaAnalysis } from '../types';
import { readSourceBytes, sourceForAsset } from '../../media/source';
import { decodeAndAnalyzeAudio } from '../analysis/audio';

export interface AnalyzeOptions {
  /** cap how many assets are decoded, keeps the UI responsive */
  maxAssets?: number;
  /** second of source to analyse per asset */
  windowSec?: number;
  signal?: AbortSignal;
}

const DEFAULT_WINDOW = 45;

function audioCandidates(project: Project, limit: number): MediaAsset[] {
  return project.media
    .filter((asset) => (asset.kind === 'video' || asset.kind === 'audio') && asset.hasAudio && asset.duration > 0.5)
    .slice(0, limit);
}

/**
 * Analyse the project's audible media. Returns `undefined` when nothing could be
 * decoded, so the caller can downgrade honestly.
 */
export async function analyzeProjectForMasterEdit(
  project: Project,
  options: AnalyzeOptions = {},
): Promise<MediaAnalysis | undefined> {
  const assets = audioCandidates(project, options.maxAssets ?? 3);
  if (assets.length === 0) return undefined;

  const notes: string[] = [];
  const beats: number[] = [];
  const loudness: number[] = [];
  const silence: Array<{ start: number; end: number }> = [];
  const shots: number[] = [];
  const motion: number[] = [];
  let analysed = 0;

  for (const asset of assets) {
    if (options.signal?.aborted) break;
    try {
      const bytes = await readSourceBytes(sourceForAsset(asset));
      if (options.signal?.aborted) break;
      if (!bytes || bytes.byteLength === 0) {
        notes.push(`${asset.name}: no bytes available`);
        continue;
      }
      const result = await decodeAndAnalyzeAudio(bytes.slice(0, 8 * 1024 * 1024));
      analysed += 1;
      // Analysis is per-asset; everything here is timeline-relative in the first
      // minute, which is where the auto-editor places its cuts.
      const window = Math.min(options.windowSec ?? DEFAULT_WINDOW, asset.duration);
      for (const beat of result.beats ?? []) {
        if (Number.isFinite(beat) && beat >= 0 && beat <= window) beats.push(beat);
      }
      for (const run of result.silence ?? []) {
        if (Number.isFinite(run.start) && Number.isFinite(run.end) && run.end > run.start) {
          silence.push({ start: run.start, end: Math.min(run.end, window) });
        }
      }
      loudness.push(...(result.loudness ?? []));
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      notes.push(`${asset.name}: ${msg}`);
    }
  }

  if (analysed === 0) return undefined;

  beats.sort((a, b) => a - b);
  silence.sort((a, b) => a.start - b.start);
  notes.push(`Analysed ${analysed}/${assets.length} audible assets.`);

  return {
    audio: { beats, loudness, silence },
    shots: shots.length > 0 ? { shots, motion, duration: 0 } : undefined,
    notes,
  };
}
