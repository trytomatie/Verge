// Doors (shared/doors.ts, server/rules/doors.ts): closed doors block movement and sight like walls, open
// ones don't; players open doors next to them, locked ones stay shut (and players learn they are locked);
// the DM edits, opens, closes, locks and unlocks. Plus the cell shapes the AI places walls and doors with.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState } from '../shared/types.ts';
import { convertScene, packScene, unpackScene } from '../shared/grid.ts';
import { blockingWalls, findPath, isBlocked } from '../shared/collision.ts';
import { lineOfSight } from '../shared/vision.ts';
import { doorsNear, editDoors, lineCells, shapeCells, shapesCells } from '../shared/doors.ts';
import { buildEntries } from '../shared/hotbar.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { migrate } from '../server/store.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** The cellar (10 x 8) cut in two by a wall at x = 4 with a door at 4,3; Wen (p1's PC) at 1,1. */
function cellar(mut?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.players.p1.online = true;
  s.scenes.s1.walls = Array.from({ length: 8 }, (_, y) => `4,${y}`);
  s.scenes.s1.tokens.tz.x = 0; // Zib out of the way
  s.scenes.s1.tokens.tz.y = 7;
  mut?.(s);
  const table = createTable(s, { rng: n => Math.ceil(n / 2) });
  table.act(DM, { type: 'doors', add: ['4,3'] });
  const sc = () => table.state.scenes.s1;
  const door = () => sc().doors![0];
  return { table, sc, door, tw: () => sc().tokens.tw };
}

test('doors: a closed door blocks movement and sight, an open one neither', () => {
  const { table, sc, door } = cellar();
  assert.equal(door().open, undefined);
  assert.ok(blockingWalls(sc()).includes('4,3'));
  assert.equal(findPath(sc(), { x: 1, y: 3 }, { x: 7, y: 3 }), null, 'no way through a closed door');
  assert.equal(lineOfSight(sc(), 2, 3, 6, 3), false);
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 7, y: 3 }).ok, false);
  assert.ok(table.act(DM, { type: 'door', door: door().id }).ok); // the DM opens it from anywhere
  assert.equal(door().open, true);
  assert.equal(isBlocked(sc(), 4, 3), false, 'the door cell overrides the wall under it');
  assert.ok(findPath(sc(), { x: 1, y: 3 }, { x: 7, y: 3 }));
  assert.equal(lineOfSight(sc(), 2, 3, 6, 3), true);
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 7, y: 3 }).ok, 'walks through the open door');
  assert.equal(sc().tokens.tw.x, 7);
});

test('doors: players open and close only doors within 5 ft, never lock them; closing on someone is refused', () => {
  const { table, door, tw } = cellar();
  const far = table.act(P1, { type: 'door', door: door().id });
  assert.equal(far.errorKey, 'err.doorFar');
  assert.equal(table.act(P1, { type: 'door' }).errorKey, 'err.noDoorNear');
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 3, y: 3 }).ok);
  assert.ok(table.act(P1, { type: 'door', x: 4, y: 3 }).ok);
  assert.equal(door().open, true);
  assert.ok(table.state.log.some(e => e.key === 'log.doorOpens' && e.who === 'Wen'));
  assert.equal(table.act(P1, { type: 'door', door: door().id, locked: true }).errorKey, 'err.notAllowed');
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 4, y: 3 }).ok); // standing in the doorway
  assert.equal(table.act(P1, { type: 'door', open: false }).errorKey, 'err.doorBlocked');
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 5, y: 3 }).ok);
  assert.ok(table.act(P1, { type: 'door', open: false }).ok, 'closes it from the other side');
  assert.equal(door().open, undefined);
  assert.equal(tw().x, 5);
});

test('doors: a locked door stays shut for players and they learn it is locked; the DM locks and unlocks', () => {
  const { table, door } = cellar();
  assert.ok(table.act(DM, { type: 'door', door: door().id, locked: true }).ok);
  assert.equal(door().locked, true);
  assert.equal(door().open, undefined, 'locking alone does not open it');
  const pv = () => viewFor(table.state, { role: 'player', id: 'p1' }).scenes.s1.doors![0];
  assert.equal(pv().locked, undefined, 'players do not know it is locked yet');
  assert.ok(table.act(P1, { type: 'move', token: 'tw', x: 3, y: 3 }).ok);
  const r = table.act(P1, { type: 'door', door: door().id });
  assert.ok(r.ok, 'a try, not a refusal: what they learned stays');
  assert.deepEqual(r.data, { door: door().id, open: false, locked: true });
  assert.equal(door().open, undefined);
  assert.equal(door().known, true);
  assert.equal(pv().locked, true, 'now they know');
  assert.ok(table.state.log.some(e => e.key === 'log.doorLocked'));
  assert.ok(table.act(DM, { type: 'door', door: door().id, locked: false }).ok);
  assert.equal(door().locked, undefined);
  assert.equal(door().known, undefined);
  assert.ok(table.act(P1, { type: 'door', door: door().id }).ok);
  assert.equal(door().open, true);
});

test('doors: the hotbar offers "Open door" next to a door (a free action), and use opens it', () => {
  const { table, door } = cellar();
  assert.ok(!buildEntries(table.state.characters.wen, table.state).some(e => e.id === 'act:door'));
  table.act(P1, { type: 'move', token: 'tw', x: 3, y: 4 }); // diagonal to the door: within 5 ft
  const e = buildEntries(table.state.characters.wen, table.state).find(x => x.id === 'act:door')!;
  assert.equal(e.cost, 'free');
  assert.equal(e.name, 'Open door');
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'act:door' }).ok);
  assert.equal(door().open, true);
  assert.equal(buildEntries(table.state.characters.wen, table.state).find(x => x.id === 'act:door')!.name, 'Close door');
});

test('doors: in a fight a player opens a door only on their own turn', () => {
  const { table, door } = cellar();
  table.act(P1, { type: 'move', token: 'tw', x: 3, y: 3 });
  assert.ok(table.act(DM, { type: 'startCombat' }).ok);
  const cb = table.state.combat!;
  const wenTurn = cb.order.findIndex(o => o.tokenId === 'tw');
  cb.turn = (wenTurn + 1) % cb.order.length; // someone else's turn
  assert.equal(table.act(P1, { type: 'door', door: door().id }).errorKey, 'err.notYourTurn');
  table.state.combat!.turn = wenTurn; // (the refusal rolled the state back: a new object)
  const eco = structuredClone(table.state.combat!.economy.wen);
  assert.ok(table.act(P1, { type: 'door', door: door().id }).ok);
  assert.deepEqual(table.state.combat!.economy.wen, eco, 'free: no action, bonus action or movement spent');
});

test('doors: the brush joins touching cells into one door, erasing splits it; state carries over', () => {
  let n = 0;
  const id = () => `d${++n}`;
  let doors = editDoors(undefined, ['2,0', '3,0'], [], {}, id);
  assert.equal(doors.length, 1);
  doors = editDoors(doors, ['4,0'], [], {}, id);
  assert.deepEqual(doors.map(d => d.cells), [['2,0', '3,0', '4,0']], 'a touching cell joins the door');
  doors = editDoors(doors, ['9,9'], [], { open: true, locked: true }, id);
  assert.equal(doors.length, 2);
  assert.deepEqual(doors.find(d => d.cells.includes('9,9')), { id: 'd2', cells: ['9,9'], open: true, locked: true });
  doors = editDoors(doors, [], ['3,0'], {}, id);
  assert.equal(doors.length, 3, 'erasing the middle cell splits the door');
  assert.equal(new Set(doors.map(d => d.id)).size, 3);
  assert.ok(doors.some(d => d.id === 'd1'));
});

test('doors: nearest door within 5 ft on fine scenes counts edge to edge', () => {
  const { table, sc } = cellar();
  table.act(DM, { type: 'sceneUpdate', id: 's1', fine: true });
  const fine = sc();
  assert.equal(fine.grid.feet, 1);
  assert.equal(fine.doors![0].cells.length, 25, 'a 5 ft door square becomes 5 x 5 cells');
  assert.ok(fine.doors![0].cells.includes('20,15') && fine.doors![0].cells.includes('24,19'));
  assert.equal(doorsNear(fine, { x: 15, y: 15, size: 5 }).length, 1, 'a token touching the door');
  assert.equal(doorsNear(fine, { x: 15, y: 20, size: 5 }).length, 1, 'touching its corner');
  assert.equal(doorsNear(fine, { x: 4, y: 15, size: 5 }).length, 0, 'over 5 ft away');
});

test('doors: they convert with the scene between fine and normal, keeping their state', () => {
  const s = makeState();
  s.scenes.s1.doors = [{ id: 'd1', cells: ['4,3'], open: true, locked: true }];
  convertScene(s.scenes.s1, 'fine');
  assert.equal(s.scenes.s1.doors![0].cells.length, 25);
  assert.equal(s.scenes.s1.doors![0].open, true);
  convertScene(s.scenes.s1, 'normal');
  assert.deepEqual(s.scenes.s1.doors, [{ id: 'd1', cells: ['4,3'], open: true, locked: true }]);
  // a fine door 5 cells wide spanning two squares comes back as those two squares
  const t = makeState();
  convertScene(t.scenes.s1, 'fine');
  t.scenes.s1.doors = [{ id: 'd2', cells: ['8,10', '9,10', '10,10', '11,10', '12,10'] }];
  convertScene(t.scenes.s1, 'normal');
  assert.deepEqual(t.scenes.s1.doors![0].cells.sort(), ['1,2', '2,2']);
});

test('doors: big scenes pack walls on the wire but keep doors as they are', () => {
  const s = makeState();
  s.scenes.s1.grid = { ...s.scenes.s1.grid, feet: 1, cols: 100, rows: 100 }; // 10000 cells: packed
  s.scenes.s1.walls = ['0,0', '1,0'];
  s.scenes.s1.doors = [{ id: 'd1', cells: ['2,0', '3,0'], locked: true }];
  const wire = packScene(s.scenes.s1);
  assert.ok(wire.packed?.walls);
  assert.deepEqual(wire.doors, s.scenes.s1.doors);
  assert.deepEqual(unpackScene(JSON.parse(JSON.stringify(wire))).doors, s.scenes.s1.doors);
});

test('doors: saves without doors load as they are; broken doors are dropped', () => {
  const s = migrate(makeState());
  assert.equal(s.scenes.s1.doors, undefined);
  const t = makeState();
  (t.scenes.s1 as { doors?: unknown }).doors = [{ id: 'd1', cells: ['1,1'] }, { id: 'd2' }, null, { id: 'd3', cells: [] }];
  assert.deepEqual(migrate(t).scenes.s1.doors, [{ id: 'd1', cells: ['1,1'] }]);
  const u = makeState();
  (u.scenes.s1 as { doors?: unknown }).doors = [];
  assert.equal(migrate(u).scenes.s1.doors, undefined);
});

test('cell shapes: lines are 4-connected (no gaps for sight), polylines, rectangles and outlines', () => {
  assert.deepEqual(lineCells(0, 0, 3, 0), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  const diag = lineCells(0, 0, 2, 2);
  assert.equal(diag.length, 5, 'a diagonal steps one axis at a time');
  for (let i = 1; i < diag.length; i++) assert.equal(Math.abs(diag[i][0] - diag[i - 1][0]) + Math.abs(diag[i][1] - diag[i - 1][1]), 1);
  assert.deepEqual(shapeCells('2,3', 10, 10), ['2,3']);
  assert.deepEqual((shapeCells('0,0-2,0-2,2', 10, 10) as string[]).sort(), ['0,0', '1,0', '2,0', '2,1', '2,2']);
  assert.equal((shapeCells({ x: 1, y: 1, w: 3, h: 3 }, 10, 10) as string[]).length, 9);
  assert.equal((shapeCells({ x: 1, y: 1, w: 3, h: 3, outline: true }, 10, 10) as string[]).length, 8);
  assert.deepEqual(shapeCells({ x: 8, y: 8, w: 5, h: 1 }, 10, 10), ['8,8', '9,8'], 'clipped to the grid');
  assert.match(shapeCells('a,b', 10, 10) as string, /Can't read/);
  assert.equal((shapesCells(['0,0', '1,1-1,3'], 10, 10) as string[][]).length, 2);
  // a diagonal wall drawn as a line seals sight
  const s = makeState();
  s.scenes.s1.walls = (shapeCells('2,0-7,5', 10, 8) as string[]);
  assert.equal(lineOfSight(s.scenes.s1, 6, 1, 1, 4), false);
});
