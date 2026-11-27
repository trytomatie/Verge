// Ranger, PHB levels 13-20: Vanish, the third Favored Enemy, Feral Senses, Foe Slayer; Hunter (Superior Hunter's
// Defense), Beast Master (Share Spells); Tasha's Favored Foe (picked instead of Favored Enemy); and a 1 -> 20
// level-up through the table for each archetype and with Favored Foe.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { CLASSES } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

type Ev = { type: string; label?: string; expr?: string; dice?: number[]; total?: number };
const err = (r: unknown) => (r as { error?: string }).error;
const ok = (r: unknown) => assert.equal(err(r), undefined, String(err(r)));
const dmgRolls = (t: ReturnType<typeof fight>) => (t.events as Ev[]).filter(e => e.type === 'roll' && / damage$/.test(e.label || ''));
const attackRolls = (t: ReturnType<typeof fight>) => (t.events as Ev[]).filter(e => e.type === 'roll' && / -> /.test(e.label || ''));
const logText = (s: GameState) => s.log.map(e => e.text).join('\n');
const tough = (s: GameState) => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 });
const FOE = { 'favored-enemy': 'favored-foe' };
const NEW = ['favored-foe', 'vanish', 'favored-enemy-3', 'feral-senses', 'foe-slayer', 'superior-hunters-defense', 'superior-uncanny-dodge', 'share-spells'];

test('ranger 13-20: features by level, texts in both languages, Favored Foe as a Favored Enemy option', () => {
  const r = CLASSES.ranger;
  const all = [...r.features, ...r.subclasses.flatMap(s => s.features)];
  assert.deepEqual(NEW.map(id => all.find(f => f.id === id)?.level), [1, 14, 14, 18, 20, 15, 15, 15]);
  for (const id of NEW) assert.ok(r.en[`hb.${id}`] && r.de[`hb.${id}`] && r.en[`hb.${id}.text`] && r.de[`hb.${id}.text`], id);
  assert.deepEqual(Object.keys(r.en).sort(), Object.keys(r.de).sort());
  assert.ok(r.features.find(f => f.id === 'favored-enemy')!.choices!.options.includes('favored-foe'));
  assert.deepEqual(statsOf(fight('ranger', 17, { noFight: true }).hero()).slotsMax, [4, 3, 3, 3, 1]);
});

test('ranger 1 -> 20 through levelUp: Hunter, Beast Master, and a Favored Foe ranger', () => {
  for (const [sub, foe] of [['hunter', false], ['beast-master', false], ['hunter', true]] as const) {
    const table = createTable(makeState(), { rng: () => 4 });
    const input = starterBuild('ranger');
    if (foe) input.choices = { ...input.choices, ...FOE };
    const r = table.act(DM, { type: 'createCharacter', input });
    ok(r);
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }));
    const c = () => table.state.characters[id];
    while (c().sheet.level < 20) {
      const inp = autoLevel(c().sheet, c().sheet.level === 2 ? { subclass: sub } : {});
      const up = table.act(P1, { type: 'levelUp', char: id, input: inp });
      assert.equal(err(up), undefined, `${sub} -> ${c().sheet.level + 1}: ${err(up)}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 20);
    assert.equal(sh.subclass, sub);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 2]);
    assert.equal(sh.spells.length, 11);
    for (const f of ['Vanish', 'Feral Senses', 'Foe Slayer']) assert.ok(sh.features.includes(f), `${sub}: ${f}`);
    assert.ok(sh.features.includes(sub === 'hunter' ? sh.features.find(f => f.startsWith("Superior Hunter's Defense: "))! : 'Share Spells'), sub);
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    assert.ok(bar.includes('feat:vanish'));
    assert.equal(bar.includes('feat:favored-foe'), foe);
    assert.equal(sh.features.some(f => f.startsWith('Favored Enemy (3rd)')), !foe, 'no more favored enemies with Favored Foe');
    assert.equal(sh.features.some(f => f.startsWith('Favored Enemy (2nd)')), !foe);
    if (foe) assert.equal(hotbarOf(table.state, id).entries.find(e => e.id === 'feat:favored-foe')!.uses!.max, 6);
  }
});

test('Favored Foe: readied, the next hit marks the creature (concentration) and adds 1d4; once per turn; uses = proficiency bonus', () => {
  const t = fight('ranger', 5, { choices: FOE, mut: s => void ((s.players.p1.online = true), tough(s)) });
  const bar = () => hotbarOf(t.table.state, 'hero').entries.find(e => e.id === 'feat:favored-foe')!;
  assert.deepEqual(bar().uses, { left: 3, max: 3 });
  t.q.push(15);
  ok(t.use('w:0', [t.foe.token])); // not readied: a player's plain hit marks nothing
  assert.equal(dmgRolls(t).at(-1)!.expr, '1d6+3');
  ok(t.use('feat:favored-foe'));
  t.q.push(15);
  ok(t.use('w:0', [t.foe.token])); // Extra Attack: the second attack marks
  assert.equal(dmgRolls(t).at(-1)!.expr, '1d6+3+1d4');
  assert.ok(t.hero().conditions.includes(`mark:favored foe:${t.foe.token}`));
  assert.ok(t.hero().conditions.includes('concentrating'));
  assert.deepEqual(bar().uses, { left: 2, max: 3 });
  for (let i = 0; i < 3; i++) t.table.act(DM, { type: 'nextTurn' });
  t.q.push(15);
  ok(t.use('w:0', [t.foe.token]));
  assert.equal(dmgRolls(t).at(-1)!.expr, '1d6+3+1d4'); // first hit this turn
  t.q.push(15);
  ok(t.use('w:0', [t.foe.token]));
  assert.equal(dmgRolls(t).at(-1)!.expr, '1d6+3'); // not twice a turn
  assert.deepEqual(bar().uses, { left: 2, max: 3 });
  // the die grows: 1d6 at 6, 1d8 at 14; the AI's rangers mark by themselves
  for (const [L, die] of [[6, '1d6'], [14, '1d8']] as const) {
    const u = fight('ranger', L, { choices: FOE, mut: tough });
    u.q.push(15);
    u.use('w:0', [u.foe.token]);
    assert.equal(dmgRolls(u).at(-1)!.expr, `1d6+3+${die}`);
  }
  // without the pick there is no Favored Foe
  assert.ok(!hotbarOf(fight('ranger', 5, { choices: { 'favored-enemy': 'undead' }, noFight: true }).table.state, 'hero').entries.some(e => e.id === 'feat:favored-foe'));
});

test('Foe Slayer (20): + WIS once a turn against a favored enemy, to the roll when it turns a miss into a hit, else damage', () => {
  const o = { abilities: { wis: 16 }, choices: { 'favored-enemy': 'humanoids' }, mut: tough };
  const t = fight('ranger', 20, o);
  t.q.push(15);
  t.use('w:0', [t.foe.token]);
  assert.equal(dmgRolls(t).at(-1)!.expr, '1d6+3+3');
  t.q.push(15);
  t.use('w:0', [t.foe.token]);
  assert.equal(dmgRolls(t).at(-1)!.expr, '1d6+3'); // once a turn
  const m = fight('ranger', 20, o);
  m.q.push(2); // 2 + 9 = 11 misses AC 12; + 3 hits
  m.use('w:0', [m.foe.token]);
  assert.equal(attackRolls(m).at(-1)!.total, 14);
  assert.equal(dmgRolls(m).at(-1)!.expr, '1d6+3'); // spent on the roll
  assert.match(logText(m.table.state), /Foe Slayer/);
  // not a favored enemy: nothing; with the Favored Foe mark instead: it counts
  const n = fight('ranger', 20, { ...o, choices: { 'favored-enemy': 'undead' } });
  n.q.push(15);
  n.use('w:0', [n.foe.token]);
  assert.equal(dmgRolls(n).at(-1)!.expr, '1d6+3');
  const f = fight('ranger', 20, { ...o, choices: FOE });
  f.q.push(15);
  f.use('w:0', [f.foe.token]);
  assert.equal(dmgRolls(f).at(-1)!.expr, '1d6+3+1d8+3');
});

test('Feral Senses (18): no disadvantage attacking a creature the ranger cannot see', () => {
  const dice = (L: number) => {
    const t = fight('ranger', L, { mut: tough });
    t.ch(t.foe.char).conditions.push('invisible');
    t.q.push(15, 15);
    t.use('w:0', [t.foe.token]);
    return attackRolls(t).at(-1)!.dice!.length;
  };
  assert.equal(dice(17), 2);
  assert.equal(dice(18), 1);
});

test('Vanish (14): Hide as a bonus action', () => {
  const t = fight('ranger', 14, { mut: s => void (s.scenes.s1.light = 'dim') }); // hiding needs dim light or cover now (bactions)
  const e = hotbarOf(t.table.state, 'hero').entries.find(x => x.id === 'feat:vanish')!;
  assert.equal(e.cost, 'bonus');
  ok(t.use('feat:vanish'));
  assert.equal(t.table.state.combat!.economy.hero.bonus, false);
  assert.ok(t.table.state.combat!.economy.hero.action);
});

test("Superior Hunter's Defense (15): Evasion, Uncanny Dodge and Stand Against the Tide", () => {
  const hunter = (pick: string, mut?: (s: GameState) => void, noFight = false) => fight('ranger', 15, { subclass: 'hunter', choices: { 'superior-hunters-defense': pick }, mut, noFight });
  // Uncanny Dodge: the AI halves a hit
  const u = hunter('uncanny-dodge');
  const max = u.hero().sheet.hp.max;
  u.q.push(15, 4); // dagger 1d4+2 = 6
  u.table.act(DM, { type: 'use', char: u.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(u.hero().sheet.hp.cur, max - 3);
  assert.ok(hotbarOf(u.table.state, 'hero').entries.some(e => e.id === 'feat:superior-uncanny-dodge'));
  // Evasion: a DEX save for half takes nothing on a success
  const zib = (s: GameState) => void Object.assign(s.characters.zib.sheet, { cls: 'Wizard 1', classId: 'wizard', level: 1, spells: ['Burning Hands'] });
  const e = hunter('evasion', zib, true);
  e.q.push(3, 3, 3, 20);
  ok(e.table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [1, 0] }));
  assert.equal(e.hero().sheet.hp.cur, e.hero().sheet.hp.max);
  // Stand Against the Tide: a missed melee attack goes on to another foe next to the attacker
  const s = hunter('stand-against-the-tide', tough);
  const k2 = s.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string; char: string };
  s.q.push(1, 15); // the kobold rolls a 1 at the hunter, then 15 at the other kobold
  s.table.act(DM, { type: 'use', char: s.foe.char, action: 'w:0', targets: ['th'] });
  assert.match(logText(s.table.state), /Stand Against the Tide/);
  assert.ok(s.ch(k2.char).sheet.hp.cur < 300);
  assert.equal(s.table.state.combat!.economy.hero.reaction, false);
  // Evasion picked: no tide
  const n = hunter('evasion', tough);
  n.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 });
  n.q.push(1);
  n.table.act(DM, { type: 'use', char: n.foe.char, action: 'w:0', targets: ['th'] });
  assert.doesNotMatch(logText(n.table.state), /Stand Against the Tide/);
});
