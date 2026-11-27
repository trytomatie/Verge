// Barbarian levels 1-3: Rage, Unarmored Defense, Reckless Attack, Danger Sense, Berserker (Frenzy),
// Totem Warrior (Spirit Seeker, Totem Spirit: bear / eagle / wolf). Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barbarian } from '../../shared/classes/barbarian.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, speedOf } from '../../shared/spells.ts';
import type { Character } from '../../shared/types.ts';
import * as barb from '../../server/rules/classes/barbarian.ts';
import * as bact from '../../server/rules/bactions.ts';
import type { RollInfo } from '../../server/rules/classes.ts';
import { DM, P1, fight } from './helper.ts';

/** The order hero, Zib, kobold (the helper's dice give the kobold the second turn). */
const zibBeforeFoe = (f: ReturnType<typeof fight>) => f.table.act(DM, { type: 'setInitiative', order: [{ token: 'th', init: 20 }, { token: 'tz', init: 10 }, { token: f.foe.token, init: 5 }] });
const lastRoll = (f: ReturnType<typeof fight>) => [...f.table.state.log].reverse().find(e => e.kind === 'roll')!.text;
const logText = (f: ReturnType<typeof fight>) => f.table.state.log.map(e => e.text).join('\n');
/** The hero's turn ends, Zib's and the kobold's pass, the hero's next turn starts. */
const round = (f: ReturnType<typeof fight>) => {
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
};
/** Advantage the roll hook gives a save or check (+1, 0, -1). */
function rollAdv(c: Character, kind: 'save' | 'check', ability: RollInfo['ability']) {
  let n = 0;
  const ctx = { log() {}, emit() {}, state: {} } as unknown as RollInfo['ctx'];
  barb.roll({ ctx, c, kind, key: ability, ability, adv: d => void (n += d), bonus: '' });
  return n;
}
/** Exhaustion's advantage on a save or check (server/rules/bactions.ts, for every creature). */
function tiredAdv(c: Character, kind: 'save' | 'check', ability: RollInfo['ability']) {
  let n = 0;
  bact.roll({ ctx: {} as RollInfo['ctx'], c, kind, key: ability, ability, adv: d => void (n += d), bonus: '' });
  return n;
}
const dmg = (c: Character, amount: number, type?: string) => barb.damaged({ ctx: {} as never, c, amount, type });

test('barbarian data: features, uses, costs, choices and texts in both languages', () => {
  const all = [...barbarian.features, ...barbarian.subclasses.flatMap(s => s.features)];
  for (const f of all) {
    for (const d of [barbarian.en, barbarian.de]) {
      assert.ok(d[`hb.${f.id}`], `name of ${f.id}`);
      assert.ok(d[`hb.${f.id}.text`], `text of ${f.id}`);
    }
  }
  const byId = Object.fromEntries(all.map(f => [f.id, f]));
  assert.deepEqual([1, 2, 3, 6].map(L => byId.rage.max!(L, {} as Character)), [2, 2, 3, 4]);
  assert.deepEqual(['rage', 'reckless-attack', 'frenzy', 'frenzy-attack', 'eagle-dash', 'ritual-beast-sense'].map(id => byId[id].cost), ['bonus', 'free', 'free', 'bonus', 'bonus', 'action']);
  assert.equal(byId.rage.rest, 'long');
  assert.deepEqual(byId['totem-spirit'].choices, { count: 1, options: ['bear', 'eagle', 'wolf'], key: 'totem' });
  for (const o of ['bear', 'eagle', 'wolf']) assert.ok(barbarian.en[`totem.${o}`] && barbarian.de[`totem.${o}`]);
  assert.equal(barbarian.subclassLevel, 3);
  // the bar: level 1 has Rage only, level 2 adds Reckless Attack, the paths add theirs
  const ids = (L: number, o = {}) => hotbarOf(fight('barbarian', L, { noFight: true, ...o }).table.state, 'hero').entries.filter(e => e.id.startsWith('feat:')).map(e => e.id);
  assert.deepEqual(ids(1), ['feat:rage']);
  assert.deepEqual(ids(2), ['feat:rage', 'feat:reckless-attack']);
  assert.deepEqual(ids(3, { subclass: 'berserker' }), ['feat:rage', 'feat:reckless-attack', 'feat:frenzy', 'feat:frenzy-attack']);
  assert.deepEqual(ids(3, { subclass: 'totem-warrior' }), ['feat:rage', 'feat:reckless-attack', 'feat:ritual-beast-sense', 'feat:ritual-speak-animals', 'feat:eagle-dash']);
});

test('barbarian: Rage adds damage, halves weapon damage, gives STR advantage, uses run out', () => {
  const f = fight('barbarian', 1);
  assert.equal(rollAdv(f.hero(), 'save', 'str'), 0);
  assert.equal(f.use('feat:rage').error, undefined);
  assert.ok(f.hero().conditions.includes('raging'));
  assert.equal(f.hero().resources?.rage, 1);
  assert.equal(f.table.state.combat!.economy.hero.bonus, false); // a bonus action
  f.q.push(10, 4);
  assert.equal((f.use('w:0', [f.foe.token]).data as { damage: number }).damage, 4 + 3 + 2);
  assert.match(lastRoll(f), /rage/);
  assert.equal(dmg(f.hero(), 9, 'slashing'), 4);
  assert.equal(dmg(f.hero(), 9), 4); // untyped weapon damage
  assert.equal(dmg(f.hero(), 9, 'fire'), 9);
  assert.equal(rollAdv(f.hero(), 'save', 'str'), 1);
  assert.equal(rollAdv(f.hero(), 'check', 'str'), 1); // Athletics too (ability str)
  assert.equal(rollAdv(f.hero(), 'save', 'con'), 0);
  // a ranged or finesse-with-DEX attack gets no rage damage
  const g = fight('barbarian', 1, { abilities: { str: 10, dex: 16 }, attacks: [{ name: 'Rapier', bonus: 5, damage: '1d8+3 piercing' }] });
  g.use('feat:rage');
  g.q.push(10, 4);
  assert.equal((g.use('w:0', [g.foe.token]).data as { damage: number }).damage, 7);
  // two rages at level 1; using it again while raging ends it (no use spent)
  round(f);
  f.use('feat:rage');
  assert.equal(f.hero().conditions.includes('raging'), false);
  assert.match(logText(f), /rage ends/);
  round(f);
  assert.equal(f.use('feat:rage').error, undefined); // the second rage (it fades: no attack)
  round(f);
  assert.equal(f.use('feat:rage').error, 'None left (rest to get it back)');
});

test('barbarian: Rage is refused in heavy armor and ends concentration', () => {
  const f = fight('barbarian', 1, { mut: s => void (s.characters.hero.sheet.inventory = ['Chain mail']) });
  assert.equal(f.use('feat:rage').errorKey, 'err.rageHeavy');
  const g = fight('barbarian', 1, { mut: s => void (s.characters.hero.conditions = ['concentrating']) });
  g.hero().effects = [{ id: 'e1', spell: 'bless', slot: 1, left: 10, targets: [], conc: true }];
  g.use('feat:rage');
  assert.equal(g.hero().conditions.includes('concentrating'), false);
});

test('barbarian: Rage ends early without an attack or damage, after a minute, or when knocked out', () => {
  // no attack this turn: the rage fades as the turn ends
  const f = fight('barbarian', 1);
  f.use('feat:rage');
  f.table.act(P1, { type: 'nextTurn' });
  assert.equal(f.hero().conditions.includes('raging'), false);
  assert.match(logText(f), /rage fades/);
  // attacked a foe: it lasts; taking damage keeps it too
  const g = fight('barbarian', 1, { mut: s => Object.assign(s.scenes.s1.tokens.tz, { x: 8, y: 7 }) });
  zibBeforeFoe(g);
  g.use('feat:rage');
  g.use('w:0', [g.foe.token]);
  g.table.act(P1, { type: 'nextTurn' });
  assert.ok(g.hero().conditions.includes('raging'));
  g.table.act(DM, { type: 'nextTurn' });
  g.q.push(15, 4); // the kobold hits the hero: 6 piercing, halved
  g.table.act(DM, { type: 'monsterTurn', token: g.foe.token, next: true });
  assert.equal(g.hero().sheet.hp.cur, g.hero().sheet.hp.max - 3);
  g.table.act(P1, { type: 'nextTurn' }); // no attack this turn, but hurt since the last one
  assert.ok(g.hero().conditions.includes('raging'));
  // a minute = 10 rounds: the last round runs out at the start of the hero's turn
  g.hero().resources!._rageLeft = 1;
  g.table.act(DM, { type: 'nextTurn' });
  g.table.act(DM, { type: 'nextTurn' });
  assert.equal(g.hero().conditions.includes('raging'), false);
  // knocked out
  const k = fight('barbarian', 1);
  k.use('feat:rage');
  k.use('w:0', [k.foe.token]);
  k.table.act(P1, { type: 'nextTurn' });
  k.table.act(DM, { type: 'setHp', char: 'hero', hp: 0 });
  k.table.act(DM, { type: 'nextTurn' });
  k.table.act(DM, { type: 'nextTurn' });
  assert.equal(k.hero().conditions.includes('raging'), false);
});

test('barbarian: Unarmored Defense is 10 + DEX + CON (+ shield) without armor', () => {
  const f = fight('barbarian', 1, { noFight: true, abilities: { dex: 14, con: 16 } });
  assert.equal(acOf(f.hero()), 15);
  f.hero().sheet.inventory = ['Shield'];
  assert.equal(acOf(f.hero()), 17);
  f.hero().sheet.inventory = ['Scale mail', 'Shield'];
  assert.equal(acOf(f.hero()), f.hero().sheet.ac); // armor: the sheet's AC stands
  f.hero().sheet.inventory = [];
  f.hero().sheet.ac = 18; // a better AC on the sheet is kept
  assert.equal(acOf(f.hero()), 18);
});

test('barbarian: Reckless Attack gives advantage both ways, only before the first attack, until the next turn', () => {
  const f = fight('barbarian', 2);
  f.q.push(10, 10, 4);
  f.use('feat:reckless-attack');
  f.use('w:0', [f.foe.token]);
  assert.match(lastRoll(f), /advantage.*reckless/);
  assert.equal(f.table.state.combat!.economy.hero.bonus, true); // free
  // too late after an attack this turn
  const g = fight('barbarian', 2);
  g.use('w:0', [g.foe.token]);
  assert.equal(g.use('feat:reckless-attack').errorKey, 'err.recklessLate');
  // foes get advantage against the hero until the hero's next turn
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.q.push(3, 3, 1);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.match(lastRoll(f), /reckless target/);
  f.table.act(DM, { type: 'nextTurn' });
  assert.equal(f.hero().conditions.includes('reckless'), false);
  // DEX finesse attacks don't count
  const h = fight('barbarian', 2, { abilities: { str: 10, dex: 16 }, attacks: [{ name: 'Rapier', bonus: 5, damage: '1d8+3 piercing' }] });
  h.use('feat:reckless-attack');
  h.use('w:0', [h.foe.token]);
  assert.doesNotMatch(lastRoll(h), /advantage/);
});

test('barbarian: Danger Sense gives advantage on DEX saves unless blinded, deafened or incapacitated', () => {
  assert.equal(rollAdv(fight('barbarian', 1).hero(), 'save', 'dex'), 0);
  const f = fight('barbarian', 2);
  assert.equal(rollAdv(f.hero(), 'save', 'dex'), 1);
  assert.equal(rollAdv(f.hero(), 'check', 'dex'), 0);
  f.hero().conditions.push('blinded');
  assert.equal(rollAdv(f.hero(), 'save', 'dex'), 0);
});

test('berserker: Frenzy right after raging, a bonus attack on later turns, exhaustion when the rage ends', () => {
  const f = fight('barbarian', 3, { subclass: 'berserker' });
  assert.equal(f.use('feat:frenzy').errorKey, 'err.notRaging');
  f.use('feat:rage');
  assert.equal(f.use('feat:frenzy').error, undefined);
  assert.ok(f.hero().conditions.includes('frenzied'));
  f.use('w:0', [f.foe.token]);
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  assert.equal(f.use('feat:frenzy-attack', [f.foe.token]).errorKey, 'err.frenzyFirstTurn');
  round(f);
  const hp = f.ch(f.foe.char).sheet.hp.cur;
  f.q.push(10, 4);
  assert.equal(f.use('feat:frenzy-attack', [f.foe.token]).error, undefined);
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, hp - (4 + 3 + 2)); // a full weapon hit with rage damage
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  assert.equal(f.table.state.combat!.economy.hero.action, true);
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  f.use('feat:rage'); // ends the rage
  assert.deepEqual(f.hero().conditions.filter(x => x !== 'reckless'), ['exhaustion:1']);
  assert.equal(tiredAdv(f.hero(), 'check', 'wis'), -1); // exhaustion 1: disadvantage on checks
  assert.match(logText(f), /exhausted \(level 1\)/);
  // Frenzy only right after starting the rage
  round(f);
  f.use('feat:rage');
  f.use('w:0', [f.foe.token]);
  round(f);
  assert.equal(f.use('feat:frenzy').errorKey, 'err.frenzyNow');
  assert.equal(f.use('feat:frenzy-attack', [f.foe.token]).errorKey, 'err.notFrenzied');
  // a frenzy still going when the fight ends costs its exhaustion at the rest; a long rest takes one level
  const g = fight('barbarian', 3, { subclass: 'berserker' });
  g.use('feat:rage');
  g.use('feat:frenzy');
  g.table.act(DM, { type: 'endCombat' });
  g.table.act(DM, { type: 'rest', kind: 'short' });
  assert.deepEqual(g.hero().conditions, ['exhaustion:1']);
  g.hero().conditions = ['exhaustion:3'];
  assert.equal(speedOf(g.hero()), 15); // level 2+: half speed
  assert.equal(tiredAdv(g.hero(), 'save', 'con'), -1); // level 3+: disadvantage on saves
  g.table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual(g.hero().conditions, ['exhaustion:2']);
});

test('totem warrior: Spirit Seeker rituals out of combat only, logged for the DM', () => {
  const f = fight('barbarian', 3, { subclass: 'totem-warrior' });
  assert.equal(f.use('feat:ritual-beast-sense').errorKey, 'err.ritualFight');
  f.table.act(DM, { type: 'endCombat' });
  assert.equal(f.use('feat:ritual-speak-animals').error, undefined);
  assert.match(logText(f), /performs a ritual: Speak with Animals/);
});

test('totem warrior: Bear resists all but psychic, Eagle dashes as a bonus action, Wolf helps allies', () => {
  const bear = fight('barbarian', 3, { subclass: 'totem-warrior', choices: { 'totem-spirit': 'bear' } });
  bear.use('feat:rage');
  assert.deepEqual([dmg(bear.hero(), 10, 'fire'), dmg(bear.hero(), 10, 'necrotic'), dmg(bear.hero(), 10, 'psychic')], [5, 5, 10]);
  bear.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  assert.equal(bear.use('feat:eagle-dash').errorKey, 'err.needsEagle');

  const eagle = fight('barbarian', 3, { subclass: 'totem-warrior', choices: { 'totem-spirit': 'eagle' } });
  assert.equal(dmg(eagle.hero(), 10, 'slashing'), 10);
  assert.equal(eagle.use('feat:eagle-dash').errorKey, 'err.notRaging');
  eagle.use('feat:rage');
  eagle.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  assert.equal(eagle.use('feat:eagle-dash').error, undefined);
  assert.ok(eagle.hero().conditions.includes('dashing'));
  assert.equal(eagle.table.state.combat!.economy.hero.bonus, false);
  assert.equal(dmg(eagle.hero(), 10, 'fire'), 10); // only bear resists everything

  const wolf = fight('barbarian', 3, { subclass: 'totem-warrior', choices: { 'totem-spirit': 'wolf' }, mut: s => void (s.characters.zib.sheet.attacks = [{ name: 'Club', bonus: 4, damage: '1d4+2 bludgeoning' }]) });
  const zibHits = () => {
    wolf.q.push(10, 10, 2);
    wolf.table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [wolf.foe.token] });
    return lastRoll(wolf);
  };
  assert.doesNotMatch(zibHits(), /wolf totem/);
  wolf.use('feat:rage');
  assert.match(zibHits(), /advantage.*wolf totem/);
  wolf.q.push(10, 4);
  wolf.use('w:0', [wolf.foe.token]);
  assert.doesNotMatch(lastRoll(wolf), /wolf totem/); // friends only, not the barbarian
});
