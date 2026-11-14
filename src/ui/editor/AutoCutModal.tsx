/**
 * AutoCut modal: "cut this long video for me".
 *
 * Three honest stages in one surface:
 *   1. Compose  — a large instruction box, example chips, a target length.
 *   2. Working  — staged progress driven by real engine callbacks, never a timer.
 *   3. Review   — clip count, output length, the model's rationale, real warnings,
 *                 then Apply (one undoable step) or Discard.
 *
 * The run itself is `runAutoCut` from @/ai/autocut. If there is no provider, no
 * media, or the model returns nothing usable, this modal says so and applies
 * nothing. It never fabricates an edit.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, Field, Progress, Select, Tag, useToast } from '@/ui/primitives';
import { IconArrowRight, IconImport, IconScissors, IconWand } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import { runAutoCut, describeConstraints, type AutoCutProgressEvent, type AutoCutResult, type AutoCutSource } from '@/ai/autocut';
import { createAutoCutRuntime } from '@/ai/autocut/runtime';
import { pickAndImportMedia } from '@/ui/media/pickAndImport';
import './autocut.css';

export interface AutoCutModalProps {
  open: boolean;
  onClose: () => void;
  /** navigate to Settings -> providers, for the no-provider state */
  onOpenProviders?: () => void;
}

type Phase = 'compose' | 'working' | 'review';

const EXAMPLES = [
  'Cut me a 60s reel of the best parts',
  'Remove every silence and filler word',
  'Make a punchy 30s teaser',
  'Keep only the strongest quotes',
];

const DURATION_OPTIONS = [
  { value: '', label: 'Let the model decide' },
  { value: '15', label: '15 seconds' },
  { value: '30', label: '30 seconds' },
  { value: '45', label: '45 seconds' },
  { value: '60', label: '60 seconds' },
  { value: '90', label: '90 seconds' },
  { value: '120', label: '2 minutes' },
  { value: '180', label: '3 minutes' },
];

const STAGE_ORDER: AutoCutProgressEvent['stage'][] = ['analysing', 'transcribing', 'scoring', 'thinking', 'done'];

export function AutoCutModal({ open, onClose, onOpenProviders }: AutoCutModalProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);

  const [phase, setPhase] = useState<Phase>('compose');
  const [instruction, setInstruction] = useState('');
  const [duration, setDuration] = useState('');
  const [result, setResult] = useState<AutoCutResult | null>(null);
  const [progress, setProgress] = useState<AutoCutProgressEvent | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  /** The long source this cut is about: the longest video in the project. */
  const source = useMemo<AutoCutSource | null>(() => {
    const videos = project.media.filter((asset) => asset.kind === 'video' && asset.duration > 0);
    if (videos.length === 0) return null;
    const longest = videos.reduce((best, asset) => (asset.duration > best.duration ? asset : best), videos[0]);
    return { assetId: longest.id, name: longest.name, duration: longest.duration };
  }, [project.media]);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase('compose');
    setResult(null);
    setProgress(null);
  }, []);

  useEffect(() => {
    if (!open) {
      reset();
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open, reset]);

  const run = useCallback(async () => {
    if (!source) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('working');
    setResult(null);
    setProgress({ stage: 'analysing', message: 'Starting', progress: 0.05 });

    const runtime = createAutoCutRuntime({
      project,
      source,
      signal: controller.signal,
      onProgress: (event) => setProgress(event),
    });

    const parsedDuration = duration ? Number.parseInt(duration, 10) : undefined;
    const outcome = await runAutoCut(
      {
        instruction,
        ...(parsedDuration ? { targetDurationSec: parsedDuration } : {}),
      },
      project,
      source,
      runtime,
    );

    abortRef.current = null;
    setResult(outcome);
    setPhase('review');
    if (outcome.ok) {
      toast({ message: `AutoCut planned ${outcome.plan.ops.length} operations.`, tone: 'success' });
    }
  }, [duration, instruction, project, source, toast]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase('compose');
    setProgress(null);
    setResult(null);
  }, []);

  const close = useCallback(() => {
    if (phase === 'working') {
      abortRef.current?.abort();
      abortRef.current = null;
    }
    onClose();
  }, [onClose, phase]);

  const apply = useCallback(() => {
    if (!result || !result.ok) return;
    // One command -> one undo step. Ctrl+Z restores the pre-AutoCut project.
    const applied = applyEditPlan(result.plan);
    if (!applied.ok) {
      toast({ message: applied.issues[0] ?? 'The plan could not be applied.', tone: 'danger' });
      return;
    }
    toast({
      message: `AutoCut applied — ${result.estimatedOutputSec}s across ${applied.createdClipIds.length} clips. Undo once to revert.`,
      tone: 'success',
    });
    onClose();
  }, [applyEditPlan, onClose, result, toast]);

  // Escape closes, Cmd/Ctrl+Enter submits.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && phase === 'compose') {
        event.preventDefault();
        void run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, open, phase, run]);

  const stageIndex = progress ? STAGE_ORDER.indexOf(progress.stage) : -1;

  return (
    <Dialog open={open} onClose={close} title="" width={880} hideClose className="acut-dialog">
      <div className="acut" role="region" aria-label="AutoCut">
        <header className="acut__head">
          <div className="acut__titles">
            <span className="acut__kicker t-mono">Auto cut</span>
            <h2 className="acut__title">Tell the editor what you want</h2>
            <p className="acut__sub">
              AutoCut reads the whole video — shots, speech and audio energy — then cuts it to your instruction.
              You review the plan before anything touches the timeline, and one undo takes it back.
            </p>
          </div>
          <div className="acut__head-tags">
            <Tag tone="neutral">{source ? source.name : 'no video yet'}</Tag>
            {source ? <Tag tone="outline">{Math.round(source.duration)}s source</Tag> : null}
          </div>
        </header>

        {/* ---------------------------------------------------------- compose */}
        {phase === 'compose' ? (
          <div className="acut__stage">
            {!source ? (
              <div className="acut__notice">
                <p className="acut__notice-title">AutoCut needs a video</p>
                <p className="acut__notice-body">
                  Import a clip first — AutoCut works on the longest video in the project.
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  iconLeft={<IconImport size={14} />}
                  onClick={() => void pickAndImportMedia()}
                >
                  Import footage
                </Button>
              </div>
            ) : null}

            <Field label="What should the cut do?" htmlFor="acut-instruction">
              <textarea
                id="acut-instruction"
                ref={inputRef}
                className="mm-textarea acut__input"
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                placeholder="Cut me a 60s reel of the best parts…"
                rows={4}
              />
            </Field>

            <div className="acut__chips" role="group" aria-label="Example instructions">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="acut__chip"
                  onClick={() => {
                    setInstruction(example);
                    inputRef.current?.focus();
                  }}
                >
                  {example}
                </button>
              ))}
            </div>

            <Field label="Target length" htmlFor="acut-duration" hint="Picked up from the instruction too.">
              <Select
                id="acut-duration"
                value={duration}
                onChange={(value) => setDuration(value)}
                options={DURATION_OPTIONS}
              />
            </Field>

            <footer className="acut__foot">
              <span className="acut__hint">
                Press <kbd className="acut__kbd">Ctrl</kbd> + <kbd className="acut__kbd">Enter</kbd> to apply
              </span>
              <Button variant="ghost" size="sm" onClick={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                iconLeft={<IconWand size={14} />}
                disabled={!source || instruction.trim().length === 0}
                onClick={() => void run()}
              >
                Run AutoCut
              </Button>
            </footer>
          </div>
        ) : null}

        {/* ---------------------------------------------------------- working */}
        {phase === 'working' ? (
          <div className="acut__stage acut__stage--working">
            <div className="acut__working">
              <div className="acut__spinner" aria-hidden="true" />
              <div>
                <p className="acut__working-title">{progress?.message ?? 'Working…'}</p>
                <p className="acut__working-note">
                  Every step below is real work on your machine. Long sources take a minute.
                </p>
              </div>
            </div>

            <Progress value={Math.round((progress?.progress ?? 0) * 100)} label="AutoCut progress" />

            <ol className="acut__stages">
              {STAGE_ORDER.slice(0, 4).map((stage, index) => {
                const state = stageIndex > index ? 'done' : stageIndex === index ? 'active' : 'todo';
                const labels: Record<string, string> = {
                  analysing: 'Analyse audio and shots',
                  transcribing: 'Read the transcript',
                  scoring: 'Score candidate moments',
                  thinking: 'Plan the cut',
                };
                return (
                  <li key={stage} className={`acut__stage-row is-${state}`}>
                    <span className="acut__stage-dot" aria-hidden="true" />
                    <span>{labels[stage]}</span>
                  </li>
                );
              })}
            </ol>

            <footer className="acut__foot">
              <Button variant="ghost" size="sm" onClick={cancel}>
                Stop
              </Button>
            </footer>
          </div>
        ) : null}

        {/* ----------------------------------------------------------- review */}
        {phase === 'review' && result ? (
          <div className="acut__stage">
            {result.ok ? (
              <>
                <div className="acut__summary">
                  <div className="acut__stats">
                    <div className="acut__stat">
                      <span className="acut__stat-value">{result.plan.ops.length}</span>
                      <span className="acut__stat-label t-mono">operations</span>
                    </div>
                    <div className="acut__stat">
                      <span className="acut__stat-value">{result.estimatedOutputSec}s</span>
                      <span className="acut__stat-label t-mono">output length</span>
                    </div>
                    <div className="acut__stat">
                      <span className="acut__stat-value">{result.analysis.moments.length}</span>
                      <span className="acut__stat-label t-mono">moments scored</span>
                    </div>
                  </div>
                  <p className="acut__model t-mono">
                    {result.usedProvider} · {result.usedModel} · {describeConstraints(result.constraints)}
                  </p>
                </div>

                <div className="acut__rationale">
                  <p className="acut__rationale-label t-mono">Why this cut</p>
                  <p>{result.rationale}</p>
                </div>

                {result.warnings.length > 0 ? (
                  <ul className="acut__warnings">
                    {result.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                ) : null}

                <footer className="acut__foot">
                  <Button variant="ghost" size="sm" onClick={reset}>
                    Discard
                  </Button>
                  <Button variant="primary" size="sm" iconLeft={<IconScissors size={14} />} onClick={apply}>
                    Apply and close
                  </Button>
                </footer>
              </>
            ) : (
              <>
                <div className="acut__notice acut__notice--error">
                  <p className="acut__notice-title">
                    {result.kind === 'no-provider' ? 'No AI provider yet' : 'AutoCut could not finish'}
                  </p>
                  <p className="acut__notice-body">{result.message}</p>
                  {result.detail ? <p className="acut__notice-detail t-mono">{result.detail}</p> : null}
                </div>

                {result.warnings.length > 0 ? (
                  <ul className="acut__warnings">
                    {result.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                ) : null}

                <footer className="acut__foot">
                  <Button variant="ghost" size="sm" onClick={reset}>
                    Try again
                  </Button>
                  {result.action ? (
                    <Button
                      variant="primary"
                      size="sm"
                      iconLeft={<IconArrowRight size={14} />}
                      onClick={() => {
                        if (result.action?.target === 'settings-providers') onOpenProviders?.();
                        else void pickAndImportMedia();
                        onClose();
                      }}
                    >
                      {result.action.label}
                    </Button>
                  ) : null}
                </footer>
              </>
            )}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export default AutoCutModal;