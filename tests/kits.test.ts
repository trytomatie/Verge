// Tile kits (server/kits.ts): listing a campaign's kits with versioned picture URLs, and saving an edited mask
// (only a PNG the size of the sheet, only the two layers, only a real kit id); a scene built from a kit keeps the
// kit tile per square, and its walls and overlay are rebuilt from the kit's masks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { kitOverlay, kitWalls, listKits, saveKitMask } from '../server/kits.ts';
import { createTable } from '../server/table.ts';
import type { Scene } from '../shared/types.ts';
import { makeState } from './fixture.ts';

/** A minimal valid PNG of w x h (one transparent RGBA row filter each). */
function png(w: number, h: number) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc((w * 4 + 1) * h);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

test('kits: listed with tiles and versioned URLs; masks saved only at the sheet size', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-kits-'));
  const k = path.join(dir, 'goblin-hideout');
  fs.mkdirSync(k);
  fs.writeFileSync(path.join(k, 'sheet.png'), png(128, 256));
  fs.writeFileSync(path.join(k, 'kit.json'), JSON.stringify({ name: 'Goblin Hideout building kit', tile_size: { width: 32 }, tileset_data: { tiles: [{ bounding_box: { x: 32, y: 64 }, corners: { NW: 'upper', NE: 'upper', SW: 'transition', SE: 'lower' } }] } }));
  fs.mkdirSync(path.join(dir, 'Not A Kit')); // ignored: a bad id, no files
  const [kit, ...rest] = listKits(dir);
  assert.equal(rest.length, 0);
  assert.equal(kit.id, 'goblin-hideout');
  assert.equal(kit.name, 'Goblin Hideout');
  assert.deepEqual([kit.w, kit.h, kit.tile], [128, 256, 32]);
  assert.deepEqual(kit.tiles, [{ x: 32, y: 64, corners: [1, 1, 2, 0] }]);
  assert.match(kit.sheet, /^\/c\/kits\/goblin-hideout\/sheet\.png\?v=\w+$/);
  assert.equal(kit.collision, '', 'no mask yet');

  assert.match(saveKitMask(dir, 'goblin-hideout', 'collision', png(64, 64)) as string, /128x256/);
  assert.equal(saveKitMask(dir, 'goblin-hideout', 'collision', Buffer.from('not a png')), 'Not a PNG picture');
  assert.equal(saveKitMask(dir, 'goblin-hideout', 'sheet', png(128, 256)), 'Unknown layer', 'the sheet itself is not editable');
  assert.equal(saveKitMask(dir, '../goblin-hideout', 'collision', png(128, 256)), 'No such kit');
  assert.equal(saveKitMask(dir, 'nope', 'over', png(128, 256)), 'No such kit');
  const saved = saveKitMask(dir, 'goblin-hideout', 'over', png(128, 256));
  assert.ok(typeof saved !== 'string');
  assert.match(saved.over, /^\/c\/kits\/goblin-hideout\/over\.png\?v=\w+$/);
  assert.ok(fs.existsSync(path.join(k, 'over.png')));
  assert.deepEqual(listKits(path.join(dir, 'missing')), []);
});

test("kits: a kit scene's walls and overlay come from the kit's masks, per kit tile on each square", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-kits-'));
  const k = path.join(dir, 'cave');
  fs.mkdirSync(k);
  // two 10 px tiles side by side: tile 0 brown, tile 1 grey
  const sheet = Buffer.alloc(20 * 10 * 4);
  for (let y = 0; y < 10; y++) for (let x = 0; x < 20; x++) sheet.set(x < 10 ? [120, 80, 40, 255] : [90, 90, 90, 255], (y * 20 + x) * 4);
  await sharp(sheet, { raw: { width: 20, height: 10, channels: 4 } }).png().toFile(path.join(k, 'sheet.png'));
  fs.writeFileSync(path.join(k, 'kit.json'), JSON.stringify({ tile_size: { width: 10 }, tileset_data: { tiles: [0, 10].map(x => ({ bounding_box: { x, y: 0 }, corners: { NW: 'lower', NE: 'lower', SW: 'lower', SE: 'lower' } })) } }));
  // collision: tile 1 fully solid, tile 0 only its top-left 4x4 (= the first 1 ft cell of 2 px is solid, and the next)
  const col = Buffer.alloc(20 * 10 * 4);
  for (let y = 0; y < 10; y++) for (let x = 0; x < 20; x++) if (x >= 10 || (x < 4 && y < 4)) col[(y * 20 + x) * 4 + 3] = 255;
  await sharp(col, { raw: { width: 20, height: 10, channels: 4 } }).png().toFile(path.join(k, 'collision.png'));
  // overlay: only tile 1's top row
  const ov = Buffer.alloc(20 * 10 * 4);
  for (let x = 10; x < 20; x++) ov[x * 4 + 3] = 255;
  await sharp(ov, { raw: { width: 20, height: 10, channels: 4 } }).png().toFile(path.join(k, 'over.png'));

  // a fine scene of 2 x 1 squares (10 x 5 cells): square 0 = tile 1 (solid), square 1 = tile 0
  const sc = { id: 's', name: 'S', grid: { size: 2, offsetX: 0, offsetY: 0, feet: 1, cols: 10, rows: 5 }, tokens: {}, kit: { id: 'cave', tiles: [1, 0] } } as Scene;
  const walls = await kitWalls(dir, sc);
  assert.ok(Array.isArray(walls));
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) assert.ok(walls.includes(`${x},${y}`), `square 0 cell ${x},${y} is solid`);
  assert.deepEqual(walls.filter(w => Number(w.split(',')[0]) >= 5).sort(), ['5,0', '5,1', '6,0', '6,1'], 'square 1: its top-left 4 x 4 px');
  const png2 = await kitOverlay(dir, sc);
  assert.ok(Buffer.isBuffer(png2));
  const o = await sharp(png2).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([o.info.width, o.info.height], [20, 10]);
  assert.deepEqual([...o.data.subarray(0, 4)], [90, 90, 90, 255], "square 0 (tile 1) top row is overlay, in the sheet's colour");
  assert.equal(o.data[(5 * 20 + 2) * 4 + 3], 0, 'below the top row: nothing');
  assert.equal(o.data[(0 * 20 + 12) * 4 + 3], 0, 'square 1 (tile 0): nothing');
  assert.equal(await kitWalls(dir, { ...sc, kit: { id: 'gone', tiles: [0, 0] } }), 'No such kit');
});

test('sceneAdd: a kit scene needs one kit tile per 5 ft square; sceneUpdate sets or clears the overlay', () => {
  const table = createTable(makeState());
  const DM = { role: 'dm' } as const;
  const map = { url: '/c/maps/cave-1234abcd.png', w: 64, h: 32 };
  const grid = { feet: 1, size: 6.4, cols: 10, rows: 5 };
  assert.match(table.act(DM, { type: 'sceneAdd', name: 'X', map, grid, kit: { id: 'cave', tiles: [0] } }).error!, /2 tile numbers/);
  assert.match(table.act(DM, { type: 'sceneAdd', name: 'X', map, grid, kit: { id: '../x', tiles: [0, 1] } }).error!, /kit/);
  const r = table.act(DM, { type: 'sceneAdd', name: 'Cave', map, grid, kit: { id: 'cave', tiles: [3, 7] } });
  assert.ok(r.ok, String(r.error));
  const id = (r.data as any).scene;
  assert.deepEqual(table.state.scenes[id].kit, { id: 'cave', tiles: [3, 7] });
  assert.ok(table.act(DM, { type: 'sceneUpdate', id, over: '/c/maps/cave-over-1.png' }).ok);
  assert.equal(table.state.scenes[id].map!.over, '/c/maps/cave-over-1.png');
  assert.match(table.act(DM, { type: 'sceneUpdate', id, over: 'https://x/y.png' }).error!, /uploaded/);
  assert.ok(table.act(DM, { type: 'sceneUpdate', id, over: null }).ok);
  assert.equal(table.state.scenes[id].map!.over, undefined);
});
