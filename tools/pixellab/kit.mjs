// Imports a tile kit into a campaign's kits folder for Verge's kit editor and map.mjs: <kits dir>/<id>/sheet.png,
// kit.json, and the traced masks collision.png and over.png (kitlib.mjs). An existing kit keeps its edited masks
// unless --retrace. The source is either
//   - a PixelLab building kit (GET /v2/rooms/{id}/kit.zip, unzipped folder), or
//   - a generated cliff tileset: the JSON of GET /v2/tilesets/{id} (25 tiles as separate pictures, put together
//     into one sheet here; POST /v2/create-tileset with transition_size 1.0: standard mode 16 px for 1 generation,
//     pro mode 32 px for 15).
//   node tools/pixellab/kit.mjs <raw kit dir | tileset.json> <saves/<campaign>/kits> [id] [--retrace]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { loadKit, maskPng } from './kitlib.mjs';

const args = process.argv.slice(2);
const retrace = args.includes('--retrace');
const [src, kitsDir, idArg] = args.filter(a => a !== '--retrace');

/** A generated tileset (API JSON) as a raw kit folder: the tiles on a sheet at their original places. */
async function tilesetFolder(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const ts = j.tileset || j, T = ts.tile_size.width;
  const tiles = ts.tiles.map(t => ({ ...t, bounding_box: { x: t.original_position.col * T, y: t.original_position.row * T, width: T, height: T } }));
  const cols = Math.max(...tiles.map(t => t.original_position.col)) + 1, rows = Math.max(...tiles.map(t => t.original_position.row)) + 1;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-tileset-'));
  const name = String(j.metadata?.terrain_prompts?.lower || 'tileset').split(',')[0].slice(0, 40) + ' cliffs';
  await sharp({ create: { width: cols * T, height: rows * T, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(tiles.map(t => ({ input: Buffer.from(t.image.base64, 'base64'), left: t.bounding_box.x, top: t.bounding_box.y })))
    .png().toFile(path.join(dir, 'kit-tileset15.png'));
  const meta = { name, tile_size: ts.tile_size, transition_size: j.metadata?.transition_size, tileset_data: { tiles: tiles.map(({ image, ...t }) => t) } };
  fs.writeFileSync(path.join(dir, 'kit-tileset15.json'), JSON.stringify(meta));
  return dir;
}

const kit = await loadKit(src.endsWith('.json') ? await tilesetFolder(src) : src);
const id = (idArg || String(kit.meta.name || path.basename(src)).replace(/ building kit$/i, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const d = path.join(kitsDir, id);
fs.mkdirSync(d, { recursive: true });
fs.copyFileSync(kit.sheet, path.join(d, 'sheet.png'));
fs.writeFileSync(path.join(d, 'kit.json'), JSON.stringify(kit.meta, null, 1) + '\n');
for (const [file, key, rgba] of [['collision.png', 'solid', [255, 60, 60, 255]], ['over.png', 'over', [60, 200, 255, 255]]]) {
  if (fs.existsSync(path.join(d, file)) && !retrace) { console.log('kept', file); continue; }
  fs.writeFileSync(path.join(d, file), await maskPng(kit, key, rgba));
  console.log('traced', file);
}
console.log('kit', id, 'in', d);
