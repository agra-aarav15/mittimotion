/**
 * CLI provider adapter.
 *
 * Some AI tools ship a command-line binary instead of (or as well as) an HTTP
 * API: `claude`, `gemini`, `codex`, `ollama`, `llm`, `aichat`, or anything the
 * user has on their PATH. This adapter treats one such command as a provider, so
 * the planner, the agent runtime and AutoCut can all route through it.
 *
 * Transport: the desktop platform bridge's `cli` capability, which spawns the
 * process with `shell: false` (see docs/BRIEF-2026.md §2D). In a browser tab
 * there is no such capability and every call fails with the honest reason —
 * nothing here ever fakes a completion.
 *
 * Prompt delivery is one of:
 *  - `stdin` — the prompt is written to the child's standard input;
 *  - `arg`   — the prompt replaces a `{prompt}` token inside the args array
 *              (appended as the final argument when no token is present).
 *
 * Output: CLIs routinely print banners, spinner frames and warnings before the
 * answer. When `extractJson` is on, the outermost balanced JSON object is dug
 * out of stdout so the planner receives parseable text.
 */
import type { ChatChunk, ChatMessage, ChatRequest, ModelInfo, ProviderAdapter, ProviderConfig } from '../types';
import type { CliRunResult } from '../../platform/types';
import { AiError, isAbortLike, isAiError, truncate, type AiErrorKind } from '../errors';
import { getCliCapability, cliUnavailableReason } from '../platform';
import { getProviderOrThrow, type ProviderResolver } from './util';

/** Fallback when a provider row somehow has no cli block. */
const DEFAULT_TIMEOUT_SEC = 120;

function optionsFor(provider: ProviderConfig) {
  const cli = provider.cli;
  if (!cli || !cli.command || !cli.command.trim()) {
    throw new AiError(
      'config',
      `"${provider.label}" is set up as a CLI provider but has no command. Add one in Settings → AI providers.`,
      { providerId: provider.id },
    );
  }
  return {
    command: cli.command.trim(),
    args: Array.isArray(cli.args) ? cli.args.map((arg) => String(arg)) : [],
    promptMode: cli.promptMode === 'arg' ? ('arg' as const) : ('stdin' as const),
    extractJson: cli.extractJson !== false,
    timeoutSec:
      typeof cli.timeoutSec === 'number' && Number.isFinite(cli.timeoutSec) && cli.timeoutSec > 0
        ? Math.min(cli.timeoutSec, 600)
        : DEFAULT_TIMEOUT_SEC,
  };
}

/**
 * Flatten the chat conversation into one prompt string. CLI tools take a single
 * prompt, so roles are labelled the way these tools expect to see them.
 */
export function buildCliPrompt(messages: ChatMessage[], json: boolean): string {
  const systemParts: string[] = [];
  const turns: string[] = [];
  for (const message of messages) {
    const content = message.content?.trim() ?? '';
    if (message.role === 'system') {
      if (content) systemParts.push(content);
      continue;
    }
    if (!content) continue;
    turns.push(message.role === 'assistant' ? `Assistant: ${content}` : content);
  }
  if (json) {
    systemParts.push('Respond with a single valid JSON object only. No markdown fences, no commentary.');
  }
  const head = systemParts.join('\n\n');
  // A lone user turn is the common case; do not decorate it.
  const body = turns.length <= 1 ? turns.join('') : turns.join('\n\n');
  if (!head) return body || 'Continue.';
  return `${head}\n\n${body}`.trim() || 'Continue.';
}

/** Apply the `{prompt}` placeholder rule; append when the user omitted it. */
export function applyPromptArgs(args: string[], prompt: string): string[] {
  let replaced = false;
  const out = args.map((arg) => {
    if (!arg.includes('{prompt}')) return arg;
    replaced = true;
    return arg.split('{prompt}').join(prompt);
  });
  if (!replaced) out.push(prompt);
  return out;
}

/** The `{model}` token and the flag pairs that carry it. */
const MODEL_PLACEHOLDER = '{model}';
const MODEL_FLAG_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['--model', MODEL_PLACEHOLDER],
  ['-m', MODEL_PLACEHOLDER],
];

/** Model ids that mean "use whatever the CLI is already configured with". */
export function isDefaultCliModel(model: string | undefined): boolean {
  if (model === undefined) return true;
  const value = model.trim().toLowerCase();
  return value === '' || value === 'default' || value === 'cli-default';
}

/**
 * Resolve `{model}` in the argument vector.
 *
 * A concrete model id is substituted everywhere. For the default pseudo-model
 * (`default` / `cli-default` / absent) a standalone `--model {model}` or
 * `-m {model}` pair is removed entirely so the CLI keeps its own configured
 * model instead of receiving an invalid flag value; a bare `{model}` token is
 * dropped as well.
 */
export function applyModelArgs(args: string[], model: string | undefined): string[] {
  if (isDefaultCliModel(model)) {
    const out: string[] = [];
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index];
      const pair = MODEL_FLAG_PAIRS.find(([flag]) => flag === arg.trim());
      if (pair && args[index + 1]?.trim() === MODEL_PLACEHOLDER) {
        index += 1; // drop the flag and its placeholder value together
        continue;
      }
      if (arg.trim() === MODEL_PLACEHOLDER) continue; // drop a stray placeholder
      out.push(arg);
    }
    return out;
  }
  const value = (model ?? '').trim();
  return args.map((arg) => arg.split(MODEL_PLACEHOLDER).join(value));
}

/** CSI / OSC escape sequences, plus lone-ESC leftovers CLIs emit. */
const ANSI_PATTERN = /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001B\\)?|[@-Z\\-_])/g;

/** Remove ANSI colour / spinner escape sequences so text can be parsed. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

/**
 * Strip ANSI noise (colours, progress spinners) and then dig the JSON object out
 * of the output — `aider`, `codex` and `ollama` often wrap answers in escapes.
 */
export function extractJsonFromCliOutput(text: string): unknown | null {
  return extractJsonObject(stripAnsi(text));
}

/**
 * Characters that must never appear in a batch shim path handed to cmd.exe.
 * Mirrors the desktop bridge (`CMD_SHIM_FORBIDDEN` in electron/main.mjs):
 * quotes break the command line, `%`/`!` expand, `^` escapes and `& | < >`
 * chain commands. Spaces and parentheses stay allowed because real installs
 * live in `C:\Program Files (x86)\...` — they are quoted, not rejected.
 */
const CMD_SHIM_FORBIDDEN = /["%!^&|<>`\r\n\0]/;

/** True only for an absolute .cmd/.bat path that is safe to pass to cmd.exe. */
export function isSafeCmdShim(binary: string): boolean {
  if (typeof binary !== 'string' || binary.length === 0) return false;
  if (!/^[a-zA-Z]:[\\/]/.test(binary) && !binary.startsWith('\\\\')) return false;
  if (CMD_SHIM_FORBIDDEN.test(binary)) return false;
  return /\.(cmd|bat)$/i.test(binary);
}

/**
 * Quote one token for a cmd.exe command line. Mirrors libuv's Windows quoting
 * and the bridge's `quoteCmdArg`: quote when the token is empty or holds
 * whitespace/metacharacters, and double any embedded quote, so an arbitrary
 * prompt cannot break out of its own token.
 */
export function quoteCmdArg(value: string): string {
  const text = String(value);
  if (text.length === 0) return '""';
  if (!/[ \t"&|<>^()%!]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * Build the `/c` payload for a batch shim: every token is quoted, then the whole
 * payload is wrapped once more so `cmd /s` strips exactly the outer pair — the
 * documented `cmd /d /s /c ""prog" "arg""` form.
 */
export function quoteCmdInvocation(binary: string, args: string[]): string {
  return `"${[binary, ...args].map(quoteCmdArg).join(' ')}"`;
}

export interface WindowsShimCommand {
  file: string;
  args: string[];
  options: { windowsVerbatimArguments: true };
}

/** `process.env.ComSpec || process.env.COMSPEC || cmd.exe`, readable in a browser. */
function defaultComSpec(): string {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.ComSpec || proc?.env?.COMSPEC || 'C:\\Windows\\System32\\cmd.exe';
}

/**
 * Pure mirror of the desktop bridge's batch-shim spawn plan (`spawnBatchShim`
 * in electron/main.mjs). Returns `null` for anything that is not a safe absolute
 * `.cmd`/`.bat` path, so a caller can refuse instead of shelling out; `.exe` and
 * `.com` binaries are spawned directly and are not this helper's job.
 *
 * On the desktop pass `process.env.ComSpec || process.env.COMSPEC` as `comSpec`;
 * the literal fallback matches the bridge. The returned `options` are merged
 * with the bridge's base spawn options (`shell: false`, `windowsHide: true`).
 *
 * Known limitation (shared with the bridge): cmd.exe still expands `%VAR%`
 * inside quoted ARGUMENTS; the binary path is `%`-free by construction above.
 */
export function buildWindowsShimCommand(
  binary: string,
  args: string[],
  env: { comSpec?: string } = {},
): WindowsShimCommand | null {
  if (!isSafeCmdShim(binary)) return null;
  const comSpec = env.comSpec?.trim() || defaultComSpec();
  return {
    file: comSpec,
    args: ['/d', '/s', '/c', quoteCmdInvocation(binary, args)],
    options: { windowsVerbatimArguments: true },
  };
}

/**
 * Map a failed CLI run to the sentence the user should see. Shared with the AI
 * Director so every surface explains the same failure the same way.
 */
export function cliFailureMessage(provider: ProviderConfig, error: unknown): string {
  const label = provider.label || provider.id;
  const command = provider.cli?.command?.trim() || 'the CLI command';
  const aiError = isAiError(error) ? error : null;
  const raw = error instanceof Error ? error.message : String(error);
  const kind: AiErrorKind =
    aiError?.kind ??
    (/ENOENT|cannot find|not recognized|command not found/i.test(raw) ? 'config' : 'server');

  switch (kind) {
    case 'aborted':
      return 'Cancelled.';
    case 'unsupported':
      return 'Local CLI bridges run on MittiMotion Desktop (Windows / Linux).';
    case 'config':
      return `${label} could not be started — check that "${command}" is installed and on your PATH (Settings → AI Providers).`;
    case 'auth':
      return `${label} refused the run — open a terminal and run "${command}" once to sign in, then try again.`;
    case 'network':
      return /did not answer in time|timed out/i.test(aiError?.message ?? raw)
        ? `${label} timed out after ${provider.cli?.timeoutSec ?? DEFAULT_TIMEOUT_SEC}s — raise the timeout in Settings or use a faster model.`
        : `${label} could not run the CLI process. ${truncate(aiError?.detail ?? raw, 160)}`;
    case 'invalid':
      return `${label} printed no parseable JSON — check the prompt mode and JSON extraction in Settings.`;
    case 'rate-limit':
      return `${label} is rate limited. Try again shortly.`;
    case 'server':
    default:
      return `${label} exited with an error. ${truncate(aiError?.detail ?? raw, 160)}`;
  }
}

/** A brace region whose opening `{` sits at `start` and closing `}` at `end`. */
interface BraceCandidate {
  start: number;
  end: number;
}

/** ` ```json … ``` ` (or a bare ` ``` ` fence) wrapped around the whole payload. */
const FENCED_BLOCK = /^\s*```[ \t]*(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```[ \t]*$/i;

/**
 * Find a JSON object in `text` and return the parsed value.
 *
 * Handles prose before/after the object (banners, "Thinking..." lines), a
 * surrounding markdown code fence, nested braces, braces inside strings and
 * escaped quotes. Returns null when there is no parseable object.
 *
 * Single iterative pass, zero recursion: every `{` is stacked and every `}`
 * records the region it closes. Candidates are then tried in opening-brace
 * order, so an object nested inside arbitrarily messy output is still found in
 * one linear scan — no O(N²) substring restarts and no stack growth.
 */
export function extractJsonObject(text: string): unknown | null {
  if (!text) return null;
  const fenced = FENCED_BLOCK.exec(text);
  // Prefer the fenced payload when the whole text is one code block.
  const source = fenced ? fenced[1] : text;

  const candidates: BraceCandidate[] = [];
  const openBraces: number[] = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      openBraces.push(i);
    } else if (char === '}') {
      const start = openBraces.pop();
      // Record on every pop, never only at depth 0, so an object stays
      // reachable after arbitrarily many unbalanced braces.
      if (start !== undefined) candidates.push({ start, end: i });
    }
  }

  // Earliest opening brace first, so an outer object beats its own children.
  candidates.sort((a, b) => (a.start === b.start ? b.end - a.end : a.start - b.start));

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(source.slice(candidate.start, candidate.end + 1));
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // Not valid on its own (e.g. a stray brace in a log line): try the next.
    }
  }
  return null;
}

/** Last few non-empty lines of a CLI's output — what the user needs to see. */
export function tailLines(text: string, maxLines = 6, maxChars = 500): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const tail = lines.slice(-maxLines).join('\n');
  return truncate(tail, maxChars);
}

/** Official verdicts that mean "the binary is not there", not "the model failed". */
const MISSING_BINARY = /ENOENT|is not recognized as an internal|command not found|cannot find the program|no such file or directory/i;

function failureError(provider: ProviderConfig, result: CliRunResult): AiError {
  const detail = tailLines(result.stderr) || tailLines(result.stdout) || 'no output';
  if (result.timedOut) {
    return new AiError(
      'network',
      `${provider.label} did not answer in time and was stopped. Raise the timeout in Settings, or use a faster model.`,
      { providerId: provider.id, detail },
    );
  }
  const exit = result.code === null ? 'no exit code' : `exit ${result.code}`;
  if (MISSING_BINARY.test(result.stderr)) {
    return new AiError(
      'config',
      `${provider.label} could not be started — is "${provider.cli?.command ?? 'the command'}" installed and on your PATH?`,
      { providerId: provider.id, detail },
    );
  }
  return new AiError('server', `${provider.label} failed (${exit}). ${detail}`, { providerId: provider.id, detail });
}

function requireCli() {
  const cli = getCliCapability();
  if (!cli) throw new AiError('unsupported', cliUnavailableReason());
  return cli;
}

/** Run one CLI invocation and return the answer text (never a fake success). */
export async function runCliPrompt(
  provider: ProviderConfig,
  prompt: string,
  signal?: AbortSignal,
  model?: string,
): Promise<{ text: string; result: CliRunResult }> {
  const cli = requireCli();
  const options = optionsFor(provider);
  if (signal?.aborted) throw new AiError('aborted', undefined, { providerId: provider.id });

  // `{model}` first, then `{prompt}`: both tokens are independent.
  const baseArgs = applyModelArgs(options.args, model);
  const args = options.promptMode === 'arg' ? applyPromptArgs(baseArgs, prompt) : baseArgs;
  let result: CliRunResult;
  try {
    result = await cli.runCli({
      command: options.command,
      args,
      // In stdin mode the prompt travels on a separate channel; passing an empty
      // prompt keeps it out of the command line entirely.
      promptMode: options.promptMode,
      prompt: options.promptMode === 'stdin' ? prompt : '',
      timeoutMs: options.timeoutSec * 1000,
      // The desktop bridge kills the child process tree when this aborts.
      signal,
    });
  } catch (error) {
    if (signal?.aborted || isAbortLike(error)) {
      throw new AiError('aborted', undefined, { providerId: provider.id });
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new AiError('server', `Could not run ${provider.label}: ${truncate(message, 300)}`, {
      providerId: provider.id,
      detail: message,
    });
  }

  if (!result.ok) throw failureError(provider, result);
  if (result.timedOut) throw failureError(provider, result);

  const raw = result.stdout ?? '';
  if (!raw.trim()) {
    const stderrTail = tailLines(result.stderr);
    throw new AiError(
      'invalid',
      stderrTail
        ? `${provider.label} returned nothing. Last output: ${stderrTail}`
        : `${provider.label} returned nothing on stdout.`,
      { providerId: provider.id, detail: stderrTail },
    );
  }

  if (!options.extractJson) return { text: raw, result };
  const parsed = extractJsonFromCliOutput(raw);
  if (parsed === null) {
    throw new AiError(
      'invalid',
      `${provider.label} did not return JSON. The raw output is shown below — check the prompt mode and whether the model needs a JSON instruction.`,
      { providerId: provider.id, detail: tailLines(raw) },
    );
  }
  return { text: JSON.stringify(parsed), result };
}

export function createCliAdapter(resolveProvider?: ProviderResolver): ProviderAdapter {
  const adapter: ProviderAdapter = {
    id: 'cli',

    async *chat(req: ChatRequest, _key: string): AsyncIterable<ChatChunk> {
      const provider = getProviderOrThrow(resolveProvider, req.providerId);
      const prompt = buildCliPrompt(req.messages, req.json === true);
      const { text } = await runCliPrompt(provider, prompt, req.signal, req.model);
      if (text) yield { type: 'text', text };
      yield { type: 'done' };
    },

    /**
     * A CLI has no `/models` endpoint. The configured model list is the truth,
     * and the user can type any id their CLI accepts.
     */
    async listModels(provider: ProviderConfig): Promise<ModelInfo[]> {
      return provider.models.map((model) => ({ ...model, capabilities: { ...model.capabilities } }));
    },

    /**
     * Prove the command exists by asking it for its version. This is the only
     * connectivity check that means anything for a local binary.
     */
    async testKey(provider: ProviderConfig): Promise<{ ok: boolean; detail: string; kind?: string }> {
      let cli;
      try {
        cli = requireCli();
      } catch (error) {
        const message = error instanceof AiError ? error.userMessage : 'CLI providers are unavailable here.';
        return { ok: false, kind: 'unsupported', detail: message };
      }
      const options = (() => {
        try {
          return optionsFor(provider);
        } catch (error) {
          const message = error instanceof AiError ? error.userMessage : 'No command configured.';
          return null;
        }
      })();
      if (!options) {
        return { ok: false, kind: 'config', detail: 'This provider has no command configured yet.' };
      }
      try {
        const result = await cli.pingCli(options.command, ['--version']);
        if (result.ok && result.stdout.trim()) {
          const first = tailLines(result.stdout, 1, 120);
          return { ok: true, detail: `Found ${options.command} — ${first}` };
        }
        const why = tailLines(result.stderr) || tailLines(result.stdout) || 'no version output';
        return {
          ok: false,
          kind: MISSING_BINARY.test(result.stderr) ? 'config' : 'server',
          detail: `"${options.command}" could not be run — ${why}`,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, kind: 'server', detail: `Could not run "${options.command}" — ${truncate(message, 240)}` };
      }
    },
  };

  return adapter;
}
