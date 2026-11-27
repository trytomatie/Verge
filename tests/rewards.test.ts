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
  assert.equal(wen.levelUps, 2); // the level line, and 300 XP crosses the level 2 threshold
  assert.equal(wen.sheet.xp, 300);
  assert.equal(t.state.characters.zib.sheet.gold, 0);
  const rw = t.state.rewards![0];
  assert.deepEqual([rw.title, rw.text, rw.to, rw.party, rw.choose], ['Quest complete', 'The Elder bows.', ['wen'], undefined, undefined]);
  const texts = t.state.log.map(e => e.text);
  assert.ok(texts.includes('Reward for Wen: Quest complete'), texts.join(' | '));
  assert.ok(texts.includes('Wen gains 300 XP (300 in all)'));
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

test('reward drafts: create, edit, give (asks who when open), delete; DM only, nothing granted until given', () => {
  const t = setup();
  assert.equal(t.act(P1, { type: 'rewardDraft', title: 'x' }).ok, false);
  const id = (t.act(DM, { type: 'rewardDraft', title: 'Chest', text: 'Dusty.' }).data as { id: string }).id; // no lines yet is fine
  assert.deepEqual(t.state.rewardDrafts, [{ id, title: 'Chest', text: 'Dusty.', lines: [] }]);
  assert.match(t.act(DM, { type: 'rewardDraft', title: 'x', to: ['kob'] }).error!, /No such PC/);
  assert.match(t.act(DM, { type: 'rewardDraft', id: 'nope', title: 'x' }).error!, /No such draft/);
  assert.match(t.act(DM, { type: 'rewardDraft', title: 'x', lines: [{ kind: 'gold', n: 1 }], choose: 1 }).error!, /fewer than the 1/);
  // edit: replaces the draft in place
  assert.ok(t.act(DM, { type: 'rewardDraft', id, title: 'The chest', lines: [{ kind: 'item', name: 'Shield', n: 1 }, { kind: 'gold', n: 20 }, { kind: 'spell', name: 'misty step', per: 1 }] }).ok);
  const d = t.state.rewardDrafts![0];
  assert.deepEqual([d.title, d.text, d.lines.length, d.lines[2]], ['The chest', undefined, 3, { kind: 'spell', name: 'Misty Step', per: 1 }]);
  assert.equal(t.state.characters.wen.sheet.gold, 0);
  assert.equal(t.state.rewards, undefined);
  // give: the draft leaves "for" open, so it needs `to`
  assert.match(t.act(DM, { type: 'rewardDraftGive', id }).error!, /who the reward is for/);
  assert.equal(t.act(P1, { type: 'rewardDraftGive', id, to: ['wen'] }).ok, false);
  assert.ok(t.act(DM, { type: 'rewardDraftGive', id, to: ['wen'] }).ok);
  const wen = t.state.characters.wen.sheet;
  assert.deepEqual([wen.gold, wen.inventory.some(l => /^Shield/.test(l)), wen.granted?.find(g => g.key === 'mistystep' || /misty/i.test(g.key))?.per], [20, true, 1]);
  assert.equal(t.state.rewards![0].title, 'The chest');
  assert.deepEqual(t.state.rewardDrafts, []); // given: gone
  // a draft for the party is given as is; delete
  const p = (t.act(DM, { type: 'rewardDraft', title: 'Loot', to: 'party', lines: [{ kind: 'gold', n: 5 }] }).data as { id: string }).id;
  const q = (t.act(DM, { type: 'rewardDraft', title: 'Spare', lines: [{ kind: 'gold', n: 5 }] }).data as { id: string }).id;
  assert.ok(t.act(DM, { type: 'rewardDraftGive', id: p }).ok);
  assert.deepEqual([wen.gold, t.state.characters.zib.sheet.gold, t.state.rewards![1].party], [25, 5, true]);
  assert.equal(t.act(P1, { type: 'rewardDraftRemove', id: q }).ok, false);
  assert.ok(t.act(DM, { type: 'rewardDraftRemove', id: q }).ok);
  assert.deepEqual(t.state.rewardDrafts, []);
});

test('reward drafts: players never see them', () => {
  const t = setup();
  t.act(DM, { type: 'rewardDraft', title: 'Secret hoard', to: ['wen'], lines: [{ kind: 'item', name: 'Flame Tongue Longsword', n: 1 }] });
  for (const who of [P1, P2]) {
    const v = viewFor(t.state, who);
    assert.equal(v.rewardDrafts, undefined);
    assert.ok(!JSON.stringify(v).includes('Secret hoard'));
  }
  assert.equal(viewFor(t.state, DM).rewardDrafts!.length, 1);
});

/* ------------------------------------------------------------------ MCP over real HTTP */

const hub = createHub();
const mt = setup();
mt.act(DM, { type: 'settings', patch: { aiRole: 'full', aiGrants: true } }); // these test the reward tool: the AI may give players' PCs things (server/aigrants.ts; tests/aigrants.test.ts has the queue)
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

test('MCP reward_draft: create, list, give (to needed when open), delete; strict arguments', async () => {
  assert.match(await call('reward_draft', { action: 'create', loot: ['a'] }), /Unknown argument loot for reward_draft/);
  assert.match(await call('reward_draft', { action: 'list' }), /No prepared rewards/);
  const out = await call('reward_draft', { action: 'create', title: 'Dragon hoard', items: ['Shield'], gold: 100, choose: 1 });
  const id = /Prepared reward (rd\w+)/.exec(out)?.[1];
  assert.ok(id, out);
  assert.equal(viewFor(mt.state, P1).rewardDrafts, undefined);
  const id2 = /Prepared reward (rd\w+)/.exec(await call('reward_draft', { action: 'create', title: 'For Wen', to: ['Wen'], gold: 3 }))![1];
  const list = await call('reward_draft', { action: 'list' });
  assert.match(list, new RegExp(`${id} "Dragon hoard" for decide when giving, choose 1: Shield, 100 gp`));
  assert.match(list, new RegExp(`${id2} "For Wen" for Wen: 3 gp`));
  assert.match(await call('reward_draft', { action: 'give' }), /needs id/);
  assert.match(await call('reward_draft', { action: 'give', id }), /^Refused: .*who the reward is for/);
  const given = await call('reward_draft', { action: 'give', id, to: ['party'] });
  assert.match(given, /Choice reward rw\w+: 1\. Shield, 2\. 100 gp/);
  assert.equal(mt.state.rewards!.at(-1)!.party, true);
  assert.match(await call('reward_draft', { action: 'delete', id: id2 }), /ok/);
  assert.deepEqual(mt.state.rewardDrafts, []);
});
