// Paladin, PHB levels 1-3: Divine Sense, Lay on Hands, Fighting Style, Spellcasting, Divine Smite, Divine
// Health, Channel Divinity and the three oaths (Devotion, Ancients, Vengeance) with their oath spells.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLASSES } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { DM, fight, type HeroOpts } from './helper.ts';
import { addCond } from '../../server/rules/core.ts'; // after the helper (it loads the table first: import cycle)

const err = (r: unknown) => (r as { error?: string }).error ?? '';
const CHA = { abilities: { cha: 16 } }; // +3
const SHIELD_HERO = (s: GameState) => s.characters.hero.sheet.inventory.push('Shield');
const lastAttack = (t: { state: GameState }) => [...t.state.log].reverse().find(e => e.kind === 'roll' && / -> /.test(e.text))!.text;
const rolls = (events: { type: string }[], re: RegExp) => (events as { type: string; label?: string; expr?: string; dice?: number[] }[]).filter(e => e.type === 'roll' && re.test(e.label || ''));
const dmgRoll = (events: { type: string }[]) => rolls(events, / damage$/).at(-1)!;
const feats = (t: { state: GameState }) => Object.fromEntries(hotbarOf(t.state, 'hero').entries.filter(e => e.kind === 'feature').map(e => [e.id, e]));
/** The kobold counts as this kind of creature (its race on the stat block). */
const kobAs = (race: string) => (s: GameState) => void (s.library.kob.sheet.race = race);
const pal = (level: number, o: HeroOpts & { mut?: (s: GameState) => void; noFight?: boolean } = {}) => fight('paladin', level, { ...CHA, ...o });

test('paladin: data (hit die, saves, half-caster on CHA, prepared count, oath spells, texts)', () => {
  const p = CLASSES.paladin;
  assert.equal(p.hitDie, 10);
  assert.deepEqual(p.saves, ['wis', 'cha']);
  assert.deepEqual([p.spellcasting!.ability, p.spellcasting!.kind], ['cha', 'half']);
  assert.deepEqual([1, 2, 3, 5].map(L => p.spellcasting!.prepared!(L, 3)), [0, 4, 4, 5]); // CHA mod + half level
  assert.equal(p.spellcasting!.prepared!(2, -1), 1); // at least one
  const st = (level: number) => statsOf(pal(level, { noFight: true }).hero());
  assert.deepEqual([st(1).slotsMax, st(2).slotsMax, st(3).slotsMax], [[], [2], [3]]);
  assert.equal(st(2).spellDc, 8 + 2 + 3);
  assert.deepEqual(p.features.find(f => f.id === 'fighting-style-paladin')!.choices, { count: 1, options: ['defense', 'dueling', 'great-weapon', 'protection'], key: 'style' });
  assert.equal(p.subclassLevel, 3);
  assert.deepEqual(p.subclasses.map(s => [s.id, s.spells![3]]), [
    ['devotion', ['protection from evil and good', 'sanctuary']],
    ['ancients', ['ensnaring strike', 'speak with animals']],
    ['vengeance', ['bane', "hunter's mark"]],
  ]);
  for (const f of [...p.features, ...p.subclasses.flatMap(s => s.features)]) {
    for (const k of [`hb.${f.id}`, `hb.${f.id}.text`]) assert.ok(p.en[k] && p.de[k], k);
    assert.ok(f.text, `${f.id} has a description`);
  }
});

test('paladin: bar per level and oath, costs and uses', () => {
  const at = (level: number, subclass?: string) => feats(pal(level, { subclass, noFight: true }).table);
  const l1 = at(1);
  assert.deepEqual(Object.keys(l1).sort(), ['feat:divine-sense', 'feat:lay-on-hands']);
  assert.equal(l1['feat:divine-sense'].cost, 'action');
  assert.deepEqual(l1['feat:divine-sense'].uses, { left: 4, max: 4 }); // 1 + CHA
  assert.deepEqual(l1['feat:lay-on-hands'].uses, { left: 5, max: 5 });
  assert.equal(at(2)['feat:divine-smite'].cost, 'free');
  assert.deepEqual(at(3)['feat:lay-on-hands'].uses, { left: 15, max: 15 });
  const dev = at(3, 'devotion');
  assert.deepEqual([dev['feat:sacred-weapon'].cost, dev['feat:turn-the-unholy'].cost], ['action', 'action']);
  assert.deepEqual(dev['feat:sacred-weapon'].uses, { left: 1, max: 1 });
  const anc = at(3, 'ancients');
  assert.deepEqual([anc['feat:natures-wrath'].cost, anc['feat:natures-wrath'].rangeFt, anc['feat:turn-the-faithless'].cost], ['action', 10, 'action']);
  const ven = at(3, 'vengeance');
  assert.deepEqual([ven['feat:abjure-enemy'].cost, ven['feat:abjure-enemy'].rangeFt, ven['feat:vow-of-enmity'].cost, ven['feat:vow-of-enmity'].rangeFt], ['action', 60, 'bonus', 10]);
  assert.equal(at(3, 'devotion')['feat:abjure-enemy'], undefined);
});

test('paladin: oath spells are always prepared (on the bar without being on the sheet)', () => {
  const spells = (level: number, subclass: string) => hotbarOf(pal(level, { subclass, noFight: true }).table.state, 'hero').entries.filter(e => e.kind === 'spell').map(e => e.id);
  assert.deepEqual(spells(3, 'devotion').sort(), ['spell:protection from evil and good', 'spell:sanctuary']);
  assert.deepEqual(spells(3, 'vengeance').sort(), ['spell:bane', "spell:hunter's mark"]);
  assert.deepEqual(spells(2, 'devotion'), []); // oath at 3
  const t = pal(3, { subclass: 'vengeance' });
  t.q.push(1); // the kobold's CHA save fails
  const r = t.use('spell:bane', [t.foe.token]);
  assert.equal(err(r), '');
  assert.equal(t.hero().resources?.slot1, 1);
});

test('paladin: Divine Sense counts celestials, fiends and undead within 60 ft; the DM gets names', () => {
  const t = pal(1, { mut: kobAs('Undead') });
  const r = t.use('feat:divine-sense');
  assert.deepEqual((r as { data: unknown }).data, { celestial: 0, fiend: 0, undead: 1 });
  const lines = t.table.state.log.filter(e => /senses|Divine Sense/.test(e.text));
  assert.ok(lines.some(e => !e.secret && /0 celestial, 0 fiend, 1 undead/.test(e.text)));
  assert.ok(lines.some(e => e.secret && /Kobold \(undead\)/.test(e.text)));
  assert.equal(t.hero().resources?.['divine-sense'], 1);
  // far away: nothing
  const far = pal(1, { mut: kobAs('Undead') });
  Object.assign(far.table.state.scenes.s1.tokens[far.foe.token], { x: 9, y: 7 });
  far.table.state.scenes.s1.grid.feet = 10; // 90 ft away
  assert.deepEqual((far.use('feat:divine-sense') as { data: unknown }).data, { celestial: 0, fiend: 0, undead: 0 });
  // a library stat block's type counts too
  const fiend = pal(1, { mut: s => void ((s.library.kob as { type?: string }).type = 'fiend (devil)') });
  assert.deepEqual((fiend.use('feat:divine-sense') as { data: unknown }).data, { celestial: 0, fiend: 1, undead: 0 });
});

test('paladin: Lay on Hands heals from the pool, cures poison and disease for 5, not on undead', () => {
  const t = pal(3, { noFight: true });
  const zib = t.ch('zib');
  zib.sheet.hp.cur = 1;
  assert.equal(err(t.use('feat:lay-on-hands', ['tz'], { item: '2' })), '');
  assert.equal(zib.sheet.hp.cur, 3);
  t.use('feat:lay-on-hands', ['tz']); // all it takes
  assert.equal(zib.sheet.hp.cur, 7);
  assert.equal(t.hero().resources?.['lay-on-hands'], 6);
  zib.conditions.push('poisoned', 'diseased');
  t.use('feat:lay-on-hands', ['tz']); // full HP: cures
  assert.deepEqual(zib.conditions, ['diseased']);
  assert.equal(t.hero().resources?.['lay-on-hands'], 11);
  assert.match(err(t.use('feat:lay-on-hands', ['tz'], { item: 'cure' })), /5 points/); // 4 left
  t.hero().resources = {}; // (a refusal rolls the state back: fetch creatures again)
  t.use('feat:lay-on-hands', ['tz'], { item: 'cure' });
  assert.deepEqual(t.ch('zib').conditions, []);
  assert.match(err(t.use('feat:lay-on-hands', ['tz'], { item: 'cure' })), /no disease or poison/);
  const u = pal(1, { mut: kobAs('Zombie') });
  assert.match(err(u.use('feat:lay-on-hands', [u.foe.token])), /undead and constructs/);
  const low = pal(1, { noFight: true });
  low.hero().resources = { 'lay-on-hands': 1 };
  low.ch('zib').conditions.push('poisoned');
  assert.match(err(low.use('feat:lay-on-hands', ['tz'], { item: 'cure' })), /5 points/);
});

test('paladin: Divine Smite readies, picks the slot, adds 2d8 +1d8 a level (max 5d8), +1d8 vs undead, doubles on a crit', () => {
  const t = pal(2);
  assert.equal(err(t.use('feat:divine-smite')), '');
  assert.ok(t.hero().conditions.includes('smiting'));
  t.q.push(15); // hits AC 12
  t.use('w:0', [t.foe.token]);
  assert.equal(dmgRoll(t.events).expr, '1d8+3+2d8');
  assert.match(lastAttack(t.table), /Divine Smite/);
  assert.equal(t.hero().resources?.slot1, 1);
  assert.ok(!t.hero().conditions.includes('smiting')); // one hit only
  // stand down: use it again
  const off = pal(2);
  off.use('feat:divine-smite');
  off.use('feat:divine-smite');
  assert.ok(!off.hero().conditions.includes('smiting'));
  // no slot left
  const dry = pal(2);
  dry.hero().resources = { slot1: 2 };
  assert.match(err(dry.use('feat:divine-smite')), /No spell slot of level 1/);
  // a higher slot, an undead target, a crit
  const big = pal(5, { mut: kobAs('Skeleton') });
  big.use('feat:divine-smite', [], { item: '2' });
  big.q.push(20);
  big.use('w:0', [big.foe.token]);
  const r = dmgRoll(big.events);
  assert.equal(r.expr, '1d8+3+4d8'); // 3d8 for a 2nd-level slot + 1d8 undead
  assert.equal(r.dice!.length, 10); // crit: every die twice
  assert.equal(big.hero().resources?.slot2, 1);
  // capped at 5d8 (+1 vs undead)
  const top = pal(17);
  top.use('feat:divine-smite', [], { item: '5' });
  top.q.push(15);
  top.use('w:0', [top.foe.token]);
  assert.match(dmgRoll(top.events).expr!, /\+5d8\+1d8$/); // the last 1d8: Improved Divine Smite (11)
  // misses and unarmed strikes keep it ready
  const miss = pal(2);
  miss.use('feat:divine-smite');
  miss.q.push(2);
  miss.use('w:0', [miss.foe.token]);
  assert.ok(miss.hero().conditions.includes('smiting'));
  assert.equal(miss.hero().resources?.slot1, undefined);
});

test("paladin: Divine Health: can't be diseased", () => {
  const t = pal(3, { noFight: true });
  assert.equal(addCond(t.hero(), 'diseased'), false); // core addCond asks the class `immune` hook
  assert.ok(!t.hero().conditions.includes('diseased'));
  const low = pal(2, { noFight: true });
  assert.equal(addCond(low.hero(), 'diseased'), true);
});

test('paladin: Fighting Styles (Defense, Dueling, Great Weapon Fighting, Protection)', () => {
  const style = (s: string, level = 2, o: HeroOpts & { mut?: (s: GameState) => void } = {}) => pal(level, { choices: { 'fighting-style-paladin': s }, ...o });
  // Defense: +1 AC in armor
  const d = style('defense', 2, { mut: s => void (s.characters.hero.sheet.ac = 18) });
  assert.equal(acOf(d.hero()), 19);
  d.hero().sheet.ac = 10; // no armor
  assert.equal(acOf(d.hero()), 10);
  assert.equal(acOf(style('defense', 1, { mut: s => void (s.characters.hero.sheet.ac = 18) }).hero()), 18); // style at 2
  // Dueling: +2 with a one-handed melee weapon
  const du = style('dueling');
  du.q.push(15);
  du.use('w:0', [du.foe.token]);
  assert.equal(dmgRoll(du.events).expr, '1d8+3+2');
  const duGreat = style('dueling', 2, { attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }] });
  duGreat.q.push(15);
  duGreat.use('w:0', [duGreat.foe.token]);
  assert.equal(dmgRoll(duGreat.events).expr, '2d6+3');
  // Great Weapon Fighting: two-handed weapons (and versatile ones held in two hands)
  const g = style('great-weapon', 2, { attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }] });
  g.q.push(15);
  g.use('w:0', [g.foe.token]);
  assert.match(dmgRoll(g.events).expr!, /^2d6\+3\+1$/);
  const gl = style('great-weapon');
  gl.q.push(15);
  gl.use('w:0', [gl.foe.token]); // longsword in one hand (1d8)
  assert.equal(dmgRoll(gl.events).expr, '1d8+3');
  // Protection: the kobold attacks Zib next to the shield-bearing paladin: disadvantage, reaction spent
  const p = style('protection', 2, { mut: SHIELD_HERO });
  p.q.push(18, 3);
  p.table.act(DM, { type: 'use', char: p.foe.char, action: 'w:0', targets: ['tz'] });
  assert.match(lastAttack(p.table), /protected/);
  assert.equal(p.table.state.combat!.economy.hero.reaction, false);
  const noShield = style('protection');
  noShield.table.act(DM, { type: 'use', char: noShield.foe.char, action: 'w:0', targets: ['tz'] });
  assert.doesNotMatch(lastAttack(noShield.table), /protected/);
});

test('paladin: Channel Divinity is one use per short rest shared by both options', () => {
  const t = pal(3, { subclass: 'devotion' });
  t.use('feat:sacred-weapon');
  const f = feats(t.table);
  assert.equal(f['feat:sacred-weapon'].uses!.left, 0);
  assert.equal(f['feat:turn-the-unholy'].uses!.left, 0);
  assert.ok(f['feat:turn-the-unholy'].disabled);
  t.table.act(DM, { type: 'endCombat' });
  t.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(feats(t.table)['feat:turn-the-unholy'].uses!.left, 1);
});

test('paladin: Sacred Weapon adds CHA to weapon attacks for 1 minute', () => {
  const t = pal(3, { subclass: 'devotion' });
  t.use('feat:sacred-weapon');
  assert.ok(t.hero().conditions.includes('sacred-weapon'));
  assert.equal(t.hero().resources?.['_pal:sacred-weapon'], 11);
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  t.q.push(15);
  t.use('w:0', [t.foe.token]);
  assert.equal(rolls(t.events, / -> /).at(-1)!.expr, '1d20+5+3');
  // it runs out at the hero's turn in round 11
  t.hero().resources!['_pal:sacred-weapon'] = 2;
  for (let i = 0; i < 3; i++) t.table.act(DM, { type: 'nextTurn' });
  assert.ok(!t.hero().conditions.includes('sacred-weapon'));
  // used before a fight: the minute starts with the fight
  const pre = pal(3, { subclass: 'devotion', noFight: true });
  pre.use('feat:sacred-weapon');
  assert.equal(pre.hero().resources?.['_pal:sacred-weapon'], -10);
  pre.q.push(20, 1, 5);
  pre.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', pre.foe.token] });
  assert.equal(pre.hero().resources?.['_pal:sacred-weapon'], 10);
  assert.ok(pre.hero().conditions.includes('sacred-weapon'));
});

test('paladin: Turn the Unholy turns fiends and undead in 30 ft until they are hurt', () => {
  const t = pal(3, { subclass: 'devotion', mut: kobAs('Undead') });
  t.q.push(1); // WIS save fails
  const r = t.use('feat:turn-the-unholy');
  assert.deepEqual((r as { data: unknown }).data, { turned: ['Kobold'] });
  const kob = t.ch(t.foe.char);
  assert.ok(kob.conditions.includes('turned'));
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  t.q.push(15);
  t.use('w:0', [t.foe.token]);
  assert.ok(!kob.conditions.includes('turned'));
  // a living kobold is not affected
  const n = pal(3, { subclass: 'devotion' });
  assert.deepEqual((n.use('feat:turn-the-unholy') as { data: unknown }).data, { turned: [] });
});

test('paladin: Turn the Faithless turns fey and fiends (a save resists)', () => {
  const t = pal(3, { subclass: 'ancients', mut: kobAs('Fey') });
  t.q.push(20);
  assert.deepEqual((t.use('feat:turn-the-faithless') as { data: unknown }).data, { turned: [] });
  const u = pal(3, { subclass: 'ancients', mut: kobAs('Fey') });
  u.q.push(1);
  assert.deepEqual((u.use('feat:turn-the-faithless') as { data: unknown }).data, { turned: ['Kobold'] });
  const v = pal(3, { subclass: 'ancients', mut: kobAs('Undead') });
  assert.deepEqual((v.use('feat:turn-the-faithless') as { data: unknown }).data, { turned: [] });
});

test("paladin: Nature's Wrath restrains; the creature saves again at the end of its turns", () => {
  const t = pal(3, { subclass: 'ancients' });
  t.q.push(1);
  t.use('feat:natures-wrath', [t.foe.token]);
  const kob = t.ch(t.foe.char);
  assert.ok(kob.conditions.includes('restrained'));
  // initiative order: hero, kobold, Zib
  t.table.act(DM, { type: 'nextTurn' }); // the kobold
  t.q.push(2); // fails again at the end of its turn
  t.table.act(DM, { type: 'nextTurn' }); // Zib
  assert.ok(kob.conditions.includes('restrained'));
  t.table.act(DM, { type: 'nextTurn' }); // hero, round 2
  t.table.act(DM, { type: 'nextTurn' }); // the kobold
  t.q.push(20, 20); // restrained: its DEX save has disadvantage
  t.table.act(DM, { type: 'nextTurn' });
  assert.ok(!kob.conditions.includes('restrained'));
  assert.ok(t.table.state.log.some(e => /restrained ends/.test(e.text)));
  // out of reach (10 ft)
  const far = pal(3, { subclass: 'ancients' });
  Object.assign(far.table.state.scenes.s1.tokens[far.foe.token], { x: 4, y: 1 });
  far.table.state.combat!.economy.hero.moved = 30; // no movement left to walk closer
  assert.ok(err(far.use('feat:natures-wrath', [far.foe.token])));
});

test('paladin: Abjure Enemy frightens and roots at range (fiends and undead save at disadvantage), a success only slows', () => {
  const t = pal(3, { subclass: 'vengeance', mut: kobAs('Undead') });
  Object.assign(t.table.state.scenes.s1.tokens[t.foe.token], { x: 8, y: 1 }); // 35 ft: no walking
  t.q.push(20, 1); // disadvantage keeps the 1
  t.use('feat:abjure-enemy', [t.foe.token]);
  const kob = t.ch(t.foe.char);
  assert.deepEqual(t.table.state.scenes.s1.tokens.th, { id: 'th', charId: 'hero', x: 1, y: 1, size: 1 });
  assert.ok(kob.conditions.includes('frightened') && kob.conditions.includes('abjured'));
  // a success: only slowed
  const ok = pal(3, { subclass: 'vengeance' });
  ok.q.push(20);
  ok.use('feat:abjure-enemy', [ok.foe.token]);
  assert.ok(!ok.ch(ok.foe.char).conditions.includes('frightened'));
  assert.ok(ok.table.state.log.some(e => /speed is halved/.test(e.text)));
});

test('paladin: Abjure Enemy ends on damage', () => {
  const t = pal(3, { subclass: 'vengeance' });
  t.q.push(1);
  t.use('feat:abjure-enemy', [t.foe.token]);
  const kob = t.ch(t.foe.char);
  assert.ok(kob.conditions.includes('frightened'));
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  t.q.push(15);
  t.use('w:0', [t.foe.token]);
  assert.ok(!kob.conditions.includes('frightened') && !kob.conditions.includes('abjured'));
});

test('paladin: Vow of Enmity gives advantage against its target (bonus action) until it drops', () => {
  const t = pal(3, { subclass: 'vengeance' });
  t.use('feat:vow-of-enmity', [t.foe.token]);
  assert.equal(t.table.state.combat!.economy.hero.bonus, false);
  t.q.push(3, 15);
  t.use('w:0', [t.foe.token]);
  assert.match(lastAttack(t.table), /Vow of Enmity/);
  assert.equal(rolls(t.events, / -> /).at(-1)!.dice!.length, 2);
  // the vow goes when the target drops
  t.ch(t.foe.char).sheet.hp.cur = 0;
  t.ch(t.foe.char).conditions.push('dead');
  for (let i = 0; i < 3; i++) t.table.act(DM, { type: 'nextTurn' });
  assert.ok(!t.hero().conditions.some(x => x.startsWith('mark:vow-of-enmity')));
});
