// A map's overlay (wall tops) is cut into square pieces sorted with the tokens: client/src/map/overpieces.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overPieces } from '../client/src/map/overpieces.ts';

const grid = (o: Partial<{ size: number; offsetX: number; offsetY: number; feet: number; cols: number; rows: number }> = {}) =>
  ({ size: 10, offsetX: 0, offsetY: 0, feet: 5, cols: 4, rows: 4, ...o });

/** A 40 x 40 overlay, opaque on the given pixels. */
function alpha(px: [number, number][], w = 40, h = 40) {
  const a = new Uint8Array(w * h);
  for (const [x, y] of px) a[y * w + x] = 255;
  return a;
}

test('only squares with opaque pixels become pieces', () => {
  const p = overPieces(alpha([[15, 25], [16, 26]]), 40, 40, grid());
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].x, p[0].y, p[0].w, p[0].h], [10, 20, 10, 10]);
  assert.deepEqual(p[0].cell, [1, 2]);
});

const tokenZ = (row: number) => row + 1; // tokens.ts: dy + size, a 1-square token
const column = (x: number, y0: number, y1: number) => Array.from({ length: y1 - y0 }, (_, i) => [x, y0 + i] as [number, number]);

test('a wall hides a token whose square ends above its base line, not one below it', () => {
  const p = overPieces(alpha(column(5, 12, 25)), 40, 40, grid()); // top + face over rows 1-2, meets the floor at y 25
  assert.equal(p.length, 2);
  for (const piece of p) {
    assert.ok(Math.abs(piece.z - 2.5) < 0.01, 'both pieces sort at the base line');
    assert.ok(tokenZ(0) < piece.z && tokenZ(1) < piece.z, 'rows 0-1: behind the wall');
    assert.ok(tokenZ(2) > piece.z, 'row 2: in front');
  }
});

test('a long north-south wall sorts each piece at most two squares below it', () => {
  const [top] = overPieces(alpha(column(5, 0, 40)), 40, 40, grid());
  assert.ok(Math.abs(top.z - 3) < 0.01);
  assert.ok(tokenZ(1) < top.z && tokenZ(2) >= top.z - 0.01);
});

test('fine scenes cut 5 ft squares (5 cells) and use the middle cell', () => {
  const [p] = overPieces(alpha([[12, 12]]), 40, 40, grid({ size: 2, feet: 1, cols: 20, rows: 20 }));
  assert.deepEqual([p.x, p.y, p.w, p.h], [10, 10, 10, 10]);
  assert.deepEqual(p.cell, [7, 7]);
  assert.ok(Math.abs(p.z - 6.5) < 0.01); // the base line: y 13 in 2 px cells
});

test('a grid offset moves the pieces; pixels left of the grid still get one', () => {
  const p = overPieces(alpha([[2, 2], [20, 20]]), 40, 40, grid({ offsetX: 5, offsetY: 5 }));
  assert.equal(p.length, 2);
  assert.deepEqual([p[0].x, p[0].y, p[0].w, p[0].h, ...p[0].cell], [0, 0, 5, 5, -1, -1]);
  assert.deepEqual([p[1].x, p[1].y, ...p[1].cell], [15, 15, 1, 1]);
});
