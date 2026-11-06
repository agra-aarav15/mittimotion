import { useEffect, useState } from 'react';
import {
  Button,
  Field,
  Tag,
  TextArea,
  Timecode,
  useToast,
} from '@/ui/primitives';
import {
  IconArrowRight,
  IconCaptions,
  IconKey,
  IconMotion,
  IconScissors,
  IconWand,
} from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import { usePlanRunner, loadAiReadiness, type AiReadiness } from '@/ai/react';

export interface AgentPanelProps {
  playhead: number;
  fps: number;
  onOpenSettings?: () => void;
  onOpenAutoEdit?: () => void;
  onOpenMotionStudio?: () => void;
  onOpenCaptions?: () => void;
}

export function AgentPanel({
  playhead,
  fps,
  onOpenSettings,
  onOpenAutoEdit,
  onOpenMotionStudio,
  onOpenCaptions,
}: AgentPanelProps) {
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
            ? `${readiness?.enabledProviders ?? 0} enabled provider(s). The agent returns an edit plan you review before anything changes.`
            : 'Add a provider key in Settings. OpenAI-compatible, Gemini, Anthropic, or local endpoints.'}
        </p>
        {!ready ? (
          <Button variant="secondary" size="sm" onClick={onOpenSettings} iconRight={<IconArrowRight size={13} />}>
            Configure providers
          </Button>
        ) : null}
      </div>

      <Field
        label="Edit instruction"
        hint="The agent returns an edit plan. Nothing is applied without your review."
      >
        <TextArea
          placeholder="e.g. Cut this into a 30-second teaser, keep dialogue prominent, add lower thirds."
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          rows={3}
        />
      </Field>

      <div className="agentrow">
        <Button
          variant="primary"
          size="sm"
          disabled={runner.status === 'planning'}
          onClick={() => void runPlan(prompt)}
        >
          {runner.status === 'planning' ? 'Planning…' : 'Plan edit'}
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
              Apply plan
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
          { id: 'autoedit', label: 'Auto-Edit sequence', icon: IconWand, note: 'Intelligent cutting and pacing', onClick: onOpenAutoEdit },
          { id: 'plan', label: 'Plan a cut', icon: IconScissors, note: 'Send prompt to planner model', onClick: () => void runPlan(prompt || 'Cut this into a concise sequence.'), needsKey: !ready },
          { id: 'captions', label: 'Caption timeline', icon: IconCaptions, note: 'Generate speech subtitles', onClick: onOpenCaptions, needsKey: !ready },
          { id: 'motion', label: 'Add motion graphic', icon: IconMotion, note: 'Insert title or callout', onClick: onOpenMotionStudio },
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
        Edit plans are validated against the timeline schema before execution. Operations are applied as an atomic undo step.
      </p>
    </div>
  );
}
