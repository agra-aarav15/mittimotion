/**
 * AI Reel Studio — the blank-project path.
 *
 * One prompt (and nothing else) compiles a complete multi-scene motion reel
 * through the 4-stage Motion Reel Compiler. No imported media, no timeline
 * clips and no API key are required: the compiler's deterministic Scene-DSL
 * fallback guarantees a finished reel either way.
 *
 * The Starter Showcases exist for the same reason — an instant, inspectable,
 * exportable demo the moment the app opens. Selecting one is a single undoable
 * transaction.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { runMotionCompiler } from '@/ai/motionCompiler';
import type {
  MotionCompilerProgress,
  MotionCompilerResult,
  MotionEngineChoice,
  MotionReelAspect,
} from '@/ai/motionCompiler';
import {
  CUSTOM_SCENE_TEMPLATE_ID,
  type AddMotionOp,
  type MotionSceneSpec,
} from '@/core/types';
import { useEditorStore } from '@/core/store';
import {
  PROGRAMMATIC_PRESETS,
  getProgrammaticPreset,
  showcaseSceneSpecForPreset,
} from '@/motion/presets/programmaticPresets';
import { Button, Field, TextArea, useToast } from '@/ui/primitives';
import { IconAlert, IconCheck, IconInfo, IconPlay, IconWand } from '@/ui/icons';
import './AiDirectorPanel.css';

/** Reels a user can ask for without typing. */
const QUICK_PROMPTS: readonly string[] = [
  'SaaS product launch, punchy 15s, bold kinetic type',
  'Developer CLI walkthrough with a terminal window',
  'Startup metrics bento with animated counters',
  'Kinetic manifesto, high contrast, fast cuts',
];

const DURATIONS: readonly number[] = [10, 15, 30, 45, 60];

const ASPECTS: ReadonlyArray<{ id: MotionReelAspect; label: string }> = [
  { id: '9:16', label: '9:16' },
  { id: '16:9', label: '16:9' },
  { id: '1:1', label: '1:1' },
];

const ENGINES: ReadonlyArray<{ id: MotionEngineChoice; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto Hybrid', hint: 'Let the compiler pick per scene' },
  { id: 'code-sdk', label: 'Code SDK', hint: 'Multi-file JavaScript scenes' },
  { id: 'scene-dsl', label: 'Scene DSL', hint: 'Deterministic declarative scenes' },
];

/** The four visible compiler stages, in order. */
const STAGES: ReadonlyArray<{ id: MotionCompilerProgress['stage']; label: string }> = [
  { id: 'beat-sheet', label: 'Beat sheet' },
  { id: 'theme', label: 'Design tokens' },
  { id: 'scenes', label: 'Scene scripts' },
  { id: 'validate', label: 'Frame verification & self-repair' },
];

function stageIndex(stage: MotionCompilerProgress['stage']): number {
  if (stage === 'repair') return 3;
  if (stage === 'done') return STAGES.length;
  const found = STAGES.findIndex((entry) => entry.id === stage);
  return found < 0 ? 0 : found;
}

/* ---------------------------------------------------------------------------
 * Starter Showcases
 *
 * The gallery is the real `PROGRAMMATIC_PRESETS` catalogue (four multi-scene
 * reels, two of which also ship a Scene-DSL variant). Selecting one is a single
 * undoable transaction; the Scene-DSL variants demonstrate Mode 1 on the same
 * card when the preset exposes one.
 * ------------------------------------------------------------------------- */

interface ShowcaseCard {
  id: string;
  title: string;
  description: string;
  engine: 'code-sdk' | 'scene-dsl';
  durationSec: number;
  sceneDsl?: MotionSceneSpec;
}

function showcaseCards(): ShowcaseCard[] {
  return PROGRAMMATIC_PRESETS.map((preset) => ({
    id: preset.id,
    title: preset.title,
    description: preset.description,
    engine: preset.engine,
    durationSec: preset.durationSec,
    sceneDsl: showcaseSceneSpecForPreset(preset.id),
  }));
}

/* ---------------------------------------------------------------------------
 * Panel
 * ------------------------------------------------------------------------- */

export interface MotionReelStudioPanelProps {
  playhead: number;
  fps: number;
  /** prompt handed down from the AI Director or a shell intent */
  initialPrompt?: string;
  /** re-applies `initialPrompt` when the shell repeats the request */
  promptNonce?: number;
  /** jump to Code Studio after a reel has been generated */
  onOpenCodeStudio?: () => void;
}

export function MotionReelStudioPanel({
  playhead,
  fps,
  initialPrompt,
  promptNonce,
  onOpenCodeStudio,
}: MotionReelStudioPanelProps) {
  const { toast } = useToast();
  const applyOps = useEditorStore((s) => s.applyOps);

  const [prompt, setPrompt] = useState(initialPrompt ?? '');
  const [duration, setDuration] = useState(15);
  const [aspect, setAspect] = useState<MotionReelAspect>('9:16');
  const [engine, setEngine] = useState<MotionEngineChoice>('auto');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<MotionCompilerProgress | null>(null);
  const [result, setResult] = useState<MotionCompilerResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // A shell intent (or the AI Director) can push a new prompt in; the nonce is
  // what makes a repeated request with identical text apply again.
  useEffect(() => {
    if (promptNonce === undefined || initialPrompt === undefined) return;
    setPrompt(initialPrompt);
  }, [promptNonce, initialPrompt]);

  const activeStage = progress ? stageIndex(progress.stage) : -1;
  const percent = Math.round((progress?.progress ?? 0) * 100);

  const generate = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text) {
        toast('Describe the reel you want first.');
        return;
      }
      setBusy(true);
      setFailure(null);
      setResult(null);
      setProgress({ stage: 'beat-sheet', progress: 0, detail: 'Starting the compiler' });
      try {
        const compiled = await runMotionCompiler(
          {
            prompt: text,
            durationSec: duration,
            aspect,
            engine,
            context: { hasFootage: false, notes: `Reel studio · ${fps}fps timeline` },
          },
          { onProgress: (next) => setProgress(next) },
        );

        // The compiler always returns a complete reel; `ops` is exactly what we
        // place, and it is one undoable transaction on the timeline.
        const applied = applyOps('Generate motion reel', compiled.ops);
        setResult(compiled);
        setProgress({ stage: 'done', progress: 1, detail: 'Reel ready' });

        if (!applied.changed) {
          toast({ message: 'The reel compiled but the timeline rejected the clips.', tone: 'danger' });
          return;
        }
        toast({
          message: `Added ${compiled.ops.length} scene${compiled.ops.length === 1 ? '' : 's'} — undo once to remove the reel.`,
          tone: 'success',
        });
      } catch (error) {
        setProgress(null);
        const message = error instanceof Error ? error.message : String(error);
        setFailure(message);
        toast({ message: `The reel could not be compiled: ${message}`, tone: 'danger' });
      } finally {
        setBusy(false);
      }
    },
    [applyOps, aspect, duration, engine, fps, toast],
  );

  const loadShowcase = useCallback(
    (card: ShowcaseCard, variant: 'module' | 'scene-dsl') => {
      const preset = getProgrammaticPreset(card.id);
      const instance = preset?.build();
      const sceneSpec = variant === 'scene-dsl' ? card.sceneDsl : instance?.sceneSpec;
      if (variant === 'scene-dsl' && !sceneSpec) {
        toast({ message: 'This showcase has no Scene-DSL variant.', tone: 'default' });
        return;
      }
      const op: AddMotionOp = {
        op: 'add_motion',
        templateId:
          variant === 'scene-dsl'
            ? CUSTOM_SCENE_TEMPLATE_ID
            : instance?.templateId ?? CUSTOM_SCENE_TEMPLATE_ID,
        start: Math.max(0, playhead),
        duration: card.durationSec,
        params: instance?.params,
        sceneSpec,
        scriptModule: variant === 'module' ? instance?.scriptModule : undefined,
        label: card.title,
      };
      const applied = applyOps('Load showcase reel', [op]);
      if (!applied.changed) {
        toast({ message: 'The showcase could not be placed on the timeline.', tone: 'danger' });
        return;
      }
      toast({ message: `${card.title} added — undo once to remove it.`, tone: 'success' });
    },
    [applyOps, playhead, toast],
  );

  const cards = useMemo(showcaseCards, []);
  const stages = useMemo(() => STAGES.map((entry, index) => ({ ...entry, index })), []);

  return (
    <div className="panelstack">
      <Field
        label="Describe the reel"
        htmlFor="reel-prompt"
        hint="No footage needed — the compiler writes the scenes, then verifies every frame."
      >
        <TextArea
          id="reel-prompt"
          rows={3}
          placeholder="Make a 15s punchy launch reel, bold kinetic type, warm terracotta accent..."
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </Field>

      <div className="chips" role="group" aria-label="Prompt ideas">
        {QUICK_PROMPTS.map((idea) => (
          <button key={idea} type="button" className="chip" onClick={() => setPrompt(idea)}>
            {idea.length > 34 ? `${idea.slice(0, 33)}…` : idea}
          </button>
        ))}
      </div>

      <div className="panel-blockhead">
        <span className="t-eyebrow">Duration</span>
        <span className="t-mono">{duration}s</span>
      </div>
      <div className="chips" role="radiogroup" aria-label="Reel duration">
        {DURATIONS.map((seconds) => (
          <button
            key={seconds}
            type="button"
            role="radio"
            aria-checked={duration === seconds}
            className={`chip ${duration === seconds ? 'is-checked' : ''}`.trim()}
            onClick={() => setDuration(seconds)}
          >
            {seconds}s
          </button>
        ))}
      </div>

      <div className="panel-blockhead">
        <span className="t-eyebrow">Aspect ratio</span>
      </div>
      <div className="edpanel__seg" role="radiogroup" aria-label="Reel aspect ratio">
        {ASPECTS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="radio"
            aria-checked={aspect === entry.id}
            className={`edpanel__seg-btn ${aspect === entry.id ? 'is-active' : ''}`.trim()}
            onClick={() => setAspect(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="panel-blockhead">
        <span className="t-eyebrow">Engine</span>
      </div>
      <div className="edpanel__seg" role="radiogroup" aria-label="Compiler engine">
        {ENGINES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="radio"
            aria-checked={engine === entry.id}
            title={entry.hint}
            className={`edpanel__seg-btn ${engine === entry.id ? 'is-active' : ''}`.trim()}
            onClick={() => setEngine(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="aidirector__row">
        <Button
          variant="primary"
          size="sm"
          iconLeft={<IconWand size={14} />}
          disabled={busy}
          onClick={() => void generate(prompt)}
        >
          {busy ? 'Compiling...' : 'Generate reel'}
        </Button>
        {result ? (
          <Button variant="ghost" size="sm" onClick={() => void generate(prompt)} disabled={busy}>
            Rebuild
          </Button>
        ) : null}
      </div>

      {busy || progress ? (
        <div className="aidirector__notice" role="status">
          <IconInfo size={14} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
            <p>
              {progress?.detail ?? 'Compiling'}
              {progress && progress.stage !== 'done' ? ` · ${percent}%` : ''}
            </p>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label="Reel compilation progress"
              style={{ height: 3, background: 'var(--line)', borderRadius: 2, overflow: 'hidden' }}
            >
              <span style={{ display: 'block', height: 3, width: `${percent}%`, background: 'var(--accent)' }} />
            </div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
              {stages.map((entry) => {
                const state = entry.index < activeStage ? 'done' : entry.index === activeStage ? 'active' : 'todo';
                return (
                  <li key={entry.id} className="t-mono" style={{ fontSize: 10, opacity: state === 'todo' ? 0.5 : 1 }}>
                    {state === 'done' ? '✓' : state === 'active' ? '▸' : '·'} Stage {entry.index + 1}: {entry.label}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : null}

      {failure ? (
        <div className="aidirector__issue" role="alert">
          <p className="aidirector__issue-title">Reel compiler</p>
          <p className="aidirector__issue-body">{failure}</p>
        </div>
      ) : null}

      {result ? (
        <div className="aidirector__plan">
          <div className="aidirector__plan-head">
            <span className="t-eyebrow">Compiled reel</span>
            <span className="t-mono">{result.engine}</span>
          </div>
          <p className="aidirector__plan-summary">{result.title}</p>
          <p className="panelnote">
            {result.scenes.length} scenes · {result.providerSummary}
            {result.fallbackScenes > 0
              ? ` · ${result.fallbackScenes} scene${result.fallbackScenes === 1 ? '' : 's'} from the deterministic DSL fallback`
              : ' · every scene verified'}
          </p>
          {result.warnings.length > 0 ? (
            <ul className="aidirector__notes">
              {result.warnings.slice(0, 4).map((warning) => (
                <li key={warning} className="t-mono">
                  {warning}
                </li>
              ))}
            </ul>
          ) : (
            <p className="panelnote" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <IconCheck size={13} /> Verified at {fps}fps · 0 errors
            </p>
          )}
          <div className="aidirector__plan-actions">
            <Button
              variant="ghost"
              size="sm"
              iconLeft={<IconPlay size={13} />}
              onClick={() => onOpenCodeStudio?.()}
            >
              Open in Code Studio
            </Button>
          </div>
        </div>
      ) : null}

      <div className="panel-blockhead">
        <span className="t-eyebrow">Starter showcases</span>
        <span className="t-meta">{cards.length} reels</span>
      </div>
      <p className="panelnote">
        Load a finished multi-scene reel in one click — no API key, no footage. Each is one undoable edit, and every
        parameter stays editable in the Inspector. Reels with a Scene-DSL variant carry a second button.
      </p>
      <div className="aidirector__actions">
        {cards.map((card) => (
          <div key={card.id} className="aidirector__preset">
            <button
              type="button"
              className="aidirector__preset-head"
              onClick={() => loadShowcase(card, 'module')}
              disabled={busy}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', textAlign: 'left' }}
            >
              <span className="aidirector__preset-name">{card.title}</span>
              <span className="t-mono">{card.durationSec}s · {card.engine}</span>
            </button>
            <span className="aidirector__preset-desc">{card.description}</span>
            {card.sceneDsl ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => loadShowcase(card, 'scene-dsl')}
              >
                Load Scene-DSL variant
              </Button>
            ) : null}
          </div>
        ))}
      </div>

      {failure ? null : (
        <p className="panelnote" style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
          <IconAlert size={13} />
          Reels are placed on an overlay track at the playhead. Undo removes the whole reel in one step.
        </p>
      )}
    </div>
  );
}
