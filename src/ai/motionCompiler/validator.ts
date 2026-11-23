/**
 * Stage 4 — headless 5-frame validator (+ the bounded self-repair loop).
 *
 * A generated scene is executed at five sample timestamps
 * (`progress = 0.05, 0.25, 0.5, 0.75, 0.95`) through the *production* renderer
 * (MotionDrawer -> Compositor path) against an instrumented recording context,
 * and rejected when any of these hold:
 *
 *   1. it throws (syntax error, missing `require()`, bad API use);
 *   2. it passes NaN / Infinity into a canvas call;
 *   3. it paints nothing visible at any sampled frame (`visiblePaintOps < 2`) —
 *      i.e. it is blank or only painted its background;
 *   4. every text draw lands completely outside the frame;
 *   5. it exceeds the per-frame draw-operation budget (runaway loop guard).
 *
 * `runValidationWithRepair` then feeds the exact diagnostics back to the caller's
 * repair function (which owns the LLM turn) up to `maxRepairAttempts` times. When
 * repair is exhausted the caller falls back to a deterministic Scene-DSL scene,
 * so the user always ends up with a working reel.
 */
import { motionDrawer } from '../../motion/drawer';
import type { MotionInstance } from '../../core/types';
import { recordFrame, type RecordingStats } from './recordingCanvas';
import {
  VALIDATOR_SAMPLE_PROGRESS,
  type MotionFrameRenderer,
} from './types';

export type MotionValidationIssueKind =
  | 'exception'
  | 'nan'
  | 'blank'
  | 'text-bounds'
  | 'budget'
  | 'diagnostic';

export interface MotionValidationIssue {
  kind: MotionValidationIssueKind;
  /** Sample index (0..4) this issue was observed at. */
  frame: number;
  message: string;
}

export interface MotionValidationFrame {
  progress: number;
  localTime: number;
  totalOps: number;
  visiblePaintOps: number;
  nanArgs: string[];
  errors: string[];
  textDraws: number;
  textInsideBounds: number;
}

export interface MotionValidationReport {
  ok: boolean;
  frames: MotionValidationFrame[];
  issues: MotionValidationIssue[];
  /** Single human/model-readable summary; empty when the scene is clean. */
  diagnostics: string;
}

export interface ValidateMotionInstanceOptions {
  duration: number;
  width: number;
  height: number;
  /** Defaults to the production MotionDrawer path. */
  render?: MotionFrameRenderer;
  sampleProgress?: readonly number[];
  /** Per-frame draw-operation budget (default 20_000). */
  maxDrawOps?: number;
  /** Minimum visible paint ops per frame (default 2, per the plan). */
  minVisibleDrawOps?: number;
  /** Optional engine diagnostics collector (e.g. the Code-SDK error store). */
  collectDiagnostics?: () => string[];
}

/** The real compositor path, shared by preview, thumbnails and export. */
export const defaultMotionFrameRenderer: MotionFrameRenderer = ({ ctx, instance, localTime, duration, width, height }) => {
  motionDrawer.draw(ctx, instance, localTime, { width, height }, duration);
};

const DEFAULT_MAX_DRAW_OPS = 20_000;
const DEFAULT_MIN_VISIBLE_DRAW_OPS = 2;

function frameFromStats(progress: number, localTime: number, stats: RecordingStats): MotionValidationFrame {
  return {
    progress,
    localTime,
    totalOps: stats.totalOps,
    visiblePaintOps: stats.visiblePaintOps,
    nanArgs: stats.nanArgs,
    errors: stats.errors,
    textDraws: stats.textDraws,
    textInsideBounds: stats.textInsideBounds,
  };
}

/**
 * Validate one instance. Total: never throws, always returns a report.
 */
export function validateMotionInstance(
  instance: MotionInstance,
  options: ValidateMotionInstanceOptions,
): MotionValidationReport {
  const render = options.render ?? defaultMotionFrameRenderer;
  const samples = options.sampleProgress ?? VALIDATOR_SAMPLE_PROGRESS;
  const maxDrawOps = options.maxDrawOps ?? DEFAULT_MAX_DRAW_OPS;
  const minVisible = options.minVisibleDrawOps ?? DEFAULT_MIN_VISIBLE_DRAW_OPS;
  const duration = Number.isFinite(options.duration) && options.duration > 0 ? options.duration : 1;

  const issues: MotionValidationIssue[] = [];
  const frames: MotionValidationFrame[] = [];

  for (let index = 0; index < samples.length; index += 1) {
    const progress = samples[index];
    const localTime = progress * duration;
    const stats = recordFrame(render, {
      instance,
      localTime,
      duration,
      width: options.width,
      height: options.height,
    });
    frames.push(frameFromStats(progress, localTime, stats));

    for (const error of stats.errors) {
      issues.push({ kind: 'exception', frame: index, message: `Frame ${index + 1} threw ${error}` });
    }
    for (const nan of stats.nanArgs.slice(0, 6)) {
      issues.push({ kind: 'nan', frame: index, message: `Frame ${index + 1} passed ${nan}` });
    }
    if (stats.visiblePaintOps < minVisible) {
      issues.push({
        kind: 'blank',
        frame: index,
        message: `Frame ${index + 1} painted nothing visible (${stats.visiblePaintOps} visible ops, ${stats.backgroundFills} background fill(s))`,
      });
    }
    if (stats.textDraws > 0 && stats.textInsideBounds === 0) {
      issues.push({
        kind: 'text-bounds',
        frame: index,
        message: `Frame ${index + 1} drew ${stats.textDraws} text run(s) entirely outside the frame`,
      });
    }
    if (stats.totalOps > maxDrawOps) {
      issues.push({
        kind: 'budget',
        frame: index,
        message: `Frame ${index + 1} issued ${stats.totalOps} draw operations (budget ${maxDrawOps})`,
      });
    }
  }

  const engineDiagnostics = options.collectDiagnostics?.() ?? [];
  for (const diagnostic of engineDiagnostics) {
    issues.push({ kind: 'diagnostic', frame: 0, message: diagnostic });
  }

  return {
    ok: issues.length === 0,
    frames,
    issues,
    diagnostics: summariseIssues(issues),
  };
}

/** Collapse issues into a bounded, model-readable block. */
export function summariseIssues(issues: readonly MotionValidationIssue[], maxLines = 12): string {
  if (issues.length === 0) return '';
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    const line = `- [${issue.kind}] ${issue.message}`;
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
    if (lines.length >= maxLines) break;
  }
  if (issues.length > lines.length) {
    lines.push(`- … and ${issues.length - lines.length} more diagnostic(s).`);
  }
  return lines.join('\n');
}

export interface ValidationRepairOutcome<T> {
  /** The best scene available: repaired when possible, otherwise the input. */
  value: T;
  report: MotionValidationReport;
  attempts: number;
  repaired: boolean;
  diagnostics: string[];
}

/**
 * Run the validator, and when it fails ask `repair` for a better scene, up to
 * `maxAttempts` times (the plan caps this at 2).
 *
 * `repair` receives the exact diagnostics of the failing attempt and returns a
 * replacement value, or `null` to stop early (e.g. a provider that is down).
 * The repaired value is re-validated; the first clean one wins.
 */
export async function runValidationWithRepair<T>(
  value: T,
  toInstance: (candidate: T) => MotionInstance | null,
  options: ValidateMotionInstanceOptions,
  repair: (diagnostics: string, attempt: number, current: T) => Promise<T | null>,
  maxAttempts = 2,
): Promise<ValidationRepairOutcome<T>> {
  const attemptsBudget = Math.max(0, Math.min(2, Math.floor(maxAttempts)));
  let current = value;
  let instance = toInstance(current);
  let report: MotionValidationReport = instance
    ? validateMotionInstance(instance, options)
    : emptyReport('the scene has no drawable payload');
  const diagnostics: string[] = [];
  if (report.diagnostics) diagnostics.push(report.diagnostics);

  let attempts = 0;
  while (!report.ok && attempts < attemptsBudget) {
    attempts += 1;
    let repaired: T | null = null;
    try {
      repaired = await repair(report.diagnostics, attempts, current);
    } catch {
      // A failed repair turn must not lose the scene we already have.
      repaired = null;
    }
    if (repaired === null) break;
    const repairedInstance = toInstance(repaired);
    if (!repairedInstance) break;
    current = repaired;
    instance = repairedInstance;
    report = validateMotionInstance(repairedInstance, options);
    if (report.diagnostics) diagnostics.push(report.diagnostics);
  }

  return {
    value: current,
    report,
    attempts,
    repaired: attempts > 0 && report.ok,
    diagnostics,
  };
}

/** A report for a scene whose payload could not even be built. */
export function emptyReport(message: string): MotionValidationReport {
  return {
    ok: false,
    frames: [],
    issues: [{ kind: 'diagnostic', frame: 0, message }],
    diagnostics: `- [diagnostic] ${message}`,
  };
}
