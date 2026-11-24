// Tile kits (server/kits.ts): listing a campaign's kits with versioned picture URLs, and saving an edited mask
// (only a PNG the size of the sheet, only the two layers, only a real kit id).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { listKits, saveKitMask } from '../server/kits.ts';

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
