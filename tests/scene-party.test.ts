// Playtest 1 scene fixes: "bring the party" on scene switches (entry square, arrival spots) and low
// furniture walls (block movement, give half cover, never block sight), with the suggester splitting the two.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { isBlocked } from '../shared/collision.ts';
import { arrivalSquares, splitFurniture } from '../shared/scenes.ts';
import type { Scene } from '../shared/types.ts';
import { coverOf, lineOfSight, visionFor, visionMatters } from '../shared/vision.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const blank = (cols = 10, rows = 8, o: Partial<Scene> = {}): Scene => ({ id: 'x', name: 'X', grid: { size: 100, offsetX: 0, offsetY: 0, feet: 5, cols, rows }, tokens: {}, ...o });
const rect = (x: number, y: number, w: number, h: number) => Array.from({ length: w * h }, (_, i) => `${x + (i % w)},${y + Math.floor(i / w)}`);

test('splitFurniture: groups at the edge, big or long ones are walls; small islands inside are furniture', () => {
  const border = rect(0, 0, 24, 1); // the top wall
  const table = rect(5, 5, 2, 2); // a table in the room
  const bar = rect(8, 10, 8, 1); // the bar: 8 squares, under half of 24 across
  const inner = rect(3, 14, 1, 12).filter(k => +k.split(',')[1] < 17); // 3 squares, not touching anything
  const longWall = rect(2, 3, 13, 1); // spans more than half the map: a wall
  const { walls, low } = splitFurniture([...border, ...table, ...bar, ...inner, ...longWall], 24, 18);
  assert.deepEqual(new Set(walls), new Set([...border, ...longWall]));
  assert.deepEqual(new Set(low), new Set([...table, ...bar, ...inner]));
  // diagonal neighbours belong to the same group: a table touching the border wall diagonally is part of it
  assert.deepEqual(splitFurniture(['0,0', '1,1', '2,2'], 10, 10).low, []);
  assert.equal(splitFurniture(rect(3, 3, 4, 4), 10, 10).walls.length, 16); // 16 squares: a wall block
});

test('arrivalSquares: entry or middle, around walls and tokens, never behind a wall; big tokens fit', () => {
  // middle of 10x8 is 5,4
  assert.deepEqual(arrivalSquares(blank(), [1]), [{ x: 5, y: 4 }]);
  const four = arrivalSquares(blank(10, 8, { entry: '1,6' }), [1, 1, 1, 1]);
  assert.deepEqual(four[0], { x: 1, y: 6 });
  assert.equal(new Set(four.map(p => `${p.x},${p.y}`)).size, 4);
  assert.ok(four.every(p => Math.max(Math.abs(p.x - 1), Math.abs(p.y - 6)) <= 1)); // a huddle around the entry
  // other tokens and walls are skipped; an entry outside the grid falls back to the middle
  const sc = blank(10, 8, { entry: '40,40', walls: ['5,4'] });
  const got = arrivalSquares(sc, [1, 1], [{ x: 4, y: 4, size: 1 }]);
  assert.ok(got.every(p => !isBlocked(sc, p.x, p.y) && !(p.x === 4 && p.y === 4)));
  // a sealed room around the entry: nobody spills over the wall
  const room = blank(10, 8, { entry: '1,1', walls: [...rect(0, 3, 10, 1), ...rect(3, 0, 1, 3)] });
  const inRoom = arrivalSquares(room, [1, 1, 1, 1, 1, 1]);
  assert.ok(inRoom.every(p => p.x < 3 && p.y < 3));
  // a 2x2 token gets a 2x2 spot clear of the walls
  const big = arrivalSquares(blank(6, 6, { walls: ['3,3'] }), [2])[0];
  assert.ok(!isBlocked(blank(6, 6, { walls: ['3,3'] }), big.x, big.y, 2));
});

test('scene switch brings the party by default: PCs move to the entry, NPCs stay, party:false leaves them', () => {
  const table = createTable(makeState());
  const s = table.state;
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 6 }); // a kobold on the cellar
  s.scenes.s2.entry = '0,0';
  s.scenes.s2.tokens.old = { id: 'old', charId: 'wen', x: 9, y: 7, size: 1 }; // Wen was left here last time
  const r = table.act(DM, { type: 'scene', id: 's2' });
  assert.ok(r.ok);
  assert.equal((r.data as { party: number }).party, 2);
  const pcs = Object.values(s.scenes.s2.tokens);
  assert.deepEqual(pcs.map(t => t.charId).sort(), ['wen', 'zib']); // the stale Wen token is gone
  assert.ok(pcs.some(t => t.x === 0 && t.y === 0));
  assert.ok(pcs.every(t => t.x <= 1 && t.y <= 1));
  assert.equal(Object.values(s.scenes.s1.tokens).length, 1); // only the kobold stayed behind
  // and back without the party
  assert.ok(table.act(DM, { type: 'scene', id: 's1', party: false }).ok);
  assert.equal(s.activeScene, 's1');
  assert.equal(Object.values(s.scenes.s2.tokens).length, 2);
  // undo puts everything back where it was
  table.act(DM, { type: 'undo' });
  table.act(DM, { type: 'undo' });
  assert.equal(table.state.activeScene, 's1');
  assert.equal(Object.keys(table.state.scenes.s1.tokens).length, 3);
});

test('sceneAdd: low furniture, entry, activate brings the party; sceneUpdate sets/clears/clips the entry', () => {
  const table = createTable(makeState());
  const s = table.state;
  const r = table.act(DM, { type: 'sceneAdd', name: 'Tavern', grid: { cols: 12, rows: 10 }, walls: ['0,0'], low: ['5,5', '6,5'], entry: '2,8', activate: true });
  assert.ok(r.ok, String(r.error));
  let sc = s.scenes.tavern;
  assert.deepEqual([sc.walls!.sort(), sc.low!.sort(), sc.entry], [['0,0', '5,5', '6,5'], ['5,5', '6,5'], '2,8']);
  assert.equal(s.activeScene, 'tavern');
  assert.deepEqual(Object.values(sc.tokens).map(t => t.charId).sort(), ['wen', 'zib']);
  assert.ok(Object.values(sc.tokens).some(t => t.x === 2 && t.y === 8));
  assert.match(table.act(DM, { type: 'sceneAdd', name: 'Bad', grid: { cols: 5, rows: 5 }, entry: '9,9' }).error!, /entry/);
  assert.match(table.act(DM, { type: 'sceneUpdate', id: 'tavern', entry: 'nope' }).error!, /entry/);
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 'tavern', entry: '11, 9' }).ok);
  sc = table.state.scenes.tavern; // a refused action restores the state from a copy
  assert.equal(sc.entry, '11,9');
  // a smaller grid drops the entry and low squares that fall off
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 'tavern', grid: { cols: 6, rows: 6 } }).ok);
  assert.deepEqual([sc.entry, sc.low], [undefined, ['5,5']]);
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 'tavern', entry: '1,1' }).ok);
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 'tavern', entry: null }).ok);
  assert.equal(sc.entry, undefined);
});

test('walls action: low marks furniture, a plain add turns it back into a wall, remove drops both', () => {
  const table = createTable(makeState());
  const sc = table.state.scenes.s1;
  table.act(DM, { type: 'walls', add: ['4,4', '5,4'], low: true });
  table.act(DM, { type: 'walls', add: ['0,0'] });
  assert.deepEqual([sc.walls!.sort(), sc.low!.sort()], [['0,0', '4,4', '5,4'], ['4,4', '5,4']]);
  table.act(DM, { type: 'walls', add: ['4,4'] }); // now a real wall
  assert.deepEqual(sc.low, ['5,4']);
  table.act(DM, { type: 'walls', remove: ['5,4'] });
  assert.equal(sc.low, undefined);
  table.act(DM, { type: 'walls', set: ['7,7'], low: true });
  assert.deepEqual([sc.walls, sc.low], [['7,7'], ['7,7']]);
});

test('vision: low furniture blocks movement and gives half cover, but never sight or light', () => {
  const sc = blank(10, 8, { walls: ['4,3', '4,4'], low: ['4,3', '4,4'] });
  assert.ok(isBlocked(sc, 4, 3));
  assert.ok(lineOfSight(sc, 2, 3, 7, 3));
  assert.ok(!visionMatters(sc)); // only furniture in bright light: everyone sees everything
  assert.ok(!lineOfSight({ ...sc, low: undefined }, 2, 3, 7, 3)); // the same squares as walls block
  assert.equal(coverOf(sc, { x: 2, y: 3, size: 1 }, { x: 6, y: 3, size: 1 }), 2);
  assert.equal(coverOf(sc, { x: 2, y: 6, size: 1 }, { x: 6, y: 6, size: 1 }), 0);
  // in the dark, a lantern's light passes over the table and the PC sees past it
  const s = makeState();
  s.scenes.s1 = { ...s.scenes.s1, light: 'dark', walls: ['3,1'], low: ['3,1'], tokens: { tw: { id: 'tw', charId: 'wen', x: 1, y: 1, size: 1 } } };
  s.characters.wen.sheet.inventory = ['Lantern'];
  const vis = visionFor(s, ['wen'])!;
  assert.ok(vis[1 * 10 + 5] > 0);
});

test('MCP: scene bring_party, set_entry, set_walls low, look_at_table shows them', async () => {
  const table = createTable(makeState());
  table.state.settings.aiRole = 'full';
  const mcp = createMcp({ table, hub: createHub(), auth: { checkMcp: t => t === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;
  try {
    assert.match(await call('set_entry', { scene: 'Bakery', entry: '9,0' }), /ok|scene/i);
    assert.equal(table.state.scenes.s2.entry, '9,0');
    assert.match(await call('set_entry', { scene: 'Bakery', entry: '99,0' }), /entry/);
    assert.match(await call('scene', { id: 'Bakery', bring_party: false }), /"party":0/);
    assert.equal(Object.keys(table.state.scenes.s2.tokens).length, 0);
    await call('scene', { id: 'Cellar' });
    assert.match(await call('scene', { id: 'Bakery' }), /"party":2/);
    assert.ok(Object.values(table.state.scenes.s2.tokens).some(t => t.x === 9 && t.y === 0));
    assert.match(await call('set_walls', { add: [{ x: 4, y: 4, w: 2, h: 1 }], low: true }), /"low":2/);
    const look = await call('look_at_table');
    assert.match(look, /2 of them low furniture/);
    assert.match(look, /Entry \(where the party arrives\): 9,0/);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
});
