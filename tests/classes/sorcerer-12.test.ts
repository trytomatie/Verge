// Sorcerer levels 4-12 (PHB): slots and spells known into 6th level, the third Metamagic option (10),
// Elemental Affinity (Draconic 6), Bend Luck (Wild Magic 6), and a level 1 -> 12 level-up per subclass.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../../server/table.ts';
import { damaged, roll } from '../../server/rules/classes/sorcerer.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { spellPlan } from '../../shared/create.ts';
import { CLASSES, FEATURES } from '../../shared/classes/index.ts';
import { metaKnown, metaOptions, pointsLeft } from '../../shared/classes/sorcerer.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { SPELLS, statsOf } from '../../shared/spells.ts';
import type { Character, GameState } from '../../shared/types.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

const online = (s: GameState) => void (s.players.p1.online = true);

test('sorcerer 4-12: slots up to 6th level, cantrips and spells known, feature levels and texts', () => {
  const def = CLASSES.sorcerer, sc = def.spellcasting!;
  assert.deepEqual([4, 10, 12].map(sc.cantrips), [5, 6, 6]);
  assert.deepEqual([4, 7, 9, 11, 12].map(l => sc.known!(l)), [5, 8, 10, 12, 12]);
  const { hero } = fight('sorcerer', 11, { noFight: true });
  assert.deepEqual(statsOf(hero()).slotsMax, [4, 3, 3, 3, 2, 1]);
  const ab = { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 16 };
  assert.deepEqual([4, 7, 9, 11, 12].map(l => spellPlan(def, undefined, l, ab)!.maxLvl), [2, 4, 5, 6, 6]);
  // every sorcerer spell of 4th-6th level the spells data has is on the list at 11
  const list = spellPlan(def, undefined, 11, ab)!.spellList;
  for (const [k, sp] of Object.entries(SPELLS)) if (sp.lvl >= 4 && sp.lvl <= 6 && sp.classes.includes('sorcerer')) assert.ok(list.includes(k), k);
  const f = (id: string) => FEATURES.find(x => x.id === id)!;
  assert.deepEqual(['metamagic-10', 'elemental-affinity', 'bend-luck'].map(id => f(id).level), [10, 6, 6]);
  assert.deepEqual([f('metamagic-10').choices!.count, f('bend-luck').cost, f('elemental-affinity').cost], [1, 'reaction', 'free']);
  for (const id of ['metamagic-10', 'elemental-affinity', 'bend-luck']) {
    assert.ok(def.en[`hb.${id}`] && def.de[`hb.${id}`] && def.en[`hb.${id}.text`] && def.de[`hb.${id}.text`], id);
  }
});

test('sorcerer 10: a third Metamagic option, repeats ignored, Font of Magic still stops at 5th level slots', () => {
  const choices = { metamagic: ['quickened', 'twinned'], 'metamagic-10': 'careful' };
  const { hero, use, table } = fight('sorcerer', 10, { choices, spells: ['burning hands', 'fireball'] });
  assert.deepEqual(metaKnown(hero()), ['quickened', 'twinned', 'careful']);
  assert.ok(metaOptions(hero(), SPELLS.fireball).some(o => o.id === 'careful'));
  hero().sheet.choices!['metamagic-10'] = 'twinned';
  assert.deepEqual(metaKnown(hero()), ['quickened', 'twinned']);
  // below 10 the third pick doesn't count
  hero().sheet.choices!['metamagic-10'] = 'careful';
  hero().sheet.level = 9;
  assert.deepEqual(metaKnown(hero()), ['quickened', 'twinned']);
  hero().sheet.level = 10;
  assert.equal(use('feat:font-of-magic', [], { item: '5' }).ok, true);
  assert.equal(pointsLeft(hero()), 3);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.equal(use('feat:font-of-magic', [], { item: '6' }).errorKey, 'err.sorcSlotLevel');
});

test('sorcerer 6: Elemental Affinity adds CHA to ancestor-type spell damage and buys resistance for a point', () => {
  const t = fight('sorcerer', 6, { subclass: 'draconic', choices: { 'dragon-ancestor': 'red', metamagic: ['quickened', 'twinned'] }, spells: ['fire bolt', 'ray of frost'] });
  const { use, q, ch, foe, hero, table } = t;
  table.state.scenes.s1.tokens.th.x = 5; // ranged: step back from the kobold
  assert.equal(use('feat:elemental-affinity').errorKey, 'err.affinityNone');
  q.push(15); // hits AC 12; 2d10 roll 5 + 5, +3 CHA
  use('spell:fire bolt', [foe.token]);
  assert.equal(ch(foe.char).sheet.hp.cur, 30 - 13);
  assert.ok(use('feat:elemental-affinity').ok);
  assert.equal(pointsLeft(hero()), 5);
  assert.ok(hero().conditions.includes('affinity-resist'));
  assert.equal(use('feat:elemental-affinity').errorKey, 'err.affinityNone'); // once per spell
  const ctx = {} as never;
  assert.equal(damaged({ ctx, c: hero(), amount: 10, type: 'fire' }), 5);
  assert.equal(damaged({ ctx, c: hero(), amount: 10, type: 'cold' }), 10);
  // another type gets no CHA
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  q.push(15);
  use('spell:ray of frost', [foe.token]);
  assert.equal(ch(foe.char).sheet.hp.cur, 17 - 8); // 2d8 rolls 4 + 4, nothing added
});

test('sorcerer 6: Bend Luck readied from the bar takes 1d4 off a foe\'s attack roll (2 points, reaction)', () => {
  const { use, q, hero, ch, foe, table } = fight('sorcerer', 6, { subclass: 'wild-magic', mut: online });
  table.act(DM, { type: 'nextTurn' });
  assert.equal(use('feat:bend-luck', ['th']).errorKey, 'err.bendSelf');
  assert.ok(use('feat:bend-luck', [foe.token]).ok);
  assert.equal(pointsLeft(hero()), 4);
  assert.equal(table.state.combat!.economy.hero.reaction, false);
  assert.equal(ch(foe.char).resources?._bend, -1);
  q.push(7, 4); // 7 + 4 = 11 hits AC 10; -4 = 7 misses
  const r = table.act(DM, { type: 'use', char: foe.char, action: 'w:0', targets: ['th'] });
  assert.equal((r.data as { hit: boolean }).hit, false);
  assert.equal(ch(foe.char).resources?._bend, undefined);
  // not enough points
  hero().resources!['font-of-magic'] = 5;
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'reaction' });
  assert.equal(english(use('feat:bend-luck', [foe.token]).error!), 'Bend Luck needs 2 sorcery points, you have 1');
});

test('sorcerer 6: an ally gets +1d4 on its next save or check; an AI wild sorcerer bends a hit on a friend by itself', () => {
  const t = fight('sorcerer', 6, { subclass: 'wild-magic', mut: online });
  assert.ok(t.use('feat:bend-luck', ['tz']).ok);
  assert.equal(t.ch('zib').resources?._bend, 1);
  const x = { ctx: { log() {} } as never, c: t.ch('zib'), kind: 'save' as const, key: 'dex', ability: 'dex' as const, adv() {}, bonus: '' };
  roll(x);
  assert.equal(x.bonus, '+1d4');
  assert.equal(t.ch('zib').resources?._bend, undefined);
  assert.ok(t.use('feat:bend-luck', ['tz']).errorKey); // the reaction is spent
  t.ch('zib').resources!._bend = 1;
  t.table.act(DM, { type: 'nextTurn' }); // the turn ends: a bend not used fades
  assert.equal(t.ch('zib').resources?._bend, undefined);
  // the AI plays this one (player offline)
  const { q, hero, foe, table } = fight('sorcerer', 6, { subclass: 'wild-magic' });
  q.push(10, 4); // 14 hits Zib's AC 13; Bend Luck 4 -> 10 misses
  const r = table.act(DM, { type: 'use', char: foe.char, action: 'w:0', targets: ['tz'] });
  assert.equal((r.data as { hit: boolean }).hit, false);
  assert.equal(pointsLeft(hero()), 4);
  assert.equal(table.state.combat!.economy.hero.reaction, false);
  assert.ok(table.state.log.some(e => /Bend Luck: Kobold -4/.test(english(e.text))));
});

test('sorcerer: levels 1 -> 12 through the levelUp action, for both subclasses', () => {
  for (const subclass of ['draconic', 'wild-magic']) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('sorcerer', { subclass }) });
    assert.ok(r.ok, english(r.error || ''));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = (): Character => table.state.characters[id];
    while (c().sheet.level < 12) {
      const lv = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet) });
      assert.ok(lv.ok, `${subclass} -> ${c().sheet.level + 1}: ${lv.error && english(lv.error)}`);
    }
    const sh = c().sheet;
    assert.equal(sh.subclass, subclass);
    assert.equal(metaKnown(c()).length, 3, `${subclass}: ${JSON.stringify(sh.choices)}`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 2, 1]);
    const keys = sh.spells.map(k => k.toLowerCase());
    assert.equal(keys.filter(k => SPELLS[k] && !SPELLS[k].lvl).length, 6, 'cantrips');
    assert.equal(keys.filter(k => SPELLS[k]?.lvl).length, 12, 'spells known');
    const six = subclass === 'draconic' ? 'Elemental Affinity' : 'Bend Luck';
    assert.ok(sh.features.includes(six), sh.features.join(', '));
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    assert.ok(bar.includes(subclass === 'draconic' ? 'feat:elemental-affinity' : 'feat:bend-luck'), bar.join(' '));
    assert.equal(pointsLeft(c()), 12);
  }
});
