// The DM <-> AI DM chat (server/chat.ts): who may write, the cap, the DM-only view, and the MCP round trip
// over real HTTP (a DM line wakes wait_for_events, look_at_table shows it while unanswered, reply_dm answers).
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CHAT_KEEP, unanswered } from '../server/chat.ts';
import { connectPrompt } from '../shared/connect.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import type { GameState } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

test('chat: the DM writes, the AI replies, players do neither; empty lines are refused', () => {
  const table = createTable(makeState());
  assert.equal(table.act(P1, { type: 'dmChat', text: 'hi' }).ok, false);
  assert.equal(table.act(AI, { type: 'dmChat', text: 'hi' }).ok, false);
  assert.equal(table.act(DM, { type: 'aiReply', text: 'hi' }).ok, false);
  assert.equal(table.act(P1, { type: 'aiReply', text: 'hi' }).ok, false);
  assert.equal(table.act(DM, { type: 'dmChat', text: '   ' }).ok, false);
  assert.deepEqual(table.act(DM, { type: 'dmChat', text: '  spawn three goblins by the door ' }).data, { n: 1 });
  table.act(DM, { type: 'dmChat', text: 'and make them angry' });
  assert.deepEqual(unanswered(table.state).map(l => l.text), ['spawn three goblins by the door', 'and make them angry']);
  table.act(AI, { type: 'aiReply', text: 'Three goblins at the door.' });
  assert.deepEqual(unanswered(table.state), []);
  assert.deepEqual(table.state.chat!.map(l => [l.n, l.from]), [[1, 'dm'], [2, 'dm'], [3, 'ai']]);
  assert.equal(table.state.log.length, 0); // the chat stays out of the log
  // no undo step of its own: undo takes back the last game change, not a chat line
  assert.equal(table.act(DM, { type: 'undo' }).ok, false);
});

test('chat: capped, long lines cut, DM-only in the view', () => {
  const table = createTable(makeState());
  for (let i = 0; i < CHAT_KEEP + 5; i++) table.act(DM, { type: 'dmChat', text: `line ${i}` });
  assert.equal(table.state.chat!.length, CHAT_KEEP);
  assert.equal(table.state.chat![0].text, 'line 5');
  table.act(DM, { type: 'dmChat', text: 'x'.repeat(5000) });
  assert.equal(table.state.chat!.at(-1)!.text.length, 2000);
  const s: GameState = { ...table.state, aiLink: [{ key: 'main:main', role: 'main', name: 'main', status: 'listening', last: 0 }] };
  const pv = viewFor(s, P1);
  assert.equal(pv.chat, undefined);
  assert.equal(pv.aiLink, undefined);
  assert.equal(viewFor(s, DM).chat!.length, CHAT_KEEP);
});

/* --------------------------------------------------------------- over MCP (real HTTP) */

const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const links: string[] = []; // the main session's status per change
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' }, onLink: l => links.push(l.map(x => x.status).join()) });
const server = http.createServer((req, res) => void mcp(req, res));
let client: Client;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
}
const sinceOf = (text: string) => /since[^:]*: (\d+:\d+)/.exec(text)![1];
/** The DM sends a chat line the way main.ts does: the action, then the hub entry. */
function dmSays(text: string) {
  const a = { type: 'dmChat', text };
  assert.ok(table.act(DM, a).ok);
  hub.push('action', { who: 'DM', role: 'dm', action: a });
}

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('MCP: a DM line wakes wait_for_events as an instruction, look_at_table shows it until reply_dm', async () => {
  const since = sinceOf(await call('look_at_table'));
  const waiting = call('wait_for_events', { since, timeout_s: 5 });
  setTimeout(() => dmSays('give Wen a potion of healing'), 50);
  const evs = await waiting;
  assert.match(evs, /DM tells you \(an instruction from the human DM: do it, then answer with reply_dm\): "give Wen a potion of healing"/);
  assert.doesNotMatch(evs, /dmChat/);
  assert.match(await call('look_at_table'), /DM tells you .*, unanswered: "give Wen a potion of healing"/);
  assert.equal(await call('reply_dm', { text: 'Done: Wen has a potion.' }), 'Sent to the DM.');
  assert.deepEqual(table.state.chat!.at(-1), { ...table.state.chat!.at(-1)!, from: 'ai', text: 'Done: Wen has a potion.' });
  assert.doesNotMatch(await call('look_at_table'), /unanswered/);
  // strict like every tool: a misspelled argument is refused with the valid ones
  assert.match(await call('reply_dm', { message: 'hi' }), /Unknown argument message for reply_dm\. Valid arguments: text \(required\)/);
  assert.match(await call('reply_dm', { text: ' ' }), /^Refused: Write something first/);
});

test('the connect prompt tells every role to answer the DM with reply_dm', () => {
  for (const role of ['full', 'codm', 'npcs'] as const) assert.match(connectPrompt({ url: 'u', token: 't', role }), /DM tells you .*reply_dm/);
});

test('MCP: reply_dm also works for the "npcs" role; the link goes listening while wait_for_events is open', async () => {
  table.act(DM, { type: 'settings', patch: { aiRole: 'npcs' } });
  assert.equal(await call('reply_dm', { text: 'Only voices tonight.' }), 'Sent to the DM.');
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  links.length = 0;
  const since = sinceOf(await call('look_at_table'));
  const waiting = call('wait_for_events', { since, timeout_s: 1 });
  await new Promise(res => setTimeout(res, 100));
  assert.equal(links.at(-1), 'listening');
  await waiting;
  assert.equal(links.at(-1), 'busy');
});
