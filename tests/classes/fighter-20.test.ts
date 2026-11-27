// Fighter levels 13-20: Indomitable 2 / 3 uses, Action Surge twice (once a turn), Extra Attack (3); Champion (Superior
// Critical, Survivor), Battle Master (more maneuvers, Relentless, d12 dice), Eldritch Knight (Arcane Charge, Improved War
// Magic), and a 1 -> 20 level-up of each archetype. Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fighter, indomitableUses, maneuversOf, supDieOf, supLeft } from '../../shared/classes/fighter.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { validateLevel } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { Character } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import * as F from '../../server/rules/classes/fighter.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

type Fight = ReturnType<typeof fight>;
const logText = (f: Fight) => f.table.state.log.map(e => e.text).join('\n');
const kobHp = (f: Fight) => f.ch(f.foe.char).sheet.hp.cur;
const next = (f: Fight, n = 1) => {
  for (let i = 0; i < n; i++) f.table.act(DM, { type: 'nextTurn' });
};

test('fighter 13-20 data: texts in both languages, features at their levels, scaling', () => {
  const all = [...fighter.features, ...fighter.subclasses.flatMap(s => s.features)];
  for (const f of all) for (const d of [fighter.en, fighter.de]) assert.ok(d[`hb.${f.id}`] && d[`hb.${f.id}.text`], f.id);
  assert.deepEqual([15, 18, 20].map(L => all.filter(f => f.level === L).map(f => f.id)), [['superior-critical', 'maneuvers-15', 'relentless-bm', 'arcane-charge'], ['survivor', 'improved-combat-superiority-18', 'improved-war-magic'], ['extra-attack-3']]);
  assert.deepEqual([12, 13, 16, 17].map(indomitableUses), [1, 2, 2, 3]);
  const surge = all.find(f => f.id === 'action-surge')!;
  assert.deepEqual([16, 17].map(L => surge.max!(L, {} as Character)), [1, 2]);
});

test('fighter: Extra Attack (3) at 20 makes four attacks per Attack action', () => {
  const f = fight('fighter', 20);
  for (let i = 0; i < 4; i++) assert.equal(f.use('w:0', [f.foe.token]).error, undefined, `attack ${i + 1}`);
  assert.ok(f.use('w:0', [f.foe.token]).error);
  assert.equal(F.attacks(fight('fighter', 19, { noFight: true }).hero()), 3);
});

test('fighter: Action Surge has two uses at 17, but only one a turn', () => {
  const f = fight('fighter', 17);
  assert.equal(f.use('feat:action-surge').error, undefined);
  assert.equal(f.use('feat:action-surge').errorKey, 'err.surgeOnce');
  f.table.act(P1, { type: 'nextTurn' });
  next(f, 2);
  assert.equal(f.use('feat:action-surge').error, undefined); // the second use, next turn
});

test('champion: Superior Critical crits on 18 (15); Survivor heals 5 + CON at half HP or less (18)', () => {
  const f = fight('fighter', 15, { subclass: 'champion' });
  f.q.push(18, 4, 4); // a crit: 2d8 + STR 3
  f.use('w:0', [f.foe.token]);
  assert.equal(kobHp(f), 30 - 11);
  const g = fight('fighter', 14, { subclass: 'champion' });
  g.q.push(18, 4, 4);
  g.use('w:0', [g.foe.token]);
  assert.equal(kobHp(g), 30 - 7);
  const s = fight('fighter', 18, { subclass: 'champion' });
  const hp = s.hero().sheet.hp;
  hp.cur = Math.floor(hp.max / 2);
  const was = hp.cur;
  s.table.act(P1, { type: 'nextTurn' });
  next(s, 2);
  assert.equal(s.hero().sheet.hp.cur, was + 7); // 5 + CON 2
  assert.match(logText(s), /Survivor/);
  // above half: nothing; at 0: nothing
  s.table.act(P1, { type: 'nextTurn' });
  next(s, 2);
  assert.equal(s.hero().sheet.hp.cur, was + 7);
  const d = fight('fighter', 18, { subclass: 'champion' });
  d.hero().sheet.hp.cur = 0;
  d.table.act(P1, { type: 'nextTurn' });
  next(d, 2);
  assert.equal(d.hero().sheet.hp.cur, 0);
});

test('battle master: Relentless gives a die back at initiative when none are left (15); d12 dice at 18', () => {
  const f = fight('fighter', 15, { subclass: 'battle-master', choices: { 'combat-superiority': ['trip-attack', 'parry', 'riposte'] }, noFight: true });
  f.hero().resources = { 'combat-superiority': 6 };
  assert.equal(supLeft(f.hero()), 0);
  f.q.push(20, 1, 5);
  f.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', f.foe.token] });
  assert.equal(supLeft(f.hero()), 1);
  assert.match(logText(f), /Relentless/);
  const g = fight('fighter', 15, { subclass: 'battle-master', noFight: true });
  g.hero().resources = { 'combat-superiority': 5 };
  g.q.push(20, 1, 5);
  g.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', g.foe.token] });
  assert.equal(supLeft(g.hero()), 1); // had one: nothing more
  assert.equal(supDieOf(fight('fighter', 18, { subclass: 'battle-master', noFight: true }).hero()), 'd12');
  assert.equal(supDieOf(fight('fighter', 17, { subclass: 'battle-master', noFight: true }).hero()), 'd10');
});

test('eldritch knight: Arcane Charge teleports up to 30 ft right after an Action Surge (15)', () => {
  const f = fight('fighter', 15, { subclass: 'eldritch-knight' });
  assert.equal(f.use('feat:arcane-charge', [], { at: [3, 3] }).errorKey, 'err.arcaneCharge');
  f.use('feat:action-surge');
  assert.equal(f.use('feat:arcane-charge', [], { at: [9, 9] }).errorKey, 'err.arcaneChargeAt'); // too far
  assert.equal(f.use('feat:arcane-charge', [], { at: [2, 1] }).errorKey, 'err.arcaneChargeAt'); // the kobold stands there
  assert.equal(f.use('feat:arcane-charge', [], { at: [4, 4] }).error, undefined);
  const t = f.table.state.scenes.s1.tokens.th;
  assert.deepEqual([t.x, t.y], [4, 4]);
  assert.equal(f.use('feat:arcane-charge', [], { at: [5, 4] }).errorKey, 'err.arcaneCharge'); // once per surge
});

test('eldritch knight: Improved War Magic opens the bonus attack after a leveled spell too (18)', () => {
  const f = fight('fighter', 18, { subclass: 'eldritch-knight', spells: ['magic missile'] });
  assert.equal(f.use('feat:war-magic', [f.foe.token]).errorKey, 'err.warMagicSpell');
  assert.equal(f.use('spell:magic missile', [f.foe.token]).error, undefined);
  assert.equal(f.use('feat:war-magic', [f.foe.token]).error, undefined);
  const g = fight('fighter', 17, { subclass: 'eldritch-knight', spells: ['magic missile'] });
  g.use('spell:magic missile', [g.foe.token]);
  assert.equal(g.use('feat:war-magic', [g.foe.token]).errorKey, 'err.warMagic');
});

test('fighter 13-20: every enabled bar feature at levels 15, 18 and 20 works or refuses for a situational reason', () => {
  const bad: string[] = [];
  for (const L of [15, 18, 20]) {
    for (const sub of ['champion', 'battle-master', 'eldritch-knight']) {
      const choices: Record<string, string | string[]> = sub === 'battle-master' ? { 'combat-superiority': ['trip-attack', 'parry', 'rally'], 'maneuvers-15': ['feinting-attack', 'evasive-footwork'] } : {};
      const mk = () => fight('fighter', L, { subclass: sub, choices, mut: s => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 }) });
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

for (const sub of ['champion', 'battle-master', 'eldritch-knight']) {
  test(`fighter (${sub}): levels 1 to 20 through the normal level-up`, () => {
    const table = createTable(makeState(), { rng: () => 4 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('fighter') }).data as { char: string }).char;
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
    assert.equal(F.attacks(c()), 4);
    for (const n of ['Extra Attack (3)', 'Indomitable']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    const want = { champion: ['Superior Critical', 'Survivor'], 'battle-master': ['Relentless', 'Improved Combat Superiority (d12)'], 'eldritch-knight': ['Arcane Charge', 'Improved War Magic'] }[sub]!;
    for (const n of want) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    if (sub === 'battle-master') {
      assert.equal(maneuversOf(c()).length, 9);
      assert.equal(supDieOf(c()), 'd12');
    }
    if (sub === 'eldritch-knight') assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 1]);
    assert.equal(sh.features.filter(x => x.startsWith('Ability Score Improvement')).length, 7); // 4, 6, 8, 12, 14, 16, 19
  });
}
