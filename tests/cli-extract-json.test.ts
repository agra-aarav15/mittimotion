/**
 * Contract tests for the CLI provider's JSON extraction and abort handling
 * (docs/WORK-DEEPSEEK.md Task 5/7).
 *
 * No real process is ever spawned: `src/ai/platform` is injected with a fake
 * `CliCapability`, exactly the pattern used by src/ai/__tests__/cli.test.ts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createCliAdapter, extractJsonObject, runCliPrompt } from '@/ai/providers/cli';
import { resetAiPlatformForTests, setAiPlatform, type AiPlatform } from '@/ai/platform';
import { AiError } from '@/ai/errors';
import type { CliCapability, CliRunRequest, CliRunResult } from '@/platform/types';
import type { ProviderConfig } from '@/ai/types';

const provider: ProviderConfig = {
  id: 'cli-claude',
  label: 'Claude Code CLI',
  adapter: 'cli',
  baseUrl: '',
  apiKeyRef: 'mittimotion.ai.apiKey.cli-claude',
  models: [{ id: 'claude-cli', label: 'Claude Code', capabilities: { json: true } }],
  taskRouting: { planner: 'claude-cli' },
  order: 0,
  enabled: true,
  cli: {
    command: 'claude',
    args: ['-p', '{prompt}'],
    promptMode: 'arg',
    extractJson: true,
    timeoutSec: 60,
  },
};

const resolver = (id: string) => (id === provider.id ? provider : undefined);

function okResult(overrides: Partial<CliRunResult> = {}): CliRunResult {
  return { ok: true, code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 12, ...overrides };
}

/**
 * Installs a fake platform whose CLI capability records every request. The
 * handler may return a result or throw, so abort mapping can be exercised.
 */
function installCli(handler: (request: CliRunRequest) => CliRunResult | Promise<CliRunResult>) {
  const calls: CliRunRequest[] = [];
  const cli: CliCapability = {
    canRunCli: true,
    runCli: async (request) => {
      calls.push(request);
      return handler(request);
    },
    pingCli: async () => okResult({ stdout: '1.0.0' }),
  };
  setAiPlatform({ cli } as unknown as AiPlatform);
  return { calls };
}

afterEach(() => {
  resetAiPlatformForTests();
});

describe('extractJsonObject', () => {
  it('finds an object after prose and ignores a trailing suffix', () => {
    const stdout = 'Welcome to Claude\nThinking...\n{"planVersion":1,"ops":[]}\ndone.';
    expect(extractJsonObject(stdout)).toEqual({ planVersion: 1, ops: [] });
  });

  it('unwraps a ```json fence', () => {
    const stdout = '```json\n{"summary":"ok","ops":[]}\n```';
    expect(extractJsonObject(stdout)).toEqual({ summary: 'ok', ops: [] });
  });

  it('unwraps a bare ``` fence', () => {
    const stdout = '```\n{"summary":"bare"}\n```';
    expect(extractJsonObject(stdout)).toEqual({ summary: 'bare' });
  });

  it('returns the outermost object when objects are nested', () => {
    const stdout = 'log line\n{"outer":{"inner":{"deep":1}},"b":2}';
    expect(extractJsonObject(stdout)).toEqual({ outer: { inner: { deep: 1 } }, b: 2 });
  });

  it('keeps the first complete object when two candidates appear', () => {
    expect(extractJsonObject('noise {"a":1} more {"b":2}')).toEqual({ a: 1 });
  });

  it('does not end the object early on escaped quotes or braces inside strings', () => {
    const stdout = '{"summary":"he said \\"hi\\" and used {curly} braces } too","ok":true}';
    expect(extractJsonObject(stdout)).toEqual({
      summary: 'he said "hi" and used {curly} braces } too',
      ok: true,
    });
  });

  it('handles a string whose value ends with an escaped backslash', () => {
    const stdout = '{"p":"a\\\\","n":1}';
    expect(extractJsonObject(stdout)).toEqual({ p: 'a\\', n: 1 });
  });

  it('returns null for empty, garbage and unclosed input', () => {
    expect(extractJsonObject('')).toBeNull();
    expect(extractJsonObject('no json here')).toBeNull();
    expect(extractJsonObject('{"unclosed": 1')).toBeNull();
    expect(extractJsonObject('{')).toBeNull();
    expect(extractJsonObject('[]')).toBeNull();
    expect(extractJsonObject('just { a stray brace }')).toBeNull();
  });

  it('recovers a valid object after a broken candidate', () => {
    expect(extractJsonObject('{$not json} then {"ok":true}')).toEqual({ ok: true });
  });

  it('parses 50,000 unbalanced braces plus a valid object without throwing', () => {
    const stdout = '{'.repeat(50_000) + '{"summary":"ok"}';
    expect(extractJsonObject(stdout)).toEqual({ summary: 'ok' });
  });

  it('stays linear: the 50,000-brace stress case finishes in under 100ms', () => {
    const stdout = '{'.repeat(50_000) + '{"summary":"ok"}';
    // Warm up once so the measurement is not dominated by first-call JIT/GC.
    expect(extractJsonObject(stdout)).toEqual({ summary: 'ok' });
    let best = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const started = performance.now();
      const parsed = extractJsonObject(stdout);
      best = Math.min(best, performance.now() - started);
      expect(parsed).toEqual({ summary: 'ok' });
    }
    // A quadratic rescan of 50k braces takes seconds; the best of 5 is a stable
    // upper bound that still fails loudly on O(N^2) or recursive implementations.
    expect(best).toBeLessThan(100);
  });

  it('stays linear: 100,000 unbalanced braces still return the object', () => {
    const stdout = '{'.repeat(100_000) + '{"summary":"ok"}';
    expect(extractJsonObject(stdout)).toEqual({ summary: 'ok' });
  });
});

describe('runCliPrompt signal forwarding', () => {
  it('passes the caller signal straight through to cli.runCli', async () => {
    const { calls } = installCli(() => okResult({ stdout: '{"summary":"ok"}' }));
    const controller = new AbortController();
    await runCliPrompt(provider, 'hi', controller.signal);
    expect(calls).toHaveLength(1);
    expect(calls[0].signal).toBe(controller.signal);
  });

  it('passes undefined when no signal is supplied', async () => {
    const { calls } = installCli(() => okResult({ stdout: '{"summary":"ok"}' }));
    await runCliPrompt(provider, 'hi');
    expect(calls[0].signal).toBeUndefined();
  });
});

describe('runCliPrompt abort handling', () => {
  it('refuses to start a run whose signal is already aborted', async () => {
    const { calls } = installCli(() => okResult({ stdout: '{"summary":"ok"}' }));
    const controller = new AbortController();
    controller.abort();
    const error = await runCliPrompt(provider, 'hi', controller.signal).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).kind).toBe('aborted');
    expect(calls).toHaveLength(0);
  });

  it('maps a runCli AbortError rejection to kind aborted', async () => {
    installCli(() => {
      throw new DOMException('CLI run aborted', 'AbortError');
    });
    await expect(runCliPrompt(provider, 'hi')).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('maps an aborted signal even when runCli rejects with a generic error', async () => {
    const controller = new AbortController();
    installCli(() => {
      controller.abort();
      throw new Error('spawn killed');
    });
    await expect(runCliPrompt(provider, 'hi', controller.signal)).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('still surfaces an honest server error for an unrelated failure', async () => {
    installCli(() => {
      throw new Error('spawn ENOENT');
    });
    await expect(runCliPrompt(provider, 'hi')).rejects.toMatchObject({ kind: 'server' });
  });
});

describe('createCliAdapter abort handling', () => {
  it('propagates an aborted chat as kind aborted', async () => {
    const { calls } = installCli(() => okResult({ stdout: '{"summary":"ok"}' }));
    const adapter = createCliAdapter(resolver);
    const controller = new AbortController();
    controller.abort();
    await expect(
      (async () => {
        for await (const _chunk of adapter.chat(
          { providerId: provider.id, model: 'claude-cli', messages: [{ role: 'user', content: 'hi' }], signal: controller.signal },
          '',
        )) {
          // consume
        }
      })(),
    ).rejects.toMatchObject({ kind: 'aborted' });
    expect(calls).toHaveLength(0);
  });

  it('forwards the chat signal to cli.runCli', async () => {
    const { calls } = installCli(() => okResult({ stdout: '{"summary":"ok"}' }));
    const adapter = createCliAdapter(resolver);
    const controller = new AbortController();
    for await (const _chunk of adapter.chat(
      { providerId: provider.id, model: 'claude-cli', messages: [{ role: 'user', content: 'hi' }], signal: controller.signal },
      '',
    )) {
      // consume
    }
    expect(calls[0].signal).toBe(controller.signal);
  });
});
