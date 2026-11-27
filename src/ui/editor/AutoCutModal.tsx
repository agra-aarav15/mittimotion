/**
 * AutoCut modal:
 *   1. Instant Silence Remover (zero-API offline acoustic VAD + jump-cut punch-in)
 *   2. AI Smart Cut (chat-directed cut via configured DeepSeek/Gemini/CLI/Ollama)
 *
 * Never blocks the user with "No AI provider" when they want offline silence
 * removal or beat-synced jump cuts. Every edit applies as one undoable step.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, Field, Progress, Select, Slider, Tabs, Tag, Toggle, useToast } from '@/ui/primitives';
import { IconArrowRight, IconImport, IconScissors, IconWand, IconWaveform } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import {
  buildOfflineSilenceCutPlan,
  describeConstraints,
  runAutoCut,
  type AutoCutProgressEvent,
  type AutoCutResult,
  type AutoCutSource,
} from '@/ai/autocut';
import { createAutoCutRuntime } from '@/ai/autocut/runtime';
import { decodeWavPcm } from '@/ai/analysis/localWhisper';
import { readSourceBytes, sourceForAsset } from '@/media/source';
import { pickAndImportMedia } from '@/ui/media/pickAndImport';
import './autocut.css';

export interface AutoCutModalProps {
  open: boolean;
  onClose: () => void;
  /** navigate to Settings -> providers, for the no-provider state */
  onOpenProviders?: () => void;
}

type Mode = 'offline' | 'ai';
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

const PUNCH_IN_OPTIONS = [
  { value: '0', label: 'Off (no zoom cuts)' },
  { value: '2', label: 'Alternate every 2nd cut (1.12x)' },
  { value: '3', label: 'Every 3rd cut (1.12x)' },
  { value: '1', label: 'All kept clips (1.12x)' },
];

const STAGE_ORDER: AutoCutProgressEvent['stage'][] = ['analysing', 'transcribing', 'scoring', 'thinking', 'done'];

interface DecodedPcmState {
  assetId: string;
  channels: Float32Array[];
  sampleRate: number;
}

export function AutoCutModal({ open, onClose, onOpenProviders }: AutoCutModalProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);

  const [mode, setMode] = useState<Mode>('offline');

  // --- Offline Silence Remover state ---
  // The island VAD is adaptive, so an absolute dBFS gate is meaningless here: the
  // one honest knob is how far above the measured noise floor speech has to sit.
  const [speechGateDb, setSpeechGateDb] = useState(14);
  const [minSilenceSec, setMinSilenceSec] = useState(0.35);
  // How much of a cut pause survives, split 61/39 between the tail (before the
  // cut) and the lead (after it) to keep the traditional 0.11s/0.07s rhythm.
  const [pauseKeptSec, setPauseKeptSec] = useState(0.18);
  const [punchInEveryN, setPunchInEveryN] = useState('2');
  const [beatSync, setBeatSync] = useState(false);
  const [decodingAudio, setDecodingAudio] = useState(false);
  const [decodeError, setDecodeError] = useState<string | null>(null);
  const [decodedPcm, setDecodedPcm] = useState<DecodedPcmState | null>(null);

  // --- AI Smart Cut state ---
  const [phase, setPhase] = useState<Phase>('compose');
  const [instruction, setInstruction] = useState('');
  const [duration, setDuration] = useState('');
  const [result, setResult] = useState<AutoCutResult | null>(null);
  const [progress, setProgress] = useState<AutoCutProgressEvent | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  /** The longest video asset in the project. */
  const targetAsset = useMemo(() => {
    const videos = project.media.filter((asset) => asset.kind === 'video' && asset.duration > 0);
    if (videos.length === 0) return null;
    return videos.reduce((best, asset) => (asset.duration > best.duration ? asset : best), videos[0]);
  }, [project.media]);

  const source = useMemo<AutoCutSource | null>(() => {
    if (!targetAsset) return null;
    return { assetId: targetAsset.id, name: targetAsset.name, duration: targetAsset.duration };
  }, [targetAsset]);

  // Decode audio bytes once when modal opens in offline mode for instant slider previews.
  useEffect(() => {
    if (!open || !targetAsset) return;
    if (decodedPcm?.assetId === targetAsset.id) return;
    if (targetAsset.hasAudio === false) {
      setDecodeError('This video asset has no audio track to analyse.');
      setDecodedPcm(null);
      return;
    }

    let cancelled = false;
    setDecodingAudio(true);
    setDecodeError(null);

    void (async () => {
      try {
        const bytes = await readSourceBytes(sourceForAsset(targetAsset));
        if (cancelled) return;
        const wav = decodeWavPcm(bytes);
        if (wav) {
          setDecodedPcm({ assetId: targetAsset.id, ...wav });
          setDecodingAudio(false);
          return;
        }
        if (typeof OfflineAudioContext === 'undefined') {
          setDecodeError('Offline audio decoding is unavailable in this environment.');
          setDecodingAudio(false);
          return;
        }
        const ctx = new OfflineAudioContext(1, 1, 48_000);
        const audioBuffer = await ctx.decodeAudioData(bytes.slice(0));
        if (cancelled) return;
        const channels: Float32Array[] = [];
        for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
          channels.push(audioBuffer.getChannelData(ch));
        }
        setDecodedPcm({ assetId: targetAsset.id, channels, sampleRate: audioBuffer.sampleRate });
      } catch (err) {
        if (!cancelled) {
          setDecodeError(
            err instanceof Error
              ? `Could not decode audio: ${err.message}`
              : 'Could not decode audio for silence analysis.',
          );
        }
      } finally {
        if (!cancelled) setDecodingAudio(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [decodedPcm?.assetId, open, targetAsset]);

  // Live deterministic offline silence cut preview
  const offlinePreview = useMemo(() => {
    if (!source || !decodedPcm || decodedPcm.assetId !== source.assetId) return null;
    return buildOfflineSilenceCutPlan({
      project,
      source,
      pcm: { channels: decodedPcm.channels, sampleRate: decodedPcm.sampleRate },
      options: {
        speechOverFloorDb: speechGateDb,
        minSilenceSec,
        trimTailSec: pauseKeptSec * 0.61,
        trimLeadSec: pauseKeptSec * 0.39,
        punchInEveryN: Number.parseInt(punchInEveryN, 10) || 0,
        punchInScale: 1.12,
        beatSync,
      },
    });
  }, [beatSync, decodedPcm, minSilenceSec, pauseKeptSec, project, punchInEveryN, speechGateDb, source]);

  const resetAi = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase('compose');
    setResult(null);
    setProgress(null);
  }, []);

  useEffect(() => {
    if (!open) {
      resetAi();
      return;
    }
    if (mode === 'ai') {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(timer);
    }
  }, [mode, open, resetAi]);

  const runAi = useCallback(async () => {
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

  const cancelAi = useCallback(() => {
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

  const applyAiPlan = useCallback(() => {
    if (!result || !result.ok) return;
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

  const applyOfflinePlan = useCallback(() => {
    if (!offlinePreview) return;
    const applied = applyEditPlan(offlinePreview.plan);
    if (!applied.ok) {
      toast({ message: applied.issues[0] ?? 'Could not apply silence cut plan.', tone: 'danger' });
      return;
    }
    const { silencesRemoved, secondsSaved, keptDurationSec } = offlinePreview.stats;
    toast({
      message:
        silencesRemoved > 0
          ? `Removed ${silencesRemoved} silences (${secondsSaved.toFixed(1)}s saved) — kept ${keptDurationSec.toFixed(1)}s. Undo once to revert.`
          : `Kept ${keptDurationSec.toFixed(1)}s on timeline.`,
      tone: 'success',
    });
    onClose();
  }, [applyEditPlan, offlinePreview, onClose, toast]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (mode === 'offline' && offlinePreview) {
          applyOfflinePlan();
        } else if (mode === 'ai' && phase === 'compose' && source && instruction.trim()) {
          void runAi();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [applyOfflinePlan, close, instruction, mode, offlinePreview, open, phase, runAi, source]);

  const stageIndex = progress ? STAGE_ORDER.indexOf(progress.stage) : -1;

  return (
    <Dialog open={open} onClose={close} title="" width={880} hideClose className="acut-dialog">
      <div className="acut" role="region" aria-label="AutoCut">
        <header className="acut__head">
          <div className="acut__titles">
            <span className="acut__kicker t-mono">Auto cut</span>
            <h2 className="acut__title">
              {mode === 'offline' ? 'Instant Offline Silence Remover' : 'Tell the editor what you want'}
            </h2>
            <p className="acut__sub">
              {mode === 'offline'
                ? 'Zero-API acoustic VAD detects dead air, closes timeline gaps seamlessly, and adds optional 1.12x jump-cut punch-ins — completely offline.'
                : 'AutoCut reads shots, speech and audio energy, then cuts to your instruction via your configured AI provider. One undo takes it back.'}
            </p>
          </div>
          <div className="acut__head-tags">
            <Tag tone="neutral">{source ? source.name : 'no video yet'}</Tag>
            {source ? <Tag tone="outline">{Math.round(source.duration)}s source</Tag> : null}
          </div>
        </header>

        <Tabs
          ariaLabel="AutoCut mode"
          variant="segmented"
          value={mode}
          onChange={(id) => setMode(id as Mode)}
          items={[
            { id: 'offline', label: 'Instant Silence Remover (Offline)', icon: <IconWaveform size={13} /> },
            { id: 'ai', label: 'AI Smart Cut', icon: <IconWand size={13} /> },
          ]}
        />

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

        {/* ================================================================ */}
        {/* OFFLINE SILENCE REMOVER MODE                                     */}
        {/* ================================================================ */}
        {mode === 'offline' && source ? (
          <div className="acut__stage">
            {decodingAudio ? (
              <div className="acut__working">
                <div className="acut__spinner" aria-hidden="true" />
                <div>
                  <p className="acut__working-title">Analysing audio waveform locally…</p>
                  <p className="acut__working-note">
                    Decoding PCM frames in memory — no network or API key required.
                  </p>
                </div>
              </div>
            ) : decodeError ? (
              <div className="acut__notice acut__notice--error">
                <p className="acut__notice-title">Audio analysis unavailable</p>
                <p className="acut__notice-body">{decodeError}</p>
              </div>
            ) : null}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
              <Slider
                label="Speech gate above noise floor"
                value={speechGateDb}
                min={6}
                max={24}
                step={1}
                format={(v) => `+${v} dB`}
                onChange={setSpeechGateDb}
              />
              <Slider
                label="Minimum pause (s)"
                value={minSilenceSec}
                min={0.15}
                max={1.5}
                step={0.05}
                format={(v) => `${v.toFixed(2)}s`}
                onChange={setMinSilenceSec}
              />
              <Slider
                label="Pause kept after a cut"
                value={pauseKeptSec}
                min={0.1}
                max={0.5}
                step={0.02}
                format={(v) => `${v.toFixed(2)}s`}
                onChange={setPauseKeptSec}
              />
              <Field label="Jump-cut punch-in zoom">
                <Select
                  ariaLabel="Jump-cut punch-in zoom"
                  value={punchInEveryN}
                  onChange={setPunchInEveryN}
                  options={PUNCH_IN_OPTIONS}
                />
              </Field>
            </div>

            <Toggle
              checked={beatSync}
              onChange={setBeatSync}
              label="Beat-sync cut boundaries"
              description="Gently snap speech cut points to nearby detected amplitude onsets (±0.12s)"
            />

            {offlinePreview ? (
              <div className="acut__summary">
                <div className="acut__stats">
                  <div className="acut__stat">
                    <span className="acut__stat-value">{offlinePreview.stats.silencesRemoved}</span>
                    <span className="acut__stat-label t-mono">silences removed</span>
                  </div>
                  <div className="acut__stat">
                    <span className="acut__stat-value">{offlinePreview.stats.secondsSaved.toFixed(1)}s</span>
                    <span className="acut__stat-label t-mono">dead air saved</span>
                  </div>
                  <div className="acut__stat">
                    <span className="acut__stat-value">{offlinePreview.stats.keptDurationSec.toFixed(1)}s</span>
                    <span className="acut__stat-label t-mono">kept duration</span>
                  </div>
                  <div className="acut__stat">
                    <span className="acut__stat-value">{offlinePreview.stats.segmentsKept}</span>
                    <span className="acut__stat-label t-mono">
                      clips ({offlinePreview.stats.punchInCount} punch-in)
                    </span>
                  </div>
                </div>

                {/* Live visual preview bar of kept speech vs cut silences */}
                <div
                  aria-label="Silence removal preview bar"
                  style={{
                    position: 'relative',
                    height: '12px',
                    borderRadius: '6px',
                    background: 'var(--surface-3)',
                    overflow: 'hidden',
                    border: '1px solid var(--line)',
                  }}
                >
                  {offlinePreview.segments.map((seg, i) => {
                    const leftPct = (seg.inStart / Math.max(0.01, source.duration)) * 100;
                    const widthPct = ((seg.inEnd - seg.inStart) / Math.max(0.01, source.duration)) * 100;
                    return (
                      <span
                        key={i}
                        style={{
                          position: 'absolute',
                          top: 0,
                          bottom: 0,
                          left: `${leftPct}%`,
                          width: `${Math.max(0.5, widthPct)}%`,
                          background: seg.punchIn ? '#ff6a1a' : 'var(--accent)',
                          opacity: 0.9,
                        }}
                      />
                    );
                  })}
                </div>

                <p className="acut__model t-mono">{offlinePreview.plan.summary}</p>
              </div>
            ) : null}

            {offlinePreview?.warnings.length ? (
              <ul className="acut__warnings">
                {offlinePreview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}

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
                iconLeft={<IconScissors size={14} />}
                disabled={!offlinePreview || decodingAudio}
                onClick={applyOfflinePlan}
              >
                Remove Silences & Apply
              </Button>
            </footer>
          </div>
        ) : null}

        {/* ================================================================ */}
        {/* AI SMART CUT MODE                                                */}
        {/* ================================================================ */}
        {mode === 'ai' && phase === 'compose' && source ? (
          <div className="acut__stage">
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
                onClick={() => void runAi()}
              >
                Run AI AutoCut
              </Button>
            </footer>
          </div>
        ) : null}

        {mode === 'ai' && phase === 'working' ? (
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
              <Button variant="ghost" size="sm" onClick={cancelAi}>
                Stop
              </Button>
            </footer>
          </div>
        ) : null}

        {mode === 'ai' && phase === 'review' && result ? (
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
                  <Button variant="ghost" size="sm" onClick={resetAi}>
                    Discard
                  </Button>
                  <Button variant="primary" size="sm" iconLeft={<IconScissors size={14} />} onClick={applyAiPlan}>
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
                  <Button
                    variant="secondary"
                    size="sm"
                    iconLeft={<IconWaveform size={14} />}
                    onClick={() => {
                      resetAi();
                      setMode('offline');
                    }}
                  >
                    Use Instant Silence Remover
                  </Button>
                  <Button variant="ghost" size="sm" onClick={resetAi}>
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
