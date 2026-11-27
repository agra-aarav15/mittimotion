/**
 * Conversational Multi-Tool AI Agent Loop (OpenChatCut-style).
 *
 * Runs multi-turn tool calls against a cloned draft `Project`:
 *   inspect_timeline -> add_motion_scene / cut_silences / apply_color_look /
 *   add_captions / update_clips -> validate_frames
 *
 * Works seamlessly with ANY configured provider (API key, Ollama, CLI) via
 * `createAnyProviderCompletion`, AND falls back honestly to deterministic tool
 * execution for explicit commands when offline or unconfigured.
 */
import { extractJsonObject } from '../../core/schema';
import type { EditOp, Project, TransitionType } from '../../core/types';
import { AiError, isAiError } from '../errors';
import { parseDuration } from '../autocut/instruction';
import { createAnyProviderCompletion, matchMotionBlueprint, type MotionCompletion } from '../motionCompiler';
import { selectSkills } from '../skills/selector';
import {
  AGENT_TOOL_SPECS,
  cloneDraftProject,
  executeAgentTool,
  resolveAccentColor,
  type AgentToolExecution,
  type AgentToolName,
} from './tools';

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: AgentToolExecution[];
  opsCount?: number;
  offlineFallback?: boolean;
  providerSummary?: string;
}

export type AgentLoopEvent =
  | { type: 'tool-start'; name: AgentToolName; args: Record<string, unknown> }
  | { type: 'tool-done'; execution: AgentToolExecution }
  | { type: 'status'; message: string };

export interface RunAgentTurnInput {
  project: Project;
  userMessage: string;
  history?: AgentChatMessage[];
  playhead?: number;
  selectedClipIds?: string[];
  maxSteps?: number;
  /** Optional provider completion seam (defaults to any configured provider). */
  complete?: MotionCompletion;
  onEvent?: (event: AgentLoopEvent) => void;
  signal?: AbortSignal;
}

export interface AgentTurnResult {
  assistantMessage: string;
  toolCalls: AgentToolExecution[];
  draftProject: Project;
  ops: EditOp[];
  validationReport?: {
    ok: boolean;
    checkedClips: number;
    issues: string[];
  };
  /** Skill slugs injected into this run's prompt, for logs and support reports. */
  injectedSkills?: readonly string[];
  offlineFallback: boolean;
  providerSummary: string;
}

const VALID_TOOL_NAMES = new Set<AgentToolName>(AGENT_TOOL_SPECS.map((t) => t.name));

function buildAgentSystemPrompt(skillBlock: string): string {
  const toolDocs = AGENT_TOOL_SPECS.map(
    (t) => `- ${t.name}(${t.parameters}): ${t.description}`,
  ).join('\n');

  return [
    'You are the MittiMotion Conversational Editing Co-Pilot.',
    'You inspect the project and apply edits by invoking tools against a safe draft timeline (never mutating live state without user review).',
    'Available tools:',
    toolDocs,
    '',
    'RESPONSE FORMAT (strict JSON object, no markdown fences):',
    '{ "thought"?: string, "toolCalls"?: [ { "name": TOOL_NAME, "args": { ... } } ], "finalResponse"?: string }',
    '',
    'Rules:',
    '1. On the first step, call inspect_timeline if you need clip ids, durations, or media details.',
    '2. When making edits, call the concrete tool(s), observe their JSON results, and then call validate_frames if motion scenes were added or modified.',
    '3. Once all edits are done and validated, return "finalResponse" with NO "toolCalls" summarizing exactly what changed.',
    '4. Be honest: never claim an edit succeeded if a tool returned ok=false.',
    // Skills go last: they add taste and verification guidance for this one request and
    // must never outrank the tool contract or the scene/script/component contracts above.
    ...(skillBlock ? ['', skillBlock] : []),
  ].join('\n');
}

function parseModelTurn(raw: string): {
  toolCalls: Array<{ name: AgentToolName; args: Record<string, unknown> }>;
  finalResponse?: string;
} | null {
  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const callsRaw = Array.isArray(obj.toolCalls) ? obj.toolCalls : [];
  const toolCalls: Array<{ name: AgentToolName; args: Record<string, unknown> }> = [];
  for (const item of callsRaw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name === 'string' && VALID_TOOL_NAMES.has(rec.name as AgentToolName)) {
      const args = rec.args && typeof rec.args === 'object' && !Array.isArray(rec.args)
        ? (rec.args as Record<string, unknown>)
        : {};
      toolCalls.push({ name: rec.name as AgentToolName, args });
    }
  }
  const finalResponse = typeof obj.finalResponse === 'string' && obj.finalResponse.trim()
    ? obj.finalResponse.trim()
    : typeof obj.message === 'string' && obj.message.trim()
      ? obj.message.trim()
      : undefined;
  if (toolCalls.length === 0 && !finalResponse) return null;
  return { toolCalls, finalResponse };
}

// ---------------------------------------------------------------------------
// Deterministic offline tool planner (explicit commands + follow-ups)
// ---------------------------------------------------------------------------

interface PlannedStep {
  name: AgentToolName;
  args: Record<string, unknown>;
}

export function planDeterministicTools(userMessage: string, project: Project): PlannedStep[] {
  const text = userMessage.trim();
  const lower = text.toLowerCase();
  const steps: PlannedStep[] = [{ name: 'inspect_timeline', args: {} }];
  let touchedMotion = false;

  // 1. Silence removal / jump cut
  if (/\b(remove|cut|tighten|trim)\s+(the\s+)?(silence|silences|dead air|pauses|gaps)\b/i.test(text)) {
    steps.push({ name: 'cut_silences', args: { minGapSec: 0.25 } });
  }

  // 2. Motion reel / motion scene creation
  if (
    /\b(create|make|build|generate|add)\b.*\b(reel|motion|scene|intro|hook|outro|bento|hero|launch)\b/i.test(text) ||
    (project.clips.length === 0 && /\b(\d+\s*s|launch|promo|teaser|demo|walkthrough)\b/i.test(text))
  ) {
    const durationSec = parseDuration(text) ?? 15;
    const bp = matchMotionBlueprint(text);
    steps.push({
      name: 'add_motion_scene',
      args: {
        prompt: text,
        durationSec,
        blueprintId: bp.id,
        engine: 'auto',
      },
    });
    touchedMotion = true;
  }

  // 3. Follow-up: "Make the hook faster" / "Make scene N faster/slower"
  if (/\b(faster|shorter|snappier|quicker|speed up)\b/i.test(lower)) {
    const sceneMatch = /\b(?:scene|clip)\s*(\d+)\b/i.exec(lower);
    const clipIndex = sceneMatch ? Number(sceneMatch[1]) : 1;
    steps.push({
      name: 'update_clips',
      args: { clipIndex, durationScale: 0.7 },
    });
    touchedMotion = true;
  } else if (/\b(slower|longer|breathe|extend)\b/i.test(lower)) {
    const sceneMatch = /\b(?:scene|clip)\s*(\d+)\b/i.exec(lower);
    const clipIndex = sceneMatch ? Number(sceneMatch[1]) : 1;
    steps.push({
      name: 'update_clips',
      args: { clipIndex, durationScale: 1.3 },
    });
    touchedMotion = true;
  }

  // 4. Follow-up: "Change accent to amber" / color accent tweak
  const accentMatch = /\baccent\b(?:\s+(?:to|color))?\s+([a-z]+|#[0-9a-f]{3,8})\b/i.exec(text);
  if (accentMatch) {
    const color = resolveAccentColor(accentMatch[1]);
    steps.push({
      name: 'update_clips',
      args: { accent: color?.accent ?? accentMatch[1] },
    });
    touchedMotion = true;
  }

  // 5. Color look / vibe ("apply obsidian look", "apply warm film look")
  if (/\b(look|grade|vibe|obsidian|teal|amber|vintage|vhs|film|cinematic)\b/i.test(lower) && !accentMatch) {
    if (/\bapply\b|\bgrade\b|\blook\b|\bvibe\b|\bmake it\b/i.test(lower)) {
      steps.push({ name: 'apply_color_look', args: { look: text, intensity: 0.85 } });
      touchedMotion = true;
    }
  }

  // 6. Transition ("Add a transition before scene 3", "add dissolve")
  if (/\btransition|dissolve|wipe|zoom-punch|slide|glitch\b/i.test(lower)) {
    const sceneMatch = /\b(?:scene|clip)\s*(\d+)\b/i.exec(lower);
    const clipIndex = sceneMatch ? Number(sceneMatch[1]) : Math.min(3, Math.max(2, project.clips.length));
    const type: TransitionType = lower.includes('wipe')
      ? 'wipe-left'
      : lower.includes('zoom')
        ? 'zoom-punch'
        : lower.includes('glitch')
          ? 'glitch'
          : lower.includes('fade')
            ? 'fade'
            : 'dissolve';
    steps.push({
      name: 'update_clips',
      args: { clipIndex, transitionIn: { type, duration: 0.45 } },
    });
  }

  // 7. Captions ("add captions", "add hormozi captions")
  if (/\bcaption|captions|subtitles\b/i.test(lower)) {
    const preset = lower.includes('hormozi')
      ? 'hormozi'
      : lower.includes('bounce')
        ? 'bounce'
        : lower.includes('karaoke')
          ? 'karaoke'
          : lower.includes('minimal')
            ? 'minimal'
            : 'bold';
    steps.push({ name: 'add_captions', args: { preset } });
  }

  // 8. Validate frames when motion changed or explicitly asked
  if (touchedMotion || /\bvalidate|check frames|verify\b/i.test(lower)) {
    steps.push({ name: 'validate_frames', args: {} });
  }

  return steps;
}

async function runDeterministicTurn(
  input: RunAgentTurnInput,
  draftInit: Project,
  reasonNote?: string,
  injectedSkills: readonly string[] = [],
): Promise<AgentTurnResult> {
  let draft = draftInit;
  const playhead = input.playhead ?? 0;
  const selectedClipIds = input.selectedClipIds ?? [];
  const toolCalls: AgentToolExecution[] = [];
  const ops: EditOp[] = [];
  let validationReport: AgentTurnResult['validationReport'];

  const planned = planDeterministicTools(input.userMessage, draft);
  for (const step of planned) {
    if (input.signal?.aborted) throw new AiError('aborted');
    input.onEvent?.({ type: 'tool-start', name: step.name, args: step.args });
    const { output, execution } = await executeAgentTool(step.name, step.args, {
      draftProject: draft,
      playhead,
      selectedClipIds,
      complete: input.complete,
      signal: input.signal,
    });
    draft = output.draftProject;
    ops.push(...output.ops);
    toolCalls.push(execution);
    input.onEvent?.({ type: 'tool-done', execution });

    if (step.name === 'validate_frames' && output.data) {
      validationReport = {
        ok: output.ok,
        checkedClips: Number(output.data.checkedMotionClips ?? 0),
        issues: Array.isArray(output.data.issues) ? (output.data.issues as string[]) : [],
      };
    }
  }

  const actionSummaries = toolCalls
    .filter((t) => t.name !== 'inspect_timeline')
    .map((t) => `${t.ok ? '✓' : '✗'} ${t.summary}`);

  const assistantMessage =
    actionSummaries.length > 0
      ? `${actionSummaries.join('\n')}${reasonNote ? `\n\n(${reasonNote})` : '\n\n(Executed via offline deterministic tools — review draft and click Apply.)'}`
      : `Inspected timeline (${draft.clips.length} clips). Try commands like "create 15s launch reel", "remove silence", "apply obsidian look", "make the hook faster", "change accent to amber", or "add a transition before scene 3".`;

  return {
    assistantMessage,
    toolCalls,
    draftProject: draft,
    ops,
    ...(validationReport ? { validationReport } : {}),
    injectedSkills: [...injectedSkills],
    offlineFallback: true,
    providerSummary: 'offline deterministic tools',
  };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export async function runConversationalAgentTurn(
  input: RunAgentTurnInput,
): Promise<AgentTurnResult> {
  if (input.signal?.aborted) throw new AiError('aborted');

  const maxSteps = Math.max(1, Math.min(8, input.maxSteps ?? 6));
  const playhead = input.playhead ?? 0;
  const selectedClipIds = input.selectedClipIds ?? [];
  let draft = cloneDraftProject(input.project);

  // The deterministic planner is the cheapest honest proxy for "the tool this request is
  // about to call": its steps are pure and it runs before the first model call, so the
  // selector can rank skills by tool overlap without waiting for the model.
  const plannedTools = planDeterministicTools(input.userMessage, input.project).map((step) => step.name);
  const skillSelection = selectSkills({
    message: input.userMessage,
    plannedTools,
  });
  const injectedSkills = skillSelection.entries.map((entry) => entry.skill.name);
  // One line per run: a support log should show exactly what taste the model was given.
  console.debug(`[agent] injected skills: ${injectedSkills.length > 0 ? injectedSkills.join(', ') : 'none'}`);

  const toolCalls: AgentToolExecution[] = [];
  const ops: EditOp[] = [];
  let validationReport: AgentTurnResult['validationReport'];
  let providerSummary = 'ai provider';

  const complete =
    input.complete ??
    createAnyProviderCompletion({
      onProvider: (summary) => {
        providerSummary = summary;
      },
    });

  const historyLines = (input.history ?? [])
    .slice(-6)
    .map((msg) => `${msg.role.toUpperCase()}: ${msg.content}`)
    .join('\n');

  const transcript: string[] = [
    historyLines ? `Recent conversation:\n${historyLines}` : '',
    `User request: ${input.userMessage.trim()}`,
    `Context: playhead=${playhead}s, selectedClipIds=${JSON.stringify(selectedClipIds)}`,
  ].filter(Boolean);

  let touchedMotion = false;
  let finalResponse = '';

  try {
    for (let step = 0; step < maxSteps; step += 1) {
      if (input.signal?.aborted) throw new AiError('aborted');
      input.onEvent?.({ type: 'status', message: `Thinking (step ${step + 1}/${maxSteps})…` });

      const raw = await complete({
        system: buildAgentSystemPrompt(skillSelection.injectedText),
        user: transcript.join('\n\n'),
        json: true,
        maxTokens: 2_048,
        signal: input.signal,
      });

      const parsed = parseModelTurn(raw);
      if (!parsed) {
        // If step 0 yielded non-JSON, degrade cleanly to deterministic tools.
        if (step === 0 && toolCalls.length === 0) {
          return runDeterministicTurn(
            input,
            draft,
            'Model returned unstructured output; ran deterministic tools',
            injectedSkills,
          );
        }
        finalResponse = raw.trim() || 'Completed requested edits.';
        break;
      }

      if (parsed.toolCalls.length === 0) {
        finalResponse = parsed.finalResponse ?? 'Ready to review.';
        break;
      }

      const stepResults: string[] = [];
      for (const call of parsed.toolCalls) {
        if (input.signal?.aborted) throw new AiError('aborted');
        input.onEvent?.({ type: 'tool-start', name: call.name, args: call.args });
        const { output, execution } = await executeAgentTool(call.name, call.args, {
          draftProject: draft,
          playhead,
          selectedClipIds,
          complete,
          signal: input.signal,
        });
        draft = output.draftProject;
        ops.push(...output.ops);
        toolCalls.push(execution);
        input.onEvent?.({ type: 'tool-done', execution });

        if (call.name === 'add_motion_scene' || call.name === 'update_clips' || call.name === 'apply_color_look') {
          if (output.ops.some((o) => o.op === 'add_motion' || o.op === 'update_clip')) {
            touchedMotion = true;
          }
        }
        if (call.name === 'validate_frames' && output.data) {
          validationReport = {
            ok: output.ok,
            checkedClips: Number(output.data.checkedMotionClips ?? 0),
            issues: Array.isArray(output.data.issues) ? (output.data.issues as string[]) : [],
          };
        }

        stepResults.push(
          `Tool ${call.name} -> ok=${execution.ok}: ${execution.summary}${
            execution.data && call.name !== 'load_skill'
              ? ` | data=${JSON.stringify(execution.data).slice(0, 1500)}`
              : ''
          }`,
        );
        // A loaded skill is only useful if the model can read it, and the generic 1500
        // character data slice above would cut the body in half.
        if (call.name === 'load_skill' && typeof execution.data?.body === 'string') {
          stepResults.push(`Loaded skill text:\n${execution.data.body.slice(0, 6_000)}`);
        }
      }

      transcript.push(`Tool results (step ${step + 1}):\n${stepResults.join('\n')}`);
      if (parsed.finalResponse) {
        finalResponse = parsed.finalResponse;
        break;
      }
    }

    // Ensure motion scenes were validated at least once before presenting draft.
    if (touchedMotion && !validationReport) {
      input.onEvent?.({ type: 'tool-start', name: 'validate_frames', args: {} });
      const { output, execution } = await executeAgentTool(
        'validate_frames',
        {},
        { draftProject: draft, playhead, selectedClipIds, signal: input.signal },
      );
      toolCalls.push(execution);
      input.onEvent?.({ type: 'tool-done', execution });
      if (output.data) {
        validationReport = {
          ok: output.ok,
          checkedClips: Number(output.data.checkedMotionClips ?? 0),
          issues: Array.isArray(output.data.issues) ? (output.data.issues as string[]) : [],
        };
      }
    }

    if (!finalResponse) {
      const lines = toolCalls.filter((t) => t.name !== 'inspect_timeline').map((t) => `• ${t.summary}`);
      finalResponse = lines.length > 0 ? lines.join('\n') : 'Timeline inspected.';
    }

    return {
      assistantMessage: finalResponse,
      toolCalls,
      draftProject: draft,
      ops,
      ...(validationReport ? { validationReport } : {}),
      injectedSkills: [...injectedSkills],
      offlineFallback: false,
      providerSummary,
    };
  } catch (error) {
    if (isAiError(error) && error.kind === 'aborted') throw error;
    const reason = isAiError(error) ? error.userMessage : error instanceof Error ? error.message : String(error);
    return runDeterministicTurn(
      input,
      cloneDraftProject(input.project),
      `Provider unavailable (${reason}); ran deterministic tools`,
      injectedSkills,
    );
  }
}
