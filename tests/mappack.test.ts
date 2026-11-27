// Map paint packs (server/mappack.ts): the AI's layout becomes an empty blockout, a style sample and the ChatGPT
// prompt; the DM's painting comes back fitted to the blockout's frame with a wall overlay, and the scene is built
// with the layout's walls, doors and catalog objects on a scene that isn't active (play goes on meanwhile).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { buildPackScene, listPacks, makePack, packFile, packPrompt, removePack } from '../server/mappack.ts';
import { createTable } from '../server/table.ts';
import type { CatalogObject } from '../shared/objects.ts';
import { makeState } from './fixture.ts';

// a small hall: stone walls, a door in the south wall, a table, a crate and a turned bench
const LAYOUT = ['########', '#......#', '#.t..c.#', '#..E...#', '###D####', ',,,,,,,,'].join('\n');
const CATALOG: CatalogObject[] = [
  { id: 'table', name: 'Table', kind: 'table', file: 'table.png', px: 64, block: 'low', movable: true },
  { id: 'crate-keep', name: 'Crate', kind: 'crate', set: 'keep', file: 'crate.png', px: 64, block: 'low', container: true },
  { id: 'crate-town', name: 'Town crate', kind: 'crate', set: 'town', file: 'crate2.png', px: 64 },
  { id: 'door', name: 'Door', kind: 'door-ew', file: 'door.png', px: 64, block: 'full', door: true },
];
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vpack-'));

test('paint pack: the empty blockout, its mask and data, a style crop, a one-paragraph prompt', async () => {
  const dir = tmp();
  const style = await sharp({ create: { width: 1536, height: 1024, channels: 3, background: '#3a6a2a' } }).png().toBuffer();
  const m = await makePack(dir, { name: 'Wei Hall', layout: LAYOUT, look: 'dark lacquered wood, paper lanterns', sets: ['town'], style }, 1000);
  assert.equal(typeof m, 'object');
  if (typeof m === 'string') return;
  assert.match(m.id, /^wei-hall-[0-9a-f]{6}$/);
  assert.deepEqual([m.cols, m.rows, m.px, m.style, m.status], [8, 6, 64, true, 'paint']);
  const shot = await sharp(packFile(dir, m.id, 'blockout.png')!).metadata();
  assert.deepEqual([shot.width, shot.height], [512, 384]);
  const crop = await sharp(packFile(dir, m.id, 'style.png')!).metadata();
  assert.deepEqual([crop.width, crop.height], [512, 512], 'a crop, never the whole map');
  const prompt = fs.readFileSync(packFile(dir, m.id, 'prompt.txt')!, 'utf8');
  assert.doesNotMatch(prompt, /\n/, 'one paragraph: a line break sends it early in ChatGPT');
  assert.match(prompt, /512x384, on a 64 px grid: light grey blocks .* = stone walls/);
  assert.match(prompt, /green = grass/);
  assert.match(prompt, /The place: dark lacquered wood, paper lanterns\./);
  assert.match(prompt, /Image 2 is only a small style sample/);
  assert.match(prompt, /stay empty: no furniture, doors/);
  assert.doesNotMatch(prompt, /water|furnace/, 'only the colours this layout uses');
  assert.equal(packFile(dir, m.id, 'mask.png'), undefined, 'only the files the DM copies are served');
  assert.equal(packFile(dir, '../x', 'prompt.txt'), undefined);
  assert.deepEqual(listPacks(dir).map(p => p.id), [m.id]);
  assert.match(String(await makePack(dir, { name: 'x', layout: '##\n##' })), /4 to 60 squares/);
  assert.match(packPrompt('....', { cols: 4, rows: 1, px: 64, style: false }), /16-bit RPG style/);
});

test('paint pack: the painting back builds the scene (fitted, overlay, walls, doors, catalog objects), not activated', async () => {
  const dir = tmp(), mapsDir = path.join(dir, 'maps');
  const m = await makePack(dir, { name: 'Wei Hall', layout: LAYOUT, sets: ['keep'] });
  if (typeof m === 'string') throw new Error(m);
  const table = createTable(makeState(), { rng: () => 0.5 });
  const active = table.state.activeScene;
  // ChatGPT sends another size back: it is fitted onto the blockout's frame
  const painting = await sharp({ create: { width: 1000, height: 750, channels: 3, background: '#808080' } }).jpeg().toBuffer();
  const stored: string[] = [];
  const r = await buildPackScene(dir, m.id, painting, {
    store: (bytes, name) => {
      fs.mkdirSync(mapsDir, { recursive: true });
      const f = `${name.replace(/\W+/g, '-')}.png`;
      fs.writeFileSync(path.join(mapsDir, f), bytes);
      stored.push(f);
      return { url: `/c/maps/${f}`, w: 512, h: 384 };
    },
    act: a => table.act({ role: 'dm' }, a as Parameters<typeof table.act>[1]),
    catalog: CATALOG,
  });
  if (typeof r === 'string') throw new Error(r);
  assert.equal(table.state.activeScene, active, 'not activated');
  const sc = table.state.scenes[r.scene];
  assert.equal(sc.name, 'Wei Hall');
  assert.deepEqual([sc.grid.cols, sc.grid.rows, sc.grid.size], [8, 6, 64]);
  assert.ok(sc.map?.over, 'the wall overlay');
  assert.ok(sc.walls?.includes('0,0') && sc.walls.includes('7,4') && !sc.walls.includes('1,1'));
  assert.equal(sc.doors?.length, 1);
  const map = await sharp(path.join(mapsDir, stored[0])).metadata(), over = await sharp(path.join(mapsDir, stored[1])).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([map.width, map.height], [512, 384], 'fitted to the blockout');
  assert.equal(over.info.channels, 4);
  assert.equal(over.data[(32 * 512 + 32) * 4 + 3], 255, 'a wall pixel is kept');
  assert.equal(over.data[(150 * 512 + 200) * 4 + 3], 0, 'the floor is see-through');
  const props = Object.values(sc.tokens).filter(t => t.prop);
  assert.deepEqual(props.map(t => [t.prop!.obj, t.x, t.y]).sort(), [['crate-keep', 5, 2], ['door', 3, 4], ['table', 2, 2]].sort(), 'the keep crate (first set), the door in its wall line');
  assert.deepEqual(r.missing, ['bench (3,3)'], 'no catalog bench here');
  assert.ok(props.find(t => t.prop!.obj === 'crate-keep')!.loot, 'a container holds loot');
  assert.equal(listPacks(dir)[0].status, 'done');
  assert.equal(listPacks(dir)[0].scene, r.scene);
  assert.match(String(await buildPackScene(dir, m.id, Buffer.from('not a picture'), { store: () => 'x', act: () => ({ ok: true }), catalog: [] })), /Not a picture/);
  assert.ok(removePack(dir, m.id));
  assert.deepEqual(listPacks(dir), []);
});

test('placeToken: only map objects go on a scene that is not active', () => {
  const table = createTable(makeState(), { rng: () => 0.5 });
  const s = table.act({ role: 'dm' }, { type: 'sceneAdd', name: 'Other' }).data as { scene: string };
  const prop = { url: '/assets/objects/crate.png', px: 64 };
  assert.equal(table.act({ role: 'dm' }, { type: 'placeToken', scene: s.scene, x: 1, y: 1, prop }).ok, true);
  assert.equal(Object.values(table.state.scenes[s.scene].tokens).length, 1);
  assert.match(table.act({ role: 'dm' }, { type: 'placeToken', scene: s.scene, x: 1, y: 1, libraryId: 'kob' }).error!, /Only map objects/);
  assert.match(table.act({ role: 'dm' }, { type: 'placeToken', scene: 'nope', x: 1, y: 1, prop }).error!, /No such scene/);
});

test('map_blockout (MCP): the AI makes a pack from rows, with the active scene map as the style sample', async () => {
  const { createMcp } = await import('../server/mcp.ts');
  const { createHub } = await import('../server/events.ts');
  const http = await import('node:http');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const dir = tmp(), mapPng = path.join(dir, 'map.png');
  await sharp({ create: { width: 800, height: 600, channels: 3, background: '#556644' } }).png().toFile(mapPng);
  const table = createTable(makeState(), { rng: () => 0.5 });
  table.act({ role: 'dm' }, { type: 'settings', patch: { aiRole: 'full' } });
  table.act({ role: 'dm' }, { type: 'sceneUpdate', id: table.state.activeScene, name: 'Cellar' });
  table.state.scenes[table.state.activeScene].map = { url: '/c/maps/map.png', w: 800, h: 600 };
  const mcp = createMcp({ table, hub: createHub(), auth: { checkMcp: x => x === 'tok' }, mapFile: u => (u === '/c/maps/map.png' ? mapPng : undefined), packDir: () => path.join(dir, 'packs') });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (args: Record<string, unknown>) => ((await c.callTool({ name: 'map_blockout', arguments: args })) as { content: { text: string }[] }).content.map(x => x.text).join('\n');
  try {
    const out = await call({ name: 'Orchard', layout: LAYOUT.split('\n'), look: 'orus trees at night' });
    assert.match(out, /^Paint pack orchard-[0-9a-f]{6} ready: 8x6 squares, 4 objects, style from Cellar\./);
    const [p] = listPacks(path.join(dir, 'packs'));
    assert.equal(p.style, true);
    assert.match(await call({ name: 'x', layout: 'ab' }), /^Refused: The layout needs 4 to 60/);
  } finally {
    await c.close();
    server.closeAllConnections();
    server.close();
  }
});
