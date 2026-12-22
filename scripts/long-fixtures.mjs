#!/usr/bin/env node
/**
 * Generates longer real clips into fixtures/ (repo root) with ffmpeg.
 * Used by the long-flow proof run (import -> reload -> AI cut -> export both sizes).
 * Files are local media only and stay out of git.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'fixtures');
mkdirSync(out, { recursive: true });

const ffmpeg = process.env.FFMPEG || 'ffmpeg';

function run(args, label) {
  const res = spawnSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    stdio: 'inherit',
  });
  if (res.error || res.status !== 0) {
    console.error(`[long-fixtures] ${label} failed: ${res.error?.message ?? `exit ${res.status}`}`);
    process.exit(1);
  }
  console.log(`[long-fixtures] ${label} ok`);
}

const mp4 = (name, args) =>
  run(
    [
      ...args,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-g', '60',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
      path.join(out, name),
    ],
    name,
  );

// 22 s landscape: moving test pattern + tone
mp4('fairway-long-a.mp4', [
  '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=22',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=22',
  '-shortest',
]);

// 18 s landscape: colour-shifting pattern + tone
mp4('fairway-long-b.mp4', [
  '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=18',
  '-f', 'lavfi', '-i', 'sine=frequency=550:sample_rate=48000:duration=18',
  '-vf', "hue=h='t*60'",
  '-shortest',
]);

// 16 s vertical: moving test pattern + tone
mp4('fairway-long-c.mp4', [
  '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=16',
  '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=16',
  '-shortest',
]);

console.log(`[long-fixtures] written to ${out}`);
