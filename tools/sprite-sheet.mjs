// Map object sprites (Token.prop) made by ChatGPT from a template: one blockout box of each kind of object
// (tools/blockout.mjs), drawn bigger on flat magenta, which ChatGPT paints in the map's style. Maps are painted empty;
// these sprites are placed on them afterwards.
//
//   node tools/sprite-sheet.mjs template <blockout.png> <blockout.json> <out prefix> [--scale 3] [--only kind,kind]
//     writes <out>.png (the template: 1536 x 1024, magenta) and <out>.json (where each kind sits in it); --only
//     limits it to those kinds (new ones for a map whose other sprites exist already).
//   node tools/sprite-sheet.mjs cut <painted sheet.png> <template.json> <out dir> <name> [--pixel 1]
//     cuts each sprite out of ChatGPT's painted sheet (magenta made transparent, shrunk to its blockout box) and
//     writes <out dir>/<name>-<kind>.png: one square wide, the object standing on the square's bottom edge, ready
//     for placeToken { prop: { url, px } }; and <out dir>/<name>-sprites.json ({ kind: file }).
//   node tools/sprite-sheet.mjs place <blockout.json> <sprites.json>[,<more sprites.json>] <url dir>
//     prints the DM's placeToken lines for every object of the blockout (pipe them into tools/bot.ts --dm).
import fs from 'node:fs';
import sharp from 'sharp';

const argv = process.argv.slice(2);
const [cmd, ...rest] = argv;
const pos = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));
const opt = (k, d) => (rest.includes(`--${k}`) ? Number(rest[rest.indexOf(`--${k}`) + 1]) : d);
const MAGENTA = { r: 255, g: 0, b: 255 };
const W = 1536, H = 1024;

/** The kind of an object, doors told apart by the wall they stand in. */
function kindOf(o, walls) {
  if (o.kind !== 'door') return o.facing ? `${o.kind}-side` : o.kind; // a turned object needs its side picture
  return walls.has(`${o.x - 1},${o.y}`) || walls.has(`${o.x + 1},${o.y}`) ? 'door-ew' : 'door-ns';
}

if (cmd === 'template') {
  const [blockFile, jsonFile, out] = pos;
  const S = opt('scale', 3);
  const { px, objects, walls } = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const wallSet = new Set(walls), seen = new Map();
  const only = rest.includes('--only') ? new Set(rest[rest.indexOf('--only') + 1].split(',')) : null;
  for (const o of objects) if (!seen.has(kindOf(o, wallSet)) && (!only || only.has(kindOf(o, wallSet)))) seen.set(kindOf(o, wallSet), o);
  const kinds = [...seen.keys()], cols = Math.min(kinds.length, kinds.length > 6 ? 4 : 3), rows = Math.ceil(kinds.length / cols);
  const cw = Math.floor(W / cols), ch = Math.floor(H / rows);
  const parts = [], list = [];
  for (let k = 0; k < kinds.length; k++) {
    const o = seen.get(kinds[k]), [bx, by, bw, bh] = o.box;
    const pic = await sharp(blockFile).extract({ left: bx, top: Math.max(0, by), width: bw, height: bh - Math.max(0, -by) }).resize(bw * S, (bh - Math.max(0, -by)) * S, { kernel: 'nearest' }).png().toBuffer();
    const tw = bw * S, th = (bh - Math.max(0, -by)) * S;
    const tx = (k % cols) * cw + Math.round((cw - tw) / 2), ty = Math.floor(k / cols) * ch + Math.round((ch - th) / 2);
    parts.push({ input: pic, left: tx, top: ty });
    // where the box sits in its square (for the placed picture): left and top relative to the square's top-left
    list.push({ kind: kinds[k], box: [bw, bh], rel: [bx - o.x * px, by - o.y * px], tbox: [tx, ty, tw, th] });
  }
  await sharp({ create: { width: W, height: H, channels: 3, background: MAGENTA } }).composite(parts).png().toFile(`${out}.png`);
  fs.writeFileSync(`${out}.json`, JSON.stringify({ px, scale: S, kinds: list }));
  console.log(`template: ${kinds.join(', ')} -> ${out}.png`);
} else if (cmd === 'cut') {
  const [sheetFile, tplFile, outDir, name] = pos;
  const { px, scale, kinds } = JSON.parse(fs.readFileSync(tplFile, 'utf8'));
  const { data } = await sharp(sheetFile).resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const magenta = i => data[i] > 170 && data[i + 2] > 170 && data[i + 1] < 120 && Math.abs(data[i] - data[i + 2]) < 70;
  fs.mkdirSync(outDir, { recursive: true });
  const files = {};
  for (const k of kinds) {
    // the painted sprite: the shape that grows from the middle of its template box (ChatGPT draws past the box:
    // handles, awnings), found on a grid of 4 px blocks so small gaps (legs, posts) still join; neighbours that
    // reach into the search area are not part of it
    const [tx, ty, tw, th] = k.tbox, m = 140, Bk = 4;
    const sx0 = Math.max(0, tx - m), sy0 = Math.max(0, ty - m), sx1 = Math.min(W, tx + tw + m), sy1 = Math.min(H, ty + th + m);
    const gw = Math.ceil((sx1 - sx0) / Bk), gh = Math.ceil((sy1 - sy0) / Bk), on = new Uint8Array(gw * gh);
    for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) if (!magenta((y * W + x) * 3)) on[Math.floor((y - sy0) / Bk) * gw + Math.floor((x - sx0) / Bk)] = 1;
    const cx = Math.floor((tx + tw / 2 - sx0) / Bk), cy = Math.floor((ty + th / 2 - sy0) / Bk);
    let start = -1, best = Infinity;
    for (let i = 0; i < on.length; i++) if (on[i]) { const d = (i % gw - cx) ** 2 + (Math.floor(i / gw) - cy) ** 2; if (d < best) (best = d), (start = i); }
    if (start < 0) { console.log(`${k.kind}: nothing painted`); continue; }
    const part = new Uint8Array(on.length), stack = [start];
    part[start] = 1;
    while (stack.length) {
      const i = stack.pop(), gx = i % gw, gy = Math.floor(i / gw);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = gx + dx, ny = gy + dy, j = ny * gw + nx;
        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && on[j] && !part[j]) (part[j] = 1), stack.push(j);
      }
    }
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    const inPart = (x, y) => part[Math.floor((y - sy0) / Bk) * gw + Math.floor((x - sx0) / Bk)];
    for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) if (inPart(x, y) && !magenta((y * W + x) * 3)) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
    const sw = x1 - x0 + 1, sh = y1 - y0 + 1, rgba = Buffer.alloc(sw * sh * 4);
    for (let y = 0; y < sh; y++)
      for (let x = 0; x < sw; x++) {
        const i = ((y0 + y) * W + x0 + x) * 3, j = (y * sw + x) * 4;
        if (magenta(i) || !inPart(x0 + x, y0 + y)) continue;
        // pull the magenta fringe out of anti-aliased edge pixels
        const r = data[i], g = data[i + 1], b = data[i + 2], spill = Math.max(0, Math.min(r, b) - g - 40);
        rgba[j] = r - spill;
        rgba[j + 1] = g;
        rgba[j + 2] = b - spill;
        rgba[j + 3] = 255;
      }
    // a door is stretched to its blockout box (it fills its wall slot); anything else keeps the shape ChatGPT gave
    // it, shrunk by the template's scale, centred on its square and standing on the box's bottom edge
    const [bw, bh] = k.box, door = k.kind.startsWith('door');
    const ow = door ? bw : Math.max(1, Math.round(sw / scale)), oh = door ? bh : Math.max(1, Math.round(sh / scale));
    // on the map's pixel grid: ChatGPT's art pixels are about --pixel screen pixels on a map, but the sheet is painted
    // --scale times bigger, so a plain shrink leaves the sprite's pixels finer than the map's. Averaged down to one
    // value per art pixel (hard alpha), then blown back up with hard edges.
    const P = opt('pixel', 1), aw = Math.max(1, Math.round(ow / P)), ah = Math.max(1, Math.round(oh / P));
    const { data: lo } = await sharp(rgba, { raw: { width: sw, height: sh, channels: 4 } }).resize(aw, ah, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
    for (let i = 3; i < lo.length; i += 4) lo[i] = lo[i] >= 128 ? 255 : 0;
    const small = await sharp(lo, { raw: { width: aw, height: ah, channels: 4 } }).resize(aw * P, ah * P, { kernel: 'nearest' }).resize(ow, oh, { fit: 'fill', kernel: 'nearest' }).png().toBuffer();
    const bottom = k.rel[1] + bh, left = door ? k.rel[0] : Math.round(k.rel[0] + bw / 2 - ow / 2);
    const pw = Math.max(px, ow + 2 * Math.max(0, -left, left + ow - px)), shift = Math.round((pw - px) / 2);
    const top = Math.min(0, bottom - oh), ph = px - top;
    const file = `${name}-${k.kind}.png`;
    await sharp({ create: { width: pw, height: ph, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: small, left: left + shift, top: bottom - oh - top }])
      .png()
      .toFile(`${outDir}/${file}`);
    files[k.kind] = file;
  }
  fs.writeFileSync(`${outDir}/${name}-sprites.json`, JSON.stringify(files));
  console.log(`sprites: ${Object.keys(files).join(', ')} -> ${outDir}`);
} else if (cmd === 'place') {
  const [jsonFile, spritesFile, urlDir] = pos;
  const { px, objects, walls } = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const files = Object.assign({}, ...spritesFile.split(',').map(f => JSON.parse(fs.readFileSync(f, 'utf8')))), wallSet = new Set(walls);
  for (const o of objects) {
    const kind = kindOf(o, wallSet), file = files[kind];
    if (!file) continue;
    const prop = { url: `${urlDir}/${file}`, px, ...(o.kind === 'door' ? { door: true } : {}) };
    console.log(`placeToken name=${o.kind} x=${o.x} y=${o.y} prop=${JSON.stringify(prop)}`);
  }
} else {
  console.log('usage: node tools/sprite-sheet.mjs template|cut|place ... (see the top of this file)');
  process.exit(1);
}
