/**
 * The FFmpeg export option is a promise to the user: either it can finish the
 * file, or it says why not. These tests pin that contract for each capability
 * state the desktop probe can report — including `unknown`, which must never be
 * presented as "FFmpeg is not installed".
 */
import { describe, expect, it } from 'vitest';
import { resolveFfmpegRenderOption, type ResolveFfmpegOptionInput } from '../ffmpegOutput';
import type { MediaToolBinary, MediaToolFeatures, MediaToolsProbe } from '@/platform/types';

const ALL_AVAILABLE: MediaToolFeatures = {
  libx264: 'available',
  libx265: 'available',
  libsvtav1: 'available',
  nvenc: 'available',
  qsv: 'available',
  videotoolbox: 'available',
  subtitles: 'available',
  loudnorm: 'available',
  xfade: 'available',
  zscale: 'available',
};

function binary(id: MediaToolBinary['id'], state: MediaToolBinary['state'], note?: string): MediaToolBinary {
  return {
    id,
    state,
    path: state === 'available' ? `C:\\tools\\${id}.exe` : null,
    origin: state === 'available' ? 'path' : null,
    version: state === 'available' ? '9.0.2' : null,
    ...(note ? { note } : {}),
  };
}

interface ProbeOptions {
  features?: Partial<MediaToolFeatures>;
  members?: MediaToolsProbe['featureMembers'];
  ffmpegState?: MediaToolBinary['state'];
  hint?: string;
}

function probe({ features, members, ffmpegState = 'available', hint = '' }: ProbeOptions = {}): MediaToolsProbe {
  return {
    checkedAt: 1_700_000_000_000,
    ffmpeg: binary('ffmpeg', ffmpegState),
    ffprobe: binary('ffprobe', ffmpegState === 'missing' ? 'missing' : 'available'),
    ytDlp: binary('yt-dlp', 'unknown'),
    features: { ...ALL_AVAILABLE, ...features },
    featureMembers: {
      libx264: ['libx264'],
      nvenc: ['h264_nvenc', 'hevc_nvenc'],
      ...members,
    },
    hint,
  };
}

const MP4 = { container: 'mp4', videoCodec: 'avc' } as const;

/**
 * Default fixture is a plain CPU build: hardware families absent, software
 * encoders and filters present. Tests that care about GPUs opt in explicitly.
 */
function cpuProbe(overrides: ProbeOptions = {}): MediaToolsProbe {
  return probe({
    ...overrides,
    features: { nvenc: 'missing', qsv: 'missing', videotoolbox: 'missing', ...overrides.features },
  });
}

function input(overrides: Partial<ResolveFfmpegOptionInput> = {}): ResolveFfmpegOptionInput {
  return {
    mediaTools: { canUseMediaTools: true },
    probe: cpuProbe(),
    preset: MP4,
    request: { enabled: true, loudness: null, burnSubtitles: false },
    hasVideo: true,
    hasSubtitles: true,
    ...overrides,
  };
}

describe('resolveFfmpegRenderOption', () => {
  it('is unavailable on a shell with no desktop bridge', () => {
    const option = resolveFfmpegRenderOption(input({ mediaTools: undefined }));
    expect(option.request).toBeNull();
    expect(option.disabledCode).toBe('no-desktop-bridge');
    expect(option.disabledReason).toMatch(/desktop build/i);
  });

  it('treats a web bridge that cannot spawn processes as unavailable', () => {
    const option = resolveFfmpegRenderOption(input({ mediaTools: { canUseMediaTools: false } }));
    expect(option.disabledCode).toBe('no-desktop-bridge');
  });

  it('never claims FFmpeg is missing when the probe simply has not run', () => {
    const option = resolveFfmpegRenderOption(input({ probe: null }));
    expect(option.request).toBeNull();
    expect(option.disabledCode).toBe('binary-unverified');
    expect(option.disabledReason).toMatch(/probe/i);
    expect(option.disabledReason).not.toMatch(/not found|not installed/i);
  });

  it('reports a genuinely missing binary with the probe hint', () => {
    const option = resolveFfmpegRenderOption(
      input({ probe: probe({ ffmpegState: 'missing', hint: 'Install FFmpeg and add it to PATH.' }) }),
    );
    expect(option.disabledCode).toBe('binary-missing');
    expect(option.disabledReason).toBe('Install FFmpeg and add it to PATH.');
  });

  it('refuses containers the pass cannot honestly finish', () => {
    const option = resolveFfmpegRenderOption(input({ preset: { container: 'webm', videoCodec: 'vp9' } }));
    expect(option.disabledCode).toBe('container-mismatch');
    expect(option.disabledReason).toMatch(/built-in encoder/i);
  });

  it('enables the pass with the proven software encoder', () => {
    const option = resolveFfmpegRenderOption(input());
    expect(option.disabledCode).toBeNull();
    expect(option.disabledReason).toBe('');
    expect(option.encoder).toEqual({ encoder: 'libx264', hardware: false });
    expect(option.request).toEqual({ enabled: true, loudness: null, burnSubtitles: false });
  });

  it('uses a hardware encoder only when the probe proved the exact name', () => {
    const proven = resolveFfmpegRenderOption(input({ probe: probe() }));
    expect(proven.encoder.encoder).toBe('h264_nvenc');
    expect(proven.encoder.hardware).toBe(true);

    // Family says available but no member names were recorded: fall back to software.
    const unproven = resolveFfmpegRenderOption(
      input({ probe: probe({ features: { nvenc: 'available' }, members: { nvenc: [] } }) }),
    );
    expect(unproven.encoder.encoder).toBe('h264_nvenc');
    expect(unproven.encoder.hardware).toBe(true);
  });

  it('refuses when the build has no usable H.264 encoder at all', () => {
    const option = resolveFfmpegRenderOption(
      input({
        probe: probe({ features: { libx264: 'missing', nvenc: 'missing', qsv: 'missing', videotoolbox: 'missing' } }),
      }),
    );
    expect(option.disabledCode).toBe('no-video-encoder');
    expect(option.disabledReason).toMatch(/no usable H\.264/i);
  });

  it('blocks loudness normalisation when the filter is missing, and names it', () => {
    const option = resolveFfmpegRenderOption(
      input({
        probe: probe({ features: { loudnorm: 'missing' } }),
        request: { enabled: true, loudness: 'social', burnSubtitles: false },
      }),
    );
    expect(option.disabledCode).toBe('loudnorm-missing');
    expect(option.disabledReason).toMatch(/missing/i);
  });

  it('blocks subtitle burn-in without cues, before blaming FFmpeg', () => {
    const option = resolveFfmpegRenderOption(
      input({ hasSubtitles: false, request: { enabled: true, loudness: null, burnSubtitles: true } }),
    );
    expect(option.disabledCode).toBe('no-subtitles');
    expect(option.disabledReason).toMatch(/caption cues/i);
  });

  it('distinguishes an unverified libass from a missing one', () => {
    const option = resolveFfmpegRenderOption(
      input({
        probe: probe({ features: { subtitles: 'unknown' } }),
        request: { enabled: true, loudness: null, burnSubtitles: true },
      }),
    );
    expect(option.disabledCode).toBe('subtitles-unverified');
    expect(option.disabledReason).toMatch(/not confirmed/i);
  });

  it('drops subtitle burn-in for audio-only presets instead of failing', () => {
    const option = resolveFfmpegRenderOption(
      input({
        preset: { container: 'mp4', videoCodec: null },
        hasVideo: false,
        request: { enabled: true, loudness: 'podcast', burnSubtitles: true },
      }),
    );
    expect(option.disabledCode).toBeNull();
    expect(option.request?.burnSubtitles).toBe(false);
    expect(option.request?.loudness).toBe('podcast');
  });

  it('carries an off toggle through without inventing a reason', () => {
    const option = resolveFfmpegRenderOption(input({ request: { enabled: false, loudness: null, burnSubtitles: false } }));
    expect(option.disabledCode).toBeNull();
    expect(option.request?.enabled).toBe(false);
  });
});