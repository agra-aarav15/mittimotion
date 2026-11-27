/**
 * MCP server integration smoke test.
 *
 * Starts the real `electron/mcpServer.mjs` on an ephemeral port with a stub
 * renderer bridge, then drives it over HTTP exactly like an MCP client:
 * initialize -> tools/list -> tools/call -> error paths -> auth -> prompts.
 *
 * The skill prompts are checked against the files on disk, so the test proves the server
 * is serving the real library rather than a stale copy.
 *
 * Run: node scripts/mcp-smoke.mjs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMcpServer } from '../electron/mcpServer.mjs';

const skillsDir = fileURLToPath(new URL('../skills/', import.meta.url));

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
check('declares the prompts capability', Boolean(initBody.result?.capabilities?.prompts));
check('reports serverInfo.name mittimotion', initBody.result?.serverInfo?.name === 'mittimotion');

const list = await rpc(server.url, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
const listBody = await list.json();
const names = (listBody.result?.tools ?? []).map((tool) => tool.name);
check('tools/list exposes every documented tool', names.length === 6, names.join(', '));
check('every tool carries a JSON-Schema inputSchema', (listBody.result?.tools ?? []).every((tool) => tool.inputSchema?.type === 'object'));
check('read tools are annotated readOnly', listBody.result?.tools?.find((tool) => tool.name === 'mittimotion_get_project')?.annotations?.readOnlyHint === true);

// --- Skill library over prompts -------------------------------------------------------
// Expected library comes from the filesystem, so a skill that stops shipping shows up here.
const diskSkills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(skillsDir, entry.name, 'SKILL.md')))
  .map((entry) => entry.name)
  .sort();

const promptsRes = await rpc(server.url, { jsonrpc: '2.0', id: 6, method: 'prompts/list' });
const promptsBody = await promptsRes.json();
const prompts = promptsBody.result?.prompts ?? [];
const promptNames = prompts.map((prompt) => prompt.name);
check('prompts/list works without a renderer connection', promptsRes.status === 200 && Array.isArray(prompts));
check('skill library on disk has at least 8 skills', diskSkills.length >= 8, diskSkills.join(', '));
check('prompts/list exposes the index prompt', promptNames.includes('motion-skill-index'), promptNames.join(', '));
check(
  'prompts/list exposes one skill prompt per SKILL.md on disk',
  prompts.length === diskSkills.length + 1,
  `${prompts.length} prompts vs ${diskSkills.length} files`,
);
check('every skill on disk has a prompt', diskSkills.every((slug) => promptNames.includes(slug)));
check(
  'every prompt carries its trigger phrasings as the description',
  prompts.every((prompt) => typeof prompt.name === 'string' && typeof prompt.description === 'string' && prompt.description.length > 20),
);
check(
  'skill prompts declare an optional reference argument when they ship one',
  prompts
    .filter((prompt) => prompt.name === 'motion-timing-and-easing')
    .every((prompt) => (prompt.arguments ?? []).some((arg) => arg.name === 'reference' && arg.required === false)),
);

const sampleSlug = 'motion-timing-and-easing';
const sampleRaw = readFileSync(join(skillsDir, sampleSlug, 'SKILL.md'), 'utf8');
const sampleMarker = sampleRaw
  .split('\n')
  .map((line) => line.trim())
  .find((line) => line.startsWith('## '));
const sampleGet = await rpc(server.url, { jsonrpc: '2.0', id: 7, method: 'prompts/get', params: { name: sampleSlug } });
const sampleText = (await sampleGet.json()).result?.messages?.[0]?.content?.text ?? '';
check('prompts/get returns the skill body from the file', sampleText.includes(sampleMarker ?? '### Skill:'), sampleMarker);
check('prompts/get names the skill and its triggers', sampleText.includes(`### Skill: ${sampleSlug}`) && sampleText.includes('Applies when the request sounds like:'));

const refGet = await rpc(server.url, {
  jsonrpc: '2.0',
  id: 8,
  method: 'prompts/get',
  params: { name: sampleSlug, arguments: { reference: 'easing-catalog' } },
});
const refText = (await refGet.json()).result?.messages?.[0]?.content?.text ?? '';
check(
  'prompts/get inlines a reference the body links',
  refText.includes('## Reference: references/easing-catalog.md') && refText.includes('Spring to curve mapping'),
);

const badRef = await rpc(server.url, {
  jsonrpc: '2.0',
  id: 9,
  method: 'prompts/get',
  params: { name: sampleSlug, arguments: { reference: '../../etc/passwd' } },
});
check('prompts/get refuses a reference the body does not link', (await badRef.json()).error?.code === -32602);

const unknownPrompt = await rpc(server.url, { jsonrpc: '2.0', id: 10, method: 'prompts/get', params: { name: 'no-such-skill' } });
check('unknown prompt is -32602', (await unknownPrompt.json()).error?.code === -32602);

const unnamedPrompt = await rpc(server.url, { jsonrpc: '2.0', id: 11, method: 'prompts/get' });
check('prompts/get without a name is -32602', (await unnamedPrompt.json()).error?.code === -32602);

const indexGet = await rpc(server.url, { jsonrpc: '2.0', id: 12, method: 'prompts/get', params: { name: 'motion-skill-index' } });
const indexText = (await indexGet.json()).result?.messages?.[0]?.content?.text ?? '';
check('the index prompt lists every skill', diskSkills.every((slug) => indexText.includes(slug)));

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
check(
  'status reports the prompt and skill counts',
  state.promptCount === prompts.length && state.skillCount === diskSkills.length,
  JSON.stringify(state),
);
check('status reports no skill parse problems', !state.skillProblems, JSON.stringify(state.skillProblems ?? null));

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
