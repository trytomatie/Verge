// Reward popups (server/rewards.ts, server/reward-mcp.ts): validation, granting through the existing actions,
// choice rewards taken by their player, what each player sees, and the MCP tool over real HTTP.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

function setup() {
  const s = makeState();
  s.players.p2 = { id: 'p2', name: 'Ana' };
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.zib.player = 'p2';
  s.players.p2.charId = 'zib';
  return createTable(s);
}
const inv = (t: ReturnType<typeof setup>, id: string) => t.state.characters[id].sheet.inventory;

test('reward: DM only, lines validated, nothing granted on a refusal', () => {
  const t = setup();
  assert.equal(t.act(P1, { type: 'reward', lines: [{ kind: 'gold', n: 5 }] }).ok, false);
  assert.match(t.act(DM, { type: 'reward', lines: [] }).error!, /at least one line/);
  assert.match(t.act(DM, { type: 'reward', lines: [{ kind: 'potion', name: 'x' }] }).error!, /Unknown reward kind/);
  assert.match(t.act(DM, { type: 'reward', lines: [{ kind: 'spell', name: 'Fireballz' }] }).error!, /No such spell/);
  assert.match(t.act(DM, { type: 'reward', lines: [{ kind: 'gold', n: -3 }] }).error!, /Bad amount/);
  assert.match(t.act(DM, { type: 'reward', lines: [{ kind: 'gold', n: 5 }], to: ['kob'] }).error!, /No such PC/);
  assert.match(t.act(DM, { type: 'reward', lines: [{ kind: 'gold', n: 5 }, { kind: 'text', name: 'Thanks' }], choose: 1 }).error!, /fewer than the 1 pickable/);
  assert.equal(t.state.characters.wen.sheet.gold, 0);
  assert.equal(t.state.rewards, undefined);
});

test('reward: granted at once to every PC in `to` through the item, gold and level actions; one log line', () => {
  const t = setup();
  t.state.characters.wen.sheet.classId = 'rogue';
  const r = t.act(DM, { type: 'reward', title: 'Quest complete', text: 'The Elder bows.', to: ['wen'], lines: [
    { kind: 'item', name: 'Potion of Healing', n: 2 }, { kind: 'gold', n: 50 }, { kind: 'xp', n: 300 }, { kind: 'level', n: 1 }, { kind: 'text', name: "The Elder's gratitude" },
  ] });
  assert.ok(r.ok, String(r.error));
  const wen = t.state.characters.wen;
  assert.ok(inv(t, 'wen').includes('Potion of healing (2)'), inv(t, 'wen').join());
  assert.equal(wen.sheet.gold, 50);
  assert.equal(wen.levelUps, 1);
  assert.equal(t.state.characters.zib.sheet.gold, 0);
  const rw = t.state.rewards![0];
  assert.deepEqual([rw.title, rw.text, rw.to, rw.party, rw.choose], ['Quest complete', 'The Elder bows.', ['wen'], undefined, undefined]);
  const texts = t.state.log.map(e => e.text);
  assert.ok(texts.includes('Reward for Wen: Quest complete'), texts.join(' | '));
  assert.ok(texts.includes('Wen gains 300 XP'));
  // the party: everyone, each gets the gold
  assert.ok(t.act(DM, { type: 'reward', title: 'Loot', lines: [{ kind: 'gold', n: 10 }] }).ok);
  assert.deepEqual([wen.sheet.gold, t.state.characters.zib.sheet.gold], [60, 10]);
  assert.equal(t.state.rewards![1].party, true);
});

test('reward: a spell line goes through grantSpell', () => {
  const t = setup();
  assert.ok(t.act(DM, { type: 'reward', title: 'Wen learns Misty Step', to: ['wen'], lines: [{ kind: 'spell', name: 'misty step' }] }).ok);
  assert.ok(t.state.characters.wen.sheet.spells.includes('Misty Step'));
});

test('reward choice: each PC picks n, granted on take; only its player (or the DM side), once', () => {
  const t = setup();
  const id = (t.act(DM, { type: 'reward', title: 'Pick one', choose: 1, lines: [{ kind: 'item', name: 'Longsword' }, { kind: 'item', name: 'Shortbow' }, { kind: 'gold', n: 25 }] }).data as { id: string }).id;
  assert.deepEqual([inv(t, 'wen'), inv(t, 'zib')], [[], []]); // nothing yet
  assert.equal(t.act(P1, { type: 'rewardTake', id, char: 'zib', picks: [0] }).errorKey, 'err.notYourChar');
  assert.equal(t.act(P1, { type: 'rewardTake', id, char: 'wen', picks: [0, 1] }).errorKey, 'err.rw.pick');
  assert.equal(t.act(P1, { type: 'rewardTake', id, char: 'wen', picks: [7] }).errorKey, 'err.rw.pick');
  assert.ok(t.act(P1, { type: 'rewardTake', id, char: 'wen', picks: [1] }).ok);
  assert.ok(inv(t, 'wen').some(l => /Shortbow/.test(l)));
  assert.equal(t.act(P1, { type: 'rewardTake', id, char: 'wen', picks: [0] }).errorKey, 'err.rw.taken');
  assert.ok(t.act(DM, { type: 'rewardTake', id, char: 'zib', picks: [2] }).ok); // the DM picks for an absent player
  assert.equal(t.state.characters.zib.sheet.gold, 25);
  assert.deepEqual(t.state.rewards![0].taken, { wen: [1], zib: [2] });
  assert.ok(t.state.log.some(e => e.text === 'Wen makes a choice: Pick one'));
});

test('reward view: players see only rewards for the party or their own PCs, without the others', () => {
  const t = setup();
  t.act(DM, { type: 'reward', title: 'For Wen', to: ['wen'], lines: [{ kind: 'item', name: 'Flame Tongue Longsword' }] });
  t.act(DM, { type: 'reward', title: 'For Zib', to: ['zib'], choose: 1, lines: [{ kind: 'gold', n: 5 }, { kind: 'xp', n: 50 }] });
  t.act(DM, { type: 'reward', title: 'For all', choose: 1, lines: [{ kind: 'gold', n: 5 }, { kind: 'xp', n: 50 }] });
  const id = t.state.rewards![2].id;
  t.act(P2, { type: 'rewardTake', id, char: 'zib', picks: [0] });
  const v1 = viewFor(t.state, P1), v2 = viewFor(t.state, P2);
  assert.deepEqual(v1.rewards!.map(r => r.title), ['For Wen', 'For all']);
  assert.deepEqual(v2.rewards!.map(r => r.title), ['For Zib', 'For all']);
  assert.ok(!JSON.stringify(v2.rewards).includes('Flame Tongue'));
  const all1 = v1.rewards![1];
  assert.deepEqual([all1.to, all1.taken], [['wen'], {}]); // not Zib or Zib's pick
  assert.deepEqual(v2.rewards![1].taken, { zib: [0] });
  assert.equal(viewFor(t.state, DM).rewards!.length, 3);
  assert.equal(viewFor(t.state, { role: 'player', id: 'nobody' }).rewards!.length, 1); // a spectator sees party rewards only
  assert.equal(t.act(P1, { type: 'rewardRemove', id }).ok, false);
  assert.ok(t.act(DM, { type: 'rewardRemove', id }).ok);
  assert.equal(viewFor(t.state, P1).rewards!.length, 1);
});

/* ------------------------------------------------------------------ MCP over real HTTP */

const hub = createHub();
const mt = setup();
mt.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
const mcp = createMcp({ table: mt, hub, auth: { checkMcp: x => x === 'tok' } });
const server = http.createServer((req, res) => void mcp(req, res));
let client: Client;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
}
before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('MCP reward: strict arguments, PC names, items with counts, gold; refusals', async () => {
  assert.match(await call('reward', { title: 'x', loot: ['a'] }), /Unknown argument loot for reward\. Valid arguments: .*\bitems\b/);
  assert.match(await call('reward', { title: 'x', to: ['Nobody'], gold: 5 }), /^Refused/);
  assert.match(await call('reward', { title: 'x', to: ['Kobold'], gold: 5 }), /^Refused/);
  const out = await call('reward', { title: 'You found', text: 'In the chest...', to: ['Wen'], items: ['Potion of Healing x2', 'Rope, hempen (50 feet)'], gold: 12, lines: ['A strange key'] });
  assert.match(out, /Reward for Wen: You found/);
  const wen = mt.state.characters.wen.sheet;
  assert.equal(wen.gold, 12);
  assert.ok(wen.inventory.some(l => /potion of healing/i.test(l)));
  const rw = mt.state.rewards!.at(-1)!;
  assert.deepEqual(rw.lines.map(l => [l.kind, l.name, l.n]), [['item', 'Potion of Healing', 2], ['item', 'Rope, hempen (50 feet)', 1], ['gold', undefined, 12], ['text', 'A strange key', undefined]]);
  assert.deepEqual(viewFor(mt.state, P2).rewards!.map(r => r.id).includes(rw.id), false);
});

test('MCP reward: a choice for the party, the AI takes the pick for a PC it plays', async () => {
  const out = await call('reward', { title: "The Elder's chest", choose: 1, items: ['Longsword', 'Shield'], xp: 100 });
  const m = /Choice reward (rw\w+): 1\. Longsword, 2\. Shield, 3\. 100 XP/.exec(out);
  assert.ok(m, out);
  assert.match(await call('reward', { take: m[1], pc: 'Zib', pick: ['Greataxe'] }), /not one of: 1\. Longsword/);
  assert.match(await call('reward', { take: m[1], pc: 'Zib', pick: ['shield'] }), /Zib makes a choice/);
  assert.ok(mt.state.characters.zib.sheet.inventory.some(l => /Shield/.test(l)));
  assert.match(await call('reward', { take: m[1], pc: 'Zib', pick: ['2'] }), /already been made/);
  assert.match(await call('reward', { remove: m[1] }), /ok/);
  assert.equal(mt.state.rewards!.some(r => r.id === m[1]), false);
});
