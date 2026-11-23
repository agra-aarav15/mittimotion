/**
 * Production bridge between a Mode 2 `MotionScriptModule` and the compositor.
 *
 * `renderScriptModule` is the frozen entry point the motion registry's
 * `custom-code-script` template delegates to, so a generated reel renders through
 * exactly the same path as every built-in template:
 *
 *   PreviewCanvas / MediabunnyExporter
 *     -> Compositor.drawMotionClip      (translates the origin to the CENTRE)
 *       -> MotionDrawer.draw            (looks the template up by id)
 *         -> renderScriptModule         (THIS FILE: re-establishes a top-left
 *                                        design space, then runs the script)
 *
 * Two things matter here and nowhere else:
 *
 *  1. **Coordinates.** The compositor hands us a context whose origin is the
 *     centre of the frame (src/core/render/compositor.ts:706-729). The `mm` SDK
 *     draws in plain stage coordinates where (0,0) is the top-left of
 *     `mm.stage` (see the note in sdk.ts). This function is therefore the single
 *     place that undoes the centre translate and applies the uniform
 *     design-space scale, so scripts never have to think about the raw canvas.
 *
 *  2. **Containment.** A generated script is untrusted: it may throw, recurse,
 *     emit NaN, or busy-loop. Every failure is captured as a structured
 *     diagnostic (src/motion/codeSdk/diagnostics.ts) and this function still
 *     returns normally with nothing drawn, so one broken script can never blank
 *     the preview, stall the playhead or corrupt an export.
 */
import type { MotionInstance, MotionSceneTheme } from '../../core/types';
import type { MotionSize } from '../types';
import { beginScriptModule, recordScriptDiagnostic } from './diagnostics';
import { runScriptModule, scriptModuleKey, type ScriptApi } from './sandbox';
import { MM_DEFAULT_THEME, createMotionSdkForSize, designSpaceForSize } from './sdk';

/** Frame rate used for the deterministic `api.frame` value. */
export const SCRIPT_FPS = 60;

/** Small, pure utilities exposed as `api.helpers` for hand-written scripts. */
const SCRIPT_HELPERS: Record<string, unknown> = Object.freeze({
  clamp01: (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value),
  mix: (a: number, b: number, t: number): number => a + (b - a) * (t < 0 ? 0 : t > 1 ? 1 : t),
  easeOutCubic: (t: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3),
});

function themeRecord(theme: MotionSceneTheme): Record<string, string | number | boolean> {
  const record: Record<string, string | number | boolean> = {
    bgPrimary: theme.bgPrimary,
    bgSecondary: theme.bgSecondary,
    surface: theme.surface,
    border: theme.border,
    textPrimary: theme.textPrimary,
    textMuted: theme.textMuted,
    accent: theme.accent,
    accentBright: theme.accentBright,
  };
  if (theme.fontDisplay) record.fontDisplay = theme.fontDisplay;
  if (theme.fontBody) record.fontBody = theme.fontBody;
  if (theme.fontMono) record.fontMono = theme.fontMono;
  return record;
}

/** Key of the module currently in the diagnostics store (per-module scoping). */
let activeModuleKey = '';

/**
 * Render one frame of a Mode 2 module.
 *
 * Deterministic and total: same (instance, localTime, duration, size) produces
 * identical draw calls, and any script failure is recorded rather than thrown.
 */
export function renderScriptModule(
  ctx: CanvasRenderingContext2D,
  instance: MotionInstance,
  localTime: number,
  duration: number,
  size: MotionSize,
): void {
  const module = instance.scriptModule;
  if (!module || module.files.length === 0) return;

  const total = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const time = Number.isFinite(localTime) ? Math.min(total, Math.max(0, localTime)) : 0;
  const frameWidth = Number.isFinite(size.width) && size.width > 0 ? size.width : 1;
  const frameHeight = Number.isFinite(size.height) && size.height > 0 ? size.height : 1;
  const design = designSpaceForSize({ width: frameWidth, height: frameHeight });
  const scale = Math.min(frameWidth / design.width, frameHeight / design.height);

  try {
    const key = scriptModuleKey(module);
    if (key !== activeModuleKey) {
      beginScriptModule(key);
      activeModuleKey = key;
    }
  } catch {
    // Key derivation is hash-only; a failure here must not stop rendering.
  }

  const theme = MM_DEFAULT_THEME;
  const api: ScriptApi = {
    ctx,
    t: time,
    duration: total,
    progress: total > 0 ? time / total : 0,
    frame: Math.round(time * SCRIPT_FPS),
    fps: SCRIPT_FPS,
    width: design.width,
    height: design.height,
    cx: design.width / 2,
    cy: design.height / 2,
    aspect: design.height > 0 ? design.width / design.height : 1,
    params: instance.params ?? {},
    mm: createMotionSdkForSize({ width: frameWidth, height: frameHeight }),
    theme: themeRecord(theme),
    helpers: SCRIPT_HELPERS,
  };

  ctx.save();
  try {
    // Undo the compositor's centre translate, then work in design space.
    ctx.translate(-frameWidth / 2, -frameHeight / 2);
    if (scale !== 1) ctx.scale(scale, scale);
    runScriptModule(module, api);
  } catch (error) {
    // runScriptModule contains script errors itself; this guards the guard.
    recordScriptDiagnostic({
      kind: 'runtime',
      file: module.entry || '<module>',
      message: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  } finally {
    ctx.restore();
  }
}
