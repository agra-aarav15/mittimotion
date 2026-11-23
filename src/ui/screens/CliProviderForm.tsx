/**
 * "Add a CLI provider" form.
 *
 * Some AI tools are only distributed as a command-line binary (`claude`,
 * `gemini`, `codex`, `ollama`, `llm`, `aichat`, …). This form turns one into a
 * first-class provider: pick a preset, confirm the command, prove it exists with
 * Ping, then save it so the planner and AutoCut can route through it.
 *
 * Honesty rules:
 *  - Ping shows the real version string on success and the real stderr tail on
 *    failure. It never invents a success.
 *  - In the browser there is no way to spawn a process, so the whole form
 *    renders disabled behind one calm sentence plus the exact reason.
 */
import { useEffect, useMemo, useState } from 'react';
import { Button, Field, SelectInput, Tag, TextInput, Toggle } from '@/ui/primitives';
import { getCliPresets, isCliPreset, type ProviderPreset } from '@/ai/catalog';
import { cliUnavailableReason, getCliCapability } from '@/ai/platform';
import type { CliProviderOptions } from '@/ai/types';
import { providerService } from '@/ai/react';
import type { ProviderConfig } from '@/ai/types';
import './CliProviderForm.css';

export interface CliProviderFormProps {
  /** called after the provider is saved so the parent can refresh its list */
  onSaved: (config: ProviderConfig) => void;
  /** called when the user backs out */
  onCancel: () => void;
}

type PingState =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'ok'; detail: string }
  | { status: 'error'; detail: string };

const DEFAULTS: CliProviderOptions = {
  command: 'claude',
  args: ['-p', '{prompt}'],
  promptMode: 'arg',
  extractJson: true,
  timeoutSec: 120,
};

/** Two-way conversion between the args array and the one-textarea UI. */
function argsToText(args: string[]): string {
  return args.join('\n');
}

function textToArgs(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Everything the form collects, before it becomes a ProviderConfig. */
export interface CliFormValues {
  presetId: string;
  label: string;
  command: string;
  args: string[];
  promptMode: CliProviderOptions['promptMode'];
  extractJson: boolean;
  timeoutSec: number;
  modelHint: string;
}

/**
 * Turn the form's values into provider overrides (pure, so it stays testable).
 *
 * A blank model hint still produces one routable model id — `cli-default` for a
 * blank custom command — and `taskRouting` always names it as planner + fast
 * helper, so `canPlan`/`aiReady` become true the moment the provider is saved.
 */
export function buildCliProviderOverrides(
  values: CliFormValues,
  presets: ProviderPreset[] = getCliPresets(),
): Partial<ProviderConfig> {
  const presetForSave = isCliPreset(values.presetId) ? values.presetId : 'cli-custom';
  const preset = presets.find((entry) => entry.id === presetForSave);
  const hint = values.modelHint.trim();
  const presetModel = preset?.defaultModels[0];
  const modelId = hint || presetModel?.id || 'cli-default';
  const keepPresetModel = hint.length === 0 && presetModel?.id === modelId;
  return {
    label: values.label.trim() || values.command.trim(),
    adapter: 'cli',
    cli: {
      command: values.command.trim(),
      args: values.args,
      promptMode: values.promptMode,
      extractJson: values.extractJson,
      timeoutSec: values.timeoutSec,
    },
    models: keepPresetModel
      ? undefined
      : [
          {
            id: modelId,
            label: hint || 'Default CLI Model',
            capabilities: { json: true, vision: false, context: 128_000 },
          },
        ],
    // Every CLI provider is routable immediately.
    taskRouting: {
      ...(preset?.defaultTaskRouting ?? {}),
      planner: modelId,
      fast: modelId,
    },
  };
}

export default function CliProviderForm({ onSaved, onCancel }: CliProviderFormProps) {
  const cliPresets = useMemo(() => getCliPresets(), []);
  const capability = getCliCapability();
  const canRun = capability !== null;
  const reason = cliUnavailableReason();

  const [presetId, setPresetId] = useState<string>('cli-custom');
  const [label, setLabel] = useState('Local CLI');
  const [command, setCommand] = useState(DEFAULTS.command);
  const [argsText, setArgsText] = useState(argsToText(DEFAULTS.args));
  const [promptMode, setPromptMode] = useState<CliProviderOptions['promptMode']>(DEFAULTS.promptMode);
  const [extractJson, setExtractJson] = useState(DEFAULTS.extractJson);
  const [timeoutSec, setTimeoutSec] = useState(String(DEFAULTS.timeoutSec));
  const [modelHint, setModelHint] = useState('');
  const [ping, setPing] = useState<PingState>({ status: 'idle' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  /** Selecting a preset fills the command/args fields with its real defaults. */
  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = cliPresets.find((entry) => entry.id === id);
    if (!preset) return;
    setLabel(preset.label);
    if (preset.cli) {
      setCommand(preset.cli.command);
      setArgsText(argsToText(preset.cli.args));
      setPromptMode(preset.cli.promptMode);
      setExtractJson(preset.cli.extractJson);
      setTimeoutSec(String(preset.cli.timeoutSec));
    }
    setModelHint(preset.defaultModels[0]?.id ?? '');
    setPing({ status: 'idle' });
  };

  useEffect(() => {
    applyPreset('cli-custom');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const parsedTimeout = Number.parseInt(timeoutSec, 10);
  const timeoutValid = Number.isFinite(parsedTimeout) && parsedTimeout >= 5 && parsedTimeout <= 600;
  const args = textToArgs(argsText);
  const usesPlaceholder = args.some((arg) => arg.includes('{prompt}'));
  const commandValid = command.trim().length > 0;

  const runPing = async () => {
    if (!capability) return;
    if (!commandValid) {
      setPing({ status: 'error', detail: 'Add a command first.' });
      return;
    }
    setPing({ status: 'pending' });
    try {
      const result = await capability.pingCli(command.trim(), ['--version']);
      const out = (result.stdout || result.stderr || '').trim();
      if (result.ok && out) {
        setPing({ status: 'ok', detail: out.split(/\r?\n/).filter(Boolean).slice(-1)[0].slice(0, 160) });
        return;
      }
      const why = out.split(/\r?\n/).filter(Boolean).slice(-3).join(' · ') || 'no output';
      setPing({
        status: 'error',
        detail: result.timedOut
          ? `"${command.trim()}" did not answer. Is it waiting for input?`
          : `"${command.trim()}" could not be run — ${why}`,
      });
    } catch (error) {
      setPing({ status: 'error', detail: error instanceof Error ? error.message : String(error) });
    }
  };

  const save = async () => {
    setFormError(null);
    if (!commandValid) {
      setFormError('A command is required.');
      return;
    }
    if (!timeoutValid) {
      setFormError('Timeout must be between 5 and 600 seconds.');
      return;
    }
    if (promptMode === 'stdin' && usesPlaceholder) {
      setFormError('Arguments contain {prompt}, but the prompt is sent on stdin. Remove the token or switch to an argument.');
      return;
    }
    if (promptMode === 'arg' && !usesPlaceholder) {
      setFormError('Add {prompt} somewhere in the arguments so the CLI receives the instruction.');
      return;
    }
    setSaving(true);
    try {
      const presetForSave = isCliPreset(presetId) ? presetId : 'cli-custom';
      const overrides = buildCliProviderOverrides(
        {
          presetId: presetForSave,
          label,
          command,
          args,
          promptMode,
          extractJson,
          timeoutSec: parsedTimeout,
          modelHint,
        },
        cliPresets,
      );
      const config = await providerService.addProvider(presetForSave, overrides);
      onSaved(config);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save this provider.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="cliprov" aria-label="Add a CLI provider" data-can-run={canRun ? 'yes' : 'no'}>
      <header className="cliprov__head">
        <div>
          <h2 className="cliprov__title">Add a CLI provider</h2>
          <p className="cliprov__sub">
            Use an AI tool you already have installed. MittiMotion runs the command directly — no API key, no
            per-token bill, and nothing leaves your machine except what the CLI itself sends.
          </p>
        </div>
        <Tag tone={canRun ? 'success' : 'warning'}>{canRun ? 'desktop available' : 'desktop only'}</Tag>
      </header>

      {!canRun ? (
        <div className="cliprov__blocked" role="status">
          <p className="cliprov__blocked-title">CLI providers need the desktop app</p>
          <p className="cliprov__blocked-body">
            Local CLI bridges run on MittiMotion Desktop (Windows / Linux). Use API-key or HTTP providers on
            Android/Web.
          </p>
          <p className="cliprov__blocked-note">{reason}</p>
          <p className="cliprov__blocked-note">
            Everything else on this page still works in the browser. Install the desktop build to run local commands.
          </p>
        </div>
      ) : null}

      <fieldset className="cliprov__fields" disabled={!canRun}>
        <div className="cliprov__row">
          <Field label="Preset" htmlFor="cliprov-preset" hint="Starting point. Every field stays editable.">
            <SelectInput
              id="cliprov-preset"
              value={presetId}
              onChange={(event) => applyPreset(event.target.value)}
            >
              {cliPresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Display name" htmlFor="cliprov-label" hint="What this provider is called in routing.">
            <TextInput
              id="cliprov-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="Claude Code CLI"
            />
          </Field>
        </div>

        <div className="cliprov__row">
          <Field
            label="Command"
            htmlFor="cliprov-command"
            hint="The executable only, e.g. claude. It must be on your PATH."
            error={canRun && command.trim() === '' ? 'A command is required.' : undefined}
          >
            <TextInput
              id="cliprov-command"
              className="t-mono"
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              placeholder="claude"
              spellCheck={false}
              autoComplete="off"
            />
          </Field>
          <Field
            label="Timeout (seconds)"
            htmlFor="cliprov-timeout"
            hint="Long jobs are stopped at this limit. Maximum 600."
            error={canRun && !timeoutValid ? 'Use a number between 5 and 600.' : undefined}
          >
            <TextInput
              id="cliprov-timeout"
              type="number"
              min={5}
              max={600}
              value={timeoutSec}
              onChange={(event) => setTimeoutSec(event.target.value)}
            />
          </Field>
        </div>

        <Field
          label="Arguments"
          htmlFor="cliprov-args"
          hint="One argument per line. Use the token {prompt} where the instruction should go."
        >
          <textarea
            id="cliprov-args"
            className="mm-textarea t-mono cliprov__args"
            value={argsText}
            onChange={(event) => setArgsText(event.target.value)}
            spellCheck={false}
            rows={3}
            placeholder={'-p\n{prompt}'}
          />
        </Field>

        <div className="cliprov__row">
          <Field label="How the prompt is delivered">
            <div className="cliprov__radios" role="radiogroup" aria-label="Prompt delivery mode">
              <label className={`cliprov__radio ${promptMode === 'arg' ? 'is-on' : ''}`}>
                <input
                  type="radio"
                  name="cliprov-promptmode"
                  value="arg"
                  checked={promptMode === 'arg'}
                  onChange={() => setPromptMode('arg')}
                />
                <span>
                  <strong>In the arguments</strong>
                  <em>the {`{prompt}`} token is replaced</em>
                </span>
              </label>
              <label className={`cliprov__radio ${promptMode === 'stdin' ? 'is-on' : ''}`}>
                <input
                  type="radio"
                  name="cliprov-promptmode"
                  value="stdin"
                  checked={promptMode === 'stdin'}
                  onChange={() => setPromptMode('stdin')}
                />
                <span>
                  <strong>On standard input</strong>
                  <em>the prompt is piped to the process</em>
                </span>
              </label>
            </div>
          </Field>
          <Field
            label="Model hint"
            htmlFor="cliprov-model"
            optional
            hint="Routed as planner + fast helpers. Blank uses cli-default; the CLI then keeps its own configured model."
          >
            <TextInput
              id="cliprov-model"
              className="t-mono"
              value={modelHint}
              onChange={(event) => setModelHint(event.target.value)}
              placeholder="claude-cli"
            />
          </Field>
        </div>

        <div className="cliprov__toggles">
          <Toggle
            checked={extractJson}
            onChange={setExtractJson}
            label="Extract JSON from the output"
            description="Most CLIs print banners before the answer. Turn this on so the planner gets clean JSON."
          />
        </div>

        <div className="cliprov__test">
          <Button variant="secondary" size="sm" onClick={() => void runPing()} disabled={ping.status === 'pending'}>
            {ping.status === 'pending' ? 'Pinging…' : 'Ping command'}
          </Button>
          {ping.status === 'ok' ? (
            <p className="cliprov__test-ok">
              <Tag tone="success">found</Tag> <span className="t-mono">{ping.detail}</span>
            </p>
          ) : null}
          {ping.status === 'error' ? (
            <p className="cliprov__test-bad t-mono" role="alert">
              {ping.detail}
            </p>
          ) : null}
          {ping.status === 'idle' ? (
            <p className="cliprov__test-idle">Ping runs the command with --version. Nothing is sent to a model.</p>
          ) : null}
        </div>

        {formError ? (
          <p className="cliprov__error" role="alert">
            {formError}
          </p>
        ) : null}

        <div className="cliprov__foot">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={() => void save()} disabled={!canRun || saving}>
            {saving ? 'Saving…' : 'Save CLI provider'}
          </Button>
        </div>
      </fieldset>
    </section>
  );
}