// Fighter levels 4-12: Extra Attack (5, 11), Indomitable, Champion (Improved Critical, Remarkable Athlete, Additional
// Fighting Style), Battle Master (Know Your Enemy, more maneuvers, d10 dice), Eldritch Knight (War Magic, Eldritch
// Strike, slots to 2nd level), and a level 1-12 level-up of each archetype. Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KNOW_PAIRS, MANEUVERS, fighter, fighterAttacks, indomitableUses, maneuversOf, supDice, supDie } from '../../shared/classes/fighter.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { validateLevel } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, statsOf } from '../../shared/spells.ts';
import type { Attack, Character } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import * as F from '../../server/rules/classes/fighter.ts';
import type { RollInfo } from '../../server/rules/classes.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

type Fight = ReturnType<typeof fight>;
const logText = (f: Fight) => f.table.state.log.map(e => e.text).join('\n');
const next = (f: Fight, n = 1) => {
  for (let i = 0; i < n; i++) f.table.act(DM, { type: 'nextTurn' });
};
const rolls = (f: Fight, label: string) => f.events.filter(e => e.type === 'roll' && (e as { label: string }).label === label) as unknown as { expr: string; dice: number[]; total: number }[];
/** The bonus and advantage the fighter's roll hook gives a check / initiative / save. */
function rollMods(c: Character, kind: RollInfo['kind'], key: string, ability: RollInfo['ability']) {
  let adv = 0;
  const ctx = { log() {}, emit() {}, state: { characters: {} } } as unknown as RollInfo['ctx'];
  const x: RollInfo = { ctx, c, kind, key, ability, adv: d => void (adv += d), bonus: '' };
  F.roll(x);
  return { bonus: x.bonus, adv };
}

test('fighter 4-12 data: texts in both languages, feature levels, tables', () => {
  const all = [...fighter.features, ...fighter.subclasses.flatMap(s => s.features)];
  for (const f of all) for (const d of [fighter.en, fighter.de]) assert.ok(d[`hb.${f.id}`] && d[`hb.${f.id}.text`], f.id);
  for (const k of ['know.pair', 'log.knowEnemy', 'err.knowPick', 'log.indomitable', 'log.eldritchStrike', 'log.warMagic', 'err.warMagic']) assert.ok(fighter.en[k] && fighter.de[k], k);
  const at = (L: number) => all.filter(f => f.level === L).map(f => f.id);
  assert.deepEqual(at(5), ['extra-attack']);
  assert.deepEqual(at(9), ['indomitable']);
  assert.deepEqual(at(11), ['extra-attack-2']);
  assert.deepEqual(at(7), ['remarkable-athlete', 'know-your-enemy', 'maneuvers-7', 'war-magic']);
  assert.deepEqual(at(10), ['additional-fighting-style', 'improved-combat-superiority', 'maneuvers-10', 'eldritch-strike']);
  assert.deepEqual([4, 5, 10, 11, 12].map(fighterAttacks), [1, 2, 2, 3, 3]);
  assert.deepEqual([8, 9, 12, 13].map(indomitableUses), [0, 1, 1, 2]);
  assert.deepEqual([3, 7, 9, 10, 12].map(L => `${supDice(L)}${supDie(L)}`), ['4d8', '5d8', '5d8', '5d10', '5d10']);
  assert.equal(KNOW_PAIRS.length, 21);
  const ek = fighter.subclasses.find(s => s.id === 'eldritch-knight')!.spellcasting!;
  assert.deepEqual([ek.cantrips(9), ek.cantrips(10), ek.known!(7), ek.known!(12)], [2, 3, 5, 8]);
});

test('fighter: Extra Attack, two attacks at 5 and three at 11 for the one action', () => {
  for (const [L, n] of [[4, 1], [5, 2], [11, 3]]) {
    const f = fight('fighter', L);
    for (let i = 0; i < n; i++) assert.equal(f.use('w:0', [f.foe.token]).error, undefined, `level ${L} attack ${i + 1}`);
    assert.ok(f.use('w:0', [f.foe.token]).error, `level ${L}: no attack ${n + 1}`);
  }
});

test('fighter: Indomitable rerolls a failed save against a known DC by itself, once per long rest at 9', () => {
  const f = fight('fighter', 9);
  // Zib holds the hero with a WIS save DC 15 at the end of each of its turns
  const hold = () => (f.ch('zib').effects = [{ id: 'e1', spell: 'hold person', slot: 2, left: 10, targets: ['hero'], conds: ['paralyzed'], save: { ab: 'wis', dc: 15 } }]);
  hold();
  f.q.push(3, 18); // fails with 3, Indomitable rolls 18
  f.table.act(P1, { type: 'nextTurn' });
  assert.match(logText(f), /Indomitable: rerolls the WIS save/);
  assert.equal(f.hero().resources?.indomitable, 1);
  assert.equal(rolls(f, 'WIS save').length, 2);
  assert.match(logText(f), /WIS save 18 vs DC 15, saved/);
  // no use left: the second failure stays
  next(f, 2);
  hold();
  f.q.push(3);
  f.table.act(P1, { type: 'nextTurn' });
  assert.equal(rolls(f, 'WIS save').length, 3);
  assert.match(logText(f), /WIS save 3 vs DC 15, failed/);
  // a long rest brings it back
  f.ch('zib').effects = [];
  f.table.act(DM, { type: 'endCombat' });
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.ok(!f.hero().resources?.indomitable);
  // below 9: no reroll
  const g = fight('fighter', 8);
  g.ch('zib').effects = [{ id: 'e1', spell: 'hold person', slot: 2, left: 10, targets: ['hero'], conds: ['paralyzed'], save: { ab: 'wis', dc: 15 } }];
  g.q.push(3, 18);
  g.table.act(P1, { type: 'nextTurn' });
  assert.equal(rolls(g, 'WIS save').length, 1);
});

test('champion: Improved Critical crits on 19; Remarkable Athlete adds half proficiency to STR/DEX/CON checks', () => {
  const f = fight('fighter', 7, { subclass: 'champion' });
  f.q.push(19);
  assert.equal((f.use('w:0', [f.foe.token]).data as { crit: boolean }).crit, true);
  const h = f.hero(); // proficiency 3: +2
  assert.equal(rollMods(h, 'check', 'athletics', 'str').bonus, '+2');
  assert.equal(rollMods(h, 'check', 'stealth', 'dex').bonus, '+2');
  assert.equal(rollMods(h, 'check', 'con', 'con').bonus, '+2');
  assert.equal(rollMods(h, 'init', 'dex', 'dex').bonus, '+2');
  assert.equal(rollMods(h, 'check', 'perception', 'wis').bonus, '');
  assert.equal(rollMods(h, 'save', 'str', 'str').bonus, '');
  h.sheet.profs = { skills: ['athletics'], armor: [], weapons: [], tools: [] };
  assert.equal(rollMods(h, 'check', 'athletics', 'str').bonus, ''); // proficient already
  assert.equal(rollMods(fight('fighter', 6, { subclass: 'champion', noFight: true }).hero(), 'check', 'athletics', 'str').bonus, '');
});

test('champion: the Additional Fighting Style at 10 works next to the first one', () => {
  const bow: Attack[] = [{ name: 'Longbow', bonus: 7, damage: '1d8+3 piercing' }];
  const choices = { 'fighting-style': 'defense', 'additional-fighting-style': 'archery' };
  const f = fight('fighter', 10, { subclass: 'champion', choices, attacks: bow });
  f.use('w:0', [f.foe.token]);
  const g = fight('fighter', 9, { subclass: 'champion', choices, attacks: bow }); // the pick doesn't count before 10
  g.use('w:0', [g.foe.token]);
  const atk = (x: Fight) => (x.events.find(e => e.type === 'roll' && (e as { label: string }).label.includes('->')) as unknown as { expr: string }).expr;
  assert.match(atk(f), /\+2$/);
  assert.doesNotMatch(atk(g), /\+2$/);
  // Defense as the second style: +1 AC in armour
  const d = fight('fighter', 10, { subclass: 'champion', choices: { 'fighting-style': 'archery', 'additional-fighting-style': 'defense' }, noFight: true });
  const base = acOf(d.hero());
  d.hero().sheet.inventory = ['Chain mail'];
  assert.equal(acOf(d.hero()), base + 1);
});

test('battle master: Know Your Enemy compares two things out of a fight, as the DM would say it', () => {
  const f = fight('fighter', 7, { subclass: 'battle-master', choices: { 'combat-superiority': MANEUVERS.slice(0, 3) }, noFight: true });
  const e = hotbarOf(f.table.state, 'hero').entries.find(x => x.id === 'feat:know-your-enemy')!;
  assert.ok(e);
  assert.equal(f.use('feat:know-your-enemy', [f.foe.token], { item: 'str' }).errorKey, 'err.knowPick');
  assert.equal(f.use('feat:know-your-enemy', [f.foe.token], { item: 'str+str' }).errorKey, 'err.knowPick');
  const kob = f.ch(f.foe.char);
  const acRes = acOf(kob) === acOf(f.hero()) ? 'equal' : acOf(kob) > acOf(f.hero()) ? 'superior' : 'inferior';
  const r = f.use('feat:know-your-enemy', [f.foe.token], { item: 'str+ac' });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.data, { str: 'inferior', ac: acRes });
  const line = f.table.state.log.at(-1)!;
  assert.equal(line.kind, 'narr');
  assert.match(logText(f), new RegExp(`knows Kobold: Strength inferior to yours, Armor Class ${acRes} to yours`));
  assert.doesNotMatch(line.text, /\d/); // no numbers of the creature
  const g = fight('fighter', 7, { subclass: 'battle-master', choices: { 'combat-superiority': MANEUVERS.slice(0, 3) } });
  assert.equal(g.use('feat:know-your-enemy', [g.foe.token], { item: 'hp+levels' }).errorKey, 'err.knowFight');
});

test('battle master: maneuvers from 7 and 10 join the bar, dice turn d10 at 10, picks are not repeated', () => {
  const choices = { 'combat-superiority': ['parry', 'riposte', 'trip-attack'], 'maneuvers-7': ['rally', 'evasive-footwork'], 'maneuvers-10': ['feinting-attack', 'pushing-attack'] };
  const f = fight('fighter', 10, { subclass: 'battle-master', choices });
  assert.equal(maneuversOf(f.hero()).length, 7);
  const ids = hotbarOf(f.table.state, 'hero').entries.map(e => e.id);
  for (const m of ['rally', 'evasive-footwork', 'feinting-attack', 'pushing-attack']) assert.ok(ids.includes(`feat:${m}`), m);
  f.use('feat:evasive-footwork');
  assert.equal(rolls(f, 'Evasive Footwork')[0].expr, '1d10');
  assert.equal(statsOf(f.hero()).level, 10);
  // the level-up screen refuses a maneuver already known
  const sh = fight('fighter', 6, { subclass: 'battle-master', choices: { 'combat-superiority': ['parry', 'riposte', 'trip-attack'] }, noFight: true }).hero().sheet;
  const bad = validateLevel(sh, { hp: 'avg', choices: { 'maneuvers-7': ['parry', 'rally'] } });
  assert.ok(bad);
  assert.equal(validateLevel(sh, { hp: 'avg', choices: { 'maneuvers-7': ['rally', 'menacing-attack'] } }), null);
});

test('eldritch knight: War Magic gives a bonus-action weapon attack after a cantrip cast with the action', () => {
  const f = fight('fighter', 7, { subclass: 'eldritch-knight', spells: ['fire bolt'] });
  assert.equal(f.use('feat:war-magic', [f.foe.token]).errorKey, 'err.warMagic');
  f.q.push(15); // Fire Bolt hits
  assert.equal(f.use('spell:fire bolt', [f.foe.token]).error, undefined);
  const r = f.use('feat:war-magic', [f.foe.token]);
  assert.equal(r.error, undefined);
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  assert.match(logText(f), /War Magic/);
  assert.ok(f.use('feat:war-magic', [f.foe.token]).error); // once: the bonus action is gone
  // next turn the opening is gone
  f.table.act(P1, { type: 'nextTurn' });
  next(f, 2);
  assert.equal(f.use('feat:war-magic', [f.foe.token]).errorKey, 'err.warMagic');
  assert.ok(!hotbarOf(fight('fighter', 6, { subclass: 'eldritch-knight', noFight: true }).table.state, 'hero').entries.some(e => e.id === 'feat:war-magic'));
});

test('eldritch knight: Eldritch Strike gives disadvantage on the next save against the knight\'s spell', () => {
  const f = fight('fighter', 10, { subclass: 'eldritch-knight', spells: ['acid splash'] });
  f.q.push(15); // the longsword hits
  f.use('w:0', [f.foe.token]);
  const kob = () => f.ch(f.foe.char);
  assert.ok(kob().conditions.includes('eldritch-struck'));
  assert.match(logText(f), /Eldritch Strike/);
  f.use('feat:action-surge');
  f.q.push(1, 1, 15, 3); // acid splash damage 1 + 1, then the DEX save with disadvantage: 15 and 3
  f.use('spell:acid splash', [f.foe.token]);
  const sv = rolls(f, 'DEX save').at(-1)!;
  assert.equal(sv.dice.length, 2);
  assert.ok(sv.total < 15); // the lower die counts
  assert.match(logText(f), /failed/);
  assert.ok(!kob().conditions.includes('eldritch-struck')); // used up
  // unused, it lasts to the end of the knight's next turn
  const g = fight('fighter', 10, { subclass: 'eldritch-knight', spells: ['acid splash'] });
  g.q.push(15);
  g.use('w:0', [g.foe.token]);
  g.table.act(P1, { type: 'nextTurn' });
  next(g, 2);
  assert.ok(g.ch(g.foe.char).conditions.includes('eldritch-struck'));
  g.table.act(P1, { type: 'nextTurn' });
  assert.ok(!g.ch(g.foe.char).conditions.includes('eldritch-struck'));
  // not before 10
  const h = fight('fighter', 9, { subclass: 'eldritch-knight' });
  h.q.push(15);
  h.use('w:0', [h.foe.token]);
  assert.ok(!h.ch(h.foe.char).conditions.includes('eldritch-struck'));
});

for (const sub of ['champion', 'battle-master', 'eldritch-knight']) {
  test(`fighter (${sub}): levels 1 to 12 through the normal level-up`, () => {
    const table = createTable(makeState(), { rng: () => 4 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('fighter') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    for (let L = 2; L <= 12; L++) {
      const r = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet, L === 3 ? { subclass: sub } : {}) });
      assert.equal(r.error, undefined, `level ${L}: ${r.error}`);
      assert.equal(c().sheet.level, L);
    }
    const sh = c().sheet;
    assert.equal(sh.subclass, sub);
    for (const n of ['Extra Attack', 'Extra Attack (2)', 'Indomitable']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    assert.equal(F.attacks(c()), 3);
    if (sub === 'champion') {
      for (const n of ['Improved Critical', 'Remarkable Athlete', 'Additional Fighting Style']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
      assert.ok(sh.choices?.['additional-fighting-style']);
      assert.notEqual(sh.choices?.['additional-fighting-style'], sh.choices?.['fighting-style']);
    }
    if (sub === 'battle-master') {
      for (const n of ['Know Your Enemy', 'Improved Combat Superiority']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
      assert.equal(maneuversOf(c()).length, 7);
    }
    if (sub === 'eldritch-knight') {
      for (const n of ['War Magic', 'Eldritch Strike']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
      assert.deepEqual(statsOf(c()).slotsMax, [4, 3]);
    }
    assert.equal(sh.features.filter(x => x.startsWith('Ability Score Improvement')).length, 4); // 4, 6, 8, 12
  });
}
