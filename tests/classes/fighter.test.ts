// Fighter: fighting styles, Second Wind, Action Surge, Champion, every Battle Master maneuver, Eldritch Knight.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ARMED, ARTISAN_TOOLS, MANEUVERS, supDice, supDie } from '../../shared/classes/fighter.ts';
import { CLASSES, FEATURES } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { classSpells } from '../../shared/spells/index.ts';
import { SPELLS, acOf, statsOf } from '../../shared/spells.ts';
import type { Attack, GameState } from '../../shared/types.ts';
import { migrate } from '../../server/store.ts';
import { DM, P1, fight } from './helper.ts';

const root = join(import.meta.dirname, '..', '..');
const ALL = { 'combat-superiority': MANEUVERS };
const bm = (choices: Record<string, string | string[]> = {}, o: Parameters<typeof fight>[2] = {}) => fight('fighter', 3, { subclass: 'battle-master', choices: { ...ALL, ...choices }, ...o });
const dice = (t: ReturnType<typeof fight>) => t.hero().resources?.['combat-superiority'] || 0;
const lastAttackRoll = (t: ReturnType<typeof fight>, who: string) => t.events.filter(e => e.type === 'roll' && e.who === who && e.label.includes('->')).at(-1) as { dice: number[]; expr: string };
const hpOf = (t: ReturnType<typeof fight>) => t.ch(t.foe.char).sheet.hp.cur;
const kobAttacks = (t: ReturnType<typeof fight>, target: string) => t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: [target] });

/* -------------------------------------------------------------- base class */

test('fighter: Mop Grubb (ported) keeps AC 17 with Defense already in it, and his bar works', () => {
  const s = migrate(JSON.parse(readFileSync(join(root, 'campaigns/guild-of-last-resort/campaign.json'), 'utf8')) as GameState);
  const mop = s.characters.mop;
  assert.equal(mop.sheet.choices?.['fighting-style'], 'defense');
  assert.equal(acOf(mop), 17);
  const ids = hotbarOf(s, 'mop').entries.map(e => e.id);
  assert.ok(ids.includes('feat:second-wind') && !ids.includes('feat:action-surge')); // level 1
});

test('fighter: Second Wind heals 1d10 + level once per short rest; Action Surge gives an action back', () => {
  const t = fight('fighter', 2);
  t.hero().sheet.hp.cur = 1;
  t.q.push(6);
  assert.equal(t.use('feat:second-wind').error, undefined);
  assert.equal(t.hero().sheet.hp.cur, 9);
  assert.ok(t.use('feat:second-wind').error);
  t.use('w:0', [t.foe.token]);
  assert.equal(t.table.state.combat!.economy.hero.action, false);
  t.use('feat:action-surge');
  assert.equal(t.table.state.combat!.economy.hero.action, true);
  assert.ok(t.use('feat:action-surge').error); // once per short rest
});

test('fighter: Archery +2 to hit with a ranged weapon only', () => {
  const bow: Attack[] = [{ name: 'Longbow', bonus: 5, damage: '1d8+3 piercing' }, { name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' }];
  const t = fight('fighter', 1, { choices: { 'fighting-style': 'archery' }, attacks: bow });
  t.use('w:0', [t.foe.token]);
  assert.match(lastAttackRoll(t, 'Fighter').expr, /\+2$/);
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero' });
  t.use('w:1', [t.foe.token]);
  assert.doesNotMatch(lastAttackRoll(t, 'Fighter').expr, /\+2$/);
});

test('fighter: Defense +1 AC in armour, not without it or when the sheet already counts it', () => {
  const t = fight('fighter', 1, { choices: { 'fighting-style': 'defense' }, noFight: true });
  const h = t.hero();
  assert.equal(acOf(h), 13);
  h.sheet.inventory = ['Chain mail'];
  assert.equal(acOf(h), 14);
  h.sheet.features = ['Fighting Style: Defense (+1 AC, included)'];
  assert.equal(acOf(h), 13);
});

test('fighter: Dueling +2 damage with a one-handed melee weapon', () => {
  const t = fight('fighter', 1, { choices: { 'fighting-style': 'dueling' } });
  t.q.push(15, 4);
  t.use('w:0', [t.foe.token]);
  assert.equal(hpOf(t), 30 - 9);
});

test('fighter: Great Weapon Fighting rerolls 1s and 2s once', () => {
  const gs: Attack[] = [{ name: 'Greatsword', bonus: 5, damage: '2d6+3 slashing' }];
  const t = fight('fighter', 1, { choices: { 'fighting-style': 'great-weapon' }, attacks: gs });
  t.q.push(15, 1, 5, 2, 6);
  t.use('w:0', [t.foe.token]);
  assert.equal(hpOf(t), 30 - 14);
  const u = fight('fighter', 1, { choices: { 'fighting-style': 'defense' }, attacks: gs });
  u.q.push(15, 1, 2);
  u.use('w:0', [u.foe.token]);
  assert.equal(hpOf(u), 30 - 6);
});

test('fighter: Protection gives disadvantage on an attack against an ally next to you (shield, reaction)', () => {
  const t = fight('fighter', 1, { choices: { 'fighting-style': 'protection' } });
  t.hero().sheet.inventory = ['Shield'];
  kobAttacks(t, 'tz');
  assert.equal(lastAttackRoll(t, 'Kobold').dice.length, 2);
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  kobAttacks(t, 'tz'); // reaction spent: normal roll
  assert.equal(lastAttackRoll(t, 'Kobold').dice.length, 1);
  const u = fight('fighter', 1, { choices: { 'fighting-style': 'protection' } }); // no shield
  kobAttacks(u, 'tz');
  assert.equal(lastAttackRoll(u, 'Kobold').dice.length, 1);
});

test('fighter: Two-Weapon Fighting adds the modifier to the off-hand attack', () => {
  const off: Attack[] = [{ name: 'Shortsword', bonus: 5, damage: '1d6 piercing', hand: 'off' }];
  const t = fight('fighter', 1, { choices: { 'fighting-style': 'two-weapon' }, attacks: off });
  t.q.push(1); // the main hand first (the unarmed strike, a miss): the off hand follows it
  t.use('w:1', [t.foe.token]);
  t.q.push(15, 4);
  t.use('w:0', [t.foe.token]);
  assert.equal(hpOf(t), 30 - 7);
  const u = fight('fighter', 1, { choices: { 'fighting-style': 'defense' }, attacks: off });
  u.q.push(1);
  u.use('w:1', [u.foe.token]);
  u.q.push(15, 4);
  u.use('w:0', [u.foe.token]);
  assert.equal(hpOf(u), 30 - 4);
});

test('fighter: Champion crits on 19', () => {
  const t = fight('fighter', 3, { subclass: 'champion' });
  t.q.push(19, 4, 4);
  const r = t.use('w:0', [t.foe.token]);
  assert.equal((r.data as { crit: boolean }).crit, true);
  assert.equal(hpOf(t), 30 - 11);
  const u = fight('fighter', 3);
  u.q.push(19, 4);
  assert.equal((u.use('w:0', [u.foe.token]).data as { crit: boolean }).crit, false);
});

/* ------------------------------------------------------------ Battle Master */

test('battle master: data (dice, die, choices) and only the picked maneuvers on the bar', () => {
  assert.deepEqual([3, 7, 15].map(supDice), [4, 5, 6]);
  assert.deepEqual([3, 10, 18].map(supDie), ['d8', 'd10', 'd12']);
  const cs = FEATURES.find(f => f.id === 'combat-superiority')!;
  assert.equal(cs.choices!.count, 3);
  assert.equal(cs.choices!.options.length, 16);
  assert.deepEqual(FEATURES.find(f => f.id === 'student-of-war')!.choices!.options, ARTISAN_TOOLS);
  const t = fight('fighter', 3, { subclass: 'battle-master', choices: { 'combat-superiority': ['trip-attack', 'parry', 'rally'] } });
  const bar = hotbarOf(t.table.state, 'hero').entries;
  const mv = bar.filter(e => MANEUVERS.includes(e.id.slice(5))).map(e => e.id);
  assert.deepEqual(mv.sort(), ['feat:parry', 'feat:rally', 'feat:trip-attack']);
  const trip = bar.find(e => e.id === 'feat:trip-attack')!;
  assert.equal(trip.cost, 'free');
  assert.deepEqual(trip.uses, { left: 4, max: 4 });
  assert.equal(bar.find(e => e.id === 'feat:parry')!.cost, 'reaction');
  assert.equal(bar.find(e => e.id === 'feat:rally')!.cost, 'bonus');
  // every maneuver: name and text in both languages
  for (const id of MANEUVERS) for (const lang of ['en', 'de'] as const) assert.ok(CLASSES.fighter[lang][`hb.${id}`] && CLASSES.fighter[lang][`hb.${id}.text`], `${lang} ${id}`);
});

test('battle master: Trip Attack readies, spends the die on a hit, knocks prone on a failed STR save', () => {
  const t = bm();
  t.use('feat:trip-attack');
  t.q.push(15, 4, 4, 2);
  t.use('w:0', [t.foe.token]);
  assert.equal(hpOf(t), 30 - 11);
  assert.ok(t.ch(t.foe.char).conditions.includes('prone'));
  assert.equal(dice(t), 1);
  assert.equal(hotbarOf(t.table.state, 'hero').entries.find(e => e.id === 'feat:trip-attack')!.uses!.left, 3);
});

test('battle master: a readied maneuver stays on a miss (no die), clicking again puts it away, the turn end clears it', () => {
  const t = bm();
  t.use('feat:pushing-attack');
  t.q.push(2);
  t.use('w:0', [t.foe.token]);
  assert.equal(dice(t), 0);
  assert.equal(t.hero().resources?.['_arm:pushing-attack'], 1);
  t.use('feat:pushing-attack');
  assert.equal(t.hero().resources?.['_arm:pushing-attack'], undefined);
  t.use('feat:pushing-attack');
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.hero().resources?.['_arm:pushing-attack'], undefined);
});

test('battle master: Precision Attack adds the die only to a miss', () => {
  const t = bm();
  t.use('feat:precision-attack');
  t.q.push(15, 4); // hits anyway: no die
  t.use('w:0', [t.foe.token]);
  assert.equal(dice(t), 0);
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero' });
  t.q.push(5, 4, 4); // 10 vs AC 12, +4 = 14: hit
  const r = t.use('w:0', [t.foe.token]);
  assert.equal((r.data as { hit: boolean }).hit, true);
  assert.equal(dice(t), 1);
});

test('battle master: Pushing Attack pushes 15 ft', () => {
  const t = bm();
  t.use('feat:pushing-attack');
  t.q.push(15, 4, 4, 2);
  t.use('w:0', [t.foe.token]);
  const kt = t.table.state.scenes.s1.tokens[t.foe.token];
  assert.deepEqual([kt.x, kt.y], [5, 1]);
});

test('battle master: Disarming Attack drops the weapon (unarmed until it picks it up), Weapon Bond holds on', () => {
  const t = bm({ 'combat-superiority': ['disarming-attack'] }); // no Parry on the punch
  t.use('feat:disarming-attack');
  t.q.push(15, 4, 4, 2);
  t.use('w:0', [t.foe.token]);
  const kob = t.ch(t.foe.char);
  assert.ok(kob.conditions.includes('disarmed'));
  const hp = t.hero().sheet.hp.cur;
  t.q.push(15);
  kobAttacks(t, 'th');
  assert.equal(t.hero().sheet.hp.cur, hp - 1); // a punch
  t.table.act(DM, { type: 'nextTurn' }); // Zib
  t.table.act(DM, { type: 'nextTurn' }); // the kobold picks it up
  assert.ok(!kob.conditions.includes('disarmed'));
  assert.equal(t.table.state.combat!.economy[kob.id].moved, 15);
  const u = bm({}, { mut: s => void (s.library.kob.sheet.features = ['Weapon Bond']) }); // the kobold can't be disarmed
  u.use('feat:disarming-attack');
  u.q.push(15, 4, 4, 2);
  u.use('w:0', [u.foe.token]);
  assert.ok(!u.ch(u.foe.char).conditions.includes('disarmed'));
});

test('battle master: Distracting Strike gives the next ally attack advantage', () => {
  const t = bm();
  t.use('feat:distracting-strike');
  t.q.push(15, 4, 4);
  t.use('w:0', [t.foe.token]);
  assert.ok(t.ch(t.foe.char).conditions.includes('distracted'));
  t.table.act(DM, { type: 'use', char: 'zib', action: 'w:0', targets: [t.foe.token] });
  assert.equal(lastAttackRoll(t, 'Zib').dice.length, 2);
  assert.ok(!t.ch(t.foe.char).conditions.includes('distracted'));
});

test('battle master: Goading Attack: disadvantage against others until the end of your next turn', () => {
  const t = bm();
  t.use('feat:goading-attack');
  t.q.push(15, 4, 4, 2);
  t.use('w:0', [t.foe.token]);
  kobAttacks(t, 'tz');
  assert.equal(lastAttackRoll(t, 'Kobold').dice.length, 2);
  kobAttacks(t, 'th');
  assert.equal(lastAttackRoll(t, 'Kobold').dice.length, 1);
  for (let i = 0; i < 3; i++) t.table.act(DM, { type: 'nextTurn' }); // back to the hero
  assert.ok(t.ch(t.foe.char).conditions.includes('goaded'));
  t.table.act(DM, { type: 'nextTurn' }); // the hero's next turn ends
  assert.ok(!t.ch(t.foe.char).conditions.includes('goaded'));
});

test('battle master: Menacing Attack frightens (disadvantage on attacks and checks)', () => {
  const t = bm();
  t.use('feat:menacing-attack');
  t.q.push(15, 4, 4, 2);
  t.use('w:0', [t.foe.token]);
  assert.ok(t.ch(t.foe.char).conditions.includes('menaced'));
  kobAttacks(t, 'th');
  assert.equal(lastAttackRoll(t, 'Kobold').dice.length, 2);
});

test('battle master: Sweeping Attack hits a second creature next to the target if the roll beats its AC', () => {
  const t = bm();
  const k2 = t.table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 2, y: 2 }).data as { char: string };
  t.use('feat:sweeping-attack');
  t.q.push(15, 4, 5);
  t.use('w:0', [t.foe.token]);
  assert.equal(hpOf(t), 30 - 7); // no extra die on the target
  assert.equal(t.ch(k2.char).sheet.hp.cur, 25);
  assert.equal(dice(t), 1);
});

test('battle master: Maneuvering Attack moves the ally away from the target with its reaction', () => {
  const t = bm();
  t.use('feat:maneuvering-attack', ['tz']);
  t.q.push(15, 4, 4);
  t.use('w:0', [t.foe.token]);
  const z = t.table.state.scenes.s1.tokens.tz;
  assert.notDeepEqual([z.x, z.y], [1, 2]);
  assert.equal(t.table.state.combat!.economy.zib.reaction, false);
  assert.ok(t.use('feat:maneuvering-attack', [t.foe.token]).error); // allies only
});

test('battle master: Lunging Attack reaches 10 ft and adds the die', () => {
  const t = bm({}, { mut: s => void (s.scenes.s1.tokens.tz.x = 5) });
  const kt = t.table.state.scenes.s1.tokens[t.foe.token];
  kt.x = 3;
  t.q.push(15, 4, 4);
  assert.equal(t.use('feat:lunging-attack', [t.foe.token]).error, undefined);
  assert.equal(t.table.state.scenes.s1.tokens.th.x, 1); // didn't walk
  assert.equal(hpOf(t), 30 - 11);
  assert.equal(t.table.state.combat!.economy.hero.action, false);
});

test('battle master: Feinting Attack: bonus action, advantage on the next attack, die on the hit', () => {
  const t = bm();
  t.use('feat:feinting-attack', [t.foe.token]);
  assert.equal(t.table.state.combat!.economy.hero.bonus, false);
  assert.equal(dice(t), 1);
  t.q.push(15, 3, 4, 4);
  t.use('w:0', [t.foe.token]);
  assert.equal(lastAttackRoll(t, 'Fighter').dice.length, 2);
  assert.equal(hpOf(t), 30 - 11);
});

test('battle master: Rally gives temporary hit points; Evasive Footwork raises AC this turn', () => {
  const t = bm();
  t.q.push(5);
  t.use('feat:rally', ['tz']);
  assert.equal(t.ch('zib').sheet.hp.temp, 5);
  const ac = acOf(t.hero());
  t.q.push(3);
  t.use('feat:evasive-footwork');
  assert.equal(acOf(t.hero()), ac + 3);
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(acOf(t.hero()), ac);
  assert.equal(dice(t), 2);
});

test("battle master: Commander's Strike: your attack and bonus action, the ally attacks with its reaction", () => {
  const t = bm();
  t.q.push(15, 4);
  assert.equal(t.use('feat:commanders-strike', ['tz']).error, undefined);
  assert.equal(hpOf(t), 30 - 5); // unarmed 1 + d8 4
  const eco = t.table.state.combat!.economy;
  assert.deepEqual([eco.hero.action, eco.hero.bonus, eco.zib.reaction], [false, false, false]);
});

test('battle master: Riposte strikes back at once for NPC/offline, asks an online player', () => {
  const t = bm();
  t.q.push(1, 15, 4, 4);
  kobAttacks(t, 'th');
  assert.equal(hpOf(t), 30 - 11);
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  const u = bm({}, { mut: s => void (s.players.p1.online = true) });
  u.q.push(1);
  kobAttacks(u, 'th');
  assert.equal(u.hero().ask?.feature, 'riposte');
  u.q.push(15, 4, 4);
  u.table.act(P1, { type: 'react', char: 'hero', use: true });
  assert.equal(hpOf(u), 30 - 11);
  assert.equal(u.table.state.combat!.economy.hero.reaction, false);
  assert.ok(u.use('feat:riposte', [u.foe.token]).error); // nothing to riposte now
});

test('battle master: Parry takes die + DEX off a melee hit (asked players get it back)', () => {
  const t = bm();
  const max = t.hero().sheet.hp.max;
  t.q.push(15, 4, 4); // dagger 1d4+2 = 6, parry 4 + DEX 0
  kobAttacks(t, 'th');
  assert.equal(t.hero().sheet.hp.cur, max - 2);
  const u = bm({}, { mut: s => void (s.players.p1.online = true) });
  u.q.push(15, 4);
  kobAttacks(u, 'th');
  assert.equal(u.hero().sheet.hp.cur, max - 6);
  assert.equal(u.hero().ask?.feature, 'parry');
  u.q.push(4);
  u.table.act(P1, { type: 'react', char: 'hero', use: true });
  assert.equal(u.hero().sheet.hp.cur, max - 2);
});

test('battle master: superiority dice come back on a short rest', () => {
  const t = bm();
  t.use('feat:evasive-footwork');
  assert.equal(dice(t), 1);
  t.table.act(DM, { type: 'endCombat' });
  t.table.act(DM, { type: 'rest', kind: 'short', chars: ['hero'] });
  assert.equal(dice(t), 0);
  assert.ok(!t.hero().conditions.includes('evasive'));
  assert.ok(ARMED.every(id => MANEUVERS.includes(id)));
});

/* ---------------------------------------------------------- Eldritch Knight */

test('eldritch knight: INT third caster, abjuration/evocation with one free pick at 3, Weapon Bond on the bar', () => {
  const t = fight('fighter', 3, { subclass: 'eldritch-knight', noFight: true });
  const st = statsOf(t.hero());
  assert.equal(st.castAb, 'int');
  assert.deepEqual(st.slotsMax, [2]);
  const sc = CLASSES.fighter.subclasses.find(s => s.id === 'eldritch-knight')!.spellcasting!;
  assert.deepEqual([sc.cantrips(3), sc.known!(3), sc.anySchool!(3), sc.anySchool!(8)], [2, 3, 1, 2]);
  assert.deepEqual(sc.schools, ['abj', 'evo']);
  const ok = classSpells('wizard', 1).filter(k => SPELLS[k].lvl === 1 && sc.schools!.includes(SPELLS[k].school));
  assert.ok(ok.includes('shield') && ok.includes('magic missile'));
  const bond = hotbarOf(t.table.state, 'hero').entries.find(e => e.id === 'feat:weapon-bond')!;
  assert.equal(bond.cost, 'bonus');
  t.hero().conditions.push('disarmed');
  t.use('feat:weapon-bond');
  assert.ok(!t.hero().conditions.includes('disarmed'));
});
