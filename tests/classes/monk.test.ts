// Monk, PHB levels 1-3: every class and tradition feature (docs/classes.md checklist).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLASSES } from '../../shared/classes/index.ts';
import { buildEntries } from '../../shared/hotbar.ts';
import { acOf, speedOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { DM, P1, fight } from './helper.ts';

const ids = (f: ReturnType<typeof fight>) => buildEntries(f.hero(), f.table.state).map(e => e.id);
const entry = (f: ReturnType<typeof fight>, id: string) => buildEntries(f.hero(), f.table.state).find(e => e.id === id);
const foeTok = (f: ReturnType<typeof fight>) => f.table.state.scenes.s1.tokens[f.foe.token];

test('monk: every feature has a name and a text in English and German; disciplines are a level-up pick', () => {
  const def = CLASSES.monk;
  const feats = [...def.features, ...def.subclasses.flatMap(s => s.features)];
  for (const f of feats) for (const k of [`hb.${f.id}`, `hb.${f.id}.text`]) {
    assert.ok(def.en[k], `en ${k}`);
    assert.ok(def.de[k], `de ${k}`);
  }
  const pick = feats.find(f => f.id === 'disciple-of-the-elements')!.choices!;
  assert.equal(pick.count, 1);
  assert.equal(pick.options.length, 7);
  for (const o of pick.options) assert.ok(def.en[`${pick.key}.${o}`] && def.de[`${pick.key}.${o}`]);
  assert.deepEqual(def.subclasses.map(s => s.id), ['open-hand', 'shadow', 'four-elements']);
});

test('monk: Unarmored Defense (10 + DEX + WIS) and Unarmored Movement (+10 ft at 2), not in armor', () => {
  const f1 = fight('monk', 1, { abilities: { wis: 14 }, noFight: true });
  assert.equal(acOf(f1.hero()), 15); // 10 + 3 + 2 over the sheet's 13
  assert.equal(speedOf(f1.hero()), 30); // level 1: no bonus yet
  const f2 = fight('monk', 2, { abilities: { wis: 14 }, noFight: true });
  assert.equal(speedOf(f2.hero()), 40);
  f2.hero().sheet.inventory.push('Leather armor');
  assert.equal(acOf(f2.hero()), 13);
  assert.equal(speedOf(f2.hero()), 30);
});

test('monk: Martial Arts: a bonus unarmed strike (d4 + DEX) only after attacking this turn', () => {
  const f = fight('monk', 1);
  const { use, foe, ch } = f;
  assert.equal(entry(f, 'feat:martial-arts')?.cost, 'bonus');
  assert.match(use('feat:martial-arts', [foe.token]).error || '', /first/);
  assert.equal(use('w:0', [foe.token]).ok, true); // shortsword 15 hits, 3 + 3
  const r = use('feat:martial-arts', [foe.token]);
  assert.equal(r.ok, true); // 10 + 5 hits, 2 + 3
  assert.equal(ch(foe.char).sheet.hp.cur, 30 - 6 - 5);
  assert.ok(use('feat:martial-arts', [foe.token]).error); // the bonus action is gone
  // out of a fight there are no turns to count
  const g = fight('monk', 1, { noFight: true });
  assert.equal(g.use('feat:martial-arts', [g.foe.token]).ok, true);
});

test('monk: Martial Arts lets a monk use DEX with a monk weapon that is not finesse', () => {
  const f = fight('monk', 1, { attacks: [{ name: 'Quarterstaff', bonus: 2, damage: '1d6 bludgeoning' }] });
  assert.equal(f.use('w:0', [f.foe.token]).ok, true);
  const roll = f.events.find(e => e.type === 'roll' && e.label === 'Quarterstaff -> Kobold') as { expr: string } | undefined;
  assert.match(roll!.expr, /\+3/); // DEX 16 over STR 10
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 30 - 3 - 3);
});

test('monk: Ki: level points on the bar, spent by the ki features, back after a short rest', () => {
  const f = fight('monk', 2);
  assert.deepEqual(entry(f, 'feat:ki')?.uses, { left: 2, max: 2 });
  assert.equal(f.use('feat:patient-defense').ok, true);
  assert.equal(f.hero().resources?.ki, 1);
  assert.deepEqual(entry(f, 'feat:ki')?.uses, { left: 1, max: 2 });
  f.table.act(DM, { type: 'endCombat' });
  f.table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(f.hero().resources?.ki, undefined);
  assert.equal(entry(f, 'feat:flurry-of-blows')?.uses?.left, 2);
  assert.ok(!ids(fight('monk', 1)).includes('feat:ki'));
});

test('monk: Flurry of Blows: 1 ki, two unarmed strikes after the Attack action', () => {
  const f = fight('monk', 2);
  const { use, foe, ch } = f;
  assert.match(use('feat:flurry-of-blows', [foe.token]).error || '', /first/);
  use('w:0', [foe.token]);
  const r = use('feat:flurry-of-blows', [foe.token]);
  assert.equal(r.ok, true);
  assert.equal((r.data as { strikes: unknown[] }).strikes.length, 2);
  assert.equal(ch(foe.char).sheet.hp.cur, 30 - 6 - 5 - 5);
  assert.equal(f.hero().resources?.ki, 1);
  f.hero().resources!.ki = 2;
  assert.ok(entry(f, 'feat:flurry-of-blows')?.disabled); // no ki left
});

test('monk: Patient Defense (Dodge) and Step of the Wind (Dash or Disengage) for 1 ki as a bonus action', () => {
  const f = fight('monk', 2);
  assert.equal(f.use('feat:patient-defense').ok, true);
  assert.ok(f.hero().conditions.includes('dodging'));
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  const g = fight('monk', 2);
  assert.equal(g.use('feat:step-of-the-wind').ok, true);
  assert.ok(g.hero().conditions.includes('dashing'));
  const h = fight('monk', 2);
  assert.equal(h.use('feat:step-of-the-wind-disengage').ok, true);
  assert.ok(h.hero().conditions.includes('disengaged'));
  assert.equal(h.hero().resources?.ki, 1);
});

const archer = { mut: (s: GameState) => void (s.library.kob.sheet.attacks = [{ name: 'Shortbow', bonus: 4, damage: '1d6+2 piercing' }]) };

test('monk: Deflect Missiles cuts a ranged hit by 1d10 + DEX + level, by itself, with the reaction', () => {
  const f = fight('monk', 3, archer);
  const hp = f.hero().sheet.hp.cur;
  f.q.push(15, 15, 6, 1); // disadvantage (next to the monk): 19 hits; 6 + 2 = 8; deflect 1 + 3 + 3 = 7
  assert.equal(f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] }).ok, true);
  assert.equal(f.hero().sheet.hp.cur, hp - 1);
  assert.equal(f.table.state.combat!.economy.hero.reaction, false);
  assert.equal(f.hero().resources?._caught, undefined);
  // the reaction is gone: the next arrow hits in full
  f.q.push(15, 15, 6);
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, hp - 1 - 8);
  // melee is not deflected
  const g = fight('monk', 3);
  const hp2 = g.hero().sheet.hp.cur;
  g.q.push(15, 4);
  g.table.act(DM, { type: 'use', char: g.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(g.hero().sheet.hp.cur, hp2 - 6);
  assert.equal(g.table.state.combat!.economy.hero.reaction, true);
  assert.ok(entry(g, 'feat:deflect-missiles')?.disabled); // on the bar as information
});

test('monk: Deflect Missiles catches a missile brought to 0 and throws it back for 1 ki', () => {
  // nobody at the keyboard: thrown back at once
  const f = fight('monk', 3, archer);
  const hp = f.hero().sheet.hp.cur;
  f.q.push(15, 15, 4, 1, 18, 18, 3); // 6 damage, deflect 7: caught; back: 18 + 5 hits, 3 + 3
  f.table.act(DM, { type: 'use', char: f.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(f.hero().sheet.hp.cur, hp);
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 24);
  assert.equal(f.hero().resources?.ki, 1);
  // a player online is asked
  const g = fight('monk', 3, { mut: s => (archer.mut(s), (s.players.p1.online = true)) });
  g.q.push(15, 15, 4, 1);
  g.table.act(DM, { type: 'use', char: g.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(g.hero().ask?.feature, 'deflect-missiles');
  assert.equal(g.ch(g.foe.char).sheet.hp.cur, 30);
  g.q.push(18, 18, 3);
  assert.equal(g.table.act(P1, { type: 'react', char: 'hero', use: true }).ok, true);
  assert.equal(g.ch(g.foe.char).sheet.hp.cur, 24);
  assert.equal(g.hero().resources?.ki, 1);
  assert.equal(g.hero().resources?._caught, undefined);
});

test('monk: Open Hand Technique: topple (DEX save or prone) on each Flurry hit', () => {
  const f = fight('monk', 3, { subclass: 'open-hand' });
  assert.ok(ids(f).includes('feat:flurry-topple'));
  f.q.push(15, 3);
  f.use('w:0', [f.foe.token]);
  f.q.push(15, 2, 1, 15, 15, 2, 1); // hit, save 3 vs DC 10: prone; then advantage on the prone kobold
  assert.equal(f.use('feat:flurry-topple', [f.foe.token]).ok, true);
  assert.ok(f.ch(f.foe.char).conditions.includes('prone'));
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 30 - 6 - 5 - 5);
  assert.equal(f.hero().resources?.ki, 1);
});

test('monk: Open Hand Technique: push 15 ft on a failed STR save', () => {
  const f = fight('monk', 3, { subclass: 'open-hand' });
  f.use('w:0', [f.foe.token]);
  f.q.push(15, 2, 1); // hit, STR save 1: pushed; the second strike finds nobody in reach
  const r = f.use('feat:flurry-push', [f.foe.token]);
  assert.equal(r.ok, true);
  assert.equal(foeTok(f).x, 5);
  assert.equal((r.data as { strikes: unknown[] }).strikes.length, 1);
});

test('monk: Open Hand Technique: no reactions until the end of the monk\'s next turn', () => {
  const f = fight('monk', 3, { subclass: 'open-hand' });
  f.use('w:0', [f.foe.token]);
  assert.equal(f.use('feat:flurry-addle', [f.foe.token]).ok, true);
  const kob = () => f.ch(f.foe.char);
  assert.ok(kob().conditions.includes('no reactions'));
  assert.equal(f.table.state.combat!.economy[f.foe.char].reaction, false);
  f.table.act(DM, { type: 'nextTurn' }); // Zib
  f.table.act(DM, { type: 'nextTurn' }); // the kobold: still none
  assert.equal(f.table.state.combat!.economy[f.foe.char].reaction, false);
  f.table.act(DM, { type: 'nextTurn' }); // the monk again
  assert.ok(kob().conditions.includes('no reactions'));
  f.table.act(DM, { type: 'nextTurn' }); // the monk's turn ends
  assert.ok(!kob().conditions.includes('no reactions'));
});

test('monk: Shadow Arts: darkness, darkvision, pass without trace, silence for 2 ki; minor illusion', () => {
  const f = fight('monk', 3, { subclass: 'shadow', noFight: true });
  assert.equal(f.use('feat:shadow-darkness', [], { at: [5, 5] }).ok, true);
  assert.equal(f.hero().resources?.ki, 2);
  assert.ok(f.hero().conditions.includes('concentrating'));
  assert.equal(f.hero().sheet.slots, undefined); // the borrowed slot is gone again
  assert.equal(f.hero().resources?.slot2, undefined);
  assert.ok(entry(f, 'feat:shadow-silence')?.disabled); // 1 ki left
  assert.equal(f.use('feat:shadow-minor-illusion', [], { at: [3, 3] }).ok, true); // no ki
  assert.equal(f.hero().resources?.ki, 2);
  const g = fight('monk', 3, { subclass: 'shadow', noFight: true });
  assert.equal(g.use('feat:shadow-darkvision', ['tz']).ok, true);
  g.hero().resources!.ki = 0;
  assert.equal(g.use('feat:shadow-pass-without-trace').ok, true);
  g.hero().resources!.ki = 1; // 2 left
  assert.equal(g.use('feat:shadow-silence', [], { at: [6, 6] }).ok, true);
  assert.ok(g.hero().conditions.includes('concentrating'));
  assert.ok(g.use('feat:shadow-darkness', [], { at: [5, 5] }).error); // out of ki (3 spent)
});

const elements = (d: string) => fight('monk', 3, { subclass: 'four-elements', choices: { 'disciple-of-the-elements': d } });

test('monk: Disciple of the Elements: Elemental Attunement and only the picked discipline on the bar', () => {
  const f = elements('water-whip');
  const list = ids(f);
  assert.ok(list.includes('feat:elemental-attunement') && list.includes('feat:water-whip'));
  assert.ok(!list.includes('feat:fist-of-four-thunders'));
  assert.equal(f.use('feat:elemental-attunement').ok, true);
  assert.equal(f.hero().resources?.ki, undefined);
});

test('monk: Water Whip: DEX save, 3d10 and prone, or pulled 25 ft closer', () => {
  const f = elements('water-whip');
  f.q.push(5, 5, 5, 1);
  assert.equal(f.use('feat:water-whip', [f.foe.token]).ok, true);
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 15);
  assert.ok(f.ch(f.foe.char).conditions.includes('prone'));
  assert.equal(f.hero().resources?.ki, 2);
  const g = elements('water-whip');
  foeTok(g).x = 6;
  g.q.push(5, 5, 5, 20); // saved: half, stays put
  g.use('feat:water-whip', [g.foe.token], { item: 'pull' });
  assert.equal(g.ch(g.foe.char).sheet.hp.cur, 23);
  assert.equal(foeTok(g).x, 6);
  const h = elements('water-whip');
  foeTok(h).x = 6;
  h.q.push(5, 5, 5, 1);
  h.use('feat:water-whip', [h.foe.token], { item: 'pull' });
  assert.equal(foeTok(h).x, 2); // stops next to the monk
  assert.ok(!h.ch(h.foe.char).conditions.includes('prone'));
});

test('monk: Fist of Unbroken Air: STR save, 3d10, pushed 20 ft and prone', () => {
  const f = elements('fist-of-unbroken-air');
  f.q.push(5, 5, 5, 1);
  assert.equal(f.use('feat:fist-of-unbroken-air', [f.foe.token]).ok, true);
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 15);
  assert.equal(foeTok(f).x, 6);
  assert.ok(f.ch(f.foe.char).conditions.includes('prone'));
});

test('monk: Fist of Four Thunders, Sweeping Cinder Strike, Rush of the Gale Spirits cast their spells for 2 ki', () => {
  const f = elements('fist-of-four-thunders');
  f.q.push(4, 4, 1); // thunderwave 2d8, CON save failed
  assert.equal(f.use('feat:fist-of-four-thunders', [], { dir: 'right' }).ok, true);
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 22);
  assert.equal(f.hero().resources?.ki, 2); // spent
  assert.equal(f.hero().resources?.slot1, undefined);
  const g = elements('sweeping-cinder-strike');
  g.q.push(3, 3, 3, 1); // burning hands 3d6, DEX save failed
  assert.equal(g.use('feat:sweeping-cinder-strike', [], { dir: 'right' }).ok, true);
  assert.equal(g.ch(g.foe.char).sheet.hp.cur, 21);
  const h = elements('rush-of-the-gale-spirits');
  assert.equal(h.use('feat:rush-of-the-gale-spirits', [], { dir: 'right' }).ok, true);
  assert.equal(h.hero().resources?.ki, 2);
});

test('monk: Shape the Flowing River (1 ki, narrated)', () => {
  const f = elements('shape-the-flowing-river');
  assert.equal(f.use('feat:shape-the-flowing-river', [], { at: [6, 6] }).ok, true);
  assert.equal(f.hero().resources?.ki, 1);
});

test('monk: Fangs of the Fire Snake: 1 ki, burning unarmed strikes, +1d10 fire for 1 more ki', () => {
  const f = elements('fangs-of-the-fire-snake');
  assert.equal(entry(f, 'feat:fangs-of-the-fire-snake')?.cost, 'free');
  assert.equal(f.use('feat:fangs-of-the-fire-snake').ok, true);
  assert.ok(f.hero().conditions.includes('fire snake'));
  f.use('w:0', [f.foe.token]); // shortsword: 6
  f.q.push(15, 2, 5);
  assert.equal(f.use('feat:martial-arts', [f.foe.token]).ok, true); // 2 + 3 + 5 fire
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 30 - 6 - 10);
  assert.ok(f.table.state.log.some(l => /10 fire/.test(l.text)));
  assert.equal(f.hero().resources?.ki, 2); // 1 for the fangs, 1 for the extra fire
  f.table.act(DM, { type: 'nextTurn' });
  assert.ok(!f.hero().conditions.includes('fire snake'));
});
