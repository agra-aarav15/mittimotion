/**
 * Export pipeline public barrel. App composition imports `createExporter` + `verifyExport`
 * from here; the media engine imports none of this.
 */
export * from './mp4';
export * from './verify';
export * from './audioCodecs';
export * from './errors';
export * from './presetConfig';
// Optional desktop FFmpeg pass. `ffmpegJobs` is re-exported type-first: its job
// option names (FfmpegJob, EncoderChoice, ...) are the shared vocabulary, while the
// runtime values come through ffmpegOutput/ffmpegExport so the barrel keeps one
// unambiguous binding per name.
export type * from './ffmpegJobs';
export {
  FFMPEG_PROGRESS_ARGS,
  FfmpegJobError,
  LOUDNESS_PRESETS,
  atempoFilter,
  buildAudioReplaceJob,
  buildBurnSubtitlesJob,
  buildConcatJob,
  buildFfmpegPostProcessJob,
  buildFrameExactTrimJob,
  buildLosslessTrimJob,
  buildReframeJob,
  buildSpeedChangeJob,
  escapeSubtitlePath,
  formatFfmpegSeconds,
  selectVideoEncoder,
} from './ffmpegJobs';
export * from './ffmpegOutput';
export * from './ffmpegExport';
