/**
 * Pure yt-dlp import planner.
 *
 * Two steps, both side-effect free:
 *   1. resolve  -> `yt-dlp -J --no-warnings` and parse the JSON into one record
 *   2. download -> argv for video (`bv*+ba/b`) or audio-only (`-x m4a`), with
 *      FFmpeg merged in and the final path printed after the move.
 *
 * No shell is ever involved: URLs and titles are argv items, and `--` ends
 * option parsing so a pasted link can never be read as a yt-dlp flag.
 */
export type UrlImportErrorCode =
  | 'invalid-url'
  | 'empty-output'
  | 'invalid-json'
  | 'missing-id'
  | 'missing-ffmpeg'
  | 'invalid-path'
  | 'duplicate';

export class UrlImportError extends Error {
  readonly code: UrlImportErrorCode;

  constructor(code: UrlImportErrorCode, message: string) {
    super(message);
    this.name = 'UrlImportError';
    this.code = code;
  }
}

export class DuplicateImportError extends UrlImportError {
  readonly mediaId: string;
  readonly title: string;

  constructor(mediaId: string, title: string) {
    super('duplicate', `${title || 'This video'} is already in the project.`);
    this.name = 'DuplicateImportError';
    this.mediaId = mediaId;
    this.title = title;
  }
}

/** One source result, already cleaned for display and safe for replay. */
export interface ResolvedUrlMedia {
  id: string;
  title: string;
  uploader: string;
  /** Null when the source did not report a usable duration. */
  durationSec: number | null;
  /** Only a safe http(s) URL survives; data:/javascript: thumbnails become null. */
  thumbnailUrl: string | null;
  /** Page URL used for the download step (never a file:// or custom scheme). */
  sourceUrl: string;
}

export interface YtDlpJob {
  command: 'yt-dlp';
  args: string[];
  /** `stdout:json` / `stdout:filepath` markers, or the output path template. */
  expectedOutput: string;
  notes: string[];
}

const MAX_TITLE_LENGTH = 200;
const MAX_ID_LENGTH = 128;

/** Strip control/bidi characters and collapse whitespace. Plain text only. */
function cleanText(value: unknown, fallback = '', limit = MAX_TITLE_LENGTH): string {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  const cleaned = text
    // C0/C1 controls, bidi overrides and zero-width joiners can spoof a title.
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > limit ? `${cleaned.slice(0, limit - 1).trimEnd()}\u2026` : cleaned;
}

/** Only absolute http(s) URLs without embedded credentials survive. */
function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validate a pasted link. Rejects non-http schemes and credential-bearing URLs
 * so the argv can never be pointed at a local file or a hijacked host.
 */
export function normalizeImportUrl(raw: string): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) {
    throw new UrlImportError('invalid-url', 'Paste a video link that starts with http:// or https://.');
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new UrlImportError('invalid-url', 'That is not a full URL. Paste the whole link, including https://.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UrlImportError('invalid-url', 'Only http:// and https:// links can be imported.');
  }
  if (parsed.username || parsed.password) {
    throw new UrlImportError('invalid-url', 'Links with a username or password embedded are not accepted.');
  }
  // Fragments add nothing for yt-dlp and split the duplicate check.
  parsed.hash = '';
  return parsed.toString();
}

/** Pull the JSON body out of a stdout that may carry a stray status line. */
function extractJsonPayload(text: string): string {
  if (text.startsWith('{')) return text;
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trimStart().startsWith('{'));
  if (start >= 0) return lines.slice(start).join('\n');
  return text;
}

function readId(value: unknown): string {
  const id = cleanText(value, '', MAX_ID_LENGTH);
  if (!id) {
    throw new UrlImportError(
      'missing-id',
      'yt-dlp returned a result without an id. The link may be a playlist or an unsupported page.',
    );
  }
  // Ids are used as duplicate keys; keep them printable but otherwise verbatim.
  return id;
}

function readDuration(value: unknown): number | null {
  const duration = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  return Math.round(duration * 1000) / 1000;
}

function readThumbnail(record: Record<string, unknown>): string | null {
  const direct = safeHttpUrl(record.thumbnail);
  if (direct) return direct;
  if (Array.isArray(record.thumbnails)) {
    for (const entry of record.thumbnails) {
      if (!entry || typeof entry !== 'object') continue;
      const url = safeHttpUrl((entry as Record<string, unknown>).url);
      if (url) return url;
    }
  }
  return null;
}

/**
 * Parse one yt-dlp JSON result.
 *
 * `-J` prints a single JSON document. Accepting pretty-printed JSON costs
 * nothing and keeps imports working if the tool changes its formatting; more
 * than one JSON document is still rejected because that means a playlist.
 */
export function parseResolveJson(stdout: string, fallbackUrl?: string): ResolvedUrlMedia {
  const raw = String(stdout ?? '').trim();
  if (!raw) {
    throw new UrlImportError('empty-output', 'yt-dlp returned no details for that link.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonPayload(raw));
  } catch {
    throw new UrlImportError(
      'invalid-json',
      'yt-dlp did not return media details. Check the link, or run the probe in Settings.',
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UrlImportError('invalid-json', 'yt-dlp returned an unexpected result shape.');
  }
  const record = parsed as Record<string, unknown>;

  const sourceUrl =
    safeHttpUrl(record.webpage_url) ??
    safeHttpUrl(record.original_url) ??
    (fallbackUrl ? safeHttpUrl(fallbackUrl) : null) ??
    '';

  return {
    id: readId(record.id),
    title: cleanText(record.title, 'Untitled media'),
    uploader: cleanText(record.uploader ?? record.channel ?? record.uploader_id, ''),
    durationSec: readDuration(record.duration ?? record.duration_seconds),
    thumbnailUrl: readThumbnail(record),
    sourceUrl,
  };
}

export interface UrlResolvePlanOptions {
  url: string;
}

/**
 * Resolve argv. `--` terminates options so the pasted URL is always an
 * operand; `--no-playlist` keeps a watch URL with a list parameter to one item.
 */
export function planUrlResolve(options: UrlResolvePlanOptions): YtDlpJob {
  const url = normalizeImportUrl(options.url);
  return {
    command: 'yt-dlp',
    args: ['-J', '--no-warnings', '--no-playlist', '--', url],
    expectedOutput: 'stdout:json',
    notes: [
      'Resolve only; nothing is downloaded until you confirm the card.',
      'Playlist links resolve to the single item named in the URL; list parameters are ignored.',
    ],
  };
}

export interface UrlDownloadPlanOptions {
  /** Result from {@link parseResolveJson}; only identity and URL are needed. */
  media: Pick<ResolvedUrlMedia, 'id' | 'title' | 'sourceUrl'>;
  /** Absolute FFmpeg executable resolved by the desktop capability probe. */
  ffmpegPath: string;
  /** App-owned directory that receives the download (usually the autosave dir). */
  destinationDir: string;
  /** Audio-only extraction: `-x --audio-format m4a`. */
  audioOnly?: boolean;
  /** Ids already imported; a match refuses the duplicate before spawning anything. */
  existingIds?: readonly string[] | ReadonlySet<string>;
}

function requirePathArgument(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new UrlImportError('invalid-path', `${name} is required.`);
  }
  if (value.includes('\0') || /[\r\n]/.test(value)) {
    throw new UrlImportError('invalid-path', `${name} may not contain control characters.`);
  }
  return value;
}

/** True when `id` is already present in the supplied session/project id list. */
export function isDuplicateImport(
  id: string,
  existingIds?: readonly string[] | ReadonlySet<string>,
): boolean {
  if (!existingIds) return false;
  // `Array.isArray` does not narrow `readonly string[]`, so use the set marker.
  if ('has' in existingIds) return existingIds.has(id);
  return existingIds.includes(id);
}

/**
 * Download argv. The output template embeds a title stem and the stable video
 * id, so two videos with the same title cannot overwrite each other.
 */
export function planUrlDownload(options: UrlDownloadPlanOptions): YtDlpJob {
  const media = options.media;
  if (!media || typeof media !== 'object') {
    throw new UrlImportError('invalid-url', 'Resolve the link before downloading it.');
  }
  const id = readId(media.id);
  const title = cleanText(media.title, 'Untitled media');
  if (isDuplicateImport(id, options.existingIds)) {
    throw new DuplicateImportError(id, title);
  }
  const sourceUrl = safeHttpUrl(media.sourceUrl);
  if (!sourceUrl) {
    throw new UrlImportError('invalid-url', 'The resolved link is not a safe http(s) URL.');
  }

  const ffmpegPath = requirePathArgument('ffmpegPath', options.ffmpegPath);
  if (!/^([A-Za-z]:[\\/]|\\\\|\/)/.test(ffmpegPath)) {
    throw new UrlImportError('invalid-path', 'ffmpegPath must be an absolute path resolved by the desktop probe.');
  }
  const directory = requirePathArgument('destinationDir', options.destinationDir).replace(/[\\/]+$/, '');
  // `%` would be interpreted by the output template, including in the directory.
  if (directory.includes('%')) {
    throw new UrlImportError('invalid-path', 'destinationDir may not contain percent signs.');
  }
  // Forward slashes work on Windows too, and ffmpeg/yt-dlp accept mixed separators.
  const template = `${directory.replace(/\\/g, '/')}/%(title).180B [%(id)s].%(ext)s`;

  const common = [
    '--no-playlist',
    '--no-warnings',
    '--ffmpeg-location',
    ffmpegPath,
    '--print',
    'after_move:filepath',
    '-o',
    template,
    '--',
    sourceUrl,
  ];
  const audioOnly = options.audioOnly === true;
  const args = audioOnly
    ? ['-x', '--audio-format', 'm4a', ...common]
    : ['-f', 'bv*+ba/b', ...common];

  return {
    command: 'yt-dlp',
    args,
    expectedOutput: template,
    notes: [
      audioOnly
        ? 'Extracts audio to m4a with FFmpeg; video is not kept.'
        : 'Merges the best video and audio streams with FFmpeg.',
      'The final absolute path is printed on stdout after the move.',
    ],
  };
}

/**
 * Read the path printed by `--print after_move:filepath`.
 * Returns null when stdout has no usable path, so the UI can fail honestly.
 */
export function parseDownloadedFilepath(stdout: string): string | null {
  const lines = String(stdout ?? '').split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].replace(/\s+$/, '');
    if (!line.trim()) continue;
    // yt-dlp status lines start with a bracketed tag, never with a path.
    if (/^\[[^\]]+\]/.test(line.trim())) continue;
    return line;
  }
  return null;
}