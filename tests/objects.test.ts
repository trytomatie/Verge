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
  const r = t.act(DM, { type: 'placeToken', name: 'crate', x: 4, y: 2, size: 3, prop: { url: '/assets/objects/crate.png', px: 64, obj: 'crate', block: 'low', movable: true, hp: { max: 10 } } });
  assert.ok(r.ok);
  const tok = Object.values(t.state.scenes.s1.tokens).find(x => x.prop?.obj === 'crate')!;
  assert.equal(tok.size, 1, 'an object takes exactly one square');
  assert.deepEqual(tok.prop, { url: '/assets/objects/crate.png', px: 64, obj: 'crate', block: 'low', movable: true, hp: { max: 10, cur: 10 } });
  assert.equal(t.act(DM, { type: 'placeToken', x: 1, y: 1, prop: { url: 'https://example.com/x.png', px: 64 } }).ok, false);
  assert.equal(t.act(DM, { type: 'placeToken', charId: 'wen', x: 1, y: 1, prop: { url: '/assets/objects/crate.png', px: 64 } }).ok, false);
});

// players push, pull and break objects (server/table.ts shove, server/rules/combat.ts attackObject)
const P1 = { role: 'player', id: 'p1' } as const;
function play(objects: Token[], walls: string[] = [], rng: (sides: number) => number = n => Math.ceil(n / 2)) {
  const s = makeState(), sc = s.scenes.s1;
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  sc.tokens = { tw: { ...sc.tokens.tw, x: 1, y: 1 } };
  for (const o of objects) sc.tokens[o.id] = o;
  sc.walls = walls;
  return createTable(s, { rng });
}
const crate = (x: number, y: number, extra: Partial<NonNullable<Token['prop']>> = {}): Token => ({ id: 'cr', name: 'crate', x, y, size: 1, prop: { url: '/assets/objects/crate.png', px: 64, block: 'low', movable: true, ...extra } });
const at = (t: ReturnType<typeof play>, id: string) => [t.state.scenes.s1.tokens[id]?.x, t.state.scenes.s1.tokens[id]?.y];

test('a player pushes a movable object one square straight away, and pulls it by stepping back', () => {
  const t = play([crate(2, 1)]);
  assert.ok(t.act(P1, { type: 'shove', token: 'tw', object: 'cr' }).ok);
  assert.deepEqual(at(t, 'cr'), [3, 1]);
  assert.ok(t.act(P1, { type: 'move', token: 'tw', x: 2, y: 1 }).ok);
  assert.ok(t.act(P1, { type: 'shove', token: 'tw', object: 'cr', pull: true }).ok);
  assert.deepEqual([at(t, 'tw'), at(t, 'cr')], [[1, 1], [2, 1]]);
});

test('pushing needs the object next to you, movable, and a free square behind it', () => {
  assert.equal(play([crate(3, 1)]).act(P1, { type: 'shove', token: 'tw', object: 'cr' }).ok, false, 'not next to it');
  assert.equal(play([crate(2, 1, { movable: false })]).act(P1, { type: 'shove', token: 'tw', object: 'cr' }).ok, false, 'a well does not move');
  assert.equal(play([crate(2, 1)], ['3,1']).act(P1, { type: 'shove', token: 'tw', object: 'cr' }).ok, false, 'a wall behind it');
  assert.equal(play([crate(2, 1)], ['0,1']).act(P1, { type: 'shove', token: 'tw', object: 'cr', pull: true }).ok, false, 'no room to step back');
});

test('a weapon always hits an object (no AC): its damage comes off the HP, at 0 it leaves the map', () => {
  const t = play([crate(2, 1, { hp: { cur: 10, max: 10 } })], [], () => 1); // the lowest roll still hits
  assert.ok(t.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: ['cr'] }).ok);
  assert.equal(t.state.scenes.s1.tokens.cr.prop!.hp!.cur, 6, 'Shortsword 1d6+3 with a 1: 4 damage');
  assert.ok(t.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: ['cr'] }).ok);
  assert.ok(t.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: ['cr'] }).ok);
  assert.equal(t.state.scenes.s1.tokens.cr, undefined, '4 + 4 + 4 breaks a 10 HP crate');
});

test('a broken door stays open', () => {
  const door: Token = { id: 'dr', name: 'door', x: 2, y: 1, size: 1, prop: { url: '/assets/objects/door-ew.png', px: 64, door: true, hp: { cur: 5, max: 5 } } };
  const t = play([door], ['2,0', '2,2'], n => n);
  t.state.scenes.s1.doors = [{ id: 'd1', cells: ['2,1'] }];
  assert.ok(t.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: ['dr'] }).ok);
  assert.equal(t.state.scenes.s1.tokens.dr, undefined);
  assert.equal(t.state.scenes.s1.doors![0].open, true);
});

test('a turned object: placed facing right with its side picture, the DM turns it back', () => {
  const t = createTable(makeState());
  assert.ok(t.act(DM, { type: 'placeToken', name: 'bench', x: 3, y: 3, facing: 'right', prop: { url: '/assets/objects/bench.png', side: '/assets/objects/bench-side.png', px: 64, obj: 'bench' } }).ok);
  const tok = Object.values(t.state.scenes.s1.tokens).find(x => x.prop?.obj === 'bench')!;
  assert.deepEqual([tok.facing, tok.prop!.side], ['right', '/assets/objects/bench-side.png']);
  assert.ok(t.act(DM, { type: 'updateToken', token: tok.id, facing: 'down' }).ok);
  assert.equal(t.state.scenes.s1.tokens[tok.id].facing, 'down');
  assert.equal(t.act(DM, { type: 'placeToken', x: 1, y: 1, prop: { url: '/assets/objects/bench.png', side: 'https://example.com/x.png', px: 64 } }).ok, false, 'the side picture must be ours too');
});

test('a container object holds loot: filled by lootPile on its square, opened like a pile, never leaves when empty', () => {
  const t = play([{ ...crate(2, 1), prop: { ...crate(2, 1).prop!, container: true } }]);
  // placed containers start with empty loot (here placed directly: give it the loot placeToken would)
  t.state.scenes.s1.tokens.cr.loot = { items: [], gold: 0 };
  assert.ok(t.act(DM, { type: 'lootPile', x: 2, y: 1, items: ['Rope'], gold: 5 }).ok);
  const box = t.state.scenes.s1.tokens.cr;
  assert.deepEqual([box.loot!.items.length, box.loot!.gold > 0], [1, true], 'the loot went into the crate');
  assert.equal(Object.values(t.state.scenes.s1.tokens).filter(k => k.loot).length, 1, 'no new pile next to it');
  assert.ok(t.act(DM, { type: 'takeItem', from: 'cr', item: 0, to: 'wen' }).ok);
  assert.ok(t.act(DM, { type: 'takeGold', from: 'cr', amount: 'all', to: 'wen' }).ok);
  assert.ok(t.state.scenes.s1.tokens.cr, 'the empty crate stays on the map');
});

test('placing a container object gives it empty loot to open', () => {
  const t = createTable(makeState());
  assert.ok(t.act(DM, { type: 'placeToken', name: 'crate', x: 5, y: 5, prop: { url: '/assets/objects/crate.png', px: 64, container: true, use: 'pry it open' } }).ok);
  const tok = Object.values(t.state.scenes.s1.tokens).find(k => k.prop?.container)!;
  assert.deepEqual([tok.loot, tok.prop!.use], [{ items: [], gold: 0 }, 'pry it open']);
});

test('sitting: a player next to a bench sits on its square facing the bench\'s way; moving stands up and steps off', () => {
  const bench: Token = { id: 'bn', name: 'bench', x: 2, y: 1, size: 1, facing: 'right', prop: { url: '/assets/objects/bench.png', px: 64, block: 'low', seat: true } };
  const t = play([bench]);
  assert.ok(t.act(P1, { type: 'sit', token: 'tw', object: 'bn' }).ok);
  const me = t.state.scenes.s1.tokens.tw;
  assert.deepEqual([me.x, me.y, me.pose, me.facing], [2, 1, 'sit', 'right']);
  assert.ok(t.act(P1, { type: 'move', token: 'tw', x: 3, y: 1 }).ok, 'the bench under her does not block the step off');
  assert.deepEqual([t.state.scenes.s1.tokens.tw.x, t.state.scenes.s1.tokens.tw.pose], [3, undefined]);
  assert.equal(play([{ ...bench, x: 4 }]).act(P1, { type: 'sit', token: 'tw', object: 'bn' }).ok, false, 'not next to it');
  assert.equal(play([{ ...bench, prop: { ...bench.prop!, seat: false } }]).act(P1, { type: 'sit', token: 'tw', object: 'bn' }).ok, false, 'not a seat');
});
