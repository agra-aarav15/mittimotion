/**
 * yt-dlp planner contract tests.
 *
 * The planner is pure, so these cover the two places where untrusted text turns
 * into process arguments: the resolved JSON (titles, uploader, thumbnail URL)
 * and the download argv (FFmpeg path, output template, duplicate refusal).
 */
import { describe, expect, it } from 'vitest';
import {
  DuplicateImportError,
  UrlImportError,
  isDuplicateImport,
  normalizeImportUrl,
  parseDownloadedFilepath,
  parseResolveJson,
  planUrlDownload,
  planUrlResolve,
} from '../urlImport';

const BASIC_JSON = JSON.stringify({
  id: 'dQw4w9WgXcQ',
  title: 'A perfectly normal title',
  uploader: 'Some Channel',
  duration: 212.5,
  thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  webpage_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  formats: [{ format_id: '137' }, { format_id: '140' }],
});

function media(overrides: Record<string, unknown> = {}) {
  return {
    id: 'abc123',
    title: 'Clip',
    uploader: '',
    durationSec: 30,
    thumbnailUrl: null,
    sourceUrl: 'https://www.youtube.com/watch?v=abc123',
    ...overrides,
  };
}

describe('resolve JSON parsing', () => {
  it('reads the fields the import card needs', () => {
    expect(parseResolveJson(BASIC_JSON)).toEqual({
      id: 'dQw4w9WgXcQ',
      title: 'A perfectly normal title',
      uploader: 'Some Channel',
      durationSec: 212.5,
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
  });

  it('accepts pretty-printed JSON as well as one line', () => {
    const pretty = JSON.stringify(JSON.parse(BASIC_JSON), null, 2);
    expect(parseResolveJson(pretty).id).toBe('dQw4w9WgXcQ');
  });

  it('keeps a hostile title inert and strips control/bidi characters', () => {
    const stdout = JSON.stringify({
      id: 'x1',
      title: '\u202e<script>alert(1)</script>\u0000\u202c  cut\u200b it  ',
      uploader: 'Bob\u202eEvil',
      duration: 'not a number',
      thumbnail: 'javascript:alert(1)',
      webpage_url: 'https://example.com/watch?v=x1',
    });
    const result = parseResolveJson(stdout);
    // Angle brackets survive as text (React escapes them); control characters do not.
    expect(result.title).toBe('<script>alert(1)</script> cut it');
    expect(result.uploader).toBe('Bob Evil');
    expect(result.durationSec).toBeNull();
    expect(result.thumbnailUrl).toBeNull();
    expect(result.sourceUrl).toBe('https://example.com/watch?v=x1');
  });

  it('truncates an absurd title instead of letting it reach the UI unbounded', () => {
    const result = parseResolveJson(
      JSON.stringify({ id: 'long', title: 'x'.repeat(500), webpage_url: 'https://e.test/v' }),
    );
    expect(result.title.length).toBe(200);
    expect(result.title.endsWith('\u2026')).toBe(true);
  });

  it('falls back to a safe thumbnail from the thumbnails array', () => {
    const result = parseResolveJson(
      JSON.stringify({
        id: 'thumb',
        title: 'T',
        thumbnails: [{ url: 'data:image/png;base64,x' }, { url: 'https://i.test/t.jpg' }],
      }),
    );
    expect(result.thumbnailUrl).toBe('https://i.test/t.jpg');
  });

  it('uses the fallback URL when the result omits webpage_url', () => {
    const result = parseResolveJson(
      JSON.stringify({ id: 'nourl', title: 'T' }),
      'https://www.youtube.com/watch?v=nourl',
    );
    expect(result.sourceUrl).toBe('https://www.youtube.com/watch?v=nourl');
  });

  it('fails with a typed, readable error for empty, malformed and id-less output', () => {
    expect(() => parseResolveJson('')).toThrowError(UrlImportError);
    expect(() => parseResolveJson('not json at all')).toThrowError(/did not return media details/i);
    expect(() => parseResolveJson(JSON.stringify({ title: 'no id here' }))).toThrowError(
      /without an id/i,
    );
  });
});

describe('link validation', () => {
  it('accepts http(s) and drops the fragment', () => {
    expect(normalizeImportUrl(' https://example.com/watch?v=1#t=10 ')).toBe(
      'https://example.com/watch?v=1',
    );
  });

  it('refuses local files, custom schemes and embedded credentials', () => {
    expect(() => normalizeImportUrl('javascript:alert(1)')).toThrowError(UrlImportError);
    expect(() => normalizeImportUrl('file:///C:/secret.mp4')).toThrowError(UrlImportError);
    expect(() => normalizeImportUrl('https://user:pass@example.com/v')).toThrowError(
      /username or password/i,
    );
    expect(() => normalizeImportUrl('example.com/v')).toThrowError(/full URL/i);
  });
});

describe('resolve argv', () => {
  it('uses -J --no-warnings and ends option parsing before the URL', () => {
    const plan = planUrlResolve({ url: 'https://www.youtube.com/watch?v=abc123&list=PL1' });
    expect(plan.command).toBe('yt-dlp');
    expect(plan.args).toEqual([
      '-J',
      '--no-warnings',
      '--no-playlist',
      '--',
      'https://www.youtube.com/watch?v=abc123&list=PL1',
    ]);
    expect(plan.expectedOutput).toBe('stdout:json');
  });

  it('keeps a URL that looks like a flag as an operand', () => {
    const plan = planUrlResolve({ url: 'https://example.com/--exec' });
    expect(plan.args[plan.args.length - 2]).toBe('--');
    expect(plan.args[plan.args.length - 1]).toBe('https://example.com/--exec');
  });
});

describe('download argv', () => {
  const base = {
    ffmpegPath: 'C:\\tools\\ffmpeg\\bin\\ffmpeg.exe',
    destinationDir: 'C:\\Users\\me\\AppData\\Roaming\\MittiMotion\\autosave\\url-import',
  };

  it('asks for the best video+audio merge and prints the moved file path', () => {
    const plan = planUrlDownload({ media: media(), ...base });
    expect(plan.command).toBe('yt-dlp');
    expect(plan.args).toEqual([
      '-f',
      'bv*+ba/b',
      '--no-playlist',
      '--no-warnings',
      '--ffmpeg-location',
      'C:\\tools\\ffmpeg\\bin\\ffmpeg.exe',
      '--print',
      'after_move:filepath',
      '-o',
      'C:/Users/me/AppData/Roaming/MittiMotion/autosave/url-import/%(title).180B [%(id)s].%(ext)s',
      '--',
      'https://www.youtube.com/watch?v=abc123',
    ]);
    expect(plan.expectedOutput).toBe(
      'C:/Users/me/AppData/Roaming/MittiMotion/autosave/url-import/%(title).180B [%(id)s].%(ext)s',
    );
  });

  it('extracts audio-only with -x --audio-format m4a', () => {
    const plan = planUrlDownload({ media: media(), ...base, audioOnly: true });
    expect(plan.args.slice(0, 3)).toEqual(['-x', '--audio-format', 'm4a']);
    expect(plan.args).toContain('--ffmpeg-location');
    expect(plan.args).toContain('--ffmpeg-location');
    expect(plan.args).toContain('after_move:filepath');
    expect(plan.notes.join(' ')).toMatch(/audio/i);
  });

  it('refuses a duplicate id before any process is spawned', () => {
    expect(() => planUrlDownload({ media: media(), ...base, existingIds: ['abc123'] })).toThrowError(
      DuplicateImportError,
    );
    expect(() =>
      planUrlDownload({ media: media(), ...base, existingIds: new Set(['abc123']) }),
    ).toThrowError(/already in the project/i);
    expect(isDuplicateImport('abc123', ['abc123'])).toBe(true);
    expect(isDuplicateImport('abc123', new Set(['other']))).toBe(false);
    expect(isDuplicateImport('abc123', undefined)).toBe(false);
  });

  it('sanitises the title in the duplicate message', () => {
    try {
      planUrlDownload({
        media: media({ title: 'Bob\u202e<script>x</script>' }),
        ...base,
        existingIds: ['abc123'],
      });
      throw new Error('expected a duplicate error');
    } catch (error) {
      expect(error).toBeInstanceOf(DuplicateImportError);
      expect((error as DuplicateImportError).title).toBe('Bob <script>x</script>');
    }
  });

  it('rejects relative FFmpeg paths and percent-bearing destinations', () => {
    expect(() =>
      planUrlDownload({ media: media(), ...base, ffmpegPath: 'ffmpeg' }),
    ).toThrowError(/absolute path/i);
    expect(() =>
      planUrlDownload({ media: media(), ...base, destinationDir: 'C:/tmp/%bad' }),
    ).toThrowError(/percent/i);
  });

  it('refuses an unsafe resolved source URL', () => {
    expect(() =>
      planUrlDownload({ media: media({ sourceUrl: 'file:///C:/secret.mp4' }), ...base }),
    ).toThrowError(/safe http/i);
  });
});

describe('printed file path', () => {
  it('takes the last real path and skips yt-dlp status lines', () => {
    const stdout = [
      '[Merger] Merging formats into "C:\\downloads\\Clip [abc].mp4"',
      '',
      'C:\\downloads\\Clip [abc].mp4',
      '',
    ].join('\r\n');
    expect(parseDownloadedFilepath(stdout)).toBe('C:\\downloads\\Clip [abc].mp4');
  });

  it('returns null when nothing usable was printed', () => {
    expect(parseDownloadedFilepath('')).toBeNull();
    expect(parseDownloadedFilepath('[download] 100%')).toBeNull();
  });
});