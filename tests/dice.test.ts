import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMine, shownRoll } from '../client/src/dice/roll.ts';
import { makeState } from './fixture.ts';

test('a plain check: one d20, natural 20 and 1 are flagged', () => {
  assert.deepEqual(shownRoll('1d20+5', [12], 17), { dice: [{ sides: 20, value: 12 }], nat: null });
  assert.equal(shownRoll('1d20+5', [20], 25).nat, 20);
  assert.equal(shownRoll('d20-1', [1], 0).nat, 1);
});

test('advantage and disadvantage: the d20 that did not count is dropped', () => {
  assert.deepEqual(shownRoll('1d20+3', [7, 15], 18).dice, [{ sides: 20, value: 7, dropped: true }, { sides: 20, value: 15 }]);
  assert.deepEqual(shownRoll('1d20+3', [7, 15], 10).dice, [{ sides: 20, value: 7 }, { sides: 20, value: 15, dropped: true }]);
  // bless on top: 1d20+5+1d4, kept d20 = 20 - 5 - 2 = 13
  const r = shownRoll('1d20+5+1d4', [13, 4, 2], 20);
  assert.deepEqual(r.dice, [{ sides: 20, value: 13 }, { sides: 20, value: 4, dropped: true }, { sides: 4, value: 2 }]);
  assert.equal(shownRoll('1d20', [20, 1], 20).nat, 20);
  assert.equal(shownRoll('1d20', [20, 1], 1).nat, 1);
});

test('damage rolls keep their dice shapes; a crit doubles them', () => {
  assert.deepEqual(shownRoll('2d6+3', [4, 5], 12), { dice: [{ sides: 6, value: 4 }, { sides: 6, value: 5 }], nat: null });
  assert.deepEqual(shownRoll('1d8+1d6', [8, 2], 10).dice.map(d => d.sides), [8, 6]);
  assert.deepEqual(shownRoll('1d8+2', [3, 6], 11).dice.map(d => d.sides), [8, 8]);
});

test('my rolls: the player rolls as their character, the DM owns every non-PC roll', () => {
  const s = makeState();
  s.players.p1.charId = 'wen';
  assert.equal(isMine(s, { role: 'player', id: 'p1' }, 'Wen'), true);
  assert.equal(isMine(s, { role: 'player', id: 'p1' }, 'Zib'), false);
  assert.equal(isMine(s, { role: 'dm' }, 'DM'), true);
  assert.equal(isMine(s, { role: 'dm' }, 'Kobold'), true);
  assert.equal(isMine(s, { role: 'dm' }, 'Wen'), false);
});
