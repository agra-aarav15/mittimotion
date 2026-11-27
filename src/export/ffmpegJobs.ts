/**
 * Pure FFmpeg job builders.
 *
 * Every function here returns `{ command, args, expectedOutput }` (plus notes)
 * and performs no I/O: no spawning, no filesystem access, no DOM. The Electron
 * bridge resolves the binary and streams progress; this module only decides the
 * exact argv, so every job type is unit-testable in plain Node.
 *
 * Discipline: one argv token per array item, never a shell string. Titles,
 * subtitle paths and URLs therefore cannot become command syntax.
 *
 * Capability honesty is encoded in two rules:
 *   1. A hardware encoder is selected only when the probe proved it exists.
 *   2. `unknown` never disables a job. Missing *required* support throws, while
 *      unverified support runs and carries a note the UI can show.
 */
import type {
  MediaToolFeature,
  MediaToolsProbe,
  MediaToolState,
} from '../platform/types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FfmpegJob {
  command: 'ffmpeg';
  args: string[];
  expectedOutput: string;
  /** Non-fatal observations for the UI; never changes the argv. */
  notes: string[];
}

export type FfmpegJobErrorCode =
  | 'invalid-argument'
  | 'invalid-time'
  | 'invalid-size'
  | 'invalid-speed'
  | 'too-few-inputs'
  | 'capability-missing';

export class FfmpegJobError extends Error {
  readonly code: FfmpegJobErrorCode;

  constructor(code: FfmpegJobErrorCode, message: string) {
    super(message);
    this.name = 'FfmpegJobError';
    this.code = code;
  }
}

export type FfmpegEncoderKind = 'h264' | 'hevc' | 'av1';

export type FfmpegVideoEncoder =
  | 'libx264'
  | 'libx265'
  | 'libsvtav1'
  | 'h264_nvenc'
  | 'hevc_nvenc'
  | 'av1_nvenc'
  | 'h264_qsv'
  | 'hevc_qsv'
  | 'av1_qsv'
  | 'h264_videotoolbox'
  | 'hevc_videotoolbox';

type HardwareFamily = 'nvenc' | 'qsv' | 'videotoolbox';

export interface EncoderPreference {
  /** Codec family; defaults to h264. */
  codec?: FfmpegEncoderKind;
  /** `auto` (default) may pick proven hardware; `software` always picks the software encoder. */
  mode?: 'auto' | 'software';
  /** Explicit encoder request. Hardware is still used only when the probe proved it. */
  encoder?: FfmpegVideoEncoder;
}

export interface EncoderChoice {
  encoder: FfmpegVideoEncoder;
  /** True only when the capability record proved this hardware encoder exists. */
  hardware: boolean;
  /** Why software was used, when the caller asked for hardware that is not proven. */
  note?: string;
}

/** FFmpeg progress flags every job carries so the bridge can stream percentages. */
export const FFMPEG_PROGRESS_ARGS: readonly string[] = [
  '-hide_banner',
  '-progress',
  'pipe:1',
  '-nostats',
  '-loglevel',
  'error',
];

/** Loudness targets, matching common delivery specs. */
export const LOUDNESS_PRESETS = {
  social: { i: -14, tp: -1, lra: 11, filter: 'loudnorm=I=-14:TP=-1:LRA=11' },
  podcast: { i: -16, tp: -1.5, lra: 11, filter: 'loudnorm=I=-16:TP=-1.5:LRA=11' },
  ebu: { i: -23, tp: -1, lra: 7, filter: 'loudnorm=I=-23:TP=-1:LRA=7' },
} as const;

export type LoudnessPresetId = keyof typeof LOUDNESS_PRESETS;

export type ReframeMode = 'crop' | 'blur-pad';

// ---------------------------------------------------------------------------
// Encoder selection
// ---------------------------------------------------------------------------

const HARDWARE_BY_CODEC: Record<FfmpegEncoderKind, readonly FfmpegVideoEncoder[]> = {
  h264: ['h264_nvenc', 'h264_qsv', 'h264_videotoolbox'],
  hevc: ['hevc_nvenc', 'hevc_qsv', 'hevc_videotoolbox'],
  av1: ['av1_nvenc', 'av1_qsv'],
};

const SOFTWARE_BY_CODEC: Record<FfmpegEncoderKind, FfmpegVideoEncoder> = {
  h264: 'libx264',
  hevc: 'libx265',
  av1: 'libsvtav1',
};

function hardwareFamily(encoder: string): HardwareFamily | null {
  if (encoder.endsWith('_nvenc')) return 'nvenc';
  if (encoder.endsWith('_qsv')) return 'qsv';
  if (encoder.endsWith('_videotoolbox')) return 'videotoolbox';
  return null;
}

function featureState(probe: MediaToolsProbe | null | undefined, feature: MediaToolFeature): MediaToolState {
  return probe?.features?.[feature] ?? 'unknown';
}

/** A hardware encoder counts only when its exact name was in the probed list. */
function hardwareProven(
  probe: MediaToolsProbe | null | undefined,
  family: HardwareFamily,
  encoder: FfmpegVideoEncoder,
): boolean {
  if (featureState(probe, family) !== 'available') return false;
  const members = probe?.featureMembers?.[family];
  // Older probes may omit members; the family state is then the best evidence.
  if (!members || members.length === 0) return true;
  return members.includes(encoder);
}

/**
 * Pick a video encoder.
 *
 * `auto` prefers the first hardware encoder the probe proved, in nvenc → qsv →
 * videotoolbox order, and otherwise uses the software encoder. Unknown support
 * falls back to software with a note rather than hiding the job.
 */
export function selectVideoEncoder(
  probe: MediaToolsProbe | null | undefined,
  preference: EncoderPreference = {},
): EncoderChoice {
  const codec = preference.codec ?? 'h264';
  const software = SOFTWARE_BY_CODEC[codec];
  const candidates = HARDWARE_BY_CODEC[codec];

  if (preference.encoder) {
    const requested = preference.encoder;
    const family = hardwareFamily(requested);
    if (family) {
      if (hardwareProven(probe, family, requested)) return { encoder: requested, hardware: true };
      const state = featureState(probe, family);
      return {
        encoder: software,
        hardware: false,
        note:
          state === 'unknown'
            ? `${requested} support could not be verified on this machine; using ${software}.`
            : `${requested} is not available in this FFmpeg build; using ${software}.`,
      };
    }
    if (!probe) {
      return { encoder: requested, hardware: false };
    }
    return { encoder: requested, hardware: false };
  }

  if ((preference.mode ?? 'auto') === 'auto') {
    for (const encoder of candidates) {
      const family = hardwareFamily(encoder);
      if (family && hardwareProven(probe, family, encoder)) {
        return { encoder, hardware: true };
      }
    }
  }

  const unverified = candidates.filter((encoder) => {
    const family = hardwareFamily(encoder);
    return family !== null && featureState(probe, family) === 'unknown';
  });
  const note = !probe
    ? `Hardware encoders were not probed; using ${software}.`
    : unverified.length > 0
      ? `Hardware encoder support could not be verified; using ${software}.`
      : undefined;
  return { encoder: software, hardware: false, ...(note ? { note } : {}) };
}

/** Encoder-specific quality flags. libsvtav1 uses numeric presets, not names. */
function qualityArgs(choice: EncoderChoice): string[] {
  const family = hardwareFamily(choice.encoder);
  if (family === 'nvenc') return ['-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0'];
  if (family === 'qsv') return ['-preset', 'medium', '-global_quality', '20'];
  if (family === 'videotoolbox') return ['-q:v', '65'];
  if (choice.encoder === 'libsvtav1') return ['-preset', '6', '-crf', '24'];
  return ['-preset', 'medium', '-crf', '18'];
}

function videoEncodeArgs(choice: EncoderChoice): string[] {
  return ['-c:v', choice.encoder, ...qualityArgs(choice)];
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function requirePath(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new FfmpegJobError('invalid-argument', `${name} must be a non-empty path.`);
  }
  if (value.includes('\0')) {
    throw new FfmpegJobError('invalid-argument', `${name} may not contain NUL bytes.`);
  }
  return value;
}

function requireSeconds(name: string, value: unknown, allowZero = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    throw new FfmpegJobError(
      'invalid-time',
      `${name} must be ${allowZero ? 'a non-negative' : 'a positive'} number of seconds.`,
    );
  }
  return value;
}

/** Deterministic decimal seconds for argv (no floating-point tails). */
export function formatFfmpegSeconds(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

interface TrimRange {
  startSec: number;
  endSec?: number;
  durationSec?: number;
}

function resolveTrimDuration(options: TrimRange): number {
  if (options.durationSec !== undefined) return requireSeconds('durationSec', options.durationSec);
  if (options.endSec === undefined) {
    throw new FfmpegJobError('invalid-time', 'Pass durationSec or endSec for the trim.');
  }
  const end = requireSeconds('endSec', options.endSec);
  const duration = end - options.startSec;
  if (!(duration > 0)) {
    throw new FfmpegJobError('invalid-time', 'endSec must be greater than startSec.');
  }
  return duration;
}

function encoderNotes(choice: EncoderChoice, notes: string[]): void {
  if (choice.note) notes.push(choice.note);
}

/**
 * Require a feature for the job. `missing` throws (the build really cannot do
 * it); `unknown` only adds a note so an unreadable probe never blocks export.
 */
function requireFeature(
  probe: MediaToolsProbe | null | undefined,
  feature: MediaToolFeature,
  label: string,
  notes: string[],
): void {
  const state = featureState(probe, feature);
  if (state === 'missing') {
    throw new FfmpegJobError(
      'capability-missing',
      `This FFmpeg build does not include ${label}. Install a full FFmpeg build and run the probe again.`,
    );
  }
  if (state !== 'available') {
    notes.push(`${label} support could not be verified; the job will fail clearly if the build lacks it.`);
  }
}

// ---------------------------------------------------------------------------
// Job builders
// ---------------------------------------------------------------------------

export interface LosslessTrimOptions extends TrimRange {
  input: string;
  output: string;
}

/**
 * Stream-copy trim. Fast and lossless, but cuts land on the nearest keyframe;
 * use {@link buildFrameExactTrimJob} when the frame itself must match.
 */
export function buildLosslessTrimJob(options: LosslessTrimOptions): FfmpegJob {
  const input = requirePath('input', options.input);
  const output = requirePath('output', options.output);
  const startSec = requireSeconds('startSec', options.startSec, true);
  const durationSec = resolveTrimDuration({ ...options, startSec });
  const args = [
    ...FFMPEG_PROGRESS_ARGS,
    '-ss',
    formatFfmpegSeconds(startSec),
    '-i',
    input,
    '-t',
    formatFfmpegSeconds(durationSec),
    '-map',
    '0',
    '-c',
    'copy',
    '-avoid_negative_ts',
    'make_zero',
    '-y',
    output,
  ];
  return {
    command: 'ffmpeg',
    args,
    expectedOutput: output,
    notes: ['Stream copy cuts at the nearest keyframe; frame-exact trim re-encodes instead.'],
  };
}

export interface FrameExactTrimOptions extends LosslessTrimOptions {
  probe?: MediaToolsProbe | null;
  encoder?: EncoderPreference;
}

/** Re-encode so the cut lands on the requested frame, not the nearest keyframe. */
export function buildFrameExactTrimJob(options: FrameExactTrimOptions): FfmpegJob {
  const input = requirePath('input', options.input);
  const output = requirePath('output', options.output);
  const startSec = requireSeconds('startSec', options.startSec, true);
  const durationSec = resolveTrimDuration({ ...options, startSec });
  const choice = selectVideoEncoder(options.probe, options.encoder);
  const notes: string[] = [];
  encoderNotes(choice, notes);
  const args = [
    ...FFMPEG_PROGRESS_ARGS,
    '-i',
    input,
    // Seek after the input so decoding starts at the exact requested frame.
    '-ss',
    formatFfmpegSeconds(startSec),
    '-t',
    formatFfmpegSeconds(durationSec),
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0?',
    ...videoEncodeArgs(choice),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    '-y',
    output,
  ];
  return { command: 'ffmpeg', args, expectedOutput: output, notes };
}

export interface ConcatOptions {
  inputs: string[];
  output: string;
  probe?: MediaToolsProbe | null;
  encoder?: EncoderPreference;
}

/**
 * Join clips with the concat filter, which rewrites timestamps and tolerates
 * differing source codecs/resolutions. Every input is expected to carry audio;
 * that is the usual case for clips already in the media bin.
 */
export function buildConcatJob(options: ConcatOptions): FfmpegJob {
  const output = requirePath('output', options.output);
  if (!Array.isArray(options.inputs) || options.inputs.length < 2) {
    throw new FfmpegJobError('too-few-inputs', 'Concatenation needs at least two input clips.');
  }
  const inputs = options.inputs.map((input, index) => requirePath(`inputs[${index}]`, input));
  const choice = selectVideoEncoder(options.probe, options.encoder);
  const notes: string[] = ['Every input must contain an audio track; mute the video track instead of omitting it.'];
  encoderNotes(choice, notes);
  const labels = inputs.map((_input, index) => `[${index}:v:0][${index}:a:0]`).join('');
  const filter = `${labels}concat=n=${inputs.length}:v=1:a=1[v][a]`;
  const args = [
    ...FFMPEG_PROGRESS_ARGS,
    ...inputs.flatMap((input) => ['-i', input]),
    '-filter_complex',
    filter,
    '-map',
    '[v]',
    '-map',
    '[a]',
    ...videoEncodeArgs(choice),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    '-y',
    output,
  ];
  return { command: 'ffmpeg', args, expectedOutput: output, notes };
}

export interface AudioReplaceOptions {
  /** Input whose video track is kept untouched. */
  video: string;
  /** Replacement audio file. */
  audio: string;
  output: string;
  /** Defaults to `social` (I=-14, TP=-1). */
  loudness?: LoudnessPresetId;
  probe?: MediaToolsProbe | null;
}

/**
 * Replace a clip's audio and normalise loudness in one pass. Video is stream
 * copied, so this is cheap. Two-pass loudnorm is left to a future delivery job.
 */
export function buildAudioReplaceJob(options: AudioReplaceOptions): FfmpegJob {
  const video = requirePath('video', options.video);
  const audio = requirePath('audio', options.audio);
  const output = requirePath('output', options.output);
  const loudnessId: LoudnessPresetId = options.loudness ?? 'social';
  const preset = LOUDNESS_PRESETS[loudnessId];
  if (!preset) {
    throw new FfmpegJobError('invalid-argument', `Unknown loudness preset "${String(options.loudness)}".`);
  }
  const notes: string[] = ['Single-pass loudnorm; broadcast deliveries may want a measured second pass.'];
  requireFeature(options.probe, 'loudnorm', 'loudnorm', notes);
  const args = [
    ...FFMPEG_PROGRESS_ARGS,
    '-i',
    video,
    '-i',
    audio,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-af',
    preset.filter,
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-shortest',
    '-movflags',
    '+faststart',
    '-y',
    output,
  ];
  return { command: 'ffmpeg', args, expectedOutput: output, notes };
}

export interface BurnSubtitlesOptions {
  input: string;
  /** Path to an SRT/ASS file. Escaped for the filtergraph. */
  srtPath: string;
  output: string;
  probe?: MediaToolsProbe | null;
  encoder?: EncoderPreference;
}

/** Burn an SRT into the picture with FFmpeg's libass-backed `subtitles` filter. */
export function buildBurnSubtitlesJob(options: BurnSubtitlesOptions): FfmpegJob {
  const input = requirePath('input', options.input);
  const srtPath = requirePath('srtPath', options.srtPath);
  const output = requirePath('output', options.output);
  const choice = selectVideoEncoder(options.probe, options.encoder);
  const notes: string[] = [];
  encoderNotes(choice, notes);
  requireFeature(options.probe, 'subtitles', 'subtitle rendering (libass)', notes);
  const args = [
    ...FFMPEG_PROGRESS_ARGS,
    '-i',
    input,
    '-vf',
    `subtitles=${escapeSubtitlePath(srtPath)}`,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    ...videoEncodeArgs(choice),
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    '-y',
    output,
  ];
  return { command: 'ffmpeg', args, expectedOutput: output, notes };
}

/**
 * Escape a file path for an FFmpeg filtergraph option value.
 *
 * The filtergraph parser treats `:` as an option separator and `,`, `;`, `[`,
 * `]` as graph syntax, and backslashes as escapes. Windows paths therefore lose
 * their backslashes and gain a `\:` before the drive colon. Apostrophes are
 * escaped so titles such as "Bob's cut.srt" stay one token.
 */
export function escapeSubtitlePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/[\\:;,'[\]]/g, (char) => `\\${char}`);
}

export interface ReframeOptions {
  input: string;
  output: string;
  /** Target width; defaults to 1080 (9:16). */
  width?: number;
  /** Target height; defaults to 1920 (9:16). */
  height?: number;
  /** `crop` fills the frame and cuts edges; `blur-pad` keeps the whole picture over a blurred bed. */
  mode?: ReframeMode;
  probe?: MediaToolsProbe | null;
  encoder?: EncoderPreference;
}

/** Reframe any source into a vertical (or arbitrary) frame. */
export function buildReframeJob(options: ReframeOptions): FfmpegJob {
  const input = requirePath('input', options.input);
  const output = requirePath('output', options.output);
  const width = requireEvenSize('width', options.width ?? 1080);
  const height = requireEvenSize('height', options.height ?? 1920);
  const mode: ReframeMode = options.mode ?? 'crop';
  const choice = selectVideoEncoder(options.probe, options.encoder);
  const notes: string[] = [];
  encoderNotes(choice, notes);

  const scale = `scale=${width}:${height}:force_original_aspect_ratio=increase`;
  const crop = `crop=${width}:${height}`;
  const mapArgs = ['-map', '0:v:0', '-map', '0:a:0?'];
  let filterArgs: string[];

  if (mode === 'blur-pad') {
    const bed = `[0:v]split=2[bg0][fg0];[bg0]${scale},${crop},gblur=sigma=24,setsar=1[bg];[fg0]scale=${width}:${height}:force_original_aspect_ratio=decrease,setsar=1[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[v]`;
    filterArgs = ['-filter_complex', bed, '-map', '[v]', '-map', '0:a:0?'];
  } else if (mode === 'crop') {
    filterArgs = ['-vf', `${scale},${crop},setsar=1`, ...mapArgs];
  } else {
    throw new FfmpegJobError('invalid-argument', `Unknown reframe mode "${String(mode)}".`);
  }

  const args = [
    ...FFMPEG_PROGRESS_ARGS,
    '-i',
    input,
    ...filterArgs,
    ...videoEncodeArgs(choice),
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    '-y',
    output,
  ];
  return { command: 'ffmpeg', args, expectedOutput: output, notes };
}

export interface SpeedChangeOptions {
  input: string;
  output: string;
  /** 0.25..4. Video uses setpts; audio chains atempo segments. */
  speed: number;
  /** Defaults to true; pass false for a silent clip so the audio graph is omitted. */
  hasAudio?: boolean;
  probe?: MediaToolsProbe | null;
  encoder?: EncoderPreference;
}

/** Change playback speed, keeping pitch with chained `atempo` segments. */
export function buildSpeedChangeJob(options: SpeedChangeOptions): FfmpegJob {
  const input = requirePath('input', options.input);
  const output = requirePath('output', options.output);
  if (typeof options.speed !== 'number' || !Number.isFinite(options.speed) || options.speed < 0.25 || options.speed > 4) {
    throw new FfmpegJobError('invalid-speed', 'speed must be between 0.25 and 4.');
  }
  const speed = formatFfmpegSeconds(options.speed);
  const hasAudio = options.hasAudio !== false;
  const choice = selectVideoEncoder(options.probe, options.encoder);
  const notes: string[] = [];
  encoderNotes(choice, notes);

  const videoFilter = `[0:v]setpts=PTS/${speed}[v]`;
  const filter = hasAudio
    ? `${videoFilter};[0:a]${atempoFilter(options.speed)}[a]`
    : videoFilter;
  const mapArgs = hasAudio ? ['-map', '[v]', '-map', '[a]'] : ['-map', '[v]', '-an'];
  const args = [
    ...FFMPEG_PROGRESS_ARGS,
    '-i',
    input,
    '-filter_complex',
    filter,
    ...mapArgs,
    ...videoEncodeArgs(choice),
    ...(hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : []),
    '-movflags',
    '+faststart',
    '-y',
    output,
  ];
  return { command: 'ffmpeg', args, expectedOutput: output, notes };
}

export interface FfmpegPostProcessOptions {
  input: string;
  output: string;
  /** Output container; picks the audio codec that FFmpeg can mux. Defaults to `mp4`. */
  container?: 'mp4' | 'webm';
  /** `false` for an audio-only master: the video graph and stream are skipped. */
  hasVideo?: boolean;
  /** Apply single-pass loudnorm on the way through. */
  loudness?: LoudnessPresetId | null;
  /** Path to an SRT/ASS file burned into the picture. Ignored without video. */
  srtPath?: string | null;
  probe?: MediaToolsProbe | null;
  encoder?: EncoderPreference;
}

/**
 * One-pass "finish" job for the export flow: re-encode the master produced by the
 * built-in renderer, optionally normalising loudness and burning subtitles.
 *
 * It exists as a single builder (rather than chaining buildAudioReplaceJob and
 * buildBurnSubtitlesJob) because each of those re-encodes on its own: one pass
 * keeps generation loss and render time to a minimum, and keeps the audio graph
 * and the video graph on the same decoded timeline.
 *
 * Audio is passed through untouched unless a filter actually changes it, so an
 * M4A master never grows (and never loses) an AAC generation for no reason.
 */
export function buildFfmpegPostProcessJob(options: FfmpegPostProcessOptions): FfmpegJob {
  const input = requirePath('input', options.input);
  const output = requirePath('output', options.output);
  const container = options.container ?? 'mp4';
  if (container !== 'mp4' && container !== 'webm') {
    throw new FfmpegJobError('invalid-argument', `Unsupported output container "${String(container)}".`);
  }
  const hasVideo = options.hasVideo !== false;
  const loudnessId = options.loudness ?? null;
  const preset = loudnessId ? LOUDNESS_PRESETS[loudnessId] : null;
  if (loudnessId && !preset) {
    throw new FfmpegJobError('invalid-argument', `Unknown loudness preset "${String(loudnessId)}".`);
  }
  const srtPath = hasVideo && options.srtPath ? requirePath('srtPath', options.srtPath) : null;
  const choice = selectVideoEncoder(options.probe, options.encoder);
  const notes: string[] = [];
  encoderNotes(choice, notes);

  if (loudnessId) {
    requireFeature(options.probe, 'loudnorm', 'loudnorm', notes);
    notes.push('Single-pass loudnorm; broadcast deliveries may want a measured second pass.');
  }
  if (srtPath) {
    requireFeature(options.probe, 'subtitles', 'subtitle rendering (libass)', notes);
  }

  const audioCodec = container === 'webm' ? 'libopus' : 'aac';
  const videoFilters: string[] = [];
  if (srtPath) videoFilters.push(`subtitles=${escapeSubtitlePath(srtPath)}`);
  // Nothing to re-encode: keeping the master's video stream avoids a whole H.264
  // generation for a pass that only remuxes or normalises audio.
  const reencodeVideo = videoFilters.length > 0;
  if (reencodeVideo) videoFilters.push('format=yuv420p');
  const audioFilters: string[] = [];
  if (preset) audioFilters.push(preset.filter);

  const needsFilterGraph = videoFilters.length > 0 || audioFilters.length > 0;
  const filterArgs: string[] = [];
  const mapArgs: string[] = [];
  if (needsFilterGraph) {
    const graph: string[] = [];
    if (hasVideo && videoFilters.length > 0) graph.push(`[0:v]${videoFilters.join(',')}[v]`);
    if (audioFilters.length > 0) graph.push(`[0:a]${audioFilters.join(',')}[a]`);
    filterArgs.push('-filter_complex', graph.join(';'));
    if (hasVideo) mapArgs.push('-map', videoFilters.length > 0 ? '[v]' : '0:v:0');
    if (audioFilters.length > 0) mapArgs.push('-map', '[a]');
    else if (hasVideo) mapArgs.push('-map', '0:a?');
  } else if (hasVideo) {
    mapArgs.push('-map', '0:v:0', '-map', '0:a?');
  }

  const args = [
    ...FFMPEG_PROGRESS_ARGS,
    '-i',
    input,
    ...filterArgs,
    ...mapArgs,
    ...(hasVideo ? (reencodeVideo ? videoEncodeArgs(choice) : ['-c:v', 'copy']) : ['-vn']),
    ...(audioFilters.length > 0
      ? ['-c:a', audioCodec, '-b:a', '192k']
      : hasVideo
        ? ['-c:a', 'copy']
        : []),
    ...(container === 'mp4' ? ['-movflags', '+faststart'] : []),
    '-y',
    output,
  ];
  if (hasVideo && !reencodeVideo) {
    notes.push('The master\'s video stream is copied; only the audio changes in this pass.');
  }
  if (!hasVideo) {
    notes.push('Audio-only master: the FFmpeg pass writes the same container with no video stream.');
  }
  return { command: 'ffmpeg', args, expectedOutput: output, notes };
}

/**
 * Build an `atempo` chain. One instance only accepts 0.5–2.0, so extreme speeds
 * are split into factors that stay inside that range (4x -> 2,2).
 */
export function atempoFilter(speed: number): string {
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0.25 || speed > 4) {
    throw new FfmpegJobError('invalid-speed', 'speed must be between 0.25 and 4.');
  }
  const parts: string[] = [];
  let remaining = speed;
  while (remaining > 2) {
    parts.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.5) {
    parts.push('atempo=0.5');
    remaining /= 0.5;
  }
  parts.push(`atempo=${formatFfmpegSeconds(remaining)}`);
  return parts.join(',');
}

function requireEvenSize(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 2 || value % 2 !== 0) {
    throw new FfmpegJobError('invalid-size', `${name} must be an even integer of at least 2.`);
  }
  return value;
}