// The job tools over real HTTP with the SDK client: job_create -> job_take -> job_done, strict arguments,
// look_at_table's mode and open jobs, and a finished job waking wait_for_events even when the same
// connection (a background helper) finished it.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
table.state.settings.aiRole = 'full';
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => {
  mcp(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end();
  });
});
let url = '';
let live: Client;
let helper: Client;

async function connect() {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp'), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  return c;
}
async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await c.callTool({ name, arguments: args });
  return r.content.map((x: any) => x.text).join('\n') as string;
}
const sinceOf = (text: string) => /since[^:]*: (\d+:\d+)/.exec(text)![1];

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  live = await connect();
  helper = await connect();
});
after(async () => {
  await live.close();
  await helper.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('job tools are listed with strict arguments', async () => {
  const names = (await live.listTools()).tools.map(t => t.name);
  for (const n of ['job_create', 'job_list', 'job_take', 'job_done', 'job_fail']) assert.ok(names.includes(n), n);
  assert.match(await call(live, 'job_create', { kind: 'npc', text: 'x' }), /Unknown argument text for job_create/);
  assert.match(await call(live, 'job_create', { kind: 'castle', brief: 'x' }), /kind|Invalid/i);
});

test('light mode (the default): create -> the helper takes it -> done wakes the live DM\'s wait', async () => {
  assert.match(await call(live, 'look_at_table'), /AI mode: light/);
  const created = await call(live, 'job_create', { kind: 'npc', brief: 'Goblin chieftain Grakk for the cave, CR 2, hates the mayor' });
  assert.match(created, /Job j-1 waiting \(npc\)/);
  assert.match(created, /background helper/);
  assert.match(created, /do it yourself/); // the fallback when the client can't run helpers
  const look = await call(live, 'look_at_table');
  assert.match(look, /Open jobs/);
  assert.match(look, /\[j-1\] npc waiting, 0 min, from ai: Goblin chieftain Grakk/);
  const since = sinceOf(look);

  const took = await call(helper, 'job_take', { worker: 'helper-1' });
  assert.match(took, /You have job j-1 \(npc\)/);
  assert.match(took, /create_npc/);
  assert.match(await call(live, 'job_take', { id: 'j-1', worker: 'live' }), /Refused: Job j-1 is already taken by helper-1/);
  assert.match(await call(live, 'job_list', { status: 'working' }), /\[j-1\] npc working by helper-1/);

  const waiting = call(live, 'wait_for_events', { since, timeout_s: 5 });
  await new Promise(r => setTimeout(r, 100));
  const made = await call(helper, 'create_npc', { name: 'Grakk', hp: 27, ac: 15 });
  const lib = Object.values(table.state.library).find(t => t.sheet.name === 'Grakk')!;
  assert.ok(lib, made);
  assert.match(await call(helper, 'job_done', { id: 'j-1', text: 'Grakk, goblin boss CR 2', refs: [{ type: 'library', id: lib.id }], extra: 1 }), /Unknown argument extra/);
  assert.match(await call(helper, 'job_done', { id: 'j-1', text: 'Grakk, goblin boss CR 2', refs: [{ type: 'library', id: lib.id }] }), /Job j-1 ready/);
  const evs = await waiting;
  assert.match(evs, /Job j-1 \(npc\) ready: Goblin chieftain Grakk.* -> Grakk, goblin boss CR 2/);
  assert.doesNotMatch(await call(live, 'look_at_table'), /Open jobs/);
  assert.match(await call(live, 'job_list'), /\[j-1\] npc ready.*\[library /);
});

test('job_fail, the DM\'s new job wakes the AI, budget mode tells it to do the job itself', async () => {
  const look = await call(live, 'look_at_table');
  table.act(DM, { type: 'jobAdd', kind: 'shop', brief: 'a smithy in Millbrook' });
  const evs = await call(live, 'wait_for_events', { since: sinceOf(look), timeout_s: 2 });
  assert.match(evs, /Job j-2 \(shop\) waiting: a smithy in Millbrook/);
  assert.match(await call(live, 'job_fail', { id: 'j-2', reason: 'no shop keeper yet' }), /Job j-2 failed/);
  assert.match(await call(live, 'job_fail', { id: 'j-2', reason: 'again' }), /Refused: Job j-2 is already failed/);
  table.act(DM, { type: 'settings', patch: { aiMode: 'budget' } });
  assert.match(await call(live, 'look_at_table'), /AI mode: budget/);
  assert.match(await call(live, 'job_create', { kind: 'quest', brief: 'find the lost cat' }), /Budget mode: do it yourself/);
});

test('connect prompt: light (the default) hands big work to a helper and falls back to doing it itself', async () => {
  const { connectPrompt } = await import('../shared/connect.ts');
  const light = connectPrompt({ url: 'u', token: 't', role: 'full' });
  assert.match(light, /Light mode/);
  assert.match(light, /job_create/);
  assert.match(light, /background subagent/);
  assert.match(light, /job_take id=<job id> worker=helper/);
  assert.match(light, /cannot start background helpers.*do the job yourself/);
  assert.equal(connectPrompt({ url: 'u', token: 't', role: 'full', mode: 'light' }), light);
  assert.match(connectPrompt({ url: 'u', token: 't', role: 'full', mode: 'budget' }), /Budget mode: you do everything yourself/);
  assert.doesNotMatch(connectPrompt({ url: 'u', token: 't', role: 'npcs' }), /job_create/);
});
