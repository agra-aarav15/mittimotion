/**
 * Pillar 2 — CLI providers end-to-end (DEEPSEEK_MASTER_PLAN.md §PILLAR 2).
 *
 * Covers the six root causes at the level where they are testable without a
 * desktop shell:
 *  - a blank `cli-custom` model hint still produces a routable model so
 *    `canPlan`/`aiReady` are true immediately;
 *  - `{model}` interpolation (and stripping the flag pair for the default model);
 *  - ANSI escape stripping before JSON extraction;
 *  - unkeyed cloud providers never shadow a configured CLI/local provider, and
 *    `requireVision` downgrades instead of throwing for a text-only provider;
 *  - Windows `.cmd` shim command construction.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createPlanner } from '../planner';
import { AiError } from '../errors';
import { createProviderConfig } from '../catalog';
import { AiProviderStore, createMemoryProviderStorage } from '../store';
import { loadAiReadiness } from '../react';
import { resetAiPlatformForTests, setAiPlatform } from '../platform';
import {
  applyModelArgs,
  buildWindowsShimCommand,
  cliFailureMessage,
  extractJsonFromCliOutput,
  isSafeCmdShim,
  quoteCmdArg,
  quoteCmdInvocation,
  runCliPrompt,
  stripAnsi,
} from '../providers/cli';
import { buildCliProviderOverrides, type CliFormValues } from '@/ui/screens/CliProviderForm';
import { createFakeAdapter, createFakePlatform, fakeStore, makeContext, makePlanJson, makeProvider } from './testUtils';
import type { AiPlatform } from '../platform';
import type { CliCapability, CliRunRequest, CliRunResult } from '../../platform/types';
import type { ProviderConfig } from '../types';

afterEach(() => {
  resetAiPlatformForTests();
});

function cliForm(overrides: Partial<CliFormValues> = {}): CliFormValues {
  return {
    presetId: 'cli-custom',
    label: 'My CLI',
    command: 'mycli',
    args: ['{prompt}'],
    promptMode: 'arg',
    extractJson: true,
    timeoutSec: 120,
    modelHint: '',
    ...overrides,
  };
}

function okResult(overrides: Partial<CliRunResult> = {}): CliRunResult {
  return { ok: true, code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 7, ...overrides };
}

/** Fake desktop bridge that records every CLI invocation. */
function installCli(handler: (request: CliRunRequest) => CliRunResult | Promise<CliRunResult>) {
  const calls: CliRunRequest[] = [];
  const cli: CliCapability = {
    canRunCli: true,
    runCli: async (request) => {
      calls.push(request);
      return handler(request);
    },
    pingCli: async () => okResult(),
  };
  setAiPlatform({ cli } as unknown as AiPlatform);
  return { calls };
}

describe('cli-custom routing defaults', () => {
  it('a blank model hint still routes as planner + fast and makes canPlan true', async () => {
    const overrides = buildCliProviderOverrides(cliForm({ command: 'mycli', args: ['--model', '{model}', '{prompt}'] }));

    expect(overrides.adapter).toBe('cli');
    expect(overrides.taskRouting).toMatchObject({ planner: 'cli-default', fast: 'cli-default' });

    const config = createProviderConfig('cli-custom', overrides);
    expect(config.models.map((model) => model.id)).toEqual(['cli-default']);
    expect(config.models[0].capabilities.json).toBe(true);

    // End to end: a fresh store with only this keyless CLI can plan.
    const fake = createFakePlatform();
    setAiPlatform(fake.platform);
    const store = new AiProviderStore([config], createMemoryProviderStorage());
    const readiness = await loadAiReadiness(store);
    expect(readiness.canPlan).toBe(true);
    expect(readiness.hasAnyKey).toBe(true);
    expect(readiness.plannerCandidates.map((candidate) => candidate.model.id)).toContain('cli-default');
  });

  it('a named model hint wires both routing slots and adds the model', () => {
    const overrides = buildCliProviderOverrides(
      cliForm({ presetId: 'cli-claude', command: 'claude', modelHint: 'sonnet' }),
    );
    expect(overrides.taskRouting).toMatchObject({ planner: 'sonnet', fast: 'sonnet' });
    expect(overrides.models?.map((model) => model.id)).toEqual(['sonnet']);
  });

  it('a blank hint on a known preset keeps that preset model and routing', () => {
    const overrides = buildCliProviderOverrides(
      cliForm({ presetId: 'cli-claude', command: 'claude', modelHint: '' }),
    );
    expect(overrides.taskRouting).toMatchObject({ planner: 'claude-cli', fast: 'claude-cli' });
    const config = createProviderConfig('cli-claude', overrides);
    expect(config.models[0].id).toBe('claude-cli');
    // The preset's own richer capabilities survive.
    expect(config.models[0].capabilities.context).toBe(200_000);
  });
});

describe('{model} interpolation and ANSI stripping', () => {
  it('substitutes a concrete model id', () => {
    expect(applyModelArgs(['-p', '{prompt}', '--model', '{model}'], 'sonnet')).toEqual([
      '-p',
      '{prompt}',
      '--model',
      'sonnet',
    ]);
    expect(applyModelArgs(['run', '{model}'], 'llama3.2')).toEqual(['run', 'llama3.2']);
  });

  it('strips the --model / -m pair for the default pseudo-model', () => {
    expect(applyModelArgs(['-p', '{prompt}', '--model', '{model}'], 'cli-default')).toEqual(['-p', '{prompt}']);
    expect(applyModelArgs(['-m', '{model}', '{prompt}'], 'default')).toEqual(['{prompt}']);
    expect(applyModelArgs(['run', '{model}'], undefined)).toEqual(['run']);
    // A concrete model keeps the flag pair intact.
    expect(applyModelArgs(['--model', '{model}', '{prompt}'], 'gpt-5')).toEqual([
      '--model',
      'gpt-5',
      '{prompt}',
    ]);
  });

  it('strips ANSI escapes before extracting JSON', () => {
    expect(stripAnsi('\u001b[32m{"ok":true}\u001b[0m')).toBe('{"ok":true}');
    const coloured = '\u001b[1;33mThinking...\u001b[0m\r\n\u001b[32m{"summary":"cut","ops":[]}\u001b[0m';
    expect(extractJsonFromCliOutput(coloured)).toEqual({ summary: 'cut', ops: [] });
  });

  it('sends the interpolated model and parses ANSI-wrapped stdout end to end', async () => {
    const { calls } = installCli(() =>
      okResult({ stdout: '\u001b[36m{"summary":"ans","ops":[]}\u001b[0m' }),
    );
    const provider = createProviderConfig('cli-custom', {
      id: 'cli-mine',
      label: 'Mine',
      cli: { command: 'mycli', args: ['{prompt}', '--model', '{model}'], promptMode: 'arg', extractJson: true, timeoutSec: 30 },
      models: [{ id: 'sonnet', label: 'Sonnet', capabilities: { json: true } }],
      taskRouting: { planner: 'sonnet' },
    });

    const parsed = await runCliPrompt(provider, 'Do it', undefined, 'sonnet');

    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([expect.stringContaining('Do it'), '--model', 'sonnet']);
    expect(parsed.text).toBe('{"summary":"ans","ops":[]}');

    await runCliPrompt(provider, 'Do it', undefined, 'cli-default');
    expect(calls[1].args).toEqual([expect.stringContaining('Do it')]);
  });
});

describe('unkeyed cloud providers never shadow a CLI or local provider', () => {
  it('prefers a configured CLI over an unkeyed cloud row with a lower order', async () => {
    const cloud = makeProvider({
      id: 'gemini',
      order: 0,
      adapter: 'gemini',
      modelIds: ['gemini-2.5-flash'],
      taskRouting: { planner: 'gemini-2.5-flash' },
    });
    const cliProvider = makeProvider({
      id: 'cli-mine',
      order: 5,
      adapter: 'cli',
      baseUrl: '',
      modelIds: ['cli-default'],
      taskRouting: { planner: 'cli-default' },
    });
    const cloudAdapter = createFakeAdapter('gemini', { responses: ['should never run'] });
    const cliAdapter = createFakeAdapter('cli', { responses: [makePlanJson()] });
    const planner = createPlanner({
      store: fakeStore([cloud, cliProvider]),
      getAdapter: (id) => (id === 'cli' ? cliAdapter : cloudAdapter),
      getKey: async (provider) => (provider.id === 'gemini' ? null : ''),
    });

    const result = await planner.plan(makeContext());

    expect(result.providerId).toBe('cli-mine');
    expect(cloudAdapter.calls).toHaveLength(0);
    expect(cliAdapter.calls).toHaveLength(1);
  });

  it('prefers a keyless local HTTP provider over an unkeyed cloud row', async () => {
    const cloud = makeProvider({
      id: 'openrouter',
      order: 0,
      modelIds: ['free-model'],
      taskRouting: { planner: 'free-model' },
    });
    const local = makeProvider({
      id: 'ollama-local',
      order: 3,
      adapter: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      modelIds: ['llama3.2'],
      taskRouting: { planner: 'llama3.2' },
    });
    const cloudAdapter = createFakeAdapter('openai-compatible', { responses: ['should never run'] });
    const localAdapter = createFakeAdapter('openai-compatible', { responses: [makePlanJson()] });
    const planner = createPlanner({
      store: fakeStore([cloud, local]),
      getAdapter: () => localAdapter,
      getKey: async (provider) => (provider.id === 'openrouter' ? null : ''),
    });

    const result = await planner.plan(makeContext());

    expect(result.providerId).toBe('ollama-local');
    expect(cloudAdapter.calls).toHaveLength(0);
  });
});

describe('requireVision degrades gracefully', () => {
  it('drops frames and warns instead of throwing for a text-only CLI provider', async () => {
    const cliProvider = makeProvider({
      id: 'cli-only',
      adapter: 'cli',
      baseUrl: '',
      modelIds: ['cli-default'],
      taskRouting: { planner: 'cli-default' },
    });
    cliProvider.models = [
      { ...cliProvider.models[0], capabilities: { json: true, vision: false, context: 32_000 } },
    ];
    const adapter = createFakeAdapter('cli', { responses: [makePlanJson()] });
    const planner = createPlanner({
      store: fakeStore([cliProvider]),
      getAdapter: () => adapter,
      getKey: async () => '',
    });

    const result = await planner.plan(
      makeContext({ frames: [{ time: 1, image: { mimeType: 'image/jpeg', data: 'AAAA' } }] }),
    );

    expect(result.plan.ops).toHaveLength(2);
    expect(result.warnings.join(' ')).toContain('vision-capable');
    expect(adapter.calls[0].request.messages[1].images).toBeUndefined();
  });
});

describe('Windows .cmd shim command construction (mirrors electron/main.mjs)', () => {
  it('wraps a .cmd shim in the command processor with the documented quoting', () => {
    const invocation = buildWindowsShimCommand(
      'C:\\Users\\me\\AppData\\Roaming\\npm\\aider.cmd',
      ['--message', 'hello world'],
      { comSpec: 'C:\\Windows\\System32\\cmd.exe' },
    );

    expect(invocation).not.toBeNull();
    expect(invocation?.file).toBe('C:\\Windows\\System32\\cmd.exe');
    // Exact argv contract shared with the desktop bridge.
    expect(invocation?.args).toEqual([
      '/d',
      '/s',
      '/c',
      '"C:\\Users\\me\\AppData\\Roaming\\npm\\aider.cmd --message "hello world""',
    ]);
    expect(invocation?.options).toEqual({ windowsVerbatimArguments: true });
  });

  it('quotes only the tokens that need it (libuv-style)', () => {
    expect(quoteCmdArg('plain')).toBe('plain');
    expect(quoteCmdArg('')).toBe('""');
    expect(quoteCmdArg('hello world')).toBe('"hello world"');
    expect(quoteCmdArg('say "hi"')).toBe('"say ""hi"""');
    expect(quoteCmdArg('a%b')).toBe('"a%b"');
    // The outer pair is what `cmd /s` strips; the program stays unquoted when it
    // has no whitespace (the documented `cmd /d /s /c ""prog" "arg""` shape).
    expect(quoteCmdInvocation('C:\\bin\\aider.cmd', ['--help'])).toBe('"C:\\bin\\aider.cmd --help"');
    expect(quoteCmdInvocation('C:\\Program Files\\x\\aider.cmd', ['-p', 'do it'])).toBe(
      '""C:\\Program Files\\x\\aider.cmd" -p "do it""',
    );
  });

  it('accepts a Program Files path and quotes the binary exactly like the bridge', () => {
    const invocation = buildWindowsShimCommand('C:\\Program Files (x86)\\aider.cmd', ['--version'], {
      comSpec: 'C:\\Windows\\System32\\cmd.exe',
    });
    expect(invocation).not.toBeNull();
    expect(invocation?.args).toEqual([
      '/d',
      '/s',
      '/c',
      '""C:\\Program Files (x86)\\aider.cmd" --version"',
    ]);
    expect(invocation?.options).toEqual({ windowsVerbatimArguments: true });
  });

  it('refuses anything that is not a safe absolute .cmd/.bat path', () => {
    expect(buildWindowsShimCommand('C:\\evil & calc.cmd', [])).toBeNull();
    expect(buildWindowsShimCommand('a&b.cmd', [])).toBeNull();
    expect(buildWindowsShimCommand('a%TEMP%b.cmd', [])).toBeNull();
    expect(buildWindowsShimCommand('C:\\bin\\a%b.cmd', [])).toBeNull();
    expect(buildWindowsShimCommand('bin\\relative.cmd', [])).toBeNull();
    expect(buildWindowsShimCommand('C:\\bin\\tool.md', [])).toBeNull();
    // .exe / .com are spawned directly by the bridge, never through cmd.exe.
    expect(buildWindowsShimCommand('C:\\bin\\ollama.exe', ['run'])).toBeNull();
    expect(buildWindowsShimCommand('C:\\bin\\node.exe', ['-v'])).toBeNull();

    expect(isSafeCmdShim('C:\\bin\\aider.cmd')).toBe(true);
    expect(isSafeCmdShim('C:\\Program Files (x86)\\bin\\aider.bat')).toBe(true);
    expect(isSafeCmdShim('C:\\bin\\aider.cmd"')).toBe(false);
  });
});

describe('cliFailureMessage maps kinds to actionable sentences', () => {
  const provider: ProviderConfig = createProviderConfig('cli-claude', {
    cli: { command: 'claude', args: ['-p', '{prompt}'], promptMode: 'arg', extractJson: true, timeoutSec: 90 },
  });

  it('explains each failure kind in the user’s terms', () => {
    expect(cliFailureMessage(provider, new AiError('config', 'nope'))).toContain('is installed and on your PATH');
    expect(cliFailureMessage(provider, new AiError('network', 'claude did not answer in time'))).toContain(
      'timed out after 90s',
    );
    expect(cliFailureMessage(provider, new AiError('unsupported', 'no bridge'))).toContain('MittiMotion Desktop');
    expect(cliFailureMessage(provider, new AiError('auth', 'nope'))).toContain('sign in');
    expect(cliFailureMessage(provider, new AiError('invalid', 'nope'))).toContain('no parseable JSON');
    expect(cliFailureMessage(provider, new AiError('aborted'))).toBe('Cancelled.');
  });
});
