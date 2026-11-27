/**
 * FFmpeg job-builder contract tests.
 *
 * Each builder is pure, so the exact argv can be asserted here. That matters
 * most for the things a shell would silently reinterpret: subtitle paths,
 * Windows drive letters, and hardware encoder fallbacks.
 */
import { describe, expect, it } from 'vitest';
import type {
  MediaToolFeatures,
  MediaToolFeatureMembers,
  MediaToolsProbe,
} from '../../platform/types';
import {
  FfmpegJobError,
  LOUDNESS_PRESETS,
  atempoFilter,
  buildAudioReplaceJob,
  buildBurnSubtitlesJob,
  buildConcatJob,
  buildFrameExactTrimJob,
  buildLosslessTrimJob,
  buildReframeJob,
  buildSpeedChangeJob,
  escapeSubtitlePath,
  formatFfmpegSeconds,
  selectVideoEncoder,
} from '../ffmpegJobs';

const PROGRESS = ['-hide_banner', '-progress', 'pipe:1', '-nostats', '-loglevel', 'error'];

const BASE_FEATURES: MediaToolFeatures = {
  libx264: 'available',
  libx265: 'available',
  libsvtav1: 'available',
  nvenc: 'missing',
  qsv: 'missing',
  videotoolbox: 'missing',
  subtitles: 'available',
  loudnorm: 'available',
  xfade: 'available',
  zscale: 'available',
};

function binary(id: 'ffmpeg' | 'ffprobe' | 'yt-dlp', found = true) {
  return {
    id,
    state: found ? ('available' as const) : ('missing' as const),
    path: found ? `/usr/bin/${id}` : null,
    origin: found ? ('path' as const) : null,
    version: found ? '6.1' : null,
  };
}

function makeProbe(
  overrides: Partial<MediaToolFeatures> = {},
  featureMembers: MediaToolFeatureMembers = {},
): MediaToolsProbe {
  return {
    checkedAt: 1_700_000_000_000,
    ffmpeg: binary('ffmpeg'),
    ffprobe: binary('ffprobe'),
    ytDlp: binary('yt-dlp'),
    features: { ...BASE_FEATURES, ...overrides },
    featureMembers,
    hint: '',
  };
}

describe('lossless and frame-exact trim', () => {
  it('builds a stream-copy trim as one argv token per value', () => {
    const job = buildLosslessTrimJob({
      input: 'C:/media/in.mp4',
      output: 'C:/media/out.mp4',
      startSec: 12.5,
      endSec: 16.75,
    });

    expect(job.command).toBe('ffmpeg');
    expect(job.expectedOutput).toBe('C:/media/out.mp4');
    expect(job.args).toEqual([
      ...PROGRESS,
      '-ss',
      '12.5',
      '-i',
      'C:/media/in.mp4',
      '-t',
      '4.25',
      '-map',
      '0',
      '-c',
      'copy',
      '-avoid_negative_ts',
      'make_zero',
      '-y',
      'C:/media/out.mp4',
    ]);
    expect(job.notes.join(' ')).toMatch(/keyframe/i);
  });

  it('builds a frame-exact trim and seeks after the input', () => {
    const job = buildFrameExactTrimJob({
      input: 'in.mp4',
      output: 'out.mp4',
      startSec: 1.5,
      durationSec: 2,
      probe: makeProbe(),
    });

    expect(job.args).toEqual([
      ...PROGRESS,
      '-i',
      'in.mp4',
      '-ss',
      '1.5',
      '-t',
      '2',
      '-map',
      '0:v:0?',
      '-map',
      '0:a:0?',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      '-y',
      'out.mp4',
    ]);
  });

  it('rejects an empty or backwards trim range', () => {
    expect(() =>
      buildLosslessTrimJob({ input: 'a.mp4', output: 'b.mp4', startSec: 5, endSec: 5 }),
    ).toThrowError(FfmpegJobError);
    expect(() =>
      buildFrameExactTrimJob({ input: '', output: 'b.mp4', startSec: 0, durationSec: 1 }),
    ).toThrowError(FfmpegJobError);
  });
});

describe('concat / join', () => {
  it('wires every input into the concat filter and re-encodes', () => {
    const job = buildConcatJob({
      inputs: ['a.mp4', 'b.mp4'],
      output: 'joined.mp4',
      probe: makeProbe(),
    });

    expect(job.args).toEqual([
      ...PROGRESS,
      '-i',
      'a.mp4',
      '-i',
      'b.mp4',
      '-filter_complex',
      '[0:v:0][0:a:0][1:v:0][1:a:0]concat=n=2:v=1:a=1[v][a]',
      '-map',
      '[v]',
      '-map',
      '[a]',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      '-y',
      'joined.mp4',
    ]);
  });

  it('refuses fewer than two inputs', () => {
    expect(() => buildConcatJob({ inputs: ['only.mp4'], output: 'out.mp4' })).toThrowError(
      /at least two/i,
    );
  });
});

describe('audio replace and loudness presets', () => {
  const EXPECTED_FILTERS: Record<keyof typeof LOUDNESS_PRESETS, string> = {
    social: 'loudnorm=I=-14:TP=-1:LRA=11',
    podcast: 'loudnorm=I=-16:TP=-1.5:LRA=11',
    ebu: 'loudnorm=I=-23:TP=-1:LRA=7',
  };

  it('keeps the video stream and applies the social preset by default', () => {
    const job = buildAudioReplaceJob({
      video: 'video.mp4',
      audio: 'voice.wav',
      output: 'mixed.mp4',
      probe: makeProbe(),
    });

    expect(job.args).toEqual([
      ...PROGRESS,
      '-i',
      'video.mp4',
      '-i',
      'voice.wav',
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'copy',
      '-af',
      'loudnorm=I=-14:TP=-1:LRA=11',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      '-movflags',
      '+faststart',
      '-y',
      'mixed.mp4',
    ]);
  });

  it.each(Object.entries(EXPECTED_FILTERS))('uses the %s loudnorm target', (preset, filter) => {
    const job = buildAudioReplaceJob({
      video: 'video.mp4',
      audio: 'voice.wav',
      output: 'mixed.mp4',
      loudness: preset as keyof typeof LOUDNESS_PRESETS,
      probe: makeProbe(),
    });
    expect(job.args[job.args.indexOf('-af') + 1]).toBe(filter);
  });

  it('refuses a loudnorm job when the probe proved the filter missing', () => {
    expect(() =>
      buildAudioReplaceJob({
        video: 'video.mp4',
        audio: 'voice.wav',
        output: 'mixed.mp4',
        probe: makeProbe({ loudnorm: 'missing' }),
      }),
    ).toThrowError(FfmpegJobError);
  });

  it('runs with a note when loudnorm support is unknown', () => {
    const job = buildAudioReplaceJob({
      video: 'video.mp4',
      audio: 'voice.wav',
      output: 'mixed.mp4',
      probe: makeProbe({ loudnorm: 'unknown' }),
    });
    expect(job.notes.join(' ')).toMatch(/could not be verified/i);
  });
});

describe('burn subtitles', () => {
  it('escapes a Windows subtitle path into one filtergraph token', () => {
    const job = buildBurnSubtitlesJob({
      input: 'in.mp4',
      srtPath: "C:\\videos\\Bob's cut.srt",
      output: 'out.mp4',
      probe: makeProbe(),
    });

    expect(job.args).toEqual([
      ...PROGRESS,
      '-i',
      'in.mp4',
      '-vf',
      "subtitles=C\\:/videos/Bob\\'s cut.srt",
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      '-y',
      'out.mp4',
    ]);
    expect(escapeSubtitlePath('/tmp/a:b,c[d].srt')).toBe('/tmp/a\\:b\\,c\\[d\\].srt');
  });

  it('refuses when libass is proved missing', () => {
    expect(() =>
      buildBurnSubtitlesJob({
        input: 'in.mp4',
        srtPath: 'subs.srt',
        output: 'out.mp4',
        probe: makeProbe({ subtitles: 'missing' }),
      }),
    ).toThrowError(/libass/i);
  });
});

describe('9:16 reframe', () => {
  it('crop-to-fill scales up then crops to the target frame', () => {
    const job = buildReframeJob({
      input: 'wide.mp4',
      output: 'vertical.mp4',
      probe: makeProbe(),
    });

    expect(job.args).toEqual([
      ...PROGRESS,
      '-i',
      'wide.mp4',
      '-vf',
      'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1',
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      '-y',
      'vertical.mp4',
    ]);
  });

  it('pad-with-blur keeps the whole picture over a blurred bed', () => {
    const job = buildReframeJob({
      input: 'wide.mp4',
      output: 'vertical.mp4',
      mode: 'blur-pad',
      probe: makeProbe(),
    });

    const filter = job.args[job.args.indexOf('-filter_complex') + 1];
    expect(filter).toContain('gblur=sigma=24');
    expect(filter).toContain('overlay=(W-w)/2:(H-h)/2');
    expect(filter).toContain('force_original_aspect_ratio=decrease');
    expect(job.args[job.args.indexOf('-map') + 1]).toBe('[v]');
  });

  it('rejects odd frame dimensions', () => {
    expect(() =>
      buildReframeJob({ input: 'a.mp4', output: 'b.mp4', width: 1081, height: 1920 }),
    ).toThrowError(/even/i);
  });
});

describe('speed change', () => {
  it('uses setpts and atempo in one filtergraph', () => {
    const job = buildSpeedChangeJob({
      input: 'in.mp4',
      output: 'fast.mp4',
      speed: 1.5,
      probe: makeProbe(),
    });

    expect(job.args).toEqual([
      ...PROGRESS,
      '-i',
      'in.mp4',
      '-filter_complex',
      '[0:v]setpts=PTS/1.5[v];[0:a]atempo=1.5[a]',
      '-map',
      '[v]',
      '-map',
      '[a]',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      '-y',
      'fast.mp4',
    ]);
  });

  it('omits the audio graph and maps only video for silent clips', () => {
    const job = buildSpeedChangeJob({
      input: 'in.mp4',
      output: 'fast.mp4',
      speed: 2,
      hasAudio: false,
      probe: makeProbe(),
    });
    expect(job.args[job.args.indexOf('-filter_complex') + 1]).toBe('[0:v]setpts=PTS/2[v]');
    expect(job.args[job.args.indexOf('-map') + 1]).toBe('[v]');
    expect(job.args).toContain('-an');
    expect(job.args).not.toContain('-c:a');
  });

  it('chains atempo factors that stay inside the 0.5..2.0 range', () => {
    expect(atempoFilter(1.25)).toBe('atempo=1.25');
    expect(atempoFilter(4)).toBe('atempo=2,atempo=2');
    expect(atempoFilter(0.25)).toBe('atempo=0.5,atempo=0.5');
    expect(() => atempoFilter(5)).toThrowError(FfmpegJobError);
  });
});

describe('hardware encoder selection', () => {
  it('prefers nvenc only when the probe proved the encoder exists', () => {
    const choice = selectVideoEncoder(makeProbe({ nvenc: 'available' }, { nvenc: ['h264_nvenc'] }));
    expect(choice).toMatchObject({ encoder: 'h264_nvenc', hardware: true });
  });

  it('falls back to libx264 when hardware support is unknown', () => {
    const probe = makeProbe({ nvenc: 'unknown' });
    const choice = selectVideoEncoder(probe);
    expect(choice.encoder).toBe('libx264');
    expect(choice.hardware).toBe(false);
    expect(choice.note).toMatch(/could not be verified/i);

    const job = buildFrameExactTrimJob({
      input: 'in.mp4',
      output: 'out.mp4',
      startSec: 0,
      durationSec: 1,
      probe,
    });
    expect(job.args).toContain('libx264');
    expect(job.args).not.toContain('h264_nvenc');
  });

  it('falls back to libx264 when hardware is proved missing', () => {
    const choice = selectVideoEncoder(makeProbe({ nvenc: 'missing' }));
    expect(choice.encoder).toBe('libx264');
    expect(choice.hardware).toBe(false);
  });

  it('uses encoder-specific quality flags when nvenc is chosen', () => {
    const job = buildFrameExactTrimJob({
      input: 'in.mp4',
      output: 'out.mp4',
      startSec: 0,
      durationSec: 1,
      probe: makeProbe({ nvenc: 'available' }, { nvenc: ['h264_nvenc'] }),
    });
    const start = job.args.indexOf('-c:v');
    expect(job.args.slice(start, start + 10)).toEqual([
      '-c:v',
      'h264_nvenc',
      '-preset',
      'p5',
      '-rc',
      'vbr',
      '-cq',
      '19',
      '-b:v',
      '0',
    ]);
  });

  it('does not use a hardware family for the wrong codec', () => {
    const probe = makeProbe({ nvenc: 'available' }, { nvenc: ['h264_nvenc'] });
    const choice = selectVideoEncoder(probe, { codec: 'hevc' });
    // hevc_nvenc was not in the probed members, so software is the honest pick.
    expect(choice.encoder).toBe('libx265');
    expect(choice.hardware).toBe(false);
  });
});

describe('argument formatting', () => {
  it('prints deterministic decimal seconds', () => {
    expect(formatFfmpegSeconds(1)).toBe('1');
    expect(formatFfmpegSeconds(1.23456)).toBe('1.235');
    expect(formatFfmpegSeconds(0.033)).toBe('0.033');
  });
});