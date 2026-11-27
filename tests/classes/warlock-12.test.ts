// Warlock levels 4-12: Pact Magic slots into 5th level, more invocations (5, 7, 9, 12) and the ones with a level
// prerequisite, Mystic Arcanum, the patrons' level 6 and 10 features, and a level 1 -> 12 run through `levelUp`
// for every patron. Levels 1-3: tests/classes/warlock.test.ts. Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../../server/table.ts';
import * as wl from '../../server/rules/classes/warlock.ts';
import type { RollInfo } from '../../server/rules/classes.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { ARCANUM_6, AT_WILL_INVOCATIONS, HIGH_INVOCATIONS, INVOCATIONS, INVOCATION_PICKS, SLOT_INVOCATIONS, invocationsAt, warlock } from '../../shared/classes/warlock.ts';
import { levelOffer, spellPickKind, validateLevel } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { SPELLS, innateOf, statsOf } from '../../shared/spells.ts';
import type { Character } from '../../shared/types.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

type F = ReturnType<typeof fight>;
const logText = (f: F) => f.table.state.log.map(e => e.text).join('\n');
const entry = (f: F, id: string) => hotbarOf(f.table.state, 'hero').entries.find(e => e.id === id);
const tok = (f: F, id: string) => f.table.state.scenes.s1.tokens[id];
/** The hero's turn ends: the kobold's starts (initiative order hero, kobold, Zib). */
const toKobold = (f: F) => void f.table.act(P1, { type: 'nextTurn' });
/** The kobold's and Zib's turns end: the hero's starts. */
const toHero = (f: F) => {
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
};
/** The kobold attacks the hero with its first weapon (on its turn). */
const kobAttacks = (f: F) => f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
const BASE = { 'eldritch-invocations': ['agonizing-blast', 'repelling-blast'] };

test('warlock 4-12 data: slots, invocation picks, Mystic Arcanum, expanded spells, texts', () => {
  const slots = (L: number) => statsOf(fight('warlock', L, { noFight: true }).hero()).slotsMax;
  assert.deepEqual([4, 5, 7, 9, 11, 12].map(slots), [[0, 2], [0, 0, 2], [0, 0, 0, 2], [0, 0, 0, 0, 2], [0, 0, 0, 0, 3], [0, 0, 0, 0, 3]]);
  assert.deepEqual([4, 5, 6, 7, 8, 9, 10, 11, 12].map(L => warlock.spellcasting!.known!(L)), [5, 6, 7, 8, 9, 10, 10, 11, 11]);
  assert.deepEqual([9, 10, 12].map(L => warlock.spellcasting!.cantrips(L)), [3, 4, 4]);
  const all = [...warlock.features, ...warlock.subclasses.flatMap(s => s.features)];
  const byId = Object.fromEntries(all.map(f => [f.id, f]));
  // two picks at 2, then one at 5, 7, 9 and 12: six in all, each offering what its level allows (15 and 18: warlock-20.test.ts)
  assert.deepEqual(INVOCATION_PICKS.map(id => [byId[id].level, byId[id].choices!.count]), [[2, 2], [5, 1], [7, 1], [9, 1], [12, 1], [15, 1], [18, 1]]);
  assert.deepEqual(byId['eldritch-invocations-9'].choices!.options, invocationsAt(9));
  assert.ok(!invocationsAt(7).includes('ascendant-step') && invocationsAt(9).includes('ascendant-step') && !invocationsAt(11).includes('lifedrinker'));
  for (const [i, L] of Object.entries(HIGH_INVOCATIONS)) assert.equal(byId[`inv-${i}`].level, L, i);
  assert.equal(INVOCATIONS.length + Object.keys(HIGH_INVOCATIONS).length, 33);
  for (const k of [...Object.values(SLOT_INVOCATIONS), ...Object.values(AT_WILL_INVOCATIONS)]) assert.ok(SPELLS[k], k);
  for (const i of Object.keys(SLOT_INVOCATIONS)) assert.deepEqual([byId[`inv-${i}`].cost, byId[`inv-${i}`].max!(5, {} as Character), byId[`inv-${i}`].rest], ['action', 1, 'long'], i);
  assert.ok(ARCANUM_6.every(k => SPELLS[k]?.lvl === 6 && SPELLS[k].classes.includes('warlock')), 'arcanum spells');
  assert.equal(byId['mystic-arcanum-6'].level, 11);
  for (const s of warlock.subclasses) {
    assert.equal(s.expanded!.length, 10, s.id);
    assert.ok(s.expanded!.every(k => SPELLS[k] && SPELLS[k].lvl <= 5), s.id);
  }
  assert.deepEqual(warlock.subclasses.map(s => s.features.map(f => f.level)), [[1, 6, 10, 14], [1, 6, 10, 14], [1, 6, 10, 14]]);
  for (const id of ['misty-escape', 'dark-ones-own-luck', 'entropic-ward']) assert.equal(byId[id].rest, 'short', id);
});

test('warlock 1 -> 12 through levelUp, for every patron: picks, slots, invocations, Mystic Arcanum', () => {
  for (const sub of warlock.subclasses) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r0 = table.act(DM, { type: 'createCharacter', input: starterBuild('warlock', { subclass: sub.id }) });
    assert.ok(r0.ok, String(r0.error));
    const id = (r0.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    const blade = sub.id === 'fiend'; // one patron goes Pact of the Blade for Thirsting Blade and Lifedrinker
    const mine: Record<number, Record<string, unknown>> = {
      3: { 'pact-boon': blade ? 'blade' : 'tome', ...(blade ? { 'pact-blade': 'longsword' } : {}) },
      5: { 'eldritch-invocations-5': blade ? 'thirsting-blade' : 'mire-the-mind' },
      7: { 'eldritch-invocations-7': 'dreadful-word' },
      9: { 'eldritch-invocations-9': 'ascendant-step' },
      11: { 'mystic-arcanum-6': 'eyebite' },
      12: { 'eldritch-invocations-12': blade ? 'lifedrinker' : 'devils-sight' },
    };
    while (c().sheet.level < 12) {
      const L = c().sheet.level + 1;
      const input = autoLevel(c().sheet, { choices: mine[L] as never });
      assert.equal(validateLevel(c().sheet, input), null, `${sub.id} -> ${L}`);
      const r = table.act(P1, { type: 'levelUp', char: id, input });
      assert.ok(r.ok, `${sub.id} -> ${L}: ${r.error && english(r.error)}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 12);
    assert.equal(sh.subclass, sub.id);
    assert.deepEqual(statsOf(c()).slotsMax, [0, 0, 0, 0, 3]);
    const invs = INVOCATION_PICKS.flatMap(f => ([] as string[]).concat(sh.choices?.[f] || []));
    assert.equal(invs.length, 6, sub.id);
    assert.equal(new Set(invs).size, 6, `no invocation twice: ${invs}`);
    assert.ok(sh.spells.some(s => s.toLowerCase() === 'eyebite'), 'the arcanum is on the sheet');
    assert.equal(innateOf(sh, 'eyebite'), 1, 'once per long rest, no slot');
    assert.equal(innateOf(sh, 'levitate'), 0, 'Ascendant Step: at will');
    assert.ok(sh.features.includes('Mystic Arcanum (6th level): Eyebite'), sh.features.join(' | '));
    for (const f of sub.features.filter(x => x.level <= 12)) assert.ok(sh.features.some(x => x.startsWith(f.name)), `${sub.id}: ${f.name}`);
    // 11 warlock spells known (and the tiefling's own), none above 5th level but the arcanum; 4 cantrips at least
    const lv = sh.spells.map(s => SPELLS[s.toLowerCase()]?.lvl ?? 0);
    assert.ok(lv.filter(l => l > 0 && l <= 5).length >= 11, sub.id);
    assert.ok(lv.some(l => l === 5), 'a 5th-level spell');
    assert.deepEqual(lv.filter(l => l > 5), [6]);
    assert.ok(lv.filter(l => l === 0).length >= 4);
    if (blade) assert.ok(sh.features.some(x => x.startsWith('Thirsting Blade')) && sh.features.some(x => x.startsWith('Lifedrinker')), sh.features.join(' | '));
  }
});

test('warlock: invocations already picked are not offered again; Mystic Arcanum is no known-spell pick', () => {
  const f = fight('warlock', 4, { noFight: true, subclass: 'fiend', choices: BASE });
  const sh = f.hero().sheet;
  const err = validateLevel(sh, { hp: 'avg', choices: { 'eldritch-invocations-5': 'agonizing-blast' } });
  assert.ok(err && /agonizing-blast/.test(english(err)), String(err && english(err)));
  const arc = warlock.features.find(x => x.id === 'mystic-arcanum-6')!;
  const o = levelOffer({ ...sh, level: 10 })!;
  assert.equal(spellPickKind(o.plan, arc), undefined);
});

test('warlock: Thirsting Blade gives two pact weapon attacks per Attack action; Lifedrinker adds CHA', () => {
  const choices = { ...BASE, 'pact-boon': 'blade', 'pact-blade': 'longsword', 'eldritch-invocations-5': 'thirsting-blade', 'eldritch-invocations-12': 'lifedrinker' };
  const f = fight('warlock', 12, { choices });
  assert.ok(f.use('feat:pact-blade').ok);
  f.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  const pact = hotbarOf(f.table.state, 'hero').entries.find(e => e.name === 'Pact Longsword')!;
  f.q.push(15, 4); // hit, 4 on the d8
  const hp0 = f.ch(f.foe.char).sheet.hp.cur;
  assert.ok(f.use(pact.id, [f.foe.token]).ok);
  // 4 + STR 0 + CHA 3 (16 CHA)
  assert.equal(hp0 - f.ch(f.foe.char).sheet.hp.cur, 7);
  assert.match(logText(f), /lifedrinker/);
  f.q.push(15, 4);
  const r2 = f.use(pact.id, [f.foe.token]);
  assert.ok(r2.ok, `second attack: ${r2.error && english(r2.error)}`);
  assert.equal(f.use(pact.id, [f.foe.token]).ok, false, 'no third');
  // without Thirsting Blade: one
  const g = fight('warlock', 5, { choices: { ...BASE, 'pact-boon': 'blade', 'pact-blade': 'longsword' } });
  assert.equal(wl.attacks(g.hero()), 1);
  assert.equal(wl.attacks(f.hero()), 2);
});

test('warlock: Mire the Mind casts Slow with a pact slot once per long rest; Sign of Ill Omen curses by touch', () => {
  const f = fight('warlock', 5, { choices: { ...BASE, 'eldritch-invocations-5': 'mire-the-mind' } });
  f.q.push(2); // the kobold's WIS save fails
  const r = f.use('feat:inv-mire-the-mind', [], { at: [2, 1] });
  assert.ok(r.ok, String(r.error && english(r.error)));
  assert.ok(f.ch(f.foe.char).conditions.includes('slowed'));
  assert.equal(f.hero().resources?.slot3, 1, 'a 3rd-level pact slot');
  assert.equal(entry(f, 'feat:inv-mire-the-mind')!.uses!.left, 0);
  f.table.act(DM, { type: 'endCombat' });
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(entry(f, 'feat:inv-mire-the-mind')!.uses!.left, 1);
  const g = fight('warlock', 5, { choices: { ...BASE, 'eldritch-invocations-5': 'sign-of-ill-omen' } });
  g.q.push(2);
  const r2 = g.use('feat:inv-sign-of-ill-omen', [g.foe.token]);
  assert.ok(r2.ok, String(r2.error && english(r2.error)));
  assert.ok(g.ch(g.foe.char).conditions.includes('cursed'));
});

test('warlock: Mystic Arcanum on the bar once per long rest without a slot; at-will invocation spells', () => {
  const f = fight('warlock', 11, { choices: { ...BASE, 'mystic-arcanum-6': 'eyebite', 'eldritch-invocations-9': 'whispers-of-the-grave' }, spells: ['Eldritch Blast', 'Eyebite'] });
  const e = entry(f, 'spell:eyebite')!;
  assert.ok(e && e.innate, 'innate entry');
  assert.deepEqual(e.uses, { left: 1, max: 1 });
  assert.ok(entry(f, 'spell:speak with dead')?.innate, 'Whispers of the Grave');
  assert.equal(entry(f, 'spell:speak with dead')!.uses, undefined, 'at will');
  f.q.push(2); // the kobold's WIS save fails
  const r = f.use('spell:eyebite', [f.foe.token]);
  assert.ok(r.ok, String(r.error && english(r.error)));
  assert.equal(f.hero().resources?.slot5, undefined, 'no pact slot spent');
  assert.equal(entry(f, 'spell:eyebite')!.uses!.left, 0);
  f.table.act(DM, { type: 'endCombat' });
  f.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(entry(f, 'spell:eyebite')!.uses!.left, 0, 'not back on a short rest');
  f.table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(entry(f, 'spell:eyebite')!.uses!.left, 1);
  // below level 11 the pick does nothing
  const low = fight('warlock', 10, { noFight: true, choices: { 'mystic-arcanum-6': 'eyebite' } });
  assert.equal(innateOf(low.hero().sheet, 'eyebite'), undefined);
});

test('warlock: One with Shadows turns invisible until an attack', () => {
  const f = fight('warlock', 5, { choices: { ...BASE, 'eldritch-invocations-5': 'one-with-shadows' } });
  assert.ok(f.use('feat:inv-one-with-shadows').ok);
  assert.ok(f.hero().conditions.includes('invisible'));
  toKobold(f);
  toHero(f);
  assert.ok(f.hero().conditions.includes('invisible'), 'still while standing');
  f.q.push(15, 3);
  assert.ok(f.use('w:0', [f.foe.token]).ok);
  assert.ok(!f.hero().conditions.includes('invisible'), 'attacking ends it');
});

test('warlock (Archfey): Misty Escape asks an online player after damage, teleports and turns invisible', () => {
  const f = fight('warlock', 6, { subclass: 'archfey', mut: s => void Object.assign(s.players.p1, { online: true }) });
  toKobold(f);
  f.q.push(18, 3); // the kobold hits
  assert.ok(kobAttacks(f).ok);
  assert.equal(f.hero().ask?.feature, 'misty-escape');
  const r = f.table.act(P1, { type: 'react', char: 'hero', use: true });
  assert.ok(r.ok, String(r.error && english(r.error)));
  assert.ok(f.hero().conditions.includes('invisible'));
  const t = tok(f, 'th');
  assert.ok(t.x !== 1 || t.y !== 1, 'teleported');
  assert.match(logText(f), /silvery mist/);
  assert.equal(entry(f, 'feat:misty-escape')!.uses!.left, 0);
  toHero(f);
  assert.ok(!f.hero().conditions.includes('invisible'), 'gone at the start of the next turn');
  // unhurt, the bar refuses it
  const g = fight('warlock', 6, { subclass: 'archfey' });
  assert.equal(g.use('feat:misty-escape').ok, false);
});

test("warlock (Fiend): Dark One's Own Luck adds 1d10 to the next check or save; Fiendish Resilience", () => {
  const f = fight('warlock', 10, { subclass: 'fiend' });
  assert.ok(f.use('feat:dark-ones-own-luck').ok);
  assert.equal(entry(f, 'feat:dark-ones-own-luck')!.uses!.left, 0);
  const x = { c: f.hero(), kind: 'save', key: 'dex', ability: 'dex', adv: () => {}, bonus: '' } as unknown as RollInfo;
  wl.roll(x);
  assert.equal(x.bonus, '+1d10');
  const y = { c: f.hero(), kind: 'save', key: 'dex', ability: 'dex', adv: () => {}, bonus: '' } as unknown as RollInfo;
  wl.roll(y);
  assert.equal(y.bonus, '', 'only once');
  // Fiendish Resilience: picked outside a fight, halves that type
  assert.equal(f.use('feat:fiendish-resilience', [], { item: 'fire' }).ok, false, 'not in a fight');
  const g = fight('warlock', 10, { subclass: 'fiend', mut: s => (s.library.kob.sheet.attacks = [{ name: 'Fire Bite', bonus: 5, damage: '1d8 fire' }]), noFight: true });
  assert.ok(entry(g, 'feat:fiendish-resilience')!.picks!.some(p => p.id === 'fire'));
  assert.equal(g.use('feat:fiendish-resilience', [], { item: 'shiny' }).ok, false);
  assert.ok(g.use('feat:fiendish-resilience', [], { item: 'fire' }).ok);
  assert.equal(g.hero().sheet.choices?.['fiendish-resilience'], 'fire');
  g.q.push(20, 1, 5);
  g.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', g.foe.token] });
  toKobold(g);
  const hp0 = g.hero().sheet.hp.cur;
  g.q.push(18, 7); // hit, 7 fire
  assert.ok(kobAttacks(g).ok);
  assert.equal(hp0 - g.hero().sheet.hp.cur, 3);
});

test('warlock (Great Old One): Entropic Ward gives disadvantage, a miss leaves advantage; Thought Shield', () => {
  const f = fight('warlock', 10, { subclass: 'great-old-one', mut: s => (s.library.kob.sheet.attacks = [{ name: 'Mind Bite', bonus: 4, damage: '1d8 psychic' }]) });
  toKobold(f);
  f.q.push(3, 2); // disadvantage: 3 and 2, a miss
  assert.ok(kobAttacks(f).ok);
  assert.match(logText(f), /Entropic Ward: Kobold attacks with disadvantage/);
  assert.equal(entry(f, 'feat:entropic-ward')!.uses!.left, 0);
  assert.ok(f.hero().conditions.includes(`mark:entropic-ward:${f.foe.token}`));
  toHero(f);
  f.q.push(2, 15, 3); // advantage: 2 and 15
  assert.ok(f.use('w:0', [f.foe.token]).ok);
  assert.ok(!f.hero().conditions.some(k => k.startsWith('mark:entropic-ward')), 'used up');
  assert.match(logText(f), /entropic ward/);
  // Thought Shield: psychic damage halved and dealt back to the attacker (its turn)
  toKobold(f);
  const hp0 = f.hero().sheet.hp.cur, kob0 = f.ch(f.foe.char).sheet.hp.cur;
  f.q.push(18, 8); // hit (no ward left), 8 psychic
  assert.ok(kobAttacks(f).ok);
  assert.equal(hp0 - f.hero().sheet.hp.cur, 4);
  assert.equal(kob0 - f.ch(f.foe.char).sheet.hp.cur, 4);
  assert.match(logText(f), /Thought Shield: Kobold takes 4 psychic damage back/);
});

test('warlock (Archfey): Beguiling Defenses - charm spells fail on the warlock and turn back on the caster', () => {
  const f = fight('warlock', 10, {
    subclass: 'archfey',
    mut: s => Object.assign(s.library.kob.sheet, { spells: ['Charm Person'], slots: [2], spellcasting: { ability: 'cha', dc: 13, atk: 5 } }),
  });
  toKobold(f);
  f.q.push(4); // the kobold's WIS save against the warlock's DC fails
  const r = f.table.act(DM, { type: 'use', char: f.foe.char, action: 'spell:charm person', targets: ['th'] });
  assert.ok(r.ok, String(r.error && english(r.error)));
  assert.ok(!f.hero().conditions.includes('charmed'));
  assert.ok(f.ch(f.foe.char).conditions.includes('charmed'));
  assert.match(logText(f), /turns the charm back on Kobold/);
  assert.equal(f.table.state.combat!.economy.hero.reaction, false);
});
