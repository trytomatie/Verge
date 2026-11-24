// Scenes as content: map upload checks, sceneAdd/sceneUpdate/sceneRemove, grid fitting, auto-wall
// suggestions and the AI's create_scene tool.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { imageInfo, MAP_MAX_BYTES, slug, storeMap } from '../server/scenes.ts';
import { createTable } from '../server/table.ts';
import { autoWalls, gridFit, gridFromBox } from '../shared/scenes.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const, AI = { role: 'ai' } as const, P1 = { role: 'player', id: 'p1' } as const;

// Smallest headers the sniffer reads (the rest of a real file doesn't matter to it).
function png(w: number, h: number) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}
function jpg(w: number, h: number) {
  // SOI, an APP0 segment (length 16), SOF0 with height/width
  const app0 = Buffer.concat([Buffer.from([0xff, 0xe0, 0, 16]), Buffer.alloc(14)]);
  const sof = Buffer.from([0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}
function webpX(w: number, h: number) {
  const b = Buffer.alloc(40);
  b.write('RIFF', 0, 'latin1');
  b.write('WEBP', 8, 'latin1');
  b.write('VP8X', 12, 'latin1');
  b.writeUIntLE(w - 1, 24, 3);
  b.writeUIntLE(h - 1, 27, 3);
  return b;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'verge-maps-'));

test('imageInfo: PNG, JPEG and WEBP sizes from magic bytes; anything else is refused', () => {
  assert.deepEqual(imageInfo(png(2400, 1800)), { ext: 'png', w: 2400, h: 1800 });
  assert.deepEqual(imageInfo(jpg(1536, 1024)), { ext: 'jpg', w: 1536, h: 1024 });
  assert.deepEqual(imageInfo(webpX(800, 600)), { ext: 'webp', w: 800, h: 600 });
  assert.equal(imageInfo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(imageInfo(Buffer.from('GIF89a....................................')), null);
  assert.equal(imageInfo(png(0, 10)), null);
  assert.equal(imageInfo(png(40000, 10)), null); // absurd sizes too
});

test('storeMap: sanitized random file name, type by content, size limit', () => {
  const dir = tmp();
  const r = storeMap(dir, png(1000, 500), '../../Hobb\'s Cellar!.exe');
  assert.equal(typeof r, 'object');
  const m = r as { url: string; w: number; h: number };
  assert.match(m.url, /^\/c\/maps\/hobb-s-cellar-exe-[0-9a-f]{8}\.png$/);
  assert.equal(m.w, 1000);
  assert.ok(fs.existsSync(path.join(dir, path.basename(m.url))));
  assert.match(String(storeMap(dir, Buffer.from('#!/bin/sh\necho hi'), 'x.png')), /Not a PNG/);
  assert.match(String(storeMap(dir, Buffer.alloc(MAP_MAX_BYTES + 1), 'big')), /25 MB/);
  assert.match(String(storeMap(dir, Buffer.alloc(0), 'empty')), /Empty/);
  assert.equal(fs.readdirSync(dir).length, 1);
  assert.equal(slug('***'), 'map');
});

test('sceneAdd: DM/AI only, grid fitted to the map, fog and walls from the start, undoable', () => {
  const table = createTable(makeState());
  const map = { url: '/c/maps/cellar-1234abcd.png', w: 1536, h: 1024 };
  assert.equal(table.act(P1, { type: 'sceneAdd', name: 'Cellar', map }).ok, false);
  assert.match(table.act(DM, { type: 'sceneAdd', name: '  ', map }).error!, /name/);
  assert.match(table.act(DM, { type: 'sceneAdd', name: 'X', map: { url: 'https://evil.example/x.png', w: 10, h: 10 } }).error!, /uploaded/);
  assert.match(table.act(DM, { type: 'sceneAdd', name: 'X', map: { url: '/c/maps/../../verge.config.json', w: 10, h: 10 } }).error!, /uploaded/);
  assert.match(table.act(DM, { type: 'sceneAdd', name: 'X', map, grid: { size: 2 } }).error!, /size/);
  const r = table.act(AI, { type: 'sceneAdd', name: 'Cellar', map, grid: { size: 70, offsetX: 10, offsetY: 0 }, fog: true, walls: ['0,0', '1,0', '99,99'] });
  assert.ok(r.ok, String(r.error));
  const sc = table.state.scenes[(r.data as any).scene];
  assert.deepEqual(sc.grid, { size: 70, offsetX: 10, offsetY: 0, feet: 5, cols: 21, rows: 14 });
  assert.deepEqual(sc.fog, { revealed: [] });
  assert.deepEqual(sc.walls, ['0,0', '1,0']); // off-grid squares dropped
  assert.equal(table.state.activeScene, 's1');
  // same name: a new id; activate switches to it
  const r2 = table.act(DM, { type: 'sceneAdd', name: 'Cellar', map, activate: true });
  assert.notEqual((r2.data as any).scene, sc.id);
  assert.equal(table.state.activeScene, (r2.data as any).scene);
  table.act(DM, { type: 'undo' });
  table.act(DM, { type: 'undo' });
  assert.equal(Object.keys(table.state.scenes).length, 2);
  assert.equal(table.state.activeScene, 's1');
});

test('sceneAdd: a map overlay (drawn above the tokens) must be an uploaded picture too', () => {
  const table = createTable(makeState());
  const map = { url: '/c/maps/cave-1234abcd.png', w: 800, h: 608 };
  assert.match(table.act(DM, { type: 'sceneAdd', name: 'X', map: { ...map, over: 'https://evil.example/o.png' } }).error!, /uploaded/);
  assert.match(table.act(DM, { type: 'sceneAdd', name: 'X', map: { ...map, over: '/c/maps/../secret.png' } }).error!, /uploaded/);
  const r = table.act(DM, { type: 'sceneAdd', name: 'Cave', map: { ...map, over: '/c/maps/cave-over-1234abcd.png' } });
  assert.ok(r.ok, String(r.error));
  assert.equal(table.state.scenes[(r.data as any).scene].map!.over, '/c/maps/cave-over-1234abcd.png');
  const plain = table.act(DM, { type: 'sceneAdd', name: 'Plain', map });
  assert.ok(!('over' in table.state.scenes[(plain.data as any).scene].map!), 'no overlay: no field');
});

test('sceneUpdate: rename and regrid; walls/fog/tokens are kept inside a smaller grid', () => {
  const table = createTable(makeState());
  const s = table.state;
  s.scenes.s2.tokens.t9 = { id: 't9', name: 'Barrel', x: 9, y: 7, size: 1 };
  s.scenes.s2.walls = ['1,1', '9,7'];
  s.scenes.s2.fog = { revealed: ['0,0', '9,0'] };
  assert.equal(table.act(P1, { type: 'sceneUpdate', id: 's2', name: 'Nope' }).ok, false);
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 's2', name: ' Old  Bakery ', grid: { cols: 6, rows: 5, feet: 10 } }).ok);
  const sc = table.state.scenes.s2;
  assert.equal(sc.name, 'Old Bakery');
  assert.deepEqual(sc.grid, { size: 100, offsetX: 0, offsetY: 0, feet: 10, cols: 6, rows: 5 });
  assert.deepEqual([sc.tokens.t9.x, sc.tokens.t9.y], [5, 4]);
  assert.deepEqual(sc.walls, ['1,1']);
  assert.deepEqual(sc.fog!.revealed, ['0,0']);
  assert.match(table.act(DM, { type: 'sceneUpdate', id: 's2', grid: { offsetX: 100 } }).error!, /offset/);
  assert.match(table.act(DM, { type: 'sceneUpdate', id: 'nope', name: 'x' }).error!, /No such scene/);
  // with a map, a new square size refits cols/rows to the picture
  table.state.scenes.s2.map = { url: '/c/maps/b.png', w: 1200, h: 900 };
  table.act(DM, { type: 'sceneUpdate', id: 's2', grid: { size: 50 } });
  assert.deepEqual([table.state.scenes.s2.grid.cols, table.state.scenes.s2.grid.rows], [24, 18]);
});

test('sceneRemove: never the active scene; its tokens go with it, characters stay; undo brings it back', () => {
  const table = createTable(makeState());
  const chars = Object.keys(table.state.characters).length;
  assert.equal(table.act(P1, { type: 'sceneRemove', id: 's2' }).ok, false);
  assert.match(table.act(DM, { type: 'sceneRemove', id: 's1' }).error!, /Switch/);
  table.state.scenes.s2.tokens.t9 = { id: 't9', name: 'Barrel', x: 1, y: 1, size: 1 };
  assert.ok(table.act(DM, { type: 'sceneRemove', id: 's2' }).ok);
  assert.equal(Object.hasOwn(table.state.scenes, 's2'), false);
  assert.equal(Object.keys(table.state.characters).length, chars);
  table.act(DM, { type: 'undo' });
  assert.ok(table.state.scenes.s2?.tokens.t9);
});

test('gridFit and gridFromBox: squares on the picture, size and offset from a dragged box', () => {
  assert.deepEqual(gridFit(2400, 1800, 120), { cols: 20, rows: 15 });
  assert.deepEqual(gridFit(1000, 1000, 100, 50, 0), { cols: 9, rows: 10 });
  // a 3x3 box from (130,40) to (430,340): squares of 100 px, offset 30/40
  assert.deepEqual(gridFromBox(430, 340, 130, 40, 3), { size: 100, offsetX: 30, offsetY: 40 });
  assert.deepEqual(gridFromBox(10, 10, 80, 80, 1), { size: 70, offsetX: 10, offsetY: 10 });
  assert.equal(gridFromBox(0, 0, 3, 3, 1), null); // too small to be a square
});

test('autoWalls: dark and edge-heavy squares are suggested, plain floor is not', () => {
  const cols = 4, rows = 3, k = 4, W = cols * k;
  const px = new Uint8ClampedArray(W * rows * k * 4);
  const set = (x: number, y: number, v: number) => px.set([v, v, v, 255], (y * W + x) * 4);
  for (let y = 0; y < rows * k; y++)
    for (let x = 0; x < W; x++) {
      const cx = Math.floor(x / k), cy = Math.floor(y / k);
      let v = 180 + ((x * 7 + y * 3) % 9); // floor with a little texture
      if (cx === 0) v = 20; // a dark wall column on the left
      if (cx === 3 && cy === 1) v = (x + y) % 2 ? 250 : 90; // a busy checkerboard square
      set(x, y, v);
    }
  assert.deepEqual(autoWalls(px, cols, rows, k).sort(), ['0,0', '0,1', '0,2', '3,1']);
  // a uniform picture suggests nothing
  assert.deepEqual(autoWalls(new Uint8ClampedArray(W * rows * k * 4).fill(128), cols, rows, k), []);
});

test('MCP create_scene: stores the picture, adds the scene with a grid from cols/rows', async () => {
  const dir = tmp();
  const table = createTable(makeState());
  table.state.settings.aiRole = 'full';
  const mcp = createMcp({ table, hub: createHub(), auth: { checkMcp: t => t === 'tok' }, storeMap: (b, n) => storeMap(dir, b, n) });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (args: Record<string, unknown>) => ((await client.callTool({ name: 'create_scene', arguments: args })) as any).content[0].text as string;
  try {
    const file = path.join(dir, 'in.png');
    fs.writeFileSync(file, png(1536, 1024));
    const out = await call({ name: 'Damp Cellar', image_path: file, cols: 20, rows: 13, fog: true });
    assert.match(out, /"scene":"damp-cellar"/);
    const sc = table.state.scenes['damp-cellar'];
    assert.deepEqual([sc.grid.size, sc.grid.cols, sc.grid.rows], [76, 20, 13]);
    assert.ok(sc.fog && sc.map!.url.startsWith('/c/maps/damp-cellar-'));
    const b64 = await call({ name: 'Yard', image_base64: 'data:image/jpeg;base64,' + jpg(1000, 800).toString('base64'), grid_size: 100 });
    assert.match(b64, /"cols":10,"rows":8/);
    assert.match(await call({ name: 'Bad', image_base64: Buffer.from('hello').toString('base64') }), /Refused: Not a PNG/);
    assert.match(await call({ name: 'None' }), /Refused/);
    // answering the DM's "Ask the AI" request marks it done with the new scene
    table.state.requests = [{ id: 'r-1', kind: 'scene', text: 'a damp cellar', status: 'open', t: 0 }];
    assert.match(await call({ name: 'Cellar', image_path: file, request: 'r-9' }), /Refused: no open request/);
    await call({ name: 'Cellar', image_path: file, request: 'r-1' });
    assert.deepEqual([table.state.requests[0].status, table.state.requests[0].result], ['done', 'cellar']);
    assert.match(await call({ name: 'Cellar again', image_path: file, request: 'r-1' }), /Refused: no open request/);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
});
