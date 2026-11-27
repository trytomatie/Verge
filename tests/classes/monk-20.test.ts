// Monk levels 13-20: Martial Arts d10, Unarmored Movement +25 / +30, the 6-ki cap, Tongue of the Sun and Moon,
// Diamond Soul, Timeless Body, Empty Body, Perfect Self; Open Hand Quivering Palm, Shadow Opportunist, Four Elements
// 17th-level disciplines, and a 1 -> 20 level-up of each tradition. Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kiCap, kiLeft, monk, unarmoredMove } from '../../shared/classes/monk.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { validateLevel } from '../../shared/create.ts';
import type { Ability, Character, GameState } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import * as M from '../../server/rules/classes/monk.ts';
import type { DamageInfo, SavedInfo } from '../../server/rules/classes.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

type Fight = ReturnType<typeof fight>;
const logText = (f: Fight) => f.table.state.log.map(e => e.text).join('\n');
const kiOf = (f: Fight) => kiLeft(f.hero(), f.hero().sheet.level);
const big = { mut: (s: GameState) => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 }) };
const UNARMED = [{ name: 'Unarmed Strike', bonus: 9, damage: '1d10+3 bludgeoning' }];
const ctxOf = (f: Fight) => ({ state: f.table.state, log() {}, emit() {} }) as unknown as DamageInfo['ctx'];

test('monk 13-20 data: texts in both languages, features at their levels, scaling', () => {
  const all = [...monk.features, ...monk.subclasses.flatMap(s => s.features)];
  for (const f of all) for (const d of [monk.en, monk.de]) assert.ok(d[`hb.${f.id}`] && d[`hb.${f.id}.text`], f.id);
  for (const k of ['breath-of-winter', 'eternal-mountain-defense', 'river-of-hungry-flame', 'wave-of-rolling-earth']) for (const d of [monk.en, monk.de]) assert.ok(d[`discipline.${k}`], k);
  assert.deepEqual([13, 14, 15, 18, 20].map(L => all.filter(f => f.level === L && !f.when).map(f => f.id)), [['tongue-of-the-sun-and-moon'], ['diamond-soul'], ['timeless-body'], ['empty-body', 'empty-body-astral'], ['perfect-self']]);
  assert.deepEqual(all.filter(f => f.level === 17).map(f => f.id), ['quivering-palm', 'quivering-palm-end', 'opportunist', 'elemental-discipline-17', 'breath-of-winter', 'eternal-mountain-defense', 'river-of-hungry-flame', 'wave-of-rolling-earth']);
  assert.deepEqual([16, 17].map(L => monk.unarmedDie!(L)), ['d8', 'd10']);
  assert.deepEqual([13, 14, 17, 18].map(unarmoredMove), [20, 25, 25, 30]);
  assert.deepEqual([16, 17].map(kiCap), [5, 6]);
});

test('monk: Diamond Soul rerolls a failed save for 1 ki (switch on the bar); proficiency comes with the level-up', () => {
  const f = fight('monk', 14);
  const x = (c: Character) => ({ ctx: ctxOf(f), c, ab: 'wis' as Ability, total: 5, dc: 15, again: () => 18, nat: () => 3 }) as SavedInfo;
  assert.equal(M.saved(x(f.hero())), 18);
  assert.equal(kiOf(f), 13);
  assert.equal(f.use('feat:diamond-soul').error, undefined); // off
  assert.equal(M.saved(x(f.hero())), 5);
  f.use('feat:diamond-soul'); // on again
  f.hero().resources!.ki = 14;
  assert.equal(M.saved(x(f.hero())), 5); // no ki left
  assert.equal(M.saved(x(fight('monk', 13).hero())), 5);
});

test('monk: Empty Body (4 ki): invisible and resisting all but force for a minute; Astral Projection only out of a fight', () => {
  const f = fight('monk', 18);
  assert.equal(f.use('feat:empty-body').error, undefined);
  assert.equal(kiOf(f), 14);
  assert.ok(f.hero().conditions.includes('invisible') && f.hero().conditions.includes('empty body'));
  const dmg = (type: string) => M.damaged({ ctx: ctxOf(f), c: f.hero(), amount: 10, type });
  assert.equal(dmg('fire'), 5);
  assert.equal(dmg('force'), 10);
  for (let i = 0; i < 10; i++) {
    f.table.act(P1, { type: 'nextTurn' });
    f.table.act(DM, { type: 'nextTurn' });
    f.table.act(DM, { type: 'nextTurn' });
  }
  assert.ok(!f.hero().conditions.includes('empty body') && !f.hero().conditions.includes('invisible'));
  assert.match(logText(f), /becomes solid again/);
  assert.equal(f.use('feat:empty-body-astral').error !== undefined, true);
  const g = fight('monk', 18, { noFight: true });
  assert.equal(g.use('feat:empty-body-astral').error, undefined);
  assert.equal(kiOf(g), 10);
  assert.match(logText(g), /astral projection/);
});

test('monk: Perfect Self brings back 4 ki at initiative with none left (20)', () => {
  const f = fight('monk', 20, { noFight: true });
  f.hero().resources = { ki: 20 };
  f.q.push(20, 1, 5);
  f.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', f.foe.token] });
  assert.equal(kiOf(f), 4);
  const g = fight('monk', 20, { noFight: true });
  g.hero().resources = { ki: 19 };
  g.q.push(20, 1, 5);
  g.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', g.foe.token] });
  assert.equal(kiOf(g), 1); // had one left
});

test('open hand: Quivering Palm: 3 ki on an unarmed hit, then an action: CON save or 0 HP, else 10d10 necrotic', () => {
  const f = fight('monk', 17, { subclass: 'open-hand', attacks: UNARMED, ...big });
  assert.equal(f.use('feat:quivering-palm-end').errorKey, 'err.monkNoQuiver');
  f.use('feat:quivering-palm');
  f.q.push(15, 4);
  f.use('w:0', [f.foe.token]);
  assert.equal(kiOf(f), 14);
  const kob = () => f.ch(f.foe.char);
  assert.ok(kob().conditions.includes('quivering'));
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.q.push(20); // the CON save succeeds: 10d10 (5 each)
  assert.equal(f.use('feat:quivering-palm-end').error, undefined);
  assert.equal(kob().sheet.hp.cur, 300 - 7 - 50);
  assert.ok(!kob().conditions.includes('quivering'));
  // a failed save: 0 HP
  const g = fight('monk', 17, { subclass: 'open-hand', attacks: UNARMED, ...big });
  g.use('feat:quivering-palm');
  g.q.push(15, 4);
  g.use('w:0', [g.foe.token]);
  g.table.act(P1, { type: 'nextTurn' });
  g.table.act(DM, { type: 'nextTurn' });
  g.table.act(DM, { type: 'nextTurn' });
  g.q.push(1);
  assert.equal(g.use('feat:quivering-palm-end').error, undefined);
  assert.equal(g.ch(g.foe.char).sheet.hp.cur, 0);
  assert.ok(g.ch(g.foe.char).conditions.includes('dead'));
  assert.match(logText(g), /collapses/);
});

test('shadow: Opportunist strikes a creature next to the monk that someone else just hit (asks an online player)', () => {
  const zibClub = (s: GameState) => {
    big.mut(s);
    s.characters.zib.sheet.attacks = [{ name: 'Club', bonus: 4, damage: '1d4+2 bludgeoning' }];
  };
  const zibHits = (f: Fight) => f.table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [f.foe.token] });
  const f = fight('monk', 17, { subclass: 'shadow', mut: zibClub });
  f.q.push(15, 2, 15, 3);
  zibHits(f);
  assert.match(logText(f), /takes the opening/);
  assert.equal(f.table.state.combat!.economy.hero.reaction, false);
  const u = fight('monk', 17, { subclass: 'shadow', mut: s => (zibClub(s), void (s.players.p1.online = true)) });
  u.q.push(15, 2);
  zibHits(u);
  assert.equal(u.hero().ask?.feature, 'opportunist');
  const hp = u.ch(u.foe.char).sheet.hp.cur;
  u.q.push(15, 3);
  u.table.act(P1, { type: 'react', char: 'hero', use: true });
  assert.ok(u.ch(u.foe.char).sheet.hp.cur < hp);
  assert.ok(u.use('feat:opportunist', [u.foe.token]).error); // no opening now
  const o = fight('monk', 16, { subclass: 'shadow', mut: zibClub });
  o.q.push(15, 2);
  zibHits(o);
  assert.doesNotMatch(logText(o), /takes the opening/);
});

test('four elements: the 17th-level disciplines cast their spells for 5-6 ki', () => {
  const cases: [string, number, Record<string, unknown>][] = [
    ['breath-of-winter', 6, { at: [3, 1] }],
    ['eternal-mountain-defense', 5, {}],
    ['river-of-hungry-flame', 5, { at: [3, 3] }],
    ['river-of-hungry-flame', 6, { at: [3, 3], item: '6' }],
    ['wave-of-rolling-earth', 6, { at: [4, 4] }],
  ];
  for (const [id, ki, extra] of cases) {
    const f = fight('monk', 17, { subclass: 'four-elements', choices: { 'elemental-discipline-17': id }, ...big });
    const r = f.use(`feat:${id}`, [], extra);
    assert.equal(r.error, undefined, `${id}: ${r.error}`);
    assert.equal(f.hero().resources?.ki, ki, id);
  }
  const g = fight('monk', 17, { subclass: 'four-elements', choices: { 'elemental-discipline-17': 'eternal-mountain-defense' }, ...big });
  g.use('feat:eternal-mountain-defense');
  assert.ok(g.hero().conditions.includes('stoneskin'));
});

test('monk 13-20: every enabled bar feature at levels 14, 17 and 20 works or refuses for a situational reason', () => {
  const bad: string[] = [];
  for (const L of [14, 17, 20]) {
    for (const sub of ['open-hand', 'shadow', 'four-elements']) {
      const choices: Record<string, string | string[]> = sub === 'four-elements' && L >= 17 ? { 'elemental-discipline-17': 'river-of-hungry-flame', 'elemental-discipline-11': 'breath-of-winter' } : {};
      const mk = () => fight('monk', L, { subclass: sub, choices, ...big });
      for (const e of hotbarOf(mk().table.state, 'hero').entries.filter(x => x.kind === 'feature' && !x.disabled)) {
        const f = mk();
        try {
          const r = f.use(e.id, e.target === 'token' ? [e.ally ? 'tz' : f.foe.token] : [], { ...(e.picks?.length ? { item: e.picks[0].id } : {}), ...(e.target === 'area' ? { at: [3, 1] } : {}) });
          if (/noneLeft|passive|[Ff]ight|ritual|Internal/.test(r.errorKey ?? r.error ?? '')) bad.push(`${L} ${sub} ${e.id}: ${r.errorKey ?? r.error}`);
        } catch (x) {
          bad.push(`${L} ${sub} ${e.id} threw ${(x as Error).message}`);
        }
      }
    }
  }
  assert.deepEqual(bad, []);
});

for (const sub of ['open-hand', 'shadow', 'four-elements']) {
  test(`monk (${sub}): levels 1 to 20 through the normal level-up`, () => {
    const table = createTable(makeState(), { rng: () => 4 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('monk') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = () => table.state.characters[id];
    for (let L = 2; L <= 20; L++) {
      const inp = autoLevel(c().sheet, L === 3 ? { subclass: sub } : {});
      assert.equal(validateLevel(c().sheet, inp), null, `level ${L}`);
      const r = table.act(P1, { type: 'levelUp', char: id, input: inp });
      assert.equal(r.error, undefined, `level ${L}: ${r.error}`);
      assert.equal(c().sheet.level, L);
    }
    const sh = c().sheet;
    for (const n of ['Tongue of the Sun and Moon', 'Diamond Soul', 'Timeless Body', 'Empty Body', 'Perfect Self']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    assert.equal(sh.saveProf.length, 6); // Diamond Soul
    assert.equal(Object.keys(sh.saves).length, 6);
    const want = { 'open-hand': ['Quivering Palm'], shadow: ['Opportunist'], 'four-elements': ['Elemental Discipline'] }[sub]!;
    for (const n of want) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    if (sub === 'four-elements') assert.ok(sh.choices?.['elemental-discipline-17']);
    assert.equal(sh.features.filter(x => x.startsWith('Ability Score Improvement')).length, 5);
  });
}
