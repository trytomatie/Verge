// More magic items with real rules (shared/magic/powers.ts, server/rules/item-powers.ts, server/rules/items.ts): Staff
// of Thunder and Lightning (five daily powers), Staff of the Python (a snake and back), Staff of Adornment, Boots of
// Speed, Javelin of Lightning, Sword of Wounding, Ring of Regeneration; and the staffs' sheets as fx events.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Rng } from '../server/dice.ts';
import { createTable } from '../server/table.ts';
import { attack } from '../server/rules/items.ts';
import type { AttackInfo } from '../server/rules/classes.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { speedOf } from '../shared/spells.ts';
import type { GameState } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
/** d20s come from the list (one after another, the last one stays); every other die rolls `low`. */
function dice(d20: number | number[], low = 1): Rng {
  const list = Array.isArray(d20) ? [...d20] : [d20];
  return sides => (sides === 20 ? (list.length > 1 ? list.shift()! : list[0]) : Math.min(sides, low));
}
function setup(rng: Rng = dice(15), edit?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.wen.sheet.equip = {};
  s.characters.zib.sheet.equip = {};
  s.library.wyrm = { id: 'wyrm', side: 'enemy', type: 'dragon', sheet: sheet('Wyrmling', { ac: 10, hp: { cur: 60, max: 60, temp: 0 } }) } as GameState['library'][string];
  edit?.(s);
  const fx: { fx: string; to?: string; at?: [number, number] }[] = [];
  const t = createTable(s, { rng, onEvent: e => void (e.type === 'fx' && fx.push(e)) });
  return Object.assign(t, { fx });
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
const bar = (t: T, id = 'wen') => hotbarOf(t.state, id).entries;
const entry = (t: T, id: string, who = 'wen') => bar(t, who).find(e => e.id === id);
const weapon = (t: T, nm: string) => bar(t).find(x => x.kind === 'weapon' && x.name === nm)!.id;
const keys = (t: T) => t.state.log.map(e => e.key);

test('Staff of Thunder and Lightning: Lightning and Thunder ready for the next melee hit, once a dawn each', () => {
  const t = setup(dice([15, 15, 2]));
  const { c: wyrm, tok } = place(t, 'wyrm', 2, 2);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of thunder and lightning', equip: true, attune: true }));
  const ids = bar(t).filter(e => e.id.startsWith('item:staff-of-thunder-and-lightning')).map(e => [e.id, e.cost, e.uses?.left]);
  assert.deepEqual(ids, [
    ['item:staff-of-thunder-and-lightning@lightning', 'free', 1], ['item:staff-of-thunder-and-lightning@thunder', 'free', 1], ['item:staff-of-thunder-and-lightning@both', 'free', 1],
    ['item:staff-of-thunder-and-lightning@strike', 'action', 1], ['item:staff-of-thunder-and-lightning@clap', 'action', 1],
  ]);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-thunder-and-lightning@lightning' }));
  assert.match(entry(t, 'item:staff-of-thunder-and-lightning@lightning')!.name, /\(ready\)/);
  const staff = weapon(t, 'Staff of thunder and lightning');
  ok(t.act(P1, { type: 'use', char: 'wen', action: staff, targets: [tok.id] }));
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 1 + 2 + 2, '1d6 + 2, and 2d6 lightning');
  assert.ok(t.fx.some(e => e.fx === 'staff_thunder' && e.to === tok.id));
  assert.equal(entry(t, 'item:staff-of-thunder-and-lightning@lightning')!.disabled !== undefined, true, 'used for today');
  assert.equal(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-thunder-and-lightning@lightning' }).errorKey, 'err.noneLeft');
  // Thunder: the attack rolls 15, the CON save 2: stunned until the end of Wen's next turn
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-thunder-and-lightning@thunder' }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: staff, targets: [tok.id] }));
  assert.ok(ch(t, wyrm.id).conditions.includes('stunned'));
  assert.deepEqual(ch(t, wyrm.id).timed?.map(x => [x.cond, x.end, x.of]), [['stunned', 'end', 'wen']]);
  // Thunder and Lightning: its own daily use, both effects
  assert.equal(entry(t, 'item:staff-of-thunder-and-lightning@both')!.uses?.left, 1);
  ok(t.act(DM, { type: 'rest', kind: 'long' }));
  assert.equal(entry(t, 'item:staff-of-thunder-and-lightning@lightning')!.uses?.left, 1, 'back at dawn');
});

test('Staff of Thunder and Lightning: Thunder and Lightning together spend only their own daily use', () => {
  const t = setup(dice([15, 2]));
  const { c: wyrm, tok } = place(t, 'wyrm', 2, 2);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of thunder and lightning', equip: true, attune: true }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-thunder-and-lightning@both' }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: weapon(t, 'Staff of thunder and lightning'), targets: [tok.id] }));
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 1 + 2 + 2);
  assert.ok(ch(t, wyrm.id).conditions.includes('stunned'));
  const left = (m: string) => entry(t, `item:staff-of-thunder-and-lightning@${m}`)!.uses?.left;
  assert.deepEqual([left('both'), left('lightning'), left('thunder')], [0, 1, 1]);
});

test('Staff of Thunder and Lightning: Lightning Strike hits the whole line, Thunderclap everyone within 60 ft (allies too)', () => {
  const t = setup(dice(2));
  const { c: wyrm } = place(t, 'wyrm', 5, 1);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of thunder and lightning', equip: true, attune: true }));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-thunder-and-lightning@strike', at: [8, 1] }));
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 9, '9d6 lightning, failed DEX save');
  assert.equal(ch(t, 'zib').sheet.hp.cur, 0, 'Zib stands in the line too');
  assert.ok(t.fx.some(e => e.fx === 'lightning bolt') && t.fx.filter(e => e.fx === 'staff_thunder').length === 2);
  ok(t.act(DM, { type: 'use', char: 'wen', action: 'item:staff-of-thunder-and-lightning@clap' }));
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 9 + 2, '2d6 thunder');
  assert.ok(ch(t, wyrm.id).conditions.includes('deafened'));
  assert.ok(!ch(t, 'wen').conditions.includes('deafened'), 'not the user');
  assert.equal(t.act(DM, { type: 'use', char: 'wen', action: 'item:staff-of-thunder-and-lightning@clap' }).errorKey, 'err.noneLeft');
});

test('Staff of the Python: thrown, it becomes a giant constrictor snake; called back as a bonus action; destroyed when the snake dies', () => {
  const t = setup(dice(15), s => (s.characters.wen.sheet.classId = 'druid'));
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of the python', equip: true, attune: true }));
  assert.equal(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-the-python@throw', at: [6, 6] }).errorKey, 'err.tooFarFor');
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-the-python@throw', at: [3, 2] }));
  const snake = Object.values(t.state.characters).find(c => c.sheet.name === 'Giant Constrictor Snake')!;
  assert.deepEqual([snake.owner, snake.side, snake.sheet.hp.max], ['wen', 'party', 60]);
  const stok = Object.values(t.state.scenes.s1.tokens).find(x => x.charId === snake.id)!;
  assert.ok(t.fx.some(e => e.fx === 'staff_python' && e.to === stok.id));
  assert.ok(!ch(t, 'wen').sheet.inventory.some(l => /python/i.test(l)), 'the staff is the snake now');
  const back = entry(t, 'item:staff-of-the-python@back')!;
  assert.deepEqual([back.cost, back.disabled], ['bonus', undefined]);
  assert.ok(!entry(t, 'item:staff-of-the-python@throw'));
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-the-python@back' }));
  assert.ok(!t.state.characters[snake.id], 'the snake is gone');
  assert.ok(ch(t, 'wen').sheet.inventory.some(l => /python/i.test(l)), 'the staff is back in the bag');
  // again, and the snake dies: the staff is destroyed
  assert.ok(ch(t, 'wen').sheet.attuned?.includes('Staff of the python'), 'still attuned');
  ok(t.act(DM, { type: 'equip', char: 'wen', item: 'Staff of the python' }));
  ok(t.act(DM, { type: 'use', char: 'wen', action: 'item:staff-of-the-python@throw', at: [3, 2] }));
  const s2 = Object.values(t.state.characters).find(c => c.sheet.name.startsWith('Giant Constrictor Snake'))!;
  s2.sheet.hp.cur = 0;
  s2.conditions.push('dead');
  ok(t.act(DM, { type: 'rest', kind: 'short' }));
  assert.ok(keys(t).includes('pw.pythonDies'));
  assert.ok(!entry(t, 'item:staff-of-the-python@back'));
  assert.ok(!ch(t, 'wen').sheet.inventory.some(l => /python/i.test(l)));
});

test('Staff of Adornment: a free use that floats a trinket and plays its sheet on the user', () => {
  const t = setup();
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Staff of adornment', equip: true }));
  const e = entry(t, 'item:staff-of-adornment')!;
  assert.deepEqual([e.uses, e.disabled], [undefined, undefined]);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:staff-of-adornment' }));
  assert.equal(t.state.log.at(-1)?.key, 'pw.use.staff-of-adornment');
  assert.deepEqual(t.fx.map(x => [x.fx, x.to]), [['staff_adornment', 'tw']]);
});

test('Boots of Speed: a bonus action doubles speed, opportunity attacks get disadvantage; off again for free; back after a long rest', () => {
  const t = setup();
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Boots of speed', equip: true, attune: true }));
  const e = entry(t, 'item:boots-of-speed')!;
  assert.deepEqual([e.cost, e.uses], ['bonus', { left: 1, max: 1 }]);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:boots-of-speed' }));
  assert.equal(speedOf(ch(t, 'wen')), 50);
  assert.match(entry(t, 'item:boots-of-speed')!.name, /stop/);
  const why: string[] = [];
  attack({ tgt: ch(t, 'wen'), a: { name: 'Claw', bonus: 0, dmg: '1', type: '', melee: true }, opportunity: true, adv: (d: number, w: string) => void why.push(`${d}${w}`) } as unknown as AttackInfo);
  assert.deepEqual(why, ['-1speedy']);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:boots-of-speed' }));
  assert.equal(speedOf(ch(t, 'wen')), 25);
  assert.ok(entry(t, 'item:boots-of-speed')!.disabled, 'used up until a long rest');
  ok(t.act(DM, { type: 'rest', kind: 'long' }));
  assert.equal(entry(t, 'item:boots-of-speed')!.disabled, undefined);
});

test('Javelin of Lightning: the line hurts everyone in between (DEX 13), the target takes the javelin plus 4d6 lightning; once a dawn', () => {
  const t = setup(dice([2, 15]));
  const { c: wyrm, tok } = place(t, 'wyrm', 6, 1);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Javelin of lightning', equip: true }));
  const e = entry(t, 'item:javelin-of-lightning')!;
  assert.deepEqual([e.target, e.rangeFt, e.uses], ['token', 120, { left: 1, max: 1 }]);
  ok(t.act(P1, { type: 'use', char: 'wen', action: 'item:javelin-of-lightning', targets: [tok.id] }));
  assert.equal(7 - ch(t, 'zib').sheet.hp.cur, 4, 'Zib in the line: failed save, 4d6');
  assert.equal(60 - ch(t, wyrm.id).sheet.hp.cur, 1 + 4, 'the javelin 1d6, plus 4d6 lightning');
  assert.ok(t.fx.some(x => x.fx === 'lightning bolt'));
  assert.equal(t.act(DM, { type: 'use', char: 'wen', action: 'item:javelin-of-lightning', targets: [tok.id] }).errorKey, 'err.noneLeft');
});

test('Sword of Wounding: once a turn a hit wounds (1d4 necrotic per wound at the turn start, CON 15 ends them); its damage needs a rest', () => {
  const t = setup(dice(15));
  const { c: wyrm, tok } = place(t, 'wyrm', 2, 2);
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Sword of wounding', equip: true, attune: true }));
  const sword = weapon(t, 'Sword of wounding');
  ok(t.act(P1, { type: 'use', char: 'wen', action: sword, targets: [tok.id] }));
  assert.deepEqual([wyrm.resources?.wounds, wyrm.resources?.woundHp, wyrm.sheet.hp.cur], [1, 1, 59]);
  // healing can't bring those hit points back
  ok(t.act(DM, { type: 'grantItem', char: wyrm.id, item: 'Potion of healing' }));
  ok(t.act(DM, { type: 'use', char: wyrm.id, action: 'item:potion-healing' }));
  assert.equal(ch(t, wyrm.id).sheet.hp.cur, 59);
  assert.ok(keys(t).includes('log.woundNoHeal'));
  // in a fight: a second hit on the same turn adds no wound; the wyrm bleeds at its turn start, then saves (15: closed)
  ok(t.act(DM, { type: 'startCombat' }));
  const turnOf = () => t.state.scenes.s1.tokens[t.state.combat!.order[t.state.combat!.turn].tokenId]?.charId;
  for (let i = 0; i < 5 && turnOf() !== 'wen'; i++) ok(t.act(DM, { type: 'nextTurn' }));
  ok(t.act(DM, { type: 'use', char: 'wen', action: sword, targets: [tok.id] }));
  ok(t.act(DM, { type: 'restoreEconomy', char: 'wen' }));
  ok(t.act(DM, { type: 'use', char: 'wen', action: sword, targets: [tok.id] }));
  assert.equal(ch(t, wyrm.id).resources?.wounds, 2, 'one more wound, not two');
  const hp = ch(t, wyrm.id).sheet.hp.cur;
  for (let i = 0; i < 5 && turnOf() !== wyrm.id; i++) ok(t.act(DM, { type: 'nextTurn' }));
  assert.equal(hp - ch(t, wyrm.id).sheet.hp.cur, 2, '2d4 necrotic');
  assert.ok(!ch(t, wyrm.id).resources?.wounds, 'the save closed them');
  assert.ok(keys(t).includes('log.woundsClose'));
  ok(t.act(DM, { type: 'endCombat' }));
  ok(t.act(DM, { type: 'rest', kind: 'short', chars: [wyrm.id] }));
  assert.ok(!ch(t, wyrm.id).resources?.woundHp, 'a rest brings them back');
});

test('Ring of Regeneration: 1d6 at the end of each fight and on each short rest, not at 0 HP', () => {
  const t = setup(dice(15, 3));
  ok(t.act(DM, { type: 'grantItem', char: 'wen', item: 'Ring of regeneration', equip: true, attune: true }));
  ch(t, 'wen').sheet.hp.cur = 3;
  ok(t.act(DM, { type: 'startCombat' }));
  ok(t.act(DM, { type: 'endCombat' }));
  assert.equal(ch(t, 'wen').sheet.hp.cur, 6);
  ok(t.act(DM, { type: 'rest', kind: 'short' }));
  assert.equal(ch(t, 'wen').sheet.hp.cur, 9);
  ch(t, 'wen').sheet.hp.cur = 0;
  ch(t, 'wen').conditions.push('down');
  ok(t.act(DM, { type: 'rest', kind: 'short' }));
  assert.equal(ch(t, 'wen').sheet.hp.cur, 0);
});
