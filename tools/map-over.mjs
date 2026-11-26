// Overlay for a painted map (Scene.map.over): the wall tops a character can stand behind, cut from the map's own
// pixels so they line up exactly. The stage draws it in square-wide pieces sorted with the tokens (client/src/map/
// overlay.ts), so a token behind a wall is covered and one in front of it is not.
//
//   node tools/map-over.mjs mask <map.png> <mask.png> [--min 140] [--sat 45] [--close 4] [--blob 900] [--holes 1500]
//                                [--erase x,y,w,h ...] [--face 44]
//       a first guess at the whole walls: light, grey pixels (stone wall tops), gaps closed, small blobs dropped,
//       small holes filled, --erase rectangles blanked (stairs, furniture that slipped in), then each top grown
//       down by the wall face's height in px (--face; 0 = tops only). White = overlay. Check it (and fix it in any
//       paint program, white/black) before cutting.
//   node tools/map-over.mjs gpt <map.png> <gpt-mask.png> <mask.png>
//       a ChatGPT mask (the map redrawn: walls magenta, the rest black) lined up with the map: ChatGPT changes the
//       size and shifts things a little, so the scale and shift that best fit the map's wall tops are searched.
//   node tools/map-over.mjs align <blockout.png> <painting.png> <out.png> [--search]
//       a painting ChatGPT made over a blockout (tools/blockout.mjs), put on the blockout's frame so the blockout's
//       exact mask fits it: resized onto the blockout's frame; --search also tries scale and shift (a painting that drifted).
//   node tools/map-over.mjs snap <map.png> <mask.png> <out.png> [--reach 10] [--inward] [--erase x,y,w,h ...]
//       (--inward: edges only move into the mask, for a blockout mask whose walls ChatGPT painted a bit thinner)
//       moves the top and side edges of the mask to the strongest light/dark change in the map within --reach px
//       (the wall's outline), so the overlay hugs the painted walls instead of ChatGPT's looser shapes. Bottom edges
//       stay: ChatGPT gets them right, and the brick lines inside a wall face would pull them up.
//   node tools/map-over.mjs cut <map.png> <mask.png> <over.png>
//       the map's pixels where the mask is white, transparent elsewhere.
//   node tools/map-over.mjs walls <mask.png> --size <px> [--ox 0] [--oy 0] [--cols N] [--rows N] [--min 0.25]
//       the blocked squares (Scene.walls, "x,y") for that grid: squares at least --min covered by the mask.
//       Doors left out of the mask stay open. Prints a JSON list (set it with the DM's walls action).
//   node tools/map-over.mjs props <painting.png> <blockout.json> <out dir> <name>
//       map objects (Token.prop): each object of the blockout (tools/blockout.mjs) cut from a painting of the full
//       blockout, one square wide with its bottom on the square's bottom edge, transparent outside the object's box.
//       Writes <out dir>/<name>-<kind>-<x>-<y>.png and <out dir>/<name>-props.json ([{ file, kind, x, y, px, door }]).
import fs from 'node:fs';
import sharp from 'sharp';

const [cmd, ...rest] = process.argv.slice(2);
const flags = {};
const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) (flags[rest[i].slice(2)] ??= []).push(rest[++i]);
  else pos.push(rest[i]);
}
const num = (k, d) => (flags[k] ? Number(flags[k][0]) : d);

async function rgb(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

/** Grows (grow = true) or shrinks the white area of a 0/1 mask by r pixels (square brush, two passes). */
function morph(m, w, h, r, grow) {
  const tmp = new Uint8Array(m.length), out = new Uint8Array(m.length);
  const pass = (src, dst, dx, dy) => {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = grow ? 0 : 1;
        for (let k = -r; k <= r; k++) {
          const xx = x + k * dx, yy = y + k * dy;
          const s = xx < 0 || yy < 0 || xx >= w || yy >= h ? (grow ? 0 : 1) : src[yy * w + xx];
          if (grow ? s : !s) { v = grow ? 1 : 0; break; }
        }
        dst[y * w + x] = v;
      }
  };
  pass(m, tmp, 1, 0);
  pass(tmp, out, 0, 1);
  return out;
}

/** morph, along rows only. */
function hmorph(m, w, h, r, grow) {
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = grow ? 0 : 1;
      for (let k = -r; k <= r; k++) {
        const xx = x + k, s = xx < 0 || xx >= w ? (grow ? 0 : 1) : m[y * w + xx];
        if (grow ? s : !s) { v = grow ? 1 : 0; break; }
      }
      out[y * w + x] = v;
    }
  return out;
}

/** Drops blobs of value v smaller than min pixels (4-connected): v = 1 drops specks, v = 0 fills holes. */
function dropSmall(m, w, h, min, v = 1) {
  const seen = new Uint8Array(m.length), stack = [];
  for (let i = 0; i < m.length; i++) {
    if (m[i] !== v || seen[i]) continue;
    const blob = [];
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop();
      blob.push(j);
      const x = j % w;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w])
        if (k >= 0 && k < m.length && m[k] === v && !seen[k]) (seen[k] = 1), stack.push(k);
    }
    if (blob.length < min) for (const j of blob) m[j] = 1 - v;
  }
  return m;
}

/** Blanks the --erase x,y,w,h rectangles of a mask (furniture or stairs taken for walls). */
function erase(m, w, h) {
  for (const e of flags.erase || []) {
    const [x0, y0, ew, eh] = e.split(',').map(Number);
    for (let y = Math.max(0, y0); y < Math.min(h, y0 + eh); y++) for (let x = Math.max(0, x0); x < Math.min(w, x0 + ew); x++) m[y * w + x] = 0;
  }
}

async function writeMask(m, w, h, file) {
  const px = Buffer.alloc(w * h);
  for (let i = 0; i < m.length; i++) px[i] = m[i] ? 255 : 0;
  await sharp(px, { raw: { width: w, height: h, channels: 1 } }).png().toFile(file);
}

if (cmd === 'mask') {
  const [mapFile, maskFile] = pos;
  const { data, w, h } = await rgb(mapFile);
  const min = num('min', 140), sat = num('sat', 45), r = num('close', 4);
  let m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const R = data[i * 3], G = data[i * 3 + 1], B = data[i * 3 + 2];
    const lum = 0.3 * R + 0.59 * G + 0.11 * B;
    m[i] = lum >= min && Math.max(R, G, B) - Math.min(R, G, B) <= sat ? 1 : 0;
  }
  m = morph(morph(m, w, h, r, true), w, h, r, false); // close the mortar lines between blocks  m = dropSmall(m, w, h, num('blob', 900));
  m = dropSmall(m, w, h, num('holes', 1500), 0); // darker blocks inside a wall top
  erase(m, w, h);
  // the wall face: below every top's lower edge, down to the floor (a painted wall is seen from the front)
  // grown only from solid tops (an opened copy): hairlines and light specks would leave drips
  // and bridged sideways, so the darker blocks between light ones get their face too
  const face = num('face', 44);
  let seed = morph(morph(m, w, h, 5, false), w, h, 5, true);
  seed = hmorph(hmorph(seed, w, h, 14, true), w, h, 14, false);
  for (let x = 0; x < w; x++)
    for (let y = h - 2; y >= 0; y--)
      if (seed[y * w + x] && !seed[(y + 1) * w + x]) for (let k = 1; k <= face && y + k < h && !seed[(y + k) * w + x]; k++) m[(y + k) * w + x] = 2;
  for (let i = 0; i < m.length; i++) m[i] = m[i] || seed[i] ? 1 : 0;
  m = dropSmall(m, w, h, 300); // light specks on the floor
  await writeMask(m, w, h, maskFile);
  console.log(`mask ${w}x${h} -> ${maskFile}`);
} else if (cmd === 'gpt') {
  // a ChatGPT mask (walls magenta, the rest black, redrawn from the map): never pixel-exact, so it is lined up
  // with the map first: the shift and scale where its walls best cover the map's light wall tops
  const [mapFile, gptFile, maskFile] = pos;
  const { data, w, h } = await rgb(mapFile);
  const g = await rgb(gptFile);
  const D = 4, sw = Math.floor(w / D), sh = Math.floor(h / D); // search on a quarter-size grid
  const ref = new Uint8Array(sw * sh); // the map's light, grey pixels (wall tops), quarter size
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const i = (y * D * w + x * D) * 3, R = data[i], G = data[i + 1], B = data[i + 2];
      ref[y * sw + x] = 0.3 * R + 0.59 * G + 0.11 * B >= 140 && Math.max(R, G, B) - Math.min(R, G, B) <= 45 ? 1 : 0;
    }
  const mag = new Uint8Array(g.w * g.h);
  for (let i = 0; i < mag.length; i++) mag[i] = g.data[i * 3] > 150 && g.data[i * 3 + 2] > 150 && g.data[i * 3 + 1] < 110 ? 1 : 0;
  // score: wall-top pixels landing on magenta minus those landing on black (map px -> gpt px: x * sx + tx)
  const score = (sx, sy, tx, ty) => {
    let s = 0;
    for (let y = 0; y < sh; y++) {
      const gy = Math.round(y * D * sy + ty);
      if (gy < 0 || gy >= g.h) continue;
      for (let x = 0; x < sw; x++) {
        if (!ref[y * sw + x]) continue;
        const gx = Math.round(x * D * sx + tx);
        if (gx >= 0 && gx < g.w) s += mag[gy * g.w + gx] ? 1 : -1;
      }
    }
    return s;
  };
  let best = { sx: g.w / w, sy: g.h / h, tx: 0, ty: 0 };
  best.s = score(best.sx, best.sy, 0, 0);
  for (const [ds, dt] of [[0.04, 24], [0.012, 8], [0.004, 3], [0.0015, 1]]) {
    const c = { ...best };
    for (let a = -3; a <= 3; a++)
      for (let b = -3; b <= 3; b++) {
        const sx = c.sx + a * ds / 3, sy = c.sy + b * ds / 3;
        for (let u = -3; u <= 3; u++)
          for (let v = -3; v <= 3; v++) {
            const tx = c.tx + u * dt, ty = c.ty + v * dt, s = score(sx, sy, tx, ty);
            if (s > best.s) best = { sx, sy, tx, ty, s };
          }
      }
  }
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const gx = Math.round(x * best.sx + best.tx), gy = Math.round(y * best.sy + best.ty);
      m[y * w + x] = gx >= 0 && gy >= 0 && gx < g.w && gy < g.h ? mag[gy * g.w + gx] : 0;
    }
  await writeMask(m, w, h, maskFile);
  const tops = ref.reduce((a, b) => a + b, 0);
  console.log(`gpt ${g.w}x${g.h} -> map ${w}x${h}: scale ${best.sx.toFixed(4)} x ${best.sy.toFixed(4)}, shift ${best.tx}, ${best.ty} px; wall tops on magenta ${(((best.s + tops) / 2 / tops) * 100).toFixed(1)}% -> ${maskFile}`);
} else if (cmd === 'align') {
  // a painting made over a blockout (tools/blockout.mjs), resampled onto the blockout's frame: the scale and
  // shift where the painting's edges best meet the blockout's, so the blockout's exact mask fits the painting
  const [refFile, imgFile, outFile] = pos;
  const edges = async file => {
    const { data, w, h } = await rgb(file);
    const l = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) l[i] = 0.3 * data[i * 3] + 0.59 * data[i * 3 + 1] + 0.11 * data[i * 3 + 2];
    const g = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) g[y * w + x] = Math.abs(l[y * w + x + 1] - l[y * w + x - 1]) + Math.abs(l[(y + 1) * w + x] - l[(y - 1) * w + x]);
    const sorted = Float32Array.from(g).sort(), cut = sorted[Math.floor(sorted.length * 0.88)]; // the strongest 12%
    const e = Uint8Array.from(g, v => (v > cut && v > 20 ? 1 : 0));
    return { e, w, h, data };
  };
  const ref = await edges(refFile), img = await edges(imgFile);
  const tol = morph(img.e, img.w, img.h, 2, true); // a near miss still counts
  const D = 3, pts = [];
  for (let y = 0; y < ref.h; y += D) for (let x = 0; x < ref.w; x += D) if (ref.e[y * ref.w + x]) pts.push(x, y);
  const score = (sx, sy, tx, ty) => {
    let s = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const gx = Math.round(pts[i] * sx + tx), gy = Math.round(pts[i + 1] * sy + ty);
      if (gx >= 0 && gy >= 0 && gx < img.w && gy < img.h && tol[gy * img.w + gx]) s++;
    }
    return s;
  };
  let best = { sx: img.w / ref.w, sy: img.h / ref.h, tx: 0, ty: 0 };
  best.s = score(best.sx, best.sy, 0, 0);
  // ChatGPT keeps the frame when the blockout has its own size (1536 x 1024): searching then only lets floor
  // tiles pull the picture off, so it runs only for another size or with --search
  // a plain resize onto the blockout's frame fits best (ChatGPT keeps the layout and only changes the picture's
  // size); the scale-and-shift search is for a painting that drifted, and only runs with --search
  const search = process.argv.includes('--search');
  for (const [ds, dt] of search ? [[0.06, 30], [0.02, 10], [0.006, 3], [0.002, 1]] : []) {
    const c = { ...best };
    for (let a = -3; a <= 3; a++)
      for (let b = -3; b <= 3; b++)
        for (let u = -3; u <= 3; u++)
          for (let v = -3; v <= 3; v++) {
            const sx = c.sx + (a * ds) / 3, sy = c.sy + (b * ds) / 3, tx = c.tx + u * dt, ty = c.ty + v * dt, s = score(sx, sy, tx, ty);
            if (s > best.s) best = { sx, sy, tx, ty, s };
          }
  }
  const out = Buffer.alloc(ref.w * ref.h * 3);
  for (let y = 0; y < ref.h; y++)
    for (let x = 0; x < ref.w; x++) {
      const gx = Math.min(img.w - 1, Math.max(0, Math.round(x * best.sx + best.tx))), gy = Math.min(img.h - 1, Math.max(0, Math.round(y * best.sy + best.ty)));
      for (let k = 0; k < 3; k++) out[(y * ref.w + x) * 3 + k] = img.data[(gy * img.w + gx) * 3 + k];
    }
  await sharp(out, { raw: { width: ref.w, height: ref.h, channels: 3 } }).png().toFile(outFile);
  console.log(`align ${img.w}x${img.h} -> ${ref.w}x${ref.h}: scale ${best.sx.toFixed(4)} x ${best.sy.toFixed(4)}, shift ${best.tx}, ${best.ty} px; blockout edges matched ${((best.s / (pts.length / 2)) * 100).toFixed(1)}% -> ${outFile}`);
} else if (cmd === 'snap') {
  const [mapFile, maskFile, outFile] = pos;
  const { data, w, h } = await rgb(mapFile);
  const R = num('reach', 10), inward = process.argv.includes('--inward');
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = 0.3 * data[i * 3] + 0.59 * data[i * 3 + 1] + 0.11 * data[i * 3 + 2];
  let m = Uint8Array.from(await sharp(maskFile).resize(w, h, { kernel: 'nearest' }).extractChannel(0).raw().toBuffer(), v => (v >= 128 ? 1 : 0));
  erase(m, w, h);
  // one pass along columns (top and bottom edges), one along rows (left and right edges)
  const pass = (n, len, at, ends) => {
    const out = new Uint8Array(m.length);
    const L = i => lum[at(i[0], i[1])];
    // the change between pixel t-1 and t along the line, averaged over 3 px each side
    const edge = (k, t) => {
      if (t < 3 || t > len - 3) return 0;
      let a = 0, b = 0;
      for (let d = 1; d <= 3; d++) (a += L([k, t - d])), (b += L([k, t + d - 1]));
      return Math.abs(a - b) / 3;
    };
    // dir: +1 for a run's start, -1 for its end; --inward only lets an edge move into the run (shrink)
    const best = (k, t0, lo, hi, dir) => {
      let bt = t0, bv = -1;
      const from = inward && dir < 0 ? t0 - R : inward ? t0 : t0 - R, to = inward && dir < 0 ? t0 : t0 + R;
      for (let t = Math.max(lo, from); t <= Math.min(hi, to); t++) {
        const v = edge(k, t) - (inward ? 0.3 : 0.8) * Math.abs(t - t0); // the nearest strong edge wins over a far one
        if (v > bv) (bv = v), (bt = t);
      }
      return bt;
    };
    const picks = []; // per line: [old start, new start, old end, new end] for each run
    for (let k = 0; k < n; k++) {
      const runs = [];
      for (let t = 0; t < len; ) {
        if (!m[at(k, t)]) { t++; continue; }
        const a = t;
        while (t < len && m[at(k, t)]) t++;
        runs.push([a, t]);
      }
      for (let r = 0; r < runs.length; r++) {
        const [a, b] = runs[r];
        const lo = r ? runs[r - 1][1] + 1 : 0, hi = r < runs.length - 1 ? runs[r + 1][0] - 1 : len;
        const na = a > 0 ? best(k, a, lo, b - 1, 1) : a, nb = ends && b < len ? best(k, b, na + 1, hi, -1) : b;
        (picks[k] ??= []).push([a, na, b, nb]);
      }
    }
    // a line's pick is the median of its neighbours' (same edge within 3 px), so one noisy line doesn't spike
    const near = (k, i, t) => (picks[k] || []).find(p => Math.abs(p[i] - t) <= 3);
    const med = v => v.sort((p, q) => p - q)[v.length >> 1];
    for (let k = 0; k < n; k++)
      for (const [a, , b] of picks[k] || []) {
        const da = [], db = [];
        for (let j = k - 3; j <= k + 3; j++) {
          const p = near(j, 0, a), q = near(j, 2, b);
          if (p) da.push(p[1] - p[0]);
          if (q) db.push(q[3] - q[2]);
        }
        const na = a + med(da), nb = Math.max(na + 1, b + med(db));
        for (let t = Math.max(0, na); t < Math.min(len, nb); t++) out[at(k, t)] = 1;
      }
    m = out;
  };
  pass(w, h, (x, y) => y * w + x, false); // columns: top edges only
  pass(h, w, (y, x) => y * w + x, true); // rows: left and right edges
  m = morph(morph(m, w, h, 1, false), w, h, 1, true); // one-pixel spikes from a single column's pick
  await writeMask(m, w, h, outFile);
  console.log(`snapped -> ${outFile}`);
} else if (cmd === 'walls') {
  const [maskFile] = pos;
  const img = sharp(maskFile);
  const { width: w, height: h } = await img.metadata();
  const mk = await img.extractChannel(0).raw().toBuffer();
  const size = num('size', 0), ox = num('ox', 0), oy = num('oy', 0), min = num('min', 0.25);
  if (!size) throw new Error('--size <px per square> is needed');
  const cols = num('cols', Math.floor((w - ox) / size)), rows = num('rows', Math.floor((h - oy) / size));
  const walls = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let on = 0, all = 0;
      for (let y = Math.round(oy + r * size); y < Math.round(oy + (r + 1) * size); y++)
        for (let x = Math.round(ox + c * size); x < Math.round(ox + (c + 1) * size); x++)
          if (x >= 0 && y >= 0 && x < w && y < h) (all++, mk[y * w + x] >= 128 && on++);
      if (all && on / all >= min) walls.push(`${c},${r}`);
    }
  console.log(JSON.stringify(walls));
} else if (cmd === 'clear') {
  // the map under the objects: the painting with each object's box replaced, furniture by the same place in a
  // second picture of the room without furniture (--fill: ChatGPT's edit of the painting, same frame), a door by
  // the floor of the square next to it (south, or east/west for a door in a north-south wall): an open doorway
  const [paintFile, jsonFile, outFile] = pos;
  const { data, w, h } = await rgb(paintFile);
  const fill = flags.fill ? await rgb(flags.fill[0]) : null;
  const { px, objects, walls } = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const wall = new Set(walls), out = Buffer.from(data);
  for (const o of objects) {
    const [bx, by, bw, bh] = o.box, door = o.kind === 'door';
    // where a door takes its floor from: the square south of it in an east-west wall; in a north-south wall
    // (walls above and below) the square east of it, or west when east is wall
    // (towards the middle of the map, so an outer doorway takes the corridor's floor, not the grass outside); the
    // source starts past the whole slot, or it would copy the bottom of the painted door
    const E = 6; // painted objects reach a little past their blockout box
    let dx = 0, dy = 0;
    if (door && (wall.has(`${o.x},${o.y - 1}`) || wall.has(`${o.x},${o.y + 1}`)) && !wall.has(`${o.x - 1},${o.y}`)) dx = (o.x * px < w / 2 ? 1 : -1) * (bw + 2 * E + 2);
    else if (door) dy = bh + 2 * E + 2;
    const src = door || !fill ? data : fill.data;
    const x0 = Math.max(0, bx - E), x1 = Math.min(w, bx + bw + E), y0 = Math.max(0, by - E), y1 = Math.min(h, by + bh + E);
    // the patch's colour matched to the floor around it (a 4 px ring outside, in the painting and in the source)
    const ring = (buf, ox, oy) => {
      const s = [0, 0, 0];
      let n = 0;
      for (let y = y0 - 4; y < y1 + 4; y++)
        for (let x = x0 - 4; x < x1 + 4; x++) {
          if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
          const sx = x + ox, sy = y + oy;
          if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
          const i = (sy * w + sx) * 3;
          (s[0] += buf[i]), (s[1] += buf[i + 1]), (s[2] += buf[i + 2]), n++;
        }
      return s.map(v => v / Math.max(1, n));
    };
    const want = ring(data, 0, 0), have = ring(src, dx, dy), shift = want.map((v, k) => v - have[k]);
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const sx = x + dx, sy = y + dy;
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
        const i = (y * w + x) * 3, j = (sy * w + sx) * 3;
        for (let k = 0; k < 3; k++) out[i + k] = Math.max(0, Math.min(255, Math.round(src[j + k] + shift[k])));
      }
  }
  await sharp(out, { raw: { width: w, height: h, channels: 3 } }).png().toFile(outFile);
  console.log(`cleared ${objects.length} objects -> ${outFile}`);
} else if (cmd === 'props') {
  const [paintFile, jsonFile, outDir, name] = pos;
  const { data, w, h } = await rgb(paintFile);
  const { px, objects } = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  fs.mkdirSync(outDir, { recursive: true });
  const list = [];
  for (const o of objects) {
    const left = o.x * px, top = Math.min(o.box[1], o.y * px), bottom = (o.y + 1) * px, ph = bottom - top;
    const pic = Buffer.alloc(px * ph * 4);
    for (let y = 0; y < ph; y++)
      for (let x = 0; x < px; x++) {
        const mx = left + x, my = top + y;
        const inBox = mx >= o.box[0] && mx < o.box[0] + o.box[2] && my >= o.box[1] && my < o.box[1] + o.box[3];
        if (!inBox || mx < 0 || my < 0 || mx >= w || my >= h) continue;
        const i = (my * w + mx) * 3, j = (y * px + x) * 4;
        pic[j] = data[i];
        pic[j + 1] = data[i + 1];
        pic[j + 2] = data[i + 2];
        pic[j + 3] = 255;
      }
    const file = `${name}-${o.kind}-${o.x}-${o.y}.png`;
    await sharp(pic, { raw: { width: px, height: ph, channels: 4 } }).png().toFile(`${outDir}/${file}`);
    list.push({ file, kind: o.kind, x: o.x, y: o.y, px, ...(o.kind === 'door' ? { door: true } : {}) });
  }
  fs.writeFileSync(`${outDir}/${name}-props.json`, JSON.stringify(list));
  console.log(`${list.length} objects -> ${outDir}/${name}-props.json`);
} else if (cmd === 'cut') {
  const [mapFile, maskFile, outFile] = pos;
  const { data, w, h } = await rgb(mapFile);
  const mk = await sharp(maskFile).resize(w, h, { kernel: 'nearest' }).greyscale().raw().toBuffer();
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (mk[i] < 128) continue;
    out[i * 4] = data[i * 3];
    out[i * 4 + 1] = data[i * 3 + 1];
    out[i * 4 + 2] = data[i * 3 + 2];
    out[i * 4 + 3] = 255;
  }
  await sharp(out, { raw: { width: w, height: h, channels: 4 } }).png().toFile(outFile);
  console.log(`overlay ${w}x${h} -> ${outFile}`);
} else {
  console.log('usage: node tools/map-over.mjs mask|gpt|snap|cut|walls ... (see the top of this file)');
  process.exit(1);
}
