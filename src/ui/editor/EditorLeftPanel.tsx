import { useEffect, useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import {
  Button,
  Field,
  Tag,
  TextArea,
  TextInput,
  Timecode,
  formatDuration,
  useToast,
} from '@/ui/primitives';
import { FrameStill } from '@/ui/primitives';
import { formatTimecode } from '@/ui/primitives';
import {
  MOCK_CAPTION_PRESETS,
  MOCK_MOTION_CATEGORIES,
  MOCK_MOTION_TEMPLATES,
  MOCK_TRANSITIONS,
  type UiAsset,
  type UiClip,
} from '@/ui/mock';
import type { IconProps } from '@/ui/icons';
import {
  IconArrowRight,
  IconAudio,
  IconCaptions,
  IconExternal,
  IconFilm,
  IconImage,
  IconImport,
  IconKey,
  IconMic,
  IconMotion,
  IconScissors,
  IconSearch,
  IconText,
  IconTransition,
  IconWand,
} from '@/ui/icons';
import {
  MASTER_STYLES,
  runMasterAutoEdit,
  type MasterEditStyleId,
} from '@/ai/masterEdit';
import type { MediaAsset } from '@/core/types';
import { MOCK_ASSETS } from '@/ui/mock';
import { useEditorStore } from '@/core/store';
import { pickAndImportMedia } from '@/ui/media/pickAndImport';
import { usePlanRunner, loadAiReadiness, type AiReadiness } from '@/ai/react';
import type { EditorPanelId } from './EditorRail';
import './editor.css';

export interface EditorLeftPanelProps {
  active: EditorPanelId;
  assets: UiAsset[];
  clips: UiClip[];
  selectedAssetId?: string;
  playhead: number;
  fps: number;
  onSelectAsset?: (assetId: string) => void;
  onOpenSettings?: () => void;
  onOpenMotionStudio?: () => void;
  onOpenCaptions?: () => void;
  onOpenAutoEdit?: () => void;
}

const PANEL_META: Record<EditorPanelId, { title: string; hint: string }> = {
  media: { title: 'Media', hint: 'Project bin' },
  autoedit: { title: 'Auto Edit', hint: 'Filmora-grade styles' },
  agent: { title: 'Agent', hint: 'Plan & chat' },
  motion: { title: 'Motion', hint: 'Templates' },
  captions: { title: 'Captions', hint: 'Type & timing' },
  transitions: { title: 'Transitions', hint: 'Between clips' },
};

function assetGlyph(kind: UiAsset['kind']): ComponentType<IconProps> {
  if (kind === 'audio') return IconAudio;
  if (kind === 'image') return IconImage;
  return IconFilm;
}

/** Left panel: the five tools, switched by the rail. */
export function EditorLeftPanel({
  active,
  assets,
  clips,
  selectedAssetId,
  playhead,
  fps,
  onSelectAsset,
  onOpenSettings,
  onOpenMotionStudio,
  onOpenCaptions,
  onOpenAutoEdit,
}: EditorLeftPanelProps) {
  const meta = PANEL_META[active];
  const count =
    active === 'media'
      ? assets.length
      : active === 'motion'
        ? MOCK_MOTION_TEMPLATES.length
        : active === 'captions'
          ? clips.filter((c) => c.kind === 'caption').length
          : active === 'transitions'
            ? MOCK_TRANSITIONS.length
            : undefined;

  return (
    <aside className="edpanel" id="ed-panel" aria-label={`${meta.title} panel`}>
      <div className="edpanel__head">
        <div className="edpanel__titles">
          <p className="t-eyebrow">{meta.hint}</p>
          <h2 className="edpanel__title">{meta.title}</h2>
        </div>
        {count != null ? <span className="edpanel__count t-num">{String(count).padStart(2, '0')}</span> : null}
      </div>

      <div className="edpanel__body">
        {active === 'media' ? (
          <MediaPanel
            assets={assets}
            selectedAssetId={selectedAssetId}
            onSelectAsset={onSelectAsset}
          />
        ) : null}
        {active === 'autoedit' ? (
          <AutoEditRailPanel onOpenAutoEdit={onOpenAutoEdit} />
        ) : null}
        {active === 'agent' ? (
          <AgentPanel
            playhead={playhead}
            fps={fps}
            onOpenSettings={onOpenSettings}
            onOpenAutoEdit={onOpenAutoEdit}
            onOpenMotionStudio={onOpenMotionStudio}
            onOpenCaptions={onOpenCaptions}
          />
        ) : null}
        {active === 'motion' ? <MotionPanel onOpenMotionStudio={onOpenMotionStudio} /> : null}
        {active === 'captions' ? (
          <CaptionsPanel clips={clips} fps={fps} onOpenCaptions={onOpenCaptions} onOpenSettings={onOpenSettings} />
        ) : null}
        {active === 'transitions' ? <TransitionsPanel /> : null}
      </div>
    </aside>
  );
}

/* --------------------------------- Media ---------------------------------- */

function MediaPanel({
  assets,
  selectedAssetId,
  onSelectAsset,
}: {
  assets: UiAsset[];
  selectedAssetId?: string;
  onSelectAsset?: (id: string) => void;
}) {
  const { toast } = useToast();
  const addMedia = useEditorStore((s) => s.addMedia);
  const [query, setQuery] = useState('');
  const [importing, setImporting] = useState(false);
  const filtered = useMemo(
    () => assets.filter((asset) => asset.name.toLowerCase().includes(query.trim().toLowerCase())),
    [assets, query],
  );

  async function handleImport() {
    setImporting(true);
    try {
      const { imported, failed, cancelled } = await pickAndImportMedia();
      if (cancelled) return;
      if (imported.length > 0) {
        addMedia(imported);
        toast(
          imported.length === 1
            ? `Imported ${imported[0].name}.`
            : { message: `Imported ${imported.length} files.`, tone: 'success' },
        );
      }
      if (failed.length > 0) {
        toast({
          message:
            failed.length === 1
              ? `Could not import ${failed[0].name}: ${failed[0].message}`
              : `${failed.length} files could not be imported.`,
          tone: 'danger',
        });
      }
    } catch (error) {
      toast({
        message: `Import failed: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'danger',
      });
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="panelstack">
      <div className="edsearch">
        <IconSearch size={14} />
        <input
          className="edsearch__input"
          type="search"
          placeholder="Search media"
          aria-label="Search media"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      <Button
        variant="dashed"
        block
        iconLeft={<IconImport size={15} />}
        disabled={importing}
        onClick={handleImport}
      >
        {importing ? 'Importing…' : 'Import media'}
      </Button>

      <div className="panel-blockhead">
        <span className="t-eyebrow">Project media</span>
        <span className="t-meta">{String(filtered.length).padStart(2, '0')}</span>
      </div>

      {filtered.length === 0 ? (
        <div className="panelvoid">
          <p className="panelvoid__title">Nothing matches.</p>
          <p className="panelvoid__body">Clear the search, or import a file from this machine.</p>
        </div>
      ) : (
        <ul className="medialist">
          {filtered.map((asset) => {
            const Glyph = assetGlyph(asset.kind);
            const selected = asset.id === selectedAssetId;
            return (
              <li key={asset.id}>
                <button
                  type="button"
                  className={`mediaitem ${selected ? 'is-selected' : ''}`.trim()}
                  aria-pressed={selected}
                  onClick={() => onSelectAsset?.(asset.id)}
                >
                  <span className="mediaitem__thumb" aria-hidden="true">
                    <FrameStill seed={asset.seed} />
                    <span className="mediaitem__kind">
                      <Glyph size={10} />
                    </span>
                  </span>
                  <span className="mediaitem__main">
                    <span className="mediaitem__name">{asset.name}</span>
                    <span className="mediaitem__meta t-mono">
                      {asset.kind === 'image'
                        ? `${asset.width} × ${asset.height} · still`
                        : `${asset.width ? `${asset.width} × ${asset.height} · ` : ''}${asset.videoCodec ?? asset.audioCodec ?? asset.kind}`}
                    </span>
                  </span>
                  <span className="mediaitem__dur t-num">
                    {asset.durationSec > 0 ? formatDuration(asset.durationSec) : '—'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <p className="panelnote">
        Media is referenced in place on desktop. Nothing is copied, uploaded or sent anywhere.
      </p>
    </div>
  );
}

/* -------------------------------- Auto-Edit ------------------------------- */

function AutoEditRailPanel({ onOpenAutoEdit }: { onOpenAutoEdit?: () => void }) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);
  const [selectedStyle, setSelectedStyle] = useState<MasterEditStyleId>('viral-beat-sync');
  const [isApplying, setIsApplying] = useState(false);

  const handleQuickCut = async (styleId: MasterEditStyleId) => {
    let targetProject = project;
    if (targetProject.media.length === 0) {
      const sampleMedia: MediaAsset[] = MOCK_ASSETS.map((a) => ({
        id: a.id,
        kind: a.kind,
        name: a.name,
        fileName: a.name.toLowerCase(),
        duration: a.durationSec,
        width: a.width ?? 1080,
        height: a.height ?? 1920,
        fps: a.fps ?? 30,
        hasAudio: a.hasAudio ?? true,
        importedAt: Date.now(),
      }));
      targetProject = { ...targetProject, media: sampleMedia };
      useEditorStore.setState((state) => ({
        project: { ...state.project, media: sampleMedia },
      }));
    }
    setIsApplying(true);
    try {
      const res = await runMasterAutoEdit(targetProject, { styleId });
      const outcome = applyEditPlan(res.plan);
      if (outcome.ok) {
        toast({ message: `Master Edit Applied: ${res.summary}`, tone: 'success' });
      } else {
        toast(`Edit plan issues: ${outcome.issues.join('; ')}`);
      }
    } catch (e) {
      toast({ message: `Failed to cut: ${e instanceof Error ? e.message : String(e)}`, tone: 'danger' });
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="panelstack">
      <div className="conncard" style={{ borderColor: 'rgba(231,255,58,0.25)' }}>
        <div className="conncard__row">
          <IconWand size={16} style={{ color: '#e7ff3a' }} />
          <p className="conncard__title" style={{ color: '#e7ff3a' }}>Master Auto-Editor</p>
          <Tag tone="outline">Dual Engine</Tag>
        </div>
        <p className="conncard__note">
          Filmora-grade intelligent cutting for full videos and clips. Works with free AI models or offline with local film grammar.
        </p>
        <Button
          variant="primary"
          size="sm"
          iconLeft={<IconWand size={14} />}
          onClick={onOpenAutoEdit}
        >
          Open Master Studio
        </Button>
      </div>

      <div className="panel-blockhead">
        <span className="t-eyebrow">Master Editing Styles</span>
      </div>

      <div className="aestyle-mini-list">
        {(Object.keys(MASTER_STYLES) as MasterEditStyleId[]).map((id) => {
          const desc = MASTER_STYLES[id];
          const isSelected = selectedStyle === id;
          return (
            <div
              key={id}
              className={`aestyle-mini ${isSelected ? 'is-selected' : ''}`}
              onClick={() => setSelectedStyle(id)}
            >
              <div className="aestyle-mini__head">
                <span className="aestyle-mini__name">{desc.name}</span>
                <span className="aestyle-mini__tag t-mono">{desc.recommendedAspect}</span>
              </div>
              <p className="aestyle-mini__desc">{desc.tagline}</p>
              <div className="aestyle-mini__actions">
                <Button
                  variant={isSelected ? 'primary' : 'ghost'}
                  size="sm"
                  disabled={isApplying}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleQuickCut(id);
                  }}
                >
                  {isApplying && isSelected ? 'Cutting...' : 'Cut with this style'}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* --------------------------------- Agent ---------------------------------- */

function AgentPanel({
  playhead,
  fps,
  onOpenSettings,
  onOpenAutoEdit,
  onOpenMotionStudio,
  onOpenCaptions,
}: {
  playhead: number;
  fps: number;
  onOpenSettings?: () => void;
  onOpenAutoEdit?: () => void;
  onOpenMotionStudio?: () => void;
  onOpenCaptions?: () => void;
}) {
  const { toast } = useToast();
  const [prompt, setPrompt] = useState('');
  const runner = usePlanRunner();
  const [readiness, setReadiness] = useState<AiReadiness | null>(null);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);
  const project = useEditorStore((s) => s.project);

  useEffect(() => {
    let alive = true;
    void loadAiReadiness().then((r) => {
      if (alive) setReadiness(r);
    });
    return () => {
      alive = false;
    };
  }, [runner.status]);

  const ready = readiness?.canPlan ?? false;

  const runPlan = async (brief: string) => {
    const text = brief.trim();
    if (!text) {
      toast('Describe the edit you want first.');
      return;
    }
    if (!ready) {
      toast('No planner model is routed yet. Add a provider key in Settings.');
      return;
    }
    const result = await runner.run({ project, prompt: text, mode: 'auto-edit' });
    if (result) {
      toast({ message: `Plan ready: ${result.plan.ops.length} steps from ${result.model}.`, tone: 'success' });
    }
  };

  const apply = () => {
    const plan = runner.result?.plan;
    if (!plan) return;
    const outcome = applyEditPlan(plan);
    if (outcome.ok) {
      toast({
        message: `Applied ${plan.ops.length} steps${outcome.warnings.length ? ` (${outcome.warnings.length} notes)` : ''}.`,
        tone: 'success',
      });
      runner.reset();
    } else {
      toast({ message: `Plan rejected: ${outcome.issues.join('; ')}`, tone: 'danger' });
    }
  };

  return (
    <div className="panelstack">
      <div className="conncard">
        <div className="conncard__row">
          <span className={`conncard__dot ${ready ? 'is-live' : ''}`} aria-hidden="true" />
          <p className="conncard__title">{ready ? 'Planner connected' : 'No planner connected'}</p>
          <Tag tone={ready ? 'success' : 'warning'}>{ready ? 'ready' : 'needs key'}</Tag>
        </div>
        <p className="conncard__note">
          {ready
            ? `${readiness?.enabledProviders ?? 0} enabled provider${readiness?.enabledProviders === 1 ? '' : 's'}. The agent returns a plan you review before anything changes.`
            : 'Add a key you own in Settings. Any OpenAI-compatible endpoint, Gemini, Anthropic, or a local model on this machine.'}
        </p>
        {!ready ? (
          <Button variant="secondary" size="sm" onClick={onOpenSettings} iconRight={<IconArrowRight size={13} />}>
            Open providers
          </Button>
        ) : null}
      </div>

      <Field
        label="Ask the agent"
        hint="The agent returns a plan you review. Nothing is applied automatically."
      >
        <TextArea
          placeholder="e.g. Cut this into a 30-second teaser, keep the interview, add captions."
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          rows={4}
        />
      </Field>

      <div className="agentrow">
        <Button
          variant="primary"
          size="sm"
          disabled={runner.status === 'planning'}
          onClick={() => void runPlan(prompt)}
        >
          {runner.status === 'planning' ? 'Planning…' : 'Plan it'}
        </Button>
        {runner.status === 'planning' ? (
          <Button variant="ghost" size="sm" onClick={runner.cancel}>
            Cancel
          </Button>
        ) : null}
      </div>

      <div className="agentplayhead t-meta">
        Playhead <Timecode seconds={playhead} fps={fps} className="mm-timecode" />
      </div>

      {runner.error ? (
        <div className="planissue planissue--error">
          <p className="planissue__title">{runner.error.kind}</p>
          <p className="planissue__body">{runner.error.message}</p>
        </div>
      ) : null}

      {runner.result ? (
        <div className="planreview">
          <div className="planreview__head">
            <span className="t-eyebrow">Plan review</span>
            <span className="t-mono planreview__model">{runner.result.model}</span>
          </div>
          <p className="planreview__summary">{runner.result.plan.summary}</p>
          <ol className="planreview__ops">
            {runner.result.plan.ops.slice(0, 12).map((op, index) => (
              <li key={index} className="planreview__op t-mono">
                {op.op}
              </li>
            ))}
          </ol>
          {runner.result.plan.ops.length > 12 ? (
            <p className="t-meta planreview__more">+{runner.result.plan.ops.length - 12} more steps</p>
          ) : null}
          {runner.warnings.length > 0 ? (
            <ul className="planreview__warnings">
              {runner.warnings.slice(0, 4).map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          ) : null}
          <div className="agentrow">
            <Button variant="primary" size="sm" onClick={apply}>
              Apply as one undo step
            </Button>
            <Button variant="ghost" size="sm" onClick={runner.reset}>
              Discard
            </Button>
          </div>
        </div>
      ) : null}

      <div className="panel-blockhead">
        <span className="t-eyebrow">Quick actions</span>
      </div>
      <ul className="agentactions">
        {[
          { id: 'autoedit', label: 'Master Auto-Edit', icon: IconWand, note: 'Filmora-grade styles & cuts — works offline', onClick: onOpenAutoEdit },
          { id: 'plan', label: 'Plan a cut', icon: IconScissors, note: 'send the timeline to a planner model', onClick: () => void runPlan(prompt || 'Cut this into a tight teaser.'), needsKey: !ready },
          { id: 'captions', label: 'Caption the edit', icon: IconCaptions, note: 'needs a transcription provider', onClick: onOpenCaptions, needsKey: !ready },
          { id: 'motion', label: 'Add motion', icon: IconMotion, note: 'pick a template, validate params', onClick: onOpenMotionStudio },
        ].map((action) => {
          const Glyph = action.icon;
          return (
            <li key={action.id}>
              <button
                type="button"
                className="agentaction"
                onClick={() => {
                  if (action.onClick) action.onClick();
                }}
              >
                <span className="agentaction__icon">
                  <Glyph size={15} />
                </span>
                <span className="agentaction__main">
                  <span className="agentaction__label">{action.label}</span>
                  <span className="agentaction__note t-mono">{action.note}</span>
                </span>
                {action.needsKey ? <IconKey size={13} /> : null}
              </button>
            </li>
          );
        })}
      </ul>

      <p className="panelnote">
        A plan is validated against the edit schema, previewed above, then applied as one undo step.
        Models never edit the project directly.
      </p>
    </div>
  );
}

/* --------------------------------- Motion --------------------------------- */

function MotionPanel({ onOpenMotionStudio }: { onOpenMotionStudio?: () => void }) {
  const { toast } = useToast();
  const [category, setCategory] = useState<string>('all');
  const templates = MOCK_MOTION_TEMPLATES.filter((t) => category === 'all' || t.category === category);

  return (
    <div className="panelstack">
      <div className="chips" role="radiogroup" aria-label="Motion category">
        <button
          type="button"
          role="radio"
          aria-checked={category === 'all'}
          className={`chip ${category === 'all' ? 'is-checked' : ''}`.trim()}
          onClick={() => setCategory('all')}
        >
          All
        </button>
        {MOCK_MOTION_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            role="radio"
            aria-checked={category === cat.id}
            className={`chip ${category === cat.id ? 'is-checked' : ''}`.trim()}
            onClick={() => setCategory(cat.id)}
          >
            {cat.label}
          </button>
        ))}
      </div>

      <div className="motiongrid">
        {templates.map((template) => (
          <button
            key={template.id}
            type="button"
            className="motiontile"
            onClick={() => toast('Motion previews render once the motion engine lands (M4).')}
            title={template.description}
          >
            <span className="motiontile__art">
              <FrameStill seed={template.seed} />
              <span className="motiontile__type t-mono">AA</span>
            </span>
            <span className="motiontile__name">{template.name}</span>
            <span className="motiontile__meta t-mono">{template.durationSec.toFixed(1)}s</span>
          </button>
        ))}
      </div>

      <p className="panelnote">
        Templates are deterministic draw functions. These tiles are placeholders until the motion
        registry can render real previews.
      </p>
      <Button variant="secondary" size="sm" block onClick={onOpenMotionStudio} iconRight={<IconArrowRight size={13} />}>
        Open Motion studio
      </Button>
    </div>
  );
}

/* -------------------------------- Captions -------------------------------- */

function CaptionsPanel({
  clips,
  fps,
  onOpenCaptions,
  onOpenSettings,
}: {
  clips: UiClip[];
  fps: number;
  onOpenCaptions?: () => void;
  onOpenSettings?: () => void;
}) {
  const { toast } = useToast();
  const [preset, setPreset] = useState('clean');
  const cues = clips.filter((clip) => clip.kind === 'caption');

  return (
    <div className="panelstack">
      <div className="panel-blockhead">
        <span className="t-eyebrow">Style</span>
        <button type="button" className="panel-link" onClick={onOpenCaptions}>
          Open editor <IconExternal size={11} />
        </button>
      </div>
      <div className="captionpresets" role="radiogroup" aria-label="Caption style">
        {MOCK_CAPTION_PRESETS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={preset === item.id}
            className={`captionpreset ${preset === item.id ? 'is-checked' : ''}`.trim()}
            onClick={() => setPreset(item.id)}
            title={item.description}
          >
            <span className="captionpreset__sample">{item.sample}</span>
            <span className="captionpreset__label t-mono">{item.label}</span>
          </button>
        ))}
      </div>

      <div className="conncard">
        <div className="conncard__row">
          <span className="conncard__dot" aria-hidden="true" />
          <p className="conncard__title">No transcript yet</p>
          <Tag tone="warning">needs key</Tag>
        </div>
        <p className="conncard__note">
          Transcription runs through a provider you choose (Whisper-compatible). Word timings power
          karaoke captions.
        </p>
        <div className="conncard__actions">
          <Button variant="secondary" size="sm" disabled iconLeft={<IconMic size={13} />}>
            Transcribe audio
          </Button>
          <Button variant="ghost" size="sm" onClick={() => toast('Manual cue editing arrives with the caption model (M4).')}>
            Add cue
          </Button>
        </div>
      </div>

      <div className="panel-blockhead">
        <span className="t-eyebrow">Cues on the timeline</span>
        <span className="t-meta">{String(cues.length).padStart(2, '0')}</span>
      </div>
      <ul className="cuelist">
        {cues.map((cue) => (
          <li key={cue.id}>
            <button
              type="button"
              className="cuerow"
              onClick={() => toast('Cue editing arrives with the caption model (M4).')}
            >
              <span className="cuerow__time t-mono">{formatTimecode(cue.startSec, fps, false)}</span>
              <span className="cuerow__text">{cue.label.replace(/[“”]/g, '')}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="panelnote">
        Provider transcription is labelled as machine output in the caption editor; you edit every line
        before it is baked into the project.
      </p>
      <button type="button" className="panel-link" onClick={onOpenSettings}>
        Configure transcription provider <IconArrowRight size={11} />
      </button>
    </div>
  );
}

/* ------------------------------- Transitions ------------------------------ */

function TransitionsPanel() {
  const { toast } = useToast();
  const [value, setValue] = useState('cut');

  return (
    <div className="panelstack">
      <div className="panel-blockhead">
        <span className="t-eyebrow">Transition</span>
        <Tag tone="outline">video track</Tag>
      </div>
      <ul className="transitionlist" role="radiogroup" aria-label="Transition type">
        {MOCK_TRANSITIONS.map((transition) => (
          <li key={transition.id}>
            <button
              type="button"
              role="radio"
              aria-checked={value === transition.id}
              className={`transitionrow ${value === transition.id ? 'is-checked' : ''}`.trim()}
              onClick={() => setValue(transition.id)}
            >
              <span className="transitionrow__icon" aria-hidden="true">
                <IconTransition size={15} />
              </span>
              <span className="transitionrow__main">
                <span className="transitionrow__label">{transition.label}</span>
                <span className="transitionrow__note t-mono">{transition.note}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="panelnote">
        Select a clip edge in the timeline to apply. Durations are clamped to the available handles at
        render time.
      </p>
      <Button variant="secondary" size="sm" block onClick={() => toast('Applying transitions arrives with the editor core (M2).')}>
        Apply to selected clip
      </Button>
    </div>
  );
}
