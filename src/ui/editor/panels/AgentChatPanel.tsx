/**
 * Conversational editing co-pilot.
 *
 * The AI Director's Chat mode: describe an edit in plain language and the agent
 * inspects the timeline, calls tools against a *draft* copy of the project,
 * validates the resulting frames, and shows exactly what it did before anything
 * touches the real timeline. Applying is one undoable step.
 *
 * It never pretends: when no provider can answer, the deterministic tool planner
 * runs the explicit commands it understood and the reply says so.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Tag, TextArea, useToast } from '@/ui/primitives';
import { IconAlert, IconCheck, IconRefresh, IconWand } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import { projectDuration } from '@/core/project';
import { isAiError } from '@/ai/errors';
import {
  runConversationalAgentTurn,
  type AgentChatMessage,
  type AgentLoopEvent,
  type AgentTurnResult,
} from '@/ai/agent/loop';
import type { AgentToolExecution } from '@/ai/agent/tools';
import './AiDirectorPanel.css';

/** One-line ideas that map cleanly onto the deterministic tool set. */
const QUICK_TURNS: readonly string[] = [
  'Remove every silence and tighten the pacing',
  'Add a 15s kinetic launch reel at the end',
  'Make the hook punchier and add captions',
  'Apply a warm cinematic look to every clip',
];

interface ThreadEntry {
  message: AgentChatMessage;
  /** Live tool feed for this assistant turn. */
  feed?: AgentToolExecution[];
}

function toolBadge(execution: AgentToolExecution): string {
  const name = execution.name.replace(/_/g, ' ');
  return execution.ok ? `✓ ${name}` : `✕ ${name}`;
}

export interface AgentChatPanelProps {
  playhead: number;
  fps: number;
  onOpenSettings?: () => void;
}

export function AgentChatPanel({ playhead, fps, onOpenSettings }: AgentChatPanelProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const selectedClipIds = useEditorStore((s) => s.selection.clipIds);
  const applyOps = useEditorStore((s) => s.applyOps);

  const [thread, setThread] = useState<ThreadEntry[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState<AgentTurnResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const history = useMemo(() => thread.map((entry) => entry.message), [thread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [thread.length, status]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busy) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(true);
      setStatus('Reading the timeline…');
      setPending(null);

      const userEntry: ThreadEntry = {
        message: { id: `user-${Date.now()}`, role: 'user', content: text },
      };
      setThread((prev) => [...prev, userEntry]);
      setInput('');

      try {
        const result = await runConversationalAgentTurn({
          project,
          userMessage: text,
          history,
          playhead,
          selectedClipIds,
          signal: controller.signal,
          onEvent: (event: AgentLoopEvent) => {
            if (event.type === 'status') setStatus(event.message);
            if (event.type === 'tool-start') setStatus(`Running ${event.name.replace(/_/g, ' ')}…`);
          },
        });

        setThread((prev) => [
          ...prev,
          {
            message: {
              id: `assistant-${Date.now()}`,
              role: 'assistant',
              content: result.assistantMessage,
              toolCalls: result.toolCalls,
              opsCount: result.ops.length,
              offlineFallback: result.offlineFallback,
              providerSummary: result.providerSummary,
            },
            feed: result.toolCalls,
          },
        ]);
        setPending(result.ops.length > 0 ? result : null);
        setStatus('');
      } catch (error) {
        if (isAiError(error) && error.kind === 'aborted') {
          setStatus('');
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        setThread((prev) => [
          ...prev,
          {
            message: {
              id: `assistant-error-${Date.now()}`,
              role: 'assistant',
              content: `That turn failed: ${message}`,
            },
          },
        ]);
        setStatus('');
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, history, playhead, project, selectedClipIds],
  );

  const apply = useCallback(() => {
    if (!pending) return;
    const applied = applyOps(`AI: ${pending.assistantMessage.slice(0, 60)}`, pending.ops);
    if (!applied.changed) {
      toast({ message: 'Nothing changed — those edits were already in place.', tone: 'default' });
      setPending(null);
      return;
    }
    toast({
      message: `Applied ${pending.ops.length} change${pending.ops.length === 1 ? '' : 's'} as one undo step.`,
      tone: 'success',
    });
    setPending(null);
  }, [applyOps, pending, toast]);

  const durationSec = Math.round(projectDuration(project));

  return (
    <div className="agentchat">
      <div className="aidirector__blockhead">
        <span className="t-eyebrow">Conversational co-pilot</span>
        <span className="t-meta">
          {project.clips.length} clips · {durationSec}s
          {selectedClipIds.length > 0 ? ` · ${selectedClipIds.length} selected` : ''}
        </span>
      </div>

      {thread.length === 0 ? (
        <div className="agentchat__intro">
          <p className="panelnote">
            Ask for an edit in plain language. The agent reads the timeline, makes changes on a draft, verifies the
            frames, and shows them here before anything is applied.
          </p>
          <div className="chips" role="group" aria-label="Suggested requests">
            {QUICK_TURNS.map((idea) => (
              <button key={idea} type="button" className="chip" onClick={() => void send(idea)}>
                {idea}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ol className="agentchat__thread" aria-live="polite">
          {thread.map((entry) => (
            <li key={entry.message.id} className={`agentchat__turn agentchat__turn--${entry.message.role}`}>
              <div className="agentchat__bubble">
                <p className="agentchat__text">{entry.message.content}</p>
                {entry.feed && entry.feed.length > 0 ? (
                  <ul className="agentchat__tools">
                    {entry.feed.map((execution) => (
                      <li key={execution.id} className={`t-mono ${execution.ok ? 'is-ok' : 'is-bad'}`}>
                        {toolBadge(execution)} · {execution.summary}
                        <span className="agentchat__ms">{execution.durationMs}ms</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {entry.message.role === 'assistant' ? (
                  <div className="agentchat__meta t-meta">
                    {entry.message.offlineFallback ? (
                      <Tag tone="warning">offline tools</Tag>
                    ) : (
                      <Tag tone="accent">{entry.message.providerSummary ?? 'model'}</Tag>
                    )}
                    {entry.message.opsCount ? <span>{entry.message.opsCount} proposed change(s)</span> : null}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
          {busy ? (
            <li className="agentchat__turn agentchat__turn--assistant">
              <div className="agentchat__bubble agentchat__bubble--pending">
                <p className="agentchat__text">{status || 'Working…'}</p>
              </div>
            </li>
          ) : null}
        </ol>
      )}

      <div ref={endRef} />

      {pending ? (
        <div className="agentchat__draft" role="status">
          <div className="agentchat__draft-head">
            <IconWand size={14} />
            <p className="agentchat__draft-title">
              Draft ready — {pending.ops.length} change{pending.ops.length === 1 ? '' : 's'}
            </p>
          </div>
          {pending.validationReport ? (
            <p className="agentchat__draft-note t-meta">
              {pending.validationReport.ok ? (
                <>
                  <IconCheck size={12} /> frames verified · {pending.validationReport.checkedClips} motion clip
                  {pending.validationReport.checkedClips === 1 ? '' : 's'} checked
                </>
              ) : (
                <>
                  <IconAlert size={12} /> frame check flagged {pending.validationReport.issues.length} issue
                  {pending.validationReport.issues.length === 1 ? '' : 's'}
                </>
              )}
            </p>
          ) : (
            <p className="agentchat__draft-note t-meta">No motion scenes in this turn.</p>
          )}
          <div className="aidirector__row">
            <Button variant="primary" size="sm" iconLeft={<IconCheck size={13} />} onClick={apply}>
              Apply as one undo step
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPending(null)}>
              Discard draft
            </Button>
          </div>
        </div>
      ) : null}

      <TextArea
        rows={2}
        aria-label="Ask the editing co-pilot"
        placeholder="e.g. Cut the dead air, then add a kinetic title at the hook"
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            void send(input);
          }
        }}
      />

      <div className="aidirector__row">
        <Button
          variant="primary"
          size="sm"
          iconLeft={<IconWand size={13} />}
          disabled={busy || input.trim().length === 0}
          onClick={() => void send(input)}
        >
          {busy ? 'Working…' : 'Send'}
        </Button>
        {busy ? (
          <Button variant="ghost" size="sm" onClick={() => abortRef.current?.abort()}>
            Stop
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            iconLeft={<IconRefresh size={13} />}
            disabled={thread.length === 0}
            onClick={() => {
              setThread([]);
              setPending(null);
              setStatus('');
            }}
          >
            Clear chat
          </Button>
        )}
        {onOpenSettings ? (
          <Button variant="ghost" size="sm" onClick={onOpenSettings}>
            Providers
          </Button>
        ) : null}
      </div>

      <p className="panelnote">
        Runs on whatever provider is configured — DeepSeek, Gemini, OpenRouter, Ollama or a local CLI. With none
        configured, explicit commands still execute through the deterministic tool planner at {fps}fps.
      </p>
    </div>
  );
}

export default AgentChatPanel;
