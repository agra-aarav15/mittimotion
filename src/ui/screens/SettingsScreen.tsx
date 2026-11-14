/**
 * Settings screen and its shared panel.
 *
 * `SettingsPanel` is the real AI-provider configuration surface — 1-click free
 * models, curated presets (Gemini, OpenRouter, Groq, Cerebras, DeepSeek, OpenAI,
 * Anthropic, Together, Fireworks, Mistral, Ollama, LM Studio), any OpenAI-compatible
 * endpoint, and the desktop CLI provider form — plus editor preferences. It is
 * rendered BOTH by the standalone `SettingsScreen` (kept for legacy routes) and by
 * the in-editor `SettingsModal`, so both surfaces stay identical.
 *
 * Keys are stored via the platform secret bridge (never in project files, never
 * logged); the UI shows only a masked hint.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScreenChrome } from '@/ui/shell/ScreenChrome';
import {
  Button,
  Field,
  IconButton,
  Select,
  Tag,
  TextInput,
  Toggle,
  Tooltip,
  useToast,
} from '@/ui/primitives';
import { IconArrowLeft, IconPlus, IconRefresh, IconTerminal, IconTrash } from '@/ui/icons';
import { providerService, loadProviderViews, type ProviderView } from '@/ai/react';
import { listFreeModels, PROVIDER_PRESETS, type FreeModelEntry, type RoutingTask } from '@/ai/catalog';
import { readPreference, writePreference } from '@/ai/platform';
import type { KeyTestResult } from '@/ai/keys';
import { EXPORT_PRESETS } from '@/media/types';
import CliProviderForm from './CliProviderForm';
import './screens.css';
import './settingsScreen.css';

const TASKS: Array<{ key: keyof import('@/ai/types').TaskRouting; label: string }> = [
  { key: 'planner', label: 'Planner (edit plans)' },
  { key: 'vision', label: 'Vision (frames)' },
  { key: 'fast', label: 'Fast helpers' },
  { key: 'transcription', label: 'Transcription' },
  { key: 'image', label: 'Image generation' },
  { key: 'videoGen', label: 'Video generation' },
];

// ---------------------------------------------------------------------------
// Real editor preferences (persisted through the platform preference bridge).
// `ExportPanel` reads these so the choice made here actually changes the export
// surface on both web and desktop — no decorative toggles.
// ---------------------------------------------------------------------------

export const EDITOR_PREF_KEYS = {
  exportPresetId: 'editor.exportPresetId',
  exportVerification: 'editor.exportVerification',
} as const;

export interface EditorPreferences {
  /** Preset id applied when the export surface opens; null keeps the panel's default. */
  exportPresetId: string | null;
  /** Show the probed file verification line after an export. */
  exportVerification: boolean;
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  exportPresetId: null,
  exportVerification: true,
};

/** Reads the editor preferences; missing values fall back to the documented defaults. */
export async function readEditorPreferences(): Promise<EditorPreferences> {
  const [presetId, verification] = await Promise.all([
    readPreference(EDITOR_PREF_KEYS.exportPresetId),
    readPreference(EDITOR_PREF_KEYS.exportVerification),
  ]);
  return {
    exportPresetId: typeof presetId === 'string' && presetId.length > 0 ? presetId : null,
    exportVerification: verification !== '0',
  };
}

async function writeEditorPreferences(preferences: EditorPreferences): Promise<void> {
  await Promise.all([
    writePreference(EDITOR_PREF_KEYS.exportPresetId, preferences.exportPresetId ?? ''),
    writePreference(EDITOR_PREF_KEYS.exportVerification, preferences.exportVerification ? '1' : '0'),
  ]);
}

export interface SettingsScreenProps {
  onBackToEditor?: () => void;
  onOpenLibrary?: () => void;
  onCommandPalette?: () => void;
  platformLabel?: string;
}

export interface SettingsPanelProps {
  /** `screen` matches the standalone page; `dialog` fits the in-editor modal. */
  layout?: 'screen' | 'dialog';
  /** Fired after any change that can affect AI readiness or editor preferences. */
  onChanged?: () => void;
}

/**
 * The one settings surface. Shared verbatim by the standalone screen and the
 * in-editor modal so provider configuration cannot drift between them.
 */
export function SettingsPanel({ layout = 'screen', onChanged }: SettingsPanelProps) {
  const { toast } = useToast();
  const [views, setViews] = useState<ProviderView[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [showCli, setShowCli] = useState(false);
  const [draftKey, setDraftKey] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState<Record<string, KeyTestResult | 'busy'>>({});
  const [preferences, setPreferences] = useState<EditorPreferences>(DEFAULT_EDITOR_PREFERENCES);
  const freeModels = useMemo(() => listFreeModels(), []);

  const refresh = useCallback(async () => {
    await providerService.ready();
    setViews(await loadProviderViews());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    void readEditorPreferences().then((loaded) => {
      if (!cancelled) setPreferences(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const updated = useCallback(() => {
    onChanged?.();
  }, [onChanged]);

  const add = async (presetId: string) => {
    const config = await providerService.addProvider(presetId);
    setShowAdd(false);
    await refresh();
    updated();
    toast({ message: `${config.label} added. Add a key to activate it.`, tone: 'success' });
  };

  const saveKey = async (id: string) => {
    const value = (draftKey[id] ?? '').trim();
    if (!value) return;
    const res = await providerService.setKey(id, value);
    setDraftKey((d) => ({ ...d, [id]: '' }));
    await refresh();
    updated();
    toast(
      res.ok
        ? { message: `Key saved (${res.masked}).`, tone: 'success' }
        : { message: res.message ?? 'Could not save the key.', tone: 'danger' },
    );
  };

  const clearKey = async (id: string) => {
    await providerService.clearKey(id);
    await refresh();
    updated();
    toast('Key removed.');
  };

  const test = async (id: string) => {
    setTesting((t) => ({ ...t, [id]: 'busy' }));
    try {
      const res = await providerService.testKey(id);
      setTesting((t) => ({ ...t, [id]: res }));
      toast(
        res.ok
          ? { message: `Connection OK — ${res.detail}`, tone: 'success' }
          : { message: `Test failed: ${res.detail}`, tone: 'danger' },
      );
    } finally {
      setTesting((t) => {
        const next = { ...t };
        delete next[id];
        return next;
      });
    }
  };

  const setDefaultPreset = (presetId: string) => {
    const next: EditorPreferences = { ...preferences, exportPresetId: presetId || null };
    setPreferences(next);
    void writeEditorPreferences(next).then(updated);
  };

  const setExportVerification = (enabled: boolean) => {
    const next: EditorPreferences = { ...preferences, exportVerification: enabled };
    setPreferences(next);
    void writeEditorPreferences(next).then(updated);
  };

  const storage = views[0]?.storage;

  /** Free models grouped by provider so one button can add that provider. */
  const freeModelGroups = useMemo(() => {
    const groups = new Map<string, { presetId: string; providerLabel: string; note: string; models: FreeModelEntry['model'][] }>();
    for (const entry of freeModels) {
      const existing = groups.get(entry.providerPresetId);
      if (existing) {
        existing.models.push(entry.model);
        continue;
      }
      groups.set(entry.providerPresetId, {
        presetId: entry.providerPresetId,
        providerLabel: entry.providerLabel,
        note: entry.note,
        models: [entry.model],
      });
    }
    return [...groups.values()];
  }, [freeModels]);

  return (
    <div className={`settpanel settpanel--${layout}`}>
      <div className="settpanel__toolbar">
        <Button
          variant="secondary"
          size="sm"
          iconLeft={<IconTerminal size={14} />}
          onClick={() => {
            setShowCli((v) => !v);
            setShowAdd(false);
          }}
        >
          Add CLI provider
        </Button>
        <Button
          variant="primary"
          size="sm"
          iconLeft={<IconPlus size={14} />}
          onClick={() => {
            setShowAdd((v) => !v);
            setShowCli(false);
          }}
        >
          Add provider
        </Button>
      </div>

      {storage && !storage.secure ? (
        <div className="settnote">
          <Tag tone="warning">insecure storage</Tag>
          <span>{storage.warning ?? 'Keys fall back to browser storage on this platform.'}</span>
        </div>
      ) : null}

      {showCli ? (
        <CliProviderForm
          onCancel={() => setShowCli(false)}
          onSaved={(config) => {
            setShowCli(false);
            void refresh().then(updated);
            toast({ message: `${config.label} added as a CLI provider.`, tone: 'success' });
          }}
        />
      ) : null}

      {showAdd ? (
        <section className="settadd" aria-label="Add a provider">
          <h2 className="settcard__title">Choose a provider</h2>
          <div className="settadd__grid">
            {PROVIDER_PRESETS.filter((preset) => preset.adapter !== 'cli').map((preset) => (
              <button key={preset.id} type="button" className="settadd__item" onClick={() => void add(preset.id)}>
                <span className="settadd__label">{preset.label}</span>
                <span className="settadd__note t-mono">
                  {preset.local ? 'local · no key' : preset.freeTier ?? (preset.requiresKey ? 'API key required' : 'no key')}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <div className="settl_list">
        {views.length === 0 ? (
          <p className="t-meta">No providers yet. Add one — Gemini's free tier is the fastest start.</p>
        ) : null}

        {views.map((view, index) => (
          <section className="settcard" key={view.config.id} aria-label={`${view.config.label} settings`}>
            <div className="settcard__head">
              <div className="settcard__titles">
                <h2 className="settcard__name">{view.config.label}</h2>
                <p className="settcard__meta t-mono">
                  {view.config.adapter} · order {index + 1}
                  {view.needsKey
                    ? view.hasKey
                      ? ` · key ${view.keyHint}`
                      : ' · no key'
                    : view.config.adapter === 'cli'
                      ? ' · signed-in CLI · no key needed'
                      : view.isLocal
                        ? ' · local runtime · no key needed'
                        : ' · no key needed'}
                </p>
              </div>
              <div className="settcard__flags">
                {view.preset?.freeTier ? <Tag tone="outline">free tier</Tag> : null}
                <Toggle
                  checked={view.enabled}
                  onChange={(v) => {
                    void providerService
                      .setEnabled(view.config.id, v)
                      .then(refresh)
                      .then(updated);
                  }}
                  label="Enabled"
                  description="Included in failover"
                />
              </div>
            </div>

            <div className="settcard__grid">
              <Field label="Base URL" hint="OpenAI-compatible endpoints work with a custom URL.">
                <TextInput
                  value={view.config.baseUrl}
                  aria-label={`${view.config.label} base URL`}
                  onChange={(e) => {
                    void providerService
                      .saveProvider({ ...view.config, baseUrl: e.target.value.trim() })
                      .then(refresh)
                      .then(updated);
                  }}
                />
              </Field>

              <div className="settcard__key">
                {view.needsKey ? (
                  <Field label="API key" hint="Stored in the OS keychain.">
                    <div className="settkey__row">
                      <TextInput
                        type="password"
                        value={draftKey[view.config.id] ?? ''}
                        placeholder={view.hasKey ? 'replace stored key' : 'paste key'}
                        aria-label={`${view.config.label} API key`}
                        onChange={(e) => setDraftKey((d) => ({ ...d, [view.config.id]: e.target.value }))}
                      />
                      <Button size="sm" variant="secondary" onClick={() => void saveKey(view.config.id)} disabled={!view.config.apiKeyRef}>
                        Save
                      </Button>
                      <Tooltip label="Test connection" side="bottom">
                        <IconButton
                          label="Test connection"
                          size="sm"
                          icon={<IconRefresh size={14} />}
                          disabled={testing[view.config.id] === 'busy'}
                          onClick={() => void test(view.config.id)}
                        />
                      </Tooltip>
                      {view.hasKey ? (
                        <Button size="sm" variant="ghost" className="is-danger" onClick={() => void clearKey(view.config.id)}>
                          Clear
                        </Button>
                      ) : null}
                    </div>
                  </Field>
                ) : (
                  <Field
                    label="Connection"
                    hint={
                      view.config.adapter === 'cli'
                        ? 'No key needed — the CLI uses the account it is already signed in to.'
                        : view.isLocal
                          ? 'No key needed — this runtime runs on your machine.'
                          : 'No key needed — this endpoint runs without one.'
                    }
                  >
                    <div className="settkey__row">
                      <Tooltip label="Test connection" side="bottom">
                        <IconButton
                          label="Test connection"
                          size="sm"
                          icon={<IconRefresh size={14} />}
                          disabled={testing[view.config.id] === 'busy'}
                          onClick={() => void test(view.config.id)}
                        />
                      </Tooltip>
                    </div>
                  </Field>
                )}
                {testing[view.config.id] === 'busy' ? (
                  <p className="setttest">Testing...</p>
                ) : testing[view.config.id] ? (
                  <p className={`setttest ${(testing[view.config.id] as KeyTestResult).ok ? 'is-ok' : 'is-bad'}`}>
                    {(testing[view.config.id] as KeyTestResult).ok ? 'OK' : 'Failed'}:{' '}
                    {(testing[view.config.id] as KeyTestResult).detail}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="settrouting">
              <p className="t-eyebrow">Task routing</p>
              <div className="settrouting__grid">
                {TASKS.map((task) => (
                  <Field key={task.key} label={task.label}>
                    <Select
                      ariaLabel={`${view.config.label} ${task.label}`}
                      value={view.config.taskRouting[task.key] ?? ''}
                      onChange={(value) => {
                        void providerService
                          .setTaskRouting(view.config.id, task.key, value || undefined)
                          .then(refresh)
                          .then(updated);
                      }}
                      options={[
                        { value: '', label: 'Not routed here' },
                        ...view.config.models.map((m) => ({
                          value: m.id,
                          label: m.free ? `${m.label} · free` : m.label,
                        })),
                      ]}
                    />
                  </Field>
                ))}
              </div>
            </div>

            <div className="settcard__foot">
              <Button
                size="sm"
                variant="ghost"
                disabled={index === 0}
                onClick={() =>
                  void providerService
                    .move(view.config.id, -1)
                    .then(refresh)
                    .then(updated)
                }
              >
                Move up
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={index === views.length - 1}
                onClick={() =>
                  void providerService
                    .move(view.config.id, 1)
                    .then(refresh)
                    .then(updated)
                }
              >
                Move down
              </Button>
              <span className="u-spacer" />
              <Button
                size="sm"
                variant="ghost"
                className="is-danger"
                iconLeft={<IconTrash size={13} />}
                onClick={() =>
                  void providerService
                    .removeProvider(view.config.id)
                    .then(refresh)
                    .then(updated)
                }
              >
                Remove
              </Button>
            </div>
          </section>
        ))}
      </div>

      <section className="settcard" aria-label="Free models">
        <h2 className="settcard__title">Free models</h2>
        <p className="t-meta settfree__intro">
          One click adds the provider. Local and CLI providers need no key; hosted free tiers may ask for one.
        </p>
        <ul className="settfree">
          {freeModelGroups.map((group) => {
            const alreadyAdded = views.some(
              (view) => view.config.id === group.presetId || view.preset?.id === group.presetId,
            );
            return (
              <li className="settfree__row" key={group.presetId}>
                <span className="settfree__provider">{group.providerLabel}</span>
                <span className="settfree__model">{group.models.map((model) => model.label).join(' · ')}</span>
                <span className="settfree__note t-mono">{group.note}</span>
                <Button
                  size="sm"
                  variant={alreadyAdded ? 'ghost' : 'secondary'}
                  disabled={alreadyAdded}
                  onClick={() => void add(group.presetId)}
                  aria-label={`Add ${group.providerLabel} as a free-model provider`}
                >
                  {alreadyAdded ? 'Added' : 'Add'}
                </Button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="settcard settprefs" aria-label="Editor preferences">
        <h2 className="settcard__title">Editor preferences</h2>
        <div className="settprefs__grid">
          <Field label="Default export preset" hint="Used when the export panel opens.">
            <Select
              ariaLabel="Default export preset"
              value={preferences.exportPresetId ?? ''}
              onChange={setDefaultPreset}
              options={[
                { value: '', label: `Panel default (${EXPORT_PRESETS[0].label})` },
                ...EXPORT_PRESETS.map((preset) => ({ value: preset.id, label: preset.label })),
              ]}
            />
          </Field>
          <Toggle
            checked={preferences.exportVerification}
            onChange={setExportVerification}
            label="Show file verification"
            description="Prints the probed codec, size and duration after an export."
          />
        </div>
        <p className="t-meta settprefs__note">
          Timeline snapping and zoom stay with the timeline controls; these two choices follow you across projects.
        </p>
      </section>
    </div>
  );
}

export default function SettingsScreen({
  onBackToEditor,
  onOpenLibrary,
  onCommandPalette,
  platformLabel = 'local-first',
}: SettingsScreenProps) {
  return (
    <ScreenChrome
      active="settings"
      onOpenLibrary={onOpenLibrary}
      onCommandPalette={onCommandPalette}
      platformLabel={platformLabel}
    >
      <div className="settscreen">
        <div className="settscreen__head">
          <div>
            <p className="t-eyebrow">Configuration</p>
            <h1 className="settscreen__title">AI providers</h1>
            <p className="settscreen__sub t-meta">
              Any provider, any key. Free models included. Keys live in the OS keychain, never in your project.
            </p>
          </div>
          {onBackToEditor ? (
            <div className="settscreen__headactions">
              <Button variant="ghost" size="sm" iconLeft={<IconArrowLeft size={14} />} onClick={onBackToEditor}>
                Editor
              </Button>
            </div>
          ) : null}
        </div>

        <SettingsPanel />
      </div>
    </ScreenChrome>
  );
}