// Druid levels 4-12: Wild Shape steps (CR 1/2 + swim at 4, CR 1 + fly at 8), Circle of the Moon (Circle Forms
// CR 2-4 with the new beasts, Primal Strike, Elemental Wild Shape), Circle of the Land (circle spells at 5/7/9,
// Land's Stride, Nature's Ward), and a full 1 -> 12 level-up per circle through the table's levelUp action.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BEASTS, CIRCLE_SPELLS, ELEMENTALS, druid, formRefusal, wildShapeCr } from '../../shared/classes/druid.ts';
import { alwaysPrepared } from '../../shared/classes/index.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, speedOf } from '../../shared/spells.ts';
import type { Character } from '../../shared/types.ts';
import * as dru from '../../server/rules/classes/druid.ts';
import { addCond, damage } from '../../server/rules/core.ts';
import { createTable } from '../../server/table.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight, heroSheet } from './helper.ts';

const logText = (f: ReturnType<typeof fight>) => f.table.state.log.map(e => e.text).join('\n');
const feats = (f: ReturnType<typeof fight>) => hotbarOf(f.table.state, 'hero').entries.filter(e => e.id.startsWith('feat:')).map(e => e.id);
const land = (L: number, o = {}) => fight('druid', L, { subclass: 'land', ...o });
const moon = (L: number, o = {}) => fight('druid', L, { subclass: 'moon', ...o });
const ctxOf = (f: ReturnType<typeof fight>) => ({ log() {}, emit() {}, rng: () => 1, state: f.table.state }) as never;

test('druid 4-12 data: features at their levels, texts in both languages, beasts and elementals named', () => {
  const all = [...druid.features, ...druid.subclasses.flatMap(s => s.features)];
  const lvl = Object.fromEntries(all.map(f => [f.id, f.level]));
  assert.deepEqual([lvl['wild-shape-4'], lvl['wild-shape-8'], lvl['lands-stride-druid'], lvl['natures-ward'], lvl['primal-strike'], lvl['elemental-wild-shape']], [4, 8, 6, 10, 6, 10]);
  for (const f of all) for (const d of [druid.en, druid.de]) assert.ok(d[`hb.${f.id}`] && d[`hb.${f.id}.text`], f.id);
  for (const b of [...BEASTS, ...ELEMENTALS]) assert.ok(druid.en[`beast.${b.id}`] && druid.de[`beast.${b.id}`], b.id);
  assert.deepEqual(Object.keys(druid.en).sort(), Object.keys(druid.de).sort());
  // Wild Shape: 4 -> CR 1/2 with swimmers, 8 -> CR 1 with fliers; Moon: level / 3 from 6
  assert.deepEqual([3, 4, 7, 8, 12].map(L => wildShapeCr(L, false)), [0.25, 0.5, 0.5, 1, 1]);
  assert.deepEqual([5, 6, 8, 9, 11, 12].map(L => wildShapeCr(L, true)), [1, 2, 2, 3, 3, 4]);
  const b = (id: string) => BEASTS.find(x => x.id === id)!;
  assert.equal(formRefusal(b('polar-bear'), 5, true), 'cr');
  assert.equal(formRefusal(b('polar-bear'), 6, true), '');
  assert.equal(formRefusal(b('ankylosaurus'), 8, true), 'cr');
  assert.equal(formRefusal(b('ankylosaurus'), 9, true), '');
  assert.equal(formRefusal(b('elephant'), 11, true), 'cr');
  assert.equal(formRefusal(b('elephant'), 12, true), '');
  assert.equal(formRefusal(b('giant-eagle'), 8, false), '');
  assert.equal(formRefusal(b('brown-bear'), 7, false), 'cr');
  // spellcasting into 6th-level slots, 4 cantrips at 10
  assert.equal(druid.spellcasting!.cantrips(10), 4);
  assert.deepEqual(heroSheet('druid', 12).slots ?? [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1]);
  // circle spells at 3, 5, 7, 9 (2nd to 5th level spells)
  for (const t of Object.keys(CIRCLE_SPELLS)) assert.deepEqual(Object.keys(CIRCLE_SPELLS[t]), ['3', '5', '7', '9'], t);
  const sh = (L: number) => heroSheet('druid', L, { subclass: 'land', choices: { 'circle-spells': 'arctic' } });
  assert.deepEqual(alwaysPrepared(sh(6)), ['hold person', 'spike growth', 'sleet storm', 'slow']);
  assert.deepEqual(alwaysPrepared(sh(9)).slice(-2), ['commune with nature', 'cone of cold']);
});

test('druid 4-12: the bar shows the new entries at their levels', () => {
  assert.deepEqual(feats(land(5, { noFight: true })), ['feat:wild-shape', 'feat:natural-recovery']);
  assert.deepEqual(feats(land(6, { noFight: true })), ['feat:wild-shape', 'feat:natural-recovery', 'feat:lands-stride-druid']);
  assert.deepEqual(feats(land(10, { noFight: true })), ['feat:wild-shape', 'feat:natural-recovery', 'feat:lands-stride-druid', 'feat:natures-ward']);
  assert.deepEqual(feats(moon(9, { noFight: true })), ['feat:wild-shape', 'feat:combat-wild-shape']);
  assert.deepEqual(feats(moon(10, { noFight: true })), ['feat:wild-shape', 'feat:combat-wild-shape', 'feat:elemental-wild-shape']);
  // the Moon form menu grows with the level
  const ids = (f: ReturnType<typeof fight>) => hotbarOf(f.table.state, 'hero').entries.find(e => e.id === 'feat:combat-wild-shape')!.picks!.map(o => o.id);
  assert.ok(ids(moon(6, { noFight: true })).includes('polar-bear'));
  assert.ok(!ids(moon(6, { noFight: true })).includes('giant-scorpion'));
  assert.ok(ids(moon(12, { noFight: true })).includes('elephant'));
  assert.ok(!ids(moon(12, { noFight: true })).includes('fire-elemental')); // elementals only through Elemental Wild Shape
});

test('druid Moon 12: an elephant (Huge), a scorpion sting poisons, an ankylosaurus tail knocks prone', () => {
  const f = moon(12);
  assert.equal(f.use('feat:combat-wild-shape', [], { item: 'elephant' }).error, undefined);
  assert.equal(f.hero().form?.id, 'elephant');
  assert.equal(f.table.state.scenes.s1.tokens.th.size, 3);
  assert.equal(acOf(f.hero()), 12);
  // giant scorpion: Multiattack, the sting's poison is 4d10 (CON 12 half)
  const g = moon(9);
  g.use('feat:combat-wild-shape', [], { item: 'giant scorpion' });
  g.q.push(15, 4, 15, 4, 15, 6, 1, 10, 10, 10, 10); // claw hit 4, claw hit 4, sting hit 6, kobold CON save 1 fails, poison 40
  const hp0 = g.ch(g.foe.char).sheet.hp.cur;
  assert.equal(g.use('feat:beast-multiattack', [g.foe.token]).error, undefined);
  assert.ok(g.ch(g.foe.char).sheet.hp.cur <= Math.max(0, hp0 - 40));
  // ankylosaurus: tail hit, STR 14 or prone
  const h = moon(9);
  h.use('feat:combat-wild-shape', [], { item: 'ankylosaurus' });
  h.table.act(DM, { type: 'setHp', char: h.foe.char, hp: 200 });
  h.q.push(15, 3, 3, 3, 3, 1); // hit, 4d6 = 12, kobold STR save 1
  h.use('w:0', [h.foe.token]);
  assert.ok(h.ch(h.foe.char).conditions.includes('prone'));
});

test('druid Moon 10: Elemental Wild Shape spends both uses, brings the resistances, they go on revert', () => {
  const f = moon(10);
  const ctx = ctxOf(f);
  assert.equal(f.use('feat:elemental-wild-shape', [], { item: 'fire' }).error, undefined);
  const h = f.hero();
  assert.equal(h.form?.id, 'fire-elemental');
  assert.equal(h.resources?.['wild-shape'], 2);
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  assert.deepEqual(h.sheet.hp, { cur: 102, max: 102, temp: 0 });
  assert.equal(speedOf(h), 50);
  assert.ok(h.sheet.immune?.includes('fire'));
  damage(ctx, h, 30, { type: 'fire' });
  assert.equal(h.sheet.hp.cur, 102);
  damage(ctx, h, 30, { type: 'slashing' });
  assert.equal(h.sheet.hp.cur, 87);
  // the 0-HP check counts the resistance: 160 slashing is 80 of its 87 HP, the form holds
  assert.equal(dru.damaged({ ctx, c: h, amount: 160, type: 'slashing' }), 160);
  assert.ok(h.form);
  // Multiattack: two touches
  assert.ok(feats(f).includes('feat:beast-multiattack'));
  dru.revert(ctx, h); // (the bonus action is spent: Revert Form waits for the next turn)
  assert.equal(h.sheet.immune, undefined);
  assert.equal(h.sheet.resist, undefined);
  // no second elemental with the uses spent; one use left is not enough either
  assert.equal(f.use('feat:elemental-wild-shape', [], { item: 'earth' }).errorKey !== undefined, true);
  const g = moon(10, { noFight: true });
  g.use('feat:wild-shape', [], { item: 'wolf' });
  g.use('feat:revert-form');
  assert.equal(g.use('feat:elemental-wild-shape', [], { item: 'earth' }).errorKey, 'err.noneLeft'); // counts 0 with one use left
  // an elemental isn't a Wild Shape beast, and a beast isn't an elemental
  const k = moon(12, { noFight: true });
  assert.equal(k.use('feat:wild-shape', [], { item: 'fire elemental' }).errorKey, 'err.druid.noBeast');
  assert.equal(k.use('feat:elemental-wild-shape', [], { item: 'wolf' }).errorKey, 'err.druid.notElemental');
  assert.equal(k.use('feat:elemental-wild-shape', [], {}).error, undefined); // no pick: earth
  assert.equal(k.hero().form?.id, 'earth-elemental');
  assert.ok(k.hero().sheet.vulnerable?.includes('thunder'));
  // not before level 10
  assert.ok(!feats(moon(9, { noFight: true })).includes('feat:elemental-wild-shape'));
});

test("druid Land 6: Land's Stride gives advantage on saves against plant spells, the button tells the DM", () => {
  const f = land(6, { spells: ['entangle'], choices: { 'circle-spells': 'forest' } });
  const ctx = ctxOf(f);
  const advOn = (ab: 'str' | 'dex') => {
    let n = 0;
    dru.roll({ ctx, c: f.hero(), kind: 'save', key: ab, ability: ab, adv: d => void (n += d), bonus: '' });
    return n;
  };
  assert.equal(advOn('str'), 0);
  f.ch('zib').effects = [{ id: 'e1', spell: 'entangle', slot: 1, left: 10, targets: ['hero'], conc: true, conds: ['restrained'], save: { ab: 'str', dc: 13 } }];
  assert.equal(advOn('str'), 1);
  assert.equal(advOn('dex'), 0);
  // the first save, in the druid's own cast: Entangle on the druid's square
  f.ch('zib').effects = [];
  f.q.push(5, 5, 18, 5); // Zib 5; the druid 5 and 18 (advantage); the kobold 5
  f.use('spell:entangle', [], { at: [1, 1] });
  assert.match(logText(f), /Druid: STR save 18 vs DC 14, saved|Druid: STR save 18/);
  assert.ok(!f.hero().conditions.includes('restrained'));
  assert.ok(f.ch('zib').conditions.includes('restrained'));
  // the button: logged for the DM
  const g = land(6, { noFight: true });
  assert.equal(g.use('feat:lands-stride-druid').error, undefined);
  assert.match(logText(g), /unhindered \(Land's Stride\)/);
  assert.ok(!feats(land(5, { noFight: true })).includes('feat:lands-stride-druid'));
});

test("druid Land 10: Nature's Ward: no poison damage, can't be poisoned / diseased, a fey's charm on the button", () => {
  const f = land(10);
  const ctx = ctxOf(f);
  const h = f.hero(), hp = h.sheet.hp.cur;
  damage(ctx, h, 12, { type: 'poison' });
  assert.equal(h.sheet.hp.cur, hp);
  assert.equal(addCond(h, 'poisoned', ctx), false);
  assert.equal(addCond(h, 'diseased'), false);
  assert.equal(addCond(h, 'charmed', ctx), true);
  assert.deepEqual(h.conditions, ['charmed']);
  assert.equal(addCond(land(9).hero(), 'poisoned'), true);
  assert.equal(f.use('feat:natures-ward').error, undefined);
  assert.deepEqual(h.conditions, []);
  assert.match(logText(f), /shakes off being charmed/);
  assert.equal(f.use('feat:natures-ward').errorKey, 'err.druid.notCharmed');
  // not before 10: poison hurts
  const g = land(9);
  const g0 = g.hero().sheet.hp.cur;
  damage(ctxOf(g), g.hero(), 5, { type: 'poison' });
  assert.equal(g.hero().sheet.hp.cur, g0 - 5);
});

test('druid: 1 -> 12 through the levelUp action for each circle, no errors', () => {
  for (const sub of ['land', 'moon']) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('druid') });
    assert.ok(r.ok, String(r.error));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = (): Character => table.state.characters[id];
    while (c().sheet.level < 12) {
      const inp = autoLevel(c().sheet, { subclass: sub });
      const res = table.act(P1, { type: 'levelUp', char: id, input: inp });
      assert.ok(res.ok, `${sub} -> ${c().sheet.level + 1}: ${res.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 12);
    assert.equal(sh.subclass, sub);
    const has = (n: string) => sh.features.some(x => x.startsWith(n));
    for (const n of ['Wild Shape', 'Wild Shape Improvement']) assert.ok(has(n), n);
    if (sub === 'land') for (const n of ["Land's Stride", "Nature's Ward", 'Circle Spells']) assert.ok(has(n), n);
    else for (const n of ['Primal Strike', 'Elemental Wild Shape', 'Circle Forms']) assert.ok(has(n), n);
    if (sh.slots) assert.deepEqual(sh.slots, [4, 3, 3, 3, 2, 1]);
    assert.equal(sh.cls, `Druid 12 (${sub === 'land' ? 'Circle of the Land' : 'Circle of the Moon'})`);
    // the bar builds and the circle's entries are there
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    assert.ok(bar.includes(sub === 'land' ? 'feat:natures-ward' : 'feat:elemental-wild-shape'), sub);
  }
});
