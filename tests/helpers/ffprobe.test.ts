/**
 * Fixture + ffprobe-helper contract test.
 *
 * Two purposes:
 *   1. prove the ffprobe helper and the deterministic fixtures are usable
 *      (every later export assertion depends on them),
 *   2. pin the fixture metadata so a regenerated/edited fixture cannot silently
 *      invalidate export duration/resolution assertions.
 *
 * If ffprobe or ffmpeg is unavailable the suite skips with a loud reason instead
 * of failing — CI installs ffmpeg, developer machines may not have it.
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FIXTURES_DIR,
  FIXTURE_NAMES,
  checkProbe,
  ensureFixtures,
  expectProbe,
  hasFfprobeSync,
  probe,
  probeSummary,
} from './ffprobe.mjs';

const ffprobeAvailable = hasFfprobeSync();
const fixtureStatus = ffprobeAvailable
  ? ensureFixtures()
  : { ok: false, generated: false, missing: FIXTURE_NAMES.slice(), error: 'ffprobe not on PATH' };
const canProbe = ffprobeAvailable && fixtureStatus.ok;

if (!ffprobeAvailable) {
  console.warn('[verifier] ffprobe not found on PATH - fixture probes SKIPPED');
} else if (!fixtureStatus.ok) {
  console.warn(
    `[verifier] fixtures unavailable (${fixtureStatus.missing.join(', ')}): ${fixtureStatus.error ?? 'unknown error'} - fixture probes SKIPPED`,
  );
}

const fixture = (name: string) => path.join(FIXTURES_DIR, name);

describe.skipIf(!canProbe)('deterministic fixtures', () => {
  it('all five fixtures exist and are non-empty', () => {
    for (const name of FIXTURE_NAMES) {
      const info = ensureFixtures();
      expect(info.ok).toBe(true);
    }
  });

  it('test-10s.mp4 is 1280x720 H.264/AAC, 10s, 48kHz mono', async () => {
    const info = await expectProbe(fixture('test-10s.mp4'), {
      duration: 10,
      durationTolerance: 0.1,
      width: 1280,
      height: 720,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      hasVideo: true,
      sampleRate: 48_000,
      // scripts/fixtures.mjs synthesises a mono sine for the MP4s (`sine=...`
      // defaults to 1 channel); only test-audio.wav is explicitly stereo.
      channels: 1,
      format: 'mp4',
      minBytes: 100_000,
    });
    // human-readable evidence line for reports / CI logs
    console.log(`[fixture] ${probeSummary(info)}`);
  });

  it('test-vertical.mp4 is 1080x1920 H.264/AAC, 6s', async () => {
    const info = await expectProbe(fixture('test-vertical.mp4'), {
      duration: 6,
      durationTolerance: 0.1,
      width: 1080,
      height: 1920,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      sampleRate: 48_000,
      channels: 1,
      format: 'mp4',
    });
    console.log(`[fixture] ${probeSummary(info)}`);
  });

  it('test-audio.wav is a 5s stereo 48kHz wav with no video stream', async () => {
    const info = await expectProbe(fixture('test-audio.wav'), {
      duration: 5,
      durationTolerance: 0.1,
      hasAudio: true,
      hasVideo: false,
      audioCodec: 'pcm_s16le',
      sampleRate: 48_000,
      channels: 2,
      format: 'wav',
    });
    console.log(`[fixture] ${probeSummary(info)}`);
  });

  it('test-image.png is an 800x600 still with no audio', async () => {
    const info = await expectProbe(fixture('test-image.png'), {
      hasAudio: false,
      hasVideo: true,
      videoCodec: 'png',
      width: 800,
      height: 600,
      format: 'png',
    });
    console.log(`[fixture] ${probeSummary(info)}`);
  });
});

describe('checkProbe mismatch reporting (no ffprobe needed)', () => {
  const fake = {
    file: 'C:\\fake.mp4',
    format: 'mov,mp4,m4a,3gp,3g2,mj2',
    duration: 3.033,
    sizeBytes: 12_345,
    video: {
      codec: 'hevc',
      width: 1080,
      height: 1920,
      fps: 29.97,
      rotation: null,
      nbFrames: 91,
      bitRate: 5_000_000,
      sampleRate: null,
      channels: null,
      pixFmt: 'yuv420p',
    },
    audio: { codec: 'opus', width: null, height: null, fps: null, rotation: null, nbFrames: null, bitRate: null, sampleRate: 24_000, channels: 1, pixFmt: '' },
    hasAudio: true,
    hasVideo: true,
    tags: {},
    raw: {},
  };

  it('returns no failures when everything matches', () => {
    expect(
      checkProbe(fake, {
        duration: 3,
        durationTolerance: 0.1,
        width: 1080,
        height: 1920,
        fps: 30,
        hasAudio: true,
        hasVideo: true,
        audioCodec: 'opus',
        sampleRate: 24_000,
        channels: 1,
        frames: 91,
        format: 'mp4',
        minBytes: 1000,
      }),
    ).toEqual([]);
  });

  it('reports every mismatch with expected/actual values', () => {
    const failures = checkProbe(fake, {
      duration: 10,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: false,
      frames: 300,
      format: 'webm',
      minBytes: 1_000_000,
    });
    const joined = failures.join('\n');
    expect(joined).toMatch(/duration: 3\.033s \(expected 10s/);
    expect(joined).toMatch(/width: 1080 \(expected 1920\)/);
    expect(joined).toMatch(/height: 1920 \(expected 1080\)/);
    expect(joined).toMatch(/videoCodec: hevc \(expected h264\)/);
    expect(joined).toMatch(/audioCodec: opus \(expected aac\)/);
    expect(joined).toMatch(/hasAudio: true \(expected false\)/);
    expect(joined).toMatch(/frames: 91 \(expected 300/);
    expect(joined).toMatch(/format: mov,mp4/);
    expect(joined).toMatch(/sizeBytes: 12345/);
  });

  it('probeSummary is a compact single line', () => {
    const summary = probeSummary(fake);
    expect(summary).toContain('hevc 1080x1920');
    expect(summary).toContain('opus 24000Hz 1ch');
    expect(summary).toContain('3.033s');
    expect(summary).not.toContain('\n');
  });
});

describe.skipIf(!canProbe)('ffprobe error handling', () => {
  it('rejects a missing file with a clear message', async () => {
    await expect(probe(path.join(FIXTURES_DIR, 'does-not-exist.mp4'))).rejects.toThrow(/does not exist/);
  });

  it('throws a readable error when an expectation fails', async () => {
    await expect(expectProbe(fixture('test-10s.mp4'), { width: 999 })).rejects.toThrow(
      /ffprobe assertion failed for test-10s\.mp4[\s\S]*width: 1280 \(expected 999\)/,
    );
  });
});
