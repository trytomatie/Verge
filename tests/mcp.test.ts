// The AI's MCP endpoint over real HTTP with the SDK client: auth, tools, role gate, event stream.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connectPrompt, connectSteps } from '../shared/connect.ts';
import { createHub } from '../server/events.ts';
import { createMcp, pick } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => {
  mcp(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end();
  });
});
let url = '';
let client: Client;

async function connect(headers: Record<string, string>, path = '/mcp') {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(url + path), { requestInit: { headers } }));
  return c;
}
async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
}
const sinceOf = (text: string) => /since[^:]*: (\d+:\d+)/.exec(text)![1];

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = await connect({ authorization: 'Bearer tok' });
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('401 without or with a wrong token; token in the path works', async () => {
  const r = await fetch(url + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 401);
  const r2 = await fetch(url + '/mcp', { method: 'POST', headers: { authorization: 'Bearer nope' }, body: '{}' });
  assert.equal(r2.status, 401);
  await assert.rejects(connect({}));
  const c = await connect({}, '/mcp/tok');
  assert.ok((await c.listTools()).tools.length > 10);
  await c.close();
});

test('tools/list has the DM tools with schemas', async () => {
  const { tools } = await client.listTools();
  const names = tools.map(t => t.name);
  for (const n of ['look_at_table', 'wait_for_events', 'say', 'narrate', 'move_token', 'roll_dice', 'set_hp', 'place_token', 'use_action', 'monster_turn', 'talk', 'act'])
    assert.ok(names.includes(n), n);
  const mv = tools.find(t => t.name === 'move_token')!;
  assert.deepEqual((mv.inputSchema as any).required.sort(), ['token']); // x, y or a named area
});

test('aiRole off refuses everything but look_at_table; npcs limits tools', async () => {
  assert.equal(await call('say', { token: 'wen', text: 'hi' }), 'AI is switched off by the DM');
  assert.match(await call('look_at_table'), /AI role: off/);
  table.act(DM, { type: 'settings', patch: { aiRole: 'npcs' } });
  assert.match(await call('move_token', { token: 'wen', x: 3, y: 3 }), /only/);
  assert.equal(table.state.scenes.s1.tokens.tw.x, 1);
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
});

test('look_at_table: scene, tokens, party with who plays what', async () => {
  table.act({ role: 'player', id: 'p1' }, { type: 'claim', char: 'wen' });
  const t = await call('look_at_table');
  assert.match(t, /Scene: Cellar \(s1\) 10x8/);
  assert.match(t, /- Wen \(tw\) at \(1,1\) PC 10\/10hp/);
  assert.match(t, /Wen \(wen, lvl 1\) - player Chris/);
  assert.match(t, /Zib \(zib, lvl 1\) - unclaimed -> you play it/);
});

test('say, move_token and roll_dice change state and show up in wait_for_events', async () => {
  const since = sinceOf(await call('wait_for_events'));
  assert.equal(await call('say', { token: 'zi', text: 'Mind the rats.' }), 'Zib (AI): "Mind the rats."');
  assert.equal(table.state.log.at(-1)?.ai, true);
  assert.match(await call('move_token', { token: 'Zib', x: 4, y: 5 }), /Zib moved to \(4,5\)/);
  assert.deepEqual([table.state.scenes.s1.tokens.tz.x, table.state.scenes.s1.tokens.tz.y], [4, 5]);
  assert.match(await call('roll_dice', { expr: '1d20+2', label: 'Perception', as: 'Zib' }), /Zib rolled Perception: \d+/);
  const evs = await call('wait_for_events', { since, include_own: true, timeout_s: 1 });
  assert.match(evs, /Zib: "Mind the rats\."/);
  assert.match(evs, /Zib moved to \(4,5\)/);
  assert.match(evs, /Zib rolled Perception/);
  // Without include_own the AI's own actions are left out
  assert.match(await call('wait_for_events', { since, timeout_s: 1 }), /nothing happened/);
});

test('wait_for_events wakes on a player action, collapsing walks', async () => {
  const since = sinceOf(await call('look_at_table'));
  const P1 = { role: 'player', id: 'p1' } as const;
  const waiting = call('wait_for_events', { since, timeout_s: 5 });
  setTimeout(() => {
    table.act(P1, { type: 'move', token: 'tw', x: 2, y: 2 });
    table.act(P1, { type: 'move', token: 'tw', x: 3, y: 2 });
    table.act(P1, { type: 'say', text: 'Who goes there?' });
    hub.push('action', { who: 'Chris', action: { type: 'creative', char: 'wen', text: 'swing on the rope' } });
  }, 50);
  const evs = await waiting;
  assert.doesNotMatch(evs, /moved to \(2,2\)/);
  assert.match(evs, /Wen moved to \(3,2\)/);
  assert.match(evs, /player Chris \(as Wen\) says: "Who goes there\?"/);
  assert.match(evs, /Chris: creative .*swing on the rope/);
});

test('wait_for_events shows attack and save results (who, what, hit or miss) and no second damage line', async () => {
  const since = sinceOf(await call('look_at_table'));
  const s = table.state as any;
  const log = (kind: string, key: string, text: string, who?: string) => s.log.push({ n: ++s.logN, t: Date.now(), kind, key, text, params: {}, ...(who ? { who } : {}) });
  const waiting = call('wait_for_events', { since, timeout_s: 5 });
  setTimeout(() => {
    log('roll', 'log.attack', 'Chill Touch -> Wen: 11 vs AC 14, miss', 'Zib');
    log('roll', 'log.attack', 'Thorn Whip -> Wen: 24 vs AC 14, hit for 1 piercing', 'Zib');
    log('act', 'log.takesPc', 'Wen takes 1 piercing damage (6/9 HP)');
    hub.push('event', { event: { type: 'damage', token: 'tw', amount: 1 } });
  }, 50);
  const evs = await waiting;
  assert.match(evs, /Zib: Chill Touch -> Wen: 11 vs AC 14, miss/);
  assert.match(evs, /Zib: Thorn Whip -> Wen: .*hit for 1/);
  assert.match(evs, /Wen takes 1 piercing damage/);
  assert.doesNotMatch(evs, /^Wen takes 1$/m); // the bare damage event is left out
});

test('names resolve by id, name or unique prefix; ambiguity and unknowns explain', async () => {
  const toks = [{ id: 'k1', n: 'Kobold' }, { id: 'k2', n: 'Kobold 2' }, { id: 'w', n: 'Wen' }];
  const p = (q: string) => pick(toks, q, t => t.id, t => t.n, 'token');
  assert.equal((p('kobold') as any).id, 'k1'); // exact name beats prefix
  assert.equal((p('WE') as any).id, 'w');
  assert.equal((p('k2') as any).id, 'k2');
  assert.match(p('kob') as string, /several/);
  assert.match(p('zzz') as string, /No token "zzz"/);
  assert.match(await call('move_token', { token: 'nobody', x: 1, y: 1 }), /No token "nobody"/);
});

test('set_hp, place_token by library name, note, act escape hatch', async () => {
  assert.match(await call('set_hp', { char: 'zib', delta: -3 }), /Zib: 4\/7 hp/);
  assert.match(await call('place_token', { libraryId: 'kobold', x: 6, y: 6, hidden: true }), /"token"/);
  const kob = Object.values(table.state.scenes.s1.tokens).find(t => t.hidden)!;
  assert.match(await call('look_at_table'), /Kobold \(.*\) at \(6,6\) enemy 5\/5hp AC12 HIDDEN/);
  await call('reveal', { token: 'Kobold' });
  assert.equal(table.state.scenes.s1.tokens[kob.id].hidden, false);
  await call('note', { text: 'Party owes the baker.' });
  await call('note', { text: 'Kobolds want the fire-stone.' });
  assert.equal(table.state.notes, 'Party owes the baker.\nKobolds want the fire-stone.');
  assert.match(await call('act', { type: 'bogus' }), /Available: .*move/);
  await call('act', { type: 'setConditions', args: { char: 'zib', conditions: ['prone'] } });
  assert.deepEqual(table.state.characters.zib.conditions, ['prone']);
});

test('complete_objective takes the objective as a number too (as its description says)', async () => {
  await call('add_quest', { title: 'Find Tobin', objectives: ['Find the mill', 'Find Tobin'] });
  assert.match(await call('complete_objective', { quest: 'Tobin', objective: 1 }), /"open":1/);
});

test('use_action refuses human-played PCs', async () => {
  assert.match(await call('use_action', { char: 'Wen', action: 'Shortsword' }), /played by Chris/);
});

test('hotbar lists the entries; use_action takes an entry by its name (the AI DM in the desktop app got neither)', async () => {
  assert.match(await call('hotbar', { char: 'Zib' }), /act:dodge: Dodge \[action/);
  const r = await call('use_action', { char: 'Zib', action: 'Dodge' });
  assert.doesNotMatch(r, /has no|not available/);
  assert.match(r, /Zib/);
});

test('latency metrics show in look_at_table', async () => {
  assert.match(await call('look_at_table'), /AI speed: .*slowest tools/);
  assert.ok(mcp.metrics.get('say')!.n >= 1);
});

test('connect page: prompt and steps', () => {
  const p = connectPrompt({ url: 'https://x.example/mcp', token: 'abc', role: 'codm' });
  assert.match(p, /look_at_table/);
  assert.match(p, /wait_for_events/);
  assert.match(p, /co-DM/);
  const steps = connectSteps('https://x.example/mcp', 'abc');
  assert.ok(steps.length >= 3 && steps.every(s => s.title && s.text));
  assert.ok(steps.some(s => s.copy?.includes('claude mcp add --transport http verge https://x.example/mcp --header "Authorization: Bearer abc"')));
  assert.ok(steps.some(s => s.copy?.includes('[mcp_servers.verge]')));
});

test('set_walls: squares and rectangles, look_at_table counts them, junk refused', async () => {
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  assert.match(await call('look_at_table'), /Walls: none yet/);
  await call('set_walls', { add: ['0,7', { x: 7, y: 2, w: 2, h: 3 }] });
  assert.equal(table.state.scenes.s1.walls!.length, 7);
  assert.ok(table.state.scenes.s1.walls!.includes('8,4'));
  assert.match(await call('look_at_table'), /Walls: 7 blocked squares/);
  assert.match(await call('set_walls', { scene: 'Cellar', remove: ['0,7'] }), /"walls":6/);
  assert.match(await call('set_walls', { add: ['50,50'] }), /inside the 10x8 grid/);
  assert.equal(table.state.scenes.s1.walls!.length, 6);
  await call('set_walls', { set: [] });
  assert.equal(table.state.scenes.s1.walls, undefined);
});

test('set_fog and sfx: fog with rectangles, look_at_table counts it; a sound for everyone', async () => {
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  await call('set_fog', { all: 'hide', reveal: [{ x: 0, y: 0, w: 3, h: 2 }] });
  assert.equal(table.state.scenes.s1.fog!.revealed.length, 6);
  assert.match(await call('look_at_table'), /Fog: 74 squares hidden/);
  await call('set_fog', { all: 'reveal' });
  assert.equal(table.state.scenes.s1.fog, undefined);
  const n = hub.last;
  await call('sfx', { name: 'thunder' });
  assert.deepEqual(hub.since(n).map(e => (e as { event?: unknown }).event), [{ type: 'sfx', name: 'thunder' }]);
});

test('DM requests: wait_for_events and look_at_table show them; create_npc answers from a stat block + fields', async () => {
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  const since = sinceOf(await call('look_at_table'));
  const waiting = call('wait_for_events', { since, timeout_s: 5 });
  setTimeout(() => {
    const r = table.act(DM, { type: 'aiRequest', kind: 'creature', text: 'a bog lurker that hates halflings' });
    hub.push('action', { who: 'DM', role: 'dm', action: { type: 'aiRequest', kind: 'creature', text: 'x' } }); // as main.ts does
    assert.ok(r.ok);
  }, 50);
  const evs = await waiting;
  assert.match(evs, /DM asks the AI: make a creature: "a bog lurker that hates halflings" \(request r-\d+\)/);
  assert.doesNotMatch(evs, /DM: aiRequest/); // the log line says it once
  const id = table.state.requests!.at(-1)!.id;
  assert.match(await call('look_at_table'), new RegExp(`DM requests .*\\[${id}\\] make a creature: a bog lurker.*create_npc request=${id}`));
  const block = 'Bog Lurker\nMedium monstrosity, unaligned\nArmor Class 13\nHit Points 27 (5d8 + 5)\nSpeed 30 ft.\nSTR DEX CON INT WIS CHA\n14 (+2) 12 (+1) 13 (+1) 4 (-3) 11 (+0) 6 (-2)\nChallenge 1 (200 XP)\nActions\nBite. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 6 (1d8 + 2) piercing damage.';
  const out = await call('create_npc', { statblock: block, side: 'enemy', ac: 14, barks: { taunt: ['Little ones taste best!'] }, tactics: 'weakest', request: id });
  assert.match(out, new RegExp(`Created Bog Lurker \\(bog-lurker\\): enemy AC14 HP27, 1 attacks; request ${id} done`));
  const t = table.state.library['bog-lurker'];
  assert.deepEqual([t.sheet.attacks[0].damage, t.barks?.taunt, t.tactics, t.cr], ['1d8+2 piercing', ['Little ones taste best!'], 'weakest', '1']);
  assert.equal(table.state.requests!.at(-1)!.status, 'done');
  assert.doesNotMatch(await call('look_at_table'), /DM requests/);
  // from fields alone; hit dice give the HP
  assert.match(await call('create_npc', { name: 'Mud Imp', hpDice: '3d6', attacks: [{ name: 'Claw', bonus: 3, damage: '1d4+1 slashing' }] }), /Created Mud Imp \(mud-imp\): enemy AC12 HP10/);
  assert.match(await call('create_npc', {}), /Refused: The creature needs a name/);
  // a built look as the sprite: kept in its normal form; a bad sprite id is dropped
  await call('create_npc', { name: 'Old Tam', sprite: 'look:beard=full,hairColor=grey' });
  assert.equal(table.state.library['old-tam'].sheet.sprite, 'look:race=human,outfit=tunic,hair=short,beard=full,skin=light,hairColor=grey,eyes=brown');
  await call('create_npc', { name: 'Odd Imp', sprite: '../etc/passwd' });
  assert.equal(table.state.library['odd-imp'].sheet.sprite, undefined);
  table.act(DM, { type: 'aiRequest', kind: 'creature', text: 'a dragon' });
  const id2 = table.state.requests!.at(-1)!.id;
  assert.equal(await call('ai_request_done', { request: id2, ok: false, reason: 'too big for this table' }), 'ok');
  assert.deepEqual([table.state.requests!.at(-1)!.status, table.state.requests!.at(-1)!.reason], ['failed', 'too big for this table']);
});

test('look_at_table on a fine-grid scene names the unit; move_token works in 1 ft cells', async () => {
  const before = table.state.activeScene, role = table.state.settings.aiRole;
  table.state.settings.aiRole = 'full';
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 's1', fine: true }).ok);
  const text = await call('look_at_table');
  assert.match(text, /cells of 1 ft \(fine grid: a medium creature covers 5x5 cells/);
  assert.match(text, /Wen \(tw\) at \(\d+,\d+\) 5x5 PC/);
  const moved = await call('move_token', { token: 'Wen', x: 12, y: 20 });
  assert.equal(table.state.scenes.s1.tokens.tw.x, 12, moved);
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 's1', fine: false }).ok);
  assert.equal(table.state.activeScene, before);
  table.state.settings.aiRole = role;
});

test('set_surface: refused while the rule is off; places, sets off and clears; look_at_table lists the surfaces', async () => {
  const role = table.state.settings.aiRole;
  table.state.settings.aiRole = 'full';
  assert.match(await call('set_surface', { kind: 'grease', cells: ['3,3'] }), /switched off/);
  assert.doesNotMatch(await call('look_at_table'), /Surfaces/);
  table.act(DM, { type: 'settings', patch: { surfaces: true } });
  const put = await call('set_surface', { kind: 'grease', cells: ['3,3-5,3'], around: { x: 8, y: 5, radius_ft: 5 } });
  assert.match(put, /grease 8 squares in \(3,3\)-\(9,6\)/, put);
  const lit = await call('set_surface', { element: 'fire', cells: ['3,3'] });
  assert.match(lit, /fire 3 squares/, lit);
  assert.match(await call('look_at_table'), /Surfaces on the ground \(set_surface\): fire 3 squares.*grease 5 squares/);
  await call('set_surface', { clear: true });
  assert.match(await call('look_at_table'), /none on the ground/);
  table.act(DM, { type: 'settings', patch: { surfaces: false } });
  table.state.settings.aiRole = role;
});

test('talk end:true and farewell options; the news says when a conversation is over', async () => {
  // the one answering must be a PC: a line to an NPC (the speaker itself) left a window nobody could answer
  assert.match(await call('talk', { npc: 'Kobold', line: 'Rest, or go?', to: 'kob', options: [{ text: 'Rest.' }] }), /^Refused: to = the PC who answers, not Kobold \(PCs: .*Wen \(wen\)/);
  assert.equal(table.state.talk ?? null, null);
  const since = sinceOf(await call('wait_for_events'));
  assert.match(await call('talk', { npc: 'Grik', line: 'Anything else?', to: 'wen', options: [{ text: 'More.' }, { text: 'Goodbye.', end: true }] }), /"options":2/);
  assert.equal(table.state.talk?.options[1].end, true);
  table.act(DM, { type: 'talkReply', char: 'wen', choice: 1 });
  const news = await call('wait_for_events', { since, timeout_s: 1 });
  assert.match(news, /The conversation with Grik is over \(a farewell was picked: Wen said goodbye\); the window is closed\. A closing say on the map is fine; don't reopen it\./);
  assert.match(await call('talk', { npc: 'Grik', line: 'Off with you.', end: true }), /"ended":true/);
  assert.match(await call('look_at_table'), /Talk: Grik said "Off with you\."[^\n]*its last line \(the window closes by itself\)/);
  await call('talk_end');
});
