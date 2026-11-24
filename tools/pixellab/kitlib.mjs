// Tile kits for map.mjs / kit.mjs. A kit is either
//   - imported (kit.mjs): <dir>/sheet.png, kit.json, collision.png, over.png (masks the size of the sheet, edited in
//     Verge's kit editor: a non-transparent pixel is solid / drawn above the tokens), or
//   - a raw PixelLab kit (GET /rooms/{id}/kit.zip unzipped: <name>-tileset15.png/.json): the masks are traced.
// Tracing: the floor (and the shadow at the foot of the rock) is brown; a fill from the tile's floor corners through
// brown stops at the stone rim and the black outline. Overlay = the rest of the rock and floor quarters (rock top,
// rim, outline), never the wall face. Solid = the wall face, the dark rock top inside the rim, and the rim of a tile
// with no floor corner (over a wall face: sight would slip along the strip between rock top and face).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const brown = c => {
  if (c[3] === 0) return false;
  const [r, g, b] = c, mx = Math.max(r, g, b);
  return r >= g && g >= b && mx > 30 && (mx - b) / mx >= 0.3;
};
const dark = c => c[3] === 0 || Math.max(c[0], c[1], c[2]) <= 40;

/** Reads a kit folder: { T, meta, sheet (file), raw ({data, info}), tiles: [{ p (4x4 pattern), bb, solid, over }] }
 *  with solid/over as Uint8Array T*T per tile, from the kit's masks or traced. */
export async function loadKit(dir) {
  let sheet, meta;
  if (fs.existsSync(path.join(dir, 'kit.json'))) {
    meta = JSON.parse(fs.readFileSync(path.join(dir, 'kit.json'), 'utf8'));
    sheet = path.join(dir, 'sheet.png');
  } else {
    const jf = fs.readdirSync(dir).find(f => f.endsWith('-tileset15.json'));
    if (!jf) throw new Error(`no kit.json or *-tileset15.json in ${dir}`);
    meta = JSON.parse(fs.readFileSync(path.join(dir, jf), 'utf8'));
    sheet = path.join(dir, jf.replace('.json', '.png'));
  }
  const T = meta.tile_size.width;
  const raw = await sharp(sheet).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = raw.info.width;
  const px = (x, y) => { const i = (y * W + x) * 4; return raw.data.subarray(i, i + 4); };
  const tiles = meta.tileset_data.tiles.map(t => ({ p: [0, 1, 2, 3].map(r => t.pattern_4x4[`row_${r}`]), bb: t.bounding_box }));
  // a flat set (no wall-face tiles, e.g. mud <-> cobbles): both terrains walkable, nothing over the tokens
  const flat = !tiles.some(t => t.p.flat().includes(2));
  for (const t of tiles) Object.assign(t, flat ? { solid: new Uint8Array(T * T), over: new Uint8Array(T * T) } : trace(t, T, px));
  // masks the kit carries (an imported kit, or a <name>-collision.png next to a raw one) win over the tracing
  const mask = async (file, key) => {
    if (!fs.existsSync(file)) return false;
    const m = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (m.info.width !== W || m.info.height !== raw.info.height) throw new Error(`${file} must be ${W}x${raw.info.height} like the sheet`);
    for (const t of tiles) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) t[key][y * T + x] = m.data[((t.bb.y + y) * W + t.bb.x + x) * 4 + 3] > 0 ? 1 : 0;
    return true;
  };
  const imported = path.basename(sheet) === 'sheet.png';
  await mask(imported ? path.join(dir, 'collision.png') : sheet.replace('-tileset15.png', '-collision.png'), 'solid');
  if (imported) await mask(path.join(dir, 'over.png'), 'over');
  return { T, meta, sheet, raw, tiles, flat };
}

/** One tile's traced masks. */
function trace(t, T, px) {
  const cs = [t.p[1][1], t.p[1][2], t.p[2][1], t.p[2][2]], h = T / 2;
  const quarter = (x, y) => cs[(y < h ? 0 : 2) + (x < h ? 0 : 1)];
  const at = (x, y) => px(t.bb.x + x, t.bb.y + y);
  const floor = new Uint8Array(T * T), over = new Uint8Array(T * T), solid = new Uint8Array(T * T);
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
    if (quarter(x, y) === 2) { if (c[3] > 0) solid[i] = 1; continue; }
    if (!cs.includes(1)) continue;
    if (c[3] > 0) over[i] = 1;
    if (!cs.includes(0)) { solid[i] = 1; continue; }
    // the rock top: dark with dark all round (the thin outline alone is not: it has stones or floor next to it)
    let all = true;
    for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.max(0, Math.min(T - 1, x + dx)), yy = Math.max(0, Math.min(T - 1, y + dy));
      if (!dark(at(xx, yy))) { all = false; break; }
    }
    if (all) solid[i] = 1;
  }
  return { solid, over };
}

/** A mask PNG the size of the sheet from the tiles' masks (key 'solid' or 'over'). */
export async function maskPng(kit, key, rgba) {
  const { T, raw, tiles } = kit, W = raw.info.width, H = raw.info.height;
  const b = Buffer.alloc(W * H * 4);
  for (const t of tiles) for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) if (t[key][y * T + x]) b.set(rgba, ((t.bb.y + y) * W + t.bb.x + x) * 4);
  return sharp(b, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
}
