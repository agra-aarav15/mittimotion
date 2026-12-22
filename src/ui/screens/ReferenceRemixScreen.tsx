/**
 * Reference Remix (#/motion, #/remix) — Stitch 3-column Studio Editing Bay screen.
 *
 *   Left   (260px): Real style recipes (VIBES + MASTER_STYLES) & local reference
 *   Center (1fr)  : Extracted style card grid (pacing, transitions, rhythm, crop,
 *                   color look, sound profile) + Apply this style (real EditPlan)
 *   Right  (340px): Matched look preview rendered via real `applyGrade` with
 *                   Matched / Original toggle
 *
 * Honest local-first behavior: analyzing a local clip reads real duration,
 * dimensions, aspect ratio, and audio flag via `pickAndImportMedia`. Entering a
 * text/URL brief matches style keywords locally with `matchVibe` instead of
 * claiming to scrape remote websites.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BayHeader } from '@/ui/shell/BayHeader';
import { Button, Tag, TextInput, useToast } from '@/ui/primitives';
import { IconImport, IconWand } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import { VIBES, matchVibe } from '@/core/catalog/vibes';
import type { VibeDef } from '@/core/catalog/types';
import { planVibe } from '@/core/vibe';
import { applyGrade } from '@/core/render/grade';
import { MASTER_STYLES, runMasterAutoEdit, type MasterEditStyleId } from '@/ai/masterEdit';
import { pickAndImportMedia } from '@/ui/media/pickAndImport';
import type { MediaAsset } from '@/core/types';
import './referenceRemixScreen.css';

export interface ReferenceRemixScreenProps {
  onBackToEditor?: () => void;
  onOpenMotionStudio?: () => void;
  onRender?: () => void;
}

const SWATCH_W = 240;
const SWATCH_H = 380;

function drawReferenceRamp(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#0e0e10';
  ctx.fillRect(0, 0, w, h);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#2a2726');
  grad.addColorStop(0.5, '#5b4c46');
  grad.addColorStop(1, '#141416');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // Skin/mid/shadow patches so the real grade pipeline shows clear delta.
  ctx.fillStyle = '#c69a7c';
  ctx.fillRect(w * 0.16, h * 0.24, w * 0.68, h * 0.2);
  ctx.fillStyle = '#6f879c';
  ctx.fillRect(w * 0.16, h * 0.48, w * 0.32, h * 0.14);
  ctx.fillStyle = '#2b2421';
  ctx.fillRect(w * 0.52, h * 0.48, w * 0.32, h * 0.14);
}

export default function ReferenceRemixScreen({
  onBackToEditor,
  onOpenMotionStudio,
  onRender,
}: ReferenceRemixScreenProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);

  const [selectedVibeId, setSelectedVibeId] = useState<string>(VIBES[0]?.id ?? '');
  const [selectedMasterId, setSelectedMasterId] = useState<MasterEditStyleId>('viral-beat-sync');
  const [refInput, setRefInput] = useState('');
  const [refAsset, setRefAsset] = useState<MediaAsset | null>(null);
  const [lookMode, setLookMode] = useState<'matched' | 'original'>('matched');
  const [applying, setApplying] = useState(false);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeVibe: VibeDef = useMemo(
    () => VIBES.find((v) => v.id === selectedVibeId) ?? VIBES[0],
    [selectedVibeId],
  );
  const activeMaster = MASTER_STYLES[selectedMasterId];

  // Real cover still from the live project if present.
  const coverStill = useMemo(() => {
    const clip = project.clips.find((c) => c.mediaId && (c.kind === 'video' || c.kind === 'image'));
    const asset =
      (clip?.mediaId ? project.media.find((m) => m.id === clip.mediaId) : undefined) ??
      project.media.find((m) => (m.kind === 'video' || m.kind === 'image') && Boolean(m.thumbnailDataUrl));
    return asset?.thumbnailDataUrl ?? null;
  }, [project]);

  // Paint the right-hand Matched / Original preview through the real `applyGrade` pipeline.
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const finish = () => {
      if (lookMode === 'matched' && activeVibe) {
        applyGrade(ctx, SWATCH_W, SWATCH_H, activeVibe.grade);
      }
    };

    if (coverStill) {
      let cancelled = false;
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const scale = Math.max(SWATCH_W / img.naturalWidth, SWATCH_H / img.naturalHeight);
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        ctx.clearRect(0, 0, SWATCH_W, SWATCH_H);
        ctx.drawImage(img, (SWATCH_W - dw) / 2, (SWATCH_H - dh) / 2, dw, dh);
        finish();
      };
      img.onerror = () => {
        if (cancelled) return;
        drawReferenceRamp(ctx, SWATCH_W, SWATCH_H);
        finish();
      };
      img.src = coverStill;
      return () => {
        cancelled = true;
      };
    }

    drawReferenceRamp(ctx, SWATCH_W, SWATCH_H);
    finish();
    return undefined;
  }, [activeVibe, coverStill, lookMode]);

  const analyzeInput = () => {
    const text = refInput.trim();
    if (!text) {
      toast('Enter a style brief or pick a local reference clip.');
      return;
    }
    const matched = matchVibe(text);
    if (matched) {
      setSelectedVibeId(matched.vibe.id);
      setSelectedMasterId(matched.vibe.pacing.beatSync ? 'viral-beat-sync' : 'cinematic-documentary');
      toast({ message: `Matched style: ${matched.vibe.name} (local keyword analysis).`, tone: 'success' });
    } else {
      toast('No close keyword match — pick a style recipe from the left rail.');
    }
  };

  const analyzeLocalClip = async () => {
    const result = await pickAndImportMedia();
    const first = result.imported[0];
    if (!first) {
      if (result.failed[0]) toast({ message: result.failed[0].message, tone: 'danger' });
      return;
    }
    setRefAsset(first);
    setRefInput(first.fileName);
    const shortCut = first.duration > 0 && first.duration <= 35;
    setSelectedMasterId(shortCut ? 'viral-beat-sync' : 'cinematic-documentary');
    toast({ message: `Analyzed local clip: ${first.fileName}.`, tone: 'success' });
  };

  const applyStyle = async () => {
    setApplying(true);
    try {
      if (project.clips.length > 0) {
        const result = planVibe(project, activeVibe, { intensity: 0.85 });
        if (result.plan.ops.length === 0) {
          toast('That style has nothing to change on this timeline yet.');
          return;
        }
        const applied = applyEditPlan(result.plan);
        if (!applied.ok) {
          toast({ message: applied.issues[0] ?? 'Could not apply style.', tone: 'danger' });
          return;
        }
        toast({ message: `Applied ${activeVibe.name} — undo once to revert.`, tone: 'success' });
        onBackToEditor?.();
        return;
      }

      if (project.media.some((m) => m.kind === 'video' || m.kind === 'image')) {
        const assembled = await runMasterAutoEdit(project, {
          styleId: selectedMasterId,
          engineMode: 'local-grammar-only',
        });
        const applied = applyEditPlan(assembled.plan);
        if (!applied.ok) {
          toast({ message: applied.issues[0] ?? 'Could not apply rhythm.', tone: 'danger' });
          return;
        }
        toast({ message: `Built ${activeMaster.name} cut — undo once to revert.`, tone: 'success' });
        onBackToEditor?.();
        return;
      }

      toast('Import footage in the Editor first, then apply this style.');
    } finally {
      setApplying(false);
    }
  };

  const aspectReadout =
    refAsset && refAsset.width && refAsset.height
      ? refAsset.height > refAsset.width
        ? `9:16 · ${refAsset.width}×${refAsset.height}`
        : `${refAsset.width}×${refAsset.height}`
      : activeMaster.recommendedAspect === '9:16'
        ? '9:16 · Lower-third safe'
        : '16:9 · Cinema frame';

  return (
    <div className="remix">
      <BayHeader active="motion" onRender={onRender} />

      <main className="remix__main">
        <section className="remix__top">
          <div className="remix__lead">
            <p className="baykicker">Reference remix · Style extraction</p>
            <h1 className="remix__title">Deconstruct any cut. Apply its rhythm in one click.</h1>
            <p className="remix__lede">
              Pick a local reference clip or select a studio rhythm card. Apply its grade, transitions and pacing directly to your live timeline.
            </p>
          </div>

          <div className="remix__source">
            <div className="remix__sourcehead">
              <span className="remix__sourcelabel">Reference source</span>
              <span className="t-mono remix__accent">
                {refAsset ? `Local clip · ${refAsset.duration.toFixed(1)}s` : 'Local style matcher'}
              </span>
            </div>
            <div className="remix__sourcerow">
              <TextInput
                value={refInput}
                aria-label="Reference style keywords or clip name"
                placeholder="e.g. hype sports trailer, warm documentary, VHS retro"
                onChange={(e) => setRefInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') analyzeInput();
                }}
              />
              <Button variant="secondary" size="sm" onClick={analyzeInput}>
                Analyze
              </Button>
              <Button variant="ghost" size="sm" iconLeft={<IconImport size={13} />} onClick={() => void analyzeLocalClip()}>
                Local clip
              </Button>
            </div>
            <p className="remix__sourcenote">
              URLs are not fetched remotely — match by keywords locally or inspect a clip on this machine.
            </p>
          </div>
        </section>

        {/* Three-column workbench: Styles | Extracted card grid | Matched look preview */}
        <section className="remix__grid" aria-label="Three-column reference remix workbench">
          {/* Column 1: Recipes */}
          <aside className="remix__card remix__rail">
            <span className="t-mono remix__kicker">STYLE RECIPES</span>
            <div className="remix__list" role="listbox" aria-label="Vibe recipes">
              {VIBES.map((vibe) => (
                <button
                  key={vibe.id}
                  type="button"
                  role="option"
                  aria-selected={vibe.id === activeVibe.id}
                  className={`remix__item studio-press${vibe.id === activeVibe.id ? ' is-active' : ''}`}
                  onClick={() => {
                    setSelectedVibeId(vibe.id);
                    setSelectedMasterId(vibe.pacing.beatSync ? 'viral-beat-sync' : 'cinematic-documentary');
                  }}
                >
                  <span className="remix__itemname">{vibe.name}</span>
                  <span className="t-mono remix__itemmeta">
                    {vibe.pacing.cutMin.toFixed(1)}–{vibe.pacing.cutMax.toFixed(1)}s · {vibe.look}
                  </span>
                </button>
              ))}
            </div>
          </aside>

          {/* Column 2: Extracted Style Cards */}
          <div className="remix__card remix__center">
            <div className="remix__centerhead">
              <div>
                <span className="t-mono remix__kicker">EXTRACTED PROFILE</span>
                <h2 className="remix__subtitle">{activeVibe.name}</h2>
              </div>
              <Tag tone="accent">{activeVibe.pacing.beatSync ? 'Beat-synced' : 'Story pacing'}</Tag>
            </div>

            <div className="remix__stats">
              <div className="remix__stat">
                <span className="t-mono remix__statkey">PACING &amp; CUTS</span>
                <span className="remix__statval t-mono">
                  {activeVibe.pacing.cutMin.toFixed(1)}s – {activeVibe.pacing.cutMax.toFixed(1)}s
                </span>
                <span className="remix__statnote">{activeMaster.tagline}</span>
              </div>
              <div className="remix__stat">
                <span className="t-mono remix__statkey">TRANSITIONS</span>
                <span className="remix__statval">{activeVibe.transition.type}</span>
                <span className="remix__statnote t-mono">
                  {activeVibe.transition.duration.toFixed(2)}s boundary blend
                </span>
              </div>
              <div className="remix__stat">
                <span className="t-mono remix__statkey">RHYTHM &amp; BEAT</span>
                <span className="remix__statval">{activeVibe.pacing.beatSync ? 'Transient lock' : 'Measured drift'}</span>
                <span className="remix__statnote">{activeMaster.name} curve</span>
              </div>
              <div className="remix__stat">
                <span className="t-mono remix__statkey">LAYOUT &amp; CROP</span>
                <span className="remix__statval t-mono">{aspectReadout}</span>
                <span className="remix__statnote">Caption preset: {activeVibe.captionPreset}</span>
              </div>
              <div className="remix__stat">
                <span className="t-mono remix__statkey">COLOR LOOK</span>
                <span className="remix__statval">{activeVibe.look}</span>
                <span className="remix__statnote t-mono">
                  Contrast {(activeVibe.grade.contrast ?? 1).toFixed(2)} · Sat {(activeVibe.grade.saturation ?? 1).toFixed(2)}
                </span>
              </div>
              <div className="remix__stat">
                <span className="t-mono remix__statkey">EFFECTS STACK</span>
                <span className="remix__statval">{activeVibe.effects.length} layers</span>
                <span className="remix__statnote">
                  {activeVibe.effects.map((e) => e.effectId).join(', ') || 'Clean'}
                </span>
              </div>
            </div>

            <div className="remix__applybar">
              <div className="remix__status">
                <span className="remix__dot" aria-hidden="true" />
                <span className="t-mono remix__muted">
                  Ready for {project.name || 'Untitled'} ({project.clips.length} clips)
                </span>
              </div>
              <div className="remix__applyactions">
                {onOpenMotionStudio ? (
                  <Button variant="secondary" size="sm" onClick={onOpenMotionStudio}>
                    Open motion tools
                  </Button>
                ) : null}
                {onBackToEditor ? (
                  <Button variant="ghost" size="sm" onClick={onBackToEditor}>
                    Open timeline
                  </Button>
                ) : null}
                <Button variant="primary" size="sm" iconLeft={<IconWand size={14} />} disabled={applying} onClick={() => void applyStyle()}>
                  {applying ? 'Applying…' : 'Apply this style'}
                </Button>
              </div>
            </div>
          </div>

          {/* Column 3: Matched Look Preview */}
          <aside className="remix__card remix__preview">
            <div className="remix__previewhead">
              <div>
                <span className="t-mono remix__kicker">MATCHED LOOK</span>
                <h2 className="remix__previewtitle">Grade &amp; pacing preview</h2>
              </div>
              <div className="remix__toggle" role="group" aria-label="Look comparison">
                <button
                  type="button"
                  className={`remix__togglebtn${lookMode === 'matched' ? ' is-active' : ''}`}
                  onClick={() => setLookMode('matched')}
                >
                  Matched
                </button>
                <button
                  type="button"
                  className={`remix__togglebtn${lookMode === 'original' ? ' is-active' : ''}`}
                  onClick={() => setLookMode('original')}
                >
                  Original
                </button>
              </div>
            </div>

            <div className="remix__frame">
              <canvas ref={previewCanvasRef} width={SWATCH_W} height={SWATCH_H} className="remix__canvas" />
              <div className="remix__captionbar">
                <p className="remix__captionquote">&ldquo;{activeVibe.tagline}&rdquo;</p>
              </div>
            </div>

            <div className="remix__meta">
              <div className="remix__metarow">
                <span className="t-mono remix__muted">Look preset</span>
                <span className="t-mono remix__accent">{activeVibe.look}</span>
              </div>
              <div className="remix__metarow">
                <span className="t-mono remix__muted">Title card</span>
                <span className="t-mono">{activeVibe.titleId}</span>
              </div>
              <div className="remix__metarow">
                <span className="t-mono remix__muted">Captions</span>
                <span className="t-mono">{activeVibe.captionPreset}</span>
              </div>
            </div>
          </aside>
        </section>
      </main>
    </div>
  );
}
