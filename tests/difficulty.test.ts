// Fight difficulty (shared/difficulty.ts, server/difficulty.ts, server/rules/difficulty-log.ts): the table's
// setting and its bands, the rating logged when a fight starts (with a suggestion from the library), scaleFight
// on the map and on prepared fights (into the band, never past its top), and the enemies' bit of sense
// (server/rules/tactic-hint.ts: the AI's turn hint, the engine's target choice).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { tr } from '../shared/i18n/index.ts';
import { isBlocked } from '../shared/collision.ts';
import { assess } from '../shared/encounter.ts';
import { DIFFICULTY_SETTINGS, difficultyOf, fightFoes, partyLevels, planScale, rateTable, suggestion, targetOf } from '../shared/difficulty.ts';
import { foeScore, tacticHint } from '../server/rules/tactic-hint.ts';
import type { GameState } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** The user's party: seven PCs, six at level 4 and one at 3, on a 20x12 scene with a wall; a library of
 *  kobolds (three kinds), a wolf and an ogre. Three kobolds stand on the right. */
function setup(mod?: (s: GameState) => void) {
  const s = makeState();
  const sc = s.scenes.s1;
  sc.grid.cols = 20;
  sc.grid.rows = 12;
  sc.walls = Array.from({ length: 12 }, (_, y) => `9,${y}`).filter(k => k !== '9,5'); // a wall with a gap
  s.characters.wen.sheet.level = 4;
  s.characters.zib.sheet.level = 3;
  for (const [i, n] of ['Ana', 'Bo', 'Cy', 'Dee', 'Eli'].entries()) {
    const id = n.toLowerCase();
    s.characters[id] = { id, kind: 'pc', side: 'party', conditions: [], sheet: sheet(n, { level: 4, hp: { cur: 30, max: 30, temp: 0 } }) };
    sc.tokens[`t${id}`] = { id: `t${id}`, charId: id, x: 1 + i, y: 3, size: 1 };
  }
  const lib = (id: string, name: string, cr: string, type: string) =>
    (s.library[id] = { id, side: 'enemy', cr, type, sheet: sheet(name, { ac: 12, hp: { cur: 10, max: 10, temp: 0 }, attacks: [{ name: 'Spear', bonus: 4, damage: '1d6+2 piercing' }] }) });
  s.library.kob.cr = '1/8';
  s.library.kob.type = 'humanoid (kobold)';
  lib('guard', 'Kobold guard', '1/2', 'humanoid (kobold)');
  lib('boss', 'Kobold foreman', '2', 'humanoid (kobold)');
  lib('wolf', 'Wolf', '1/4', 'beast');
  lib('ogre', 'Ogre', '2', 'giant');
  mod?.(s);
  const table = createTable(s, { rng: n => Math.ceil(n / 2) });
  for (const [x, y] of [[14, 5], [15, 5], [14, 6]]) table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y });
  return { table, st: () => table.state };
}
const npcs = (s: GameState) => Object.values(s.scenes.s1.tokens).filter(t => s.characters[t.charId!]?.kind === 'npc');

test('difficulty: the setting defaults to Normal; only the DM changes it; the bands for 7 PCs (6x L4, 1x L3)', () => {
  const { table, st } = setup();
  assert.equal(difficultyOf(st()), 'normal');
  assert.deepEqual(partyLevels(st()).sort(), [3, 4, 4, 4, 4, 4, 4]);
  const b = assess(partyLevels(st()), []).budget;
  assert.deepEqual(b, { easy: 825, medium: 1650, hard: 2475, deadly: 3400 });
  const band = (d: (typeof DIFFICULTY_SETTINGS)[number]) => { const t = targetOf(b, d); return [t.lo, t.hi]; };
  assert.deepEqual(band('story'), [825, 2474]);
  assert.deepEqual(band('normal'), [1650, 3399]);
  assert.deepEqual(band('hard'), [2475, 3399]);
  assert.deepEqual(band('brutal'), [3400, 5100], 'Brutal: deadly up to 1.5x the deadly line');
  assert.ok(!table.act(P1, { type: 'settings', patch: { difficulty: 'brutal' } }).ok);
  assert.ok(table.act(DM, { type: 'settings', patch: { difficulty: 'hard' } }).ok);
  assert.equal(difficultyOf(st()), 'hard');
  st().settings.difficulty = 'silly' as never;
  assert.equal(difficultyOf(st()), 'normal', 'anything odd counts as Normal');
});

test('difficulty: starting a fight logs its rating against the target, secret, with what to add from the library', () => {
  const { table, st } = setup();
  const n = st().logN;
  assert.ok(table.act(DM, { type: 'startCombat' }).ok);
  const r = rateTable(st())!;
  assert.equal(r.a.rating, 'trivial');
  assert.equal(r.verdict, 'below');
  assert.equal(fightFoes(st()).length, 3);
  const line = st().log.find(e => e.n > n && e.key === 'log.difficulty')!;
  assert.ok(line.secret, 'DM side only');
  // plain words for the DM; the AI's English text keeps the numbers, which the DM sees on hover (".tip")
  assert.match(line.text, /^This fight looks trivial for the party \(easier than your Normal setting; add .*Kobold (guard|foreman).*, or scale the fight\) \[113 adjusted XP; Normal wants 1650 to 3399\]$/);
  assert.doesNotMatch(line.text, /Wolf|Ogre/, 'same kind first');
  assert.equal(tr('en', `${line.key}.tip`, line.params), '113 adjusted XP; Normal wants 1650 to 3399');
  assert.match(tr('de', line.key!, line.params), /^Dieser Kampf wirkt trivial für die Gruppe \(leichter als deine Einstellung Normal; .*dazunehmen oder den Kampf anpassen\)$/);
});

test('difficulty: a fight on target or above says so; no line without enemies', () => {
  const { table, st } = setup(s => (s.settings.difficulty = 'story'));
  for (const [x, y] of [[16, 5], [16, 6], [17, 5], [17, 6]]) table.act(DM, { type: 'placeToken', libraryId: 'boss', x, y });
  table.act(DM, { type: 'startCombat' });
  assert.match(st().log.find(e => e.key === 'log.difficulty')!.text, /^This fight looks deadly for the party \(harder than your Story setting\) \[/);
  const { table: t2, st: s2 } = setup();
  for (const t of npcs(s2())) t2.act(DM, { type: 'removeToken', token: t.id });
  t2.act(DM, { type: 'startCombat' });
  assert.equal(s2().log.find(e => e.key === 'log.difficulty'), undefined);
});

test('difficulty: suggestions name one kind each, same kind first, each reaching the band', () => {
  const { st } = setup();
  const s = st(), levels = partyLevels(s), foes = fightFoes(s);
  const tip = suggestion(levels, foes, Object.values(s.library), 'normal');
  assert.match(tip, /^add \d+ Kobold \w+ \(CR [\d/]+\)( or \d+ Kobold \w+ \(CR [\d/]+\))?$/);
  assert.equal(suggestion(levels, foes, Object.values(s.library), 'story').length > 0, true);
  // no library creature of a fitting kind: any fitting CR
  const plain = Object.values(s.library).filter(t => !/kobold/i.test(t.sheet.name));
  assert.match(suggestion(levels, foes, plain, 'normal'), /Wolf|Ogre/);
});

test('difficulty: planScale reaches each band with kin, never past its top (Brutal: 1.5x deadly)', () => {
  const { st } = setup();
  const s = st(), levels = partyLevels(s), foes = fightFoes(s), lib = Object.values(s.library);
  for (const d of DIFFICULTY_SETTINGS) {
    const p = planScale(levels, foes, lib, d);
    assert.ok(p.reached, `${d} reached`);
    assert.ok(p.after.adjusted >= p.target.lo && p.after.adjusted <= p.target.hi, `${d}: ${p.after.adjusted} in ${p.target.lo}-${p.target.hi}`);
    assert.ok(p.after.adjusted <= Math.round(p.before.budget.deadly * 1.5));
    assert.ok(p.adds.every(t => /^Kobold/.test(t.sheet.name)), `${d}: kobolds only (${p.adds.map(t => t.sheet.name)})`);
    assert.ok(p.adds.length <= 8);
  }
  // already in the band: nothing to add
  const many = [...foes, ...Array(3).fill({ name: 'Kobold foreman', cr: '2', libraryId: 'boss' })];
  assert.equal(planScale(levels, many, lib, 'normal').adds.length, 0);
});

test('scaleFight: during a fight it adds kin next to the enemies, on free squares on their side of the wall, and they join', () => {
  const { table, st } = setup(s => (s.settings.difficulty = 'hard'));
  table.act(DM, { type: 'startCombat' });
  const before = npcs(st()).length, order = st().combat!.order.length;
  assert.ok(!table.act(P1, { type: 'scaleFight' }).ok, 'DM side only');
  const r = table.act(DM, { type: 'scaleFight' });
  assert.ok(r.ok, String(r.error));
  const d = r.data as { added: number; after: number; lo: number; hi: number; reached: boolean; tokens: string[] };
  assert.ok(d.added > 0 && d.reached && d.after >= d.lo && d.after <= d.hi, JSON.stringify(d));
  assert.equal(npcs(st()).length, before + d.added);
  assert.equal(st().combat!.order.length, order + d.added, 'they roll initiative and join');
  const sc = st().scenes.s1, spots = Object.values(sc.tokens).map(t => `${t.x},${t.y}`);
  assert.equal(new Set(spots).size, spots.length, 'nobody shares a square');
  for (const id of d.tokens) {
    const t = sc.tokens[id];
    assert.ok(!isBlocked(sc, t.x, t.y, t.size), 'not in a wall');
    assert.ok(t.x > 9, `${t.x},${t.y} on the kobolds' side of the wall`);
    assert.match(st().characters[t.charId!].sheet.name, /^Kobold/);
  }
  assert.equal(rateTable(st())!.verdict, 'on');
  assert.match(st().log.at(-1)!.text, /Cellar scaled: .* added \(113 to \d+ adjusted XP, now Hard\)/);
  // on target now: nothing more (refused, so no undo step)
  assert.equal(table.act(DM, { type: 'scaleFight' }).errorKey, 'err.scale.onTarget');
  // one undo takes the scaling back
  table.act(DM, { type: 'undo' });
  assert.equal(npcs(st()).length, before);
});

test('scaleFight: before the fight it places hidden kin for hidden enemies; no enemies, no party: refused', () => {
  const { table, st } = setup();
  for (const t of npcs(st())) table.act(DM, { type: 'setHidden', token: t.id, hidden: true });
  for (const t of npcs(st())) st().scenes.s1.tokens[t.id].hidden = true;
  const d = table.act(DM, { type: 'scaleFight' }).data as { tokens: string[] };
  assert.ok(d.tokens.length);
  for (const id of d.tokens) assert.equal(st().scenes.s1.tokens[id].hidden, true);
  assert.equal(st().combat, null, 'no fight started');
  const { table: t2, st: s2 } = setup();
  for (const t of npcs(s2())) t2.act(DM, { type: 'removeToken', token: t.id });
  assert.equal(t2.act(DM, { type: 'scaleFight' }).errorKey, 'err.scale.noFoes');
});

test('scaleFight: a prepared fight grows its groups into the band', () => {
  const { table, st } = setup(s => (s.settings.difficulty = 'brutal'));
  table.act(DM, { type: 'area', name: 'the den', cells: ['15,1', '16,1', '17,1', '15,2', '16,2', '17,2'] });
  const id = (table.act(DM, { type: 'encounterPrep', name: 'Den', groups: [{ libraryId: 'kob', count: 2, area: 'the den' }, { libraryId: 'wolf', count: 1, area: 'the den' }] }).data as { id: string }).id;
  const r = table.act(DM, { type: 'scaleFight', fight: id });
  assert.ok(r.ok, String(r.error));
  const e = st().scenes.s1.encounters![0];
  const foes = e.groups.flatMap(g => Array(g.count).fill({ name: st().library[g.libraryId].sheet.name, cr: st().library[g.libraryId].cr }));
  const a = assess(partyLevels(st()), foes);
  assert.ok(a.adjusted >= 3400 && a.adjusted <= 5100, `Brutal: ${a.adjusted}`);
  assert.ok(e.groups.every(g => g.area), 'new groups stand in the den too');
  assert.equal(npcs(st()).length, 3, 'nothing placed on the map yet');
  assert.equal(table.act(DM, { type: 'scaleFight', fight: 'nope' }).errorKey, 'err.fight.none');
});

test("tactic hint: an NPC's turn names the targets worth it and says when to retreat; PCs get none", () => {
  const { table, st } = setup();
  const s = st();
  s.characters.zib.conditions.push('concentrating');
  s.characters.wen.sheet.hp.cur = 3;
  const kob = npcs(s)[0];
  // bring Wen and Zib within reach of the kobold
  s.scenes.s1.tokens.tw.x = 12; s.scenes.s1.tokens.tw.y = 5;
  s.scenes.s1.tokens.tz.x = 12; s.scenes.s1.tokens.tz.y = 6;
  const hint = tacticHint(s, kob.id);
  assert.match(hint, /^hint: go for (Zib|Wen) \((concentrating|30% HP)[^)]*\) or (Zib|Wen)/);
  assert.match(hint, /gang up with allies|flank/);
  assert.equal(tacticHint(s, 'tw'), '', 'not for PCs');
  s.characters[kob.charId!].sheet.hp.cur = 1; // of 5
  assert.match(tacticHint(s, kob.id), /at 20% HP: retreat, flee or beg unless fanatical or mindless/);
  void table;
});

test('engine target: one it reaches that is bloodied or concentrating beats the nearest; out of reach only by distance', () => {
  const { st } = setup();
  const s = st(), sc = s.scenes.s1;
  const from = { x: 10, y: 5, size: 1 };
  const at = (id: string, x: number, y: number) => { sc.tokens[id].x = x; sc.tokens[id].y = y; return { t: sc.tokens[id], c: s.characters[sc.tokens[id].charId!] }; };
  const near = at('tana', 11, 5), hurt = at('tbo', 13, 5);
  s.characters.bo.sheet.hp.cur = 5;
  assert.ok(foeScore(s, from, hurt, 30, 5) < foeScore(s, from, near, 30, 5), 'the bloodied one in reach');
  const far = at('tcy', 19, 11);
  s.characters.cy.sheet.hp.cur = 1;
  assert.ok(foeScore(s, from, near, 30, 5) < foeScore(s, from, far, 30, 5), 'out of reach: no matter how hurt');
  s.characters.dee.conditions.push('concentrating');
  const conc = at('tdee', 14, 6);
  assert.ok(foeScore(s, from, conc, 30, 5) < foeScore(s, from, near, 30, 5), 'concentrating');
});

test('engine target: monsterTurn goes for the bloodied PC two squares away over the full-HP one next to it', () => {
  const { table, st } = setup();
  const s = st(), sc = s.scenes.s1;
  for (const t of npcs(s).slice(1)) table.act(DM, { type: 'removeToken', token: t.id });
  const kob = npcs(st())[0];
  sc.tokens[kob.id].x = 14; sc.tokens[kob.id].y = 5;
  sc.tokens.tana.x = 15; sc.tokens.tana.y = 5; // next to it, full HP
  sc.tokens.tbo.x = 12; sc.tokens.tbo.y = 5; // two squares off, bloodied
  s.characters.bo.sheet.hp.cur = 6;
  table.act(DM, { type: 'startCombat', tokens: [kob.id, 'tana', 'tbo'] });
  const r = table.act(DM, { type: 'monsterTurn', token: kob.id }).data as { attack?: { target: string } };
  assert.equal(r.attack?.target, 'Bo');
});
