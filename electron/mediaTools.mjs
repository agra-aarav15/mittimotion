/**
 * Optional local media binaries: FFmpeg, ffprobe and yt-dlp.
 *
 * Neither binary is bundled with MittiMotion, so this module detects what the
 * user already installed and degrades honestly when nothing is present.
 *
 * Security rules mirror the hardened CLI runner in electron/main.mjs:
 *   - spawn() only, never a shell string and never { shell: true };
 *   - the renderer names a tool id, never an executable path;
 *   - the argument vector is validated and passed as argv, so titles and URLs
 *     can never be parsed as command syntax;
 *   - stdout/stderr are capped and cancel kills the whole process tree.
 *
 * Capability states are three-valued on purpose: `unknown` means "the probe
 * could not answer", not "missing". Callers must never hide a feature just
 * because a probe failed.
 */
import path from 'node:path';
import fsSync from 'node:fs';
import { spawn } from 'node:child_process';

/** Tool ids the renderer may request. */
const TOOL_IDS = ['ffmpeg', 'ffprobe', 'yt-dlp'];

/** How long a probe result stays fresh. */
const PROBE_TTL_MS = 5 * 60 * 1000;
const PROBE_TIMEOUT_MS = 20_000;
const RUN_DEFAULT_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const RUN_MAX_TIMEOUT_MS = 4 * 60 * 60 * 1000;
const STDOUT_CAP = 8 * 1024 * 1024;
const STDERR_CAP = 512 * 1024;
/** Throttle FFmpeg progress to a UI-friendly rate. */
const PROGRESS_INTERVAL_MS = 250;

/** Grouped encoder features, in the order Settings shows them. */
const ENCODER_FEATURES = {
  libx264: ['libx264'],
  libx265: ['libx265'],
  libsvtav1: ['libsvtav1'],
  nvenc: ['h264_nvenc', 'hevc_nvenc', 'av1_nvenc'],
  qsv: ['h264_qsv', 'hevc_qsv', 'av1_qsv'],
  videotoolbox: ['h264_videotoolbox', 'hevc_videotoolbox'],
};

/** Filter features: all but subtitles come straight from `-filters`. */
const FILTER_FEATURES = {
  subtitles: ['subtitles', 'ass'],
  loudnorm: ['loudnorm'],
  xfade: ['xfade'],
  zscale: ['zscale'],
};

/** @typedef {'available' | 'missing' | 'unknown'} CapabilityState */

function allFeaturesUnknown() {
  /** @type {Record<string, CapabilityState>} */
  const features = {};
  for (const key of Object.keys(ENCODER_FEATURES)) features[key] = 'unknown';
  for (const key of Object.keys(FILTER_FEATURES)) features[key] = 'unknown';
  return features;
}

function emptyMembers() {
  return {};
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isPlainToolId(value) {
  return typeof value === 'string' && TOOL_IDS.includes(value);
}

/**
 * Executable candidates. On Windows the installers ship `.exe`; on Linux/macOS
 * the same names are used without an extension.
 * @param {string} toolId
 * @returns {string[]}
 */
function executableNames(toolId) {
  if (process.platform === 'win32') return [`${toolId}.exe`, `${toolId}.com`];
  return [toolId, `${toolId}.exe`];
}

/** True only for a regular file the OS can execute. Never throws. */
function isExecutableFile(candidate) {
  try {
    const stat = fsSync.statSync(candidate);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      fsSync.accessSync(candidate, fsSync.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

/** PATH directories, never interpreted by a shell. */
function pathDirs() {
  return String(process.env.PATH || '')
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean);
}

/**
 * Kill a process and every child it started.
 * Duplicated from electron/main.mjs on purpose: this module must stay
 * independently testable and main.mjs has app-lifecycle side effects on import.
 */
function killProcessTree(child) {
  if (!child || child.pid === undefined) return;
  try {
    if (process.platform === 'win32') {
      // taskkill is an .exe, so this stays shell-free.
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true });
    } else {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/**
 * Spawn options shared by probes and jobs. `detached` gives POSIX a process
 * group so cancel can kill helpers (yt-dlp starts FFmpeg, which starts children).
 */
function spawnOptions(stdio) {
  return {
    shell: false,
    windowsHide: true,
    env: process.env,
    stdio,
    ...(process.platform !== 'win32' ? { detached: true } : {}),
  };
}

/** @param {string} toolId @param {string} stdout */
function parseVersion(toolId, stdout) {
  const text = String(stdout || '').trim();
  if (!text) return null;
  const firstLine = text.split(/\r?\n/)[0].trim();
  if (toolId === 'yt-dlp') return firstLine.slice(0, 120) || null;
  const match = /(?:ffmpeg|ffprobe) version (\S+)/i.exec(firstLine);
  return (match ? match[1] : firstLine).slice(0, 120) || null;
}

/**
 * Read encoder/filter names from one `-encoders` / `-filters` dump.
 * Both formats are a flags column followed by the name:
 *   V....D libx264              H.264 / AVC ...
 *   T..    subtitles            Render text subtitles ...
 * @param {string} stdout
 * @returns {Set<string>}
 */
function parseCapabilityNames(stdout) {
  const names = new Set();
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const tokens = line.trim().split(/\s+/);
    if (tokens.length < 2) continue;
    // Header rows ("V..... = Video") and prose are not flag columns.
    if (!/^[A-Z.]{2,}$/.test(tokens[0])) continue;
    if (!/^[a-z0-9_]+$/i.test(tokens[1])) continue;
    names.add(tokens[1]);
  }
  return names;
}

/** @param {Set<string>} names @param {string[]} candidates */
function hitNames(names, candidates) {
  return candidates.filter((candidate) => names.has(candidate));
}

/** @returns {Promise<{ ok: boolean, code: number | null, stdout: string, stderr: string, timedOut: boolean, cancelled: boolean, durationMs: number }>} */
function quickRun(filePath, args, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let child;
    try {
      child = spawn(filePath, args, spawnOptions(['ignore', 'pipe', 'pipe']));
    } catch (error) {
      resolve({
        ok: false,
        code: null,
        stdout: '',
        stderr: String(error?.message || error),
        timedOut: false,
        cancelled: false,
        durationMs: Date.now() - startedAt,
      });
      return;
    }
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: !timedOut && code === 0,
        code,
        stdout,
        stderr,
        timedOut,
        cancelled: false,
        durationMs: Date.now() - startedAt,
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      setTimeout(() => finish(null), 300);
    }, timeoutMs);
    child.stdout?.on('data', (buffer) => {
      if (stdout.length < STDOUT_CAP) stdout += buffer.toString('utf8');
      if (stdout.length > STDOUT_CAP) stdout = stdout.slice(0, STDOUT_CAP);
    });
    child.stderr?.on('data', (buffer) => {
      if (stderr.length < STDERR_CAP) stderr += buffer.toString('utf8');
      if (stderr.length > STDERR_CAP) stderr = stderr.slice(0, STDERR_CAP);
    });
    child.on('error', (error) => {
      stderr += `${error?.code === 'ENOENT' ? 'ENOENT: ' : ''}${String(error?.message || error)}`;
      finish(null);
    });
    child.on('close', (code) => finish(typeof code === 'number' ? code : null));
  });
}

/** Validate one renderer-supplied argv array. Throws a readable sentence. */
function validateArgs(args) {
  if (args === undefined) return [];
  if (!Array.isArray(args)) throw new Error('media tools: args must be an array');
  if (args.length > 512) throw new Error('media tools: too many arguments (max 512)');
  return args.map((arg) => {
    if (typeof arg !== 'string') throw new Error('media tools: every argument must be a string');
    if (arg.length > 8_192) throw new Error('media tools: argument too long');
    if (arg.includes('\0')) throw new Error('media tools: arguments may not contain NUL bytes');
    return arg;
  });
}

function installHint(toolId) {
  if (toolId === 'yt-dlp') {
    return 'yt-dlp was not found. Install it and add it to PATH to enable URL import.';
  }
  if (toolId === 'ffprobe') {
    return 'ffprobe was not found. It ships with FFmpeg; install both and add the bin folder to PATH.';
  }
  return 'FFmpeg was not found. Install it and add its bin folder to PATH.';
}

/**
 * Create the media-tool service.
 *
 * @param {{
 *   getConfiguredPath?: (toolId: string) => Promise<string | null> | string | null,
 *   resourcesPath?: string | null,
 *   appPath?: string | null,
 *   moduleDir?: string | null,
 *   log?: (level: string, message: string) => void,
 * }} [options]
 */
export function createMediaTools(options = {}) {
  const log = typeof options.log === 'function' ? options.log : () => undefined;
  const getConfiguredPath =
    typeof options.getConfiguredPath === 'function' ? options.getConfiguredPath : null;

  /** Bundled locations are checked first, then the user's configured path, then PATH. */
  const bundledDirs = [];
  if (typeof options.resourcesPath === 'string' && options.resourcesPath) {
    bundledDirs.push(path.join(options.resourcesPath, 'bin'));
    bundledDirs.push(path.join(options.resourcesPath, 'media-tools'));
    bundledDirs.push(path.join(options.resourcesPath, 'app.asar.unpacked', 'bin'));
  }
  if (typeof options.appPath === 'string' && options.appPath) {
    bundledDirs.push(path.join(options.appPath, 'vendor', 'media-tools'));
    bundledDirs.push(path.join(options.appPath, 'build', 'bin'));
  }
  if (typeof options.moduleDir === 'string' && options.moduleDir) {
    bundledDirs.push(path.join(options.moduleDir, '..', 'vendor', 'media-tools'));
  }

  /** @type {{ at: number, value: any } | null} */
  let probeCache = null;
  /** @type {Promise<any> | null} */
  let probeInFlight = null;
  /** @type {Map<string, { child: any, cancelled: boolean }>} */
  const activeRuns = new Map();

  /**
   * Resolve one tool: bundled path -> user-configured path -> PATH lookup.
   * Never throws; a missing tool is a normal, reportable state.
   * @param {string} toolId
   */
  async function resolveTool(toolId) {
    if (!isPlainToolId(toolId)) {
      return { id: toolId, state: 'missing', path: null, origin: null, version: null };
    }
    const names = executableNames(toolId);
    for (const dir of bundledDirs) {
      for (const name of names) {
        const candidate = path.join(dir, name);
        if (isExecutableFile(candidate)) {
          return { id: toolId, state: 'available', path: candidate, origin: 'bundled', version: null };
        }
      }
    }

    let configuredNote;
    if (getConfiguredPath) {
      try {
        const configured = await getConfiguredPath(toolId);
        if (typeof configured === 'string' && configured.trim()) {
          const candidate = path.resolve(configured.trim());
          if (isExecutableFile(candidate)) {
            return { id: toolId, state: 'available', path: candidate, origin: 'configured', version: null };
          }
          configuredNote = `Configured path was not found or is not an executable file: ${candidate}`;
        }
      } catch {
        configuredNote = 'The configured path could not be read.';
      }
    }

    for (const dir of pathDirs()) {
      for (const name of names) {
        const candidate = path.join(dir, name);
        if (isExecutableFile(candidate)) {
          return { id: toolId, state: 'available', path: candidate, origin: 'path', version: null };
        }
      }
    }

    return {
      id: toolId,
      state: 'missing',
      path: null,
      origin: null,
      version: null,
      ...(configuredNote ? { note: configuredNote } : {}),
    };
  }

  /** @param {string} toolId @param {any} binary */
  async function withVersion(toolId, binary) {
    if (binary.state !== 'available' || !binary.path) return binary;
    const versionArgs = toolId === 'yt-dlp' ? ['--version'] : ['-hide_banner', '-version'];
    // A frozen yt-dlp exe can take several seconds to start on first launch
    // (antivirus scan). Cap it shorter so Settings is not blocked by a version
    // check; the binary stays usable and is reported `unknown`, not `missing`.
    const result = await quickRun(binary.path, versionArgs, toolId === 'yt-dlp' ? 12_000 : PROBE_TIMEOUT_MS);
    if (!result.ok) {
      return {
        ...binary,
        state: 'unknown',
        note: result.timedOut
          ? 'The version check timed out.'
          : `The version check failed: ${result.stderr.trim().slice(0, 240) || 'no output'}`,
      };
    }
    return { ...binary, version: parseVersion(toolId, result.stdout) };
  }

  /**
   * Compose the capability record. Encoder and filter probes only run when
   * FFmpeg itself resolved; a failed probe leaves those features `unknown`.
   */
  async function runProbe() {
    const [ffmpegBase, ffprobeBase, ytDlpBase] = await Promise.all([
      resolveTool('ffmpeg'),
      resolveTool('ffprobe'),
      resolveTool('yt-dlp'),
    ]);
    const [ffmpeg, ffprobe, ytDlp] = await Promise.all([
      withVersion('ffmpeg', ffmpegBase),
      withVersion('ffprobe', ffprobeBase),
      withVersion('yt-dlp', ytDlpBase),
    ]);

    const features = allFeaturesUnknown();
    const featureMembers = emptyMembers();

    if (ffmpeg.state === 'available' && ffmpeg.path) {
      const [encodersResult, filtersResult] = await Promise.all([
        quickRun(ffmpeg.path, ['-hide_banner', '-encoders']),
        quickRun(ffmpeg.path, ['-hide_banner', '-filters']),
      ]);

      if (encodersResult.ok) {
        const names = parseCapabilityNames(encodersResult.stdout);
        for (const [feature, candidates] of Object.entries(ENCODER_FEATURES)) {
          const hits = hitNames(names, candidates);
          features[feature] = hits.length > 0 ? 'available' : 'missing';
          if (hits.length > 0) featureMembers[feature] = hits;
        }
      }
      if (filtersResult.ok) {
        const names = parseCapabilityNames(filtersResult.stdout);
        for (const [feature, candidates] of Object.entries(FILTER_FEATURES)) {
          const hits = hitNames(names, candidates);
          features[feature] = hits.length > 0 ? 'available' : 'missing';
          if (hits.length > 0) featureMembers[feature] = hits;
        }
      }
    }

    return {
      checkedAt: Date.now(),
      ffmpeg,
      ffprobe,
      ytDlp,
      features,
      featureMembers,
      hint: buildHint(ffmpeg, ytDlp, features),
    };
  }

  /** @param {any} ffmpeg @param {any} ytDlp @param {Record<string, CapabilityState>} features */
  function buildHint(ffmpeg, ytDlp, features) {
    if (ffmpeg.state === 'missing') {
      return 'FFmpeg was not found. Install FFmpeg and add its bin folder to PATH, or set mediaTools.ffmpegPath in preferences.json.';
    }
    if (ffmpeg.state === 'unknown') {
      return 'FFmpeg was found, but it did not answer the version check. Run the probe again or check the binary.';
    }
    const states = Object.values(features);
    if (states.every((state) => state === 'unknown')) {
      return 'FFmpeg was found, but its encoder list could not be read. Export may still work; run the probe again.';
    }
    if (ytDlp.state === 'missing') {
      return 'yt-dlp was not found. Install it and add it to PATH to turn on URL import.';
    }
    if (ytDlp.state === 'unknown') {
      return 'yt-dlp was found, but it did not answer the version check. URL import may still work.';
    }
    return '';
  }

  /** Hint for the cheap `status` path, which does not read the encoder list. */
  function statusHint(ffmpeg, ytDlp) {
    if (ffmpeg.state === 'missing') {
      return 'FFmpeg was not found. Install FFmpeg and add its bin folder to PATH, or set mediaTools.ffmpegPath in preferences.json.';
    }
    if (ffmpeg.state === 'unknown') {
      return 'FFmpeg was found, but it did not answer the version check. Run the probe again or check the binary.';
    }
    if (ytDlp.state === 'missing') {
      return 'yt-dlp was not found. Install it and add it to PATH to turn on URL import.';
    }
    return '';
  }

  /** Fast status: fresh cached probe, otherwise binary resolution only. */
  async function status() {
    if (probeCache && Date.now() - probeCache.at < PROBE_TTL_MS) return probeCache.value;
    const [ffmpeg, ffprobe, ytDlp] = await Promise.all([
      resolveTool('ffmpeg'),
      resolveTool('ffprobe'),
      resolveTool('yt-dlp'),
    ]);
    const features = allFeaturesUnknown();
    const value = {
      checkedAt: Date.now(),
      ffmpeg,
      ffprobe,
      ytDlp,
      features,
      featureMembers: emptyMembers(),
      hint: statusHint(ffmpeg, ytDlp),
    };
    // Not cached: `status` is the cheap path and must not mask a needed probe.
    return value;
  }

  /** Full capability probe, de-duplicated while one is already running. */
  async function probe(force = false) {
    if (!force && probeCache && Date.now() - probeCache.at < PROBE_TTL_MS) return probeCache.value;
    if (probeInFlight) return probeInFlight;
    probeInFlight = (async () => {
      const startedAt = Date.now();
      const value = await runProbe();
      probeCache = { at: Date.now(), value };
      log(
        'info',
        `mediaTools:probe ffmpeg=${value.ffmpeg.state} ffprobe=${value.ffprobe.state} yt-dlp=${value.ytDlp.state} ${Date.now() - startedAt}ms`,
      );
      return value;
    })();
    try {
      return await probeInFlight;
    } finally {
      probeInFlight = null;
    }
  }

  /**
   * Run one argv-only job. Resolves (never rejects) with an honest result so the
   * UI can show stderr without a crash. FFmpeg receives a key=value progress
   * stream on stdout; events are throttled and correlated by job id.
   */
  async function run(request, onProgress) {
    const startedAt = Date.now();
    const toolId = request?.tool;
    const failure = (stderr) => ({
      ok: false,
      code: null,
      stdout: '',
      stderr,
      timedOut: false,
      cancelled: false,
      durationMs: Date.now() - startedAt,
    });

    if (!isPlainToolId(toolId)) return failure('media tools: unknown tool');
    let args;
    try {
      args = validateArgs(request?.args);
    } catch (error) {
      return failure(String(error?.message || error));
    }

    const jobId =
      typeof request?.jobId === 'string' && request.jobId.length > 0
        ? request.jobId.slice(0, 128)
        : `media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timeoutMs = clamp(
      Number(request?.timeoutMs) || RUN_DEFAULT_TIMEOUT_MS,
      5_000,
      RUN_MAX_TIMEOUT_MS,
    );
    const durationSec =
      Number.isFinite(request?.durationSec) && Number(request.durationSec) > 0
        ? Number(request.durationSec)
        : null;

    let binary;
    try {
      binary = await resolveTool(toolId);
    } catch (error) {
      return failure(`media tools: could not resolve ${toolId}: ${String(error?.message || error)}`);
    }
    if (binary.state === 'missing' || !binary.path) {
      return failure(installHint(toolId));
    }

    let child;
    try {
      child = spawn(binary.path, args, spawnOptions(['ignore', 'pipe', 'pipe']));
    } catch (error) {
      return failure(`media tools: could not start ${toolId}: ${String(error?.message || error)}`);
    }

    return await new Promise((resolve) => {
      const entry = { child, cancelled: false };
      activeRuns.set(jobId, entry);

      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let overflowed = false;
      let settled = false;

      const progressState = {
        buffer: '',
        lastEmitAt: 0,
        outTimeSec: null,
        speed: null,
        frame: null,
        fps: null,
      };

      const emitProgress = (force) => {
        if (typeof onProgress !== 'function') return;
        const now = Date.now();
        if (!force && now - progressState.lastEmitAt < PROGRESS_INTERVAL_MS) return;
        progressState.lastEmitAt = now;
        const fraction =
          durationSec !== null && progressState.outTimeSec !== null
            ? clamp(progressState.outTimeSec / durationSec, 0, 1)
            : null;
        try {
          onProgress({
            jobId,
            fraction,
            percent: fraction === null ? null : Math.round(fraction * 1000) / 10,
            outTimeSec: progressState.outTimeSec,
            speed: progressState.speed,
            frame: progressState.frame,
            fps: progressState.fps,
            at: now,
          });
        } catch {
          /* a broken progress listener must not break the job */
        }
      };

      /** Parse one `key=value` line from `-progress pipe:1`. */
      const handleProgressLine = (line) => {
        const match = /^([a-z_]+)=(.*)$/.exec(line.trim());
        if (!match) return;
        const [, key, rawValue] = match;
        const value = rawValue.trim();
        if (key === 'out_time_us' || key === 'out_time_ms') {
          // Both fields are microseconds in FFmpeg's progress protocol.
          const micros = Number(value);
          if (Number.isFinite(micros) && micros >= 0) progressState.outTimeSec = micros / 1_000_000;
        } else if (key === 'out_time') {
          const seconds = parseTimecode(value);
          if (seconds !== null) progressState.outTimeSec = seconds;
        } else if (key === 'speed') {
          const speed = Number(value.replace(/x$/i, ''));
          progressState.speed = Number.isFinite(speed) ? speed : null;
        } else if (key === 'frame') {
          const frame = Number(value);
          progressState.frame = Number.isFinite(frame) ? frame : null;
        } else if (key === 'fps') {
          const fps = Number(value);
          progressState.fps = Number.isFinite(fps) ? fps : null;
        } else if (key === 'progress' && (value === 'end' || value === 'continue')) {
          emitProgress(true);
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child);
        setTimeout(() => finish(null), 400);
      }, timeoutMs);

      const finish = (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        activeRuns.delete(jobId);
        const cancelled = entry.cancelled === true;
        if (!cancelled && !timedOut && !overflowed && code === 0 && progressState.outTimeSec === null && durationSec) {
          // Small jobs can finish before a final progress line; report completion.
          progressState.outTimeSec = durationSec;
        }
        if (!cancelled && !timedOut && !overflowed && code === 0) emitProgress(true);
        const note = overflowed
          ? '\n[output was truncated: the process produced more than the allowed limit and was stopped]'
          : '';
        resolve({
          ok: !timedOut && !cancelled && !overflowed && code === 0,
          code,
          stdout,
          stderr: stderr + note,
          timedOut: timedOut || cancelled,
          cancelled,
          durationMs: Date.now() - startedAt,
        });
      };

      child.stdout?.on('data', (buffer) => {
        if (overflowed) return;
        const chunk = buffer.toString('utf8');
        stdout += chunk;
        if (stdout.length > STDOUT_CAP) {
          stdout = stdout.slice(0, STDOUT_CAP);
          overflowed = true;
          killProcessTree(child);
          return;
        }
        if (toolId !== 'ffmpeg') return;
        progressState.buffer += chunk;
        const lines = progressState.buffer.split(/\r?\n/);
        progressState.buffer = lines.pop() ?? '';
        for (const line of lines) handleProgressLine(line);
      });
      child.stderr?.on('data', (buffer) => {
        if (stderr.length >= STDERR_CAP) return;
        stderr += buffer.toString('utf8');
        if (stderr.length > STDERR_CAP) stderr = stderr.slice(0, STDERR_CAP);
      });
      child.on('error', (error) => {
        stderr += `${error?.code === 'ENOENT' ? 'ENOENT: ' : ''}${String(error?.message || error)}`;
        finish(null);
      });
      child.on('close', (code) => finish(typeof code === 'number' ? code : null));
    });
  }

  /** Cancel one job by id. Returns false when it is not running. */
  function cancel(jobId) {
    if (typeof jobId !== 'string' || jobId.length === 0) return false;
    const entry = activeRuns.get(jobId);
    if (!entry) return false;
    entry.cancelled = true;
    activeRuns.delete(jobId);
    killProcessTree(entry.child);
    log('info', `mediaTools:cancel job=${jobId}`);
    return true;
  }

  /** Kill every active job (app shutdown). */
  function dispose() {
    for (const [, entry] of activeRuns) {
      entry.cancelled = true;
      killProcessTree(entry.child);
    }
    activeRuns.clear();
  }

  return { status, probe, run, cancel, dispose, resolve: resolveTool };
}

/** Parse FFmpeg's `out_time=HH:MM:SS.micros` into seconds. */
function parseTimecode(value) {
  const match = /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (![hours, minutes, seconds].every(Number.isFinite)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}