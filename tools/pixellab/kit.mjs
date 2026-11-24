// Imports a PixelLab building kit (GET /v2/rooms/{id}/kit.zip, unzipped) into a campaign's kits folder for Verge's
// kit editor and map.mjs: <kits dir>/<id>/sheet.png, kit.json, and the traced masks collision.png and over.png
// (kitlib.mjs). An existing kit keeps its edited masks unless --retrace.
//   node tools/pixellab/kit.mjs <raw kit dir> <saves/<campaign>/kits> [id] [--retrace]
import fs from 'node:fs';
import path from 'node:path';
import { loadKit, maskPng } from './kitlib.mjs';

const args = process.argv.slice(2);
const retrace = args.includes('--retrace');
const [src, kitsDir, idArg] = args.filter(a => a !== '--retrace');
const kit = await loadKit(src);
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
