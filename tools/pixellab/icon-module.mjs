// Puts a PixelLab icon PNG into the UI art as a module frame (art/ui/modules/P1.js by default), in the same format
// grid-extract.py writes (palette letters + rows), so `python art/ui/export.py` turns it into assets/ui/1x/<id>.png
// with the rest. Adds or replaces that frame; the module's palette grows as needed. Alpha below 128 = transparent.
// usage: node tools/pixellab/icon-module.mjs <icon.png> <icon id> [module.js]
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const [png, id, modArg] = process.argv.slice(2);
if (!png || !/^icon_[a-z0-9_]+$/.test(id || '')) throw new Error('usage: icon-module.mjs <icon.png> <icon_id> [module.js]');
const root = path.resolve(import.meta.dirname, '../..');
const mod = modArg || path.join(root, 'art/ui/modules/P1.js');
const KEYS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split(''); // '.' = empty, '@' is export.py's

let colors = {}, frames = {};
if (fs.existsSync(mod)) {
  const s = fs.readFileSync(mod, 'utf8');
  colors = JSON.parse(/colors: Object\.freeze\((\{.*?\})\)/s.exec(s)[1]);
  for (const m of s.matchAll(/^\s{4}(\w+): (\[.*\]),?$/gm)) frames[m[1]] = JSON.parse(m[2]);
}
const byHex = Object.fromEntries(Object.entries(colors).map(([k, v]) => [v, k]));
const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const hex = (r, g, b) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
const rows = [];
for (let y = 0; y < info.height; y++) {
  let row = '';
  for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * 4;
    if (data[i + 3] < 128) { row += '.'; continue; }
    const h = hex(data[i], data[i + 1], data[i + 2]);
    if (!byHex[h]) {
      const k = KEYS.find(k => !colors[k]);
      if (!k) throw new Error('palette full (62 colours)');
      colors[k] = h;
      byHex[h] = k;
    }
    row += byHex[h];
  }
  rows.push(row);
}
// crop to the pixels (export crops too; this keeps the module small)
const used = (r) => r.replace(/\./g, '').length > 0;
while (rows.length && !used(rows[0])) rows.shift();
while (rows.length && !used(rows.at(-1))) rows.pop();
let l = Math.min(...rows.map(r => r.search(/[^.]/)).filter(i => i >= 0)), r = Math.max(...rows.map(r => r.length - 1 - [...r].reverse().join('').search(/[^.]/)));
frames[id] = rows.map(row => row.slice(l, r + 1));

const body = Object.entries(frames).map(([k, v]) => `    ${k}: ${JSON.stringify(v)},`).join('\n').replace(/,$/, '');
fs.writeFileSync(mod, `/**
 * Icons made with PixelLab (tools/pixellab/icon.mjs), put here by tools/pixellab/icon-module.mjs: palette letters + rows.
 */
export default Object.freeze({
  source: "PixelLab",
  description: "verge icons pixellab",
  colors: Object.freeze(${JSON.stringify(colors)}),
  frames: Object.freeze({
${body}
  })
});
`);
console.log(`${id}: ${frames[id][0].length}x${frames[id].length}, ${Object.keys(colors).length} colours in ${path.relative(root, mod)}`);
