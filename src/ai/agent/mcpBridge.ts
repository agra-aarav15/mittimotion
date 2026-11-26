/**
 * Renderer-side MCP bridge: listens for `mcp:command` events from Electron's
 * built-in Streamable HTTP MCP server and executes them cleanly against the
 * live Zustand editor store (`useEditorStore`), returning results over `mcp:reply`.
 */
import { projectDuration } from '../../core/project';
import { parseEditOp } from '../../core/schema';
import { useEditorStore } from '../../core/store';
import type { Clip, EditOp } from '../../core/types';
import { matchMotionBlueprint, runMotionCompiler, type MotionBlueprintId, type MotionReelAspect } from '../motionCompiler';

export interface McpCommandPayload {
  requestId: string;
  tool: string;
  args?: Record<string, unknown>;
}

export interface McpBridgeDeps {
  getState: typeof useEditorStore.getState;
  compileReel?: typeof runMotionCompiler;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Pure dispatcher used by both the Electron bridge and unit tests. */
export async function handleMcpToolCall(
  tool: string,
  args: Record<string, unknown> = {},
  deps: McpBridgeDeps = { getState: useEditorStore.getState, compileReel: runMotionCompiler },
): Promise<Record<string, unknown>> {
  const state = deps.getState();
  const project = state.project;

  switch (tool) {
    case 'mittimotion_get_project': {
      return {
        name: project.name,
        settings: project.settings,
        durationSec: round2(projectDuration(project)),
        tracks: project.tracks.map((t) => ({ id: t.id, kind: t.kind, name: t.name, muted: t.muted, locked: t.locked })),
        clipCount: project.clips.length,
        clips: project.clips.map((c) => ({
          id: c.id,
          kind: c.kind,
          label: c.label || c.text?.text || c.motion?.templateId || c.id,
          trackId: c.trackId,
          start: round2(c.start),
          duration: round2(c.duration),
        })),
        mediaCount: project.media.length,
        media: project.media.map((m) => ({
          id: m.id,
          name: m.name,
          kind: m.kind,
          duration: round2(m.duration),
          hasAudio: m.hasAudio,
        })),
        captionCount: project.clips.filter((c) => c.kind === 'caption').length,
        markerCount: project.markers.length,
        playhead: round2(state.playback.time),
      };
    }

    case 'mittimotion_list_clips': {
      const kindFilter = typeof args.kind === 'string' ? args.kind : null;
      const trackFilter = typeof args.trackId === 'string' ? args.trackId : null;
      const clips = project.clips
        .filter((c) => (!kindFilter || c.kind === kindFilter) && (!trackFilter || c.trackId === trackFilter))
        .sort((a, b) => a.start - b.start)
        .map((c) => ({
          id: c.id,
          kind: c.kind,
          trackId: c.trackId,
          label: c.label || c.text?.text || c.motion?.templateId || c.id,
          start: round2(c.start),
          duration: round2(c.duration),
          speed: c.speed,
          opacity: c.opacity,
          hasGrade: Boolean(c.grade),
          transitionIn: c.transitionIn ?? null,
          transitionOut: c.transitionOut ?? null,
          motionTemplate: c.motion?.templateId ?? null,
          motionParams: c.motion?.params ?? null,
        }));
      return { count: clips.length, clips };
    }

    case 'mittimotion_apply_ops': {
      const rawOps = Array.isArray(args.ops) ? args.ops : [];
      if (rawOps.length === 0) {
        throw new Error('mittimotion_apply_ops requires a non-empty "ops" array.');
      }
      const ops: EditOp[] = [];
      const issues: string[] = [];
      rawOps.forEach((raw, idx) => {
        const parsed = parseEditOp(raw);
        if (parsed.ok) ops.push(parsed.op);
        else issues.push(`op[${idx}]: ${parsed.issues.join('; ')}`);
      });
      if (ops.length === 0) {
        throw new Error(`No valid EditOps: ${issues.join(' | ')}`);
      }
      const label = typeof args.label === 'string' && args.label.trim() ? args.label.trim() : 'MCP Edit';
      const outcome = state.applyOps(label, ops);
      return {
        ok: outcome.changed,
        changed: outcome.changed,
        appliedCount: ops.length,
        createdClipIds: outcome.createdClipIds,
        warnings: [...issues, ...outcome.warnings],
      };
    }

    case 'mittimotion_add_motion_reel': {
      const prompt = typeof args.prompt === 'string' && args.prompt.trim()
        ? args.prompt.trim()
        : 'Product launch reel with kinetic typography';
      const durationSec = typeof args.durationSec === 'number' && Number.isFinite(args.durationSec)
        ? Math.max(3, Math.min(120, args.durationSec))
        : 15;
      const aspect: MotionReelAspect =
        args.aspect === '9:16' || args.aspect === '1:1' || args.aspect === '16:9'
          ? args.aspect
          : project.settings.height > project.settings.width
            ? '9:16'
            : Math.abs(project.settings.width - project.settings.height) <= 50
              ? '1:1'
              : '16:9';
      const engine =
        args.engine === 'code-sdk' || args.engine === 'scene-dsl' || args.engine === 'component-svg'
          ? args.engine
          : 'auto';
      const blueprintId = (typeof args.blueprintId === 'string' && args.blueprintId.trim()
        ? args.blueprintId.trim()
        : matchMotionBlueprint(prompt).id) as MotionBlueprintId;
      const startOffset = typeof args.start === 'number' && Number.isFinite(args.start)
        ? Math.max(0, args.start)
        : project.clips.length === 0
          ? 0
          : round2(projectDuration(project));

      const compile = deps.compileReel ?? runMotionCompiler;
      const compiled = await compile({
        prompt,
        durationSec,
        aspect,
        engine,
        blueprintId,
        context: {
          hasFootage: project.media.some((m) => m.kind === 'video' || m.kind === 'image'),
          existingDurationSec: projectDuration(project),
        },
      });
      const shiftedOps = compiled.ops.map((op) => ({ ...op, start: round2(op.start + startOffset) }));
      const outcome = state.applyOps(`MCP: ${compiled.title}`, shiftedOps);
      return {
        ok: compiled.ok && outcome.changed,
        title: compiled.title,
        blueprintId: compiled.beatSheet.blueprintId ?? blueprintId,
        engine: compiled.engine,
        scenes: compiled.scenes.map((s) => ({
          id: s.id,
          title: s.title,
          start: round2(s.start + startOffset),
          duration: s.duration,
          engine: s.engine,
          verified: s.verified,
        })),
        createdClipIds: outcome.createdClipIds,
        warnings: [...compiled.warnings, ...outcome.warnings],
      };
    }

    case 'mittimotion_seek': {
      const time = Number(args.time);
      if (!Number.isFinite(time) || time < 0) {
        throw new Error('mittimotion_seek requires a non-negative numeric "time" in seconds.');
      }
      state.seek(time);
      return { ok: true, time: round2(time) };
    }

    case 'mittimotion_set_clip_props': {
      const clipId = typeof args.clipId === 'string' ? args.clipId : '';
      const props = args.props && typeof args.props === 'object' && !Array.isArray(args.props)
        ? (args.props as Partial<Clip>)
        : null;
      if (!clipId || !props) {
        throw new Error('mittimotion_set_clip_props requires "clipId" and "props" object.');
      }
      const ok = state.setClipProps(clipId, props);
      return { ok, clipId };
    }

    default:
      throw new Error(`Unknown MCP tool "${tool}".`);
  }
}

let bridgeInstalled = false;

/** Subscribe to Electron main-process `mcp:command` IPC calls once per window. */
export function installMcpRendererBridge(): () => void {
  const g = globalThis as {
    window?: {
      mitti?: {
        on?: (channel: string, handler: (payload: unknown) => void) => () => void;
        invoke?: (channel: string, payload?: unknown) => Promise<unknown>;
      };
    };
  };
  const mitti = g.window?.mitti;
  if (!mitti || typeof mitti.on !== 'function' || typeof mitti.invoke !== 'function') {
    return () => undefined;
  }
  if (bridgeInstalled) return () => undefined;
  bridgeInstalled = true;

  const unsubscribe = mitti.on('mcp:command', (raw) => {
    if (!raw || typeof raw !== 'object') return;
    const payload = raw as Partial<McpCommandPayload>;
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
    const tool = typeof payload.tool === 'string' ? payload.tool : '';
    if (!requestId || !tool) return;

    void handleMcpToolCall(tool, payload.args ?? {})
      .then((result) => mitti.invoke?.('mcp:reply', { requestId, ok: true, result }))
      .catch((error) =>
        mitti.invoke?.('mcp:reply', {
          requestId,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  });

  return () => {
    bridgeInstalled = false;
    unsubscribe();
  };
}
