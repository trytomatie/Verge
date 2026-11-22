import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findPath, footprint, isBlocked, pathFeet, reachable, segmentClear } from '../shared/collision.ts';
import type { Scene } from '../shared/types.ts';

// a 10x8 room with a wall down column 4 from y=0 to y=5 (a gap at y=6 and 7)
const room = (walls = ['4,0', '4,1', '4,2', '4,3', '4,4', '4,5']): Scene => ({
  id: 's', name: 'Room', tokens: {}, walls,
  grid: { size: 100, offsetX: 0, offsetY: 0, feet: 5, cols: 10, rows: 8 },
});

test('footprint: fractional boxes cover what they overlap, brushing an edge is fine', () => {
  assert.deepEqual(footprint(2, 3), [[2, 3]]);
  assert.deepEqual(footprint(2.5, 3), [[2, 3], [3, 3]]);
  assert.deepEqual(footprint(2.05, 3), [[2, 3]]);
  assert.deepEqual(footprint(1, 1, 2), [[1, 1], [2, 1], [1, 2], [2, 2]]);
});

test('isBlocked: walls and the map edge', () => {
  const sc = room();
  assert.equal(isBlocked(sc, 4, 2), true);
  assert.equal(isBlocked(sc, 3, 2), false);
  assert.equal(isBlocked(sc, 3.5, 2), true); // overlaps the wall
  assert.equal(isBlocked(sc, 3.05, 2), false); // brushes it
  assert.equal(isBlocked(sc, 3, 2, 2), true); // a large token reaches it
  assert.equal(isBlocked(sc, -1, 0), true);
  assert.equal(isBlocked(sc, 9.5, 0), true);
});

test('segmentClear: straight lines stop at walls; a wall under the start does not trap', () => {
  const sc = room();
  assert.equal(segmentClear(sc, { x: 1, y: 2 }, { x: 3, y: 2 }), true);
  assert.equal(segmentClear(sc, { x: 1, y: 2 }, { x: 6, y: 2 }), false);
  assert.equal(segmentClear(sc, { x: 1, y: 7 }, { x: 6, y: 7 }), true);
  assert.equal(segmentClear(sc, { x: 4, y: 2 }, { x: 3, y: 2 }), true); // stepping out of a wall
  assert.equal(segmentClear(room([]), { x: 0, y: 0 }, { x: 9, y: 7 }), true);
});

test('findPath: around a wall, null when sealed or too far', () => {
  const sc = room();
  const p = findPath(sc, { x: 2, y: 2 }, { x: 6, y: 2 })!;
  assert.deepEqual(p[0], [2, 2]);
  assert.deepEqual(p.at(-1), [6, 2]);
  assert.ok(p.every(([x, y]) => !isBlocked(sc, x, y)));
  assert.ok(p.some(([, y]) => y >= 6)); // through the gap
  assert.equal(pathFeet(p), (p.length - 1) * 5);
  assert.equal(pathFeet(p), 50); // down to 3,6, through 4,6 and 5,6 (no corner cutting), up to 6,2
  assert.equal(findPath(sc, { x: 2, y: 2 }, { x: 6, y: 2 }, 1, 45), null);
  assert.equal(findPath(sc, { x: 2, y: 2 }, { x: 6, y: 2 }, 1, 50)?.length, p.length);
  assert.equal(findPath(sc, { x: 2, y: 2 }, { x: 4, y: 2 }), null); // the target is a wall
  const sealed = room([...room().walls!, '4,6', '4,7']);
  assert.equal(findPath(sealed, { x: 2, y: 2 }, { x: 6, y: 2 }), null);
  assert.deepEqual(findPath(room([]), { x: 1, y: 1 }, { x: 4, y: 4 }), [[1, 1], [2, 2], [3, 3], [4, 4]]);
  assert.deepEqual(findPath(room([]), { x: 1.3, y: 1 }, { x: 2, y: 1 }), [[1.3, 1], [1, 1], [2, 1]]);
});

test('findPath: diagonals never cut a blocked corner; occupied squares block', () => {
  const sc = room(['1,0']);
  assert.deepEqual(findPath(sc, { x: 0, y: 0 }, { x: 1, y: 1 }), [[0, 0], [0, 1], [1, 1]]);
  const p = findPath(room([]), { x: 0, y: 0 }, { x: 2, y: 0 }, 1, undefined, (x, y) => x === 1 && y === 0)!;
  assert.ok(!p.some(([x, y]) => x === 1 && y === 0));
});

test('reachable: bounded by feet, around walls, with paths', () => {
  const sc = room();
  const r = reachable(sc, { x: 3, y: 2 }, 1, 10);
  assert.ok(!r.some(q => q.x >= 4)); // the wall is in the way and the gap is too far
  assert.ok(r.some(q => q.x === 1 && q.y === 0));
  const q = r.find(q => q.x === 1 && q.y === 4)!;
  assert.deepEqual(q.path().at(-1), [1, 4]);
  assert.equal(q.steps, 2);
});
