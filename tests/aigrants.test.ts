// The AI's grants to players' PCs wait for the human DM (server/aigrants.ts; pentest H4): gold, items, levels,
// spells, rewards and HP raises the AI gives a PC a human plays become an 'aiGrant' queue item the DM allows or
// turns down; with the DM's setting on they go through; the DM's own grants, the AI's grants to PCs it plays and
// damage are untouched; the AI never makes level-up choices for a connected human's PC.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { aiGrantCheck } from '../server/aigrants.ts';
import { tr } from '../shared/i18n/index.ts';
import { parseMsg } from '../shared/i18n/index.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const, AI = { role: 'ai' } as const;
function setup() {
  const s = makeState();
  s.settings.aiRole = 'full';
  s.players.p1.online = true;
  s.characters.wen.player = 'p1'; // Chris plays Wen; Zib is unclaimed (the AI plays it)
  s.players.p1.charId = 'wen';
  return createTable(s, { rng: () => 1 });
}
const held = (t: ReturnType<typeof setup>) => t.state.queue.filter(q => q.kind === 'aiGrant');

test('aigrants: gold, items, levels, spells, rewards and HP raises for a human\'s PC wait in the queue; the DM allows or declines', () => {
  const t = setup(), wen = () => t.state.characters.wen;
  const before = { gold: wen().sheet.gold, inv: wen().sheet.inventory.length, hp: wen().sheet.hp.cur };
  wen().sheet.hp.cur = 3;
  const calls: [string, Record<string, unknown>][] = [
    ['giveGold', { to: 'wen', amount: 500 }],
    ['grantItem', { char: 'wen', item: 'Bag of Holding' }],
    ['giveItem', { to: 'wen', item: 'Potion of Healing', qty: 2 }],
    ['grantLevel', { char: 'wen', n: 3 }],
    ['grantSpell', { char: 'wen', spell: 'fireball' }],
    ['setHp', { char: 'wen', hp: 9 }],
    ['setHp', { char: 'wen', delta: 4 }],
    ['setHp', { char: 'wen', temp: 5 }],
    ['reward', { title: 'Stash', lines: [{ kind: 'gold', n: 100 }], to: ['wen'] }],
    ['reward', { title: 'For all', lines: [{ kind: 'xp', n: 300 }] }], // the party: Wen is in it
  ];
  for (const [type, a] of calls) {
    const r = t.act(AI, { type, ...a } as any);
    assert.ok(r.ok, `${type}: ${r.error}`);
    assert.match(JSON.stringify(r.data), /Sent to the human DM for approval/, type);
  }
  assert.equal(wen().sheet.gold, before.gold, 'no gold yet');
  assert.equal(wen().sheet.inventory.length, before.inv, 'no items yet');
  assert.equal(wen().sheet.hp.cur, 3, 'no healing yet');
  assert.equal(wen().levelUps ?? 0, 0);
  assert.equal(held(t).length, calls.length);
  assert.ok(t.act(AI, { type: 'giveGold', to: 'wen', amount: 500 }).ok);
  assert.equal(held(t).length, calls.length, 'the same grant asked again waits once');
  // what the DM screen shows, in both languages
  const first = held(t)[0], m = parseMsg((first.data as { msg: string }).msg)!;
  assert.equal(tr('en', m.key, m.params), '500 gp for Wen');
  assert.equal(tr('de', m.key, m.params), '500 GM f\u00fcr Wen');
  assert.equal(first.text, '500 gp for Wen');
  // the AI can neither dismiss nor decide its own grant
  assert.equal(t.act(AI, { type: 'queueDone', id: first.id }).ok, false);
  assert.equal(t.act(AI, { type: 'aiGrantDecide', id: first.id, ok: true }).ok, false);
  assert.equal(t.act({ role: 'player', id: 'p1' }, { type: 'aiGrantDecide', id: first.id, ok: true }).ok, false);
  // the DM allows the gold, turns down the bag
  assert.ok(t.act(DM, { type: 'aiGrantDecide', id: first.id, ok: true }).ok);
  assert.equal(wen().sheet.gold, before.gold + 500);
  assert.ok(t.act(DM, { type: 'aiGrantDecide', id: held(t)[0].id, ok: false }).ok);
  assert.ok(!wen().sheet.inventory.some(i => /bag of holding/i.test(JSON.stringify(i))));
  assert.equal(held(t).length, calls.length - 2);
});

test('aigrants: the DM\'s setting lets the AI give at once; the DM\'s own grants, PCs the AI plays and damage never wait', () => {
  const t = setup(), wen = () => t.state.characters.wen, zib = () => t.state.characters.zib;
  const gold = wen().sheet.gold;
  assert.ok(t.act(DM, { type: 'giveGold', to: 'wen', amount: 10 }).ok);
  assert.equal(wen().sheet.gold, gold + 10, 'the DM gives at once');
  assert.ok(t.act(AI, { type: 'giveGold', to: 'zib', amount: 7 }).ok);
  assert.equal(held(t).length, 0, 'Zib has no human player: the AI\'s to give');
  assert.ok(t.act(AI, { type: 'setHp', char: 'wen', delta: -2 }).ok);
  assert.equal(held(t).length, 0, 'damage is not a grant');
  assert.ok(t.act(AI, { type: 'reward', title: 'Note', lines: [{ kind: 'text', name: 'A map' }], to: ['wen'] }).ok);
  assert.equal(held(t).length, 0, 'a text-only reward gives nothing');
  t.state.characters.zib.player = undefined;
  assert.equal(aiGrantCheck(t.state, { type: 'grantLevel', char: 'zib' } as any), undefined);
  t.act(DM, { type: 'settings', patch: { aiGrants: true } });
  assert.ok(t.act(AI, { type: 'giveGold', to: 'wen', amount: 5 }).ok);
  assert.equal(wen().sheet.gold, gold + 15, 'allowed by the DM: at once');
  assert.equal(held(t).length, 0);
  assert.ok(zib());
  assert.equal(t.act(AI, { type: 'settings', patch: { aiGrants: false } }).ok, false, 'only the DM changes the setting');
});

test('aigrants: the AI makes no level-up choices for a connected human\'s PC; offline it waits for the DM', () => {
  const t = setup();
  const r = t.act(AI, { type: 'levelUp', char: 'wen', input: {} } as any);
  assert.equal(r.ok, false);
  assert.match(r.error!, /Wen's player Chris is connected: they make their own level-up choices/);
  t.act(DM, { type: 'settings', patch: { aiGrants: true } });
  assert.equal(t.act(AI, { type: 'levelUp', char: 'wen', input: {} } as any).ok, false, 'the setting does not change that');
  t.act(DM, { type: 'settings', patch: { aiGrants: false } });
  t.state.players.p1.online = false;
  const off = t.act(AI, { type: 'levelUp', char: 'wen', input: {} } as any);
  assert.ok(off.ok && held(t).length === 1, 'offline: the DM decides');
});
