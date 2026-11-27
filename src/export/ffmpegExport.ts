/**
 * FFmpeg export pass: built-in render -> FFmpeg finish -> commit.
 *
 * Why a pass at all rather than a second renderer: the pixels already come from
 * the deterministic compositor, so FFmpeg is used for what it is good at — a
 * proven hardware encoder, loudness compliance, and burning subtitles with
 * libass — while the timeline is rendered exactly once, by the same code that
 * feeds the preview.
 *
 * Cancelled-export hygiene (the pure policy lives in src/export/ffmpegOutput.ts):
 *   - the built-in render writes `<name>.mittimotion-stage-<token>.mp4`,
 *   - the FFmpeg pass writes `<name>.mittimotion-part-<token>.<ext>`,
 *   - the destination only ever receives a finished file, via a rename.
 * A cancel at any point deletes both temp files, so the user's folder is left
 * exactly as it was.
 */
import type { Project } from '../core/types';
import type { ExportPreset, ExportProgress, ExportResult, ExportVerification } from '../media/types';
import type { MediaToolsCapability, MediaToolsProbe, MediaToolProgress } from '../platform/types';
import { createExporter, ExportCancelledError, type ExportSaver } from './mp4';
import { verifyExport } from './verify';
import { presetMime } from './presetConfig';
import { buildFfmpegPostProcessJob, type FfmpegJob } from './ffmpegJobs';
import {
  ffmpegContainerFor,
  formatFfmpegProgress,
  outputTarget,
  srtForProject,
  type ExportOutputOps,
  type FfmpegRenderRequest,
} from './ffmpegOutput';

/** Subset of the exporter this pass needs; injectable so no DOM is required in tests. */
export interface FfmpegRenderLike {
  exportProject(request: {
    project: Project;
    preset: ExportPreset;
    outputName: string;
    onProgress?: (progress: ExportProgress) => void;
    signal?: AbortSignal;
  }): Promise<ExportResult>;
}

/** Drives one render into a caller-supplied save sink (the staging writer by default). */
export type FfmpegRenderRunner = (
  request: Parameters<FfmpegRenderLike['exportProject']>[0],
  save: ExportSaver,
) => Promise<ExportResult>;

export interface FfmpegExportRequest {
  project: Project;
  preset: ExportPreset;
  /** Base name without extension; the preset decides the extension. */
  outputName: string;
  /** Destination plus the session temp sibling chosen by the desktop bridge. */
  target: { path: string; tempPath: string };
  /** Session token shared with the desktop bridge for path derivation. */
  token: string;
  render: FfmpegRenderRequest;
  mediaTools: MediaToolsCapability;
  outputOps: ExportOutputOps;
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
  /** Test seam: replaces the mediabunny exporter. */
  runner?: FfmpegRenderRunner;
}

/** One-line summary of what the FFmpeg pass adds, for the UI and for logs. */
export function describeFfmpegPass(request: FfmpegRenderRequest): string {
  const parts: string[] = ['re-encode'];
  if (request.loudness) parts.push(`loudnorm ${request.loudness}`);
  if (request.burnSubtitles) parts.push('burn subtitles');
  return parts.join(' \u00b7 ');
}

/**
 * True when the pass carries no re-encoding instruction, which means FFmpeg only
 * remuxes the master's streams into the destination container.
 */
export function postProcessIsPassthrough(job: FfmpegJob): boolean {
  if (job.args.includes('-filter_complex')) return false;
  const codec = job.args[job.args.indexOf('-c:v') + 1];
  return codec === 'copy' || codec === undefined;
}

/** Pure job builder for one export pass; exported so its argv is unit-testable. */
export function buildExportPostProcessJob(options: {
  input: string;
  output: string;
  preset: ExportPreset;
  render: FfmpegRenderRequest;
  srtPath?: string | null;
  probe?: MediaToolsProbe | null;
}): FfmpegJob {
  return buildFfmpegPostProcessJob({
    input: options.input,
    output: options.output,
    container: ffmpegContainerFor(options.preset),
    hasVideo: options.preset.videoCodec !== null,
    loudness: options.render.loudness,
    srtPath: options.srtPath ?? null,
    probe: options.probe ?? null,
  });
}

/**
 * Run the FFmpeg pass. Resolves with the same {@link ExportResult} shape the
 * built-in path returns (including `filePath`), or throws:
 *   - {@link ExportCancelledError} when the caller aborted,
 *   - a readable Error carrying FFmpeg's stderr tail when the job failed.
 */
export async function exportProjectWithFfmpeg(request: FfmpegExportRequest): Promise<ExportResult> {
  const { project, preset, signal, mediaTools, outputOps } = request;
  const emit = (progress: ExportProgress): void => {
    try {
      request.onProgress?.(progress);
    } catch {
      // A broken listener must not break the render.
    }
  };
  const throwIfAborted = (): void => {
    if (signal?.aborted) throw cancelledError();
  };

  const target = outputTarget(request.target.path, request.token);
  // The desktop side derived the temp name from the same token; a mismatch means
  // the two derivations drifted and the rename would target the wrong file.
  if (target.tempPath !== request.target.tempPath) {
    throw new Error('The FFmpeg temp path does not match this export session.');
  }

  const hasVideo = preset.videoCodec !== null;
  const srtPath = request.render.burnSubtitles ? `${target.stagingPath}.srt` : null;
  const run = request.runner ?? runWithBuiltInExporter;

  try {
    throwIfAborted();
    if (srtPath) await stageSubtitles(outputOps, srtPath, project);

    emit({ stage: 'prepare', progress: 0, message: 'Rendering the timeline' });
    const rendered = await run(
      {
        project,
        preset,
        outputName: request.outputName,
        signal,
        onProgress: (progress) => emit(progress),
      },
      async (preliminary) => {
        const blob = preliminary.blob;
        if (!blob) throw new Error('The renderer produced no bytes to finish.');
        const written = await outputOps.writeBytes(target.stagingPath, await blob.arrayBuffer());
        if (!written) {
          throw new Error('The intermediate render could not be written to disk. Check the output folder.');
        }
        return target.stagingPath;
      },
    );
    throwIfAborted();

    const masterBytes = byteLength(rendered);
    const masterVerification = await safeVerifyExport(rendered, preset, project);
    const probe = await safeProbe(mediaTools);
    // Built with the probe: a filter the build proves it lacks is refused before
    // anything is spawned, and the notes carry the honest capability story.
    const job = buildExportPostProcessJob({
      input: target.stagingPath,
      output: target.tempPath,
      preset,
      render: request.render,
      srtPath,
      probe,
    });

    emit({ stage: 'video', progress: 0.9, message: 'FFmpeg pass' });
    const result = await mediaTools.run(
      {
        tool: 'ffmpeg',
        args: job.args,
        jobId: `export-${request.token}`,
        expectedOutput: target.tempPath,
        durationSec: timelineDuration(project),
      },
      (progress) => emitFfmpegProgress(progress, emit),
    );
    if (result.cancelled) throw cancelledError();
    if (!result.ok) {
      if (signal?.aborted) throw cancelledError();
      throw new Error(ffmpegFailureMessage(result.stderr, result.timedOut));
    }
    throwIfAborted();

    emit({ stage: 'saving', progress: 0.97, message: 'Placing the finished file' });
    await outputOps.commitOutput(target.path, target.tempPath, request.token);
    emit({ stage: 'done', progress: 1, message: 'Export complete' });
    return finishResult(target, preset, masterBytes, rendered.duration, masterVerification, rendered);
  } finally {
    // Whatever happened — cancel, FFmpeg failure, commit failure — no temp file
    // may survive. `discardOutput` only ever removes an authorized path.
    await cleanupTemp(outputOps, target.stagingPath);
    await cleanupTemp(outputOps, target.tempPath);
    if (srtPath) await cleanupTemp(outputOps, srtPath);
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/**
 * Stage the burn-in SRT beside the master. An unusable caption track is a hard
 * error rather than a silent no-op: the user asked for burned subtitles, so a
 * file without them would be a lie about what was produced.
 */
async function stageSubtitles(outputOps: ExportOutputOps, srtPath: string, project: Project): Promise<void> {
  const text = srtForProject(project);
  if (!text) throw new Error('This project has no caption cues to burn in.');
  const written = await outputOps.writeText(srtPath, text);
  if (!written) throw new Error('The subtitle file could not be written, so burn-in stopped.');
}

async function runWithBuiltInExporter(
  exportRequest: Parameters<FfmpegRenderLike['exportProject']>[0],
  save: ExportSaver,
): Promise<ExportResult> {
  // No bridge here: the explicit `save` sink is the only writer on this path, so
  // the finished bytes can never land in the user's folder by accident.
  const exporter = createExporter({ bridge: null, save });
  return exporter.exportProject(exportRequest);
}

async function safeProbe(mediaTools: MediaToolsCapability): Promise<MediaToolsProbe | null> {
  try {
    return await mediaTools.probe();
  } catch {
    // A failed probe leaves every feature `unknown`; the builders only refuse what
    // they can prove is missing.
    return null;
  }
}

async function safeVerifyExport(
  rendered: ExportResult,
  preset: ExportPreset,
  project: Project,
): Promise<ExportVerification | undefined> {
  const blob = rendered.blob;
  if (!blob) return undefined;
  try {
    const frames = preset.videoCodec === null || preset.fps <= 0 ? 0 : Math.round(timelineDuration(project) * preset.fps);
    return await verifyExport(blob, frames > 0 ? { expectedFrames: frames } : {});
  } catch {
    return undefined;
  }
}

function emitFfmpegProgress(progress: MediaToolProgress, emit: (progress: ExportProgress) => void): void {
  const detail = formatFfmpegProgress(progress);
  const fraction = typeof progress.fraction === 'number' ? progress.fraction : null;
  emit({
    stage: 'video',
    // The FFmpeg pass owns the last tenth of the bar; the render owned the rest.
    progress: fraction === null ? 0.9 : 0.9 + 0.07 * fraction,
    message: detail ? `FFmpeg pass \u00b7 ${detail}` : 'FFmpeg pass',
  });
}

function finishResult(
  target: { path: string; fileName: string },
  preset: ExportPreset,
  bytes: number,
  duration: number,
  verification: ExportVerification | undefined,
  rendered: ExportResult,
): ExportResult {
  return {
    fileName: target.fileName,
    filePath: target.path,
    mime: rendered.mime || presetMime(preset),
    bytes,
    duration,
    ...(verification ? { verification } : {}),
  };
}

function byteLength(rendered: ExportResult): number {
  if (typeof rendered.bytes === 'number' && Number.isFinite(rendered.bytes) && rendered.bytes > 0) {
    return rendered.bytes;
  }
  return rendered.blob?.size ?? 0;
}

async function cleanupTemp(outputOps: ExportOutputOps, tempPath: string): Promise<void> {
  try {
    await outputOps.discardOutput(tempPath);
  } catch {
    // Cleanup is best effort: a temp file is never worth failing an export over.
  }
}

function cancelledError(): ExportCancelledError {
  return new ExportCancelledError();
}

function ffmpegFailureMessage(stderr: string, timedOut: boolean): string {
  if (timedOut) return 'The FFmpeg pass timed out before it finished.';
  const tail = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3)
    .join(' ');
  return tail ? `The FFmpeg pass failed: ${tail}` : 'The FFmpeg pass failed without reporting a reason.';
}

/** Timeline end in seconds; local so this module needs no exporter import. */
function timelineDuration(project: Project): number {
  let end = 0;
  for (const clip of project.clips) {
    const clipEnd = clip.start + Math.max(0, clip.duration);
    if (clipEnd > end) end = clipEnd;
  }
  return end;
}
