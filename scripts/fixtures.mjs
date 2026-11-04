#!/usr/bin/env node
/**
 * Generates deterministic test media into tests/fixtures/ using ffmpeg.
 * Used by media-export and verifier. Requires ffmpeg on PATH.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'tests', 'fixtures');
mkdirSync(out, { recursive: true });

const ffmpeg = process.env.FFMPEG || 'ffmpeg';

function run(args, label) {
  const res = spawnSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    stdio: 'inherit',
  });
  if (res.error) {
    console.error(`\n[fixtures] ${label} failed: ${res.error.message}`);
    console.error('[fixtures] install ffmpeg or set FFMPEG=/path/to/ffmpeg');
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`[fixtures] ${label} exited with ${res.status}`);
    process.exit(res.status ?? 1);
  }
  console.log(`[fixtures] ${label} ok`);
}

const mp4 = (name, args) => run([...args, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', path.join(out, name)], name);

// 10s landscape H.264 + stereo sine - the main export fixture
mp4('test-10s.mp4', [
  '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=10',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=10',
  '-shortest',
]);

// 6s vertical H.264 + audio
mp4('test-vertical.mp4', [
  '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=6',
  '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=6',
  '-shortest',
]);

// 5s audio-only wav
run([
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=5',
  '-ac', '2', path.join(out, 'test-audio.wav'),
], 'test-audio.wav');

// 3s silent video with distinct scenes for scene detection
mp4('test-scenes.mp4', [
  '-f', 'lavfi', '-i', 'color=c=black:size=640x360:rate=30:duration=3',
  '-f', 'lavfi', '-i', 'color=c=white:size=640x360:rate=30:duration=3',
  '-f', 'lavfi', '-i', 'color=c=gray:size=640x360:rate=30:duration=3',
  '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
  '-map', '[v]',
]);

// test image
run([
  '-f', 'lavfi', '-i', 'color=c=0x202020:size=800x600:duration=1',
  '-frames:v', '1', path.join(out, 'test-image.png'),
], 'test-image.png');

console.log(`[fixtures] written to ${out}`);
