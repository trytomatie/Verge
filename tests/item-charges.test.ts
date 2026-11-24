// Charged magic items without a spell (shared/magic/powers.ts, server/rules/item-powers.ts): plain uses, the d20 on
// the last charge (gone, or turned into another item), dawn regain, Ring of the Ram, Wand of Paralysis, Staff of
// Striking / Withering on a hit, Gem of Brightness, Scarab of Protection, talismans, Wand of Scowls, Wand of Enemy
// Detection (a line only its user sees), Bag of Tricks, Wand of Wonder, Cube of Force, Chime of Opening.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Rng } from '../server/dice.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { chargesLeft } from '../shared/magic.ts';
import { ITEMS } from '../shared/items.ts';
import { POWERS } from '../shared/magic/powers.ts';
import { MAGIC_ROWS } from '../shared/magic/data.ts';
import { en } from '../shared/i18n/en.ts';
import type { GameState } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
/** d20s come from `roll.d20` (a list: one after another, the last one stays), d100s from `roll.d100`, other dice roll `roll.low`. */
function dice(d20: number | number[], low = 1, d100 = 50) {
  const roll = { d20: Array.isArray(d20) ? [...d20] : [d20], low, d100 };
  const rng: Rng = sides => (sides === 20 ? (roll.d20.length > 1 ? roll.d20.shift()! : roll.d20[0]) : sides === 100 ? roll.d100 : Math.min(sides, roll.low));
  return { rng, roll };
}
function setup(rng: Rng = dice(15).rng, edit?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.players.p2 = { id: 'p2', name: 'Other' };
  s.characters.wen.sheet.equip = {};
  s.characters.zib.sheet.equip = {};
  Object.assign(s.characters.zib.sheet, { classId: 'wizard', cls: 'Wizard 1', spells: ['Fire Bolt'], slots: [2] });
  s.library.wyrm = { id: 'wyrm', side: 'enemy', type: 'dragon', sheet: sheet('Wyrmling', { ac: 10, hp: { cur: 60, max: 60, temp: 0 } }) } as GameState['library'][string];
  edit?.(s);
  return createTable(s, { rng });
}
type T = ReturnType<typeof setup>;
const ch = (t: T, id: string) => t.state.characters[id];
const ok = (r: { ok: boolean; error?: string }) => assert.ok(r.ok, r.error ?? '');
const place = (t: T, lib: string, x: number, y: number) => {
  ok(t.act(DM, { type: 'placeToken', libraryId: lib, x, y }));
  const c = Object.values(t.state.characters).filter(c => c.libraryId === lib).pop()!;
  const tok = Object.values(t.state.scenes.s1.tokens).find(x => x.charId === c.id)!;
  return { c, tok };
};
const left = (t: T, id: string, key: string) => chargesLeft(ch(t, id), ITEMS[key]);
const lastKey = (t: T) => t.state.log.at(-1)?.key;
const keys = (t: T) => t.state.log.map(e => e.key);

test('every charged item without a spell or use has a power (the Ring of Evasion spends its charge itself)', () => {
  const none = MAGIC_ROWS.filter(r => r[6]?.charges && !r[6].spells && !r[6].use && !POWERS[r[0]]).map(r => r[0]);
  assert.deepEqual(none, ['ring-of-evasion', 'scarab-of-protection']);
  // the rest have charges, or daily uses / free uses on every power
  for (const key of Object.keys(POWERS)) assert.ok(ITEMS[key]?.charges || POWERS[key].every(p => p.per || p.cost === 0), key);
  for (const k of ['staff-of-birdcalls', 'staff-of-flowers', 'wand-of-conducting', 'wand-of-pyrotechnics', 'hewards-handy-spice-pouch', 'horn-of-silent-alarm']) assert.ok(en[`pw.use.${k}`], k);
});

test('a plain use: Staff of Flowers on the bar with its charges, held to work, spends one and says what happened', () => {
  const t = setup();
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of flowers' }));
  assert.ok(!hotbarOf(t.state, 'wen').entries.some(e => e.id === 'item:staff-of-flowers'), 'not held: not on the bar');
  assert.equal(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-flowers' }).ok, false);
  ok(t.act(P1, { type: 'equip', char: 'wen', item: 'Staff of flowers' }));
  const e = hotbarOf(t.state, 'wen').entries.find(x => x.id === 'item:staff-of-flowers')!;
  assert.deepEqual([e.uses, e.cost, e.target, e.disabled], [{ left: 10, max: 10 }, 'action', 'self', undefined]);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-flowers' }));
  assert.equal(left(t, 'wen', 'staff-of-flowers'), 9);
  assert.equal(lastKey(t), 'pw.use.staff-of-flowers');
  assert.match(t.state.log.at(-1)!.text, /Wen makes a flower sprout from Staff of flowers/);
  // Horn of Silent Alarm: only the picked creature hears it
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Horn of silent alarm' }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:horn-of-silent-alarm', targets: ['tz'] }));
  assert.match(t.state.log.at(-1)!.text, /only Zib hears it/);
  assert.equal(left(t, 'wen', 'horn-of-silent-alarm'), 3);
});

test('the last charge: a 1 on the d20 destroys it, Wand of Scowls turns into Wand of Smiles, a gone item always goes; dawn regain', () => {
  const t = setup(dice(1).rng);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of flowers', equip: true, charges: 1 }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-flowers' }));
  assert.ok(!ch(t, 'wen').sheet.inventory.some(l => /flowers/i.test(l)), 'turned into petals');
  assert.ok(keys(t).includes('log.itemDestroyed'));
  // scowls: the target saves DC 10 (a 1 fails), then the d20 on the last charge is a 1: it becomes a wand of smiles
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Wand of scowls', charges: 1 }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:wand-of-scowls', targets: ['tz'] }));
  assert.ok(ch(t, 'zib').conditions.includes('scowling'));
  assert.ok(ch(t, 'wen').sheet.inventory.includes('Wand of smiles') && !ch(t, 'wen').sheet.inventory.includes('Wand of scowls'));
  assert.equal(lastKey(t), 'log.itemTurns');
  assert.equal(left(t, 'wen', 'wand-of-smiles'), 3, 'the new wand comes full');
  // not a humanoid: refused, no charge spent
  const w = place(t, 'wyrm', 4, 1);
  assert.equal(t.act(P1, { type: 'use', char: 'wen', action: 'item:wand-of-smiles', targets: [w.tok.id] }).errorKey, 'pw.notHumanoid');
  // Chime of Opening: opens the nearest locked door within 120 ft; the 10th use cracks it (no d20)
  const t2 = setup(dice(15).rng, s => (s.scenes.s1.doors = [{ id: 'd1', cells: ['8,1'], locked: true }]));
  ok(t2.act(DM, { type: 'grantItem', char: 'wen', item: 'Chime of opening', charges: 1 }));
  ok(t2.act(P1, { type: 'use', char: 'wen', action: 'item:chime-of-opening' }));
  assert.deepEqual([t2.state.scenes.s1.doors![0].locked, t2.state.scenes.s1.doors![0].open], [false, true]);
  assert.ok(!ch(t2, 'wen').sheet.inventory.length, 'cracked');
  assert.equal(t2.act(DM, { type: 'grantItem', char: 'wen', item: 'Chime of opening' }).ok, true);
  assert.equal(t2.act(P1, { type: 'use', char: 'wen', action: 'item:chime-of-opening' }).errorKey, 'err.noLockedDoor');
  assert.equal(left(t2, 'wen', 'chime-of-opening'), 10, 'refused: no charge spent');
  // dawn: 1d6+4 back (every die a 1: 5), the Bag of Tricks all 3
  const t3 = setup(dice(15).rng);
  ok(t3.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of flowers', equip: true, charges: 2 }));
  ok(t3.act(DM, { type: 'grantItem', char: 'wen', item: 'Bag of tricks', charges: 0 }));
  ok(t3.act(DM, { type: 'rest', kind: 'long' }));
  assert.deepEqual([left(t3, 'wen', 'staff-of-flowers'), left(t3, 'wen', 'bag-of-tricks')], [7, 3]);
});

test('Ring of the Ram: pick 1-3 charges, +7 to hit, 2d10 force and 5 ft of push per charge', () => {
  const t = setup(dice(15).rng);
  const { c: wyrm, tok } = place(t, 'wyrm', 4, 1);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Ring of the ram', equip: true, attune: true }));
  const e = hotbarOf(t.state, 'wen').entries.find(x => x.id === 'item:ring-of-the-ram')!;
  assert.deepEqual([e.target, e.rangeFt, e.hit, e.picks?.map(p => p.id), e.picks?.[1].hint], ['token', 60, 7, ['1', '2', '3'], '4d10 force']);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:ring-of-the-ram', targets: [tok.id], item: '2' }));
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 4, '4d10 with every die a 1');
  assert.equal(tok.x, 6, 'pushed 10 ft');
  assert.equal(left(t, 'wen', 'ring-of-the-ram'), 1);
  assert.equal(t.act(DM, { type: 'use', char: 'wen', action: 'item:ring-of-the-ram', targets: [tok.id], item: '3' }).errorKey, 'err.noCharges');
  assert.equal(t.act(DM, { type: 'use', char: 'wen', action: 'item:ring-of-the-ram', targets: [tok.id], item: '9' }).errorKey, 'err.badPick');
});

test('Wand of Paralysis: CON save DC 15 or paralyzed, saving again at the end of each of its turns', () => {
  const d = dice(2);
  const t = setup(d.rng);
  const { c: wyrm, tok } = place(t, 'wyrm', 4, 1);
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Wand of paralysis', attune: true }));
  ok(t.act(DM, { type: 'startCombat', tokens: [tok.id, 'tz'] }));
  ok(t.act(DM, { type: 'setInitiative', order: [{ token: tok.id, init: 20 }, { token: 'tz', init: 5 }] }));
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:wand-of-paralysis', targets: [tok.id] }));
  assert.ok(ch(t, wyrm.id).conditions.includes('paralyzed'));
  assert.deepEqual(ch(t, 'zib').effects?.find(e => e.spell === 'item:wand-of-paralysis')?.save, { ab: 'con', dc: 15 });
  assert.equal(left(t, 'zib', 'wand-of-paralysis'), 6);
  d.roll.d20 = [20];
  ok(t.act(DM, { type: 'nextTurn' })); // the end of the wyrmling's turn: a 20 frees it
  assert.ok(!ch(t, wyrm.id).conditions.includes('paralyzed'));
});

test('Staff of Striking / Withering: ready on the bar (no action), the next hit spends the charges for the extra damage', () => {
  const t = setup(dice(15).rng);
  const { c: wyrm, tok } = place(t, 'wyrm', 2, 2);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of striking', equip: true, attune: true }));
  const bar = () => hotbarOf(t.state, 'wen').entries;
  const arm = bar().find(x => x.id === 'item:staff-of-striking')!;
  assert.deepEqual([arm.cost, arm.picks?.map(p => p.id)], ['free', ['1', '2', '3', 'off']]);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-striking', item: '2' }));
  assert.equal(left(t, 'wen', 'staff-of-striking'), 10, 'nothing spent yet');
  assert.match(bar().find(x => x.id === 'item:staff-of-striking')!.name, /ready \(2\)/);
  const staff = bar().find(x => x.kind === 'weapon' && x.name === 'Staff of striking')!.id;
  ok(t.act(P1, { type: 'use', char: 'wen', action: staff, targets: [tok.id] }));
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 4 + 2, '1d6+3 = 4, +2d6 force = 2');
  assert.equal(left(t, 'wen', 'staff-of-striking'), 8);
  assert.ok(!ch(t, 'wen').resources?.['arm:staff-of-striking'], 'one hit only');
  // withering: 2d10 necrotic and a CON save DC 15 (the attack rolls 15, the save 2): withered, disadvantage on STR / CON
  const t2 = setup(dice([15, 2]).rng, s => (s.characters.wen.sheet.classId = 'cleric'));
  const w2 = place(t2, 'wyrm', 2, 2);
  ok(t2.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of withering', equip: true, attune: true }));
  ok(t2.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-withering' }));
  const st2 = hotbarOf(t2.state, 'wen').entries.find(x => x.kind === 'weapon' && x.name === 'Staff of withering')!.id;
  ok(t2.act(P1, { type: 'use', char: 'wen', action: st2, targets: [w2.tok.id] }));
  assert.equal(60 - ch(t2, w2.c.id).sheet.hp.cur, 1 + 2, '1d6 = 1, 2d10 necrotic = 2');
  assert.ok(ch(t2, w2.c.id).conditions.includes('withered'));
  assert.equal(left(t2, 'wen', 'staff-of-withering'), 2);
  // a second press stands down
  ok(t2.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-withering' }));
  ok(t2.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-withering' }));
  assert.ok(!ch(t2, 'wen').resources?.['arm:staff-of-withering']);
});

test('Gem of Brightness: a beam (1 charge) or a cone (5) blinds on a failed CON save DC 15', () => {
  const t = setup(dice(2).rng);
  const a = place(t, 'wyrm', 4, 1), b = place(t, 'wyrm', 5, 2);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Gem of brightness' }));
  const ids = hotbarOf(t.state, 'wen').entries.filter(e => e.id.startsWith('item:gem-of-brightness')).map(e => e.id);
  assert.deepEqual(ids, ['item:gem-of-brightness@beam', 'item:gem-of-brightness@cone']);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:gem-of-brightness@beam', targets: [a.tok.id] }));
  assert.deepEqual([ch(t, a.c.id).conditions.includes('blinded'), ch(t, b.c.id).conditions.includes('blinded'), left(t, 'wen', 'gem-of-brightness')], [true, false, 49]);
  ok(t.act(DM, { type: 'use', char: 'wen', action: 'item:gem-of-brightness@cone', at: [5, 1] }));
  assert.deepEqual([ch(t, b.c.id).conditions.includes('blinded'), ch(t, 'zib').conditions.includes('blinded'), left(t, 'wen', 'gem-of-brightness')], [true, true, 44]);
});

test('Scarab of Protection: advantage against spells, a failed save against necromancy succeeds for a charge', () => {
  const t = setup(dice(2).rng, s => Object.assign(s.characters.wen.sheet, { classId: 'wizard', cls: 'Wizard 3', level: 3, spells: ['Blindness/Deafness'], slots: [4, 2] }));
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Scarab of protection', equip: true, attune: true }));
  ok(t.act(DM, { type: 'use', char: 'wen', action: 'spell:blindness/deafness', targets: ['tz'] }));
  assert.ok(!ch(t, 'zib').conditions.includes('blinded'), 'the scarab made the save');
  assert.equal(left(t, 'zib', 'scarab-of-protection'), 11);
  assert.ok(keys(t).includes('log.itemSave'));
});

test('Talisman of Pure Good: DEX save DC 20 or the creature is destroyed; the DM is told to check its alignment', () => {
  const t = setup(dice(2).rng);
  const { c: wyrm, tok } = place(t, 'wyrm', 6, 4);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Talisman of pure good', equip: true, attune: true }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:talisman-of-pure-good', targets: [tok.id] }));
  assert.ok(ch(t, wyrm.id).conditions.includes('dead'));
  assert.equal(left(t, 'wen', 'talisman-of-pure-good'), 6);
  assert.ok(t.state.log.some(e => e.key === 'pw.alignDm' && e.secret));
});

test('Wand of Enemy Detection: the direction of the nearest hostile creature, told to its user alone', () => {
  const t = setup();
  place(t, 'wyrm', 8, 1);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Wand of enemy detection', attune: true }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:wand-of-enemy-detection' }));
  const line = t.state.log.at(-1)!;
  assert.deepEqual([line.key, line.params?._dir, line.secret, line.for], ['pw.enemyDir', 'pw.dir.e', true, 'p1']);
  assert.ok(viewFor(t.state, { role: 'player', id: 'p1' }).log.includes(line), 'its player sees it');
  assert.ok(!viewFor(t.state, { role: 'player', id: 'p2' }).log.includes(line), 'nobody else does');
  // nobody hostile within 60 ft
  const t2 = setup();
  ok(t2.act(DM, { type: 'grantItem', char: 'wen', item: 'Wand of enemy detection', attune: true }));
  ok(t2.act(P1, { type: 'use', char: 'wen', action: 'item:wand-of-enemy-detection' }));
  assert.equal(lastKey(t2), 'pw.enemyNone');
});

test('Bag of Tricks: the d8 brings a real beast under the user, gone at dawn', () => {
  const t = setup(dice(15, 1).rng);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Bag of tricks' }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:bag-of-tricks', at: [3, 3] }));
  const weasel = Object.values(t.state.characters).find(c => c.sheet.name === 'Weasel')!;
  assert.ok(weasel, 'a 1 on the d8: a weasel');
  assert.deepEqual([weasel.owner, weasel.side, left(t, 'wen', 'bag-of-tricks')], ['wen', 'party', 2]);
  assert.equal(t.act(P1, { type: 'use', char: 'wen', action: 'item:bag-of-tricks', at: [9, 7] }).errorKey, 'err.tooFarFor');
  ok(t.act(DM, { type: 'rest', kind: 'long' }));
  assert.ok(!t.state.characters[weasel.id], 'gone at dawn');
  assert.equal(left(t, 'wen', 'bag-of-tricks'), 3);
});

test('Wand of Wonder: the d100 casts the spells through the engine (DC 15) and logs the rest for the DM', () => {
  const d = dice(2, 1, 75);
  const t = setup(d.rng);
  const { c: wyrm, tok } = place(t, 'wyrm', 6, 4);
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Wand of wonder', attune: true }));
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:wand-of-wonder', targets: [tok.id] }));
  assert.ok(t.state.log.some(e => e.key === 'pw.wonder' && e.params?.n === 75 && e.params?._what === 'pw.wonder.fireball'));
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 8, 'a fireball: 8d6, every die a 1, the save failed');
  assert.equal(left(t, 'zib', 'wand-of-wonder'), 6);
  d.roll.d100 = 89; // gems: the DM's call
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:wand-of-wonder', targets: [tok.id] }));
  assert.ok(t.state.log.at(-1)?.key === 'pw.wonderDm' && t.state.log.at(-1)?.secret);
  d.roll.d100 = 12; // stunned until the start of its next turn
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:wand-of-wonder', targets: [tok.id] }));
  assert.ok(ch(t, 'zib').conditions.includes('stunned'));
});

test('Cube of Force: a face for its charges; face 2 stops weapon attacks from outside; off ends it', () => {
  const t = setup(dice(15).rng);
  const { tok } = place(t, 'wyrm', 5, 1);
  t.state.library.wyrm.sheet.attacks = [{ name: 'Bite', bonus: 5, damage: '1d6 piercing' }];
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Cube of force', attune: true }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:cube-of-force', item: '2' }));
  assert.ok(ch(t, 'wen').conditions.includes('cube:2'));
  assert.equal(left(t, 'wen', 'cube-of-force'), 34);
  // a shortbow from outside: stopped
  const a = Object.values(t.state.characters).find(c => c.libraryId === 'wyrm')!;
  a.sheet.attacks = [{ name: 'Shortbow', bonus: 5, damage: '1d6 piercing', range: 80 } as never];
  const bow = hotbarOf(t.state, a.id).entries.find(e => e.kind === 'weapon' && e.name === 'Shortbow')!.id;
  ok(t.act(DM, { type: 'use', char: a.id, action: bow, targets: ['tw'] }));
  assert.equal(ch(t, 'wen').sheet.hp.cur, 10);
  assert.equal(lastKey(t), 'pw.cubeStops');
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:cube-of-force', item: 'off' }));
  assert.ok(!ch(t, 'wen').conditions.includes('cube:2'));
  assert.equal(left(t, 'wen', 'cube-of-force'), 34);
  void tok;
});

test('beyond the engine: Ring of Three Wishes logs the wish for the DM and becomes a plain ring after the last', () => {
  const t = setup();
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Ring of three wishes', equip: true, charges: 1 }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:ring-of-three-wishes' }));
  assert.ok(t.state.log.some(e => e.key === 'pw.beyond' && e.params?._sp === 'pw.sp.wish'));
  assert.ok(ch(t, 'wen').sheet.inventory.includes('Plain ring'));
  // Trident of Fish Command casts dominate beast (DC 15) from its charges
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Trident of fish command', equip: true, attune: true }));
  const e = hotbarOf(t.state, 'wen').entries.find(x => x.id === 'item:trident-of-fish-command|dominate beast')!;
  assert.deepEqual([e.save?.dc, e.uses], [15, { left: 3, max: 3 }]);
});

test('Pipes of Haunting, Robe of Scintillating Colors, Gem of Seeing, Wand of Secrets, Hat of Vermin, Pipes of the Sewers', () => {
  const t = setup(dice(2).rng);
  const { c: wyrm } = place(t, 'wyrm', 4, 1);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Pipes of haunting' }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:pipes-of-haunting' }));
  assert.deepEqual([ch(t, wyrm.id).conditions.includes('frightened'), ch(t, 'zib').conditions.includes('frightened'), ch(t, 'wen').conditions.includes('frightened')], [true, true, false], 'every creature in 30 ft, allies too, not the user');
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Robe of scintillating colors', equip: true, attune: true }));
  ok(t.act(DM, { type: 'use', char: 'wen', action: 'item:robe-of-scintillating-colors' }));
  assert.deepEqual([ch(t, 'wen').conditions.includes('scintillating'), ch(t, wyrm.id).conditions.includes('stunned'), ch(t, 'zib').conditions.includes('stunned')], [true, true, true], 'allies who see it too');
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Gem of seeing', attune: true }));
  ok(t.act(DM, { type: 'use', char: 'wen', action: 'item:gem-of-seeing' }));
  assert.ok(ch(t, 'wen').conditions.includes('true seeing'));
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Wand of secrets' }));
  ok(t.act(DM, { type: 'use', char: 'wen', action: 'item:wand-of-secrets' }));
  assert.ok(t.state.log.at(-1)?.key === 'pw.secretsDm' && t.state.log.at(-1)?.secret);
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Hat of vermin', equip: true }));
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:hat-of-vermin', item: 'frog' }));
  const frog = Object.values(t.state.characters).find(c => c.sheet.name === 'Frog')!;
  assert.deepEqual([frog.side, frog.owner], ['neutral', undefined], 'real, not under control');
  ok(t.act(DM, { type: 'grantItem', char: 'zib', item: 'Pipes of the sewers', attune: true }));
  ok(t.act(DM, { type: 'use', char: 'zib', action: 'item:pipes-of-the-sewers' }));
  assert.equal(Object.values(t.state.characters).filter(c => c.sheet.name.startsWith('Swarm of Rats')).length, 1, '1d3 with every die a 1');
});

test('staff sheets: flowers and birdcalls play on the user, petals when the staff breaks, striking on the creature hit', () => {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.wen.sheet.equip = {};
  s.library.wyrm = { id: 'wyrm', side: 'enemy', type: 'dragon', sheet: sheet('Wyrmling', { ac: 10, hp: { cur: 60, max: 60, temp: 0 } }) } as GameState['library'][string];
  const fx: { fx: string; to?: string }[] = [];
  const t = createTable(s, { rng: dice(1).rng, onEvent: e => void (e.type === 'fx' && fx.push(e)) });
  const wenTok = Object.values(t.state.scenes.s1.tokens).find(x => x.charId === 'wen')!.id;
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of flowers', equip: true, charges: 1 }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-flowers' })); // the last charge, and the d20 is a 1
  assert.deepEqual(fx.map(e => [e.fx, e.to]), [['staff_flowers', wenTok], ['staff_petals', wenTok]]);
  fx.length = 0;
  const t2 = createTable(s, { rng: dice(15).rng, onEvent: e => void (e.type === 'fx' && fx.push(e)) });
  const { tok } = place(t2, 'wyrm', 2, 2);
  ok(t2.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of striking', equip: true, attune: true }));
  ok(t2.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-striking', item: '1' }));
  const staff = hotbarOf(t2.state, 'wen').entries.find(x => x.kind === 'weapon' && x.name === 'Staff of striking')!.id;
  ok(t2.act(P1, { type: 'use', char: 'wen', action: staff, targets: [tok.id] }));
  assert.ok(fx.some(e => e.fx === 'staff_striking' && e.to === tok.id));
});
