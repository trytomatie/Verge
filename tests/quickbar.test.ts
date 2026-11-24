// The DM's quick bar layout (barLayout.ts quickBar / setQuick / clearQuick / loadQuick) and the Show
// collision rule (map/showCollision.ts collisionShown).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearQuick, DM_TOOLS, loadQuick, QUICK_SLOTS, quickBar, saveQuick, setQuick, TOOL_GROUPS, toolPages } from '../client/src/player/barLayout.ts';
import { collisionShown } from '../client/src/map/showCollision.ts';

test('quick bar: nothing saved = the defaults (Show collision first), all real tools', () => {
  const q = quickBar(undefined);
  assert.deepEqual(q, ['showCollision', 'revealAll', 'fogAll', 'prep', 'hidden', 'startFight', 'nextTurn', 'endFight']);
  assert.equal(q.length, QUICK_SLOTS);
  for (const id of q) assert.ok(DM_TOOLS.includes(id!), id!);
});

test('quick bar: a saved bar is fitted (unknown ids, groups, doubles and junk dropped; padded to 8)', () => {
  const q = quickBar(['wall', 'nope', 'group:fog', 'npc:kobold', 'wall', 7, null]);
  assert.deepEqual(q, ['wall', null, null, 'npc:kobold', null, null, null, null]);
  assert.deepEqual(quickBar([]), Array(8).fill(null)); // an emptied bar stays empty
  assert.equal(quickBar(Array(20).fill('prep')).length, 8);
});

test('quick bar: a dropped tool replaces, one already on the bar swaps (no doubles), groups are refused, clear empties', () => {
  let q = quickBar([null, 'wall', 'prep']);
  q = setQuick(q, 0, 'reveal'); // from the drawer
  assert.deepEqual(q.slice(0, 3), ['reveal', 'wall', 'prep']);
  q = setQuick(q, 2, 'wall', 1); // reorder: quick slot 1 onto 2
  assert.deepEqual(q.slice(0, 3), ['reveal', 'prep', 'wall']);
  q = setQuick(q, 0, 'wall'); // already on the bar (dragged from the tools bar): it moves, the other swaps
  assert.deepEqual(q.slice(0, 3), ['wall', 'prep', 'reveal']);
  q = setQuick(q, 5, 'npc:kobold');
  assert.equal(q[5], 'npc:kobold');
  assert.equal(setQuick(q, 1, 'group:fog'), q);
  assert.equal(setQuick(q, 9, 'fogAll'), q);
  q = clearQuick(q, 0);
  assert.equal(q[0], null);
});

test('quick bar: saved per DM in localStorage', () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  try {
    assert.deepEqual(loadQuick('dm1'), quickBar(undefined));
    saveQuick('dm1', setQuick(quickBar([]), 3, 'wall'));
    assert.equal(loadQuick('dm1')[3], 'wall');
    assert.equal(loadQuick('dm2')[0], 'showCollision'); // another DM: defaults
    assert.ok(store.has('verge.dmquick.dm1'));
  } finally {
    delete (globalThis as any).localStorage;
  }
});

test('Show collision: a walls group switch, on default page 1', () => {
  assert.ok(TOOL_GROUPS.find(g => g.id === 'walls')!.tools.includes('showCollision'));
  assert.ok(toolPages(undefined)[0].includes('showCollision'));
});

test('Show collision: off hides the overlay, except while a wall-group brush is armed', () => {
  assert.equal(collisionShown(true, null), true);
  assert.equal(collisionShown(true, { mode: 'reveal' }), true);
  assert.equal(collisionShown(false, null), false);
  assert.equal(collisionShown(false, undefined), false);
  for (const mode of ['reveal', 'hide', 'spawn', 'light', 'surface', 'area'] as const) assert.equal(collisionShown(false, { mode }), false, mode);
  for (const mode of ['wall', 'low', 'door', 'erase', 'kit'] as const) assert.equal(collisionShown(false, { mode }), true, mode); // line / box are shapes of wall, low, erase
});
