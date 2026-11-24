// Base frames for char.mjs from an existing Verge sprite: its first idle_down / idle_right / idle_up cells, cropped
// to the figure (feet stay at the bottom). Writes <out>/<id>/{south,east,north}.png and a spec.json to fill in
// (subj and actions are left for a human or an agent who looked at the sprite).
//   node tools/pixellab/from-sheet.mjs <id> <out dir> [sprites dir = assets/sprites; e.g. a campaign's sprites/]
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const [id, out, spritesArg] = process.argv.slice(2);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const sdir = spritesArg ? path.resolve(spritesArg) : path.join(root, 'assets/sprites');
const s = JSON.parse(fs.readFileSync(path.join(sdir, 'index.json'), 'utf8')).find(x => x.id === id);
if (!s) throw new Error(`no sprite ${id}`);
const dir = path.resolve(out, id);
fs.mkdirSync(dir, { recursive: true });
for (const [d, a] of [['south', 'idle_down'], ['east', 'idle_right'], ['north', 'idle_up']]) {
  const [x, y] = (s.anims[a] || s.anims.idle_down)[0];
  const cell = await sharp(path.join(sdir, `${id}.png`)).extract({ left: x, top: y, width: s.w, height: s.h }).png().toBuffer();
  // keep the full cell width (centring) but cut empty rows above the head; the feet row stays the last row
  const { data } = await sharp(cell).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let top = 0; outer: for (; top < s.h; top++) for (let i = 0; i < s.w; i++) if (data[(top * s.w + i) * 4 + 3]) break outer;
  let bot = s.h - 1; outer2: for (; bot > top; bot--) for (let i = 0; i < s.w; i++) if (data[(bot * s.w + i) * 4 + 3]) break outer2;
  await sharp(cell).extract({ left: 0, top, width: s.w, height: bot - top + 1 }).png().toFile(path.join(dir, `${d}.png`));
}
const spec = { id, name: s.name, kind: s.kind, subj: '', base: { south: 'south.png', east: 'east.png', north: 'north.png' }, actions: { atk: '', cast: '' } };
const sf = path.join(dir, 'spec.json');
if (!fs.existsSync(sf)) fs.writeFileSync(sf, JSON.stringify(spec, null, 1));
console.log('base frames + spec in', dir);
