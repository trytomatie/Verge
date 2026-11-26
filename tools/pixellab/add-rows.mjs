// Add animation rows to an existing Verge sprite sheet without repacking it: for a sprite made another way (or an older
// sheet) that gets a new animation from char.mjs (e.g. a spec with "only": ["sit"]). The new frames go into the
// sheet's own cell size, standing on the cell's ground line and centred like pack.mjs does; facing right is mirrored
// for left; `sit` keeps only its last frame (a still). Rows of those animations already on the sheet are replaced.
//   node tools/pixellab/add-rows.mjs <work dir> <id> <sprites dir> <anim> [anim...]
//   (frames from <work>/<id>/anims/<anim>_<south|east|north>/fNN.png; sheet <sprites dir>/<id>.png + index.json)
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const [work, id, sdir, ...names] = process.argv.slice(2);
if (!names.length) throw new Error('usage: add-rows.mjs <work dir> <id> <sprites dir> <anim> [anim...]');
const DIRS = { south: 'down', north: 'up', east: 'right' };
const STILL = ['sit'];
const FPS = { sit: 1 };
const idxFile = path.join(sdir, 'index.json');
const index = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
const list = Array.isArray(index) ? index : index.sprites;
const e = list.find(s => s.id === id);
if (!e) throw new Error(`${id} is not in ${idxFile}`);
const sheetFile = path.join(sdir, `${id}.png`);
const { w: W, h: H } = e;

// the sheet without the rows being replaced (rows are whole cells high; drop those whose anim is one of ours)
const drop = new Set(Object.keys(e.anims).filter(k => names.includes(k.split('_')[0])));
const keepRows = [...new Set(Object.entries(e.anims).filter(([k]) => !drop.has(k)).flatMap(([, cells]) => cells.map(c => c[1])))].sort((a, b) => a - b);
const meta = await sharp(sheetFile).metadata();
const cols = Math.round(meta.width / W);
const parts = [], anims = {};
for (const [k, cells] of Object.entries(e.anims)) if (!drop.has(k)) anims[k] = cells.map(([x, y]) => [x, keepRows.indexOf(y) * H]);
for (const [i, y] of keepRows.entries()) parts.push({ input: await sharp(sheetFile).extract({ left: 0, top: y, width: meta.width, height: H }).png().toBuffer(), left: 0, top: i * H });

/** A frame in a W x H cell: its lowest opaque row on the cell's bottom, the frame's canvas centred. */
async function cell(file, mirror) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let ground = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3]) ground = Math.max(ground, y);
  const out = Buffer.alloc(W * H * 4);
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4;
      if (!data[i + 3]) continue;
      let X = Math.round(x - info.width / 2 + W / 2), Y = y - ground + H - 1;
      if (mirror) X = W - 1 - X;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      data.copy(out, (Y * W + X) * 4, i, i + 4);
    }
  return sharp(out, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
}

let row = keepRows.length, maxCols = cols;
for (const n of names)
  for (const [d, v] of [['south', 'down'], ['north', 'up'], ['east', 'right'], ['east', 'left']]) {
    const dir = path.join(work, id, 'anims', `${n}_${d}`);
    if (!fs.existsSync(dir)) continue;
    let frames = fs.readdirSync(dir).filter(f => /^f\d+\.png$/.test(f)).sort();
    if (STILL.includes(n)) frames = frames.slice(-1);
    const key = `${n}_${v}`;
    anims[key] = [];
    for (const [ci, f] of frames.entries()) {
      parts.push({ input: await cell(path.join(dir, f), v === 'left'), left: ci * W, top: row * H });
      anims[key].push([ci * W, row * H]);
    }
    maxCols = Math.max(maxCols, frames.length);
    row++;
    void DIRS;
  }
const buf = await sharp({ create: { width: maxCols * W, height: row * H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(parts).png().toBuffer();
fs.writeFileSync(sheetFile, buf);
e.anims = anims;
e.fps = { ...(e.fps || {}), ...Object.fromEntries(names.filter(n => FPS[n]).map(n => [n, FPS[n]])) };
fs.writeFileSync(idxFile, JSON.stringify(index, null, 1));
console.log(`${id}: rows ${names.join(', ')} added (${row} rows, ${maxCols} columns)`);
