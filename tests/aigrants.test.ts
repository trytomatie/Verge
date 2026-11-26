// The AI's grants to players' PCs wait for the human DM (server/aigrants.ts; pentest H4): gold, items, levels,
// spells, rewards and HP raises the AI gives a PC a human plays become an 'aiGrant' queue item the DM allows or
// turns down; with the DM's setting on they go through; the DM's own grants, the AI's grants to PCs it plays and
// damage are untouched; the AI never makes level-up choices for a connected human's PC.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { aiGrantCheck, grantDeciders } from '../server/aigrants.ts';
import { viewFor } from '../server/view.ts';
import { tr } from '../shared/i18n/index.ts';
import { parseMsg } from '../shared/i18n/index.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const, AI = { role: 'ai' } as const;
function setup(aiRole: 'full' | 'codm' = 'full') {
  const s = makeState();
  s.settings.aiRole = aiRole;
  s.players.p1.online = true;
  s.characters.wen.player = 'p1'; // Chris plays Wen; Zib is unclaimed (the AI plays it)
  s.players.p1.charId = 'wen';
  return createTable(s, { rng: () => 1 });
}
const held = (t: ReturnType<typeof setup>) => t.state.queue.filter(q => q.kind === 'aiGrant');

test('aigrants: gold, items, levels, spells, rewards and HP raises for a human\'s PC wait in the queue; the DM allows or declines', () => {
  const t = setup('codm'), wen = () => t.state.characters.wen; // a human DM at the table (full mode: tests below)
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
  const waits = calls.length - 1; // the second heal for Wen replaced the first (temporary HP waits on its own)
  assert.equal(held(t).length, waits);
  assert.ok(t.act(AI, { type: 'giveGold', to: 'wen', amount: 500 }).ok);
  assert.equal(held(t).length, waits, 'the same grant asked again waits once');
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
  assert.equal(held(t).length, waits - 2);
  assert.ok(!t.state.log.some(e => e.key === 'aigrant.allowedBy' || e.key === 'aigrant.declinedBy'), 'with a human DM: no log line, as before');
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

// Full AI DM mode: no human DM watches the queue, so the players decide (grantDeciders): someone other than the
// one getting it while such a human is online, else the ones getting it; never AI seats; the DM still can.
function party(aiRole: 'full' | 'codm' = 'full') {
  const t = setup(aiRole);
  t.state.players.p2 = { id: 'p2', name: 'Ana', online: true, charId: 'zib' };
  t.state.characters.zib.player = 'p2';
  t.state.players.p3 = { id: 'p3', name: 'Seat', online: true, seat: true };
  return t;
}
const P1 = { role: 'player', id: 'p1' } as const, P2 = { role: 'player', id: 'p2' } as const, P3 = { role: 'player', id: 'p3' } as const;

test('aigrants full mode: another human player decides, not the one getting it, never a seat; first answer wins', () => {
  const t = party(), wen = () => t.state.characters.wen;
  const gold = wen().sheet.gold;
  const r = t.act(AI, { type: 'giveGold', to: 'wen', amount: 50 });
  assert.match(JSON.stringify(r.data), /Sent to the players for approval: 50 gp for Wen.*wait for a player's OK/);
  const q = held(t)[0];
  assert.deepEqual(grantDeciders(t.state, q), ['p2']);
  assert.equal(t.act(P1, { type: 'aiGrantDecide', id: q.id, ok: true }).ok, false, 'Chris gets it: not his call while Ana is here');
  assert.equal(t.act(P3, { type: 'aiGrantDecide', id: q.id, ok: true }).ok, false, 'an AI seat never decides');
  assert.equal(wen().sheet.gold, gold);
  assert.ok(t.act(P2, { type: 'aiGrantDecide', id: q.id, ok: true }).ok);
  assert.equal(wen().sheet.gold, gold + 50);
  assert.equal(held(t).length, 0);
  assert.equal(t.act(P2, { type: 'aiGrantDecide', id: q.id, ok: false }).ok, false, 'already decided');
  const line = t.state.log.at(-1)!;
  assert.equal(line.key, 'aigrant.allowedBy');
  assert.equal(line.text, 'Ana allowed: 50 gp for Wen');
  assert.equal(tr('de', line.key!, line.params), 'Ana hat erlaubt: 50 GM für Wen');
  // turned down: nothing given, the log says who
  t.act(AI, { type: 'grantItem', char: 'wen', item: 'Bag of Holding' });
  assert.ok(t.act(P2, { type: 'aiGrantDecide', id: held(t)[0].id, ok: false }).ok);
  assert.ok(!wen().sheet.inventory.some(i => /bag of holding/i.test(JSON.stringify(i))));
  assert.equal(t.state.log.at(-1)!.text, 'Ana turned down: Bag of Holding x1 for Wen');
  // the human DM still decides in full mode
  t.act(AI, { type: 'giveGold', to: 'wen', amount: 7 });
  assert.ok(t.act(DM, { type: 'aiGrantDecide', id: held(t)[0].id, ok: true }).ok);
  assert.equal(wen().sheet.gold, gold + 57);
});

test('aigrants full mode: alone (or everyone gets it) the ones getting it decide; nobody else online leaves it waiting', () => {
  const t = party(), wen = () => t.state.characters.wen;
  t.state.players.p2.online = false;
  t.act(AI, { type: 'giveGold', to: 'wen', amount: 5 });
  assert.deepEqual(grantDeciders(t.state, held(t)[0]), ['p1'], 'solo: Chris decides');
  assert.ok(t.act(P1, { type: 'aiGrantDecide', id: held(t)[0].id, ok: true }).ok);
  // a party reward goes to both: with both online, either may decide
  t.state.players.p2.online = true;
  t.act(AI, { type: 'reward', title: 'Hoard', lines: [{ kind: 'gold', n: 10 }] });
  assert.deepEqual(grantDeciders(t.state, held(t)[0]).sort(), ['p1', 'p2']);
  assert.ok(t.act(P1, { type: 'aiGrantDecide', id: held(t)[0].id, ok: true }).ok);
  // a seat online doesn't count as someone else; nobody human online: only the DM
  t.state.players.p1.online = false;
  t.state.players.p2.online = false;
  t.act(AI, { type: 'giveGold', to: 'wen', amount: 3 });
  assert.deepEqual(grantDeciders(t.state, held(t)[0]), []);
  assert.ok(wen());
});

test('aigrants: other modes keep the DM queue; players see only the grant cards they may decide', () => {
  const c = party('codm');
  c.act(AI, { type: 'giveGold', to: 'wen', amount: 9 });
  assert.equal(c.act(P2, { type: 'aiGrantDecide', id: held(c)[0].id, ok: true }).ok, false, 'co-DM mode: the DM decides');
  assert.equal(viewFor(c.state, { role: 'player', id: 'p2' }).queue.length, 0);
  assert.match(JSON.stringify(c.act(AI, { type: 'giveGold', to: 'wen', amount: 1 }).data), /Sent to the human DM/);

  const t = party();
  t.state.queue.push({ id: 'qg', kind: 'creative', text: 'Chris: I swing from the chandelier', from: 'p1', data: { char: 'wen' } });
  t.state.queue.push({ id: 'qj', kind: 'join', text: 'Mallory' });
  t.act(AI, { type: 'giveGold', to: 'wen', amount: 9 }); // waited in the queue already: same items, shown by mode
  const g = held(t)[0];
  const ana = viewFor(t.state, { role: 'player', id: 'p2' }).queue;
  assert.deepEqual(ana.map(q => q.id), [g.id], 'Ana sees the grant and nothing else');
  assert.equal((ana[0].data as { action?: unknown }).action, undefined, 'only the card\'s words, not the held action');
  assert.ok((ana[0].data as { msg?: string }).msg);
  const chris = viewFor(t.state, { role: 'player', id: 'p1' }).queue;
  assert.deepEqual(chris.map(q => q.id), ['qg'], 'Chris: his own gambit, not the grant for himself');
  assert.equal(viewFor(t.state, { role: 'player', id: 'p3' }).queue.length, 0, 'the seat sees none');
  // players can't decide or clear other queue items, nor pass a bad id
  assert.equal(t.act(P2, { type: 'aiGrantDecide', id: 'qj', ok: true }).ok, false);
  assert.equal(t.act(P2, { type: 'queueDone', id: 'qj' }).ok, false);
  assert.equal(t.act(P2, { type: 'aiGrantDecide', id: { $ne: 1 }, ok: true } as any).ok, false);
  assert.equal(t.act(P2, { type: 'aiGrantDecide', id: 'nope', ok: true }).ok, false);
  assert.equal(t.state.queue.length, 3);
});

test('aigrants: a later heal for a PC replaces the waiting one; deciding one clears the older stacked heals', () => {
  const t = party(), wen = () => t.state.characters.wen;
  wen().sheet.hp = { cur: 5, max: 31, temp: 0 };
  t.state.characters.zib.sheet.hp.cur = 2;
  for (const hp of [8, 10, 12, 15]) t.act(AI, { type: 'setHp', char: 'wen', hp });
  t.act(AI, { type: 'setHp', char: 'zib', hp: 999 }); // another PC's heal waits on its own
  const wens = held(t).filter(q => (q.data as { action: { char: string } }).action.char === 'wen');
  assert.equal(wens.length, 1);
  assert.match(wens[0].text, /5 to 15\//);
  // five heals that stacked up before (an old save): one answer settles them all
  t.state.queue = t.state.queue.filter(q => q !== wens[0]);
  for (const [i, hp] of [9, 11, 13, 14, 15].entries()) t.state.queue.push({ id: `old${i}`, kind: 'aiGrant', text: `heal ${hp}`, data: { action: { type: 'setHp', char: 'wen', hp }, msg: `heal ${hp}` } });
  assert.ok(t.act(P2, { type: 'aiGrantDecide', id: 'old4', ok: true }).ok);
  assert.equal(wen().sheet.hp.cur, 15);
  assert.deepEqual(held(t).map(q => (q.data as { action: { char: string } }).action.char), ['zib']);
});
