// Cleric, PHB levels 4-12: Destroy Undead, Divine Intervention, domain spells of 5/7/9, slots up to 6th level,
// every domain's 6th- and 8th-level feature; and a 1 -> 12 level-up through the table for every domain.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DM, P1, fight } from './helper.ts'; // first: it loads the engine in the right order
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { destroyCr } from '../../shared/classes/cleric.ts';
import { CLASSES, alwaysPrepared } from '../../shared/classes/index.ts';
import { levelOffer } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { damage } from '../../server/rules/core.ts';
import { preparation } from '../../server/rules/classes/cleric.ts';
import { makeState } from '../fixture.ts';

const entry = (t: { table: { state: GameState } }, id: string) => hotbarOf(t.table.state, 'hero').entries.find(e => e.id === id);
const ctxOf = (state: GameState) => ({ state, actor: DM, rng: () => 1, emit: () => {}, log: () => ({}) }) as unknown as Ctx;
const kobAs = (type: string, cr?: string) => (s: GameState) => void Object.assign(s.library.kob, { type, cr });
const hp = (t: ReturnType<typeof fight>, id: string) => t.ch(id).sheet.hp.cur;

test('cleric 4-12: data (features by level, Channel Divinity uses, slots up to 6th, domain spells at 5/7/9)', () => {
  const c = CLASSES.cleric;
  const lv = Object.fromEntries([...c.features, ...c.subclasses.flatMap(s => s.features)].map(f => [f.id, f.level]));
  assert.deepEqual([lv['destroy-undead'], lv['divine-intervention'], lv['read-thoughts'], lv['blessed-healer'], lv['improved-flare'], lv['dampen-elements']], [5, 10, 6, 6, 6, 6]);
  for (const s of c.subclasses) {
    assert.ok(s.features.some(f => f.level === 6), `${s.id}: a 6th-level feature`);
    assert.ok(s.features.some(f => f.level === 8), `${s.id}: an 8th-level feature`);
    const sh = { classId: 'cleric', subclass: s.id, level: 9 } as never;
    assert.equal(alwaysPrepared(sh).length, s.id === 'light' ? 11 : 10, `${s.id}: domain spells to 9`);
  }
  assert.deepEqual([4, 5, 8, 11, 14].map(destroyCr), [0, 0.5, 1, 2, 3]);
  assert.deepEqual([4, 10].map(L => c.spellcasting!.cantrips(L)), [4, 5]);
  const t = fight('cleric', 12, { subclass: 'life', noFight: true });
  assert.deepEqual(statsOf(t.hero()).slotsMax, [4, 3, 3, 3, 2, 1]);
  assert.deepEqual(entry(t, 'feat:turn-undead')?.uses, { left: 2, max: 2 });
  assert.ok(entry(t, 'spell:revivify') && entry(t, 'spell:beacon of hope'));
  assert.ok(entry(t, 'spell:death ward') && entry(t, 'spell:mass cure wounds') && entry(t, 'spell:raise dead'));
  assert.ok(entry(t, 'feat:divine-intervention'));
  // the preparation screen offers the cleric list up to 6th level, domain spells kept apart
  const p = preparation(t.hero());
  assert.ok(['banishment', 'greater restoration', 'heal'].every(k => p.options.includes(k)), 'cleric spells of 4th-6th level');
  assert.ok(!p.options.includes('mass cure wounds') && p.always.includes('mass cure wounds'));
});

test('cleric: levels 1 -> 12 through the normal level-up for every domain', () => {
  for (const sub of CLASSES.cleric.subclasses) {
    const table = createTable(makeState(), { rng: () => 5 });
    const made = table.act(DM, { type: 'createCharacter', input: starterBuild('cleric', { subclass: sub.id }) });
    assert.ok(made.ok, `${sub.id}: ${made.error}`);
    const id = (made.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    while (c().sheet.level < 12) {
      const input = autoLevel(c().sheet);
      assert.ok(levelOffer(c().sheet, input.subclass, input.choices), `${sub.id} offer at ${c().sheet.level + 1}`);
      const r = table.act(P1, { type: 'levelUp', char: id, input });
      assert.ok(r.ok, `${sub.id} -> ${c().sheet.level + 1}: ${r.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 12);
    assert.equal(sh.subclass, sub.id);
    for (const n of ['Destroy Undead', 'Divine Intervention']) assert.ok(sh.features.includes(n), `${sub.id}: ${n}`);
    for (const f of sub.features.filter(f => f.level > 3 && f.level <= 12)) assert.ok(sh.features.includes(f.name), `${sub.id}: ${f.name}`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 2, 1]);
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    assert.ok(bar.includes('feat:divine-intervention') && bar.includes('feat:turn-undead'), sub.id);
  }
});

test('cleric: Destroy Undead destroys low-CR undead that fail against Turn Undead; others are only turned', () => {
  const t = fight('cleric', 5, { subclass: 'life', mut: kobAs('undead', '1/4') });
  t.q.push(5); // 5 vs DC 14
  assert.deepEqual(t.use('feat:turn-undead').data, { turned: [], destroyed: ['Kobold'] });
  const kob = t.ch(t.foe.char);
  assert.ok(kob.conditions.includes('dead') && !kob.conditions.includes('turned'));
  const u = fight('cleric', 5, { subclass: 'life', mut: kobAs('undead', '2') });
  u.q.push(5);
  assert.deepEqual(u.use('feat:turn-undead').data, { turned: ['Kobold'] });
  const n = fight('cleric', 5, { subclass: 'life', mut: kobAs('undead') }); // no CR known: only turned
  n.q.push(5);
  assert.deepEqual(n.use('feat:turn-undead').data, { turned: ['Kobold'] });
});

test('cleric: Divine Intervention: d100 up to the level succeeds, once a long rest', () => {
  const t = fight('cleric', 10, { subclass: 'life' });
  t.q.push(10);
  assert.deepEqual(t.use('feat:divine-intervention', [], { item: 'heal the village' }).data, { roll: 10, success: true, ask: 'heal the village' });
  assert.equal(t.use('feat:divine-intervention').errorKey, 'err.noneLeft');
  t.table.act(DM, { type: 'endCombat' });
  t.table.act(DM, { type: 'rest', kind: 'long' });
  t.q.push(11);
  assert.equal((t.use('feat:divine-intervention').data as { success: boolean }).success, false);
  assert.ok(!entry(fight('cleric', 9, { noFight: true }), 'feat:divine-intervention'));
});

test('cleric: Divine Strike: once a turn, radiant (Life) on its own, the weapon type (War), the least-resisted element (Nature)', () => {
  const t = fight('cleric', 8, { subclass: 'life' });
  t.q.push(15, 5, 7); // hit, 1d8 = 5, Divine Strike 1d8 = 7
  t.use('w:0', [t.foe.token]);
  assert.equal(hp(t, t.foe.char), 30 - 5 - 7);
  assert.ok(t.table.state.log.some(e => /Divine Strike: Kobold takes 7 radiant/.test(e.text)));
  const w = fight('cleric', 8, { subclass: 'war' });
  w.q.push(15, 5, 7, 15, 4); // the hit with both d8s in one roll; War Priest's hit: no second strike
  w.use('w:0', [w.foe.token]);
  assert.equal(hp(w, w.foe.char), 18);
  w.use('feat:war-priest', [w.foe.token]);
  assert.equal(hp(w, w.foe.char), 14);
  const n = fight('cleric', 8, { subclass: 'nature', mut: s => (s.library.kob.sheet.resist = ['cold']) });
  n.q.push(15, 5, 6);
  n.use('w:0', [n.foe.token]);
  assert.ok(n.table.state.log.some(e => /takes 6 fire/.test(e.text)));
  assert.equal(hp(n, n.foe.char), 19);
  // not before level 8
  const l7 = fight('cleric', 7, { subclass: 'life' });
  l7.q.push(15, 5, 7);
  l7.use('w:0', [l7.foe.token]);
  assert.equal(hp(l7, l7.foe.char), 25);
});

test('cleric: Potent Spellcasting adds WIS to cleric cantrip damage', () => {
  const t = fight('cleric', 8, { subclass: 'knowledge', spells: ['sacred flame'] });
  t.q.push(4, 4, 1); // 2d8 = 8 (+3), DEX save 1 fails
  t.use('spell:sacred flame', [t.foe.token]);
  assert.equal(hp(t, t.foe.char), 30 - 11);
  const l = fight('cleric', 7, { subclass: 'light', spells: ['sacred flame'] });
  l.q.push(4, 4, 1);
  l.use('spell:sacred flame', [l.foe.token]);
  assert.equal(hp(l, l.foe.char), 30 - 8);
});

test('cleric (Life): Blessed Healer heals the cleric when a spell heals someone else', () => {
  const t = fight('cleric', 6, { subclass: 'life', mut: s => (s.characters.zib.sheet.hp.cur = 1) });
  t.hero().sheet.hp.cur = 10;
  t.q.push(4);
  t.use('spell:cure wounds', ['tz']);
  assert.equal(hp(t, 'hero'), 10 + 3);
  t.table.state.combat!.economy.hero.action = true;
  t.q.push(4);
  t.use('spell:cure wounds', ['th']); // on yourself: Disciple of Life only
  assert.equal(hp(t, 'hero'), 13 + 4 + 3 + 3);
});

test('cleric (Light): Improved Flare shields an ally attacked within 30 ft', () => {
  const t = fight('cleric', 6, { subclass: 'light' });
  t.q.push(15, 3); // disadvantage on the kobold's attack on Zib
  const r = t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['tz'] });
  assert.equal((r.data as { hit: boolean }).hit, false);
  assert.equal(t.hero().resources?.['warding-flare'], 1);
  const l5 = fight('cleric', 5, { subclass: 'light' });
  l5.q.push(15, 3, 1);
  assert.equal((l5.table.act(DM, { type: 'use', char: l5.foe.char, action: 'w:0', targets: ['tz'] }).data as { hit: boolean }).hit, true);
});

test('cleric (Nature): Dampen Elements halves elemental damage near the cleric with its reaction', () => {
  const t = fight('cleric', 6, { subclass: 'nature', mut: s => (s.characters.zib.sheet.hp = { cur: 20, max: 20, temp: 0 }) });
  damage(ctxOf(t.table.state), t.ch('zib'), 10, { type: 'fire' });
  assert.equal(hp(t, 'zib'), 15);
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  damage(ctxOf(t.table.state), t.ch('zib'), 10, { type: 'fire' }); // reaction spent
  assert.equal(hp(t, 'zib'), 5);
  const s = fight('cleric', 6, { subclass: 'nature' });
  damage(ctxOf(s.table.state), s.hero(), 4, { type: 'slashing' });
  assert.equal(s.table.state.combat!.economy.hero.reaction, true);
});

test('cleric (Tempest): Thunderbolt Strike pushes what lightning hurts 10 ft away', () => {
  const t = fight('cleric', 6, { subclass: 'tempest' });
  t.q.push(15, 5, 5, 2, 2); // the kobold hits; Wrath: 10 lightning, save fails
  t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['th'] });
  const tok = t.table.state.scenes.s1.tokens[t.foe.token];
  assert.deepEqual([tok.x, tok.y], [4, 1]);
  assert.ok(t.table.state.log.some(e => /hurled 10 ft/.test(e.text)));
});

test('cleric (Trickery): Cloak of Shadows: invisible until the end of the next turn or an attack', () => {
  const t = fight('cleric', 6, { subclass: 'trickery' });
  assert.equal(t.use('feat:cloak-of-shadows-trickery').ok, true);
  assert.ok(t.hero().conditions.includes('invisible'));
  assert.equal(entry(t, 'feat:invoke-duplicity')?.uses?.left, 1); // one pool of 2
  t.table.act(DM, { type: 'nextTurn' }); // end of this turn: still hidden
  assert.ok(t.hero().conditions.includes('invisible'));
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' }); // the hero's next turn
  t.use('w:0', [t.foe.token]);
  assert.ok(!t.hero().conditions.includes('invisible'));
  const u = fight('cleric', 6, { subclass: 'trickery' });
  u.use('feat:cloak-of-shadows-trickery');
  for (let i = 0; i < 4; i++) u.table.act(DM, { type: 'nextTurn' }); // through the end of the next turn
  assert.ok(!u.hero().conditions.includes('invisible'));
});

test("cleric (War): War God's Blessing turns a near miss into a hit (readied by players, its reaction)", () => {
  const online = (s: GameState) => void (s.players.p1.online = true);
  const t = fight('cleric', 6, { subclass: 'war', mut: online });
  t.q.push(5); // 5 + 3 = 8 vs AC 12: a miss, the player hasn't readied it
  assert.equal((t.use('w:0', [t.foe.token]).data as { hit: boolean }).hit, false);
  const r = fight('cleric', 6, { subclass: 'war', mut: online });
  assert.deepEqual(r.use('feat:war-gods-blessing').data, { ready: true });
  r.q.push(5);
  assert.equal((r.use('w:0', [r.foe.token]).data as { hit: boolean }).hit, true);
  assert.equal(r.table.state.combat!.economy.hero.reaction, false);
  assert.equal(entry(r, 'feat:war-gods-blessing')?.uses?.left, 1);
  assert.ok(!r.hero().resources?._wgb);
  // an AI-played (offline) cleric uses it by itself
  const a = fight('cleric', 6, { subclass: 'war' });
  a.q.push(5);
  assert.equal((a.use('w:0', [a.foe.token]).data as { hit: boolean }).hit, true);
});

test('cleric (Knowledge): Read Thoughts (WIS save), then a Suggestion without a save; damage ends it', () => {
  const t = fight('cleric', 6, { subclass: 'knowledge' });
  assert.equal(t.use('feat:read-thoughts-suggest', [t.foe.token]).errorKey, 'err.cleric.notRead');
  t.q.push(3);
  assert.deepEqual(t.use('feat:read-thoughts', [t.foe.token]).data, { target: 'Kobold', read: true });
  const kob = t.ch(t.foe.char);
  assert.ok(kob.conditions.includes('read-thoughts'));
  t.table.state.combat!.economy.hero.action = true;
  assert.equal(t.use('feat:read-thoughts-suggest', [t.foe.token]).ok, true);
  assert.ok(kob.conditions.includes('charmed') && !kob.conditions.includes('read-thoughts'));
  damage(ctxOf(t.table.state), kob, 1);
  assert.ok(!kob.conditions.includes('charmed'));
});
