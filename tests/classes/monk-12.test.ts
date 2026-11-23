// Monk, PHB levels 4-12: Slow Fall, Extra Attack, Stunning Strike, Ki-Empowered Strikes, Evasion, Stillness of
// Mind, Purity of Body, the tradition features at 6 and 11, the new disciplines and extra ki, and a full
// 1 -> 12 level-up through the table for each tradition.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { CLASSES } from '../../shared/classes/index.ts';
import { validateLevel } from '../../shared/create.ts';
import { buildEntries } from '../../shared/hotbar.ts';
import type { Character, GameState } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { hooks } from '../../server/rules/classes.ts';
import { addCond, applyHit } from '../../server/rules/core.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

type F = ReturnType<typeof fight>;
const ids = (f: F) => buildEntries(f.hero(), f.table.state).map(e => e.id);
const entry = (f: F, id: string) => buildEntries(f.hero(), f.table.state).find(e => e.id === id);
const kob = (f: F) => f.ch(f.foe.char);
const kobAttacks = (f: F) => f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
const zibCaster = (s: GameState) => Object.assign(s.characters.zib.sheet, { cls: 'Wizard 1', classId: 'wizard', level: 1, spells: ['Burning Hands'] });
const dark = (s: GameState) => void (s.scenes.s1.light = 'dark');

test('monk 4-12: features by level, texts in both languages', () => {
  const m = CLASSES.monk;
  const all = [...m.features, ...m.subclasses.flatMap(s => s.features)];
  const lv = (id: string) => all.find(f => f.id === id)?.level;
  const want: Record<string, number> = {
    'slow-fall': 4, 'extra-attack-monk': 5, 'stunning-strike': 5, 'ki-empowered-strikes': 6, 'evasion-monk': 7, 'stillness-of-mind': 7,
    'unarmored-movement-2': 9, 'purity-of-body': 10, 'wholeness-of-body': 6, tranquility: 11, 'shadow-step': 6, 'cloak-of-shadows': 11,
    'elemental-discipline-6': 6, 'elemental-discipline-11': 11, 'clench-of-the-north-wind': 6, 'gong-of-the-summit': 6,
    'flames-of-the-phoenix': 11, 'mist-stance': 11, 'ride-the-wind': 11,
  };
  for (const [id, l] of Object.entries(want)) assert.equal(lv(id), l, id);
  for (const f of all) for (const k of [`hb.${f.id}`, `hb.${f.id}.text`]) assert.ok(m.en[k] && m.de[k], k);
  assert.deepEqual(Object.keys(m.en).sort(), Object.keys(m.de).sort());
  assert.equal(m.unarmedDie!(11), 'd8');
  const { table } = fight('monk', 12, { noFight: true });
  assert.match(buildEntries(table.state.characters.hero, table.state).find(e => e.id === 'feat:martial-arts')!.text!, /d8/);
});

test('monk 1 -> 12 through grantLevel + levelUp, for every tradition', () => {
  const picks: Record<string, Record<number, Record<string, string>>> = {
    'four-elements': { 3: { 'disciple-of-the-elements': 'water-whip' }, 6: { 'elemental-discipline-6': 'gong-of-the-summit' }, 11: { 'elemental-discipline-11': 'flames-of-the-phoenix' } },
  };
  for (const sub of CLASSES.monk.subclasses.map(s => s.id)) {
    const table = createTable(makeState(), { rng: () => 4 });
    const r = table.act(DM, { type: 'createCharacter', input: starterBuild('monk') });
    assert.ok(r.ok, String(r.error));
    const id = (r.data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    for (let L = 2; L <= 12; L++) {
      const choices = picks[sub]?.[L];
      if (sub === 'four-elements' && L === 6) // a discipline already known isn't offered again
        assert.ok(validateLevel(c().sheet, autoLevel(c().sheet, { choices: { 'elemental-discipline-6': 'water-whip' } })));
      const res = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet, { ...(L === 3 ? { subclass: sub } : {}), ...(choices ? { choices } : {}) }) });
      assert.equal(res.error, undefined, `${sub} level ${L}: ${res.error}`);
      assert.equal(c().sheet.level, L);
    }
    const sh = c().sheet;
    assert.equal(sh.subclass, sub);
    for (const f of ['Slow Fall', 'Extra Attack', 'Stunning Strike', 'Evasion', 'Stillness of Mind', 'Purity of Body']) assert.ok(sh.features.includes(f), `${sub}: ${f}`);
    const bar = buildEntries(c(), table.state).map(e => e.id);
    const own = { 'open-hand': ['feat:wholeness-of-body'], shadow: ['feat:shadow-step', 'feat:cloak-of-shadows'], 'four-elements': ['feat:water-whip', 'feat:gong-of-the-summit', 'feat:flames-of-the-phoenix'] }[sub]!;
    for (const e of ['feat:stunning-strike', 'feat:stillness-of-mind', 'feat:slow-fall', ...own]) assert.ok(bar.includes(e), `${sub}: ${e}`);
  }
});

test('Extra Attack: two weapon attacks for one action from level 5, then the bonus unarmed strike', () => {
  const f = fight('monk', 5);
  assert.equal(f.use('w:0', [f.foe.token]).ok, true); // 10 + 6 hits for 3 + 3
  assert.equal(f.use('w:0', [f.foe.token]).ok, true);
  assert.equal(kob(f).sheet.hp.cur, 30 - 12);
  assert.ok(f.use('w:0', [f.foe.token]).error); // the action is spent
  assert.equal(f.use('feat:martial-arts', [f.foe.token]).ok, true);
  const g = fight('monk', 4);
  assert.equal(g.use('w:0', [g.foe.token]).ok, true);
  assert.ok(g.use('w:0', [g.foe.token]).error);
});

test('Stunning Strike: toggled on, the next melee hit spends 1 ki; stunned until the end of the monk\'s next turn', () => {
  const f = fight('monk', 5);
  assert.equal(entry(f, 'feat:stunning-strike')?.cost, 'free');
  assert.equal(f.use('feat:stunning-strike').ok, true);
  assert.ok(f.hero().conditions.includes('stunning strike'));
  f.q.push(15, 3, 1); // hit, 3 damage, CON save 1
  assert.equal(f.use('w:0', [f.foe.token]).ok, true);
  assert.ok(kob(f).conditions.includes('stunned'));
  assert.ok(!f.hero().conditions.includes('stunning strike'));
  assert.equal(f.hero().resources?.ki, 1);
  f.q.push(15, 3); // the second attack: not primed any more, no save, no ki
  f.use('w:0', [f.foe.token]);
  assert.equal(f.hero().resources?.ki, 1);
  f.table.act(DM, { type: 'nextTurn' }); // Zib
  f.table.act(DM, { type: 'nextTurn' }); // the kobold, stunned
  assert.ok(kob(f).conditions.includes('stunned'));
  f.table.act(DM, { type: 'nextTurn' }); // the monk again
  assert.ok(kob(f).conditions.includes('stunned'));
  f.table.act(DM, { type: 'nextTurn' }); // the monk's turn ends
  assert.ok(!kob(f).conditions.includes('stunned'));
  // a save keeps it off; using it again switches it off
  const g = fight('monk', 5);
  g.use('feat:stunning-strike');
  g.q.push(15, 3, 20);
  g.use('w:0', [g.foe.token]);
  assert.ok(!kob(g).conditions.includes('stunned'));
  assert.equal(g.hero().resources?.ki, 1);
  g.use('feat:stunning-strike');
  g.use('feat:stunning-strike');
  assert.ok(!g.hero().conditions.includes('stunning strike'));
});

test('Slow Fall: a reaction that tells the DM 5 x level less falling damage', () => {
  const f = fight('monk', 4);
  assert.equal(entry(f, 'feat:slow-fall')?.cost, 'reaction');
  const r = f.use('feat:slow-fall');
  assert.equal((r.data as { less: number }).less, 20);
  assert.equal(f.table.state.combat!.economy.hero.reaction, false);
});

test('Evasion: a DEX save for half takes nothing on a success and half on a failure', () => {
  const t = fight('monk', 7, { noFight: true, mut: zibCaster });
  const max = t.hero().sheet.hp.max;
  t.q.push(3, 3, 3, 20); // 9 fire, the monk saves
  assert.ok(t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [1, 0] }).ok);
  assert.equal(t.hero().sheet.hp.cur, max);
  t.table.act(DM, { type: 'rest', kind: 'long', chars: ['zib'] });
  t.q.push(3, 3, 3, 1); // fails: half instead of 9
  t.table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [1, 0] });
  assert.equal(t.hero().sheet.hp.cur, max - 4);
  const u = fight('monk', 6, { noFight: true, mut: zibCaster });
  u.q.push(3, 3, 3, 1);
  u.table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [1, 0] });
  assert.equal(u.hero().sheet.hp.cur, u.hero().sheet.hp.max - 9);
});

test("Stillness of Mind ends charmed and frightened; Purity of Body: no poison damage, can't be poisoned or diseased", () => {
  const f = fight('monk', 10);
  f.hero().conditions.push('charmed', 'frightened', 'prone');
  assert.equal(f.use('feat:stillness-of-mind').ok, true);
  assert.deepEqual(f.hero().conditions, ['prone']);
  assert.equal(f.table.state.combat!.economy.hero.action, false);
  const ctx = { state: f.table.state, log: () => {}, emit: () => {} } as unknown as Ctx;
  assert.equal(hooks.damaged({ ctx, c: f.hero(), amount: 10, type: 'poison' }), 0);
  assert.equal(hooks.damaged({ ctx, c: f.hero(), amount: 10, type: 'fire' }), 10);
  // Purity of Body: poisoned / diseased don't land (core addCond asks the class `immune` hook)
  const g = fight('monk', 10);
  applyHit({ ...ctx, state: g.table.state } as Ctx, { char: 'hero', damage: 0, cond: 'poisoned,prone' });
  assert.deepEqual(g.hero().conditions, ['prone']);
  assert.equal(addCond(g.hero(), 'diseased'), false);
  const h = fight('monk', 9);
  assert.equal(addCond(h.hero(), 'poisoned'), true);
  assert.equal(hooks.damaged({ ctx, c: h.hero(), amount: 10, type: 'poison' }), 10);
});

test('Open Hand: Wholeness of Body heals 3 x level once per long rest; Tranquility after a long rest', () => {
  const f = fight('monk', 6, { subclass: 'open-hand', noFight: true });
  f.hero().sheet.hp.cur = 1;
  assert.equal(f.use('feat:wholeness-of-body').ok, true);
  assert.equal(f.hero().sheet.hp.cur, 19);
  assert.ok(f.use('feat:wholeness-of-body').error);
  f.table.act(DM, { type: 'rest', kind: 'long', chars: ['hero'] });
  assert.equal(entry(f, 'feat:wholeness-of-body')?.uses?.left, 1);
  assert.ok(!f.hero().conditions.includes('tranquility')); // level 11
  const t = fight('monk', 11, { subclass: 'open-hand', noFight: true });
  t.table.act(DM, { type: 'rest', kind: 'long', chars: ['hero'] });
  assert.ok(t.hero().conditions.includes('tranquility'));
  const hp = t.hero().sheet.hp.cur;
  t.q.push(15, 1); // the kobold would hit, but fails its WIS save
  kobAttacks(t);
  assert.equal(t.hero().sheet.hp.cur, hp);
  assert.ok(t.table.state.log.some(l => /bring itself to strike/.test(l.text)));
  t.q.push(15, 20, 3); // saved: the attack goes on
  kobAttacks(t);
  assert.ok(t.hero().sheet.hp.cur < hp);
  t.use('w:0', [t.foe.token]); // attacking ends it
  assert.ok(!t.hero().conditions.includes('tranquility'));
});

test('Shadow: Shadow Step teleports between dark squares with advantage on the next melee attack; Cloak of Shadows', () => {
  const lit = fight('monk', 6, { subclass: 'shadow' });
  assert.match(lit.use('feat:shadow-step', [], { at: [3, 2] }).error || '', /dim light or darkness/);
  const f = fight('monk', 6, { subclass: 'shadow', mut: dark });
  assert.equal(f.use('feat:shadow-step', [], { at: [3, 2] }).ok, true);
  const me = f.table.state.scenes.s1.tokens.th;
  assert.deepEqual([me.x, me.y], [3, 2]);
  assert.equal(f.table.state.combat!.economy.hero.moved, 0);
  assert.ok(f.hero().conditions.includes('shadow step'));
  assert.ok(f.use('feat:shadow-step', [], { at: [9, 9] }).error); // the bonus action is spent anyway
  f.use('w:0', [f.foe.token]);
  assert.ok(!f.hero().conditions.includes('shadow step'));
  assert.ok(f.table.state.log.some(l => /Shadow Step/.test(l.text)));
  const far = fight('monk', 6, { subclass: 'shadow', mut: dark });
  far.table.state.scenes.s1.grid.cols = 30;
  assert.ok(far.use('feat:shadow-step', [], { at: [20, 1] }).error); // over 60 ft
  // Cloak of Shadows: only in the dark, ends on an attack or at the end of a turn in bright light
  const c = fight('monk', 11, { subclass: 'shadow' });
  assert.ok(c.use('feat:cloak-of-shadows').error);
  c.table.state.scenes.s1.light = 'dark';
  assert.equal(c.use('feat:cloak-of-shadows').ok, true);
  assert.ok(c.hero().conditions.includes('invisible'));
  c.table.state.scenes.s1.light = undefined;
  c.table.act(DM, { type: 'nextTurn' });
  assert.ok(!c.hero().conditions.includes('invisible'));
});

const elements = (L: number, choices: Record<string, string>) => fight('monk', L, { subclass: 'four-elements', choices });

test('Four Elements: new disciplines at 6 and 11, extra ki raises damage and spell level', () => {
  const f = elements(9, { 'disciple-of-the-elements': 'fist-of-unbroken-air', 'elemental-discipline-6': 'clench-of-the-north-wind' });
  const list = ids(f);
  assert.ok(list.includes('feat:fist-of-unbroken-air') && list.includes('feat:clench-of-the-north-wind'));
  assert.ok(!list.includes('feat:gong-of-the-summit'));
  assert.deepEqual(entry(f, 'feat:fist-of-unbroken-air')?.picks?.map(p => p.id), ['2', '3', '4']); // 4 ki at most from level 9
  f.q.push(5, 5, 5, 5, 5, 1); // 5d10 for 4 ki, STR save failed
  assert.equal(f.use('feat:fist-of-unbroken-air', [f.foe.token], { item: '4' }).ok, true);
  assert.equal(kob(f).sheet.hp.cur, 5);
  assert.equal(f.hero().resources?.ki, 4);
  // Clench of the North Wind: hold person for 3 ki
  const g = elements(6, { 'disciple-of-the-elements': 'water-whip', 'elemental-discipline-6': 'clench-of-the-north-wind' });
  assert.equal(entry(g, 'feat:clench-of-the-north-wind')?.picks, undefined); // 3 ki is the cap at 6
  g.q.push(1);
  assert.equal(g.use('feat:clench-of-the-north-wind', [g.foe.token]).ok, true);
  assert.ok(kob(g).conditions.includes('paralyzed'));
  assert.equal(g.hero().resources?.ki, 3);
  assert.equal(g.hero().resources?.slot2, undefined);
  // too much ki asked: clamped to the cap
  const h = elements(5, { 'disciple-of-the-elements': 'fist-of-four-thunders' });
  h.q.push(4, 4, 4, 1); // thunderwave as a 2nd-level spell: 3d8
  assert.equal(h.use('feat:fist-of-four-thunders', [], { dir: 'right', item: '9' }).ok, true);
  assert.equal(kob(h).sheet.hp.cur, 18);
  assert.equal(h.hero().resources?.ki, 3);
  // level 11: Ride the Wind casts fly on the monk
  const r = elements(11, { 'disciple-of-the-elements': 'water-whip', 'elemental-discipline-6': 'gong-of-the-summit', 'elemental-discipline-11': 'ride-the-wind' });
  assert.equal(r.use('feat:ride-the-wind').ok, true);
  assert.ok(r.hero().conditions.includes('flying'));
  assert.equal(r.hero().resources?.ki, 4);
});

test('Extra Attack counts for the monk only, not for the kobold next to it', () => {
  const f = fight('monk', 5);
  const npc: Character = f.ch(f.foe.char);
  assert.equal(hooks.attacks(npc), 1);
  assert.equal(hooks.attacks(f.hero()), 2);
});
