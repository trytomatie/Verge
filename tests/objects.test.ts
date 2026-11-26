// Map objects (Token.prop from the object catalog): one square, blocking movement (full and low) and sight (full
// only), half cover (low), placed by the DM with their rules. shared/collision.ts objectCells, blockingWalls,
// lowCells; shared/vision.ts; server/table.ts placeToken.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { blockingWalls, lowCells, objectCells, segmentClear } from '../shared/collision.ts';
import { coverOf, lineOfSight } from '../shared/vision.ts';
import type { Token } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const obj = (id: string, x: number, y: number, block?: 'full' | 'low'): Token => ({ id, x, y, size: 1, prop: { url: '/assets/objects/crate.png', px: 64, ...(block ? { block } : {}) } });

function scene(...objects: Token[]) {
  const s = makeState(), sc = s.scenes.s1;
  sc.tokens = { tz: { ...sc.tokens.tz, x: 0, y: 7 } };
  for (const o of objects) sc.tokens[o.id] = o;
  return { s, sc };
}

test('blocking objects join the walls; objects without a block do not', () => {
  const { sc } = scene(obj('a', 3, 3, 'full'), obj('b', 4, 3, 'low'), obj('c', 5, 3));
  const cells = objectCells(sc);
  assert.deepEqual([cells.full, cells.low], [['3,3'], ['4,3']]);
  assert.deepEqual(new Set(blockingWalls(sc)), new Set(['3,3', '4,3']));
  assert.deepEqual(lowCells(sc), ['4,3']);
});

test('the blocking list stays the same object until an object moves (the grids cache on it)', () => {
  const { sc } = scene(obj('a', 3, 3, 'low'));
  const first = blockingWalls(sc);
  assert.equal(blockingWalls(sc), first);
  sc.tokens = { ...sc.tokens, a: { ...sc.tokens.a, x: 6 } };
  const moved = blockingWalls(sc);
  assert.notEqual(moved, first);
  assert.deepEqual(moved, ['6,3']);
});

test('a crate blocks the way; a full object blocks sight, a low one only gives half cover', () => {
  const { sc } = scene(obj('crate', 4, 3, 'low'));
  assert.equal(segmentClear(sc, { x: 2, y: 3 }, { x: 6, y: 3 }), false, 'no walking through the crate');
  assert.equal(lineOfSight(sc, 2, 3, 6, 3), true, 'seen over the crate');
  assert.equal(coverOf(sc, { x: 2, y: 3, size: 1 }, { x: 5, y: 3, size: 1 }), 2, 'half cover behind it');
  const { sc: sc2 } = scene(obj('stall', 4, 3, 'full'));
  assert.equal(lineOfSight(sc2, 2, 3, 6, 3), false, 'a stall hides what is behind it');
});

test('the DM places an object from the catalog with its rules, one square; bad pictures are refused', () => {
  const t = createTable(makeState());
  const r = t.act(DM, { type: 'placeToken', name: 'crate', x: 4, y: 2, size: 3, prop: { url: '/assets/objects/crate.png', px: 64, obj: 'crate', block: 'low', movable: true, hp: { max: 10 }, ac: 15 } });
  assert.ok(r.ok);
  const tok = Object.values(t.state.scenes.s1.tokens).find(x => x.prop?.obj === 'crate')!;
  assert.equal(tok.size, 1, 'an object takes exactly one square');
  assert.deepEqual(tok.prop, { url: '/assets/objects/crate.png', px: 64, obj: 'crate', block: 'low', movable: true, hp: { max: 10, cur: 10 }, ac: 15 });
  assert.equal(t.act(DM, { type: 'placeToken', x: 1, y: 1, prop: { url: 'https://example.com/x.png', px: 64 } }).ok, false);
  assert.equal(t.act(DM, { type: 'placeToken', charId: 'wen', x: 1, y: 1, prop: { url: '/assets/objects/crate.png', px: 64 } }).ok, false);
});
