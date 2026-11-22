import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add, arrange, COLS, page, place, remove, ROWS } from '../client/src/player/barLayout.ts';
import { diceRange, splitDamage } from '../client/src/player/dice.ts';
import type { HotbarEntry } from '../shared/rules-api.ts';

test('the tooltip damage range comes from the dice', () => {
  assert.deepEqual(splitDamage('1d6+3 piercing'), { expr: '1d6+3', type: 'piercing' });
  assert.deepEqual(splitDamage('5'), { expr: '5', type: undefined });
  assert.deepEqual(diceRange('1d6+3'), { min: 4, max: 9 });
  assert.deepEqual(diceRange('2d6'), { min: 2, max: 12 });
  assert.deepEqual(diceRange('1d4-1'), { min: 0, max: 3 });
  assert.deepEqual(diceRange('3'), { min: 3, max: 3 });
  assert.equal(diceRange('see text'), undefined);
});

test('a fresh Custom page fills the slots row by row', () => {
  const b = arrange(undefined, ['a', 'b', 'c']);
  assert.equal(b.slots.length, COLS * ROWS);
  assert.deepEqual(b.slots.slice(0, 4), ['a', 'b', 'c', null]);
});

test('saved places stay, gone entries drop out, new ones take the first free slot', () => {
  const b = arrange({ slots: [null, 'b', null, 'gone', 'a'], seen: ['a', 'b', 'gone'] }, ['a', 'b', 'new']);
  assert.deepEqual(b.slots.slice(0, 5), ['new', 'b', null, null, 'a']);
});

test('an entry the player removed from Custom stays out; adding brings it back', () => {
  const b = remove(arrange(undefined, ['a', 'b']), 0);
  const again = arrange(b, ['a', 'b']);
  assert.deepEqual(again.slots.slice(0, 2), [null, 'b']);
  assert.deepEqual(add(again, 'a').slots.slice(0, 2), ['a', 'b']);
});

test('a full page grows by a row instead of losing entries', () => {
  const ids = Array.from({ length: COLS * ROWS + 1 }, (_, i) => `e${i}`);
  const b = arrange(undefined, ids);
  assert.equal(b.slots.length, COLS * (ROWS + 1));
  assert.equal(b.slots[COLS * ROWS], `e${COLS * ROWS}`);
});

test('placing swaps with an occupied slot; a new one pushes the old one to the first free slot', () => {
  const b = { slots: ['a', 'b', null], seen: [] };
  assert.deepEqual(place(b, 'a', 1).slots, ['b', 'a', null]);
  assert.deepEqual(place(b, 'a', 2).slots, [null, 'b', 'a']);
  assert.deepEqual(place(b, 'c', 0).slots, ['c', 'b', 'a']);
});

test('a cost page lists that cost in bar order', () => {
  const e = (id: string, cost: HotbarEntry['cost']) => ({ id, cost }) as HotbarEntry;
  const p = page([e('x', 'action'), e('y', 'bonus'), e('z', 'action')], 'action');
  assert.deepEqual(p.slice(0, 3), ['x', 'z', null]);
  assert.equal(p.length, COLS * ROWS);
});
