// What keeps an app-run AI DM run small (server/mcp.ts): tool profiles (?tools=fight|play|npcs sends only those
// tools plus more_tools, which lists and runs every other one; no ?tools = every tool, as for every interactive
// session) and the short briefing between full ones (the roster with cells and HP, what changed since the last
// snap, the fight with the acting creature's "Where" line, who plays whom, what waits on the DM, the talk).
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp, TOOL_PROFILES } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const table = createTable(makeState(), { rng: () => 0.5 });
const mcp = createMcp({ table, hub: createHub(), auth: { checkMcp: x => x === 'tok' } });
const server = http.createServer((req, res) => void mcp(req, res));
let url = '';
const DM = { role: 'dm' } as const;
async function connect(query = '') {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp${query}`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const names = (await c.listTools()).tools.map(t => t.name);
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await c.callTool({ name, arguments: args })) as any).content.map((x: any) => x.text).join('\n') as string;
  return { c, names, call };
}
before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
});
after(() => server.close());

test('tool profiles: every name is a real tool; play, fight and talk basics in both; no wait_for_events', () => {
  for (const [p, set] of Object.entries(TOOL_PROFILES)) {
    for (const n of set) assert.ok(mcp.tools.includes(n), `${p}: ${n} is no tool`);
    assert.ok(!set.has('wait_for_events'), p);
  }
  for (const p of ['fight', 'play']) for (const n of ['look_at_table', 'say', 'talk', 'talk_end', 'next_turn', 'monster_turn', 'use_action', 'move_token', 'hotbar', 'rule', 'note', 'end_combat']) assert.ok(TOOL_PROFILES[p].has(n), `${p} has ${n}`);
  assert.ok(!TOOL_PROFILES.fight.has('create_npc') && !TOOL_PROFILES.play.has('set_walls'), 'building tools only through more_tools');
});

test('tool profiles: an interactive session gets every tool; ?tools=fight only the fight set plus more_tools; npcs no more_tools', async () => {
  const all = await connect('?name=a');
  assert.deepEqual(all.names.sort(), [...mcp.tools].sort());
  assert.ok(!all.names.includes('more_tools'));
  const fight = await connect('?name=app-dm&tools=fight');
  assert.deepEqual(fight.names.sort(), [...TOOL_PROFILES.fight, 'more_tools'].sort());
  const npcs = await connect('?name=app-dm&tools=npcs');
  assert.deepEqual(npcs.names.sort(), [...TOOL_PROFILES.npcs].sort());
  const unknown = await connect('?name=app-dm&tools=nonsense');
  assert.equal(unknown.names.length, mcp.tools.length, 'an unknown profile = every tool');
  for (const s of [all, fight, npcs, unknown]) await s.c.close();
});

test('more_tools: lists every other tool, runs one by name with its args, and answers wrong args with the argument list', async () => {
  const s = await connect('?name=app-dm&tools=play');
  const list = await s.call('more_tools');
  assert.match(list, /^Other tools/);
  assert.match(list, /\ncreate_npc: /);
  assert.match(list, /\nset_walls: /);
  assert.doesNotMatch(list, /\nsay: |wait_for_events/, 'not the loaded ones, never wait_for_events');
  const bad = await s.call('more_tools', { name: 'set_time', args: { nonsense: 1 } });
  assert.match(bad, /^Refused: /);
  assert.match(bad, /Arguments: \{/);
  const ran = await s.call('more_tools', { name: 'list_npcs' });
  assert.doesNotMatch(ran, /^(Refused|No tool|Error)/, ran);
  assert.match(await s.call('more_tools', { name: 'wait_for_events' }), /^No tool/);
  assert.match(await s.call('more_tools', { name: 'nope' }), /^No tool "nope"/);
  await s.c.close();
});

test('short briefing: roster with cells and HP, what changed since the snap, the fight with the acting creature\'s Where line, the party, the talk, the recent log, the pointer to look_at_table', () => {
  const { brief, snap } = mcp.appDm;
  const before = snap();
  table.act(DM, { type: 'move', token: 'tz', x: 3, y: 2 });
  table.act(DM, { type: 'setHp', char: 'wen', hp: 4 });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 1 }).data as { token: string };
  const b = brief(before);
  assert.match(b, /^AI role: full/);
  assert.match(b, /Scene: Cellar \(s1\)/);
  assert.match(b, /Creatures: Wen \(tw\) \(1,1\) PC 4\/\d+hp/);
  assert.match(b, /Changed since your last run: .*Wen: HP \d+\/\d+ -> 4\/\d+/);
  assert.match(b, /Zib: moved \(2,1\) -> \(3,2\)/);
  assert.match(b, new RegExp(`Kobold \\(${kob.token}\\) appeared at \\(5,1\\)`));
  assert.match(b, /Party: Wen/);
  assert.match(b, /look_at_table gives the whole table/);
  assert.doesNotMatch(b, /Walls:|Fog:|Entry/, 'the map details stay in look_at_table');
  assert.doesNotMatch(brief(snap()), /Changed since/, 'nothing changed');
  table.act(DM, { type: 'startCombat' });
  const s = table.state, cur = s.combat!.order[s.combat!.turn].tokenId;
  const f = brief(snap());
  assert.match(f, /Combat round 1, turn: /);
  assert.match(f, new RegExp(`Acting now: .*\\(${cur}\\) at `));
  assert.match(f, /Where \(engine view/);
  assert.match(f, /Recent log:/);
  assert.ok(f.length < mcp.appDm.look().length, 'shorter than the full table');
  table.act(DM, { type: 'endCombat' });
  table.act({ role: 'ai' }, { type: 'talk', npc: 'Kobold', token: kob.token, line: 'Mine!', options: [{ text: 'Give it back' }, { text: 'Fine' }] });
  assert.ok(table.state.talk, "the talk opened");
  assert.match(brief(snap()), /Talk: Kobold said "Mine!"/);
});

test('short briefing: the open quest steps, numbered as complete_objective takes them; the fight profile can tick them', () => {
  const { brief, snap } = mcp.appDm;
  assert.ok(TOOL_PROFILES.fight.has('complete_objective') && TOOL_PROFILES.play.has('complete_objective'));
  table.act(DM, { type: 'questAdd', title: 'The ledger', objectives: ['Keep the satchel', 'Learn what the token means', 'Get it to the council'] });
  const q = table.state.journal!.quests.find(x => x.title === 'The ledger')!;
  table.act(DM, { type: 'questObjective', id: q.id, objective: 1 });
  const b = brief(snap());
  assert.ok(b.includes('Open quest steps (tick one with complete_objective'));
  assert.ok(b.includes(`[${q.id}] The ledger: 2. Learn what the token means; 3. Get it to the council`), b);
  assert.doesNotMatch(b, /Keep the satchel/, 'done steps are left out');
  table.act(DM, { type: 'questUpdate', id: q.id, status: 'completed' });
  assert.doesNotMatch(brief(snap()), /Open quest steps/, 'a finished quest is gone');
});
