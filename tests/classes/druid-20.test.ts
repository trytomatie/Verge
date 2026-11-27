// Druid, PHB levels 13-20: Timeless Body, Beast Spells (spells in Wild Shape, no material components), Archdruid
// (unlimited Wild Shape, no V/S components); Circle of the Land's Nature's Sanctuary, Circle of the Moon's Thousand
// Forms (Alter Self at will); and a 1 -> 20 level-up per circle through the table's levelUp action.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DM, P1, fight } from './helper.ts'; // first: it loads the engine in the right order
import { druid } from '../../shared/classes/druid.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { SPELLS, innateOf, statsOf } from '../../shared/spells.ts';
import type { Character } from '../../shared/types.ts';
import * as dru from '../../server/rules/classes/druid.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { makeState } from '../fixture.ts';

const err = (r: unknown) => (r as { error?: string }).error ?? '';
const bar = (f: ReturnType<typeof fight>) => hotbarOf(f.table.state, 'hero').entries;
const uses = (f: ReturnType<typeof fight>) => bar(f).find(e => e.id === 'feat:wild-shape' || e.id === 'feat:revert-form')!;

test('druid 13-20 data: features at their levels, texts in both languages, Thousand Forms as an innate spell', () => {
  const all = [...druid.features, ...druid.subclasses.flatMap(s => s.features)];
  const lvl = Object.fromEntries(all.map(f => [f.id, f.level]));
  assert.deepEqual([lvl['timeless-body-druid'], lvl['beast-spells'], lvl.archdruid, lvl['natures-sanctuary'], lvl['thousand-forms']], [18, 18, 20, 14, 14]);
  for (const f of all) for (const d of [druid.en, druid.de]) assert.ok(d[`hb.${f.id}`] && d[`hb.${f.id}.text`], f.id);
  assert.deepEqual(Object.keys(druid.en).sort(), Object.keys(druid.de).sort());
  assert.ok(SPELLS['alter self']);
  const sh = (L: number, sub: string) => fight('druid', L, { subclass: sub, noFight: true }).hero().sheet;
  assert.equal(innateOf(sh(14, 'moon'), 'alter self'), 0, 'at will');
  assert.equal(innateOf(sh(13, 'moon'), 'alter self'), undefined);
  assert.equal(innateOf(sh(20, 'land'), 'alter self'), undefined);
  assert.deepEqual(statsOf(fight('druid', 20, { subclass: 'land', noFight: true }).hero()).slotsMax, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
});

test('druid: Thousand Forms (Moon 14) casts Alter Self at will, but not in beast shape before Beast Spells', () => {
  const f = fight('druid', 14, { subclass: 'moon' });
  assert.ok(bar(f).some(e => e.id === 'spell:alter self'));
  assert.equal(err(f.use('spell:alter self', [], { note: 'gills' })), '');
  assert.equal(f.hero().resources?.slot2 || 0, 0, 'no slot spent');
  const g = fight('druid', 14, { subclass: 'moon' });
  assert.equal(err(g.use('feat:combat-wild-shape', [], { item: 'wolf' })), '');
  assert.match(err(g.use('spell:alter self', [], { note: 'gills' })), /beast shape/);
});

test('druid: Beast Spells (18) keeps the spells in Wild Shape, except those with material components', () => {
  const f = fight('druid', 18, { subclass: 'land', spells: ['healing word', 'goodberry'] });
  assert.equal(err(f.use('feat:wild-shape', [], { item: 'wolf' })), '');
  assert.ok(f.hero().form);
  assert.ok(bar(f).some(e => e.id === 'spell:healing word'), 'the spell stays on the bar');
  f.table.act(DM, { type: 'endCombat' }); // the action went on the shape
  assert.match(err(f.use('spell:goodberry')), /material/);
  f.hero().sheet.hp.cur -= 5;
  assert.equal(err(f.use('spell:healing word')), '');
  // revert: the druid's spells are still there
  f.use('feat:revert-form');
  assert.deepEqual(f.hero().sheet.spells, ['healing word', 'goodberry']);
  // level 17: spells put away
  const g = fight('druid', 17, { subclass: 'land', spells: ['healing word'] });
  g.use('feat:wild-shape', [], { item: 'wolf' });
  assert.ok(!bar(g).some(e => e.id === 'spell:healing word'));
});

test('druid: Archdruid (20) spends no Wild Shape uses, drops V and S components, allows material ones in beast shape', () => {
  const f = fight('druid', 20, { subclass: 'land', spells: ['goodberry'] });
  for (let i = 0; i < 3; i++) {
    assert.equal(err(f.use('feat:wild-shape', [], { item: 'wolf' })), '', `shape ${i + 1}`);
    assert.deepEqual(uses(f).id, 'feat:revert-form');
    f.table.act(DM, { type: 'endCombat' });
    f.use('feat:revert-form');
  }
  assert.deepEqual(uses(f).uses, { left: 2, max: 2 });
  f.use('feat:wild-shape', [], { item: 'wolf' });
  assert.equal(err(f.use('spell:goodberry')), '', 'material components in beast shape');
  // the components: V and S dropped for this cast (Silence can't stop it)
  const x = { ctx: {} as Ctx, c: f.hero(), me: {} as never, key: 'thunderwave', sp: SPELLS.thunderwave, targets: [], meta: undefined };
  dru.casting(x);
  assert.equal(x.sp.comp, '');
  const y = { ...x, key: 'goodberry', sp: SPELLS.goodberry };
  dru.casting(y);
  assert.equal(y.sp.comp, 'M');
  const z = { ...x, sp: SPELLS.thunderwave, c: fight('druid', 19, { subclass: 'land' }).hero() };
  dru.casting(z);
  assert.equal(z.sp.comp, 'V,S');
  // Moon: Elemental Wild Shape needs no uses either
  const m = fight('druid', 20, { subclass: 'moon' });
  assert.equal(err(m.use('feat:elemental-wild-shape', [], { item: 'fire' })), '');
  assert.equal(m.hero().resources?.['wild-shape'] || 0, 0);
});

test("druid: Nature's Sanctuary (Land 14): a beast attacking the druid saves or misses; a success makes it immune", () => {
  const beast = (L: number) => fight('druid', L, { subclass: 'land', mut: s => void Object.assign(s.library.kob, { type: 'beast' }) });
  const attack = (f: ReturnType<typeof fight>) => f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  const f = beast(14);
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  const hp = f.hero().sheet.hp.cur;
  f.q.push(15, 5); // attack 19 would hit; WIS save 5 vs DC 16 fails
  attack(f);
  assert.equal(f.hero().sheet.hp.cur, hp, 'the attack misses');
  assert.match(f.table.state.log.map(e => e.text).join('\n'), /Nature's Sanctuary/);
  // a success: the attack goes on, and the beast is immune from then on
  const g = beast(14);
  g.table.act(P1, { type: 'nextTurn' });
  g.table.act(DM, { type: 'nextTurn' });
  const hp2 = g.hero().sheet.hp.cur;
  g.q.push(15, 18, 3);
  attack(g);
  assert.ok(g.hero().sheet.hp.cur < hp2);
  assert.equal(g.ch(g.foe.char).resources?.['_sanctuary:hero'], 1);
  // not for creatures that aren't beasts or plants, nor before level 14
  for (const h of [fight('druid', 14, { subclass: 'land' }), beast(13)]) {
    h.table.act(P1, { type: 'nextTurn' });
    h.table.act(DM, { type: 'nextTurn' });
    const was = h.hero().sheet.hp.cur;
    h.q.push(15, 3);
    attack(h);
    assert.ok(h.hero().sheet.hp.cur < was);
  }
});

test('druid: 1 -> 20 through the levelUp action for each circle, no errors', () => {
  for (const sub of ['land', 'moon']) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('druid') });
    assert.ok(r.ok, String(r.error));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = (): Character => table.state.characters[id];
    while (c().sheet.level < 20) {
      const inp = autoLevel(c().sheet, { subclass: sub });
      const res = table.act(P1, { type: 'levelUp', char: id, input: inp });
      assert.ok(res.ok, `${sub} -> ${c().sheet.level + 1}: ${res.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 20);
    assert.equal(sh.subclass, sub);
    for (const n of ['Timeless Body', 'Beast Spells', 'Archdruid', sub === 'land' ? "Nature's Sanctuary" : 'Thousand Forms']) assert.ok(sh.features.includes(n), `${sub}: ${n}`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
    const ids = hotbarOf(table.state, id).entries.map(e => e.id);
    assert.ok(ids.includes('feat:wild-shape'));
    if (sub === 'moon') assert.ok(ids.includes('spell:alter self'));
  }
});
