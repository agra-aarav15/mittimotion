/**
 * Headless analysis helpers used by Auto Clips and smart editing.
 * These have no UI dependency and only take decoded data the media layer already
 * has (PCM channels, downscaled frames, audio bytes), so they stay deterministic
 * and testable.
 */
export {
  analyzePcmChannels,
  analyzeAudioBuffer,
  decodeAndAnalyzeAudio,
  type PcmAnalysisOptions,
} from './audio';

export {
  detectShots,
  frameDifference,
  toLuminanceFrame,
  shotSampleTimes,
  type DownscaledFrame,
  type ShotDetectionOptions,
} from './shots';

export {
  createTranscriber,
  normalizeSegments,
  encodeWavPcm,
  bytesToBase64,
  type SttRequest,
  type TranscriptionResult,
  type Transcriber,
} from './transcript';
