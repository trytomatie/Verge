// A Verge map from a PixelLab room's building kit (GET /rooms/{id}/kit.zip, unzipped: <name>-tileset15.png/.json,
// a cliff Wang set: floor, wall face, rock top) and a text layout.
//   node tools/pixellab/map.mjs <kit dir> <layout.txt> <out prefix> [--double]
// Layout: one character per tile corner, '#' rock, anything else floor (cols+1 x rows+1). --double doubles every
// character both ways (a rough sketch becomes a layout where each wall step is 2 squares: the kit has no tile for
// a face that steps every square). Writes:
//   <out>.png       the map, one tile (32 px) per 5 ft square
//   <out>-over.png  the rock tops and rims only (transparent elsewhere): Scene.map.over, drawn above the tokens, so
//                   a character standing at a rock's edge is partly behind it
//   <out>.json      { grid, walls }: a fine scene (1 ft cells); walls traced from the art: the wall face and the dark
//                   rock top block, the stone rim stays walkable (a character stands on it, half hidden)
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2);
const double = args.includes('--double');
const [dir, layoutFile, out] = args.filter(a => a !== '--double');
const jf = fs.readdirSync(dir).find(f => f.endsWith('-tileset15.json'));
if (!jf) throw new Error(`no *-tileset15.json in ${dir}`);
const meta = JSON.parse(fs.readFileSync(path.join(dir, jf), 'utf8'));
const sheet = path.join(dir, jf.replace('.json', '.png'));
const T = meta.tile_size.width;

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
  return y > 0 && L[y - 1][x] === '#' ? 2 : 0;
};

// tiles: pattern (centre 2x2 = the square's corners, outer ring = around it, 255 = any), picture, overlay picture
const raw = await sharp(sheet).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const px = (x, y) => { const i = (y * raw.info.width + x) * 4; return raw.data.subarray(i, i + 4); };
const tiles = meta.tileset_data.tiles.map(t => ({ p: [0, 1, 2, 3].map(r => t.pattern_4x4[`row_${r}`]), bb: t.bounding_box }));
const centre = t => [t.p[1][1], t.p[1][2], t.p[2][1], t.p[2][2]];
// colours: the floor and the shadow at the foot of the rock are brown (warm and saturated); the rim stones are a
// greyer brown, the outline round them near black, the rock top dark grey or empty (transparent)
const brown = c => {
  if (c[3] === 0) return false;
  const [r, g, b] = c, mx = Math.max(r, g, b);
  return r >= g && g >= b && mx > 30 && (mx - b) / mx >= 0.3;
};
const outline = c => c[3] > 0 && Math.max(c[0], c[1], c[2]) <= 22;
const dark = c => c[3] === 0 || Math.max(c[0], c[1], c[2]) <= 40;
for (const t of tiles) {
  // floor = the brown reached from the square's floor corners (dirt and shadow; the fill stops at the stones and
  // the black outline); overlay = the rest of the rock and floor quarters (rock top, rim, outline), never the
  // wall-face quarters. solid (collision) = the wall face and the dark rock top inside the rim; the rim stones
  // stay walkable, so a character can stand on them half hidden.
  const cs = centre(t), h = T / 2;
  const quarter = (x, y) => cs[(y < h ? 0 : 2) + (x < h ? 0 : 1)];
  const at = (x, y) => px(t.bb.x + x, t.bb.y + y);
  const floor = new Uint8Array(T * T), mask = new Uint8Array(T * T), solid = new Uint8Array(T * T);
  const stack = [];
  [[0, 0], [T - 3, 0], [0, T - 3], [T - 3, T - 3]].forEach(([cx, cy], i) => {
    if (cs[i] === 0) for (let y = cy; y < cy + 3; y++) for (let x = cx; x < cx + 3; x++) stack.push([x, y]);
  });
  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x >= T || y >= T || floor[y * T + x] || quarter(x, y) === 2 || !brown(at(x, y))) continue;
    floor[y * T + x] = 1;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const i = y * T + x, c = at(x, y);
    if (floor[i]) continue;
    if (quarter(x, y) === 2) { if (c[3] > 0) solid[i] = 1; continue; } // the wall face
    if (!cs.includes(1)) continue;
    if (c[3] > 0) mask[i] = 1;
    // a tile with no floor corner (rock over a wall face, an inner corner): its rim blocks too, or sight and
    // movement would slip along the strip between the rock top and the face
    if (!cs.includes(0)) { solid[i] = 1; continue; }
    // the rock top: dark with dark all round (the thin outline alone is not: it has stones or floor next to it)
    let all = true;
    for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.max(0, Math.min(T - 1, x + dx)), yy = Math.max(0, Math.min(T - 1, y + dy));
      if (!dark(at(xx, yy))) { all = false; break; }
    }
    if (all) solid[i] = 1;
  }
  t.solid = solid;
  const img = Buffer.alloc(T * T * 4), ov = Buffer.alloc(T * T * 4);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const c = px(t.bb.x + x, t.bb.y + y), i = (y * T + x) * 4;
    c.copy(img, i);
    if (mask[y * T + x]) c.copy(ov, i);
  }
  t.img = await sharp(img, { raw: { width: T, height: T, channels: 4 } }).png().toBuffer();
  t.ov = mask.some(Boolean) ? await sharp(ov, { raw: { width: T, height: T, channels: 4 } }).png().toBuffer() : null;
}

// the collision per kit tile, editable: <name>-collision.png lies over the kit sheet (same size, same places):
// any non-transparent pixel is solid. Written from the traced masks the first time; once it exists (edit it in
// any pixel editor, e.g. paint red over the sheet in a layer) it is used instead of the tracing.
const colFile = sheet.replace('-tileset15.png', '-collision.png');
if (fs.existsSync(colFile)) {
  const cm = await sharp(colFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (cm.info.width !== raw.info.width || cm.info.height !== raw.info.height) throw new Error(`${colFile} must be ${raw.info.width}x${raw.info.height} like the kit sheet`);
  for (const t of tiles) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) t.solid[y * T + x] = cm.data[((t.bb.y + y) * cm.info.width + t.bb.x + x) * 4 + 3] > 0 ? 1 : 0;
  console.log('collision from', colFile);
} else {
  const cm = Buffer.alloc(raw.info.width * raw.info.height * 4);
  for (const t of tiles) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) if (t.solid[y * T + x]) cm.set([255, 0, 0, 160], ((t.bb.y + y) * raw.info.width + t.bb.x + x) * 4);
  await sharp(cm, { raw: { width: raw.info.width, height: raw.info.height, channels: 4 } }).png().toFile(colFile);
  console.log('wrote', colFile, '(edit it to change the collision; it is used from now on)');
}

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
// collision traced from the art on 1 ft cells (5 per square): a cell is a wall when half its pixels are solid
const PW = cols * T, PH = rows * T, solid = new Uint8Array(PW * PH);
for (const [t, x, y] of placed) for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) if (t.solid[j * T + i]) solid[(y * T + j) * PW + x * T + i] = 1;
const F = 5, cell = T / F;
for (let cy = 0; cy < rows * F; cy++) for (let cx = 0; cx < cols * F; cx++) {
  let n = 0, s = 0;
  for (let y = Math.floor(cy * cell); y < Math.floor((cy + 1) * cell); y++) for (let x = Math.floor(cx * cell); x < Math.floor((cx + 1) * cell); x++) n++, (s += solid[y * PW + x]);
  if (s * 2 >= n) walls.push(`${cx},${cy}`);
}
await sharp({ create: { ...blank, background: '#000' } }).composite(base).png().toFile(`${out}.png`);
await sharp({ create: blank }).composite(over).png().toFile(`${out}-over.png`);
// grid for sceneAdd: a fine scene (feet 1), `size` px per 1 ft cell
fs.writeFileSync(`${out}.json`, JSON.stringify({ grid: { feet: 1, size: cell, cols: cols * F, rows: rows * F }, walls }) + '\n');
console.log('wrote', `${out}.png`, `${out}-over.png`, `${out}.json`, `${cols}x${rows} squares, ${walls.length} wall cells (1 ft)`, miss.size ? `NO TILE at ${[...miss].join(' ')} (make wall steps 2 squares, or use --double)` : '');
