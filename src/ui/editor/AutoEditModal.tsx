/**
 * Master Auto-Editor Modal.
 *
 * Provides a broadcast-grade console for automatic sequence generation:
 * - 4 Master Styles (Viral Beat-Sync, Cinematic Documentary, Talking-Head, Hype Trailer)
 * - Pacing, J/L-Cut audio leads, simulated B-camera punch-ins, audio ducking
 * - Dual-engine execution: free models + instant offline film grammar fallback
 * - Real-time analysis stage progress and 1-click timeline assembly
 */
import { useState } from 'react';
import {
  Button,
  Dialog,
  Field,
  Progress,
  Select,
  Tag,
  TextInput,
  Toggle,
  useToast,
} from '@/ui/primitives';
import {
  IconCheck,
  IconClose,
  IconFilm,
  IconImport,
  IconWand,
} from '@/ui/icons';
import {
  MASTER_STYLES,
  runMasterAutoEdit,
  type MasterEditOptions,
  type MasterEditStage,
  type MasterEditStyleId,
  type MasterPacing,
} from '@/ai/masterEdit';
import { useEditorStore } from '@/core/store';
import { pickAndImportMedia } from '@/ui/media/pickAndImport';
import './autoEditModal.css';

export interface AutoEditModalProps {
  open: boolean;
  onClose: () => void;
  /** receives the beat onsets the cut snapped to, so the ruler can mark them */
  onBeats?: (beats: number[]) => void;
}

const STAGE_LABELS: Record<MasterEditStage, string> = {
  'analyzing-audio': '1/4 Analyzing acoustic dynamics & beat onsets…',
  'mapping-scenes': '2/4 Mapping scene cuts & visual energy…',
  'applying-film-grammar': '3/4 Applying film grammar (J-cuts, punch-ins, ducking)…',
  'generating-plan': '3/4 Prompting AI co-pilot…',
  complete: '4/4 Sequence assembled on timeline.',
};

export function AutoEditModal({ open, onClose, onBeats }: AutoEditModalProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const addMedia = useEditorStore((s) => s.addMedia);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);

  const [styleId, setStyleId] = useState<MasterEditStyleId>('viral-beat-sync');
  const [pacing, setPacing] = useState<MasterPacing>('dynamic');
  const [aspect, setAspect] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [hookText, setHookText] = useState('');
  const [topicText, setTopicText] = useState('');
  const [authorName, setAuthorName] = useState('');
  const [enableJLCuts, setEnableJLCuts] = useState(true);
  const [enablePunchIn, setEnablePunchIn] = useState(true);
  const [enableDucking, setEnableDucking] = useState(true);
  const [enableCaptions, setEnableCaptions] = useState(true);
  const [enableMotion, setEnableMotion] = useState(true);
  const [engineMode, setEngineMode] = useState<'dual-engine' | 'local-grammar-only'>('dual-engine');

  const [isProcessing, setIsProcessing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [stage, setStage] = useState<MasterEditStage>('analyzing-audio');
  const [percent, setPercent] = useState(0);
  const [stageDetail, setStageDetail] = useState('');

  const activeDescriptor = MASTER_STYLES[styleId];
  const videoMediaCount = project.media.filter((m) => m.kind === 'video').length;

  const handleImport = async () => {
    setIsImporting(true);
    try {
      const { imported, failed } = await pickAndImportMedia();
      if (imported.length > 0) {
        addMedia(imported);
        toast({ message: `Imported ${imported.length} video file(s).`, tone: 'success' });
      }
      if (failed.length > 0) {
        toast({ message: `Could not import ${failed[0].name}`, tone: 'danger' });
      }
    } finally {
      setIsImporting(false);
    }
  };

  const handleExecute = async () => {
    if (videoMediaCount === 0) {
      toast({ message: 'Import video footage into your project bin before generating a cut.', tone: 'default' });
      return;
    }

    setIsProcessing(true);
    setPercent(10);
    setStage('analyzing-audio');
    setStageDetail('Scanning acoustic transients…');

    try {
      const options: MasterEditOptions = {
        styleId,
        pacing,
        aspectRatio: aspect,
        enableJLCuts,
        enableCameraPunchIn: enablePunchIn,
        enableMusicDucking: enableDucking,
        enableCaptions,
        enableMotionGraphics: enableMotion,
        hookText: hookText.trim() || undefined,
        topicText: topicText.trim() || undefined,
        authorName: authorName.trim() || undefined,
        engineMode,
        onProgress: (stg, pct, det) => {
          setStage(stg);
          setPercent(pct);
          setStageDetail(det);
        },
      };

      const result = await runMasterAutoEdit(project, options);

      // Apply the generated atomic EditPlan to the editor store
      const outcome = applyEditPlan(result.plan);
      onBeats?.(result.beats ?? []);

      if (outcome.ok) {
        toast({ message: `Sequence generated: ${result.summary} (${result.stats.totalCuts} cuts)`, tone: 'success' });
        onClose();
      } else {
        toast(`Edit plan warnings: ${outcome.issues.join('; ')}`);
        onClose();
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      toast({ message: `Auto-edit error: ${msg}`, tone: 'danger' });
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={isProcessing ? () => {} : onClose}
      title=""
      width={840}
      hideClose
      className="aemodal-dialog"
    >
      <div className="aemodal" role="region" aria-label="Auto-Edit Sequence Generator">
        {/* Header */}
        <div className="aemodal__head">
          <div className="aemodal__titles">
            <div className="aemodal__badge-row">
              <span className="aemodal__kicker t-mono">SEQUENCE GENERATOR</span>
              <Tag tone="outline">Grammar Engine</Tag>
            </div>
            <h2 className="aemodal__title">Auto-Edit Sequence</h2>
            <p className="aemodal__desc">
              Deterministic film grammar: acoustic beat synchronization, multi-angle punch-ins, J/L-cuts, and motion callouts.
            </p>
          </div>
          {!isProcessing ? (
            <button type="button" className="aemodal__close" onClick={onClose} aria-label="Close sequence generator">
              <IconClose size={18} />
            </button>
          ) : null}
        </div>

        {/* Media requirement reminder */}
        {videoMediaCount === 0 ? (
          <div className="aemodal__warnbanner">
            <IconFilm size={16} />
            <div style={{ flex: 1 }}>
              <span>Auto-Edit requires video files to detect cuts, acoustic beats, and speech.</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              iconLeft={<IconImport size={13} />}
              disabled={isImporting}
              onClick={handleImport}
            >
              {isImporting ? 'Importing…' : 'Import video'}
            </Button>
          </div>
        ) : null}

        {/* Master Style Cards */}
        <div className="aemodal__section">
          <label className="aemodal__section-label t-eyebrow">Editing style</label>
          <div className="aemodal__style-grid" role="radiogroup" aria-label="Master Styles">
            {(Object.keys(MASTER_STYLES) as MasterEditStyleId[]).map((key) => {
              const desc = MASTER_STYLES[key];
              const isSelected = styleId === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`aestyle-card ${isSelected ? 'is-selected' : ''}`.trim()}
                  onClick={() => {
                    setStyleId(key);
                    setPacing(desc.defaultPacing);
                    setAspect(desc.recommendedAspect);
                  }}
                >
                  <div className="aestyle-card__top">
                    <span className="aestyle-card__badge t-mono">{desc.recommendedAspect}</span>
                    {isSelected ? (
                      <span className="aestyle-card__check">
                        <IconCheck size={12} />
                      </span>
                    ) : null}
                  </div>
                  <h3 className="aestyle-card__name">{desc.name}</h3>
                  <p className="aestyle-card__tagline">{desc.tagline}</p>
                  <p className="aestyle-card__desc">{desc.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Fine-Tuning Settings */}
        <div className="aemodal__settings-grid">
          {/* Left Column: Pacing & Framing */}
          <div className="aemodal__col">
            <Field label="Cut pacing & rhythm" hint="Average duration between cuts">
              <Select
                ariaLabel="Pacing"
                value={pacing}
                onChange={(val) => setPacing(val as MasterPacing)}
                options={[
                  { value: 'relaxed', label: 'Relaxed (4.0s – 7.5s takes · Cinematic)' },
                  { value: 'dynamic', label: 'Dynamic (1.8s – 3.4s takes · Standard)' },
                  { value: 'hyper', label: 'Hyper (0.6s – 1.6s takes · Beat Sync)' },
                ]}
              />
            </Field>

            <Field label="Aspect ratio" hint="Target canvas dimensions">
              <Select
                ariaLabel="Aspect Ratio"
                value={aspect}
                onChange={(val) => setAspect(val as '9:16' | '16:9' | '1:1')}
                options={[
                  { value: '9:16', label: 'Vertical 9:16 (TikTok / Reels / Shorts)' },
                  { value: '16:9', label: 'Horizontal 16:9 (YouTube / Cinema)' },
                  { value: '1:1', label: 'Square 1:1 (Feed Post)' },
                ]}
              />
            </Field>

            <Field label="Opening hook / title text" hint="Text for the opening motion graphic">
              <TextInput
                value={hookText}
                placeholder="e.g. Episode Title or Hook"
                onChange={(e) => setHookText(e.target.value)}
              />
            </Field>
          </div>

          {/* Right Column: Master Film Grammar Toggles */}
          <div className="aemodal__col">
            <label className="aemodal__section-label t-eyebrow">Film grammar rules</label>
            <div className="aemodal__toggles">
              <Toggle
                label="J-Cuts & L-Cuts (0.35s Audio Lead)"
                checked={enableJLCuts}
                onChange={setEnableJLCuts}
              />
              <Toggle
                label="Simulated Multi-Cam Punch-Ins (1.2x)"
                checked={enablePunchIn}
                onChange={setEnablePunchIn}
              />
              <Toggle
                label="Music Ducking (-14dB under voice)"
                checked={enableDucking}
                onChange={setEnableDucking}
              />
              <Toggle
                label="Dynamic Captions / Subtitles"
                checked={enableCaptions}
                onChange={setEnableCaptions}
              />
              <Toggle
                label="Motion Graphics & Chapters"
                checked={enableMotion}
                onChange={setEnableMotion}
              />
            </div>

            <Field label="Execution engine" hint="Local film grammar works offline; dual-engine coordinates AI models">
              <Select
                ariaLabel="Execution Engine"
                value={engineMode}
                onChange={(val) => setEngineMode(val as 'dual-engine' | 'local-grammar-only')}
                options={[
                  { value: 'dual-engine', label: 'Dual-Engine (Free Model Co-Pilot + Local Fallback)' },
                  { value: 'local-grammar-only', label: 'Local Film Grammar Only (Instant / Offline)' },
                ]}
              />
            </Field>
          </div>
        </div>

        {/* Processing Indicator */}
        {isProcessing ? (
          <div className="aemodal__progress-zone">
            <div className="aemodal__progress-labels">
              <span className="t-mono aemodal__stage-title">{STAGE_LABELS[stage]}</span>
            </div>
            <Progress value={percent / 100} detail={stageDetail} />
          </div>
        ) : null}

        {/* Footer Actions */}
        <div className="aemodal__foot">
          <div className="aemodal__techniques t-meta">
            Techniques: {activeDescriptor.features.slice(0, 3).join(' · ')}
          </div>
          <div className="aemodal__actions">
            <Button variant="ghost" onClick={onClose} disabled={isProcessing}>
              Cancel
            </Button>
            <Button
              variant="primary"
              iconLeft={<IconWand size={15} />}
              onClick={handleExecute}
              disabled={isProcessing || videoMediaCount === 0}
            >
              {isProcessing ? 'Generating sequence…' : 'Apply sequence'}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
