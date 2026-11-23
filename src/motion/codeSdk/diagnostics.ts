/**
 * Structured diagnostics for the Mode 2 Code-Script engine.
 *
 * A generated or hand-edited script is untrusted code: it may fail to compile,
 * throw mid-frame, pass `NaN` into the canvas or run away with thousands of draw
 * calls. None of that may crash `PreviewCanvas` or the exporter, so every failure
 * is converted into a {@link ScriptDiagnostic} here instead of being thrown at
 * the compositor.
 *
 * The store is module-level, bounded and de-duplicated: a broken frame that runs
 * 60 times a second still produces one entry per distinct (kind, file, line,
 * message) tuple. `beginScriptModule` clears the store when a *different* script
 * starts rendering, so the Code Studio banner always describes the script the
 * user is looking at rather than a stale one.
 *
 * This module is pure: no DOM, no imports, no side effects at load time.
 */

export type ScriptDiagnosticKind = 'compile' | 'runtime' | 'budget' | 'nan';

export interface ScriptDiagnostic {
  /** Bundle path of the file that failed, e.g. 'scenes/scene1.js'. */
  file: string;
  /** 1-based line inside that file, when the engine could recover one. */
  line?: number;
  message: string;
  kind: ScriptDiagnosticKind;
}

/** Hard cap so a pathological script cannot grow the store without bound. */
export const MAX_SCRIPT_DIAGNOSTICS = 50;

const diagnostics: ScriptDiagnostic[] = [];
const seen = new Set<string>();
let activeScriptKey: string | null = null;

function fingerprint(entry: ScriptDiagnostic): string {
  return `${entry.kind}\u0000${entry.file}\u0000${entry.line ?? ''}\u0000${entry.message}`;
}

function clampText(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value : String(value);
  return text.length > max ? text.slice(0, max) : text;
}

/**
 * Record one diagnostic. Duplicates (same kind/file/line/message) are ignored,
 * the store is capped, and nothing here ever throws.
 */
export function recordScriptDiagnostic(diagnostic: ScriptDiagnostic): void {
  if (!diagnostic || typeof diagnostic !== 'object') return;
  const file = clampText(diagnostic.file, 240).trim() || '<module>';
  const message = clampText(diagnostic.message, 600);
  const kind: ScriptDiagnosticKind =
    diagnostic.kind === 'compile' || diagnostic.kind === 'runtime' || diagnostic.kind === 'budget'
      ? diagnostic.kind
      : diagnostic.kind === 'nan'
        ? 'nan'
        : 'runtime';
  const rawLine = diagnostic.line;
  const line =
    typeof rawLine === 'number' && Number.isFinite(rawLine) && rawLine > 0 ? Math.floor(rawLine) : undefined;
  const entry: ScriptDiagnostic = line === undefined ? { kind, file, message } : { kind, file, line, message };
  const key = fingerprint(entry);
  if (seen.has(key)) return;
  seen.add(key);
  diagnostics.push(entry);
  while (diagnostics.length > MAX_SCRIPT_DIAGNOSTICS) {
    const removed = diagnostics.shift();
    if (removed) seen.delete(fingerprint(removed));
  }
}

/** A copy of the diagnostics, newest last. */
export function getScriptDiagnostics(): ScriptDiagnostic[] {
  return diagnostics.map((entry) => ({ ...entry }));
}

/** Drop every diagnostic (Code Studio "re-run", compiler validation, tests). */
export function clearScriptDiagnostics(): void {
  diagnostics.length = 0;
  seen.clear();
}

/** True when at least one diagnostic is currently recorded. */
export function hasScriptDiagnostics(): boolean {
  return diagnostics.length > 0;
}

/** Number of diagnostics currently recorded. */
export function scriptDiagnosticCount(): number {
  return diagnostics.length;
}

/**
 * Called by the runner once per frame with a content key for the active script
 * module. The store is cleared only when a different script starts rendering, so
 * repeated frames of the same script keep accumulating (and de-duplicating)
 * their diagnostics while a newly edited script starts from a clean slate.
 */
export function beginScriptModule(key: string): void {
  if (activeScriptKey === key) return;
  activeScriptKey = key;
  clearScriptDiagnostics();
}

/** Reset the "active script" marker as well as the diagnostics (tests). */
export function resetScriptDiagnostics(): void {
  activeScriptKey = null;
  clearScriptDiagnostics();
}
