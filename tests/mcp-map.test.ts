// The AI's map tools over real MCP: view_map (an image with a coordinate grid and the collision tinted on
// top), suggest_walls (the editor's heuristic on the server), set_walls lines / rectangles, set_doors.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

// the fixture's cellar (10 x 8 squares of 100 px) gets a 1000 x 800 picture: light floor, a dark wall at x = 4
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-map-'));
const file = path.join(dir, 'cellar.png');
const s = makeState();
s.settings.aiRole = 'full';
s.scenes.s1.map = { url: '/c/maps/cellar.png', w: 1000, h: 800 };
const table = createTable(s);
const hub = createHub();
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' }, mapFile: url => (url === '/c/maps/cellar.png' ? file : undefined) });
const server = http.createServer((req, res) => void mcp(req, res));
let client: Client;

async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content as { type: string; text?: string; data?: string; mimeType?: string }[];
}
const text = async (name: string, args: Record<string, unknown> = {}) => (await call(name, args)).map(c => c.text || '').join('\n');
/** The PNG of a view_map answer as raw pixels. */
async function image(args: Record<string, unknown> = {}) {
  const out = await call('view_map', args);
  const img = out.find(c => c.type === 'image')!;
  assert.equal(img.mimeType, 'image/png');
  const { data, info } = await sharp(Buffer.from(img.data!, 'base64')).raw().toBuffer({ resolveWithObject: true });
  const px = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
  return { info, px, caption: out.find(c => c.type === 'text')!.text! };
}

before(async () => {
  const W = 1000, H = 800, raw = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) raw.set(x >= 400 && x < 500 ? [25, 25, 30] : [205, 190, 160], (y * W + x) * 3);
  await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toFile(file);
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('suggest_walls: the heuristic finds the dark wall on the picture and applies it', async () => {
  assert.match(await text('suggest_walls', { apply: false }), /not applied/);
  assert.equal(table.state.scenes.s1.walls, undefined);
  assert.match(await text('suggest_walls'), /Applied \d+ wall cells/);
  const walls = table.state.scenes.s1.walls!;
  for (let y = 0; y < 8; y++) assert.ok(walls.includes(`4,${y}`), `4,${y} is a wall`);
  assert.ok(!walls.includes('1,1'), 'the floor is not');
});

test('set_walls and set_doors: lines, polylines, outlines, erase; doors on the gap', async () => {
  await text('set_walls', { set: ['4,0-4,7'] });
  assert.equal(table.state.scenes.s1.walls!.length, 8);
  await text('set_walls', { add: [{ x: 6, y: 1, w: 3, h: 3, outline: true }, '0,7-2,7-2,5'] });
  const w = new Set(table.state.scenes.s1.walls);
  assert.ok(w.has('6,1') && w.has('8,3') && !w.has('7,2'), 'an outline leaves the room inside free');
  assert.ok(w.has('1,7') && w.has('2,6'), 'a polyline');
  await text('set_walls', { remove: [{ x: 6, y: 1, w: 3, h: 3 }] });
  assert.ok(!table.state.scenes.s1.walls!.includes('6,1'));
  assert.match(await text('set_walls', { add: ['99,99'] }), /not inside the 10x8 grid/);
  const listed = await text('set_doors', { add: ['4,3'] });
  assert.match(listed, /Doors: d\S+ at 4,3 \(1 cell\) closed/);
  assert.match(await text('set_doors', { door: '4,3', open: true, locked: true }), /open locked/);
  assert.match(await text('look_at_table'), /Doors: .* open locked/);
  assert.match(await text('set_doors', { door: 'nope' }), /Refused: No door there/);
  await text('set_doors', { door: '4,3', open: false });
});

test('view_map: a PNG of the expected size with the grid labels and the collision tinted on', async () => {
  const { info, px, caption } = await image();
  // 10 x 8 cells at 48 px (the zoom cap) plus a 14 px left and 18 px top margin for the numbers
  assert.equal(info.width, 14 + 480);
  assert.equal(info.height, 18 + 384);
  assert.match(caption, /10x8 squares of 5 ft\. Showing x 0-9, y 0-7; one cell = 48 px, numbers every 1 cells/);
  assert.match(caption, /Doors: .* closed locked/);
  const at = (x: number, y: number) => px(14 + Math.round((x + 0.5) * 48), 18 + Math.round((y + 0.5) * 48));
  const wall = at(4, 1), door = at(4, 3), floor = at(1, 1);
  assert.ok(wall[0] > wall[1] + 50, `the wall is tinted red: ${wall}`);
  assert.ok(door[0] > 150 && door[1] > 80 && door[2] < 60, `the closed door orange: ${door}`);
  assert.ok(Math.abs(floor[0] - 205) < 12 && Math.abs(floor[2] - 160) < 12, `the floor shows the picture: ${floor}`);
  // the margin holds the numbers: some light pixels over column 0, none over the gap between labels
  const label = Array.from({ length: 10 }, (_, i) => px(14 + 20 + (i % 5), 4 + Math.floor(i / 5) * 4)).some(c => c[0] > 200);
  assert.ok(label, 'column number 0 is drawn in the top margin');
  // a region zooms in: 3 x 2 cells, still at the 48 px cap
  const crop = await image({ region: '3,2-5,3' });
  assert.equal(crop.info.width, 14 + 3 * 48);
  assert.equal(crop.info.height, 18 + 2 * 48);
  assert.match(crop.caption, /Showing x 3-5, y 2-3/);
  // a big region is capped at 1500 px on its long side
  table.act({ role: 'dm' }, { type: 'sceneUpdate', id: 's1', fine: true }); // 50 x 40 cells
  table.act({ role: 'dm' }, { type: 'sceneUpdate', id: 's1', grid: { cols: 400, rows: 300 } });
  const big = await image({ max: 1500 });
  assert.ok(Math.max(big.info.width, big.info.height) <= 1500);
  assert.match(big.caption, /cells of 1 ft/);
  assert.match(await text('view_map', { region: '900,900-950,950' }), /Refused: region is outside/);
});
