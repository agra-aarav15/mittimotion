/**
 * Export preset contract tests.
 *
 * These tests guard what the export UI offers against what the mediabunny +
 * WebCodecs pipeline can actually produce: every preset must resolve to a
 * complete encoder config, video bitrates must track pixels × frame rate, and
 * audio-only presets must genuinely omit the video track.
 *
 * Pure imports only (no DOM, no mediabunny), so this runs in the Node Vitest env.
 */
import { describe, expect, it } from 'vitest';
import {
  EXPORT_FPS_VALUES,
  EXPORT_PRESETS,
  type ExportPreset,
  type ExportPresetTarget,
} from '../../media/types';
import { ExportConfigurationError, ExportUnsupportedError } from '../errors';
import {
  presetExtension,
  presetIsAudioOnly,
  presetMime,
  resolvePresetConfig,
} from '../presetConfig';
import { describeVerification, verifyExport } from '../verify';

const ALLOWED_TARGETS: readonly ExportPresetTarget[] = ['platform', 'quality', 'audio', 'web'];

/** Ids that existing code/scripts may reference; they must keep working. */
const LEGACY_IDS = [
  'vertical-1080',
  'vertical-720',
  'landscape-1080',
  'square-1080',
  'portrait-1080',
  'vertical-4k',
] as const;

function presetById(id: string): ExportPreset {
  const preset = EXPORT_PRESETS.find((candidate) => candidate.id === id);
  if (!preset) throw new Error(`Missing export preset "${id}"`);
  return preset;
}

function videoPresets(): ExportPreset[] {
  return EXPORT_PRESETS.filter((preset) => preset.videoCodec !== null);
}

function audioOnlyPresets(): ExportPreset[] {
  return EXPORT_PRESETS.filter((preset) => preset.videoCodec === null);
}

/** Start from a real preset so overrides stay structurally complete. */
function presetWith(overrides: Partial<ExportPreset>): ExportPreset {
  return { ...presetById('vertical-1080'), ...overrides };
}

describe('export preset catalog', () => {
  it('ships at least 18 presets and keeps the legacy ids alive', () => {
    expect(EXPORT_PRESETS.length).toBeGreaterThanOrEqual(18);
    const ids = EXPORT_PRESETS.map((preset) => preset.id);
    for (const id of LEGACY_IDS) {
      expect(ids).toContain(id);
    }
  });

  it('has unique ids and complete labels, containers, codecs and targets', () => {
    const seen = new Set<string>();
    for (const preset of EXPORT_PRESETS) {
      expect(preset.id.trim().length).toBeGreaterThan(0);
      expect(seen.has(preset.id)).toBe(false);
      seen.add(preset.id);

      expect(preset.label.trim().length).toBeGreaterThan(0);
      expect(['mp4', 'webm']).toContain(preset.container);
      // `format` is the deprecated alias used by the existing ExportScreen.
      expect(preset.format).toBe(preset.container);
      expect(['aac', 'opus']).toContain(preset.audioCodec);
      expect(ALLOWED_TARGETS).toContain(preset.target);
    }

    for (const target of ALLOWED_TARGETS) {
      expect(EXPORT_PRESETS.some((preset) => preset.target === target)).toBe(true);
    }
  });

  it('covers the requested platform shapes and formats', () => {
    const videoShapes = new Set(
      videoPresets().map((preset) => `${preset.width}x${preset.height}`),
    );
    expect(videoShapes).toContain('1080x1920'); // Shorts / Reels / TikTok
    expect(videoShapes).toContain('1080x1080'); // Instagram / LinkedIn square
    expect(videoShapes).toContain('1280x720'); // X
    expect(videoShapes).toContain('1920x1080'); // YouTube 1080p
    expect(videoShapes).toContain('3840x2160'); // YouTube 4K / Master 4K
    expect(EXPORT_PRESETS.some((preset) => preset.container === 'webm')).toBe(true);
    expect(audioOnlyPresets().map((preset) => preset.id)).toEqual(
      expect.arrayContaining(['audio-m4a', 'audio-opus']),
    );
  });
});

describe('preset -> encoder config resolution', () => {
  it('resolves every preset to a complete, self-consistent config', () => {
    for (const preset of EXPORT_PRESETS) {
      const config = resolvePresetConfig(preset);

      expect(config.container).toBe(preset.container);
      expect(config.audioOnly).toBe(preset.videoCodec === null);
      expect(config.audio).not.toBeNull();
      expect(config.audio!.codec).toBe(preset.audioCodec);
      expect(config.audio!.bitrateBps).toBeGreaterThan(0);

      if (preset.videoCodec === null) {
        expect(config.video).toBeNull();
        continue;
      }

      expect(config.video).not.toBeNull();
      const video = config.video!;
      expect(video.codec).toBe(preset.videoCodec);
      expect(video.width).toBe(preset.width);
      expect(video.height).toBe(preset.height);
      expect(video.fps).toBe(preset.fps);
      expect(EXPORT_FPS_VALUES).toContain(video.fps);
      expect(Number.isInteger(video.width)).toBe(true);
      expect(Number.isInteger(video.height)).toBe(true);
      expect(video.width % 2).toBe(0); // yuv420p needs even dimensions
      expect(video.height % 2).toBe(0);
      expect(video.bitrateBps).toBeGreaterThan(0);
    }
  });

  it('uses only supported frame rates, and 0 fps for audio-only presets', () => {
    for (const preset of videoPresets()) {
      expect(EXPORT_FPS_VALUES).toContain(preset.fps);
    }
    for (const preset of audioOnlyPresets()) {
      expect(preset.fps).toBe(0);
    }
  });

  it('keeps video bitrate proportional to pixels × frame rate', () => {
    // Bits per pixel per frame: real encoders sit in this band. A preset outside
    // it is either wastefully large or visibly starved at that resolution/fps.
    const MIN_BITS_PER_PIXEL_FRAME = 0.04;
    const MAX_BITS_PER_PIXEL_FRAME = 0.4;

    for (const preset of videoPresets()) {
      const video = resolvePresetConfig(preset).video!;
      const bitsPerPixelFrame = video.bitrateBps / (video.width * video.height * video.fps);
      expect(Number.isFinite(bitsPerPixelFrame)).toBe(true);
      expect(bitsPerPixelFrame).toBeGreaterThanOrEqual(MIN_BITS_PER_PIXEL_FRAME);
      expect(bitsPerPixelFrame).toBeLessThanOrEqual(MAX_BITS_PER_PIXEL_FRAME);
    }

    // Higher-resolution presets in the same family must spend more bits, not fewer.
    const families: Array<[low: string, high: string]> = [
      ['vertical-720', 'vertical-1080'],
      ['youtube-1080p', 'youtube-4k'],
      ['master-1080p', 'master-4k'],
      ['webm-vp9', 'webm-vp9-4k'],
    ];
    for (const [lowId, highId] of families) {
      const low = resolvePresetConfig(presetById(lowId)).video!;
      const high = resolvePresetConfig(presetById(highId)).video!;
      expect(high.width * high.height).toBeGreaterThan(low.width * low.height);
      expect(high.bitrateBps).toBeGreaterThan(low.bitrateBps);
    }
  });

  it('gives audio-only presets no video track and honest file metadata', () => {
    for (const preset of audioOnlyPresets()) {
      expect(presetIsAudioOnly(preset)).toBe(true);
      expect(preset.width).toBe(0);
      expect(preset.height).toBe(0);
      expect(preset.fps).toBe(0);
      expect(preset.bitrateKbps).toBe(0);

      const config = resolvePresetConfig(preset);
      expect(config.video).toBeNull();
      expect(config.audioOnly).toBe(true);
      expect(config.audio).not.toBeNull();
    }

    const m4a = presetById('audio-m4a');
    expect(presetExtension(m4a)).toBe('m4a');
    expect(presetMime(m4a)).toBe('audio/mp4');

    const opus = presetById('audio-opus');
    expect(presetExtension(opus)).toBe('webm');
    expect(presetMime(opus)).toBe('audio/webm');
  });

  it('keeps video extensions and MIME types unchanged', () => {
    const mp4 = presetById('vertical-1080');
    expect(presetIsAudioOnly(mp4)).toBe(false);
    expect(presetExtension(mp4)).toBe('mp4');
    expect(presetMime(mp4)).toBe('video/mp4');

    const webm = presetById('webm-vp9');
    expect(presetExtension(webm)).toBe('webm');
    expect(presetMime(webm)).toBe('video/webm');
  });
});

describe('preset rejection (typed errors, no silent fallback)', () => {
  it('rejects a container the pipeline cannot produce', () => {
    const unsupported = {
      ...presetById('vertical-1080'),
      container: 'mkv',
    } as unknown as ExportPreset;

    expect(() => resolvePresetConfig(unsupported)).toThrow(ExportUnsupportedError);
    try {
      resolvePresetConfig(unsupported);
    } catch (error) {
      const typed = error as ExportUnsupportedError;
      expect(typed.kind).toBe('container');
      expect(typed.code).toBe('unsupported-export-format');
    }
  });

  it('rejects a video codec the container cannot carry', () => {
    const bad = presetWith({
      container: 'webm',
      videoCodec: 'avc',
      audioCodec: 'opus',
    });

    expect(() => resolvePresetConfig(bad)).toThrow(ExportUnsupportedError);
    try {
      resolvePresetConfig(bad);
    } catch (error) {
      const typed = error as ExportUnsupportedError;
      expect(typed.kind).toBe('video-codec');
      expect(typed.details.container).toBe('webm');
    }
  });

  it('rejects an audio codec the container cannot carry', () => {
    const bad = presetWith({
      container: 'webm',
      videoCodec: 'vp9',
      audioCodec: 'aac',
    });

    expect(() => resolvePresetConfig(bad)).toThrow(ExportUnsupportedError);
    try {
      resolvePresetConfig(bad);
    } catch (error) {
      const typed = error as ExportUnsupportedError;
      expect(typed.kind).toBe('audio-codec');
    }
  });

  it('rejects inconsistent audio-only presets', () => {
    const bad = presetWith({
      id: 'bad-audio',
      container: 'mp4',
      videoCodec: null,
      audioCodec: 'aac',
      width: 1080,
      height: 1920,
      fps: 30,
      bitrateKbps: 0,
    });

    expect(() => resolvePresetConfig(bad)).toThrow(ExportConfigurationError);
    try {
      resolvePresetConfig(bad);
    } catch (error) {
      expect((error as ExportConfigurationError).issue).toBe('invalid-preset');
    }
  });

  it('rejects frame rates outside the supported set', () => {
    const bad = presetWith({ fps: 29.97 as never });

    expect(() => resolvePresetConfig(bad)).toThrow(ExportConfigurationError);
    try {
      resolvePresetConfig(bad);
    } catch (error) {
      expect((error as ExportConfigurationError).issue).toBe('invalid-preset');
    }
  });
});

describe('audio-only verification reporting', () => {
  it('never claims a verified result for empty or aborted exports', async () => {
    await expect(verifyExport(new Blob([]))).resolves.toBeUndefined();

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      verifyExport(new Blob([new Uint8Array([1, 2, 3])]), { signal: aborted.signal }),
    ).resolves.toBeUndefined();
  });

  it('describes an audio-only probe without inventing dimensions or frames', () => {
    // `verifyExport` reports `codec`/`width`/`height`/`frames` as undefined for a
    // file with no video track; the summary must stay honest about that.
    expect(
      describeVerification({ audioCodec: 'aac', duration: 3.2, hasAudio: true }),
    ).toBe('aac · 3.20 s');
    expect(describeVerification(undefined)).toBe('Not verified');
  });
});