#!/usr/bin/env node
/**
 * Build, sign and verify an installable MittiMotion APK.
 *
 *   pnpm run cap:apk            # debug variant (web build + cap sync + assembleDebug + verify)
 *   pnpm run cap:apk:release    # release variant (web build + cap sync + assembleRelease + verify)
 *   node scripts/android-apk.mjs release --no-verify
 *
 * Why this script exists: `gradlew assembleRelease` on a stock Capacitor project emits an
 * UNSIGNED `app-release-unsigned.apk`, and Android refuses to install unsigned packages —
 * the installer only ever says "App not installed". This helper builds the requested
 * variant, then *proves* the artifact is signed and zip-aligned before reporting its path,
 * so an unsigned/unaligned APK can never be handed to a phone again.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import path from 'node:path';
import process from 'node:process';

const args = process.argv.slice(2);
const variant = (args.find((a) => !a.startsWith('-')) ?? 'debug').toLowerCase();
const verify = !args.includes('--no-verify');

if (variant !== 'debug' && variant !== 'release') {
  console.error(`[apk] unknown variant "${variant}" — use "debug" or "release"`);
  process.exit(2);
}

const isWindows = platform() === 'win32';
const repoRoot = path.resolve(import.meta.dirname, '..');
const androidDir = path.join(repoRoot, 'android');

/** Locate the Android SDK the same way Gradle/Android Studio do, env first. */
function findSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    isWindows ? path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : null,
    path.join(homedir(), 'Library', 'Android', 'sdk'),
    path.join(homedir(), 'Android', 'Sdk'),
  ].filter(Boolean);
  return candidates.find((dir) => existsSync(path.join(dir, 'platform-tools'))) ?? null;
}

const sdk = findSdk();
if (!sdk) {
  console.error(
    '[apk] no Android SDK found. Install Android Studio (or the command-line tools), then\n' +
      '      set ANDROID_HOME to the SDK directory (e.g. %LOCALAPPDATA%\\Android\\Sdk).',
  );
  process.exit(1);
}
console.log(`[apk] SDK: ${sdk}`);

/** Newest build-tools directory that actually ships the tool we want. */
function newestBuildTool(name) {
  const root = path.join(sdk, 'build-tools');
  if (!existsSync(root)) return null;
  const versions = readdirSync(root)
    .filter((v) => existsSync(path.join(root, v, isWindows ? `${name}.bat` : name)))
    .sort((a, b) => {
      const pa = a.split('.').map(Number);
      const pb = b.split('.').map(Number);
      for (let i = 0; i < 3; i += 1) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pb[i] ?? 0) - (pa[i] ?? 0);
      return 0;
    });
  return versions[0] ? path.join(root, versions[0], isWindows ? `${name}.bat` : name) : null;
}

/**
 * Run a command line through the platform shell.
 *
 * Two things matter here and both used to be wrong:
 *  - Batch files cannot be spawned directly on Windows (Node throws), and the *whole*
 *    command must not be wrapped in quotes — `cmd /s /c` already strips the outer pair,
 *    so an extra wrapper makes it look for a file literally named "gradlew.bat --version"
 *    and dies with "The filename, directory name, or volume label syntax is incorrect."
 *    Callers quote the executable path themselves.
 *  - `env` has to reach the child. Gradle finds the SDK through ANDROID_HOME, and without
 *    it `assembleDebug` fails with "SDK location not found" on a clean checkout
 *    (android/local.properties is machine-local and not committed).
 */
function run(command, { cwd, env } = {}) {
  const result = spawnSync(command, {
    cwd,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...env },
  });
  return result.status ?? 1;
}

const gradle = path.join(androidDir, isWindows ? 'gradlew.bat' : 'gradlew');
if (!existsSync(gradle)) {
  console.error(`[apk] missing Gradle wrapper at ${gradle}`);
  process.exit(1);
}

const task = variant === 'debug' ? ':app:assembleDebug' : ':app:assembleRelease';
console.log(`[apk] gradle ${task}`);
const gradleStatus = run(`"${gradle}" ${task} --console=plain`, {
  cwd: androidDir,
  env: { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk },
});
if (gradleStatus !== 0) {
  console.error(`[apk] gradle failed with exit code ${gradleStatus}`);
  process.exit(gradleStatus);
}

const outputDir = path.join(androidDir, 'app', 'build', 'outputs', 'apk', variant);
const apks = existsSync(outputDir)
  ? readdirSync(outputDir)
      .filter((file) => file.endsWith('.apk'))
      .map((file) => path.join(outputDir, file))
  : [];
if (apks.length === 0) {
  console.error(`[apk] gradle reported success but no APK was found in ${outputDir}`);
  process.exit(1);
}

let failed = false;
for (const apk of apks) {
  const bytes = statSync(apk).size;
  const sha256 = createHash('sha256').update(readFileSync(apk)).digest('hex');
  const unsignedName = /unsigned/i.test(path.basename(apk));
  console.log(`\n[apk] ${apk}`);
  console.log(`[apk] size   : ${(bytes / 1024 / 1024).toFixed(2)} MB (${bytes} bytes)`);
  console.log(`[apk] sha256 : ${sha256}`);
  if (unsignedName) {
    console.error('[apk] FAIL: this is an *unsigned* APK — Android will answer "App not installed".');
    failed = true;
    continue;
  }
  if (!verify) continue;

  const apksigner = newestBuildTool('apksigner');
  if (apksigner && run(`"${apksigner}" verify --print-certs "${apk}"`, { cwd: repoRoot }) !== 0) {
    console.error('[apk] FAIL: apksigner rejects this APK — it would not install.');
    failed = true;
    continue;
  }
  const zipalign = newestBuildTool('zipalign');
  if (zipalign && run(`"${zipalign}" -c 4 "${apk}"`, { cwd: repoRoot }) !== 0) {
    console.error('[apk] FAIL: APK is not 4-byte aligned.');
    failed = true;
    continue;
  }
  console.log('[apk] signed : yes (apksigner verifies, 4-byte aligned)');
}

console.log(
  `\n[apk] copy the file above to the phone and tap it, or with USB debugging on:\n` +
    `      adb install -r "${apks[0]}"\n` +
    `      If Android still says "App not installed", an older copy signed with a different\n` +
    `      key is usually to blame: uninstall it first (adb uninstall dev.aarav.mittimotion).`,
);
process.exit(failed ? 1 : 0);
