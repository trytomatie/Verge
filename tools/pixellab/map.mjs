// A Verge map from a tile kit (kitlib.mjs: an imported kit, saves/<campaign>/kits/<id>/, with the masks edited in
// Verge's kit editor, or a raw PixelLab kit folder) and a text layout.
//   node tools/pixellab/map.mjs <kit dir> <layout.txt> <out prefix> [--double] [--scale N]
// Layout: one character per tile corner, '#' rock, anything else floor (cols+1 x rows+1). --double doubles every
// character both ways (a rough sketch becomes a layout where each wall step is 2 squares: the kit has no tile for
// a face that steps every square). Writes:
//   <out>.png       the map, one tile (32 px) per 5 ft square
//   <out>-over.png  the kit's overlay pixels (rock tops and rims; transparent elsewhere): Scene.map.over, drawn
//                   above the tokens, so a character standing at a rock's edge is partly behind it
//   <out>.json      { grid, walls, kit }: a fine scene (1 ft cells); a cell is a wall when half its pixels are solid
//                   in the kit's collision; kit (imported kits only): its id and the kit tile on each square, so
//                   saving the kit in Verge's kit editor rebuilds the scene (pass it to sceneAdd)
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { loadKit } from './kitlib.mjs';

const args = process.argv.slice(2);
const double = args.includes('--double');
// --scale N: the pictures N times bigger, nearest neighbour (a 16 px kit at 2 = 32 px per square like a room kit)
const si = args.indexOf('--scale'), SCALE = si >= 0 ? Math.max(1, Math.round(Number(args[si + 1]) || 1)) : 1;
const [dir, layoutFile, out] = args.filter((a, i) => a !== '--double' && (si < 0 || (i !== si && i !== si + 1)));
const kit = await loadKit(dir);
const { T, raw, tiles, flat } = kit;

let L = fs.readFileSync(layoutFile, 'utf8').replace(/\r/g, '').split('\n').filter(l => l.trim());
const W0 = Math.max(...L.map(l => l.length));
L = L.map(l => l.padEnd(W0, '#'));
if (double) L = L.flatMap(l => { const r = [...l].map(c => c + c).join(''); return [r, r]; });
const R = L.length, C = L[0].length;
// per corner: 0 floor, 1 rock, 2 wall face (floor with rock directly above: the face sits in the square below
// the boundary)
const at = (x, y) => {
  x = Math.max(0, Math.min(C - 1, x)); y = Math.max(0, Math.min(R - 1, y));
  if (L[y][x] === '#') return 1;
  return !flat && y > 0 && L[y - 1][x] === '#' ? 2 : 0; // a flat kit (no wall faces): just the two terrains
};
const centre = t => [t.p[1][1], t.p[1][2], t.p[2][1], t.p[2][2]];

// each tile's picture and overlay picture
const W = raw.info.width;
for (const t of tiles) {
  const img = Buffer.alloc(T * T * 4), ov = Buffer.alloc(T * T * 4);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const s = ((t.bb.y + y) * W + t.bb.x + x) * 4, i = (y * T + x) * 4;
    raw.data.copy(img, i, s, s + 4);
    if (t.over[y * T + x]) raw.data.copy(ov, i, s, s + 4);
  }
  t.img = await sharp(img, { raw: { width: T, height: T, channels: 4 } }).png().toBuffer();
  t.ov = t.over.some(Boolean) ? await sharp(ov, { raw: { width: T, height: T, channels: 4 } }).png().toBuffer() : null;
}

// a tile per square by its 4x4 pattern (centre 2x2 = the square's corners, outer ring = around it, 255 = any)
const base = [], over = [], walls = [], placed = [], miss = new Set();
for (let y = 0; y < R - 1; y++) for (let x = 0; x < C - 1; x++) {
  const want = [0, 1, 2, 3].map(r => [0, 1, 2, 3].map(c => at(x - 1 + c, y - 1 + r)));
  let best = null, bs = -Infinity;
  for (const t of tiles) {
    let s = 0, ok = true;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
      const p = t.p[r][c], inner = (r === 1 || r === 2) && (c === 1 || c === 2);
      if (p === 255) continue;
      if (p === want[r][c]) s += inner ? 10 : 1; else if (inner) ok = false; else s -= 1;
    }
    if (ok && s > bs) { bs = s; best = t; }
  }
  if (!best) { miss.add(`${x},${y}`); best = tiles.find(t => centre(t).every(c => c === 0)); }
  base.push({ input: best.img, left: x * T, top: y * T });
  if (best.ov) over.push({ input: best.ov, left: x * T, top: y * T });
  placed.push([best, x, y]);
}
const cols = C - 1, rows = R - 1, blank = { width: cols * T, height: rows * T, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } };
// collision on 1 ft cells (5 per square): a cell is a wall when half its pixels are solid
const PW = cols * T, PH = rows * T, solid = new Uint8Array(PW * PH);
for (const [t, x, y] of placed) for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) if (t.solid[j * T + i]) solid[(y * T + j) * PW + x * T + i] = 1;
const F = 5, cell = T / F;
for (let cy = 0; cy < rows * F; cy++) for (let cx = 0; cx < cols * F; cx++) {
  let n = 0, s = 0;
  for (let y = Math.floor(cy * cell); y < Math.floor((cy + 1) * cell); y++) for (let x = Math.floor(cx * cell); x < Math.floor((cx + 1) * cell); x++) n++, (s += solid[y * PW + x]);
  if (s * 2 >= n) walls.push(`${cx},${cy}`);
}
const big = async (img, file) => {
  const b = await img.png().toBuffer();
  await (SCALE > 1 ? sharp(b).resize(cols * T * SCALE, rows * T * SCALE, { kernel: 'nearest' }) : sharp(b)).png().toFile(file);
};
await big(sharp({ create: { ...blank, background: '#000' } }).composite(base), `${out}.png`);
await big(sharp({ create: blank }).composite(over), `${out}-over.png`);
// grid for sceneAdd: a fine scene (feet 1), `size` px per 1 ft cell
const kitRef = fs.existsSync(path.join(dir, 'kit.json')) ? { id: path.basename(path.resolve(dir)), tiles: placed.map(([t]) => tiles.indexOf(t)) } : undefined;
fs.writeFileSync(`${out}.json`, JSON.stringify({ grid: { feet: 1, size: cell * SCALE, cols: cols * F, rows: rows * F }, walls, ...(kitRef ? { kit: kitRef } : {}) }) + '\n');
console.log('wrote', `${out}.png`, `${out}-over.png`, `${out}.json`, `${cols}x${rows} squares, ${walls.length} wall cells (1 ft)`, miss.size ? `NO TILE at ${[...miss].join(' ')} (make wall steps 2 squares, or use --double)` : '');
