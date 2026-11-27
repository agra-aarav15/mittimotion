/**
 * Settings screen and its shared panel.
 *
 * `SettingsPanel` is the real AI-provider configuration surface — 1-click free
 * models, curated presets, OpenAI-compatible endpoints, desktop CLI providers,
 * the Studio Theme Switcher, and the built-in MCP Server config panel. It is
 * rendered BOTH by the standalone `SettingsScreen` and by the in-editor
 * `SettingsModal`, so both surfaces stay identical.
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
import { IconArrowLeft, IconCheck, IconCopy, IconPlus, IconRefresh, IconTerminal, IconTrash } from '@/ui/icons';
import {
  STUDIO_THEMES,
  THEME_CHANGE_EVENT,
  applyStudioTheme,
  readStoredTheme,
  type StudioThemeId,
} from '@/design/themes';
import { providerService, loadProviderViews, type ProviderView } from '@/ai/react';
import { listFreeModels, PROVIDER_PRESETS, type FreeModelEntry } from '@/ai/catalog';
import { getCliCapability, readPreference, writePreference } from '@/ai/platform';
import { cliFailureMessage, runCliPrompt } from '@/ai/providers/cli';
import type { KeyTestResult } from '@/ai/keys';
import type { CliProviderOptions, ProviderConfig } from '@/ai/types';
import { platform } from '@/platform';
import type {
  MediaToolFeature,
  MediaToolsProbe,
  MediaToolState,
} from '@/platform/types';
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

const CLI_DESKTOP_ONLY =
  'Local CLI bridges run on MittiMotion Desktop (Windows / Linux). Use API-key or HTTP providers on Android/Web.';

/** Read-only rows for the media-tool card; values come from the desktop probe. */
const MEDIA_TOOL_ROWS: Array<{ key: 'ffmpeg' | 'ffprobe' | 'ytDlp'; label: string }> = [
  { key: 'ffmpeg', label: 'FFmpeg' },
  { key: 'ffprobe', label: 'ffprobe' },
  { key: 'ytDlp', label: 'yt-dlp' },
];

const MEDIA_FEATURE_CHIPS: Array<{ key: MediaToolFeature; label: string }> = [
  { key: 'libx264', label: 'H.264' },
  { key: 'libx265', label: 'HEVC' },
  { key: 'libsvtav1', label: 'AV1' },
  { key: 'nvenc', label: 'NVENC' },
  { key: 'qsv', label: 'QSV' },
  { key: 'videotoolbox', label: 'VideoToolbox' },
  { key: 'subtitles', label: 'Subtitles' },
  { key: 'loudnorm', label: 'Loudness' },
  { key: 'xfade', label: 'Transitions' },
  { key: 'zscale', label: 'Scaling' },
];

function mediaStateLabel(state: MediaToolState): string {
  if (state === 'available') return 'found';
  if (state === 'missing') return 'not found';
  return 'unverified';
}

function mediaStateTone(state: MediaToolState): 'success' | 'warning' | 'outline' {
  if (state === 'available') return 'success';
  if (state === 'unknown') return 'warning';
  return 'outline';
}

interface CliDraft {
  command: string;
  argsText: string;
  model: string;
  timeoutMs: string;
}

export interface McpServerStatus {
  running: boolean;
  url: string;
  host: string;
  port: number;
  tokenRequired: boolean;
  token?: string;
  tools: string[];
  error?: string;
}

declare global {
  interface Window {
    mittiDesktop?: {
      mcpStatus?: () => Promise<McpServerStatus>;
    };
  }
}

export function buildMcpClientConfig(
  client: 'claude-code' | 'codex' | 'antigravity',
  status: McpServerStatus | null,
): string {
  const url = status?.url || 'http://127.0.0.1:47821/mcp';
  const headers =
    status?.tokenRequired && status.token
      ? { Authorization: `Bearer ${status.token}` }
      : undefined;

  if (client === 'codex') {
    const lines = [
      '[mcp_servers.mittimotion]',
      `url = "${url}"`,
    ];
    if (headers) {
      lines.push(`http_headers = { Authorization = "${headers.Authorization}" }`);
    }
    return lines.join('\n');
  }

  if (client === 'antigravity') {
    return JSON.stringify(
      {
        mcpServers: {
          mittimotion: {
            serverUrl: url,
            ...(headers ? { headers } : {}),
          },
        },
      },
      null,
      2,
    );
  }

  return JSON.stringify(
    {
      mcpServers: {
        mittimotion: {
          type: 'http',
          url,
          ...(headers ? { headers } : {}),
        },
      },
    },
    null,
    2,
  );
}

async function queryMcpStatus(): Promise<{ supported: boolean; status: McpServerStatus | null }> {
  if (typeof window === 'undefined') return { supported: false, status: null };
  try {
    if (typeof window.mittiDesktop?.mcpStatus === 'function') {
      const status = await window.mittiDesktop.mcpStatus();
      return { supported: true, status };
    }
    if (typeof window.mitti?.invoke === 'function') {
      const status = (await window.mitti.invoke('mcp:status')) as McpServerStatus | null;
      if (status && typeof status === 'object') {
        return { supported: true, status };
      }
    }
  } catch (error) {
    return {
      supported: true,
      status: {
        running: false,
        url: 'http://127.0.0.1:47821/mcp',
        host: '127.0.0.1',
        port: 47821,
        tokenRequired: false,
        tools: [],
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }
  return { supported: false, status: null };
}

// ---------------------------------------------------------------------------
// Editor preferences
// ---------------------------------------------------------------------------

export const EDITOR_PREF_KEYS = {
  exportPresetId: 'editor.exportPresetId',
  exportVerification: 'editor.exportVerification',
} as const;

export interface EditorPreferences {
  exportPresetId: string | null;
  exportVerification: boolean;
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  exportPresetId: null,
  exportVerification: true,
};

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
  layout?: 'screen' | 'dialog';
  onChanged?: () => void;
}

export function SettingsPanel({ layout = 'screen', onChanged }: SettingsPanelProps) {
  const { toast } = useToast();
  const [views, setViews] = useState<ProviderView[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [showCli, setShowCli] = useState(false);
  const [draftKey, setDraftKey] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState<Record<string, KeyTestResult | 'busy'>>({});
  const [preferences, setPreferences] = useState<EditorPreferences>(DEFAULT_EDITOR_PREFERENCES);
  const [cliDrafts, setCliDrafts] = useState<Record<string, CliDraft>>({});
  const [cliTesting, setCliTesting] = useState<Record<string, 'busy' | KeyTestResult>>({});
  const [theme, setTheme] = useState<StudioThemeId>(() => readStoredTheme());
  const [mcpSupported, setMcpSupported] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [copiedClient, setCopiedClient] = useState<string | null>(null);
  const [mediaProbe, setMediaProbe] = useState<MediaToolsProbe | null>(null);
  const [mediaProbeBusy, setMediaProbeBusy] = useState(false);
  const [mediaProbeError, setMediaProbeError] = useState<string | null>(null);
  const mediaTools = platform.mediaTools;
  const freeModels = useMemo(() => listFreeModels(), []);
  const canRunCli = getCliCapability() !== null;

  const refresh = useCallback(async () => {
    await providerService.ready();
    setViews(await loadProviderViews());
  }, []);

  const refreshMcp = useCallback(async () => {
    setMcpLoading(true);
    try {
      const res = await queryMcpStatus();
      setMcpSupported(res.supported);
      setMcpStatus(res.status);
    } finally {
      setMcpLoading(false);
    }
  }, []);

  const refreshMediaTools = useCallback(async () => {
    if (!mediaTools) {
      setMediaProbe(null);
      return;
    }
    setMediaProbeBusy(true);
    setMediaProbeError(null);
    try {
      setMediaProbe(await mediaTools.probe());
    } catch (error) {
      setMediaProbeError(error instanceof Error ? error.message : String(error));
    } finally {
      setMediaProbeBusy(false);
    }
  }, [mediaTools]);

  useEffect(() => {
    void refresh();
    void refreshMcp();
    void refreshMediaTools();
  }, [refresh, refreshMcp, refreshMediaTools]);

  useEffect(() => {
    const onThemeChange = (event: Event) => {
      const next = (event as CustomEvent<StudioThemeId>).detail;
      if (next) setTheme(next);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
  }, []);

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

  const selectTheme = (next: StudioThemeId) => {
    const applied = applyStudioTheme(next);
    setTheme(applied);
    const label = STUDIO_THEMES.find((item) => item.id === applied)?.name ?? applied;
    toast({ message: `Theme switched to ${label}.`, tone: 'success' });
  };

  const copyMcpConfig = async (client: 'claude-code' | 'codex' | 'antigravity', label: string) => {
    const snippet = buildMcpClientConfig(client, mcpStatus);
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedClient(client);
      window.setTimeout(() => setCopiedClient((curr) => (curr === client ? null : curr)), 1800);
      toast({ message: `Copied ${label} MCP config.`, tone: 'success' });
    } catch {
      toast({ message: 'Clipboard access unavailable in this context.', tone: 'danger' });
    }
  };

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

  const cliDraftFor = (config: ProviderConfig): CliDraft => {
    const draft = cliDrafts[config.id];
    if (draft) return draft;
    return {
      command: config.cli?.command ?? '',
      argsText: (config.cli?.args ?? []).join('\n'),
      model: config.taskRouting.planner ?? config.models[0]?.id ?? 'cli-default',
      timeoutMs: String((config.cli?.timeoutSec ?? 120) * 1000),
    };
  };

  const setCliDraft = (id: string, patch: Partial<CliDraft>) => {
    const config = views.find((view) => view.config.id === id)?.config;
    if (!config) return;
    setCliDrafts((drafts) => ({ ...drafts, [id]: { ...cliDraftFor(config), ...patch } }));
  };

  const saveCliDraft = async (
    config: ProviderConfig,
    options: { silent?: boolean } = {},
  ): Promise<ProviderConfig | null> => {
    if (!config.cli) return null;
    const draft = cliDraftFor(config);
    const timeoutMs = Number.parseInt(draft.timeoutMs, 10);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 5_000 || timeoutMs > 600_000) {
      toast({ message: 'Timeout must be between 5000 and 600000 ms.', tone: 'danger' });
      return null;
    }
    const modelId = draft.model.trim() || 'cli-default';
    const existingModel = config.models.find((model) => model.id === modelId);
    const cli: CliProviderOptions = {
      command: draft.command.trim(),
      args: draft.argsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      promptMode: config.cli.promptMode === 'arg' ? 'arg' : 'stdin',
      extractJson: config.cli.extractJson !== false,
      timeoutSec: Math.min(600, Math.max(5, Math.round(timeoutMs / 1000))),
    };
    const next: ProviderConfig = {
      ...config,
      cli,
      models: existingModel
        ? config.models
        : [
            { id: modelId, label: modelId, capabilities: { json: true, vision: false, context: 128_000 } },
            ...config.models,
          ],
      taskRouting: { ...config.taskRouting, planner: modelId, fast: modelId },
    };
    await providerService.saveProvider(next);
    setCliDrafts((drafts) => {
      const copy = { ...drafts };
      delete copy[config.id];
      return copy;
    });
    await refresh();
    updated();
    if (!options.silent) toast({ message: `${config.label} CLI settings saved.`, tone: 'success' });
    return next;
  };

  const testCli = async (config: ProviderConfig) => {
    setCliTesting((state) => ({ ...state, [config.id]: 'busy' }));
    try {
      const saved = await saveCliDraft(config, { silent: true });
      const target = saved ?? config;
      if (!target.cli?.command) {
        const detail = `${target.label} has no command configured yet.`;
        setCliTesting((state) => ({ ...state, [config.id]: { ok: false, detail } }));
        toast({ message: detail, tone: 'danger' });
        return;
      }
      const started = Date.now();
      const { text, result } = await runCliPrompt(
        target,
        'Reply with {"ok":true}',
        undefined,
        target.taskRouting.planner ?? target.models[0]?.id,
      );
      const latency = result.durationMs || Date.now() - started;
      const detail = `${latency} ms · ${text.slice(0, 60)}`;
      setCliTesting((state) => ({ ...state, [config.id]: { ok: true, detail } }));
      toast({ message: `${target.label} answered in ${latency} ms.`, tone: 'success' });
    } catch (error) {
      const detail = cliFailureMessage(config, error);
      setCliTesting((state) => ({ ...state, [config.id]: { ok: false, detail } }));
      toast({ message: detail, tone: 'danger' });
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
      <section className="settcard" aria-label="Studio theme">
        <div className="settcard__head">
          <div className="settcard__titles">
            <h2 className="settcard__name">Studio theme</h2>
            <p className="settcard__meta t-mono">
              Persisted locally in browser storage · monitor surround stays neutral #0a0a0a
            </p>
          </div>
          <Tag tone="outline">{theme}</Tag>
        </div>
        <div className="setttheme__grid" role="radiogroup" aria-label="Studio colour theme">
          {STUDIO_THEMES.map((item) => {
            const active = theme === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`setttheme__card ${active ? 'is-active' : ''}`.trim()}
                onClick={() => selectTheme(item.id)}
              >
                <span className="setttheme__swatches" aria-hidden="true">
                  <span className="setttheme__swatch" style={{ background: item.bgHex }} />
                  <span className="setttheme__swatch" style={{ background: item.surfaceHex }} />
                  <span className="setttheme__swatch" style={{ background: item.accentHex }} />
                </span>
                <span className="setttheme__info">
                  <span className="setttheme__name">{item.name}</span>
                  <span className="setttheme__sub">{item.subtitle}</span>
                </span>
                {active ? <IconCheck size={14} className="setttheme__check" /> : null}
              </button>
            );
          })}
        </div>
      </section>

      <section className="settcard" aria-label="MCP Server">
        <div className="settcard__head">
          <div className="settcard__titles">
            <h2 className="settcard__name">MCP Server</h2>
            <p className="settcard__meta t-mono">
              {mcpStatus?.running
                ? `${mcpStatus.url} · ${mcpStatus.tools.length} tools exposed`
                : mcpSupported
                  ? mcpStatus?.error || 'Stopped'
                  : 'Desktop runtime only · Streamable HTTP MCP endpoint'}
            </p>
          </div>
          <div className="settcard__flags">
            <Tag tone={mcpStatus?.running ? 'success' : mcpSupported ? 'warning' : 'outline'}>
              {mcpStatus?.running ? 'running' : mcpSupported ? 'offline' : 'desktop only'}
            </Tag>
            <Tooltip label="Refresh MCP status" side="bottom" align="end">
              <IconButton
                label="Refresh MCP status"
                size="sm"
                icon={<IconRefresh size={14} />}
                disabled={mcpLoading}
                onClick={() => void refreshMcp()}
              />
            </Tooltip>
          </div>
        </div>
        <p className="t-meta">
          Connect Claude Code, Codex, or Antigravity directly to your live MittiMotion timeline and Motion Studio.
        </p>
        <div className="settmcp__actions">
          <Button
            size="sm"
            variant="secondary"
            iconLeft={copiedClient === 'claude-code' ? <IconCheck size={13} /> : <IconCopy size={13} />}
            onClick={() => void copyMcpConfig('claude-code', 'Claude Code')}
          >
            Copy Claude Code Config
          </Button>
          <Button
            size="sm"
            variant="secondary"
            iconLeft={copiedClient === 'codex' ? <IconCheck size={13} /> : <IconCopy size={13} />}
            onClick={() => void copyMcpConfig('codex', 'Codex')}
          >
            Copy Codex Config
          </Button>
          <Button
            size="sm"
            variant="secondary"
            iconLeft={copiedClient === 'antigravity' ? <IconCheck size={13} /> : <IconCopy size={13} />}
            onClick={() => void copyMcpConfig('antigravity', 'Antigravity')}
          >
            Copy Antigravity Config
          </Button>
        </div>
      </section>

      <section className="settcard" aria-label="Media tool binaries">
        <div className="settcard__head">
          <div className="settcard__titles">
            <h2 className="settcard__name">Tool binaries</h2>
            <p className="settcard__meta t-mono">
              {mediaTools?.canUseMediaTools
                ? 'FFmpeg export bridge · local binaries only · nothing bundled'
                : 'Desktop build only · optional local media binaries'}
            </p>
          </div>
          <div className="settcard__flags">
            <Tag
              tone={
                !mediaTools?.canUseMediaTools
                  ? 'outline'
                  : mediaProbe?.ffmpeg.state === 'available'
                    ? 'success'
                    : mediaProbe
                      ? 'warning'
                      : 'outline'
              }
            >
              {!mediaTools?.canUseMediaTools
                ? 'desktop only'
                : mediaProbe?.ffmpeg.state === 'available'
                  ? 'ready'
                  : mediaProbe
                    ? 'incomplete'
                    : 'not probed'}
            </Tag>
            <Tooltip label="Probe media binaries" side="bottom" align="end">
              <IconButton
                label="Probe media binaries"
                size="sm"
                icon={<IconRefresh size={14} />}
                disabled={mediaProbeBusy || !mediaTools?.canUseMediaTools}
                onClick={() => void refreshMediaTools()}
              />
            </Tooltip>
          </div>
        </div>

        {!mediaTools?.canUseMediaTools ? (
          <p className="t-meta">
            {mediaTools?.reason ??
              'FFmpeg export and URL import run only in the desktop build, where local binaries are allowed.'}
          </p>
        ) : mediaProbeError ? (
          <p className="settmedia__error">{mediaProbeError}</p>
        ) : mediaProbe ? (
          <>
            <ul className="settmedia__bins">
              {MEDIA_TOOL_ROWS.map((row) => {
                const info = mediaProbe[row.key];
                return (
                  <li className="settmedia__bin" key={row.key}>
                    <span className={`settmedia__dot is-${info.state}`} aria-hidden="true" />
                    <span className="settmedia__binname">{row.label}</span>
                    <span className="settmedia__version t-mono">
                      {info.version ?? (info.state === 'available' ? 'version unread' : 'not detected')}
                    </span>
                    <span className="settmedia__path t-mono" title={info.path ?? info.note ?? ''}>
                      {info.path ?? info.note ?? '—'}
                    </span>
                    <Tag tone={mediaStateTone(info.state)}>{mediaStateLabel(info.state)}</Tag>
                  </li>
                );
              })}
            </ul>
            <div className="settmedia__chips" aria-label="Probed encoder and filter support">
              {MEDIA_FEATURE_CHIPS.map((chip) => {
                const state = mediaProbe.features[chip.key];
                return (
                  <span
                    key={chip.key}
                    className={`settmedia__chip is-${state}`}
                    title={`${chip.label}: ${mediaStateLabel(state)}`}
                  >
                    <span className="settmedia__chipdot" aria-hidden="true" />
                    {chip.label}
                  </span>
                );
              })}
            </div>
            {mediaProbe.hint ? <p className="settmedia__hint">{mediaProbe.hint}</p> : null}
            <p className="t-meta settmedia__note">
              {mediaProbeBusy
                ? 'Probing installed binaries…'
                : 'Optional. FFmpeg powers fast desktop exports and URL imports run through yt-dlp with FFmpeg for the merge.'}
            </p>
          </>
        ) : (
          <p className="t-meta">{mediaProbeBusy ? 'Probing installed binaries…' : 'No probe result yet.'}</p>
        )}
      </section>

      <div className="settpanel__toolbar">
        <Button
          variant="secondary"
          size="sm"
          iconLeft={<IconTerminal size={14} />}
          disabled={!canRunCli}
          title={canRunCli ? undefined : CLI_DESKTOP_ONLY}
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

      {!canRunCli ? (
        <div className="settnote">
          <Tag tone="warning">desktop only</Tag>
          <span>{CLI_DESKTOP_ONLY}</span>
        </div>
      ) : null}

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

            {view.config.adapter === 'cli' ? (
              <div className="settcard__grid">
                <Field label="Binary" hint="Executable name only, e.g. claude. Must be on PATH.">
                  <TextInput
                    className="t-mono"
                    value={cliDraftFor(view.config).command}
                    aria-label={`${view.config.label} binary`}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => setCliDraft(view.config.id, { command: e.target.value })}
                  />
                </Field>
                <Field label="Timeout (ms)" hint="5000–600000 ms limit per invocation.">
                  <TextInput
                    mono
                    type="number"
                    min={5000}
                    max={600000}
                    step={1000}
                    value={cliDraftFor(view.config).timeoutMs}
                    aria-label={`${view.config.label} timeout in milliseconds`}
                    onChange={(e) => setCliDraft(view.config.id, { timeoutMs: e.target.value })}
                  />
                </Field>
                <Field label="Model" hint="Routed as planner and fast helper. Blank uses cli-default.">
                  <TextInput
                    className="t-mono"
                    value={cliDraftFor(view.config).model}
                    aria-label={`${view.config.label} model`}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => setCliDraft(view.config.id, { model: e.target.value })}
                  />
                </Field>
                <Field label="Args" hint="One argument per line. Use {prompt} and {model}.">
                  <textarea
                    className="mm-textarea t-mono"
                    rows={3}
                    value={cliDraftFor(view.config).argsText}
                    aria-label={`${view.config.label} arguments`}
                    spellCheck={false}
                    onChange={(e) => setCliDraft(view.config.id, { argsText: e.target.value })}
                  />
                </Field>
                <div className="settkey__row settcli__actions">
                  <Button size="sm" variant="secondary" onClick={() => void saveCliDraft(view.config)}>
                    Save CLI settings
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!canRunCli || cliTesting[view.config.id] === 'busy'}
                    title={canRunCli ? undefined : CLI_DESKTOP_ONLY}
                    onClick={() => void testCli(view.config)}
                  >
                    {cliTesting[view.config.id] === 'busy' ? 'Testing…' : 'Test CLI'}
                  </Button>
                </div>
                {cliTesting[view.config.id] && cliTesting[view.config.id] !== 'busy' ? (
                  <p className={`setttest t-mono ${(cliTesting[view.config.id] as KeyTestResult).ok ? 'is-ok' : 'is-bad'}`}>
                    {(cliTesting[view.config.id] as KeyTestResult).ok ? 'OK' : 'Failed'}:{' '}
                    {(cliTesting[view.config.id] as KeyTestResult).detail}
                  </p>
                ) : null}
                {!canRunCli ? <p className="t-meta">{CLI_DESKTOP_ONLY}</p> : null}
              </div>
            ) : (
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
                        <Tooltip label="Test connection" side="bottom" align="end">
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
                        view.isLocal
                          ? 'No key needed — this runtime runs on your machine.'
                          : 'No key needed — this endpoint runs without one.'
                      }
                    >
                      <div className="settkey__row">
                        <Tooltip label="Test connection" side="bottom" align="end">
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
                    <p className="setttest">Testing…</p>
                  ) : testing[view.config.id] ? (
                    <p className={`setttest t-mono ${(testing[view.config.id] as KeyTestResult).ok ? 'is-ok' : 'is-bad'}`}>
                      {(testing[view.config.id] as KeyTestResult).ok ? 'OK' : 'Failed'}:{' '}
                      {(testing[view.config.id] as KeyTestResult).detail}
                    </p>
                  ) : null}
                </div>
              </div>
            )}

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
            <h1 className="settscreen__title">Studio &amp; AI settings</h1>
            <p className="settscreen__sub t-meta">
              Theme, MCP bridge, and AI providers. Keys live in the OS keychain, never in your project.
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
