// Named areas (shared/areas.ts, server/areas.ts): marked, changed, renamed and removed by the DM side in one
// action each; never sent to players; scaled with the scene (fine grid) and clipped with it; the spot finder
// places tokens inside an area around walls and other tokens.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaOf, areasAt, areaSpan, spotsIn } from '../shared/areas.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const box = (x: number, y: number, w: number, h: number) => Array.from({ length: w * h }, (_, i) => `${x + (i % w)},${y + Math.floor(i / w)}`);

test('areas: marked, added to, cut, renamed and removed by the DM side; one undo step each', () => {
  const table = createTable(makeState());
  const sc = () => table.state.scenes.s1;
  assert.equal(table.act(P1, { type: 'area', name: 'the bar', cells: ['1,1'] }).errorKey, 'err.notAllowed');
  assert.equal(table.act(DM, { type: 'area', name: '  ', cells: ['1,1'] }).errorKey, 'err.area.name');
  assert.equal(table.act(DM, { type: 'area', name: 'the bar' }).errorKey, 'err.area.empty');
  assert.equal(table.act(DM, { type: 'area', name: 'the bar', cells: ['10,1'] }).errorKey, 'err.area.cells', 'outside the 10x8 grid');
  assert.ok(table.act(DM, { type: 'area', name: 'The Bar', cells: box(0, 0, 3, 2) }).ok);
  const bar = sc().areas![0];
  assert.equal(bar.name, 'The Bar');
  assert.equal(bar.cells.length, 6);
  assert.equal(areaSpan(bar), '0,0-2,1');
  // the same name (case and spaces ignored) edits it
  assert.ok(table.act(AI, { type: 'area', name: 'the bar', add: ['3,0'], remove: ['0,0'] }).ok);
  assert.deepEqual([...sc().areas![0].cells].sort(), ['0,1', '1,0', '1,1', '2,0', '2,1', '3,0']);
  assert.ok(table.act(DM, { type: 'area', name: 'ridge', cells: box(6, 0, 4, 1) }).ok);
  assert.equal(table.act(DM, { type: 'area', id: bar.id, rename: 'Ridge' }).errorKey, 'err.area.taken');
  assert.ok(table.act(DM, { type: 'area', id: bar.id, rename: 'the taproom' }).ok);
  assert.equal(areaOf(sc(), 'tap')?.id, bar.id, 'a unique prefix finds it');
  assert.deepEqual(areasAt(sc(), { x: 1, y: 1, size: 1 }).map(a => a.name), ['the taproom']);
  // taking every cell away removes it; one undo brings it back
  assert.ok(table.act(DM, { type: 'area', name: 'ridge', remove: box(6, 0, 4, 1) }).ok);
  assert.deepEqual(sc().areas!.map(a => a.name), ['the taproom']);
  assert.ok(table.act(DM, { type: 'undo' }).ok);
  assert.deepEqual(sc().areas!.map(a => a.name), ['the taproom', 'ridge']);
  assert.ok(table.act(DM, { type: 'areaRemove', id: 'ridge' }).ok);
  assert.equal(table.act(DM, { type: 'areaRemove', id: 'ridge' }).errorKey, 'err.area.none');
});

test('areas: players never get areas or prepared fights', () => {
  const table = createTable(makeState());
  table.act(DM, { type: 'area', name: 'the bar', cells: ['1,1'] });
  table.act(DM, { type: 'encounterPrep', name: 'Ambush', groups: [{ libraryId: 'kob', count: 2, area: 'the bar' }] });
  const dm = viewFor(table.state, { role: 'dm' }).scenes.s1;
  assert.equal(dm.areas?.length, 1);
  assert.equal(dm.encounters?.length, 1);
  const pl = viewFor(table.state, { role: 'player', id: 'p1' }).scenes.s1;
  assert.equal(pl.areas, undefined);
  assert.equal(pl.encounters, undefined);
  assert.ok(!JSON.stringify(viewFor(table.state, { role: 'player', id: 'p1' })).includes('the bar'));
});

test('areas: a fine grid scales them (a square -> 5 x 5 cells) and back; a smaller grid clips them', () => {
  const table = createTable(makeState());
  table.act(DM, { type: 'area', name: 'the bar', cells: ['1,1', '2,1'] });
  table.act(DM, { type: 'encounterPrep', name: 'Ambush', groups: [{ libraryId: 'kob', cells: ['3,3'] }] });
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 's1', fine: true }).ok);
  const sc = () => table.state.scenes.s1;
  assert.equal(sc().areas![0].cells.length, 50);
  assert.equal(areaSpan(sc().areas![0]), '5,5-14,9');
  assert.equal(sc().encounters![0].groups[0].cells!.length, 25);
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 's1', fine: false }).ok);
  assert.deepEqual([...sc().areas![0].cells].sort(), ['1,1', '2,1']);
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 's1', grid: { cols: 2, rows: 8 } }).ok);
  assert.deepEqual(sc().areas![0].cells, ['1,1']);
});

test('areas: spots inside an area go around walls and other tokens, big tokens fit wholly when they can', () => {
  const s = makeState();
  const sc = s.scenes.s1;
  sc.walls = ['5,5'];
  const cells = box(4, 4, 3, 3); // 4..6 x 4..6, its middle a wall
  const spots = spotsIn(sc, cells, [1, 1, 2], [{ x: 4, y: 4, size: 1 }]);
  const keys = spots.map(p => `${p.x},${p.y}`);
  assert.ok(!keys.includes('5,5'), 'not on the wall');
  assert.ok(!keys.includes('4,4'), 'not on a token');
  assert.equal(new Set(keys).size, 3);
  for (const k of keys.slice(0, 2)) assert.ok(cells.includes(k));
  // in the given order when the DM picked the cells
  assert.deepEqual(spotsIn(sc, ['9,7', '0,0'], [1, 1], [], true), [{ x: 9, y: 7 }, { x: 0, y: 0 }]);
});
