import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add, addTool, arrange, clearTool, COLS, DM_TOOLS, DRAWER_ONLY, isMusicPage, isSoundPage, page, place, remove, ROWS, setTool, TOOL_PAGES, TOOL_SLOTS, toolPages } from '../client/src/player/barLayout.ts';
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

test('no Free tab: free entries close the Actions page; Cantrips lists slot-less class spells of any cost', () => {
  const e = (id: string, cost: HotbarEntry['cost'], more: Partial<HotbarEntry> = {}) => ({ id, cost, kind: 'action', ...more }) as HotbarEntry;
  const list = [e('stand', 'free'), e('x', 'action'), e('fb', 'action', { kind: 'spell' }), e('mm', 'action', { kind: 'spell', slot: 1 }), e('sh', 'bonus', { kind: 'spell' })];
  assert.deepEqual(page(list, 'action').slice(0, 5), ['x', 'fb', 'mm', 'stand', null]);
  assert.deepEqual(page(list, 'cantrip').slice(0, 3), ['fb', 'sh', null]);
});

test('DM tools: page 1 holds the table tools, page 2 the sounds (labelled Sounds), pages 3-4 the music (labelled Music), the rest empty; all full-size', () => {
  const p = toolPages(undefined);
  assert.equal(p.length, TOOL_PAGES);
  assert.deepEqual([...p[0], ...p[1], ...p[2], ...p[3]].filter(Boolean).sort(), DM_TOOLS.filter(x => !DRAWER_ONLY.includes(x)).sort()); // every tool once (the drawer-only ones in the drawer)
  assert.equal(p[0][0], 'reveal');
  assert.ok(p[1].filter(Boolean).every(x => x!.startsWith('sfx:')));
  assert.ok(p.every(l => l.length === TOOL_SLOTS));
  assert.ok(p.slice(4).every(l => l.every(x => x === null)));
  assert.equal(isMusicPage(p[2]), true);
  assert.equal(isMusicPage(p[1]), false);
  assert.equal(isSoundPage(p[1]), true);
  assert.equal(isSoundPage(p[0]), false);
  assert.equal(isMusicPage(p[3]), true); // the tracks that don't fit page 3
  assert.equal(isSoundPage(p[4]), false); // empty
  assert.equal(isMusicPage(p[4]), false);
});

test('DM tools: a saved layout is fitted (unknown ids and junk dropped, short pages padded)', () => {
  const p = toolPages([['wall', 'nope', 'npc:kobold', 7], null]);
  assert.deepEqual(p[0].slice(0, 4), ['wall', null, 'npc:kobold', null]);
  assert.equal(p[0].length, TOOL_SLOTS);
  assert.ok(p[1].every(x => x === null) && p.length === TOOL_PAGES);
});

test('DM tools: moving on a page swaps, a dropped-in tool replaces, clear and add use free slots', () => {
  let p = toolPages([['reveal', 'wall', 'erase']]);
  p = setTool(p, 0, 2, 'reveal', 0);
  assert.deepEqual(p[0].slice(0, 3), ['erase', 'wall', 'reveal']);
  p = setTool(p, 0, 1, 'npc:kobold');
  assert.deepEqual(p[0].slice(0, 3), ['erase', 'npc:kobold', 'reveal']);
  p = clearTool(p, 0, 0);
  assert.equal(p[0][0], null);
  p = addTool(p, 0, 'prep');
  assert.equal(p[0][0], 'prep');
  assert.equal(addTool(p, 0, 'prep'), p); // already there
  const full = toolPages([Array.from({ length: TOOL_SLOTS }, (_, i) => `npc:${i}`)]);
  assert.equal(addTool(full, 0, 'npc:x'), full); // page full
  assert.equal(addTool(full, 1, 'wall')[1][0], 'wall');
  assert.equal(full[1][0], null); // pure
});
