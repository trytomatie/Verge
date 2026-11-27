// Rogue, PHB levels 13-20: Blindsense, Slippery Mind, Elusive, Stroke of Luck, Sneak Attack to 10d6; Thief (Use Magic
// Device, Thief's Reflexes), Assassin (Impostor, Death Strike), Arcane Trickster (Versatile Trickster, Spell Thief),
// and a full 1 -> 20 level-up through the table for each archetype.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { CLASSES } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { defOf } from '../../shared/items.ts';
import { attuneBlock } from '../../shared/magic.ts';
import { statsOf } from '../../shared/spells.ts';
import type { Ability, GameState } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { saveRoll } from '../../server/rules/core.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight, heroSheet } from './helper.ts';

type Ev = { type: string; label?: string; expr?: string; dice?: number[]; total?: number };
const kobAttacks = (t: ReturnType<typeof fight>) => t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['th'] });
const attackRolls = (t: ReturnType<typeof fight>, who: RegExp) => (t.events as Ev[]).filter(e => e.type === 'roll' && who.test(e.label || '') && / -> /.test(e.label || ''));
const logText = (s: GameState) => s.log.map(e => e.text).join('\n');
const save = (s: GameState, id: string, ab: Ability) => saveRoll({ state: s, actor: DM, rng: () => 10, emit: () => {}, log: () => ({}) as never } as unknown as Ctx, s.characters[id], ab);
const NEW = ['blindsense', 'slippery-mind', 'elusive', 'stroke-of-luck', 'use-magic-device', 'thiefs-reflexes', 'impostor', 'death-strike', 'versatile-trickster', 'spell-thief'];

test('rogue 13-20: features by level, texts in both languages, Sneak Attack 10d6 at 19', () => {
  const r = CLASSES.rogue;
  const all = [...r.features, ...r.subclasses.flatMap(s => s.features)];
  assert.deepEqual(NEW.map(id => all.find(f => f.id === id)?.level), [14, 15, 18, 20, 13, 17, 13, 17, 13, 17]);
  for (const id of NEW) assert.ok(r.en[`hb.${id}`] && r.de[`hb.${id}`] && r.en[`hb.${id}.text`] && r.de[`hb.${id}.text`], id);
  assert.deepEqual(Object.keys(r.en).sort(), Object.keys(r.de).sort());
  const sneak = (L: number) => hotbarOf(fight('rogue', L, { noFight: true }).table.state, 'hero').entries.find(e => e.id === 'feat:sneak-attack')!.text!;
  assert.match(sneak(18), /\+9d6/);
  assert.match(sneak(19), /\+10d6/);
  assert.match(sneak(20), /\+10d6/);
});

test('rogue 1 -> 20 through grantLevel + levelUp, for every archetype', () => {
  for (const sub of CLASSES.rogue.subclasses.map(s => s.id)) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('rogue') });
    assert.ok(r.ok, String(r.error));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = () => table.state.characters[id];
    while (c().sheet.level < 20) {
      const inp = autoLevel(c().sheet, c().sheet.level === 2 ? { subclass: sub } : {});
      const up = table.act(P1, { type: 'levelUp', char: id, input: inp });
      assert.ok(up.ok, `${sub} -> ${c().sheet.level + 1}: ${up.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 20);
    assert.equal(statsOf(c()).prof, 6);
    for (const f of ['Blindsense', 'Slippery Mind', 'Elusive', 'Stroke of Luck']) assert.ok(sh.features.includes(f), `${sub}: ${f}`);
    const own = { thief: ['Use Magic Device', "Thief's Reflexes"], assassin: ['Impostor', 'Death Strike'], 'arcane-trickster': ['Versatile Trickster', 'Spell Thief'] }[sub]!;
    for (const f of own) assert.ok(sh.features.includes(f), `${sub}: ${f}`);
    assert.ok(sh.hp.max > 100 && sh.hp.cur === sh.hp.max);
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    assert.ok(bar.includes('feat:stroke-of-luck'));
    if (sub === 'arcane-trickster') {
      const at = CLASSES.rogue.subclasses.find(s => s.id === sub)!.spellcasting!;
      assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 1]);
      assert.equal(sh.spells.length, at.cantrips(20) + at.known!(20));
      assert.ok(bar.includes('feat:versatile-trickster'));
    }
  }
});

test('Slippery Mind (15): proficiency on WIS saves', () => {
  const t = fight('rogue', 15, { noFight: true });
  assert.equal(save(t.table.state, 'hero', 'wis'), 10 + 5);
  const u = fight('rogue', 14, { noFight: true });
  assert.equal(save(u.table.state, 'hero', 'wis'), 10);
});

test('Elusive (18): attacks against the rogue never have advantage; disadvantage still counts', () => {
  const roll = (L: number, conds: string[]) => {
    const t = fight('rogue', L);
    t.hero().conditions.push(...conds);
    t.q.push(15, 15, 3);
    kobAttacks(t);
    return attackRolls(t, /^Dagger/).at(-1)!.dice!.length;
  };
  assert.equal(roll(17, ['blinded']), 2); // blinded target: advantage
  assert.equal(roll(18, ['blinded']), 1);
  assert.equal(roll(18, ['blinded', 'invisible']), 2); // invisible rogue: the kobold still has disadvantage
  assert.equal(roll(18, ['blinded', 'stunned']), 2); // incapacitated: Elusive is off
});

test('Stroke of Luck (20): the AI turns a miss into a hit by itself; a player readies it first; once per short rest', () => {
  const t = fight('rogue', 20, { mut: s => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 }) });
  const hp = () => t.ch(t.foe.char).sheet.hp.cur;
  t.q.push(2); // 2 + 9 = 11 against AC 12: a miss
  t.use('w:0', [t.foe.token]);
  assert.ok(hp() < 300);
  assert.match(logText(t.table.state), /Stroke of Luck/);
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  const before = hp();
  t.q.push(2);
  t.use('w:0', [t.foe.token]);
  assert.equal(hp(), before); // used up
  const p = fight('rogue', 20, { mut: s => void ((s.players.p1.online = true), (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 })) });
  const php = () => p.ch(p.foe.char).sheet.hp.cur;
  p.q.push(2);
  p.use('w:0', [p.foe.token]);
  assert.equal(php(), 300); // not readied: the miss stays
  assert.ok(p.use('feat:stroke-of-luck').ok);
  assert.ok(p.hero().conditions.includes('luck-ready'));
  p.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  p.q.push(2);
  p.use('w:0', [p.foe.token]);
  assert.ok(php() < 300);
  assert.ok(!p.hero().conditions.includes('luck-ready'));
  // a readied check counts as a 20
  const c = fight('rogue', 20, { subclass: 'thief', mut: s => void (s.players.p1.online = true) });
  c.use('feat:stroke-of-luck');
  c.q.push(3);
  assert.equal((c.use('feat:fast-hands-sleight').data as { sleightOfHand: number }).sleightOfHand, 20 + 3);
});

test('Death Strike (Assassin 17): a hit on a surprised creature that fails its CON save takes double damage', () => {
  const t = fight('rogue', 17, { subclass: 'assassin', mut: s => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 }) });
  t.ch(t.foe.char).conditions.push('surprised');
  t.q.push(15, 15); // advantage (Assassinate); the damage dice and the save roll the middle (save 10 - 1 < DC 17)
  t.use('w:0', [t.foe.token]);
  const dmg = (t.events as Ev[]).filter(e => e.type === 'roll' && /damage$/.test(e.label || '')).at(-1)!.total!;
  assert.equal(300 - t.ch(t.foe.char).sheet.hp.cur, 2 * dmg);
  assert.match(logText(t.table.state), /Death Strike/);
  const u = fight('rogue', 16, { subclass: 'assassin', mut: s => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 }) });
  u.ch(u.foe.char).conditions.push('surprised');
  u.q.push(15, 15);
  u.use('w:0', [u.foe.token]);
  const d2 = (u.events as Ev[]).filter(e => e.type === 'roll' && /damage$/.test(e.label || '')).at(-1)!.total!;
  assert.equal(300 - u.ch(u.foe.char).sheet.hp.cur, d2);
});

test('Versatile Trickster (AT 13): the mage hand next to a creature gives advantage against it this turn', () => {
  const t = fight('rogue', 13, { subclass: 'arcane-trickster', spells: ['Mage Hand'] });
  assert.ok(t.use('feat:versatile-trickster', [t.foe.token]).ok);
  t.q.push(15, 15);
  t.use('w:0', [t.foe.token]);
  assert.equal(attackRolls(t, /^Shortsword/).at(-1)!.dice!.length, 2);
  const u = fight('rogue', 13, { subclass: 'arcane-trickster' });
  assert.ok(u.use('feat:versatile-trickster', [u.foe.token]).error); // no Mage Hand cantrip
});

test("Thief's Reflexes (17): a second turn in round 1 at initiative - 10, gone from round 2", () => {
  const t = fight('rogue', 17, { subclass: 'thief' });
  const order = () => t.table.state.combat!.order.map(o => o.tokenId);
  assert.deepEqual(order().filter(x => x === 'th').length, 2);
  const second = t.table.state.combat!.order.filter(o => o.tokenId === 'th')[1];
  assert.equal(second.init, t.table.state.combat!.order[0].init - 10);
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.table.state.combat!.order[t.table.state.combat!.turn].tokenId, 'th'); // its second turn comes next (13 beats Zib and the kobold)
  for (let i = 0; i < 3; i++) t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.table.state.combat!.round, 2);
  assert.equal(order().filter(x => x === 'th').length, 1);
  assert.equal(fight('rogue', 16, { subclass: 'thief' }).table.state.combat!.order.filter(o => o.tokenId === 'th').length, 1);
});

test('Use Magic Device (Thief 13): attune to class-bound items', () => {
  const staff = defOf('Staff of the magi')!;
  assert.ok(staff);
  assert.equal(attuneBlock(heroSheet('rogue', 12, { subclass: 'thief' }), staff), 'err.attuneClass');
  assert.equal(attuneBlock(heroSheet('rogue', 13, { subclass: 'thief' }), staff), undefined);
  assert.equal(attuneBlock(heroSheet('rogue', 13, { subclass: 'assassin' }), staff), 'err.attuneClass');
});
