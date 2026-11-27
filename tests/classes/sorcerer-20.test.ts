// Sorcerer levels 13-20 (PHB): the fourth Metamagic option (17), Sorcerous Restoration (20), Dragon Wings and Draconic
// Presence (Draconic 14 / 18), Controlled Chaos and Spell Bombardment (Wild Magic 14 / 18), and a 1 -> 20 level-up per subclass.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../../server/table.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { CLASSES, FEATURES } from '../../shared/classes/index.ts';
import { metaKnown, pointsLeft } from '../../shared/classes/sorcerer.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { SPELLS, statsOf } from '../../shared/spells.ts';
import type { Character, GameState } from '../../shared/types.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

const NEW = ['metamagic-17', 'sorcerous-restoration', 'dragon-wings', 'draconic-presence', 'controlled-chaos', 'spell-bombardment'];
const tough = (s: GameState) => void (s.library.kob.sheet.hp = { cur: 100, max: 100, temp: 0 });
const logs = (s: GameState) => s.log.map(e => english(e.text));

test('sorcerer 13-20: feature levels, texts in both languages, slots up to 9th level', () => {
  const def = CLASSES.sorcerer, f = (id: string) => FEATURES.find(x => x.id === id)!;
  assert.deepEqual(NEW.map(id => f(id).level), [17, 20, 14, 18, 14, 18]);
  for (const id of NEW) assert.ok(def.en[`hb.${id}`] && def.de[`hb.${id}`] && def.en[`hb.${id}.text`] && def.de[`hb.${id}.text`], id);
  assert.deepEqual([13, 15, 17, 20].map(l => def.spellcasting!.known!(l)), [13, 14, 15, 15]);
  const { hero } = fight('sorcerer', 20, { noFight: true });
  assert.deepEqual(statsOf(hero()).slotsMax, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
});

test('sorcerer 17: a fourth Metamagic option; 20: Sorcerous Restoration gives 4 points back on a short rest', () => {
  const choices = { metamagic: ['quickened', 'twinned'], 'metamagic-10': 'careful', 'metamagic-17': 'subtle' };
  const { hero, table } = fight('sorcerer', 17, { choices, noFight: true });
  assert.deepEqual(metaKnown(hero()), ['quickened', 'twinned', 'careful', 'subtle']);
  hero().sheet.level = 16;
  assert.equal(metaKnown(hero()).length, 3);
  hero().sheet.level = 17;
  hero().resources = { 'font-of-magic': 10 };
  table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(pointsLeft(hero()), 7); // no Sorcerous Restoration before 20
  const t = fight('sorcerer', 20, { noFight: true });
  t.hero().resources = { 'font-of-magic': 10 };
  t.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(pointsLeft(t.hero()), 14);
  t.hero().resources = { 'font-of-magic': 2 };
  t.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(pointsLeft(t.hero()), 20);
});

test('sorcerer 14: Dragon Wings grow with a bonus action (not in armour) and fold away with another', () => {
  const { use, hero, table } = fight('sorcerer', 14, { subclass: 'draconic', choices: { 'dragon-ancestor': 'red' } });
  hero().sheet.inventory = ['Studded leather'];
  assert.equal(use('feat:dragon-wings').errorKey, 'err.wingsArmor');
  hero().sheet.inventory = [];
  assert.ok(use('feat:dragon-wings').ok);
  assert.ok(hero().conditions.includes('dragon-wings'));
  assert.equal(table.state.combat!.economy.hero.bonus, false);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.ok(use('feat:dragon-wings').ok);
  assert.ok(!hero().conditions.includes('dragon-wings'));
});

test('sorcerer 18: Draconic Presence (5 points, concentration) charms foes that start their turn within 60 ft, saved = immune', () => {
  const { use, hero, ch, foe, q, table } = fight('sorcerer', 18, { subclass: 'draconic', choices: { 'dragon-ancestor': 'gold' } });
  hero().resources = { 'font-of-magic': 16 };
  assert.equal(english(use('feat:draconic-presence', [], { item: 'charm' }).error!), 'Draconic Presence needs 5 sorcery points, you have 2');
  hero().resources = {};
  assert.ok(use('feat:draconic-presence', [], { item: 'charm' }).ok);
  assert.equal(pointsLeft(hero()), 13);
  assert.ok(hero().conditions.includes('concentrating'));
  q.push(2); // the kobold (next in the order) fails its WIS save
  table.act(DM, { type: 'nextTurn' });
  assert.ok(ch(foe.char).conditions.includes('charmed'));
  table.act(DM, { type: 'nextTurn' }); // Zib: an ally, no save
  assert.ok(!ch('zib').conditions.includes('charmed'));
  // a minute: a rest after the fight ends the aura, and the charm goes
  table.act(DM, { type: 'endCombat' });
  table.act(DM, { type: 'rest', kind: 'short' });
  assert.ok(!ch(foe.char).conditions.includes('charmed'));
  // a saved foe is immune
  const t = fight('sorcerer', 18, { subclass: 'draconic', choices: { 'dragon-ancestor': 'gold' } });
  assert.ok(t.use('feat:draconic-presence', [], { item: 'fear' }).ok);
  t.q.push(20);
  t.table.act(DM, { type: 'nextTurn' });
  assert.ok(!t.ch(t.foe.char).conditions.includes('frightened'));
  assert.equal(t.hero().resources?.[`presence:${t.foe.char}`], 1);
});

test('sorcerer 14: Controlled Chaos rolls the surge table twice and keeps the roll that does not hurt the sorcerer', () => {
  const { table, hero, q, foe } = fight('sorcerer', 14, { subclass: 'wild-magic', spells: ['magic missile'] });
  hero().sheet.hp.cur = 5;
  q.push(2, 1, 7, 39, 6, 6); // dart, surge d20 = 1, d100 = 7 (fireball on you) and 39 (regain 2d10)
  assert.ok(table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [foe.token] }).ok);
  assert.equal(hero().sheet.hp.cur, 17);
  assert.ok(logs(table.state).some(l => /Controlled Chaos: 7 or 39, keeps 39/.test(l)));
  // both fine: the first stays
  const t = fight('sorcerer', 14, { subclass: 'wild-magic', spells: ['magic missile'] });
  t.q.push(2, 1, 39, 61);
  t.table.act(DM, { type: 'use', char: 'hero', action: 'spell:magic missile', targets: [t.foe.token] });
  assert.ok(logs(t.table.state).some(l => /keeps 39/.test(l)));
});

test('sorcerer 18: Spell Bombardment adds one more die when a damage die rolls its maximum, once a turn', () => {
  const { use, q, ch, foe, table } = fight('sorcerer', 18, { subclass: 'wild-magic', spells: ['fire bolt'], mut: tough });
  table.state.scenes.s1.tokens.th.x = 5;
  q.push(15, 10, 5, 5, 5, 6); // hits; fire bolt 4d10 at 17+: a 10, then the bombardment d10 = 6
  assert.ok(use('spell:fire bolt', [foe.token]).ok);
  assert.equal(ch(foe.char).sheet.hp.cur, 100 - 31);
  assert.ok(logs(table.state).some(l => /Spell Bombardment: one more d10/.test(l)));
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  q.push(15, 10, 5, 5, 5, 6); // same turn: no second bombardment (the 6 is left over)
  use('spell:fire bolt', [foe.token]);
  assert.equal(ch(foe.char).sheet.hp.cur, 69 - 25);
  // no feature below 18
  const low = fight('sorcerer', 17, { subclass: 'wild-magic', spells: ['fire bolt'], mut: tough });
  low.table.state.scenes.s1.tokens.th.x = 5;
  low.q.push(15, 10, 5, 5, 5, 6);
  low.use('spell:fire bolt', [low.foe.token]);
  assert.equal(low.ch(low.foe.char).sheet.hp.cur, 75);
});

test('sorcerer: levels 1 -> 20 through the levelUp action, for both subclasses', () => {
  for (const subclass of ['draconic', 'wild-magic']) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('sorcerer', { subclass }) });
    assert.ok(r.ok, english(r.error || ''));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = (): Character => table.state.characters[id];
    while (c().sheet.level < 20) {
      const lv = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet) });
      assert.ok(lv.ok, `${subclass} -> ${c().sheet.level + 1}: ${lv.error && english(lv.error)}`);
    }
    const sh = c().sheet;
    assert.equal(metaKnown(c()).length, 4, `${subclass}: ${JSON.stringify(sh.choices)}`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
    const keys = sh.spells.map(k => k.toLowerCase());
    assert.equal(keys.filter(k => SPELLS[k] && !SPELLS[k].lvl).length, 6, 'cantrips');
    assert.equal(keys.filter(k => SPELLS[k]?.lvl).length, 15, 'spells known');
    const want = subclass === 'draconic' ? ['Dragon Wings', 'Draconic Presence'] : ['Controlled Chaos', 'Spell Bombardment'];
    for (const w of [...want, 'Sorcerous Restoration']) assert.ok(sh.features.some(x => x.startsWith(w)), `${w}: ${sh.features.join(', ')}`);
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    if (subclass === 'draconic') assert.ok(bar.includes('feat:dragon-wings') && bar.includes('feat:draconic-presence'), bar.join(' '));
    assert.equal(pointsLeft(c()), 20);
    assert.equal(sh.hp.max, sh.hp.max | 0);
  }
});
