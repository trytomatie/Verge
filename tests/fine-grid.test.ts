// Fine scenes (shared/grid.ts): 1 ft cells, a medium token covers 5 x 5 cells, distances in straight-line
// feet edge to edge. 5 ft scenes keep the 5e grid rules (the rest of the suite).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Scene } from '../shared/types.ts';
import { boxFeet, cellFeet, convertScene, isFine, nearFt, packDigits, packKeys, packScene, pathFeet, sizeCells, unpackDigits, unpackKeys, unpackScene } from '../shared/grid.ts';
import { findPath, reachable } from '../shared/collision.ts';
import { visionFor } from '../shared/vision.ts';
import { createTable } from '../server/table.ts';
import { gap, inArea } from '../server/rules/core.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** The fixture's cellar as a fine scene (50 x 40 cells): Wen at 5,5 and Zib at 10,5, each 5 x 5 cells. */
function fine(mut?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.players.p1.online = true;
  convertScene(s.scenes.s1, 'fine');
  s.scenes.s1.tokens.tz.x = 40; // Zib out of the way
  s.scenes.s1.tokens.tz.y = 30;
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: n => (q.length ? q.shift()! : Math.ceil(n / 2)) });
  const tok = (id: string) => table.state.scenes.s1.tokens[id];
  return { table, q, tok, st: () => table.state };
}
const kobAt = (t: ReturnType<typeof fine>, x: number, y: number) => t.table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };

test('fine grid helpers: sizes, edge-to-edge feet, straight-line paths, packing', () => {
  const g = { feet: 1 };
  assert.equal(isFine(g), true);
  assert.deepEqual([0.5, 1, 2, 3].map(n => sizeCells(n, g)), [3, 5, 10, 15]);
  assert.deepEqual([0.5, 1, 2].map(n => sizeCells(n, { feet: 5 })), [1, 1, 2]);
  assert.equal(nearFt(g), 5);
  assert.equal(nearFt({ feet: 5 }), 5);
  const a = { x: 0, y: 0, size: 5 };
  assert.equal(boxFeet(a, { x: 5, y: 0, size: 5 }, 1), 5); // touching = 5 ft (the 5 ft squares rule)
  assert.equal(boxFeet(a, { x: 10, y: 0, size: 5 }, 1), 10); // a 5 ft gap
  assert.equal(boxFeet(a, { x: 9, y: 9, size: 5 }, 1), 11); // 4 and 4 diagonally = 5.66, + 5
  assert.equal(boxFeet(a, { x: 2, y: 2, size: 5 }, 1), 0); // overlapping
  assert.equal(boxFeet({ x: 0, y: 0, size: 1 }, { x: 2, y: 0, size: 1 }, 5), 10); // 5 ft squares as before
  assert.equal(pathFeet([[0, 0], [10, 10]], 1), 14);
  assert.equal(pathFeet([[0, 0], [1, 1], [2, 2]], 5), 10);
  assert.equal(cellFeet(3, 4, 1), 5);
  assert.equal(cellFeet(3, 4, 5), 20);
  const keys = ['0,0', '1,0', '5,2', '9,9'];
  assert.deepEqual(unpackKeys(packKeys(keys, 10, 10), 10).sort(), [...keys].sort());
  assert.equal(unpackDigits(packDigits('0001112333')), '0001112333');
  const big: Scene = { id: 'b', name: 'B', grid: { size: 4, offsetX: 0, offsetY: 0, feet: 1, cols: 100, rows: 100 }, tokens: {}, walls: keys, fog: { revealed: ['3,3'] }, vis: '0'.repeat(10000) };
  const wire = packScene(big);
  assert.equal(wire.walls, undefined);
  assert.ok(JSON.stringify(wire).length < 300);
  assert.deepEqual(unpackScene(wire).walls!.sort(), [...keys].sort());
  assert.deepEqual(unpackScene(wire).fog, { revealed: ['3,3'] });
  assert.equal(unpackScene(wire).vis, big.vis);
});

test('fine grid: movement costs straight-line feet, diagonals cost 1.41 ft per cell', () => {
  const t = fine();
  t.q.push(20, 1); // Wen first
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz'] });
  let r = t.table.act(P1, { type: 'move', token: 'tw', x: 5, y: 25 }); // 20 ft down
  assert.ok(r.ok, r.error ?? '');
  assert.equal(t.st().combat!.economy.wen.moved, 20);
  r = t.table.act(P1, { type: 'move', token: 'tw', x: 9, y: 28 }); // 4 and 3 = 5 ft
  assert.ok(r.ok, r.error ?? '');
  assert.equal(t.st().combat!.economy.wen.moved, 25);
  r = t.table.act(P1, { type: 'move', token: 'tw', x: 10, y: 28 }); // speed 25 used up
  assert.equal(r.ok, false);
  // a 20 x 20 diagonal is 28 ft, more than a fresh 25 ft speed
  const u = fine();
  u.q.push(20, 1);
  u.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz'] });
  assert.equal(u.table.act(P1, { type: 'move', token: 'tw', x: 25, y: 25 }).ok, false);
  assert.ok(u.table.act(P1, { type: 'move', token: 'tw', x: 22, y: 22 }).ok); // 17 x 17 = 24 ft
});

test('fine grid: reach and adjacency follow the 5 ft squares rule (touching = 5 ft)', () => {
  const t = fine();
  const near = kobAt(t, 10, 5); // touching
  const far = kobAt(t, 5, 16); // a 6 ft gap below
  const s = t.st();
  assert.equal(t.tok(near.token).size, 5);
  assert.equal(gap(s, t.tok('tw'), t.tok(near.token)), 5);
  assert.equal(gap(s, t.tok('tw'), t.tok(far.token)), 11);
  t.q.push(15, 3);
  const r = t.table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [near.token] });
  assert.ok(r.ok, r.error ?? '');
  assert.deepEqual([t.tok('tw').x, t.tok('tw').y], [5, 5]); // in reach: no walk
  t.q.push(15, 3);
  t.table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [far.token] });
  assert.ok(gap(t.st(), t.tok('tw'), t.tok(far.token)) <= 5); // walked into reach first
  assert.ok(t.tok('tw').y > 5);
});

test('fine grid: ranged range in feet, a 20 ft sphere, the 5 ft "next to you"', () => {
  const t = fine(s => {
    s.scenes.s1.grid.cols = 200;
    s.scenes.s1.grid.rows = 60;
  });
  const k70 = kobAt(t, 80, 5); // 70 ft gap = 75 ft
  const k40 = kobAt(t, 50, 5); // 40 ft gap = 45 ft
  const s = t.st();
  assert.equal(gap(s, t.tok('tw'), t.tok(k70.token)), 75);
  assert.equal(gap(s, t.tok('tw'), t.tok(k40.token)), 45);
  // a 20 ft sphere centred at 60,20: any part of a creature inside counts
  const at: [number, number] = [60, 20];
  const inside = { id: 'a', x: 75, y: 18, size: 5 }; // its left edge 14.5 ft from the centre
  const outside = { id: 'b', x: 82, y: 18, size: 5 }; // 21.5 ft
  assert.equal(inArea(s, 'circle', 20, 'point', t.tok('tw'), at, inside), true);
  assert.equal(inArea(s, 'circle', 20, 'point', t.tok('tw'), at, outside), false);
  // a ranged attack with an enemy within 5 ft (touching) has disadvantage
  t.table.act(DM, { type: 'move', token: k40.token, x: 10, y: 5 });
  t.st().characters.wen.sheet.attacks.push({ name: 'Sling', bonus: 5, damage: '1d4+2 bludgeoning', range: '30/120 ft' });
  t.q.push(15, 15, 3);
  t.table.act(P1, { type: 'use', char: 'wen', action: 'w:1', targets: [k70.token] });
  assert.ok(t.st().log.some(e => /enemy-next|why\.enemy/i.test(JSON.stringify(e))));
});

test('fine grid: leaving a 5 ft reach draws an opportunity attack', () => {
  const t = fine();
  const kob = kobAt(t, 10, 5); // touching
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', kob.token] });
  t.table.act(P1, { type: 'move', token: 'tw', x: 5, y: 8 }); // still within 5 ft
  assert.equal(t.st().combat!.economy[kob.char].reaction, true);
  t.q.push(15, 3);
  const r = t.table.act(P1, { type: 'move', token: 'tw', x: 0, y: 25 });
  assert.ok(r.ok, r.error ?? '');
  assert.equal(t.st().combat!.economy[kob.char].reaction, false);
  assert.ok(t.st().log.some(e => e.key === 'log.oaAttack'));
});

test('fine grid: walls block walking and sight; the fog lifts where the party sees', () => {
  const wall = Array.from({ length: 40 }, (_, y) => `20,${y}`).filter(k => k !== '20,38' && k !== '20,39');
  const t = fine(s => {
    s.scenes.s1.fog = { revealed: [] };
    s.scenes.s1.tokens.tz.x = 5; // both PCs on Wen's side of the wall
  });
  t.table.act(DM, { type: 'walls', set: wall });
  const sc = t.st().scenes.s1;
  assert.equal(findPath(sc, { x: 5, y: 5 }, { x: 25, y: 5 }, 5), null); // a medium token doesn't fit the 2 ft gap
  assert.ok(findPath(sc, { x: 5, y: 5 }, { x: 25, y: 5 }, 1)); // a 1-cell one squeezes through
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 25, y: 5 }).ok, false);
  const open = new Set(t.st().scenes.s1.fog!.revealed);
  assert.ok(open.has('15,5') && open.has('7,30')); // seen
  assert.ok(!open.has('30,5')); // behind the wall
  const vis = visionFor(t.st(), ['wen'])!;
  assert.equal(vis[5 * 50 + 30], 0);
});

test('fine grid: a scene converts between 5 ft squares and 1 ft cells (and back)', () => {
  const s = makeState();
  const sc = s.scenes.s1;
  Object.assign(sc, { walls: ['3,0', '3,1'], low: ['3,1'], fog: { revealed: ['0,0'] }, entry: '4,4' });
  convertScene(sc, 'fine');
  assert.deepEqual([sc.grid.cols, sc.grid.rows, sc.grid.feet, sc.grid.size], [50, 40, 1, 20]);
  assert.deepEqual([sc.tokens.tw.x, sc.tokens.tw.y, sc.tokens.tw.size], [5, 5, 5]);
  assert.equal(sc.walls!.length, 50);
  assert.equal(sc.low!.length, 25);
  assert.equal(sc.fog!.revealed.length, 25);
  assert.equal(sc.entry, '22,22');
  convertScene(sc, 'normal');
  assert.deepEqual([sc.grid.cols, sc.grid.rows, sc.grid.feet, sc.grid.size], [10, 8, 5, 100]);
  assert.deepEqual([sc.tokens.tw.x, sc.tokens.tw.y, sc.tokens.tw.size], [1, 1, 1]);
  assert.deepEqual(sc.walls!.sort(), ['3,0', '3,1']);
  assert.deepEqual(sc.low, ['3,1']);
  assert.deepEqual(sc.fog!.revealed, ['0,0']);
  assert.equal(sc.entry, '4,4');
  // through the action, and bringing the party to a fine scene sizes their tokens for it
  const table = createTable(makeState());
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 's2', fine: true }).ok);
  assert.equal(table.state.scenes.s2.grid.feet, 1);
  table.act(DM, { type: 'scene', id: 's2', party: true });
  assert.equal(table.state.scenes.s2.tokens.tw.size, 5);
  assert.ok(table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 0, y: 0 }).ok);
  assert.equal(Object.values(table.state.scenes.s2.tokens).find(x => x.charId && x.charId !== 'wen' && x.charId !== 'zib')!.size, 5);
});

test('fine grid: a 40 x 30 square map (200 x 150 cells) keeps a move and a monster turn fast', () => {
  const s = makeState();
  const sc = s.scenes.s1;
  sc.grid = { size: 20, offsetX: 0, offsetY: 0, feet: 1, cols: 200, rows: 150 };
  // rooms: a wall every 40 cells with a door, plus pillars
  const walls: string[] = [];
  for (let x = 40; x < 200; x += 40) for (let y = 0; y < 150; y++) if (y < 70 || y > 80) walls.push(`${x},${y}`);
  for (let i = 0; i < 60; i++) for (let k = 0; k < 9; k++) walls.push(`${(i * 37) % 190 + (k % 3)},${(i * 53) % 140 + Math.floor(k / 3)}`);
  sc.walls = [...new Set(walls)];
  sc.light = 'dim';
  sc.fog = { revealed: [] };
  Object.assign(sc.tokens.tw, { x: 10, y: 74, size: 5 });
  Object.assign(sc.tokens.tz, { x: 10, y: 90, size: 5 });
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  s.library.kob.sheet.attacks.push({ name: 'Sling', bonus: 4, damage: '1d4+2 bludgeoning', range: '30/120 ft' });
  const table = createTable(s, { rng: n => Math.ceil(n / 2) });
  const kobs = [0, 1, 2, 3].map(i => (table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 60 + i * 8, y: 72 }).data as { token: string }).token);
  table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', ...kobs] });
  const time = (f: () => unknown) => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  // the far path search (DM drag across the whole map, no feet limit)
  const pathMs = time(() => assert.ok(findPath(table.state.scenes.s1, { x: 10, y: 74 }, { x: 190, y: 140 }, 5)));
  const reachMs = time(() => reachable(table.state.scenes.s1, { x: 10, y: 74 }, 5, 30));
  const moveMs = time(() => table.act(DM, { type: 'move', token: 'tw', x: 30, y: 100 }));
  const turns: number[] = [];
  for (const k of kobs) turns.push(time(() => table.act(DM, { type: 'monsterTurn', token: k })));
  const visMs = time(() => visionFor(table.state, ['zib'])); // not memoised yet (the fog lift computed both PCs together)
  const worst = Math.max(moveMs, ...turns);
  console.log(`fine 200x150: path ${pathMs.toFixed(1)} ms, reach ${reachMs.toFixed(1)} ms, move ${moveMs.toFixed(1)} ms, monster turns ${turns.map(n => n.toFixed(1)).join('/')} ms, vision ${visMs.toFixed(1)} ms`);
  assert.ok(pathMs < 100, `path ${pathMs} ms`);
  assert.ok(worst < 150, `move / turn ${worst} ms`); // target ~50 ms; slack for slow CI machines
});
