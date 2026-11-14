/**
 * Vibe panel: describe or pick a vibe, review the plan, apply it in one step.
 *
 * Honest by construction: the plan is built by `planVibe` from the real project
 * (real clip count, real pacing, real warnings) and applied through the normal
 * undoable transaction path. Nothing here claims work it did not do: if there is
 * no music bed, it says so; if beats are missing, it says that too.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Field, Select, Tag, TextInput, Toggle, useToast } from '@/ui/primitives';
import { IconArrowRight, IconWand } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import { applyGrade } from '@/core/render/grade';
import { VIBES, matchVibe } from '@/core/catalog/vibes';
import type { VibeDef } from '@/core/catalog/types';
import { planVibe } from '@/core/vibe';
import './VibePanel.css';

export interface VibePanelProps {
  playhead: number;
  /** beats already detected for this project, if any */
  beats?: number[];
}

const DURATION_OPTIONS = [
  { value: '', label: 'Keep the natural length' },
  { value: '15', label: '15 second cut' },
  { value: '30', label: '30 second cut' },
  { value: '60', label: '60 second cut' },
  { value: '90', label: '90 second cut' },
  { value: '180', label: '3 minute cut' },
];

const INTENSITY_OPTIONS = [
  { value: '0.5', label: 'Subtle — 50%' },
  { value: '0.75', label: 'Medium — 75%' },
  { value: '1', label: 'Full — 100%' },
];

const SWATCH_WIDTH = 96;
const SWATCH_HEIGHT = 54;

/** One graded swatch per vibe id: the reference frame never changes. */
const swatchCache = new Map<string, ImageData>();

/**
 * Neutral cinematic reference: a black → mid-grey → white tonal ramp with a
 * shadow, sky and skin patch, so a grade's direction reads at tile size.
 */
function paintReference(ctx: CanvasRenderingContext2D): void {
  for (let x = 0; x < SWATCH_WIDTH; x += 1) {
    const value = Math.round(8 + (x / (SWATCH_WIDTH - 1)) * 240);
    ctx.fillStyle = `rgb(${value}, ${value}, ${value})`;
    ctx.fillRect(x, 0, 1, SWATCH_HEIGHT);
  }
  // Shadow: near-black cool patch, lower left.
  ctx.fillStyle = 'rgb(24, 27, 32)';
  ctx.fillRect(6, 28, 26, 20);
  // Sky: muted daylight blue, upper middle.
  ctx.fillStyle = 'rgb(118, 150, 186)';
  ctx.fillRect(36, 6, 24, 18);
  // Skin: mid warm tone, upper right.
  ctx.fillStyle = 'rgb(198, 154, 124)';
  ctx.fillRect(64, 6, 26, 18);
}

/**
 * Paint (or blit the cached) swatch for one vibe: the real grade pipeline runs
 * over the reference pixels, so the tile shows what applying the vibe does.
 */
function paintVibeSwatch(canvas: HTMLCanvasElement, vibe: VibeDef): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const cached = swatchCache.get(vibe.id);
  if (cached) {
    try {
      ctx.putImageData(cached, 0, 0);
      return;
    } catch {
      swatchCache.delete(vibe.id);
    }
  }
  paintReference(ctx);
  applyGrade(ctx, SWATCH_WIDTH, SWATCH_HEIGHT, vibe.grade);
  try {
    swatchCache.set(vibe.id, ctx.getImageData(0, 0, SWATCH_WIDTH, SWATCH_HEIGHT));
  } catch {
    // Caching is an optimisation; a context that cannot read pixels still draws.
  }
}

function VibeSwatch({ vibe }: { vibe: VibeDef }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    paintVibeSwatch(canvas, vibe);
  }, [vibe]);
  return (
    <canvas
      ref={canvasRef}
      className="vibe__swatch-canvas"
      width={SWATCH_WIDTH}
      height={SWATCH_HEIGHT}
    />
  );
}

export function VibePanel({ playhead, beats }: VibePanelProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const selection = useEditorStore((s) => s.selection);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);

  const [prompt, setPrompt] = useState('');
  const [selectedId, setSelectedId] = useState<string>(VIBES[0]?.id ?? '');
  const [matched, setMatched] = useState<{ id: string; reason: string } | null>(null);
  const [intensity, setIntensity] = useState('1');
  const [duration, setDuration] = useState('');
  const [musicClipId, setMusicClipId] = useState('');
  const [keepTitles, setKeepTitles] = useState(false);
  const [scope, setScope] = useState<'all' | 'selection'>('all');

  const audioClips = useMemo(() => project.clips.filter((clip) => clip.kind === 'audio'), [project.clips]);
  const musicOptions = useMemo(
    () => [
      { value: '', label: audioClips.length > 0 ? 'No music bed' : 'No audio in the project' },
      ...audioClips.map((clip) => ({
        value: clip.id,
        label: `${project.media.find((asset) => asset.id === clip.mediaId)?.name ?? clip.label ?? 'Audio clip'} · ${clip.duration.toFixed(1)}s`,
      })),
    ],
    [audioClips, project.media],
  );

  const vibe = useMemo(() => VIBES.find((item) => item.id === selectedId) ?? VIBES[0], [selectedId]);

  const plan = useMemo(() => {
    if (!vibe) return null;
    const parsedDuration = duration ? Number.parseInt(duration, 10) : undefined;
    return planVibe(project, vibe, {
      intensity: Number.parseFloat(intensity),
      ...(parsedDuration ? { targetDurationSec: parsedDuration } : {}),
      ...(musicClipId ? { musicClipId } : {}),
      ...(beats && beats.length > 0 ? { beats } : {}),
      ...(scope === 'selection' && selection.clipIds.length > 0 ? { clipIds: selection.clipIds } : {}),
      keepTitles,
    });
  }, [beats, duration, intensity, keepTitles, musicClipId, project, scope, selection.clipIds, vibe]);

  if (!vibe) {
    return (
      <div className="vibe__empty">
        <p className="vibe__empty-title">The vibe library is empty</p>
        <p className="vibe__empty-body">No vibe recipes are installed, so nothing can be applied.</p>
      </div>
    );
  }

  const runMatch = () => {
    const text = prompt.trim();
    if (text.length === 0) return;
    const hit = matchVibe(text);
    if (!hit) {
      setMatched(null);
      toast({
        message: 'No vibe matched that description. Pick one from the grid below.',
        tone: 'default',
      });
      return;
    }
    setSelectedId(hit.vibe.id);
    setMatched({ id: hit.vibe.id, reason: hit.reason });
  };

  const apply = () => {
    if (!plan) return;
    const applied = applyEditPlan(plan.plan);
    if (!applied.ok) {
      toast({ message: applied.issues[0] ?? 'The vibe plan could not be applied.', tone: 'danger' });
      return;
    }
    toast({
      message: `${plan.plan.summary} Undo once to revert.`,
      tone: 'success',
    });
  };

  const canApply = Boolean(plan && plan.plan.ops.length > 0);

  return (
    <div className="vibe">
      <div className="vibe__prompt">
        <Field label="Describe the vibe" htmlFor="vibe-prompt" hint="Or pick a recipe below.">
          <div className="vibe__prompt-row">
            <TextInput
              id="vibe-prompt"
              value={prompt}
              placeholder="dreamy travel film, 30 seconds, on the beat"
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  runMatch();
                }
              }}
            />
            <Button variant="secondary" size="sm" onClick={runMatch} disabled={prompt.trim().length === 0}>
              Match
            </Button>
          </div>
        </Field>
        {matched ? (
          <p className="vibe__match t-meta">
            Matched <strong>{VIBES.find((item) => item.id === matched.id)?.name}</strong> — {matched.reason}
          </p>
        ) : null}
      </div>

      <div className="vibe__grid" role="listbox" aria-label="Vibe recipes">
        {VIBES.map((item) => {
          const selected = item.id === vibe.id;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={selected}
              className={`vibe__tile ${selected ? 'is-selected' : ''}`.trim()}
              onClick={() => setSelectedId(item.id)}
            >
              <span className="vibe__swatch" aria-hidden="true">
                <VibeSwatch vibe={item} />
              </span>
              <span className="vibe__tile-name">{item.name}</span>
              <span className="vibe__tile-tagline">{item.tagline}</span>
            </button>
          );
        })}
      </div>

      <div className="vibe__options">
        <Field label="Strength" htmlFor="vibe-intensity">
          <Select id="vibe-intensity" value={intensity} onChange={setIntensity} options={INTENSITY_OPTIONS} />
        </Field>
        <Field label="Cut to" htmlFor="vibe-duration">
          <Select id="vibe-duration" value={duration} onChange={setDuration} options={DURATION_OPTIONS} />
        </Field>
        <Field label="Music bed" htmlFor="vibe-music" hint="Pacing can lock to its beats.">
          <Select id="vibe-music" value={musicClipId} onChange={setMusicClipId} options={musicOptions} />
        </Field>
        <Field label="Apply to" htmlFor="vibe-scope">
          <Select
            id="vibe-scope"
            value={scope}
            onChange={(value) => setScope(value === 'selection' ? 'selection' : 'all')}
            options={[
              { value: 'all', label: 'Every clip on the timeline' },
              {
                value: 'selection',
                label:
                  selection.clipIds.length > 0
                    ? `${selection.clipIds.length} selected clip${selection.clipIds.length === 1 ? '' : 's'}`
                    : 'Selection (nothing selected)',
              },
            ]}
          />
        </Field>
      </div>

      <Toggle
        checked={keepTitles}
        onChange={setKeepTitles}
        label="Keep my titles"
        description="Leave the titles already on the timeline untouched."
      />

      {plan ? (
        <div className="vibe__plan">
          <div className="vibe__plan-head">
            <span className="vibe__plan-title t-eyebrow">Plan</span>
            <Tag tone="neutral">{plan.plan.ops.length} operations</Tag>
          </div>
          <p className="vibe__plan-summary">{plan.plan.summary}</p>
          <dl className="vibe__stats">
            <div>
              <dt className="t-mono">clips</dt>
              <dd className="t-num">{plan.orderedClipIds.length}</dd>
            </div>
            <div>
              <dt className="t-mono">cuts</dt>
              <dd className="t-num">{plan.pacing.cutCount}</dd>
            </div>
            <div>
              <dt className="t-mono">avg cut</dt>
              <dd className="t-num">{plan.pacing.averageCutSec.toFixed(1)}s</dd>
            </div>
            <div>
              <dt className="t-mono">length</dt>
              <dd className="t-num">{plan.pacing.afterSec.toFixed(1)}s</dd>
            </div>
          </dl>
          {plan.pacing.snappedToBeats ? (
            <p className="vibe__plan-note t-meta">Cuts snapped to the detected beats.</p>
          ) : null}
          {plan.plan.warnings && plan.plan.warnings.length > 0 ? (
            <ul className="vibe__warnings">
              {plan.plan.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="vibe__foot">
        <Button
          variant="primary"
          size="sm"
          iconLeft={<IconWand size={14} />}
          disabled={!canApply}
          onClick={apply}
        >
          Apply {vibe.name}
        </Button>
        <span className="vibe__foot-note t-meta">
          <IconArrowRight size={12} /> One undo step, applied only after the plan above.
        </span>
      </div>
    </div>
  );
}

export default VibePanel;
