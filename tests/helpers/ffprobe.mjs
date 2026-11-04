/**
 * ffprobe helpers for export verification (owner: verifier).
 *
 * No dependencies: shell out to `ffprobe` from PATH (override with FFPROBE=/path).
 * Used by:
 *   - tests/helpers/ffprobe.test.ts   (fixture integrity / tool availability)
 *   - e2e/export.spec.ts              (downloaded MP4 assertions)
 *   - CLI: node tests/helpers/ffprobe.mjs <file> [...]
 *
 * Everything here is about *facts*: if ffprobe is missing we throw a clear
 * error in probes, and callers decide whether to skip.
 */
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Repository root, resolved from this file's location. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Directory that `node scripts/fixtures.mjs` writes deterministic media into. */
export const FIXTURES_DIR = path.join(REPO_ROOT, 'tests', 'fixtures');

/** Fixtures the verification suite expects (see scripts/fixtures.mjs). */
export const FIXTURE_NAMES = [
  'test-10s.mp4',
  'test-vertical.mp4',
  'test-audio.wav',
  'test-scenes.mp4',
  'test-image.png',
];

/** @returns {string} ffprobe executable to use. */
export function ffprobeBin() {
  return process.env.FFPROBE || 'ffprobe';
}

/**
 * @typedef {object} ProbeStream
 * @property {string} codec
 * @property {number | null} width
 * @property {number | null} height
 * @property {number | null} fps
 * @property {number | null} rotation
 * @property {number | null} nbFrames
 * @property {number | null} bitRate
 * @property {number | null} sampleRate
 * @property {number | null} channels
 * @property {string} pixFmt
 */

/**
 * @typedef {object} ProbeInfo
 * @property {string} file
 * @property {string} format
 * @property {number | null} duration
 * @property {number} sizeBytes
 * @property {ProbeStream | null} video
 * @property {ProbeStream | null} audio
 * @property {boolean} hasAudio
 * @property {boolean} hasVideo
 * @property {Record<string, string>} tags
 * @property {any} raw
 */

/** @param {string} input @returns {number | null} */
function toNumber(input) {
  if (input === undefined || input === null || input === '' || input === 'N/A') return null;
  const n = Number(input);
  return Number.isFinite(n) ? n : null;
}

/** @param {string | undefined} rate "30000/1001" -> 29.97 @returns {number | null} */
function parseRate(rate) {
  if (!rate) return null;
  const [num, den] = String(rate).split('/').map(Number);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  const value = num / den;
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
}

/**
 * Is ffprobe callable on this machine (sync check for test guards)?
 *
 * Retries once on a timeout: this work machine intermittently stalls process
 * start-up under load, and a skipped probe suite must not be caused by that.
 * A genuinely missing binary fails fast with ENOENT and is not retried.
 * @returns {boolean}
 */
export function hasFfprobeSync() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = spawnSync(ffprobeBin(), ['-version'], { encoding: 'utf8', timeout: 30_000 });
      if (res.status === 0) return true;
      const code = res.error?.code;
      if (!res.error || code === 'ENOENT' || code === 'EACCES' || code === 'EINVAL') return false;
      // timeout or killed by the OS: retry once before declaring it unavailable
    } catch {
      return false;
    }
  }
  return false;
}

/** Async version of hasFfprobeSync. @returns {Promise<boolean>} */
export async function hasFfprobe() {
  try {
    await execFileAsync(ffprobeBin(), ['-version'], { timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Probe a media file and normalise the interesting values.
 * @param {string} filePath
 * @param {{ countFrames?: boolean }} [opts]
 * @returns {Promise<ProbeInfo>}
 */
export async function probe(filePath, opts = {}) {
  const absolute = path.resolve(filePath);
  if (!existsSync(absolute)) {
    throw new Error(`ffprobe: file does not exist: ${absolute}`);
  }
  const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams'];
  if (opts.countFrames) args.push('-count_frames');
  args.push(absolute);

  let stdout;
  try {
    ({ stdout } = await execFileAsync(ffprobeBin(), args, {
      timeout: 120_000,
      maxBuffer: 32 * 1024 * 1024,
      encoding: 'utf8',
    }));
  } catch (err) {
    const detail = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr).trim() : String(err);
    throw new Error(`ffprobe failed for ${absolute}: ${detail}`);
  }

  let raw;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new Error(`ffprobe returned non-JSON output for ${absolute}`);
  }

  /** @type {any[]} */
  const streams = Array.isArray(raw.streams) ? raw.streams : [];
  const format = raw.format ?? {};
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  /** @param {any} s @returns {ProbeStream} */
  const stream = (s) => ({
    codec: String(s.codec_name ?? ''),
    width: toNumber(s.width),
    height: toNumber(s.height),
    fps: parseRate(s.avg_frame_rate || s.r_frame_rate),
    rotation: toNumber(
      s.tags?.rotate ??
        s.side_data_list?.find?.((entry) => typeof entry.rotation === 'number')?.rotation,
    ),
    nbFrames: toNumber(s.nb_frames) ?? toNumber(s.nb_read_frames),
    bitRate: toNumber(s.bit_rate),
    sampleRate: toNumber(s.sample_rate),
    channels: toNumber(s.channels),
    pixFmt: String(s.pix_fmt ?? ''),
  });

  let duration = toNumber(format.duration);
  if (duration === null) {
    const streamDurations = streams.map((s) => toNumber(s.duration)).filter((n) => n !== null);
    duration = streamDurations.length ? Math.max(...streamDurations) : null;
  }

  return {
    file: absolute,
    format: String(format.format_name ?? ''),
    duration,
    sizeBytes: Number(format.size ?? statSync(absolute).size),
    video: videoStream ? stream(videoStream) : null,
    audio: audioStream ? stream(audioStream) : null,
    hasAudio: Boolean(audioStream),
    hasVideo: Boolean(videoStream),
    tags: Object.fromEntries(
      Object.entries(format.tags ?? {}).map(([k, v]) => [k, String(v)]),
    ),
    raw,
  };
}

/**
 * @typedef {object} ProbeExpectation
 * @property {number} [duration]            expected seconds
 * @property {number} [durationTolerance]   default 0.25
 * @property {number} [width]               exact
 * @property {number} [height]              exact
 * @property {number} [fps]                 default tolerance 0.5
 * @property {number} [fpsTolerance]
 * @property {string | string[]} [videoCodec] case-insensitive
 * @property {string | string[]} [audioCodec] case-insensitive
 * @property {boolean} [hasAudio]
 * @property {boolean} [hasVideo]
 * @property {number} [sampleRate]
 * @property {number} [channels]
 * @property {number} [minBytes]
 * @property {number} [frames]              video frame count (probe with countFrames)
 * @property {number} [framesTolerance]
 * @property {string | string[]} [format]   container, case-insensitive substring match
 */

/**
 * Compare a probe against expectations. Returns human-readable failures instead
 * of throwing so a single test can report every mismatch at once.
 * @param {ProbeInfo} actual
 * @param {ProbeExpectation} expected
 * @returns {string[]} failures (empty = pass)
 */
export function checkProbe(actual, expected) {
  /** @type {string[]} */
  const failures = [];
  const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ tol) =>
    Math.abs(a - b) <= tol;

  if (expected.duration !== undefined) {
    const tol = expected.durationTolerance ?? 0.25;
    if (actual.duration === null) failures.push(`duration: ffprobe reported none (expected ${expected.duration}s)`);
    else if (!near(actual.duration, expected.duration, tol)) {
      failures.push(`duration: ${actual.duration}s (expected ${expected.duration}s ±${tol}s)`);
    }
  }

  if (expected.hasAudio !== undefined && actual.hasAudio !== expected.hasAudio) {
    failures.push(`hasAudio: ${actual.hasAudio} (expected ${expected.hasAudio})`);
  }
  if (expected.hasVideo !== undefined && actual.hasVideo !== expected.hasVideo) {
    failures.push(`hasVideo: ${actual.hasVideo} (expected ${expected.hasVideo})`);
  }

  const video = actual.video;
  if (expected.width !== undefined) {
    if (!video) failures.push(`width: no video stream (expected ${expected.width})`);
    else if (video.width !== expected.width) failures.push(`width: ${video.width} (expected ${expected.width})`);
  }
  if (expected.height !== undefined) {
    if (!video) failures.push(`height: no video stream (expected ${expected.height})`);
    else if (video.height !== expected.height) failures.push(`height: ${video.height} (expected ${expected.height})`);
  }
  if (expected.fps !== undefined) {
    const tol = expected.fpsTolerance ?? 0.5;
    if (!video || video.fps === null) failures.push(`fps: unavailable (expected ${expected.fps})`);
    else if (!near(video.fps, expected.fps, tol)) failures.push(`fps: ${video.fps} (expected ${expected.fps} ±${tol})`);
  }
  if (expected.videoCodec !== undefined) {
    const wanted = (Array.isArray(expected.videoCodec) ? expected.videoCodec : [expected.videoCodec]).map((c) =>
      c.toLowerCase(),
    );
    if (!video) failures.push(`videoCodec: no video stream (expected ${wanted.join('/')})`);
    else if (!video.codec || !wanted.includes(video.codec.toLowerCase())) {
      failures.push(`videoCodec: ${video.codec || '(none)'} (expected ${wanted.join('/')})`);
    }
  }
  if (expected.frames !== undefined) {
    const tol = expected.framesTolerance ?? 1;
    if (!video || video.nbFrames === null) {
      failures.push(`frames: unavailable, probe with { countFrames: true } (expected ${expected.frames})`);
    } else if (Math.abs(video.nbFrames - expected.frames) > tol) {
      failures.push(`frames: ${video.nbFrames} (expected ${expected.frames} ±${tol})`);
    }
  }

  const audio = actual.audio;
  if (expected.audioCodec !== undefined) {
    const wanted = (Array.isArray(expected.audioCodec) ? expected.audioCodec : [expected.audioCodec]).map((c) =>
      c.toLowerCase(),
    );
    if (!audio) failures.push(`audioCodec: no audio stream (expected ${wanted.join('/')})`);
    else if (!audio.codec || !wanted.includes(audio.codec.toLowerCase())) {
      failures.push(`audioCodec: ${audio.codec || '(none)'} (expected ${wanted.join('/')})`);
    }
  }
  if (expected.sampleRate !== undefined) {
    if (!audio) failures.push(`sampleRate: no audio stream (expected ${expected.sampleRate})`);
    else if (audio.sampleRate !== expected.sampleRate) {
      failures.push(`sampleRate: ${audio.sampleRate} (expected ${expected.sampleRate})`);
    }
  }
  if (expected.channels !== undefined) {
    if (!audio) failures.push(`channels: no audio stream (expected ${expected.channels})`);
    else if (audio.channels !== expected.channels) failures.push(`channels: ${audio.channels} (expected ${expected.channels})`);
  }
  if (expected.minBytes !== undefined && !(actual.sizeBytes >= expected.minBytes)) {
    failures.push(`sizeBytes: ${actual.sizeBytes} (expected >= ${expected.minBytes})`);
  }
  if (expected.format !== undefined) {
    const wanted = (Array.isArray(expected.format) ? expected.format : [expected.format]).map((f) =>
      f.toLowerCase(),
    );
    const actualFormat = actual.format.toLowerCase();
    if (!wanted.some((w) => actualFormat.includes(w))) {
      failures.push(`format: ${actual.format || '(none)'} (expected to include ${wanted.join('/')})`);
    }
  }
  return failures;
}

/**
 * One-line human summary for evidence reports, e.g.
 * "mp4 | h264 1280x720 30fps | aac 48000Hz 2ch | 10.000s | 3643196 B".
 * @param {ProbeInfo} info
 * @returns {string}
 */
export function probeSummary(info) {
  const format = info.format || '?';
  const video = info.video
    ? `${info.video.codec} ${info.video.width ?? '?'}x${info.video.height ?? '?'} ${info.video.fps ?? '?'}fps`
    : 'no-video';
  const audio = info.audio
    ? `${info.audio.codec} ${info.audio.sampleRate ?? '?'}Hz ${info.audio.channels ?? '?'}ch`
    : 'no-audio';
  const duration = info.duration === null ? '?' : info.duration.toFixed(3);
  return `${path.basename(info.file)} | ${format} | ${video} | ${audio} | ${duration}s | ${info.sizeBytes} B`;
}

/**
 * Probe + check + throw on failure. Handy in Playwright specs.
 * @param {string} filePath
 * @param {ProbeExpectation} expected
 * @param {{ countFrames?: boolean }} [opts]
 * @returns {Promise<ProbeInfo>}
 */
export async function expectProbe(filePath, expected, opts = {}) {
  const info = await probe(filePath, opts);
  const failures = checkProbe(info, expected);
  if (failures.length > 0) {
    throw new Error(
      `ffprobe assertion failed for ${path.basename(filePath)}:\n  - ${failures.join('\n  - ')}\n  got: ${probeSummary(info)}`,
    );
  }
  return info;
}

/**
 * Ensure the deterministic fixtures exist; generate them with ffmpeg when missing.
 * Returns a status object instead of throwing so tests can skip with a reason.
 * @param {{ force?: boolean }} [opts]
 * @returns {{ ok: boolean, generated: boolean, missing: string[], error?: string }}
 */
export function ensureFixtures(opts = {}) {
  /** @type {string[]} */
  const missing = FIXTURE_NAMES.filter((name) => {
    const full = path.join(FIXTURES_DIR, name);
    if (opts.force) return true;
    return !existsSync(full) || statSync(full).size === 0;
  });
  if (missing.length === 0) return { ok: true, generated: false, missing: [] };

  const res = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'fixtures.mjs')], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 180_000,
  });
  const generated = res.status === 0;
  /** @type {string[]} */
  const stillMissing = FIXTURE_NAMES.filter((name) => {
    const full = path.join(FIXTURES_DIR, name);
    return !existsSync(full) || statSync(full).size === 0;
  });
  return {
    ok: generated && stillMissing.length === 0,
    generated,
    missing: stillMissing,
    error:
      generated || stillMissing.length === 0
        ? undefined
        : `${res.stderr || res.error?.message || 'fixtures script failed (is ffmpeg on PATH?)'}`.trim(),
  };
}

/** @param {string} fullPath @returns {string} */
function fixturePath(fullPath) {
  return path.isAbsolute(fullPath) ? fullPath : path.join(FIXTURES_DIR, fullPath);
}

// ---------------------------------------------------------------------------
// CLI: node tests/helpers/ffprobe.mjs <file> [...]
// ---------------------------------------------------------------------------
const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.log('usage: node tests/helpers/ffprobe.mjs <file> [file...]');
    process.exitCode = 1;
  } else {
    for (const file of files) {
      try {
        const info = await probe(fixturePath(file), { countFrames: true });
        console.log(probeSummary(info));
      } catch (err) {
        console.error(String(err instanceof Error ? err.message : err));
        process.exitCode = 1;
      }
    }
  }
}
