/**
 * MCP bridge contract test.
 *
 * The MCP server (electron/mcpServer.mjs) advertises tools; the renderer
 * (src/ai/agent/mcpBridge.ts) executes them. Nothing at runtime keeps those two
 * lists in sync, so this test reads the server source and proves that every
 * advertised tool is actually handled — an unhandled tool would surface to an
 * external agent as "Unknown MCP tool" at the worst possible moment.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { handleMcpToolCall } from '../../ai/agent/mcpBridge';
import type { EditorState } from '../../core/store';

const serverSource = readFileSync(
  fileURLToPath(new URL('../../../electron/mcpServer.mjs', import.meta.url)),
  'utf8',
);

/** Tool names advertised on the wire. */
const advertised = Array.from(serverSource.matchAll(/name: '(mittimotion_[a-z_]+)'/g)).map((match) => match[1]);

/** Minimal store surface the bridge reads for read-only tools. */
const state = {
  project: {
    id: 'p1',
    name: 'Bridge test',
    settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48_000, background: '#000000' },
    tracks: [{ id: 'video', kind: 'video', name: 'Video', muted: false, hidden: false, locked: false, height: 72 }],
    clips: [
      {
        id: 'clip-1',
        trackId: 'video',
        kind: 'video',
        start: 0,
        duration: 4,
        in: 0,
        speed: 1,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        opacity: 1,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
        label: 'Opening',
      },
    ],
    media: [],
    markers: [],
  },
  playback: { time: 1.5 },
  seek: () => undefined,
  applyOps: () => ({ changed: true, warnings: [], createdClipIds: ['new-1'], createdTrackIds: [] }),
  setClipProps: () => true,
} as unknown as EditorState;

const deps = { getState: () => state };

describe('MCP bridge', () => {
  it('advertises a tool set on the wire', () => {
    expect(advertised.length).toBeGreaterThanOrEqual(6);
    expect(new Set(advertised).size).toBe(advertised.length);
  });

  it('handles every advertised tool instead of failing with "Unknown MCP tool"', async () => {
    for (const tool of advertised) {
      const args =
        tool === 'mittimotion_apply_ops'
          ? { ops: [{ op: 'add_track', kind: 'overlay', name: 'MCP' }] }
          : tool === 'mittimotion_set_clip_props'
            ? { clipId: 'clip-1', props: { opacity: 0.5 } }
            : tool === 'mittimotion_add_motion_reel'
              ? { prompt: 'Kinetic launch reel' }
              : tool === 'mittimotion_seek'
                ? { time: 2 }
                : {};
      const result = await handleMcpToolCall(tool, args, deps as never);
      expect(result, tool).toBeTypeOf('object');
    }
  });

  it('reads the real project shape and never invents a captions array', async () => {
    const project = (await handleMcpToolCall('mittimotion_get_project', {}, deps as never)) as Record<string, unknown>;
    expect(project.name).toBe('Bridge test');
    expect(project.clipCount).toBe(1);
    expect(project.captionCount).toBe(0);
    expect(project.durationSec).toBe(4);
    expect(project.playhead).toBe(1.5);
  });

  it('filters clips by kind and track', async () => {
    const all = (await handleMcpToolCall('mittimotion_list_clips', {}, deps as never)) as { count: number };
    expect(all.count).toBe(1);
    const none = (await handleMcpToolCall('mittimotion_list_clips', { kind: 'motion' }, deps as never)) as { count: number };
    expect(none.count).toBe(0);
  });

  it('rejects an empty ops array with an actionable message', async () => {
    await expect(handleMcpToolCall('mittimotion_apply_ops', { ops: [] }, deps as never)).rejects.toThrow(/non-empty/);
  });

  it('rejects an unknown tool loudly', async () => {
    await expect(handleMcpToolCall('mittimotion_not_a_tool', {}, deps as never)).rejects.toThrow(/Unknown MCP tool/);
  });

  it('reports a missing seek time instead of silently returning', async () => {
    await expect(handleMcpToolCall('mittimotion_seek', { time: -5 }, deps as never)).rejects.toThrow(/non-negative/);
  });
});
