/**
 * AI Director — one unified AI co-pilot for the editor.
 *
 * Replaces the old fragmented Vibe / Auto-Edit / Plan tabs with a single panel:
 * a readiness header that never lies about what is connected, three clear modes
 * (Direct, Viral Clips, Styles & Vibes), and 1-click actions that work offline
 * through the local Film Grammar engine.
 *
 * Nothing here fabricates work: offline plans come from `planOfflineDirector`,
 * provider plans from the real planner, AutoCut failures are shown verbatim, and
 * every applied change is one undoable step with an "Undo AI Edit" banner.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Field,
  Select,
  Tabs,
  Tag,
  TextArea,
  Timecode,
  useToast,
  type TabItem,
} from '@/ui/primitives';
import {
  IconArrowRight,
  IconCaptions,
  IconCheck,
  IconEqualizer,
  IconInfo,
  IconKey,
  IconMotion,
  IconScissors,
  IconSettings,
  IconWand,
} from '@/ui/icons';
import { setMarkers as writeMarkers, useEditorStore } from '@/core/store';
import { newId, projectDuration } from '@/core/project';
import { parseEditPlan } from '@/core/schema';
import { applyGrade } from '@/core/render/grade';
import { VIBES } from '@/core/catalog/vibes';
import type { VibeDef } from '@/core/catalog/types';
import { planVibe } from '@/core/vibe';
import { runAutoCut } from '@/ai/autocut';
import { createAutoCutRuntime } from '@/ai/autocut/runtime';
import type { AutoCutSource } from '@/ai/autocut';
import { parseDuration } from '@/ai/autocut/instruction';
import { MASTER_STYLES, runMasterAutoEdit, type MasterEditStyleId } from '@/ai/masterEdit';
import { loadAiReadiness, usePlanRunner, type AiReadiness } from '@/ai/react';
import { createTranscriber } from '@/ai/analysis/transcript';
import { readSourceBytes, sourceForAsset } from '@/media/source';
import { DEFAULT_CAPTION_STYLE, type CaptionCue, type EditOp, type EditPlan } from '@/core/types';
import { OFFLINE_DIRECTOR_NOTE, planOfflineDirector } from './aiDirectorOffline';
import { AgentChatPanel } from './AgentChatPanel';
import { runMotionCompiler } from '@/ai/motionCompiler';
import type { MotionCompilerProgress, MotionCompilerResult, MotionReelAspect } from '@/ai/motionCompiler';
import { isAiError } from '@/ai/errors';
import './AiDirectorPanel.css';

/** The compiler's target aspect, derived from the real sequence settings. */
function aspectForProject(width: number, height: number): MotionReelAspect {
  if (height > width) return '9:16';
  if (Math.abs(width - height) <= Math.max(width, height) * 0.05) return '1:1';
  return '16:9';
}

/**
 * Turn a real provider failure into something a user can act on.
 *
 * The v3 contract is that the panel never hides behind "no usable key": every
 * kind names the next step, and CLI diagnostics (missing binary, timeout) are
 * surfaced verbatim instead of being flattened into one vague sentence.
 */
export function describeAiFailure(error: unknown): string {
  if (!isAiError(error)) {
    return error instanceof Error ? error.message : String(error);
  }
  const haystack = `${error.message} ${error.detail ?? ''}`;
  const cliMissing = /not found|enoent|no such file|is not recognized|cannot find/i.test(haystack);
  const timedOut = /timed out|timeout|etimedout/i.test(haystack);
  const detail = error.detail ? ` — ${error.detail}` : '';

  switch (error.kind) {
    case 'config':
      return cliMissing
        ? `CLI binary not found on PATH — check Settings → AI Providers and the Binary field.${detail}`
        : `No AI provider is configured yet — connect a free model or a local CLI in Settings → AI Providers.${detail}`;
    case 'network':
      return timedOut
        ? `The provider timed out. A local CLI model may need a longer timeout, or the connection is unreachable.${detail}`
        : `Could not reach the provider — check the connection, base URL or firewall. A local CLI works offline.${detail}`;
    case 'auth':
      return `The provider rejected the key (missing, revoked or wrong project). Update it in Settings → AI Providers.${detail}`;
    case 'invalid':
      return `The model returned output the planner could not use (unparseable plan, unknown model or bad request). Retry or pick another model.${detail}`;
    case 'rate-limit':
      return `The provider is rate limiting requests — wait a moment or switch provider.${detail}`;
    case 'server':
      return `The provider had a server error — retry, or switch to a local CLI model.${detail}`;
    case 'aborted':
      return 'Cancelled.';
    case 'unsupported':
      return `This provider cannot run that request through its current transport.${detail}`;
    default:
      return `${error.message}${detail}`;
  }
}

/** Stage labels for the 4-stage motion compiler progress readout. */
const REEL_STAGES: ReadonlyArray<{ id: MotionCompilerProgress['stage']; label: string }> = [
  { id: 'beat-sheet', label: 'Beat sheet' },
  { id: 'theme', label: 'Design tokens' },
  { id: 'scenes', label: 'Scene scripts' },
  { id: 'validate', label: 'Frame verification & self-repair' },
];

function reelStageIndex(stage: MotionCompilerProgress['stage']): number {
  if (stage === 'repair') return 3;
  if (stage === 'done') return REEL_STAGES.length;
  const found = REEL_STAGES.findIndex((entry) => entry.id === stage);
  return found < 0 ? 0 : found;
}

export interface AiDirectorPanelProps {
  playhead: number;
  fps: number;
  beats?: number[];
  initialPrompt?: string;
  promptNonce?: number;
  refreshKey?: number;
  onOpenSettings?: () => void;
  onOpenAutoCutStudio?: () => void;
  onOpenAutoEdit?: () => void;
  onOpenMotionStudio?: () => void;
  onOpenCaptions?: () => void;
  onBeats?: (beats: number[]) => void;
}

type ModeTab = 'chat' | 'direct' | 'clips' | 'styles';

interface PlanPreview {
  plan: EditPlan;
  title: string;
  origin: 'ai' | 'offline' | 'autocut' | 'assembly' | 'vibe';
  notes: string[];
}

interface AppliedSummary {
  label: string;
  ops: number;
}

const MODE_TABS: TabItem[] = [
  { id: 'direct', label: 'AI Edit' },
  { id: 'chat', label: 'Chat' },
  { id: 'clips', label: 'Viral Clips' },
  { id: 'styles', label: 'Styles & Vibes' },
];

const DURATION_TABS: TabItem[] = [
  { id: '30', label: '30s' },
  { id: '60', label: '60s' },
  { id: '90', label: '90s' },
];

const TIGHTNESS_TABS: TabItem[] = [
  { id: 'tight', label: 'Tight' },
  { id: 'natural', label: 'Natural' },
];

const INTENSITY_OPTIONS = [
  { value: '0.5', label: 'Subtle — 50%' },
  { value: '0.75', label: 'Medium — 75%' },
  { value: '1', label: 'Full — 100%' },
];

const OP_LABELS: Record<string, string> = {
  add_clip: 'clips added',
  update_clip: 'clip tweaks',
  remove_clip: 'clips removed',
  move_clip: 'clips moved',
  split_clip: 'splits',
  set_transition: 'transitions',
  add_motion: 'motion graphics',
  add_captions: 'caption cues',
  set_audio: 'audio levels',
  apply_style: 'style changes',
  apply_grade: 'colour grades',
  apply_vibe: 'vibe recipes',
  add_effect: 'effects',
  remove_effect: 'effects removed',
  set_mask: 'masks',
  set_chroma: 'chroma keys',
  set_blend: 'blend modes',
  set_speed_ramp: 'speed ramps',
  add_title: 'titles',
  add_shape: 'shapes',
  split_screen: 'split layouts',
  set_track_audio: 'track audio',
  add_track: 'tracks added',
  set_project_settings: 'project settings',
};

/** Human-readable operation badges for the plan review card. */
function describePlanOps(plan: EditPlan): { op: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const op of plan.ops) counts.set(op.op, (counts.get(op.op) ?? 0) + 1);
  return [...counts.entries()].map(([op, count]) => ({
    op,
    label: OP_LABELS[op] ?? op.replace(/_/g, ' '),
    count,
  }));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/* -------------------------------------------------------------------------- */
/* Vibe swatches: the real grade pipeline over one neutral reference frame.    */
/* -------------------------------------------------------------------------- */

const SWATCH_WIDTH = 88;
const SWATCH_HEIGHT = 50;
const swatchCache = new Map<string, ImageData>();

function paintReference(ctx: CanvasRenderingContext2D): void {
  for (let x = 0; x < SWATCH_WIDTH; x += 1) {
    const value = Math.round(8 + (x / (SWATCH_WIDTH - 1)) * 240);
    ctx.fillStyle = `rgb(${value}, ${value}, ${value})`;
    ctx.fillRect(x, 0, 1, SWATCH_HEIGHT);
  }
  ctx.fillStyle = 'rgb(24, 27, 32)';
  ctx.fillRect(6, 26, 24, 18);
  ctx.fillStyle = 'rgb(118, 150, 186)';
  ctx.fillRect(32, 6, 22, 16);
  ctx.fillStyle = 'rgb(198, 154, 124)';
  ctx.fillRect(58, 6, 24, 16);
}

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
    // Reading pixels is an optimisation; a locked canvas still renders the tile.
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
      className="aidirector__vibe-canvas"
      width={SWATCH_WIDTH}
      height={SWATCH_HEIGHT}
      aria-hidden="true"
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Panel                                                                       */
/* -------------------------------------------------------------------------- */

export function AiDirectorPanel({
  playhead,
  fps,
  beats,
  initialPrompt,
  promptNonce,
  refreshKey,
  onOpenSettings,
  onOpenAutoCutStudio,
  onOpenAutoEdit,
  onOpenMotionStudio,
  onOpenCaptions,
  onBeats,
}: AiDirectorPanelProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);
  const applyOps = useEditorStore((s) => s.applyOps);
  const undo = useEditorStore((s) => s.undo);
  const canUndo = useEditorStore((s) => s.history.index >= 0);
  const runner = usePlanRunner();

  // One AI box is the default: type a sentence, review the plan, apply it.
  // Chat stays one click away as the conversational alternative.
  const [tab, setTab] = useState<ModeTab>('direct');
  const [prompt, setPrompt] = useState('');
  const [readiness, setReadiness] = useState<AiReadiness | null>(null);
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastApplied, setLastApplied] = useState<AppliedSummary | null>(null);
  const [clipTargetSec, setClipTargetSec] = useState('30');
  const [tightness, setTightness] = useState('tight');
  // Blank-project mode: an empty timeline (or an explicit choice) compiles a
  // motion reel instead of trying to plan an edit over footage that isn't there.
  const [reelMode, setReelMode] = useState(false);
  const [reelDuration, setReelDuration] = useState(15);
  const [reelProgress, setReelProgress] = useState<MotionCompilerProgress | null>(null);
  const [reelResult, setReelResult] = useState<MotionCompilerResult | null>(null);
  const [vibeId, setVibeId] = useState<string>(VIBES[0]?.id ?? '');
  const [intensity, setIntensity] = useState('0.75');

  const canPlan = readiness?.canPlan ?? false;
  const planner = readiness?.plannerCandidates[0];
  const plannerLabel = planner ? `${planner.provider.label} · ${planner.model.label || planner.model.id}` : null;
  // Single source of truth for the header: "AI Model Ready" needs a routed
  // planner *and* a label to show, so no path can claim an AI model without a
  // usable provider behind it.
  const aiReady = canPlan && plannerLabel !== null;

  const hasVisualMedia = useMemo(
    () => project.media.some((asset) => asset.kind === 'video' || asset.kind === 'image'),
    [project.media],
  );
  const hasAudibleMedia = useMemo(() => project.media.some((asset) => asset.hasAudio), [project.media]);
  const hasClips = project.clips.length > 0;
  // Nothing to plan without visual footage; the local Film Grammar says so calmly.
  const needsFootage = !hasVisualMedia && !hasClips;

  useEffect(() => {
    let alive = true;
    void loadAiReadiness()
      .then((next) => {
        if (alive) setReadiness(next);
      })
      .catch(() => {
        if (alive) setReadiness(null);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey, runner.status]);

  /* ---- plan building --------------------------------------------------- */

  /**
   * A fresh AI cut replaces the old timeline in one undo step: remove every
   * existing clip first, then add the assembled clips, so the new cut lands at
   * 0s instead of being pushed after the old edit.
   */
  const asFreshTimeline = (plan: EditPlan): EditPlan => {
    if (project.clips.length === 0) return plan;
    const clears: EditOp[] = project.clips.map((clip) => ({ op: 'remove_clip', clipId: clip.id }));
    return { ...plan, ops: [...clears, ...plan.ops] };
  };

  const showOfflinePlan = async (text: string) => {
    // Any earlier planner failure must not linger as a red alert next to the
    // local plan we are about to show.
    runner.reset();
    const offline = await planOfflineDirector(project, text, { analyze: false });
    setPreview({
      plan: asFreshTimeline(offline.plan),
      title: offline.summary,
      origin: 'offline',
      notes: [
        ...(project.clips.length > 0 ? ['Replaces the current timeline with a fresh cut — review before applying.'] : []),
        ...offline.notes,
      ],
    });
    if (offline.beats.length > 0) onBeats?.(offline.beats);
  };

  /**
   * Blank-project path: compile a complete motion reel through the 4-stage
   * compiler. Zero media, zero clips and zero API key are all fine — the
   * compiler degrades to its deterministic Scene-DSL fallback instead of
   * failing, so this can never dead-end.
   */
  const runReel = async (text: string) => {
    setReelResult(null);
    setReelProgress({ stage: 'beat-sheet', progress: 0, detail: 'Stage 1: Beat sheet' });
    try {
      const compiled = await runMotionCompiler(
        {
          prompt: text,
          durationSec: reelDuration,
          aspect: aspectForProject(project.settings.width, project.settings.height),
          engine: 'auto',
          context: {
            hasFootage: hasVisualMedia,
            existingDurationSec: project.clips.length > 0 ? projectDuration(project) : undefined,
            mediaLabels: project.media.slice(0, 8).map((asset) => asset.name),
            notes: `Project "${project.name || 'Untitled'}" · ${fps}fps timeline`,
          },
        },
        { onProgress: (next) => setReelProgress(next) },
      );

      const applied = applyOps('Generate motion reel', compiled.ops);
      setReelResult(compiled);
      setReelProgress({ stage: 'done', progress: 1, detail: 'Reel ready' });
      if (compiled.beatSheet.scenes.length > 0) {
        onBeats?.(compiled.beatSheet.scenes.map((scene) => scene.start));
      }
      if (!applied.changed) {
        setNotice('The reel compiled but the timeline rejected its clips — see the warnings below.');
        return;
      }
      toast({
        message: `Added ${compiled.ops.length} scene${compiled.ops.length === 1 ? '' : 's'} — undo once to remove the reel.`,
        tone: 'success',
      });
    } catch (error) {
      setReelProgress(null);
      setNotice(describeAiFailure(error));
    }
  };

  const generate = async (raw: string) => {
    const text = raw.trim();
    if (!text) {
      toast('Describe the edit you want first.');
      return;
    }
    setNotice(null);
    setPreview(null);
    setBusy('generate');
    try {
      // A blank project (or an explicit "motion reel" choice) has no footage to
      // plan an edit over, so the 4-stage compiler answers instead. Projects
      // that do have visual media keep the edit-planning flow unchanged.
      if (reelMode || needsFootage) {
        await runReel(text);
        return;
      }
      if (aiReady && hasVisualMedia) {
        const result = await runner.run({ project, prompt: text, mode: 'auto-edit' });
        if (result) {
          setPreview({
            plan: result.plan,
            title: result.plan.summary || 'Planned edit',
            origin: 'ai',
            notes: result.warnings,
          });
          return;
        }
        // runner.error holds the honest reason. An auth/config failure is replaced
        // with the offline plan by the effect below; other failures keep the alert.
        setNotice('The AI planner did not return a plan. You can build this edit offline with the local Film Grammar.');
        return;
      }
      await showOfflinePlan(text);
    } finally {
      setBusy(null);
    }
  };

  const generateOffline = async () => {
    const text = prompt.trim() || 'Cut this into a concise sequence.';
    setNotice(null);
    setPreview(null);
    setBusy('generate');
    try {
      await showOfflinePlan(text);
    } finally {
      setBusy(null);
    }
  };

  const runPromptRef = useRef<(text: string) => void>(() => undefined);
  useEffect(() => {
    runPromptRef.current = (text: string) => {
      void generate(text);
    };
  });

  const appliedNonce = useRef<number | undefined>(undefined);
  const appliedPrompt = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (initialPrompt === undefined || initialPrompt === '') return;
    if (promptNonce !== undefined) {
      if (promptNonce === appliedNonce.current) return;
      appliedNonce.current = promptNonce;
    } else if (initialPrompt === appliedPrompt.current) {
      return;
    }
    appliedPrompt.current = initialPrompt;
    setPrompt(initialPrompt);
    if (promptNonce !== undefined && promptNonce > 0 && hasVisualMedia) {
      // A brief carried from Home only auto-runs when there IS footage to plan
      // over. On a blank project the reel waits for an explicit press of
      // "Generate motion reel" — the user reviews it before anything changes,
      // and the monitor keeps its import affordance instead of being covered by
      // generated clips the user never asked for.
      runPromptRef.current(initialPrompt);
    }
  }, [initialPrompt, promptNonce, hasVisualMedia]);

  const promptRef = useRef('');
  useEffect(() => {
    promptRef.current = prompt;
  }, [prompt]);

  // Defence in depth: when the provider turns out to be unusable at call time
  // (stale readiness, a key removed in another tab) the user must not dead-end
  // on an auth/config alert — name the real problem, then offer the local plan.
  useEffect(() => {
    const error = runner.error;
    if (!error) return;
    if (error.kind !== 'auth' && error.kind !== 'config') return;
    setNotice(`${describeAiFailure(error)} Meanwhile, here is the offline Film Grammar plan.`);
    void showOfflinePlan(promptRef.current.trim() || 'Cut this into a concise sequence.');
  }, [runner.error]);

  /* ---- preview lifecycle ---------------------------------------------- */

  const discardPreview = () => {
    setPreview(null);
    setNotice(null);
    runner.reset();
  };

  const applyPreview = () => {
    if (!preview) return;
    const outcome = applyEditPlan(preview.plan);
    if (!outcome.ok) {
      toast({ message: `Plan rejected: ${outcome.issues[0] ?? 'invalid plan'}`, tone: 'danger' });
      return;
    }
    if (!outcome.changed) {
      toast({ message: 'That plan made no changes to the timeline.', tone: 'default' });
      setPreview(null);
      return;
    }
    setLastApplied({ label: preview.title, ops: preview.plan.ops.length });
    setPreview(null);
    setNotice(null);
    runner.reset();
    toast({
      message: `Applied ${preview.plan.ops.length} operation${preview.plan.ops.length === 1 ? '' : 's'}. Undo once to revert.`,
      tone: 'success',
    });
  };

  const undoAiEdit = () => {
    if (!undo()) return;
    setLastApplied(null);
    toast({ message: 'AI edit undone.', tone: 'default' });
  };

  /* ---- offline assembly actions ---------------------------------------- */

  const applyOrReview = (
    plan: EditPlan,
    label: string,
    notes: string[],
    beatsFound: number[] | undefined,
  ) => {
    if (beatsFound && beatsFound.length > 0) onBeats?.(beatsFound);
    if (project.clips.length === 0) {
      const outcome = applyEditPlan(plan);
      if (!outcome.ok) {
        toast({ message: `Plan rejected: ${outcome.issues[0] ?? 'invalid plan'}`, tone: 'danger' });
        return;
      }
      if (!outcome.changed) {
        toast({ message: 'That plan made no changes to the timeline.', tone: 'default' });
        return;
      }
      setLastApplied({ label, ops: plan.ops.length });
      toast({ message: `Applied ${plan.ops.length} operations. Undo once to revert.`, tone: 'success' });
      return;
    }
    setPreview({
      plan: asFreshTimeline(plan),
      title: label,
      origin: 'assembly',
      notes: [
        'Your timeline already has clips. This assembles a fresh cut from the media bin — review before applying.',
        ...notes,
      ],
    });
  };

  const runAssembly = async (id: string, styleId: MasterEditStyleId, label: string, analyze: boolean) => {
    setBusy(id);
    setNotice(null);
    setPreview(null);
    try {
      const result = await runMasterAutoEdit(
        project,
        { styleId, engineMode: 'local-grammar-only' },
        { analyze },
      );
      const checked = parseEditPlan(result.plan);
      if (!checked.ok) {
        toast({ message: `The local plan was invalid: ${checked.issues[0] ?? 'unknown issue'}`, tone: 'danger' });
        return;
      }
      applyOrReview(checked.plan, label, result.plan.warnings ?? [], result.beats);
    } catch (error) {
      toast({
        message: `Local Film Grammar failed: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'danger',
      });
    } finally {
      setBusy(null);
    }
  };

  const runBeatMarkers = async () => {
    setBusy('beats');
    setNotice(null);
    try {
      const result = await runMasterAutoEdit(
        project,
        { styleId: 'viral-beat-sync', engineMode: 'local-grammar-only' },
        { analyze: true },
      );
      const found = result.beats ?? [];
      if (found.length === 0) {
        setNotice(
          'No beat onsets were detected in this project’s audio, so no markers were written. Import music or footage with clear transients and try again.',
        );
        return;
      }
      const markers = found.map((time, index) => ({
        id: newId('marker'),
        time,
        label: `Beat ${index + 1}`,
      }));
      if (!writeMarkers(markers, 'replace')) {
        toast({ message: 'The beat markers could not be written to the timeline.', tone: 'danger' });
        return;
      }
      onBeats?.(found);
      setLastApplied({ label: `${found.length} beat markers`, ops: markers.length });
      toast({ message: `Wrote ${found.length} beat markers.`, tone: 'success' });
    } catch (error) {
      toast({
        message: `Beat detection failed: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'danger',
      });
    } finally {
      setBusy(null);
    }
  };

  const runAutoCaptions = async () => {
    if (onOpenCaptions) {
      onOpenCaptions();
      toast({ message: 'Opened the caption cue editor.', tone: 'default' });
      return;
    }
    const asset = project.media.find(
      (item) => item.hasAudio && (item.kind === 'video' || item.kind === 'audio'),
    );
    if (!asset) {
      toast({ message: 'There is no audible media in this project to transcribe.', tone: 'default' });
      return;
    }
    if (!(readiness?.canTranscribe ?? false)) {
      toast({
        message: 'Captioning needs a speech-to-text model. Add one in Settings, or author cues by hand in Text → Captions.',
        tone: 'default',
      });
      return;
    }
    setBusy('captions');
    setNotice(null);
    try {
      const transcriber = createTranscriber();
      const audioBytes = await readSourceBytes(sourceForAsset(asset));
      const result = await transcriber({
        audio: audioBytes,
        mimeType: asset.kind === 'audio' ? 'audio/wav' : 'video/mp4',
        filename: asset.fileName,
      });
      if (result.segments.length === 0) {
        toast({ message: 'No speech segments were detected in that audio.', tone: 'default' });
        return;
      }
      const cues: CaptionCue[] = result.segments.map((segment) => ({
        start: round2(segment.start),
        end: round2(segment.end),
        text: segment.text.trim(),
      }));
      const outcome = applyOps('AI: Auto captions', [
        { op: 'add_captions', cues, style: DEFAULT_CAPTION_STYLE },
      ]);
      if (!outcome.changed) {
        toast({ message: 'The caption track was created but no cues changed.', tone: 'default' });
        return;
      }
      setLastApplied({ label: `${cues.length} caption cues`, ops: 1 });
      toast({ message: `Added ${cues.length} caption cues.`, tone: 'success' });
    } catch (error) {
      toast({
        message: `Transcription failed: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'danger',
      });
    } finally {
      setBusy(null);
    }
  };

  /* ---- viral clips (AutoCut) ------------------------------------------- */

  const findBestClips = async () => {
    const source = project.media.find((asset) => asset.kind === 'video' && asset.duration > 0)
      ?? project.media.find((asset) => asset.kind === 'audio' && asset.duration > 0);
    if (!source) {
      toast({ message: 'Import a long video first — AutoCut needs a source to analyse.', tone: 'default' });
      return;
    }
    setBusy('autocut');
    setPreview(null);
    setNotice('Analysing the source…');
    try {
      const cutSource: AutoCutSource = { assetId: source.id, name: source.name, duration: source.duration };
      const runtime = createAutoCutRuntime({
        project,
        source: cutSource,
        onProgress: (event) => setNotice(event.message),
      });
      const instruction = `Cut a ${clipTargetSec}s ${tightness === 'tight' ? 'tight, punchy' : 'natural, breathing'} reel of the best parts.`;
      const result = await runAutoCut(
        {
          instruction,
          targetDurationSec: Number(clipTargetSec),
          styleHint: tightness === 'tight' ? 'punchy' : 'cinematic',
        },
        project,
        cutSource,
        runtime,
      );
      if (!result.ok) {
        setNotice(result.message);
        return;
      }
      setNotice(null);
      setPreview({
        plan: result.plan,
        title: result.rationale || `Best ${clipTargetSec}s clips`,
        origin: 'autocut',
        notes: result.warnings,
      });
    } catch (error) {
      setNotice(`AutoCut failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  /* ---- styles & vibes -------------------------------------------------- */

  const selectedVibe = useMemo(
    () => VIBES.find((item) => item.id === vibeId) ?? VIBES[0],
    [vibeId],
  );

  const applyVibe = () => {
    if (!selectedVibe) return;
    const parsedDuration = parseDuration(prompt);
    const result = planVibe(project, selectedVibe, {
      intensity: Number.parseFloat(intensity),
      ...(beats && beats.length > 0 ? { beats } : {}),
      ...(parsedDuration !== undefined ? { targetDurationSec: parsedDuration } : {}),
    });
    if (result.plan.ops.length === 0) {
      toast({
        message: 'That look has nothing to change on this timeline — add clips first.',
        tone: 'default',
      });
      return;
    }
    setPreview({
      plan: result.plan,
      title: `${selectedVibe.name} vibe`,
      origin: 'vibe',
      notes: result.plan.warnings ?? [],
    });
  };

  /* ---- render ---------------------------------------------------------- */

  const actions = [
    {
      id: 'assemble',
      label: 'Auto-assemble cut',
      note: hasVisualMedia ? 'Build the rough cut from the media bin' : 'Import video or photos first',
      icon: IconWand,
      disabled: !hasVisualMedia,
      run: () => void runAssembly('assemble', 'viral-beat-sync', 'Auto-assembled cut', false),
    },
    {
      id: 'silence',
      label: 'Tighten silences',
      note: hasClips
        ? 'Remove pauses over 0.35s with local analysis'
        : 'Add clips or footage to tighten',
      icon: IconScissors,
      disabled: !hasAudibleMedia || (!hasClips && !hasVisualMedia),
      run: () => void runAssembly('silence', 'talking-head-jump', 'Tightened silences', true),
    },
    {
      id: 'captions',
      label: 'Auto captions',
      note: hasAudibleMedia ? 'Transcribe speech into cues' : 'No audible media to transcribe',
      icon: IconCaptions,
      disabled: !hasAudibleMedia,
      run: () => void runAutoCaptions(),
    },
    {
      id: 'beats',
      label: 'Beat-sync markers',
      note: hasAudibleMedia ? 'Write beat markers to the timeline' : 'No audible media to analyse',
      icon: IconEqualizer,
      disabled: !hasAudibleMedia,
      run: () => void runBeatMarkers(),
    },
  ];

  const busyGenerating = busy === 'generate' || runner.status === 'planning';
  // A blank project has nothing to plan an edit over, so the motion-reel
  // compiler is the honest default there; the toggle lets a project with
  // footage ask for a reel anyway.
  const reelPreferred = reelMode || needsFootage;
  const reelPercent = Math.round((reelProgress?.progress ?? 0) * 100);
  const reelActiveStage = reelProgress
    ? Math.min(reelStageIndex(reelProgress.stage), REEL_STAGES.length - 1)
    : -1;

  return (
    <div className="panelstack aidirector">
      <div className="aidirector__ready">
        <span className={`aidirector__dot ${aiReady ? 'is-live' : 'is-offline'}`} aria-hidden="true" />
        <div className="aidirector__ready-main">
          <p className="aidirector__ready-title">
            {aiReady && plannerLabel ? `AI Model Ready · ${plannerLabel}` : 'Offline Film Grammar Active'}
          </p>
          <p className="aidirector__ready-note">
            {aiReady
              ? 'Describe any edit; the model returns a plan you review before anything changes.'
              : 'Instant cuts, silence removal & looks work offline right now; connect a free model for custom chat instructions.'}
          </p>
        </div>
        {aiReady ? (
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            iconLeft={<IconSettings size={14} />}
            aria-label="Open AI settings"
            title="AI settings"
            onClick={onOpenSettings}
          />
        ) : (
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<IconKey size={13} />}
            onClick={onOpenSettings}
          >
            Connect Free AI
          </Button>
        )}
      </div>

      <Tabs
        items={MODE_TABS}
        value={tab}
        onChange={(id) =>
          setTab(id === 'chat' ? 'chat' : id === 'clips' ? 'clips' : id === 'styles' ? 'styles' : 'direct')
        }
        ariaLabel="AI Director modes"
        variant="segmented"
      />

      {tab === 'chat' ? <AgentChatPanel playhead={playhead} fps={fps} onOpenSettings={onOpenSettings} /> : null}

      {lastApplied ? (
        <div className="aidirector__applied" role="status">
          <IconCheck size={14} />
          <div className="aidirector__applied-main">
            <p className="aidirector__applied-title">Applied {lastApplied.label}</p>
            <p className="aidirector__applied-note">
              {lastApplied.ops} operation{lastApplied.ops === 1 ? '' : 's'} written as one undo step.
            </p>
          </div>
          <Button variant="ghost" size="sm" disabled={!canUndo} onClick={undoAiEdit}>
            Undo AI Edit
          </Button>
        </div>
      ) : null}

      {notice ? (
        <div className="aidirector__notice" role="status">
          <IconInfo size={14} />
          <p>{notice}</p>
        </div>
      ) : needsFootage ? (
        <div className="aidirector__notice" role="status">
          <IconInfo size={14} />
          <p>
            No footage yet — describe a reel and the motion compiler writes it from scratch (code or Scene DSL, no
            media needed). The footage actions light up once there is something on the timeline.
          </p>
        </div>
      ) : null}

      {tab === 'direct' ? (
        <>
          <Field
            label={reelPreferred ? 'Describe the reel' : 'Describe your edit'}
            htmlFor="aidirector-prompt"
            hint={
              reelPreferred
                ? 'No footage needed. The compiler writes the scenes, verifies every frame, then adds one undoable reel.'
                : aiReady
                ? 'The model plans first — nothing is applied without your review.'
                : OFFLINE_DIRECTOR_NOTE
            }
          >
            <TextArea
              id="aidirector-prompt"
              placeholder="Make a 30s punchy reel, cut dead air, add warm film grade…"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              rows={3}
            />
          </Field>

          <div className="chips" role="radiogroup" aria-label="What should the AI make">
            <button
              type="button"
              role="radio"
              aria-checked={!reelPreferred}
              disabled={needsFootage}
              className={`chip ${!reelPreferred ? 'is-checked' : ''}`.trim()}
              onClick={() => setReelMode(false)}
            >
              Edit footage
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={reelPreferred}
              className={`chip ${reelPreferred ? 'is-checked' : ''}`.trim()}
              onClick={() => setReelMode(true)}
            >
              Motion reel (code / scene)
            </button>
          </div>

          {reelPreferred ? (
            <div className="chips" role="radiogroup" aria-label="Reel duration">
              {[10, 15, 30, 45, 60].map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  role="radio"
                  aria-checked={reelDuration === seconds}
                  className={`chip ${reelDuration === seconds ? 'is-checked' : ''}`.trim()}
                  onClick={() => setReelDuration(seconds)}
                >
                  {seconds}s
                </button>
              ))}
            </div>
          ) : null}

          <div className="aidirector__row">
            <Button
              variant="primary"
              size="sm"
              iconLeft={<IconWand size={14} />}
              disabled={busyGenerating}
              onClick={() => void generate(prompt)}
            >
              {busyGenerating ? 'Generating…' : reelPreferred ? 'Generate motion reel' : 'Generate Edit'}
            </Button>
            {runner.status === 'planning' ? (
              <Button variant="ghost" size="sm" onClick={runner.cancel}>
                Cancel
              </Button>
            ) : null}
            {aiReady ? (
              <Button variant="ghost" size="sm" onClick={() => void generateOffline()}>
                Build offline instead
              </Button>
            ) : null}
          </div>

          {reelProgress ? (
            <div className="aidirector__notice" role="status">
              <IconInfo size={14} />
              <p>
                {reelProgress.detail ?? 'Compiling'}
                {reelProgress.stage !== 'done' ? ` · ${reelPercent}%` : ''}
                {reelProgress.stage !== 'done' && reelActiveStage >= 0
                  ? ` · Stage ${reelActiveStage + 1}/${REEL_STAGES.length}: ${REEL_STAGES[reelActiveStage].label}`
                  : ''}
              </p>
            </div>
          ) : null}

          {reelResult ? (
            <div className="aidirector__plan">
              <div className="aidirector__plan-head">
                <span className="t-eyebrow">Compiled reel</span>
                <span className="t-mono">{reelResult.engine}</span>
              </div>
              <p className="aidirector__plan-summary">{reelResult.title}</p>
              <p className="aidirector__hint">
                {reelResult.scenes.length} scenes · {reelResult.providerSummary}
                {reelResult.fallbackScenes > 0
                  ? ` · ${reelResult.fallbackScenes} from the deterministic DSL fallback`
                  : ' · every scene verified'}
              </p>
              {reelResult.warnings.length > 0 ? (
                <ul className="aidirector__notes">
                  {reelResult.warnings.slice(0, 4).map((warning) => (
                    <li key={warning} className="t-mono">
                      {warning}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {runner.error ? (
            <div className="aidirector__issue" role="alert">
              <p className="aidirector__issue-title">{runner.error.kind}</p>
              <p className="aidirector__issue-body">{describeAiFailure(runner.error)}</p>
              <Button variant="secondary" size="sm" onClick={() => void generateOffline()}>
                Build this edit offline
              </Button>
            </div>
          ) : null}

          {preview ? (
            <div className="aidirector__plan">
              <div className="aidirector__plan-head">
                <span className="t-eyebrow">Edit plan review</span>
                <Tag tone={preview.origin === 'ai' ? 'success' : 'neutral'}>
                  {preview.origin === 'ai' ? 'AI plan' : 'Local Film Grammar'}
                </Tag>
              </div>
              <p className="aidirector__plan-summary">{preview.plan.summary || preview.title}</p>
              <ul className="aidirector__badges">
                {describePlanOps(preview.plan).map((badge) => (
                  <li key={badge.op} className="aidirector__badge">
                    <span className="t-num">{badge.count}</span> {badge.label}
                  </li>
                ))}
              </ul>
              {preview.notes.length > 0 ? (
                <ul className="aidirector__notes">
                  {preview.notes.slice(0, 4).map((note, index) => (
                    <li key={`${index}-${note}`}>{note}</li>
                  ))}
                </ul>
              ) : null}
              {preview.plan.ops.length === 0 ? (
                <p className="aidirector__hint">This plan has no operations to apply.</p>
              ) : null}
              <div className="aidirector__plan-actions">
                <Button
                  variant="primary"
                  size="sm"
                  iconLeft={<IconCheck size={13} />}
                  disabled={preview.plan.ops.length === 0}
                  onClick={applyPreview}
                >
                  Apply Edit
                </Button>
                <Button variant="ghost" size="sm" onClick={discardPreview}>
                  Discard
                </Button>
              </div>
            </div>
          ) : null}

          <div className="aidirector__blockhead">
            <span className="t-eyebrow">1-click smart actions</span>
            <span className="t-meta">
              {hasClips ? `${project.clips.length} clips on the timeline` : 'Timeline is empty'}
            </span>
          </div>

          <div className="aidirector__actions">
            {actions.map((action) => {
              const Glyph = action.icon;
              const running = busy === action.id;
              return (
                <button
                  key={action.id}
                  type="button"
                  className={`aidirector__action ${action.disabled ? 'is-disabled' : ''}`.trim()}
                  disabled={action.disabled || running}
                  title={action.disabled ? action.note : undefined}
                  onClick={action.run}
                >
                  <span className="aidirector__action-icon">
                    <Glyph size={15} />
                  </span>
                  <span className="aidirector__action-main">
                    <span className="aidirector__action-label">
                      {running ? 'Working…' : action.label}
                    </span>
                    <span className="aidirector__action-note">{action.note}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="aidirector__playhead t-meta">
            Playhead <Timecode seconds={playhead} fps={fps} className="mm-timecode" />
            {beats && beats.length > 0 ? <span> · {beats.length} beats detected</span> : null}
          </div>
        </>
      ) : null}

      {tab === 'clips' ? (
        <>
          <div className="aidirector__blockhead">
            <span className="t-eyebrow">Long video → ranked shorts</span>
            <span className="t-meta">AutoCut</span>
          </div>
          <Field label="Target clip length">
            <Tabs
              items={DURATION_TABS}
              value={clipTargetSec}
              onChange={setClipTargetSec}
              ariaLabel="Target clip length"
              variant="segmented"
            />
          </Field>
          <Field label="Tightness">
            <Tabs
              items={TIGHTNESS_TABS}
              value={tightness}
              onChange={setTightness}
              ariaLabel="Cut tightness"
              variant="segmented"
            />
          </Field>
          <div className="aidirector__row">
            <Button
              variant="primary"
              size="sm"
              iconLeft={<IconScissors size={14} />}
              disabled={busy === 'autocut'}
              onClick={() => void findBestClips()}
            >
              {busy === 'autocut' ? 'Finding…' : 'Find Best Clips'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              iconLeft={<IconArrowRight size={13} />}
              onClick={onOpenAutoCutStudio}
            >
              Open Full AutoCut Studio
            </Button>
          </div>
          {preview ? (
            <div className="aidirector__plan">
              <div className="aidirector__plan-head">
                <span className="t-eyebrow">Candidate cut</span>
                <Tag tone="neutral">AutoCut</Tag>
              </div>
              <p className="aidirector__plan-summary">{preview.plan.summary || preview.title}</p>
              <ul className="aidirector__badges">
                {describePlanOps(preview.plan).map((badge) => (
                  <li key={badge.op} className="aidirector__badge">
                    <span className="t-num">{badge.count}</span> {badge.label}
                  </li>
                ))}
              </ul>
              <div className="aidirector__plan-actions">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={preview.plan.ops.length === 0}
                  onClick={applyPreview}
                >
                  Apply Edit
                </Button>
                <Button variant="ghost" size="sm" onClick={discardPreview}>
                  Discard
                </Button>
              </div>
            </div>
          ) : (
            <p className="aidirector__hint">
              AutoCut ranks the strongest moments in a long source and returns a plan you review before applying.
            </p>
          )}
        </>
      ) : null}

      {tab === 'styles' ? (
        <>
          <div className="aidirector__blockhead">
            <span className="t-eyebrow">Master styles</span>
            <span className="t-meta">Local Film Grammar</span>
          </div>
          <div className="aidirector__presets">
            {(Object.keys(MASTER_STYLES) as MasterEditStyleId[]).map((styleId) => {
              const style = MASTER_STYLES[styleId];
              return (
                <div key={styleId} className="aidirector__preset">
                  <div className="aidirector__preset-head">
                    <span className="aidirector__preset-name">{style.name}</span>
                    <span className="t-mono">{style.recommendedAspect}</span>
                  </div>
                  <p className="aidirector__preset-desc">{style.tagline}</p>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy === `style-${styleId}` || !hasVisualMedia}
                    onClick={() =>
                      void runAssembly(`style-${styleId}`, styleId, `${style.name} cut`, false)
                    }
                  >
                    {busy === `style-${styleId}` ? 'Assembling…' : 'Apply'}
                  </Button>
                </div>
              );
            })}
          </div>

          <div className="aidirector__blockhead">
            <span className="t-eyebrow">Looks & vibes</span>
            <span className="t-meta">{VIBES.length} recipes</span>
          </div>
          <div className="aidirector__vibes" role="listbox" aria-label="Vibe recipes">
            {VIBES.map((vibe) => {
              const selected = selectedVibe?.id === vibe.id;
              return (
                <button
                  key={vibe.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`aidirector__vibe ${selected ? 'is-selected' : ''}`.trim()}
                  onClick={() => setVibeId(vibe.id)}
                >
                  <VibeSwatch vibe={vibe} />
                  <span className="aidirector__vibe-name">{vibe.name}</span>
                </button>
              );
            })}
          </div>
          <div className="aidirector__row">
            <Field label="Intensity" htmlFor="aidirector-intensity">
              <Select
                id="aidirector-intensity"
                value={intensity}
                onChange={setIntensity}
                options={INTENSITY_OPTIONS}
              />
            </Field>
            <Button variant="primary" size="sm" onClick={applyVibe} disabled={!selectedVibe}>
              Apply {selectedVibe ? selectedVibe.name : 'look'}
            </Button>
          </div>
          {preview ? (
            <div className="aidirector__plan">
              <div className="aidirector__plan-head">
                <span className="t-eyebrow">Edit plan review</span>
                <Tag tone="neutral">{preview.title}</Tag>
              </div>
              <p className="aidirector__plan-summary">{preview.plan.summary || preview.title}</p>
              <ul className="aidirector__badges">
                {describePlanOps(preview.plan).map((badge) => (
                  <li key={badge.op} className="aidirector__badge">
                    <span className="t-num">{badge.count}</span> {badge.label}
                  </li>
                ))}
              </ul>
              <div className="aidirector__plan-actions">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={preview.plan.ops.length === 0}
                  onClick={applyPreview}
                >
                  Apply Edit
                </Button>
                <Button variant="ghost" size="sm" onClick={discardPreview}>
                  Discard
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      <div className="aidirector__links">
        {onOpenAutoEdit ? (
          <button type="button" className="aidirector__link" onClick={onOpenAutoEdit}>
            <IconWand size={13} /> Auto-edit studio
          </button>
        ) : null}
        {onOpenAutoCutStudio ? (
          <button type="button" className="aidirector__link" onClick={onOpenAutoCutStudio}>
            <IconScissors size={13} /> AutoCut studio
          </button>
        ) : null}
        {onOpenMotionStudio ? (
          <button type="button" className="aidirector__link" onClick={onOpenMotionStudio}>
            <IconMotion size={13} /> Motion templates
          </button>
        ) : null}
        {onOpenCaptions ? (
          <button type="button" className="aidirector__link" onClick={onOpenCaptions}>
            <IconCaptions size={13} /> Caption editor
          </button>
        ) : null}
        <span className="aidirector__links-spacer" />
      </div>
    </div>
  );
}

export default AiDirectorPanel;
