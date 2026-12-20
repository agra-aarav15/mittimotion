/**
 * Built-in MCP server for MittiMotion Desktop.
 *
 * A zero-dependency Node HTTP server that speaks the Model Context Protocol over
 * Streamable HTTP, so external agents (Claude Code, Codex, Antigravity, any MCP
 * client) can read and edit the project that is open in the desktop app.
 *
 * Architecture: this file owns *transport and protocol* only. Every tool call is
 * forwarded into the renderer, where `handleMcpToolCall`
 * (src/ai/agent/mcpBridge.ts) executes it against the live editor store through
 * the same validated, undoable command layer the UI uses. Nothing here can
 * mutate a project on its own.
 *
 * Security posture: binds to 127.0.0.1 only, ignores every Origin (the endpoint
 * is local), rejects non-JSON-RPC bodies, caps request size and per-call time,
 * and can require a bearer token (`MITTI_MCP_TOKEN`).
 */
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { loadSkillsFromDir, normalizeReferencePath, readSkillReference, renderSkillPrompt } from './skills.mjs';

/** Protocol versions this server can negotiate, newest first. */
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** Default port; overridable with MITTI_MCP_PORT (0 = ephemeral). */
export const DEFAULT_MCP_PORT = 47821;

/** Largest JSON-RPC body accepted, in bytes. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** How long one tool call may take before the client gets a timeout error. */
const TOOL_TIMEOUT_MS = 120_000;

/**
 * Tool catalog exposed to agents. Each entry is a pure JSON Schema; the handler
 * lives in the renderer. Keep names stable: agents pin them.
 */
export const MCP_TOOLS = [
  {
    name: 'mittimotion_get_project',
    description:
      'Read the project that is open in MittiMotion: name, frame settings, duration, tracks, clips, caption and marker counts, media bin, playhead.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'mittimotion_list_clips',
    description:
      'List timeline clips, optionally filtered by kind (video, image, audio, text, shape, caption, motion) or track id. Returns label, timing, speed, grade/transition/motion metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'Clip kind to include, e.g. "video" or "motion".' },
        trackId: { type: 'string', description: 'Only clips on this track.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'mittimotion_apply_ops',
    description:
      'Apply an array of validated EditOps to the timeline as ONE undoable transaction. Use the same op vocabulary as AI edit plans (add_clip, update_clip, move_clip, remove_clip, split_clip, set_transition, add_motion, add_captions, set_audio, apply_grade, add_effect, set_mask, set_chroma, set_blend, add_title, add_shape, split_screen, add_track, set_project_settings, apply_vibe).',
    inputSchema: {
      type: 'object',
      properties: {
        ops: { type: 'array', items: { type: 'object' }, description: 'EditOps to apply in order.' },
        label: { type: 'string', description: 'Undo-stack label, e.g. "MCP: tighten the hook".' },
      },
      required: ['ops'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'mittimotion_add_motion_reel',
    description:
      'Compile a prompt into a multi-scene programmatic motion reel (kinetic type, bento cards, code windows, charts, SVG scenes) and place it on the timeline. Works with any configured AI provider, and offline through the deterministic director.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'What the reel should say and feel like.' },
        durationSec: { type: 'number', description: 'Target duration in seconds (3-120, default 15).' },
        aspect: { type: 'string', enum: ['16:9', '9:16', '1:1'], description: 'Reel aspect ratio.' },
        engine: {
          type: 'string',
          enum: ['auto', 'code-sdk', 'scene-dsl', 'component-svg'],
          description: 'Rendering engine; "auto" lets the compiler choose per scene.',
        },
        blueprintId: { type: 'string', description: 'Optional art-direction blueprint id.' },
        start: { type: 'number', description: 'Timeline position in seconds; defaults to the end.' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'mittimotion_seek',
    description: 'Move the playhead to a timeline position (seconds). Useful before reads so an agent inspects the right frame.',
    inputSchema: {
      type: 'object',
      properties: { time: { type: 'number', description: 'Timeline seconds, >= 0.' } },
      required: ['time'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'mittimotion_set_clip_props',
    description:
      'Patch one clip (transform, opacity, volume, muted, fades, grade patch, effects, mask, chroma, blend, speed, speedRamp, text, motion, caption). One undoable step.',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string', description: 'Clip id from list_clips.' },
        props: { type: 'object', description: 'Partial clip fields to merge.' },
      },
      required: ['clipId', 'props'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
];

const SERVER_INFO = { name: 'mittimotion', version: '3.0.0' };

/** Name of the synthetic prompt that lists the whole library. */
export const MCP_PROMPT_INDEX_NAME = 'motion-skill-index';

/**
 * The first-party Directing skills, loaded once from `skills/` next to the app.
 *
 * Loaded at module scope because the files are static and prompts must answer even when
 * no editor window is connected. A missing directory or a broken skill is reported through
 * `state().skillProblems` instead of failing the endpoint: tools still work without skills.
 */
const SKILL_LIBRARY = loadSkillsFromDir();

const INDEX_PROMPT = {
  name: MCP_PROMPT_INDEX_NAME,
  description:
    'Index of the first-party Directing skills: one line per skill with the user phrasings that trigger it. Start here when you need house guidance for timing, layout, captions, charts or delivery checks.',
  arguments: [],
};

/** `prompts/list` payload: the index prompt first, then one prompt per skill. */
function promptCatalog() {
  const skillPrompts = SKILL_LIBRARY.skills.map((skill) => ({
    name: skill.name,
    description: skill.triggers.join(' | '),
    arguments: [
      ...(skill.linkedReferences.length > 0
        ? [
            {
              name: 'reference',
              description: `Reference document to inline: ${skill.linkedReferences.join(', ')}.`,
              required: false,
            },
          ]
        : []),
      { name: 'context', description: 'Optional project context to append after the skill.', required: false },
    ],
  }));
  return [INDEX_PROMPT, ...skillPrompts];
}

function skillIndexText() {
  const lines = [
    '# MittiMotion Directing skills',
    `${SKILL_LIBRARY.skills.length} first-party skills. Each is an MCP prompt: request one by name to get its full guidance.`,
    '',
  ];
  for (const skill of SKILL_LIBRARY.skills) {
    lines.push(`- ${skill.name} (v${skill.version}): ${skill.triggers.join('; ')}`);
  }
  return lines.join('\n');
}

/** Built once: the catalog is static for the life of the process. */
const MCP_PROMPTS = promptCatalog();

function jsonRpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } };
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

/** Constant-time bearer comparison; an empty token disables the check. */
function authorised(header, token) {
  if (!token) return true;
  if (typeof header !== 'string') return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const provided = Buffer.from(match[1]);
  const expected = Buffer.from(token);
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error(`Request body exceeds ${MAX_BODY_BYTES} bytes.`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Handle one JSON-RPC message.
 *
 * `callTool(tool, args)` is injected by the Electron main process and resolves
 * with the renderer's result. Returns `null` for notifications (no response).
 */
export async function handleJsonRpc(message, deps) {
  const { callTool, status } = deps;
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return jsonRpcError(null, -32600, 'Invalid Request: expected a single JSON-RPC object.');
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  if (typeof method !== 'string' || method.length === 0) {
    return isNotification ? null : jsonRpcError(id, -32600, 'Invalid Request: missing "method".');
  }

  switch (method) {
    case 'initialize': {
      const requested = params && typeof params === 'object' ? params.protocolVersion : undefined;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return jsonRpcResult(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          prompts: { listChanged: false },
        },
        serverInfo: SERVER_INFO,
        instructions:
          'MittiMotion is a local video editor. Call mittimotion_get_project first to see the timeline, then edit with mittimotion_apply_ops / mittimotion_set_clip_props. Every call is one undoable step in the app. The house Directing skills are exposed as MCP prompts: list them with prompts/list and read one with prompts/get before directing motion, captions or delivery checks.',
      });
    }
    case 'notifications/initialized':
    case 'initialized':
    case 'notifications/cancelled':
      return null;
    case 'ping':
      return jsonRpcResult(id, {});
    case 'tools/list':
      return jsonRpcResult(id, { tools: MCP_TOOLS });
    case 'tools/call': {
      const name = params && typeof params === 'object' ? params.name : undefined;
      const args = params && typeof params === 'object' && params.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {};
      if (typeof name !== 'string' || !MCP_TOOLS.some((tool) => tool.name === name)) {
        return jsonRpcError(id, -32602, `Unknown tool "${String(name)}". Call tools/list first.`);
      }
      if (typeof callTool !== 'function') {
        return jsonRpcResult(id, {
          content: [{ type: 'text', text: 'MittiMotion editor is not connected. Open a project window and retry.' }],
          isError: true,
        });
      }
      try {
        const result = await withTimeout(
          Promise.resolve(callTool(name, args)),
          TOOL_TIMEOUT_MS,
          `Tool "${name}" timed out after ${TOOL_TIMEOUT_MS}ms.`,
        );
        return jsonRpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify(result ?? null) }],
          structuredContent: result && typeof result === 'object' ? result : { value: result ?? null },
          isError: false,
        });
      } catch (error) {
        return jsonRpcResult(id, {
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
          isError: true,
        });
      }
    }
    case 'resources/list':
      return jsonRpcResult(id, { resources: [] });
    case 'prompts/list':
      return jsonRpcResult(id, { prompts: MCP_PROMPTS });
    case 'prompts/get': {
      const name = params && typeof params === 'object' ? params.name : undefined;
      const args =
        params && typeof params === 'object' && params.arguments && typeof params.arguments === 'object'
          ? params.arguments
          : {};
      if (typeof name !== 'string' || name.length === 0) {
        return jsonRpcError(id, -32602, 'prompts/get requires a prompt "name". Call prompts/list first.');
      }
      if (name === MCP_PROMPT_INDEX_NAME) {
        return jsonRpcResult(id, {
          description: INDEX_PROMPT.description,
          messages: [{ role: 'user', content: { type: 'text', text: skillIndexText() } }],
        });
      }
      const skill = SKILL_LIBRARY.skills.find((entry) => entry.name === name);
      if (!skill) {
        return jsonRpcError(id, -32602, `Unknown prompt "${name}". Call prompts/list first.`);
      }
      const context = typeof args.context === 'string' ? args.context : '';
      let reference = '';
      let referenceText = '';
      if (typeof args.reference === 'string' && args.reference.trim()) {
        const text = readSkillReference(skill, args.reference);
        if (text === null) {
          return jsonRpcError(
            id,
            -32602,
            `Skill "${skill.name}" has no reference "${args.reference}". Available: ${
              skill.linkedReferences.join(', ') || '(none)'
            }.`,
          );
        }
        reference = normalizeReferencePath(args.reference);
        referenceText = text;
      }
      return jsonRpcResult(id, {
        description: skill.triggers.join(' | '),
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: renderSkillPrompt(skill, { context, reference, referenceText }),
            },
          },
        ],
      });
    }
    case 'status':
      return jsonRpcResult(id, status ? status() : { ok: true });
    default:
      return isNotification ? null : jsonRpcError(id, -32601, `Method not found: ${method}`);
  }
}

/**
 * Start the server.
 *
 * @param {object} options
 * @param {number} [options.port]
 * @param {string} [options.host]
 * @param {string} [options.token]  bearer token required when set
 * @param {(tool: string, args: object) => Promise<unknown>} [options.callTool]
 * @param {() => object} [options.status]
 * @returns {Promise<{url: string, port: number, close: () => Promise<void>, state: () => object}>}
 */
export async function startMcpServer(options = {}) {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = Number.isFinite(options.port)
    ? options.port
    : Number.parseInt(process.env.MITTI_MCP_PORT ?? '', 10);
  const port = Number.isFinite(requestedPort) && requestedPort >= 0 ? requestedPort : DEFAULT_MCP_PORT;
  const token = options.token ?? process.env.MITTI_MCP_TOKEN ?? '';
  const callTool = options.callTool;
  const status = options.status;

  const startedAt = Date.now();
  let calls = 0;
  let lastError = '';

  const server = createServer(async (req, res) => {
    // Local-only endpoint: no CORS negotiation, no cookies.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'GET') {
      // Streamable HTTP allows a GET stream; this server is request/response only
      // and says so instead of holding a half-open stream.
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' });
      res.end(JSON.stringify({ ok: false, error: 'Use POST /mcp with a JSON-RPC body.' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' });
      res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
      return;
    }
    // Browsers always send Origin on a cross-site request, so rejecting it blocks
    // drive-by pages from mutating the open project; real MCP clients send none.
    if (req.headers.origin) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Browser origins are not accepted.' }));
      return;
    }
    // Requiring application/json forces a CORS preflight that a form/text POST
    // cannot satisfy, closing the "simple request" bypass.
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      res.writeHead(415, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Content-Type must be application/json.' }));
      return;
    }
    if (!authorised(req.headers.authorization, token)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Missing or invalid bearer token.' }));
      return;
    }

    let payload;
    try {
      const body = await readBody(req);
      payload = JSON.parse(body);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(jsonRpcError(null, -32700, `Parse error: ${lastError}`)));
      return;
    }

    const messages = Array.isArray(payload) ? payload : [payload];
    const responses = [];
    for (const message of messages) {
      if (message && message.method === 'tools/call') calls += 1;
      const response = await handleJsonRpc(message, { callTool, status });
      if (response) responses.push(response);
    }

    if (responses.length === 0) {
      // Notification-only batch: acknowledge with 202 and no body.
      res.writeHead(202).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(Array.isArray(payload) ? responses : responses[0]));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  return {
    url: `http://${host}:${actualPort}/mcp`,
    port: actualPort,
    state: () => ({
      url: `http://${host}:${actualPort}/mcp`,
      port: actualPort,
      host,
      requiresToken: Boolean(token),
      toolCount: MCP_TOOLS.length,
      promptCount: MCP_PROMPTS.length,
      skillCount: SKILL_LIBRARY.skills.length,
      calls,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      ...(SKILL_LIBRARY.problems.length > 0 ? { skillProblems: [...SKILL_LIBRARY.problems] } : {}),
      ...(lastError ? { lastError } : {}),
    }),
    close: () =>
      new Promise((resolve) => {
        // Order matters: stop accepting first, then drop idle keep-alive sockets
        // (destroying them before close() trips a libuv assertion on Windows).
        server.close(() => resolve());
        server.closeIdleConnections?.();
      }),
  };
}