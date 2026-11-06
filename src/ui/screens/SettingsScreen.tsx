/**
 * Settings screen: AI providers.
 *
 * Add any provider — the curated presets (Gemini, OpenRouter, Groq, Cerebras,
 * DeepSeek, OpenAI, Anthropic, Together, Fireworks, Mistral, Ollama, LM Studio)
 * or any OpenAI-compatible endpoint with a custom base URL. Keys are stored via
 * the platform secret bridge (never in project files, never logged); the UI
 * shows only a masked hint.
 *
 * Routing picks which model answers each task, with honest failover order and
 * free-tier notes so a free model can drive the master editor.
 */
import { useCallback, useEffect, useState } from 'react';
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
import { IconArrowLeft, IconPlus, IconRefresh, IconTrash } from '@/ui/icons';
import {
  providerService,
  loadProviderViews,
  type ProviderView,
} from '@/ai/react';
import { listFreeModels, PROVIDER_PRESETS, type RoutingTask } from '@/ai/catalog';
import type { KeyTestResult } from '@/ai/keys';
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

export interface SettingsScreenProps {
  onBackToEditor?: () => void;
  onOpenLibrary?: () => void;
  platformLabel?: string;
}

export default function SettingsScreen({
  onBackToEditor,
  onOpenLibrary,
  platformLabel = 'local-first',
}: SettingsScreenProps) {
  const { toast } = useToast();
  const [views, setViews] = useState<ProviderView[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [draftKey, setDraftKey] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState<Record<string, KeyTestResult | 'busy'>>({});
  const freeModels = listFreeModels();

  const refresh = useCallback(async () => {
    await providerService.ready();
    setViews(await loadProviderViews());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const add = async (presetId: string) => {
    const config = await providerService.addProvider(presetId);
    setShowAdd(false);
    await refresh();
    toast({ message: `${config.label} added. Add a key to activate it.`, tone: 'success' });
  };

  const saveKey = async (id: string) => {
    const value = (draftKey[id] ?? '').trim();
    if (!value) return;
    const res = await providerService.setKey(id, value);
    setDraftKey((d) => ({ ...d, [id]: '' }));
    await refresh();
    toast(
      res.ok
        ? { message: `Key saved (${res.masked}).`, tone: 'success' }
        : { message: res.message ?? 'Could not save the key.', tone: 'danger' },
    );
  };

  const clearKey = async (id: string) => {
    await providerService.clearKey(id);
    await refresh();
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

  const storage = views[0]?.storage;

  return (
    <ScreenChrome active="settings" onOpenLibrary={onOpenLibrary} platformLabel={platformLabel}>
      <div className="settscreen">
        <div className="settscreen__head">
          <div>
            <p className="t-eyebrow">Configuration</p>
            <h1 className="settscreen__title">AI providers</h1>
            <p className="settscreen__sub t-meta">
              Any provider, any key. Free models included. Keys live in the OS keychain, never in your project.
            </p>
          </div>
          <div className="settscreen__headactions">
            {onBackToEditor ? (
              <Button variant="ghost" size="sm" iconLeft={<IconArrowLeft size={14} />} onClick={onBackToEditor}>
                Editor
              </Button>
            ) : null}
            <Button variant="primary" size="sm" iconLeft={<IconPlus size={14} />} onClick={() => setShowAdd((v) => !v)}>
              Add provider
            </Button>
          </div>
        </div>

        {storage && !storage.secure ? (
          <div className="settnote">
            <Tag tone="warning">insecure storage</Tag>
            <span>{storage.warning ?? 'Keys fall back to browser storage on this platform.'}</span>
          </div>
        ) : null}

        {showAdd ? (
          <section className="settadd" aria-label="Add a provider">
            <h2 className="settcard__title">Choose a provider</h2>
            <div className="settadd__grid">
              {PROVIDER_PRESETS.map((preset) => (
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
                    {view.hasKey ? ` · key ${view.keyHint}` : view.isLocal ? ' · local' : ' · no key'}
                  </p>
                </div>
                <div className="settcard__flags">
                  {view.preset?.freeTier ? <Tag tone="success">free tier</Tag> : null}
                  <Toggle
                    checked={view.enabled}
                    onChange={(v) => {
                      void providerService.setEnabled(view.config.id, v).then(refresh);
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
                        .then(refresh);
                    }}
                  />
                </Field>

                <div className="settcard__key">
                  <Field label="API key" hint={view.isLocal ? 'Local runtime — no key needed.' : 'Stored in the OS keychain.'}>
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
                  {testing[view.config.id] === 'busy' ? (
                    <p className="setttest">Testing…</p>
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
                            .then(refresh);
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
                  onClick={() => void providerService.move(view.config.id, -1).then(refresh)}
                >
                  Move up
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={index === views.length - 1}
                  onClick={() => void providerService.move(view.config.id, 1).then(refresh)}
                >
                  Move down
                </Button>
                <span className="u-spacer" />
                <Button
                  size="sm"
                  variant="ghost"
                  className="is-danger"
                  iconLeft={<IconTrash size={13} />}
                  onClick={() => void providerService.removeProvider(view.config.id).then(refresh)}
                >
                  Remove
                </Button>
              </div>
            </section>
          ))}
        </div>

        <section className="settcard" aria-label="Free models">
          <h2 className="settcard__title">Free models you can use right now</h2>
          <ul className="settfree">
            {freeModels.map((entry) => (
              <li className="settfree__row" key={`${entry.providerPresetId}:${entry.model.id}`}>
                <span className="settfree__provider">{entry.providerLabel}</span>
                <span className="settfree__model">{entry.model.label}</span>
                <span className="settfree__note t-mono">{entry.note}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </ScreenChrome>
  );
}
