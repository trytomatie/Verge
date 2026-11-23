import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaSquares, facingTo, fitStep, gapFeet, key, pathFeet, reachable, stepFrom, zoomSteps, type AreaOpts } from '../client/src/map/geometry.ts';

const base: Omit<AreaOpts, 'shape' | 'sizeFt'> = { feet: 5, at: [5, 5], origin: { x: 5, y: 5, size: 1 }, dir: [1, 0], cols: 20, rows: 20 };
const keys = (l: [number, number][]) => new Set(l.map(([x, y]) => key(x, y)));

test('path feet and gaps use 5e diagonals', () => {
  assert.equal(pathFeet([[0, 0], [3, 2], [3, 4]], 5), 25);
  assert.equal(gapFeet({ x: 0, y: 0, size: 1 }, { x: 1, y: 1, size: 1 }, 5), 5);
  assert.equal(gapFeet({ x: 0, y: 0, size: 2 }, { x: 4, y: 0, size: 1 }, 5), 15);
  assert.equal(gapFeet({ x: 2, y: 2, size: 1 }, { x: 2, y: 2, size: 1 }, 5), 0);
});

test('facing follows the bigger axis', () => {
  assert.equal(facingTo(2, 1), 'right');
  assert.equal(facingTo(0, -1), 'up');
  assert.equal(facingTo(0, 0, 'left'), 'left');
  // walking diagonally keeps the way it faced (no flip-flopping on rounding)
  assert.equal(facingTo(-1, 1.1, 'left'), 'left');
  assert.equal(facingTo(-1.1, 1, 'down'), 'down');
  assert.equal(facingTo(-1, 1.1, 'right'), 'down');
});

test('reachable squares stay in range, in the grid and off other tokens', () => {
  const r = reachable({ x: 0, y: 0, size: 1 }, 10, 5, 10, 10, new Set(['1,1']));
  const k = keys(r.map(([x, y]) => [x, y]));
  assert.equal(r.length, 7); // 3x3 minus own square minus the blocked one
  assert.ok(!k.has('1,1') && !k.has('0,0') && k.has('2,2'));
  assert.equal(r.find(([x, y]) => x === 2 && y === 1)![2], 10);
  assert.equal(reachable({ x: 0, y: 0, size: 1 }, 4, 5, 10, 10, new Set()).length, 0);
  // a large creature can't overlap a blocked square anywhere under it
  const big = reachable({ x: 0, y: 0, size: 2 }, 5, 5, 10, 10, new Set(['3,1']));
  assert.ok(!keys(big.map(([x, y]) => [x, y])).has('2,0'));
});

test('circle and cube templates', () => {
  assert.equal(areaSquares({ ...base, shape: 'circle', sizeFt: 5 }).length, 5);
  assert.equal(areaSquares({ ...base, shape: 'circle', sizeFt: 10 }).length, 13);
  const cube = areaSquares({ ...base, shape: 'cube', sizeFt: 15 });
  assert.equal(cube.length, 9);
  assert.ok(keys(cube).has('4,4') && keys(cube).has('6,6'));
  assert.equal(areaSquares({ ...base, shape: 'cube', sizeFt: 10 }).length, 4);
  // clipped at the map edge
  assert.equal(areaSquares({ ...base, at: [0, 0], shape: 'cube', sizeFt: 15 }).length, 4);
});

test('cone and line start at the caster and point at the pointer', () => {
  const cone = keys(areaSquares({ ...base, shape: 'cone', sizeFt: 15 }));
  assert.equal(cone.size, 7);
  assert.ok(cone.has('6,5') && cone.has('8,4') && cone.has('8,6') && !cone.has('5,5') && !cone.has('4,5'));
  const line = areaSquares({ ...base, shape: 'line', sizeFt: 30 });
  assert.deepEqual(line.map(([x, y]) => key(x, y)), ['6,5', '7,5', '8,5', '9,5', '10,5', '11,5']);
  const up = keys(areaSquares({ ...base, shape: 'line', sizeFt: 10, dir: [0, -1] }));
  assert.deepEqual([...up].sort(), ['5,3', '5,4']);
});

test('zoom rests on pixel-perfect steps: whole screen px per sprite px from 1:1 up', () => {
  const st = zoomSteps(0.3, 6.4);
  assert.deepEqual(st, [0.35, 0.5, 0.75, 1, 2, 3, 4, 5, 6]);
  assert.equal(fitStep(st, 1.5), 1); // fit: the largest step that shows (nearly) the whole map
  assert.equal(fitStep(st, 1.8), 2);
  assert.equal(fitStep(st, 0.1), 0.35);
  assert.equal(stepFrom(st, 2, 1), 3);
  assert.equal(stepFrom(st, 1.9, -1), 1);
  assert.equal(stepFrom(st, 6, 1), 6); // clamped
});
