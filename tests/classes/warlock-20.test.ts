// Warlock levels 13-20 (PHB): Mystic Arcanum 7th-9th, invocations at 15 and 18 and the ones with a 15th-level
// prerequisite, Eldritch Master (20), Dark Delirium / Hurl Through Hell / Create Thrall (patrons, 14), and a 1 -> 20 level-up
// per patron.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../../server/table.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { slotsFor } from '../../shared/classes/common.ts';
import { FEATURES } from '../../shared/classes/index.ts';
import { HIGH_INVOCATIONS, INVOCATION_PICKS, arcanumOf, invocationsAt, warlock } from '../../shared/classes/warlock.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { SPELLS, innateOf, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

const BASE = { 'eldritch-invocations': ['agonizing-blast', 'repelling-blast'] };
const NEW = ['mystic-arcanum-7', 'mystic-arcanum-8', 'mystic-arcanum-9', 'eldritch-invocations-15', 'eldritch-invocations-18', 'eldritch-master', 'dark-delirium', 'hurl-through-hell', 'create-thrall',
  'inv-chains-of-carceri', 'inv-master-of-myriad-forms', 'inv-shroud-of-shadow', 'inv-visions-of-distant-realms', 'inv-witch-sight'];
const tough = (s: GameState) => void (s.library.kob.sheet.hp = { cur: 100, max: 100, temp: 0 });
const f = (id: string) => FEATURES.find(x => x.id === id)!;

test('warlock 13-20 data: feature levels and texts, pact slots stay 5th level (4 at 17), arcanum options from the spells data', () => {
  assert.deepEqual(NEW.map(id => f(id).level), [13, 15, 17, 15, 18, 20, 14, 14, 14, 15, 15, 15, 15, 15]);
  for (const id of NEW) assert.ok(warlock.en[`hb.${id}`] && warlock.de[`hb.${id}`] && warlock.en[`hb.${id}.text`] && warlock.de[`hb.${id}.text`], id);
  for (const i of ['chains-of-carceri', 'master-of-myriad-forms', 'shroud-of-shadow', 'visions-of-distant-realms', 'witch-sight']) {
    assert.equal(HIGH_INVOCATIONS[i], 15, i);
    assert.ok(warlock.en[`inv.${i}`] && warlock.de[`inv.${i}`], i);
    assert.ok(invocationsAt(15).includes(i) && !invocationsAt(14).includes(i), i);
  }
  assert.deepEqual(INVOCATION_PICKS.slice(-2).map(id => f(id).choices!.options), [invocationsAt(15), invocationsAt(18)]);
  assert.deepEqual([13, 17, 20].map(L => slotsFor('pact', L)), [[0, 0, 0, 0, 3], [0, 0, 0, 0, 4], [0, 0, 0, 0, 4]]);
  assert.deepEqual([13, 15, 17, 19].map(L => warlock.spellcasting!.known!(L)), [12, 13, 14, 15]);
  for (const lvl of [7, 8, 9]) {
    // every warlock spell of that level the spells data has, and nothing else (robust while the list grows)
    const want = Object.keys(SPELLS).filter(k => SPELLS[k].lvl === lvl && SPELLS[k].classes.includes('warlock')).sort();
    assert.deepEqual([...f(`mystic-arcanum-${lvl}`).choices!.options].sort(), want, String(lvl));
    assert.deepEqual(arcanumOf(lvl).sort(), want);
  }
});

test('warlock 13: a Mystic Arcanum spell is cast once per long rest without a slot', () => {
  const k = arcanumOf(7).includes('finger of death') ? 'finger of death' : arcanumOf(7)[0];
  if (!k) return; // no 7th-level warlock spell in the data yet
  const low = fight('warlock', 12, { noFight: true, choices: { ...BASE, 'mystic-arcanum-7': k } });
  assert.equal(innateOf(low.hero().sheet, k), undefined); // not before 13
  const { hero, use, foe, table } = fight('warlock', 13, { choices: { ...BASE, 'mystic-arcanum-7': k }, mut: tough });
  assert.equal(innateOf(hero().sheet, k), 1);
  assert.ok(hotbarOf(table.state, 'hero').entries.some(e => e.id === `spell:${k}`));
  if (k !== 'finger of death') return;
  table.state.scenes.s1.tokens.th.x = 4;
  assert.ok(use(`spell:${k}`, [foe.token]).ok);
  assert.equal(hero().resources?.slot5 || 0, 0); // no pact slot spent
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.equal(use(`spell:${k}`, [foe.token]).errorKey, 'err.noneLeft');
});

test('warlock 15: Master of Myriad Forms, Shroud of Shadow and Visions of Distant Realms are at-will spells; Witch Sight is sheet only', () => {
  for (const [inv, sp] of [['master-of-myriad-forms', 'alter self'], ['shroud-of-shadow', 'invisibility'], ['visions-of-distant-realms', 'arcane eye']]) {
    const sh = fight('warlock', 15, { noFight: true, choices: { ...BASE, 'eldritch-invocations-15': inv } }).hero().sheet;
    assert.equal(innateOf(sh, sp), 0, inv);
    sh.level = 14;
    assert.equal(innateOf(sh, sp), undefined, inv);
  }
  assert.equal(f('inv-witch-sight').cost, undefined);
  const { use, hero, table } = fight('warlock', 15, { choices: { ...BASE, 'eldritch-invocations-15': 'shroud-of-shadow' } });
  assert.ok(use('spell:invisibility', ['th']).ok);
  assert.ok(hero().conditions.includes('invisible'));
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.equal(hero().resources?.slot5 || 0, 0);
});

test('warlock 15: Chains of Carceri holds a celestial, fiend or elemental without a slot, once per creature per long rest', () => {
  const choices = { ...BASE, 'pact-boon': 'chain', 'eldritch-invocations-15': 'chains-of-carceri' };
  const kobold = fight('warlock', 15, { choices });
  kobold.table.state.scenes.s1.tokens.th.x = 4;
  assert.equal(kobold.use('feat:inv-chains-of-carceri', [kobold.foe.token]).errorKey, 'err.wl.carceriType');
  const { use, q, ch, foe, hero, table } = fight('warlock', 15, { choices, mut: s => void (s.library.kob.type = 'fiend') });
  table.state.scenes.s1.tokens.th.x = 4;
  q.push(1); // the fiend's WIS save
  assert.ok(use('feat:inv-chains-of-carceri', [foe.token]).ok);
  assert.ok(ch(foe.char).conditions.includes('paralyzed'));
  assert.equal(hero().resources?.slot5 || 0, 0);
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.equal(use('feat:inv-chains-of-carceri', [foe.token]).errorKey, 'err.wl.carceriAgain');
  // without the Pact of the Chain there's no such entry
  const tome = fight('warlock', 15, { choices: { ...choices, 'pact-boon': 'tome' } });
  assert.ok(!hotbarOf(tome.table.state, 'hero').entries.some(e => e.id === 'feat:inv-chains-of-carceri'));
});

test('warlock 20: Eldritch Master regains every Pact Magic slot once per long rest, not in a fight', () => {
  const { use, hero, table } = fight('warlock', 20, { noFight: true });
  assert.deepEqual(statsOf(hero()).slotsMax, [0, 0, 0, 0, 4]);
  assert.equal(use('feat:eldritch-master').errorKey, 'err.wl.slotsFull');
  hero().resources = { slot5: 3 };
  assert.ok(use('feat:eldritch-master').ok);
  assert.equal(hero().resources?.slot5, undefined);
  hero().resources!.slot5 = 4;
  assert.ok(use('feat:eldritch-master').errorKey); // used up
  table.act(DM, { type: 'rest', kind: 'long' });
  const t = fight('warlock', 20);
  t.hero().resources = { slot5: 3 };
  assert.equal(t.use('feat:eldritch-master').errorKey, 'err.wl.minuteFight');
});

test('warlock 14 (Archfey): Dark Delirium charms or frightens a creature until it takes damage, once per short rest', () => {
  const { use, q, ch, foe, table } = fight('warlock', 14, { subclass: 'archfey', mut: tough });
  q.push(1); // WIS save fails
  assert.ok(use('feat:dark-delirium', [foe.token], { item: 'charmed' }).ok);
  assert.ok(ch(foe.char).conditions.includes('charmed'));
  table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'all' });
  assert.ok(use('feat:dark-delirium', [foe.token]).errorKey); // once per short rest
  q.push(18, 4); // the longsword hits: the delirium ends
  assert.ok(use('w:0', [foe.token]).ok);
  assert.ok(!ch(foe.char).conditions.includes('charmed'));
  assert.ok(table.state.log.some(e => /Dark Delirium on Kobold ends/.test(english(e.text))));
});

test('warlock 14 (Fiend): Hurl Through Hell sends a hit creature away until the end of the next turn, then 10d10 psychic', () => {
  const { use, q, ch, foe, table } = fight('warlock', 14, { subclass: 'fiend', mut: tough });
  assert.ok(use('feat:hurl-through-hell').ok);
  q.push(18, 4); // hit, 4 slashing
  assert.ok(use('w:0', [foe.token]).ok);
  assert.equal(ch(foe.char).sheet.hp.cur, 96);
  assert.ok(table.state.scenes.s1.tokens[foe.token]); // still here until the turn ends
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!table.state.scenes.s1.tokens[foe.token]);
  assert.ok(ch(foe.char).conditions.includes('banished'));
  for (let i = 0; i < 6 && !table.state.scenes.s1.tokens[foe.token]; i++) table.act(DM, { type: 'nextTurn' });
  assert.ok(table.state.scenes.s1.tokens[foe.token], 'back at the end of the warlock\'s next turn');
  assert.ok(!ch(foe.char).conditions.includes('banished'));
  assert.equal(ch(foe.char).sheet.hp.cur, 96 - 50); // 10d10, 5 each
  assert.ok(use('feat:hurl-through-hell').errorKey); // once per long rest
  // a fiend takes no psychic damage
  const g = fight('warlock', 14, { subclass: 'fiend', mut: s => { tough(s); s.library.kob.type = 'fiend'; } });
  g.use('feat:hurl-through-hell');
  g.q.push(18, 4);
  g.use('w:0', [g.foe.token]);
  for (let i = 0; i < 8 && (i < 1 || !g.table.state.scenes.s1.tokens[g.foe.token]); i++) g.table.act(DM, { type: 'nextTurn' });
  assert.equal(g.ch(g.foe.char).sheet.hp.cur, 96);
});

test('warlock 14 (Great Old One): Create Thrall charms an incapacitated humanoid next to you', () => {
  const { use, ch, foe, hero } = fight('warlock', 14, { subclass: 'great-old-one' });
  const beast = fight('warlock', 14, { subclass: 'great-old-one', mut: s => void (s.library.kob.type = 'beast') });
  beast.ch(beast.foe.char).conditions.push('paralyzed');
  assert.equal(beast.use('feat:create-thrall', [beast.foe.token]).errorKey, 'err.wl.thrall');
  assert.equal(use('feat:create-thrall', [foe.token]).errorKey, 'err.wl.thrall');
  ch(foe.char).conditions.push('paralyzed');
  assert.ok(use('feat:create-thrall', [foe.token]).ok);
  assert.ok(ch(foe.char).conditions.includes('charmed'));
  assert.equal(hero().sheet.choices?.['create-thrall'], foe.char);
});

test('warlock 1 -> 20 through levelUp, for every patron: invocations, arcanum, slots, patron feature', () => {
  for (const sub of warlock.subclasses) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r0 = table.act(DM, { type: 'createCharacter', input: starterBuild('warlock', { subclass: sub.id }) });
    assert.ok(r0.ok, String(r0.error));
    const id = (r0.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = () => table.state.characters[id];
    while (c().sheet.level < 20) {
      const r = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet) });
      assert.ok(r.ok, `${sub.id} -> ${c().sheet.level + 1}: ${r.error && english(r.error)}`);
    }
    const sh = c().sheet;
    assert.deepEqual(statsOf(c()).slotsMax, [0, 0, 0, 0, 4]);
    const invs = INVOCATION_PICKS.flatMap(x => ([] as string[]).concat(sh.choices?.[x] || []));
    assert.equal(invs.length, 8, `${sub.id}: ${invs}`);
    assert.equal(new Set(invs).size, 8);
    for (const lvl of [7, 8, 9]) {
      const pick = sh.choices?.[`mystic-arcanum-${lvl}`];
      if (!arcanumOf(lvl).length) continue;
      assert.equal(typeof pick, 'string', `arcanum ${lvl}`);
      assert.equal(innateOf(sh, pick as string), 1, `arcanum ${lvl}: ${pick}`);
    }
    for (const x of sub.features) assert.ok(sh.features.some(l => l.startsWith(x.name)), `${sub.id}: ${x.name}`);
    assert.ok(sh.features.some(l => l.startsWith('Eldritch Master')));
    assert.ok(hotbarOf(table.state, id).entries.some(e => e.id === 'feat:eldritch-master'));
    // the spells known stay at most 5th level but the arcanum picks
    const high = sh.spells.filter(s => (SPELLS[s.toLowerCase()]?.lvl || 0) > 5).map(s => SPELLS[s.toLowerCase()].lvl).sort();
    assert.deepEqual(high, [6, 7, 8, 9].filter(l => l === 6 || arcanumOf(l).length));
  }
});
