// The DM's wall line and box tools (shared/wallshapes.ts, client/src/map/wallshape.ts): the cells a line,
// polyline or box fills on normal and fine scenes, the same as the AI's set_walls shapes; Shift snapping;
// the erase line taking doors with it in one undo step.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shapeCells } from '../shared/doors.ts';
import { snap45, snapSquare, wallLineCells, wallRectCells } from '../shared/wallshapes.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';
import { cellRuns } from '../client/src/map/wallshape.ts';

const sorted = (a: string[] | string) => (typeof a === 'string' ? assert.fail(a) : [...a].sort());

test('wall line: 1 square thick it is exactly the AI shape "x1,y1-x2,y2" (polylines too)', () => {
  for (const pts of [[[2, 2], [9, 2]], [[1, 1], [6, 4]], [[8, 7], [0, 0]], [[2, 2], [20, 2], [20, 14]]] as [number, number][][]) {
    const ai = shapeCells(pts.map(p => p.join(',')).join('-'), 30, 30);
    assert.deepEqual(sorted(wallLineCells(pts, 1, 30, 30)), sorted(ai), JSON.stringify(pts));
  }
  // a diagonal steps without diagonal gaps (it seals sight): every cell touches the next by a side
  const d = wallLineCells([[0, 0], [5, 5]], 1, 10, 10);
  assert.equal(d.length, 11);
  assert.deepEqual(wallLineCells([[3, 3]], 1, 10, 10), ['3,3']); // one point: one cell
});

test('wall box: outline or filled, the AI rectangle; clipped to the grid', () => {
  assert.deepEqual(sorted(wallRectCells([5, 4], [1, 1], 1, false, 20, 20)), sorted(shapeCells({ x: 1, y: 1, w: 5, h: 4, outline: true }, 20, 20)));
  assert.equal(wallRectCells([1, 1], [5, 4], 1, false, 20, 20).length, 14);
  assert.equal(wallRectCells([1, 1], [5, 4], 1, true, 20, 20).length, 20);
  assert.equal(wallRectCells([8, 8], [12, 12], 1, true, 10, 10).length, 4); // only 8-9 x 8-9 is on the map
  assert.deepEqual(wallRectCells([30, 30], [40, 40], 1, false, 10, 10), []);
});

test('fine scenes: the line and box are as thick as the brush (5 or 15 cells, centred on the line)', () => {
  // a 5 ft brush on a fine (1 ft) scene: a horizontal line 11 cells long is 5 rows of 15 (2 cells past each end)
  const five = wallLineCells([[10, 10], [20, 10]], 5, 100, 100);
  assert.equal(five.length, 15 * 5);
  assert.ok(five.includes('8,8') && five.includes('22,12') && !five.includes('23,10') && !five.includes('10,13'));
  // 15 ft: 15 rows
  assert.equal(wallLineCells([[20, 20], [40, 20]], 15, 100, 100).length, 35 * 15);
  // a 5 ft thick box around a 30 x 20 ft room: the ring of walls, the inside free
  const room = new Set(wallRectCells([10, 10], [39, 29], 5, false, 100, 100));
  assert.ok(room.has('8,8') && room.has('12,20') && room.has('41,31'));
  assert.ok(!room.has('13,20') && !room.has('25,20'));
  // clipped at the map's edge
  assert.ok(wallLineCells([[0, 0], [5, 0]], 5, 100, 100).every(k => !k.includes('-')));
});

test('Shift snaps a line to 0 / 45 / 90 degrees and a box to a square', () => {
  assert.deepEqual(snap45([0, 0], [10, 2]), [10, 0]);
  assert.deepEqual(snap45([0, 0], [1, -9]), [0, -9]);
  assert.deepEqual(snap45([5, 5], [11, 9]), [10, 10]);
  assert.deepEqual(snap45([5, 5], [0, 11]), [-1, 11]);
  assert.deepEqual(snapSquare([5, 5], [9, 2]), [9, 1]);
});

test('preview runs: cells grouped into row runs', () => {
  assert.deepEqual(cellRuns(['3,1', '1,1', '2,1', '5,1', '1,2']), [[1, 1, 3], [5, 1, 1], [1, 2, 1]]);
});

test('erase line: walls {remove, doors} clears walls and door cells in one undo step', () => {
  const s = makeState();
  s.scenes.s1.walls = Array.from({ length: 8 }, (_, y) => `4,${y}`);
  const table = createTable(s);
  const DM = { role: 'dm' } as const;
  const sc = () => table.state.scenes.s1;
  table.act(DM, { type: 'doors', add: ['4,3'] });
  assert.equal(sc().doors?.length, 1);
  const line = wallLineCells([[4, 0], [4, 7]], 1, s.scenes.s1.grid.cols, s.scenes.s1.grid.rows);
  assert.ok(table.act(DM, { type: 'walls', remove: line, doors: true }).ok);
  assert.equal(sc().walls, undefined);
  assert.equal(sc().doors, undefined);
  assert.ok(table.act(DM, { type: 'undo' }).ok); // one step brings both back
  assert.equal(sc().walls?.length, 8);
  assert.equal(sc().doors?.length, 1);
  // without doors: true the door stays (the AI's set_walls remove)
  assert.ok(table.act(DM, { type: 'walls', remove: line }).ok);
  assert.equal(sc().doors?.length, 1);
});
