// Barbarian levels 13-20: Brutal Critical 2 / 3 dice, rage +4 and unlimited rages, Persistent Rage, Indomitable Might,
// Primal Champion; Berserker Retaliation; Totem Warrior Totemic Attunement (bear, wolf); a 1 -> 20 level-up per path.
// Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barbarian } from '../../shared/classes/barbarian.ts';
import { mod } from '../../shared/classes/common.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { levelOffer, validateLevel } from '../../shared/create.ts';
import { hasFeature, hotbarOf } from '../../shared/hotbar.ts';
import type { Character } from '../../shared/types.ts';
import { createTable } from '../../server/table.ts';
import * as barb from '../../server/rules/classes/barbarian.ts';
import type { AttackInfo, RollInfo } from '../../server/rules/classes.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

const logText = (f: ReturnType<typeof fight>) => f.table.state.log.map(e => e.text).join('\n');
const kobHp = (f: ReturnType<typeof fight>) => f.ch(f.foe.char).sheet.hp.cur;
const kobAttacks = (f: ReturnType<typeof fight>, target: string) => f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: [target] });
const next = (f: ReturnType<typeof fight>, n = 1) => {
  for (let i = 0; i < n; i++) f.table.act(DM, { type: 'nextTurn' });
};

test('barbarian 13-20 data: texts in both languages, features at their levels, scaling', () => {
  const all = [...barbarian.features, ...barbarian.subclasses.flatMap(s => s.features)];
  for (const f of all) for (const d of [barbarian.en, barbarian.de]) assert.ok(d[`hb.${f.id}`] && d[`hb.${f.id}.text`], f.id);
  for (const o of ['bear', 'eagle', 'wolf']) for (const d of [barbarian.en, barbarian.de]) assert.ok(d[`attunement.${o}`] && d[`attunement.${o}.text`]);
  assert.deepEqual([14, 15, 18, 20].map(L => all.filter(f => f.level === L).map(f => f.id)), [['retaliation', 'totemic-attunement', 'wolf-knockdown'], ['persistent-rage'], ['indomitable-might'], ['primal-champion']]);
  const rage = all.find(f => f.id === 'rage')!;
  assert.deepEqual([16, 17, 19, 20].map(L => rage.max!(L, {} as Character)), [5, 6, 6, 99]);
  const bar = hotbarOf(fight('barbarian', 20, { noFight: true, subclass: 'totem-warrior', choices: { 'totemic-attunement': 'wolf' } }).table.state, 'hero').entries.map(e => e.id);
  assert.ok(bar.includes('feat:wolf-knockdown'));
  const eagle = hotbarOf(fight('barbarian', 20, { noFight: true, subclass: 'totem-warrior', choices: { 'totemic-attunement': 'eagle' } }).table.state, 'hero').entries.map(e => e.id);
  assert.ok(!eagle.includes('feat:wolf-knockdown'));
});

test('barbarian: rage damage +4 at 16, Brutal Critical 2 dice at 13 and 3 at 17', () => {
  const f = fight('barbarian', 16);
  f.use('feat:rage');
  f.q.push(15, 4); // d8 4 + STR 3 + rage 4
  f.use('w:0', [f.foe.token]);
  assert.equal(kobHp(f), 30 - 11);
  for (const [L, expr] of [[13, '2d8'], [17, '3d8']] as const) {
    const g = fight('barbarian', L);
    g.q.push(20, 1, 1);
    g.use('w:0', [g.foe.token]);
    const r = g.events.find(e => e.type === 'roll' && (e as { label: string }).label === 'Brutal Critical') as { expr: string } | undefined;
    assert.equal(r?.expr, expr, `level ${L}`);
  }
});

test("barbarian: Persistent Rage doesn't fade without attacks or damage (15), it still does at 14", () => {
  const f = fight('barbarian', 15);
  f.use('feat:rage');
  f.table.act(P1, { type: 'nextTurn' });
  assert.ok(f.hero().conditions.includes('raging'));
  const g = fight('barbarian', 14);
  g.use('feat:rage');
  g.table.act(P1, { type: 'nextTurn' });
  assert.ok(!g.hero().conditions.includes('raging'));
});

test('barbarian: Indomitable Might makes a STR check total at least the STR score (18)', () => {
  const minOf = (L: number, key: string) => {
    const c = fight('barbarian', L, { noFight: true, abilities: { str: 20 } }).hero();
    const x = { ctx: { log() {}, emit() {}, state: { characters: {} } }, c, kind: 'check', key, ability: 'str', adv() {}, bonus: '' } as unknown as RollInfo;
    barb.roll(x);
    return x.min;
  };
  assert.equal(minOf(18, 'str'), 15); // 20 - STR mod 5
  assert.equal(minOf(18, 'athletics'), 15);
  assert.equal(minOf(17, 'str'), undefined);
});

test('berserker: Retaliation strikes back at a creature next to you that damaged you (asks an online player)', () => {
  const f = fight('barbarian', 14, { subclass: 'berserker' });
  f.q.push(15, 4, 15, 4); // the kobold hits for 6, the berserker hits back for 7
  kobAttacks(f, 'th');
  assert.equal(kobHp(f), 30 - 7);
  assert.match(logText(f), /strikes back/);
  assert.equal(f.table.state.combat!.economy.hero.reaction, false);
  const u = fight('barbarian', 14, { subclass: 'berserker', mut: s => void (s.players.p1.online = true) });
  u.q.push(15, 4);
  kobAttacks(u, 'th');
  assert.equal(u.hero().ask?.feature, 'retaliation');
  u.q.push(15, 4);
  u.table.act(P1, { type: 'react', char: 'hero', use: true });
  assert.equal(kobHp(u), 30 - 7);
  assert.ok(u.use('feat:retaliation', [u.foe.token]).error); // nothing to strike back at now
  // a miss: nothing
  const m = fight('barbarian', 14, { subclass: 'berserker' });
  m.q.push(1);
  kobAttacks(m, 'th');
  assert.equal(kobHp(m), 30);
  // not a berserker
  const t = fight('barbarian', 14, { subclass: 'totem-warrior' });
  t.q.push(15, 4);
  kobAttacks(t, 'th');
  assert.equal(kobHp(t), 30);
});

test('totem warrior: Wolf attunement knocks a creature you hit prone as a bonus action while raging', () => {
  const f = fight('barbarian', 14, { subclass: 'totem-warrior', choices: { 'totem-spirit': 'wolf', 'totemic-attunement': 'wolf' } });
  f.use('feat:rage');
  f.q.push(15, 4);
  f.use('w:0', [f.foe.token]);
  assert.ok(f.use('feat:wolf-knockdown', [f.foe.token]).error); // the bonus action went to the rage
  f.table.act(P1, { type: 'nextTurn' });
  next(f, 2);
  assert.equal(f.use('feat:wolf-knockdown', [f.foe.token]).errorKey, 'err.wolfNoHit');
  f.q.push(15, 4);
  f.use('w:0', [f.foe.token]);
  assert.equal(f.use('feat:wolf-knockdown', [f.foe.token]).error, undefined);
  assert.ok(f.ch(f.foe.char).conditions.includes('prone'));
  assert.match(logText(f), /knocks .* prone/);
});

test('totem warrior: Bear attunement gives foes next to the raging barbarian disadvantage against others', () => {
  const f = fight('barbarian', 14, { subclass: 'totem-warrior', choices: { 'totem-spirit': 'bear', 'totemic-attunement': 'bear' } });
  const s = f.table.state, toks = s.scenes.s1.tokens;
  const advs = (tgt: string, ttok: string) => {
    const out: [number, string][] = [];
    barb.attack({ ctx: { state: s }, att: f.ch(f.foe.char), atok: toks[f.foe.token], tgt: f.ch(tgt), ttok: toks[ttok], a: { name: 'Dagger', melee: true }, adv: (d: number, why: string) => void out.push([d, why]), cancel() {}, bonus: '', critOn: 20, dist: 5, helpless: false } as unknown as AttackInfo);
    return out;
  };
  assert.deepEqual(advs('zib', 'tz'), []); // not raging yet
  f.use('feat:rage');
  assert.deepEqual(advs('zib', 'tz'), [[-1, 'bear attunement']]);
  assert.deepEqual(advs('hero', 'th'), []); // attacking the barbarian is fine
});

test('barbarian 13-20: every enabled bar feature at levels 14, 17 and 20 works or refuses for a situational reason', () => {
  const bad: string[] = [];
  for (const L of [14, 17, 20]) {
    for (const [sub, choices] of [['berserker', {}], ['totem-warrior', { 'totemic-attunement': 'wolf' }], ['totem-warrior', { 'totemic-attunement': 'bear', 'totem-spirit': 'eagle' }]] as const) {
      const mk = () => fight('barbarian', L, { subclass: sub, choices, mut: s => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 }) });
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

for (const sub of ['berserker', 'totem-warrior']) {
  test(`barbarian (${sub}): levels 1 to 20 through the normal level-up, Primal Champion on the sheet`, () => {
    const table = createTable(makeState(), { rng: () => 4 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('barbarian') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = () => table.state.characters[id];
    let before = { str: 0, con: 0, hp: 0, avg: 0 };
    for (let L = 2; L <= 20; L++) {
      const inp = autoLevel(c().sheet, L === 3 ? { subclass: sub } : {});
      assert.equal(validateLevel(c().sheet, inp), null, `level ${L}`);
      if (L === 20) before = { str: c().sheet.abilities.str, con: c().sheet.abilities.con, hp: c().sheet.hp.max, avg: levelOffer(c().sheet)!.avgHp };
      const r = table.act(P1, { type: 'levelUp', char: id, input: inp });
      assert.equal(r.error, undefined, `level ${L}: ${r.error}`);
      assert.equal(c().sheet.level, L);
    }
    const sh = c().sheet;
    for (const n of ['Persistent Rage', 'Indomitable Might', 'Primal Champion', sub === 'berserker' ? 'Retaliation' : 'Totemic Attunement']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    if (sub === 'totem-warrior') assert.ok(sh.choices?.['totemic-attunement']);
    assert.equal(sh.abilities.str, Math.min(24, before.str + 4));
    assert.equal(sh.abilities.con, Math.min(24, before.con + 4));
    assert.equal(sh.hp.max, before.hp + before.avg + (mod(sh.abilities.con) - mod(before.con)) * 20);
    assert.equal(sh.saves.con, mod(sh.abilities.con) + 6);
    assert.ok(hasFeature(c(), 'primal-champion'));
    assert.equal(sh.features.filter(x => x.startsWith('Ability Score Improvement')).length, 5); // 4, 8, 12, 16, 19
  });
}
