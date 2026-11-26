/**
 * MCP server integration smoke test.
 *
 * Starts the real `electron/mcpServer.mjs` on an ephemeral port with a stub
 * renderer bridge, then drives it over HTTP exactly like an MCP client:
 * initialize -> tools/list -> tools/call -> error paths -> auth.
 *
 * Run: node scripts/mcp-smoke.mjs
 */
import { startMcpServer } from '../electron/mcpServer.mjs';

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log(`  ok   ${label}`);
    return;
  }
  failures += 1;
  console.error(`  FAIL ${label}${detail === undefined ? '' : ` — ${detail}`}`);
}

function rpc(url, body, headers = {}) {
  return fetch(url, {
    method: 'POST',
    // `Connection: close` keeps undici from holding keep-alive sockets open,
    // which otherwise trips a libuv assertion while the process tears down.
    headers: { 'Content-Type': 'application/json', Connection: 'close', ...headers },
    body: JSON.stringify(body),
  });
}

const calls = [];
const server = await startMcpServer({
  port: 0,
  callTool: async (tool, args) => {
    calls.push({ tool, args });
    if (tool === 'mittimotion_list_clips') return { count: 1, clips: [{ id: 'clip-1', kind: 'video' }] };
    if (tool === 'mittimotion_broken') throw new Error('renderer exploded');
    return { ok: true, tool };
  },
});

console.log(`MCP smoke against ${server.url}`);

const init = await rpc(server.url, {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } },
});
const initBody = await init.json();
check('initialize returns 200', init.status === 200, init.status);
check('negotiates the requested protocol version', initBody.result?.protocolVersion === '2025-06-18', initBody.result?.protocolVersion);
check('declares the tools capability', Boolean(initBody.result?.capabilities?.tools));
check('reports serverInfo.name mittimotion', initBody.result?.serverInfo?.name === 'mittimotion');

const list = await rpc(server.url, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
const listBody = await list.json();
const names = (listBody.result?.tools ?? []).map((tool) => tool.name);
check('tools/list exposes every documented tool', names.length === 6, names.join(', '));
check('every tool carries a JSON-Schema inputSchema', (listBody.result?.tools ?? []).every((tool) => tool.inputSchema?.type === 'object'));
check('read tools are annotated readOnly', listBody.result?.tools?.find((tool) => tool.name === 'mittimotion_get_project')?.annotations?.readOnlyHint === true);

const call = await rpc(server.url, {
  jsonrpc: '2.0',
  id: 3,
  method: 'tools/call',
  params: { name: 'mittimotion_list_clips', arguments: { kind: 'video' } },
});
const callBody = await call.json();
check('tools/call reaches the renderer with arguments', calls.length === 1 && calls[0].args.kind === 'video', JSON.stringify(calls[0]));
check('tools/call returns text + structured content', typeof callBody.result?.content?.[0]?.text === 'string' && callBody.result?.structuredContent?.count === 1);
check('tools/call is not an error', callBody.result?.isError === false);

const unknown = await rpc(server.url, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } });
const unknownBody = await unknown.json();
check('unknown tool is a JSON-RPC error', unknownBody.error?.code === -32602, JSON.stringify(unknownBody.error));

const missing = await rpc(server.url, { jsonrpc: '2.0', id: 5, method: 'does/not/exist' });
const missingBody = await missing.json();
check('unknown method is -32601', missingBody.error?.code === -32601);

const notify = await rpc(server.url, { jsonrpc: '2.0', method: 'notifications/initialized' });
check('notification gets an empty 202', notify.status === 202, notify.status);

const bad = await fetch(server.url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Connection: 'close' },
  body: '{oops',
});
const badBody = await bad.json();
check('malformed JSON is -32700', badBody.error?.code === -32700, JSON.stringify(badBody));

const get = await fetch(server.url, { method: 'GET', headers: { Connection: 'close' } });
check('GET is refused with 405', get.status === 405, get.status);

const state = server.state();
check('status reports the call count', state.calls === 2, JSON.stringify(state));

await server.close();

// Token-protected variant.
const secure = await startMcpServer({ port: 0, token: 'secret-token', callTool: async () => ({ ok: true }) });
const denied = await rpc(secure.url, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
check('missing bearer token is refused', denied.status === 401, denied.status);
const allowed = await rpc(secure.url, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Authorization: 'Bearer secret-token' });
check('correct bearer token is accepted', allowed.status === 200, allowed.status);
await secure.close();

console.log(failures === 0 ? '\nMCP smoke: all checks passed.' : `\nMCP smoke: ${failures} check(s) failed.`);
// Set the code and let the event loop drain: calling process.exit() while
// undici sockets are still closing aborts Node on Windows.
process.exitCode = failures === 0 ? 0 : 1;
