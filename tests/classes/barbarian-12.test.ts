// Barbarian levels 4-12: Extra Attack, Fast Movement, Feral Instinct, Brutal Critical, Relentless Rage,
// Berserker (Mindless Rage, Intimidating Presence), Totem Warrior (Aspect of the Beast, Spirit Walker), and a
// level 1-12 level-up of each path. Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barbarian } from '../../shared/classes/barbarian.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { english } from '../../shared/i18n/index.ts';
import { speedOf } from '../../shared/spells.ts';
import type { Character } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import * as barb from '../../server/rules/classes/barbarian.ts';
import { addCond, applyHit } from '../../server/rules/core.ts';
import type { RollInfo } from '../../server/rules/classes.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

/** The order hero, Zib, kobold (the helper's dice give the kobold the second turn). */
const zibBeforeFoe = (f: ReturnType<typeof fight>) => f.table.act(DM, { type: 'setInitiative', order: [{ token: 'th', init: 20 }, { token: 'tz', init: 10 }, { token: f.foe.token, init: 5 }] });
const logText = (f: ReturnType<typeof fight>) => f.table.state.log.map(e => e.text).join('\n');
const next = (f: ReturnType<typeof fight>, n = 1) => {
  for (let i = 0; i < n; i++) f.table.act(DM, { type: 'nextTurn' });
};
function rollAdv(c: Character, kind: RollInfo['kind'], key: string) {
  let n = 0;
  const ctx = { log() {}, emit() {}, state: { characters: {} } } as unknown as RollInfo['ctx'];
  barb.roll({ ctx, c, kind, key, ability: (key === 'athletics' ? 'str' : key) as RollInfo['ability'], adv: d => void (n += d), bonus: '' });
  return n;
}

test('barbarian 4-12 data: every feature has texts in both languages, the bar shows the new entries', () => {
  const all = [...barbarian.features, ...barbarian.subclasses.flatMap(s => s.features)];
  for (const f of all) for (const d of [barbarian.en, barbarian.de]) assert.ok(d[`hb.${f.id}`] && d[`hb.${f.id}.text`], f.id);
  for (const o of ['bear', 'eagle', 'wolf']) assert.ok(barbarian.en[`aspect.${o}.text`] && barbarian.de[`aspect.${o}.text`]);
  const byId = Object.fromEntries(all.map(f => [f.id, f]));
  assert.deepEqual([5, 7, 9, 11].map(L => all.filter(f => f.level === L).map(f => f.id)), [['extra-attack-barbarian', 'fast-movement'], ['feral-instinct'], ['brutal-critical'], ['relentless-rage']]);
  assert.deepEqual([6, 10].map(L => byId['rage'].max!(L, {} as Character)), [4, 4]);
  assert.equal(byId['rage'].max!(12, {} as Character), 5);
  assert.match(english(byId['brutal-critical'].text!(9)), /1 more/);
  const ids = (L: number, sub: string) => hotbarOf(fight('barbarian', L, { noFight: true, subclass: sub }).table.state, 'hero').entries.filter(e => e.id.startsWith('feat:')).map(e => e.id);
  assert.deepEqual(ids(12, 'berserker'), ['feat:rage', 'feat:reckless-attack', 'feat:brutal-critical', 'feat:relentless-rage', 'feat:frenzy', 'feat:frenzy-attack', 'feat:intimidating-presence']);
  assert.ok(ids(10, 'totem-warrior').includes('feat:ritual-commune-nature'));
  assert.ok(!ids(9, 'totem-warrior').includes('feat:ritual-commune-nature'));
});

test('barbarian: Extra Attack at 5 gives a second weapon attack for the one action', () => {
  const f = fight('barbarian', 5);
  assert.equal(f.use('w:0', [f.foe.token]).error, undefined);
  assert.equal(f.use('w:0', [f.foe.token]).error, undefined); // the second attack of the Attack action
  assert.ok(f.use('w:0', [f.foe.token]).error); // no third
  const g = fight('barbarian', 4);
  g.use('w:0', [g.foe.token]);
  assert.ok(g.use('w:0', [g.foe.token]).error);
});

test('barbarian: Fast Movement adds 10 ft from level 5 without heavy armor', () => {
  const f = fight('barbarian', 5, { noFight: true });
  const base = f.hero().sheet.speed;
  assert.equal(speedOf(f.hero()), base + 10);
  f.hero().sheet.inventory = ['Plate armor'];
  assert.equal(speedOf(f.hero()), base);
  assert.equal(speedOf(fight('barbarian', 4, { noFight: true }).hero()), base);
});

test('barbarian: Feral Instinct gives advantage on initiative and raging ends surprise', () => {
  const f = fight('barbarian', 7);
  assert.equal(rollAdv(f.hero(), 'init', 'dex'), 1);
  assert.equal(rollAdv(fight('barbarian', 6, { noFight: true }).hero(), 'init', 'dex'), 0);
  f.hero().conditions.push('surprised');
  f.use('feat:rage');
  assert.ok(!f.hero().conditions.includes('surprised'));
  assert.match(logText(f), /shakes off the surprise/);
});

test('barbarian: Brutal Critical rolls an extra weapon die on a melee crit, not on a normal hit', () => {
  const f = fight('barbarian', 9);
  f.q.push(20, 7); // a natural 20, then the brutal d8
  f.use('w:0', [f.foe.token]);
  const brutal = f.events.filter(e => e.type === 'roll' && (e as { label: string }).label === 'Brutal Critical');
  assert.equal(brutal.length, 1);
  assert.equal((brutal[0] as { expr: string }).expr, '1d8');
  assert.match(logText(f), /brutal critical/);
  const g = fight('barbarian', 9);
  g.q.push(15);
  g.use('w:0', [g.foe.token]);
  assert.ok(!g.events.some(e => e.type === 'roll' && (e as { label: string }).label === 'Brutal Critical'));
});

test('barbarian: Relentless Rage keeps a raging barbarian at 1 HP on a CON save, DC rising by 5', () => {
  const f = fight('barbarian', 11, { mut: s => Object.assign(s.scenes.s1.tokens.tz, { x: 8, y: 7 }) });
  zibBeforeFoe(f);
  f.use('feat:rage');
  f.use('w:0', [f.foe.token]);
  f.hero().sheet.hp.cur = 2;
  f.table.act(P1, { type: 'nextTurn' });
  next(f);
  f.q.push(15, 4, 12); // the kobold hits for 6 (3 after rage), the CON save rolls 12
  f.table.act(DM, { type: 'monsterTurn', token: f.foe.token, next: true });
  assert.equal(f.hero().sheet.hp.cur, 1);
  assert.match(logText(f), /refuses to fall .*DC 10/);
  // next time the DC is 15: a 1 fails
  f.use('w:0', [f.foe.token]);
  f.table.act(P1, { type: 'nextTurn' });
  next(f);
  f.q.push(15, 4, 1);
  f.table.act(DM, { type: 'monsterTurn', token: f.foe.token, next: true });
  assert.equal(f.hero().sheet.hp.cur, 0);
  assert.match(logText(f), /DC 15\) and falls/);
  // not raging: no save
  const g = fight('barbarian', 11, { mut: s => Object.assign(s.scenes.s1.tokens.tz, { x: 8, y: 7 }) });
  zibBeforeFoe(g);
  g.hero().sheet.hp.cur = 2;
  g.table.act(P1, { type: 'nextTurn' });
  next(g);
  g.q.push(15, 4);
  g.table.act(DM, { type: 'monsterTurn', token: g.foe.token, next: true });
  assert.equal(g.hero().sheet.hp.cur, 0);
  // a short rest resets the DC
  g.hero().resources = { _relentless: 2 };
  g.table.act(DM, { type: 'endCombat' });
  g.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(g.hero().resources?._relentless, undefined);
});

test("berserker: Mindless Rage sheds charmed and frightened when the rage starts, and they can't land while raging", () => {
  const f = fight('barbarian', 6, { subclass: 'berserker' });
  const ctx = { state: f.table.state, actor: DM, rng: () => 10, emit() {}, log: (_k: string, text: string) => void f.table.state.log.push({ text } as never) } as unknown as Ctx;
  assert.equal(addCond(f.hero(), 'frightened', ctx), true); // not raging yet
  f.hero().conditions.push('charmed');
  f.use('feat:rage');
  assert.ok(!f.hero().conditions.includes('frightened') && !f.hero().conditions.includes('charmed'));
  // mid-rage: a frightening hit doesn't stick (core addCond asks the class `immune` hook)
  applyHit(ctx, { char: 'hero', damage: 0, cond: 'frightened' });
  assert.ok(!f.hero().conditions.includes('frightened'));
  assert.match(logText(f), /condImmune.*frightened/);
  assert.equal(addCond(f.hero(), 'charmed'), false);
  assert.equal(addCond(f.hero(), 'prone'), true); // other conditions still land
  const g = fight('barbarian', 6, { subclass: 'totem-warrior', choices: { 'totem-spirit': 'wolf' } });
  g.hero().conditions.push('frightened');
  g.use('feat:rage');
  assert.ok(g.hero().conditions.includes('frightened')); // not a berserker
  assert.equal(addCond(g.hero(), 'charmed'), true);
});

test('berserker: Intimidating Presence frightens on a failed WIS save, can be kept up, saves give immunity', () => {
  const f = fight('barbarian', 10, { subclass: 'berserker' });
  f.q.push(2); // the kobold's WIS save
  const r = f.use('feat:intimidating-presence', [f.foe.token]);
  assert.equal(r.error, undefined);
  const kob = () => f.ch(f.foe.char);
  assert.ok(kob().conditions.includes('frightened'));
  assert.match(logText(f), /DC 12, failed/); // 8 + 4 + CHA 0
  f.table.act(P1, { type: 'nextTurn' });
  next(f, 2);
  assert.ok(kob().conditions.includes('frightened')); // until the end of the hero's next turn
  f.use('feat:intimidating-presence', [f.foe.token]); // kept up, no save
  assert.match(logText(f), /keeps .* frightened/);
  f.table.act(P1, { type: 'nextTurn' });
  next(f, 2);
  assert.ok(kob().conditions.includes('frightened'));
  f.table.act(P1, { type: 'nextTurn' }); // not kept up this turn
  assert.ok(!kob().conditions.includes('frightened'));
  assert.match(logText(f), /no longer frightened/);
  // a saved creature is immune
  const g = fight('barbarian', 10, { subclass: 'berserker' });
  g.q.push(20);
  g.use('feat:intimidating-presence', [g.foe.token]);
  assert.ok(!g.ch(g.foe.char).conditions.includes('frightened'));
  g.table.act(P1, { type: 'nextTurn' });
  next(g, 2);
  assert.equal(g.use('feat:intimidating-presence', [g.foe.token]).errorKey, 'err.intimidateImmune');
});

test('totem warrior: Aspect of the Bear (plain STR checks), Spirit Walker ritual out of combat only', () => {
  const f = fight('barbarian', 10, { subclass: 'totem-warrior', choices: { 'totem-spirit': 'eagle', 'aspect-of-the-beast': 'bear' } });
  assert.equal(rollAdv(f.hero(), 'check', 'str'), 1);
  assert.equal(rollAdv(f.hero(), 'check', 'athletics'), 0);
  assert.equal(f.use('feat:ritual-commune-nature').errorKey, 'err.ritualFight');
  const g = fight('barbarian', 10, { subclass: 'totem-warrior', noFight: true, choices: { 'aspect-of-the-beast': 'wolf' } });
  assert.equal(rollAdv(g.hero(), 'check', 'str'), 0);
  assert.equal(g.use('feat:ritual-commune-nature').error, undefined);
  assert.match(logText(g), /Commune with Nature/);
});

for (const sub of ['berserker', 'totem-warrior']) {
  test(`barbarian (${sub}): levels 1 to 12 through the normal level-up`, () => {
    const table = createTable(makeState(), { rng: () => 4 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('barbarian') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    for (let L = 2; L <= 12; L++) {
      const r = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet, L === 3 ? { subclass: sub } : {}) });
      assert.equal(r.error, undefined, `level ${L}: ${r.error}`);
      assert.equal(c().sheet.level, L);
    }
    const sh = c().sheet;
    assert.equal(sh.subclass, sub);
    for (const n of ['Extra Attack', 'Fast Movement', 'Feral Instinct', 'Brutal Critical', 'Relentless Rage']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    for (const n of sub === 'berserker' ? ['Mindless Rage', 'Intimidating Presence'] : ['Aspect of the Beast', 'Spirit Walker']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    if (sub === 'totem-warrior') assert.ok(sh.choices?.['aspect-of-the-beast']);
    assert.equal(sh.features.filter(x => x.startsWith('Ability Score Improvement')).length, 3); // 4, 8, 12
  });
}
