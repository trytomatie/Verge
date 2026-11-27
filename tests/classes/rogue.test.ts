// Rogue, PHB levels 1-3: Expertise, Sneak Attack, Thieves' Cant, Cunning Action, Thief, Assassin, Arcane Trickster.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLASSES } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { SPELLS, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { migrate } from '../../server/store.ts';
import { toolsBonus } from '../../server/rules/classes/rogue.ts';
import { DM, fight } from './helper.ts';

const BOW = { name: 'Shortbow', bonus: 5, damage: '1d6+3 piercing', range: '80/320 ft' };
const lastRoll = (t: { state: GameState }) => [...t.state.log].reverse().find(e => e.kind === 'roll')!.text;
const dmgRoll = (events: { type: string; label?: string; expr?: string }[]) => events.filter(e => e.type === 'roll' && / damage$/.test(e.label || '')).at(-1)!;
/** Moves Zib (the ally standing next to the kobold) out of the way. */
const zibAway = (t: { state: GameState }) => Object.assign(t.state.scenes.s1.tokens.tz, { x: 8, y: 7 });

test('rogue: data (saves, profs, Expertise choice, AT spellcasting with schools)', () => {
  const r = CLASSES.rogue;
  assert.equal(r.hitDie, 8);
  assert.deepEqual(r.saves, ['dex', 'int']);
  assert.deepEqual(r.tools, ['thieves-tools']);
  assert.equal(r.skills.count, 4);
  const exp = r.features.find(f => f.id === 'expertise')!;
  assert.equal(exp.choices?.count, 2);
  assert.ok(exp.choices?.options.includes('thieves_tools') && exp.choices.options.includes('stealth'));
  assert.equal(exp.cost, undefined); // sheet only
  const at = r.subclasses.find(s => s.id === 'arcane-trickster')!.spellcasting!;
  assert.deepEqual([at.ability, at.kind, at.list], ['int', 'third', 'wizard']);
  assert.deepEqual([2, 3, 4, 10].map(at.cantrips), [0, 3, 3, 4]);
  assert.deepEqual([3, 4, 7, 8].map(at.known!), [3, 4, 5, 6]);
  assert.deepEqual([3, 7, 8, 14, 20].map(at.anySchool!), [1, 1, 2, 3, 4]);
  assert.deepEqual(at.schools, ['enc', 'ill']);
  assert.deepEqual(at.always, ['mage hand']);
  assert.ok(at.always.every(k => SPELLS[k]?.lvl === 0));
  assert.ok(Object.values(SPELLS).some(s => s.school === 'enc') && Object.values(SPELLS).some(s => s.school === 'ill'));
  // every feature has a name and a description in both languages
  for (const f of [...r.features, ...r.subclasses.flatMap(s => s.features)]) {
    assert.ok(r.en[`hb.${f.id}`] && r.de[`hb.${f.id}`], f.id);
    assert.ok(f.text, `${f.id} has a description`);
  }
});

test('rogue: hotbar per level and archetype, with the right costs', () => {
  const ids = (lvl: number, subclass?: string) => {
    const { table } = fight('rogue', lvl, { subclass, noFight: true, spells: subclass === 'arcane-trickster' ? ['Mage Hand'] : [] });
    return Object.fromEntries(hotbarOf(table.state, 'hero').entries.filter(e => e.kind === 'feature').map(e => [e.id, e.cost]));
  };
  assert.deepEqual(ids(1), { 'feat:sneak-attack': 'free' });
  assert.deepEqual(ids(2), { 'feat:sneak-attack': 'free', 'feat:cunning-dash': 'bonus', 'feat:cunning-disengage': 'bonus', 'feat:cunning-hide': 'bonus' });
  const thief = ids(3, 'thief');
  assert.equal(thief['feat:fast-hands-sleight'], 'bonus');
  assert.equal(thief['feat:fast-hands-tools'], 'bonus');
  assert.equal(thief['feat:fast-hands-object'], 'bonus');
  assert.equal(thief['feat:assassinate'], undefined);
  assert.equal(ids(3, 'assassin')['feat:assassinate'], 'free');
  assert.equal(ids(3, 'arcane-trickster')['feat:mage-hand-legerdemain'], 'bonus');
  const { table } = fight('rogue', 3, { noFight: true });
  assert.match(hotbarOf(table.state, 'hero').entries.find(e => e.id === 'feat:sneak-attack')!.text!, /\+2d6/);
  assert.equal(statsOf(table.state.characters.hero).slotsMax.length, 0);
  const at = fight('rogue', 3, { subclass: 'arcane-trickster', noFight: true });
  assert.deepEqual(statsOf(at.hero()).slotsMax, [2]);
  assert.equal(statsOf(at.hero()).castAb, 'int');
});

test('Sneak Attack: advantage alone is enough (no ally next to the target)', () => {
  const { table, q, use, foe, hero, events } = fight('rogue', 1);
  zibAway(table);
  hero().conditions.push('hidden'); // unseen attacker: advantage
  q.push(15, 4, 3, 4); // advantage d20s, then shortsword d6 and sneak d6
  use('w:0', [foe.token]);
  assert.match(dmgRoll(events).expr!, /1d6\+3\+1d6/);
  assert.match(lastRoll(table), /Sneak Attack/);
});

test('Sneak Attack: no advantage but an ally next to the target', () => {
  const { table, q, use, foe, events } = fight('rogue', 1); // Zib stands next to the kobold
  q.push(15, 3, 4);
  use('w:0', [foe.token]);
  assert.match(lastRoll(table), /Sneak Attack/);
  assert.equal(dmgRoll(events).expr, '1d6+3+1d6');
});

test('Sneak Attack: neither advantage nor an ally: none', () => {
  const { table, q, use, foe } = fight('rogue', 1);
  zibAway(table);
  q.push(15, 3);
  use('w:0', [foe.token]);
  assert.doesNotMatch(lastRoll(table), /Sneak Attack/);
});

test('Sneak Attack: disadvantage cancels it, even with an ally next to the target', () => {
  const { table, q, use, foe, hero } = fight('rogue', 1);
  hero().conditions.push('poisoned'); // disadvantage
  q.push(15, 15, 3);
  use('w:0', [foe.token]);
  assert.match(lastRoll(table), /disadvantage/);
  assert.doesNotMatch(lastRoll(table), /Sneak Attack/);
});

test('Sneak Attack: advantage and disadvantage cancel: the ally next to the target still allows it', () => {
  const { table, q, use, foe, hero } = fight('rogue', 1);
  hero().conditions.push('poisoned', 'hidden');
  q.push(15, 3, 3);
  use('w:0', [foe.token]);
  assert.match(lastRoll(table), /Sneak Attack/);
});

test('Sneak Attack: once a turn, again on the next turn and in the next fight', () => {
  const { table, q, use, foe, hero } = fight('rogue', 1);
  q.push(15, 3, 3);
  use('w:0', [foe.token]);
  assert.match(lastRoll(table), /Sneak Attack/);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  q.push(15, 3);
  use('w:0', [foe.token]);
  assert.doesNotMatch(lastRoll(table), /Sneak Attack/, 'second hit in the same turn');
  // next round
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  assert.equal(table.state.combat!.round, 2);
  q.push(15, 3, 3);
  use('w:0', [foe.token]);
  assert.match(lastRoll(table), /Sneak Attack/);
  // a new fight starts on the same round and turn number: still allowed
  table.act(DM, { type: 'endCombat' });
  q.push(20, 1, 5);
  table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', foe.token] });
  q.push(15, 3, 3);
  use('w:0', [foe.token]);
  assert.match(lastRoll(table), /Sneak Attack/);
  // out of a fight there are no turns: every qualifying hit gets it
  table.act(DM, { type: 'endCombat' });
  hero().sheet.hp.cur = hero().sheet.hp.max;
  q.push(15, 3, 3);
  use('w:0', [foe.token]);
  q.push(15, 3, 3);
  use('w:0', [foe.token]);
  assert.match(lastRoll(table), /Sneak Attack/);
});

test('Sneak Attack: also on a reaction hit during another creature\'s turn (once per turn, not per round)', () => {
  const { table, q, use, foe } = fight('rogue', 1);
  q.push(15, 3, 3);
  use('w:0', [foe.token]);
  table.act(DM, { type: 'nextTurn' }); // Zib's turn: a new turn
  q.push(15, 3, 3);
  table.act(DM, { type: 'use', char: 'hero', action: 'w:0', targets: [foe.token] }); // e.g. an opportunity attack
  assert.match(lastRoll(table), /Sneak Attack/);
});

test('Sneak Attack: finesse or ranged only; dice ceil(level/2); doubled on a crit', () => {
  // a longsword isn't finesse
  let f = fight('rogue', 1, { attacks: [{ name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }] });
  f.q.push(15, 3);
  f.use('w:0', [f.foe.token]);
  assert.doesNotMatch(lastRoll(f.table), /Sneak Attack/);
  // a shortbow is ranged (from further away, Zib still next to the kobold)
  f = fight('rogue', 3, { attacks: [BOW] });
  f.table.state.scenes.s1.tokens.th.x = 6;
  f.q.push(15, 3, 3, 3);
  f.use('w:0', [f.foe.token]);
  assert.match(lastRoll(f.table), /Sneak Attack/);
  assert.equal(dmgRoll(f.events).expr, '1d6+3+2d6'); // level 3: 2d6
  // a crit doubles every die, Sneak Attack's included
  f = fight('rogue', 3);
  f.q.push(20, 1, 1, 1, 1, 1, 1);
  f.use('w:0', [f.foe.token]);
  assert.match(lastRoll(f.table), /Sneak Attack/);
  const r = dmgRoll(f.events) as unknown as { dice: number[] };
  assert.equal(r.dice.length, 6, '2d6 + 4d6 on a crit');
  // level 5: 3d6 (the text follows the level)
  f = fight('rogue', 5);
  assert.match(hotbarOf(f.table.state, 'hero').entries.find(e => e.id === 'feat:sneak-attack')!.text!, /\+3d6/);
});

test('Cunning Action: Dash, Disengage, Hide as bonus actions, the action stays', () => {
  const { table, use, hero, q } = fight('rogue', 2, { mut: s => void (s.scenes.s1.light = 'dim') }); // dim: Hide works without cover
  assert.ok(use('feat:cunning-dash').ok);
  assert.ok(hero().conditions.includes('dashing'));
  const eco = table.state.combat!.economy.hero;
  assert.equal(eco.bonus, false);
  assert.equal(eco.action, true);
  assert.equal(use('feat:cunning-disengage').ok, false, 'one bonus action a turn');
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  use('feat:cunning-disengage');
  assert.ok(hero().conditions.includes('disengaged'));
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  q.push(20);
  use('feat:cunning-hide');
  assert.ok(hero().conditions.includes('hidden'));
  // not before level 2
  const one = fight('rogue', 1);
  assert.equal(one.use('feat:cunning-dash').ok, false);
});

test('Expertise: Wen keeps her picks and doubled totals; thieves\' tools with expertise', () => {
  const s = migrate(JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'campaigns/guild-of-last-resort/campaign.json'), 'utf8')) as GameState);
  const wen = s.characters.wen;
  assert.deepEqual(wen.sheet.choices?.expertise, ['deception', 'sleight_of_hand']);
  assert.equal(wen.sheet.skills.sleight_of_hand, 3 + 2 * 2);
  assert.equal(toolsBonus(wen), 3 + 2); // proficient (rogue), no expertise in tools
  const hero = fight('rogue', 1, { choices: { expertise: ['stealth', 'thieves_tools'] } }).hero();
  assert.equal(toolsBonus(hero), 3 + 4);
  // Wen's bar: Sneak Attack (level 1), no Cunning Action yet
  const ids = hotbarOf(s, 'wen').entries.filter(e => e.kind === 'feature').map(e => e.id);
  assert.deepEqual(ids, ['feat:sneak-attack']);
  assert.match(english(CLASSES.rogue.features.find(f => f.id === 'thieves-cant')!.text!(1)), /slang/);
});

test('Thief: Fast Hands (Sleight of Hand, thieves\' tools, Use an Object as bonus actions)', () => {
  const { table, use, q } = fight('rogue', 3, { subclass: 'thief', choices: { expertise: ['stealth', 'thieves_tools'] } });
  table.state.characters.hero.sheet.inventory = ['Rope (50 ft)', 'Flask of oil'];
  q.push(12);
  assert.deepEqual((use('feat:fast-hands-tools') as { data: unknown }).data, { thievesTools: 12 + 3 + 4 });
  assert.match(lastRoll(table), /Thieves' tools 19/);
  assert.equal(table.state.combat!.economy.hero.bonus, false);
  assert.equal(table.state.combat!.economy.hero.action, true);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  q.push(9);
  use('feat:fast-hands-sleight');
  assert.match(lastRoll(table), /Sleight of Hand/);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  use('feat:fast-hands-object', [], { item: 'oil' });
  assert.match(table.state.log.at(-1)!.text, /uses Flask of oil/);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'bonus' });
  use('feat:fast-hands-object');
  assert.match(table.state.log.at(-1)!.text, /uses an object/);
  // Second-Story Work is described on the sheet
  assert.match(english(CLASSES.rogue.subclasses[0].features.find(f => f.id === 'second-story-work')!.text!(3)), /Climbing/);
});

test('Assassin: advantage on creatures that haven\'t acted yet, auto-crit on the surprised', () => {
  // the kobold acts after the hero in round 1: advantage
  let f = fight('rogue', 3, { subclass: 'assassin' });
  zibAway(f.table);
  f.q.push(5, 15, 3, 3, 3);
  f.use('w:0', [f.foe.token]);
  assert.match(lastRoll(f.table), /advantage.*assassinate/);
  assert.match(lastRoll(f.table), /Sneak Attack/); // advantage -> Sneak Attack too
  assert.doesNotMatch(lastRoll(f.table), /CRIT/);
  // round 2: it has acted, no advantage
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.q.push(15, 3);
  f.use('w:0', [f.foe.token]);
  assert.doesNotMatch(lastRoll(f.table), /assassinate/);
  // a creature that went before the hero in round 1 has acted
  f = fight('rogue', 3, { subclass: 'assassin', noFight: true });
  f.q.push(1, 5, 20); // hero last
  f.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', f.foe.token] });
  f.table.act(DM, { type: 'nextTurn' }); // order: kobold 20, Zib 5, hero 1
  f.table.act(DM, { type: 'nextTurn' });
  f.q.push(15, 3, 3);
  f.use('w:0', [f.foe.token]);
  assert.doesNotMatch(lastRoll(f.table), /assassinate/);
  // surprised: any hit is a crit (not an auto hit), and surprise ends with its first turn
  f = fight('rogue', 3, { subclass: 'assassin' });
  f.table.act(DM, { type: 'setConditions', char: f.foe.char, conditions: ['surprised'] });
  f.q.push(4, 4); // a miss stays a miss
  f.use('w:0', [f.foe.token]);
  assert.match(lastRoll(f.table), /miss/);
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  f.q.push(8, 8, 1, 1, 1, 1, 1, 1);
  f.use('w:0', [f.foe.token]);
  assert.match(lastRoll(f.table), /CRIT/);
  assert.equal((dmgRoll(f.events) as unknown as { dice: number[] }).dice.length, 6);
  f.table.act(DM, { type: 'nextTurn' });
  assert.ok(f.ch(f.foe.char).conditions.includes('surprised'), 'still surprised until its own turn ends');
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  assert.ok(!f.ch(f.foe.char).conditions.includes('surprised'));
  // only assassins
  f = fight('rogue', 3, { subclass: 'thief' });
  zibAway(f.table);
  f.table.act(DM, { type: 'setConditions', char: f.foe.char, conditions: ['surprised'] });
  f.q.push(15, 3);
  f.use('w:0', [f.foe.token]);
  assert.doesNotMatch(lastRoll(f.table), /assassinate|CRIT/);
});

test('Arcane Trickster: Mage Hand Legerdemain says what the hand does (like Mage Hand), needs the cantrip, costs the bonus action', () => {
  let f = fight('rogue', 3, { subclass: 'arcane-trickster', spells: ['Mage Hand'] });
  assert.equal(f.use('feat:mage-hand-legerdemain').errorKey, 'err.castNote', 'a player says what the hand does first');
  assert.equal(f.table.state.combat!.economy.hero.bonus, true);
  f.q.push(11);
  const r = f.use('feat:mage-hand-legerdemain', [], { note: "lifts the key from the guard's belt" }) as { data: { sleightOfHand: number } };
  assert.equal(r.data.sleightOfHand, 11 + 3);
  assert.ok(f.table.state.log.some(l => /mage hand/i.test(l.text) && l.text.includes("lifts the key from the guard's belt")), 'the note is logged');
  assert.ok(f.table.state.queue.some(q => q.kind === 'cast' && q.text.includes("lifts the key")), 'the DM rules on it from the queue');
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  f = fight('rogue', 3, { subclass: 'arcane-trickster' });
  assert.equal(f.use('feat:mage-hand-legerdemain', [], { note: 'grab it' }).ok, false);
  assert.equal(f.table.state.combat!.economy.hero.bonus, true);
});
