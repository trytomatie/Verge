// Cleric, PHB levels 13-20: Destroy Undead CR 3 / 4, Divine Strike 2d8, three Channel Divinity uses, Divine
// Intervention always answered at 20, every domain's 17th-level feature, one Channel Divinity pool with a
// paladin; and a 1 -> 20 level-up through the table for every domain.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DM, P1, fight } from './helper.ts'; // first: it loads the engine in the right order
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { channelUses, destroyCr, strikeDice } from '../../shared/classes/cleric.ts';
import { CLASSES, setClasses } from '../../shared/classes/index.ts';
import { levelOffer } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { damage, rollMods } from '../../server/rules/core.ts';
import { makeState } from '../fixture.ts';

const err = (r: unknown) => (r as { error?: string }).error ?? '';
const entry = (t: { table: { state: GameState } }, id: string) => hotbarOf(t.table.state, 'hero').entries.find(e => e.id === id);
const ctxOf = (state: GameState) => ({ state, actor: DM, rng: () => 1, emit: () => {}, log: () => ({}) }) as unknown as Ctx;

test('cleric 13-20: data (levels, texts in both languages, Destroy Undead, Divine Strike, Channel Divinity)', () => {
  const c = CLASSES.cleric;
  const all = [...c.features, ...c.subclasses.flatMap(s => s.features)];
  const lv = Object.fromEntries(all.map(f => [f.id, f.level]));
  assert.equal(lv['divine-intervention-20'], 20);
  for (const id of ['visions-of-the-past', 'supreme-healing', 'corona-of-light', 'master-of-nature', 'stormborn', 'improved-duplicity', 'avatar-of-battle']) assert.equal(lv[id], 17, id);
  for (const s of c.subclasses) assert.ok(s.features.some(f => f.level === 17), `${s.id}: a 17th-level feature`);
  for (const f of all) for (const k of [`hb.${f.id}`, `hb.${f.id}.text`]) assert.ok(c.en[k] && c.de[k], k);
  assert.deepEqual([13, 14, 16, 17, 20].map(destroyCr), [2, 3, 3, 4, 4]);
  assert.deepEqual([13, 14].map(strikeDice), [1, 2]);
  assert.deepEqual([17, 18, 20].map(channelUses), [2, 3, 3]);
  const t = fight('cleric', 18, { subclass: 'life', noFight: true });
  assert.deepEqual(entry(t, 'feat:turn-undead')?.uses, { left: 3, max: 3 });
  assert.deepEqual(statsOf(t.hero()).slotsMax, [4, 3, 3, 3, 3, 1, 1, 1, 1]);
  assert.match(entry(t, 'feat:divine-intervention')!.text!, /18/);
});

test('cleric 20: Divine Intervention always succeeds', () => {
  const t = fight('cleric', 20, { subclass: 'life' });
  t.q.push(99);
  assert.deepEqual(t.use('feat:divine-intervention').data, { roll: 99, success: true });
  const u = fight('cleric', 19, { subclass: 'life' });
  u.q.push(99);
  assert.deepEqual(u.use('feat:divine-intervention').data, { roll: 99, success: false });
});

test('cleric: Supreme Healing (Life 17) heals with the dice at their maximum, upcast dice too', () => {
  const t = fight('cleric', 17, { subclass: 'life', spells: ['cure wounds'] });
  const zib = () => t.ch('zib');
  zib().sheet.hp = { cur: 1, max: 60, temp: 0 };
  t.q.push(1, 1, 1);
  // 1d8 at its max (8) + WIS 3 + Disciple of Life (2 + 1)
  assert.equal(err(t.use('spell:cure wounds', ['tz'])), '');
  assert.equal(zib().sheet.hp.cur, 1 + 8 + 3 + 3);
  // a 2nd-level slot: 2d8 = 16, Disciple of Life 2 + 2
  const u = fight('cleric', 17, { subclass: 'life', spells: ['cure wounds'] });
  u.ch('zib').sheet.hp = { cur: 1, max: 60, temp: 0 };
  u.q.push(1, 1, 1);
  assert.equal(err(u.use('spell:cure wounds', ['tz'], { slot: 2 })), '');
  assert.equal(u.ch('zib').sheet.hp.cur, 1 + 16 + 3 + 4);
  // without the feature the dice roll
  const v = fight('cleric', 16, { subclass: 'life', spells: ['cure wounds'] });
  v.ch('zib').sheet.hp = { cur: 1, max: 60, temp: 0 };
  v.q.push(1);
  v.use('spell:cure wounds', ['tz']);
  assert.equal(v.ch('zib').sheet.hp.cur, 1 + 1 + 3 + 3);
});

test('cleric: Corona of Light (Light 17): foes within 60 ft save with disadvantage against fire and radiant spells', () => {
  const t = fight('cleric', 17, { subclass: 'light' });
  const s = t.table.state, ctx = ctxOf(s);
  const advs = (id: string, spell: string) => rollMods(ctx, s.characters[id], 'save', 'dex', undefined, { spell }).advs;
  assert.deepEqual(advs(t.foe.char, 'sacred flame'), []);
  assert.equal(entry(t, 'feat:corona-of-light')?.cost, 'action');
  assert.deepEqual(t.use('feat:corona-of-light').data, { corona: true, ft: 60 });
  assert.ok(t.hero().conditions.includes('corona'));
  assert.deepEqual(advs(t.foe.char, 'sacred flame'), [-1]);
  assert.deepEqual(advs(t.foe.char, 'fireball'), [-1]);
  assert.deepEqual(advs(t.foe.char, 'cure wounds'), [], 'not for other spells');
  assert.deepEqual(rollMods(ctx, s.characters[t.foe.char], 'save', 'dex').advs, [], 'not without a spell');
  assert.deepEqual(advs('zib', 'sacred flame'), [], 'not for friends');
  // out of reach: the kobold 13 squares away
  const kt = Object.values(s.scenes.s1.tokens).find(x => x.charId === t.foe.char)!;
  kt.x = 14;
  assert.deepEqual(advs(t.foe.char, 'sacred flame'), []);
  kt.x = 2;
  // a minute, then it fades
  for (let i = 0; i < 10; i++) t.table.act(DM, { type: 'nextTurn' }), t.table.act(DM, { type: 'nextTurn' }), t.table.act(DM, { type: 'nextTurn' });
  assert.ok(!t.hero().conditions.includes('corona'));
  // used again: it ends
  const u = fight('cleric', 17, { subclass: 'light' });
  u.use('feat:corona-of-light');
  u.table.act(DM, { type: 'nextTurn' }), u.table.act(DM, { type: 'nextTurn' }), u.table.act(DM, { type: 'nextTurn' });
  assert.deepEqual(u.use('feat:corona-of-light').data, { corona: false });
  assert.ok(!u.hero().conditions.includes('corona'));
});

test('cleric: Improved Duplicity (Trickery 17) makes four doubles; they move together and all count for advantage', () => {
  const t = fight('cleric', 17, { subclass: 'trickery' });
  const sc = () => t.table.state.scenes.s1;
  const dups = () => Object.values(sc().tokens).filter(x => x.id.startsWith('dup-hero')).sort((a, b) => a.id.localeCompare(b.id));
  assert.equal(err(t.use('feat:invoke-duplicity', [], { at: [3, 4] })), '');
  assert.equal(dups().length, 4);
  assert.ok(dups().some(d => d.x === 3 && d.y === 4));
  const before = dups().map(d => [d.x, d.y]);
  assert.equal(err(t.use('feat:duplicity-move', [], { at: [3, 5] })), '');
  assert.deepEqual(dups().map(d => [d.x, d.y]), before.map(([x, y]) => [x, y + 1]));
  // a 16th-level trickster still makes one
  const u = fight('cleric', 16, { subclass: 'trickery' });
  u.use('feat:invoke-duplicity', [], { at: [3, 4] });
  assert.equal(Object.keys(u.table.state.scenes.s1.tokens).filter(k => k.startsWith('dup-hero')).length, 1);
  // a rest clears them all
  t.table.act(DM, { type: 'endCombat' });
  t.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(dups().length, 0);
});

test('cleric: Avatar of Battle (War 17) halves bludgeoning, piercing and slashing that is not from a spell', () => {
  const t = fight('cleric', 17, { subclass: 'war' });
  const ctx = ctxOf(t.table.state), hp = () => t.hero().sheet.hp.cur;
  let was = hp();
  damage(ctx, t.hero(), 10, { type: 'slashing' });
  assert.equal(was - hp(), 5);
  was = hp();
  damage(ctx, t.hero(), 10, { type: 'slashing', spell: true });
  assert.equal(was - hp(), 10, 'spell damage is not resisted');
  was = hp();
  damage(ctx, t.hero(), 10, { type: 'fire' });
  assert.equal(was - hp(), 10);
  // not stacked with the sheet's own resistance
  t.hero().sheet.resist = ['piercing'];
  was = hp();
  damage(ctx, t.hero(), 10, { type: 'piercing' });
  assert.equal(was - hp(), 5);
  const u = fight('cleric', 16, { subclass: 'war' });
  const w = u.hero().sheet.hp.cur;
  damage(ctxOf(u.table.state), u.hero(), 10, { type: 'slashing' });
  assert.equal(w - u.hero().sheet.hp.cur, 10);
});

test('cleric / paladin: one Channel Divinity pool (a cleric option spends the paladin options too)', () => {
  const t = fight('cleric', 9, {
    subclass: 'life',
    mut: s => setClasses(s.characters.hero.sheet, [{ id: 'cleric', level: 6, subclass: 'life' }, { id: 'paladin', level: 3, subclass: 'devotion' }]),
  });
  assert.deepEqual(entry(t, 'feat:turn-undead')?.uses, { left: 2, max: 2 });
  assert.ok(entry(t, 'feat:sacred-weapon'));
  assert.equal(err(t.use('feat:turn-undead')), '');
  assert.deepEqual(entry(t, 'feat:turn-undead')?.uses, { left: 1, max: 2 });
  assert.equal(t.hero().resources?.['sacred-weapon'], 1, 'the paladin option counts the use');
});

test('cleric: levels 1 -> 20 through the normal level-up for every domain', () => {
  for (const sub of CLASSES.cleric.subclasses) {
    const table = createTable(makeState(), { rng: () => 5 });
    const made = table.act(DM, { type: 'createCharacter', input: starterBuild('cleric', { subclass: sub.id }) });
    assert.ok(made.ok, `${sub.id}: ${made.error}`);
    const id = (made.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = () => table.state.characters[id];
    while (c().sheet.level < 20) {
      const input = autoLevel(c().sheet);
      assert.ok(levelOffer(c().sheet, input.subclass, input.choices), `${sub.id} offer at ${c().sheet.level + 1}`);
      const r = table.act(P1, { type: 'levelUp', char: id, input });
      assert.ok(r.ok, `${sub.id} -> ${c().sheet.level + 1}: ${r.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 20);
    assert.equal(sh.subclass, sub.id);
    assert.ok(sh.features.includes('Divine Intervention Improvement'), sub.id);
    for (const f of sub.features.filter(f => f.level > 3)) assert.ok(sh.features.includes(f.name), `${sub.id}: ${f.name}`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
    const bar = hotbarOf(table.state, id).entries;
    assert.deepEqual(bar.find(e => e.id === 'feat:turn-undead')?.uses, { left: 3, max: 3 }, sub.id);
    if (sub.id === 'light') assert.ok(bar.some(e => e.id === 'feat:corona-of-light'));
  }
});
