/**
 * v3 screen capture — thin wrapper around scripts/verify-v3.mjs.
 *
 * The old v2 capture script drove selectors that no longer exist (`.projcard`,
 * `.edtop__autocut-btn`, standalone `#/settings`, `#/vibe`). Rather than keep a
 * stale script that would fail if run, this delegates to the v3 verifier, which
 * drives the current Studio Launcher, 6-workspace dock, unified AI Director and
 * in-editor modals, and writes its screenshots to F:\mitti-tmp\v3-verify.
 *
 * Usage:
 *   $env:TEMP='F:\mitti-tmp'; $env:TMP='F:\mitti-tmp'
 *   BASE=http://127.0.0.1:4199 node scripts/screens.mjs
 *
 * Exits with the verifier's exit code, so a failed capture is never silent.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const verifier = path.join(here, 'verify-v3.mjs');

const env = {
  ...process.env,
  BASE: process.env.BASE ?? 'http://127.0.0.1:4199',
  OUT: process.env.OUT ?? 'F:\\mitti-tmp\\v3-verify',
  TEMP: process.env.TEMP ?? 'F:\\mitti-tmp',
  TMP: process.env.TMP ?? 'F:\\mitti-tmp',
};
if (!env.PLAYWRIGHT_BROWSERS_PATH) {
  env.PLAYWRIGHT_BROWSERS_PATH = `${process.env.USERPROFILE ?? ''}\\AppData\\Local\\ms-playwright`;
}

console.log(`screens.mjs -> ${verifier} (BASE=${env.BASE}, OUT=${env.OUT})`);

const child = spawn(process.execPath, [verifier], { stdio: 'inherit', env, cwd: process.cwd() });
child.on('error', (error) => {
  console.error(`screens.mjs: could not start verify-v3.mjs: ${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`screens.mjs: verify-v3.mjs was terminated by ${signal}`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = code ?? 1;
});
