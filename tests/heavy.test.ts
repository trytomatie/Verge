// Heavy AI mode (server/heavy.ts): role allowlists, event routing with and without a dispatcher, the board
// lock, stale jobs, and several MCP sessions at once over real HTTP.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { heavyCommand, heavyConfig, heavyPrompt, heavyUrl } from '../shared/connect.ts';
import { createHub, type HubEvent } from '../server/events.ts';
import { boardHolder, createSessions, lockRefusal, roleRefusal, ROLE_TOOLS, routes, sessionOf, staleJobIds, WORKER_SILENT_MS } from '../server/heavy.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import type { AiSession, GameState } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const heavy = (s: GameState) => ((s.settings.aiMode = 'heavy'), s);

/* ------------------------------------------------------------------------- unit */

test('heavy: a session names its role and name in the MCP link or headers; no role = the single AI', () => {
  assert.deepEqual(sessionOf('/mcp?role=worker&name=w2', {}), { role: 'worker', name: 'w2', key: 'worker:w2' });
  assert.deepEqual(sessionOf('/mcp/tok?role=Dispatch', {}), { role: 'dispatch', name: 'dispatch', key: 'dispatch:dispatch' });
  assert.deepEqual(sessionOf('/mcp', { 'x-verge-role': 'live' }), { role: 'live', name: 'live', key: 'live:live' });
  assert.equal(sessionOf('/mcp?role=boss', {}).role, 'main');
  assert.equal(heavyUrl('http://x/mcp', 'worker', 'w 2'), 'http://x/mcp?role=worker&name=w%202');
  assert.equal(heavyUrl('http://x/mcp/tok', 'live'), 'http://x/mcp/tok?role=live');
});

test('heavy: role allowlists apply only in heavy mode, with a clear refusal', () => {
  const s = makeState();
  for (const mode of [undefined, 'budget', 'light'] as const) {
    s.settings.aiMode = mode;
    assert.equal(roleRefusal(s, 'dispatch', 'monster_turn'), null, String(mode));
  }
  heavy(s);
  assert.equal(roleRefusal(s, 'main', 'monster_turn'), null); // no role: everything, as before
  const r = roleRefusal(s, 'dispatch', 'monster_turn')!;
  assert.match(r, /Not your job: you are the dispatch AI and monster_turn belongs to live\. Pass it on with pass_to_live/);
  assert.match(roleRefusal(s, 'live', 'create_npc')!, /belongs to worker\. File it as a job with job_create/);
  assert.match(roleRefusal(s, 'worker', 'narrate')!, /belongs to live/);
  for (const [role, tools] of [['dispatch', ['reply_dm', 'look_at_table', 'sfx', 'handout', 'give_item', 'reward', 'place_token', 'start_combat', 'job_create', 'job_list', 'pass_to_live']], ['live', ['say', 'narrate', 'monster_turn', 'rule', 'talk', 'reply_dm', 'job_create']], ['worker', ['job_take', 'job_done', 'job_fail', 'create_npc', 'create_scene', 'shop', 'add_quest', 'handout', 'look_at_table']]] as const)
    for (const tool of tools) assert.equal(roleRefusal(s, role, tool), null, `${role} ${tool}`);
  for (const role of ['dispatch', 'live', 'worker'] as const) assert.ok(ROLE_TOOLS[role].has('ask_dm'), `${role} may ask the DM`);
  assert.ok(!ROLE_TOOLS.worker.has('job_create') && !ROLE_TOOLS.live.has('job_take') && !ROLE_TOOLS.dispatch.has('monster_turn'));
});

test('heavy: the board lock holds during the DM side\'s turn and while a live turn runs', () => {
  const s = heavy(makeState());
  assert.equal(boardHolder(s, 0), '');
  assert.match(boardHolder(s, 1), /live DM is running a turn/);
  s.combat = { round: 1, turn: 0, order: [{ tokenId: 'tz', init: 12 }, { tokenId: 'tw', init: 8 }] } as unknown as GameState['combat']; // Zib: nobody plays it
  assert.match(boardHolder(s, 0), /Zib's turn/);
  assert.match(lockRefusal(s, 'dispatch', 'place_token', {}, 0)!, /^Busy, try again in a few seconds: it is Zib's turn/);
  assert.match(lockRefusal(s, 'worker', 'create_scene', { activate: true }, 0)!, /Busy/);
  assert.equal(lockRefusal(s, 'worker', 'create_scene', {}, 0), null); // a new scene in the background touches no board
  assert.equal(lockRefusal(s, 'dispatch', 'sfx', {}, 0), null); // not a map change
  assert.equal(lockRefusal(s, 'live', 'move_token', {}, 0), null); // the live DM holds the lock
  assert.equal(lockRefusal(s, 'main', 'move_token', {}, 0), null);
  s.combat!.turn = 1; // Wen, played by Chris (online): the board is free
  s.characters.wen.player = 'p1';
  s.players.p1.online = true;
  assert.equal(lockRefusal(s, 'dispatch', 'place_token', {}, 0), null);
  s.settings.aiMode = 'light';
  assert.equal(lockRefusal(s, 'dispatch', 'place_token', {}, 1), null); // only in heavy mode
});

test('heavy: routing: the dispatcher gets the desk, the live DM plays (and gets the desk with no dispatcher), workers wait for jobs', () => {
  const s = heavy(makeState());
  const h = (kind: string, extra: Record<string, unknown>) => ({ n: 1, t: 0, kind, ...extra }) as HubEvent;
  const chat = h('action', { action: { type: 'dmChat', text: 'x' } });
  const move = h('event', { event: { type: 'walk', token: 'tw', path: [[1, 1]] } });
  const pass = h('pass', { text: 'x' });
  assert.deepEqual([routes(s, 'dispatch', chat, true), routes(s, 'live', chat, true), routes(s, 'worker', chat, true)], [true, false, false]);
  assert.equal(routes(s, 'live', chat, false), true); // no dispatcher: the live DM answers the DM itself
  assert.deepEqual([routes(s, 'dispatch', move, true), routes(s, 'live', move, true), routes(s, 'worker', move, true)], [false, true, false]);
  assert.deepEqual([routes(s, 'dispatch', pass, true), routes(s, 'live', pass, true), routes(s, 'main', pass, true)], [false, true, false]);
  s.settings.aiMode = 'light';
  assert.deepEqual([routes(s, 'dispatch', chat, true), routes(s, 'live', move, true), routes(s, 'worker', move, true)], [true, true, true]); // everyone hears everything
});

test('heavy: a job whose worker went quiet or never connected goes back to waiting', () => {
  const table = createTable(heavy(makeState()));
  const now = Date.now();
  for (const brief of ['Goblin chieftain', 'Old mill map']) table.act(AI, { type: 'jobAdd', kind: 'npc', brief });
  table.act(AI, { type: 'jobClaim', worker: 'w1' });
  table.act(AI, { type: 'jobClaim', worker: 'w2' });
  const [a, b] = table.state.jobs!;
  a.claimedAt = b.claimedAt = now - WORKER_SILENT_MS - 1000;
  const last: Record<string, number> = { w1: now - 1000 }; // w1 still calls tools; w2 went quiet
  assert.deepEqual(staleJobIds(table.state, n => last[n], now), [b.id]);
  for (const id of staleJobIds(table.state, n => last[n], now)) assert.ok(table.act(DM, { type: 'jobRetry', id }).ok);
  assert.deepEqual(table.state.jobs!.map(j => [j.status, j.worker]), [['working', 'w1'], ['waiting', undefined]]);
  assert.deepEqual(staleJobIds(table.state, () => undefined, now + WORKER_SILENT_MS * 2), [a.id]); // after a restart: by claim time
  table.state.settings.aiMode = 'light';
  assert.deepEqual(staleJobIds(table.state, () => undefined, now + WORKER_SILENT_MS * 2), []); // light mode handles its own helpers
});

test('heavy: sessions: listening / busy / gone, what each does, workers show their job', () => {
  let t = 1000;
  const s = heavy(makeState());
  const seen: AiSession[][] = [];
  const ss = createSessions({ onChange: l => seen.push(l), state: () => s, now: () => t });
  const endWait = ss.begin('live:live', 'live', 'live', 'wait_for_events', undefined);
  const endTurn = ss.begin('dispatch:dispatch', 'dispatch', 'dispatch', 'reply_dm', 'reply_dm: done');
  assert.deepEqual(ss.list().map(x => [x.role, x.status, x.doing]), [['live', 'listening', undefined], ['dispatch', 'busy', 'reply_dm: done']]);
  endWait();
  endTurn();
  s.jobs = [{ id: 'j-1', kind: 'npc', brief: 'Goblin chieftain', from: 'ai', status: 'working', worker: 'w1', created: 0, updated: 0 }];
  ss.begin('worker:w1', 'worker', 'w1', 'create_npc', 'create_npc')();
  assert.equal(ss.list().find(x => x.role === 'worker')!.doing, 'npc: Goblin chieftain');
  assert.ok(ss.has('dispatch') && ss.has('worker'));
  t += 100_000; // nobody called for longer than LINK_IDLE_MS
  assert.deepEqual(ss.list().map(x => x.status), ['gone', 'gone', 'gone']);
  assert.ok(!ss.has('dispatch'));
  t += 11 * 60_000;
  assert.deepEqual(ss.list(), []); // dropped after a while
  assert.ok(seen.length >= 3);
});

test('heavy: connect prompts per role: model, file for --mcp-config, command and prompt', () => {
  const cfg = JSON.parse(heavyConfig('http://h/mcp', 'tok', 'worker', 'w2'));
  assert.deepEqual(cfg.mcpServers.verge, { type: 'http', url: 'http://h/mcp?role=worker&name=w2', headers: { Authorization: 'Bearer tok' } });
  assert.equal(heavyCommand('dispatch'), 'claude --model haiku --strict-mcp-config --mcp-config verge-dispatch.json');
  assert.match(heavyCommand('live'), /--model sonnet/);
  assert.match(heavyCommand('worker'), /--model opus/);
  assert.match(heavyPrompt({ url: 'http://h/mcp', role: 'dispatch' }), /DISPATCHER[\s\S]*pass_to_live[\s\S]*job_create[\s\S]*ask_dm/);
  assert.match(heavyPrompt({ url: 'http://h/mcp', role: 'worker', name: 'w2' }), /job_take worker=[\s\S]*Your worker name: w2/);
  for (const role of ['dispatch', 'live', 'worker'] as const) assert.ok(/^[\x20-\x7e\n]*$/.test(heavyPrompt({ url: 'http://h/mcp', role })), `${role}: plain ASCII`);
});

/* ------------------------------------------------- several sessions over real HTTP */

const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const lists: AiSession[][] = [];
const mcp = createMcp({ table, hub, auth: { checkMcp: x => x === 'tok' }, onLink: l => lists.push(l) });
const server = http.createServer((req, res) => void mcp(req, res));
let url = '';
const clients: Client[] = [];
async function session(query: string) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp${query}`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  clients.push(c);
  return async (name: string, args: Record<string, unknown> = {}) => ((await c.callTool({ name, arguments: args })) as any).content.map((x: any) => x.text).join('\n') as string;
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
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  table.act(DM, { type: 'settings', patch: { aiRole: 'full', aiMode: 'heavy' } });
});
after(async () => {
  for (const c of clients) await c.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('MCP heavy: live alone gets the DM chat; with a dispatcher the line goes to the dispatcher, pass_to_live wakes the live DM', async () => {
  const live = await session('?role=live');
  // no dispatcher yet: the live DM hears the DM itself and sees the line as unanswered
  let since = sinceOf(await live('look_at_table'));
  dmSays('the innkeeper should greet them');
  const got = await live('wait_for_events', { since, timeout_s: 2 });
  assert.match(got, /DM tells you .*"the innkeeper should greet them"/);
  assert.match(await live('look_at_table'), /unanswered: "the innkeeper should greet them"[\s\S]*Heavy mode: you are live/);
  await live('reply_dm', { text: 'On it.' });

  const dispatch = await session('?role=dispatch');
  since = sinceOf(await dispatch('look_at_table'));
  const liveSince = sinceOf(await live('look_at_table'));
  const dWait = dispatch('wait_for_events', { since, timeout_s: 5 });
  const lWait = live('wait_for_events', { since: liveSince, timeout_s: 5 });
  await new Promise(res => setTimeout(res, 100));
  dmSays('the innkeeper drops a tray when the goblins walk in');
  const d = await dWait;
  assert.match(d, /DM tells you .*drops a tray/);
  // the dispatcher passes it on; the live DM wakes with the instruction, never with the DM's raw line
  assert.equal(await dispatch('pass_to_live', { text: 'Innkeeper Bram drops his tray (sfx) and shouts at the goblins.' }), 'Passed to the live DM.');
  const l = await lWait;
  assert.match(l, /Dispatcher passes on .*"Innkeeper Bram drops his tray/);
  assert.doesNotMatch(l, /DM tells you/);
  assert.equal(await dispatch('reply_dm', { text: 'passed to the DM' }), 'Sent to the DM.');
  assert.doesNotMatch(await live('look_at_table'), /unanswered/); // the dispatcher owns the chat now
});

test('MCP heavy: roles refuse other tools; the lock refuses map changes on the DM side\'s turn; budget mode allows all', async () => {
  const dispatch = await session('?role=dispatch');
  const worker = await session('?role=worker&name=w1');
  assert.match(await dispatch('monster_turn'), /^Not your job: you are the dispatch AI/);
  assert.match(await worker('say', { text: 'hi' }), /^Not your job: you are the worker AI/);
  assert.match(await dispatch('place_token', { libraryId: 'kob', x: 5, y: 5 }), /"token"/);
  // a fight: the kobold's turn locks the board for the dispatcher
  const kob = Object.values(table.state.scenes.s1.tokens).find(t => table.state.characters[t.charId!]?.sheet.name.startsWith('Kobold'))!;
  table.state.combat = { round: 1, turn: 0, order: [{ tokenId: kob.id, init: 15 }] } as unknown as GameState['combat'];
  assert.match(await dispatch('remove_token', { token: kob.id }), /^Busy, try again in a few seconds: it is Kobold.*'s turn/);
  assert.ok(table.state.scenes.s1.tokens[kob.id]);
  table.state.combat = null;
  table.act(DM, { type: 'settings', patch: { aiMode: 'budget' } });
  assert.doesNotMatch(await worker('roll_dice', { expr: '1d4' }), /Not your job/);
  assert.match(await dispatch('remove_token', { token: kob.id }), /^(?!Busy)/);
  table.act(DM, { type: 'settings', patch: { aiMode: 'heavy' } });
});

test('MCP heavy: a waiting job wakes the worker at once; the status lists all three sessions with role, name and work', async () => {
  const worker = await session('?role=worker&name=w2');
  const since = sinceOf(await worker('look_at_table'));
  const wait = worker('wait_for_events', { since, timeout_s: 10 });
  await new Promise(res => setTimeout(res, 100));
  assert.ok(table.act(AI, { type: 'jobAdd', kind: 'npc', brief: 'Goblin chieftain with a cracked crown' }).ok);
  const t0 = Date.now();
  const got = await wait;
  assert.ok(Date.now() - t0 < 4000, 'woken within the re-check');
  assert.match(got, /Waiting jobs \(take one with job_take\):[\s\S]*Goblin chieftain/);
  const id = table.state.jobs!.at(-1)!.id;
  assert.ok(table.act(AI, { type: 'jobClaim', id, worker: 'w2' }).ok);
  await worker('list_npcs');
  const last = mcp.sessions.list();
  const roles = last.filter(x => x.status !== 'gone').map(x => `${x.role}:${x.name}`).sort();
  assert.deepEqual(roles, ['dispatch:dispatch', 'live:live', 'worker:w1', 'worker:w2']);
  assert.equal(last.find(x => x.name === 'w2')!.doing, 'npc: Goblin chieftain with a cracked crown');
  assert.ok(lists.length > 0 && Array.isArray(lists.at(-1)));
  table.act(DM, { type: 'jobCancel', id });
});
