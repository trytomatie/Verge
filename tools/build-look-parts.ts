// Placeholder parts art for built looks (shared/look.ts): draws every piece from simple shapes with shading
// and a 1 px outline in the piece's own darkest shade, packs them into assets/looks/parts.png and writes
// assets/looks/parts.json (piece key -> rect + anchor). Skin, hair and eyes use the key ramps (first option),
// so the bake can swap them. Real art can replace the PNG later: keep the key colours and the anchors.
//   node tools/build-look-parts.ts
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { EYES, FIXED, HAIR, LOOK_SLOTS, pieceKey, SKIN, type Facing, type PartsIndex } from '../shared/look.ts';

type Mat = keyof typeof FIXED | 'skin' | 'hair' | 'eyes';
type Px = { m: Mat; s: number } | null;
const RAMP = (m: Mat) => (m === 'skin' ? Object.values(SKIN)[0] : m === 'hair' ? Object.values(HAIR)[0] : m === 'eyes' ? Object.values(EYES)[0] : FIXED[m]);

/** A drawing surface in piece coordinates (origin = the anchor), grown as needed. */
class Piece {
  px = new Map<string, NonNullable<Px>>();
  set(x: number, y: number, m: Mat, s: number) { this.px.set(`${x},${y}`, { m, s }); }
  get(x: number, y: number) { return this.px.get(`${x},${y}`) || null; }
  del(x: number, y: number) { this.px.delete(`${x},${y}`); }
  /** Fill where inside(x, y), shaded by shade(x, y) (1 dark .. 4 highlight). */
  fill(x0: number, y0: number, x1: number, y1: number, inside: (x: number, y: number) => boolean, m: Mat, shade: (x: number, y: number) => number) {
    for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) if (inside(x, y)) this.set(x, y, m, shade(x, y));
  }
  /** Outline: every empty pixel next to a filled one gets the darkest shade of that neighbour. */
  outline() {
    const add: [number, number, Mat][] = [];
    for (const k of this.px.keys()) {
      const [x, y] = k.split(',').map(Number);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!this.get(x + dx, y + dy)) add.push([x + dx, y + dy, this.get(x, y)!.m]);
    }
    for (const [x, y, m] of add) if (!this.get(x, y)) this.set(x, y, m, 0);
    return this;
  }
}

/** Shade of a round shape lit from the top left: (nx, ny) in -1..1 across it. */
const roundShade = (nx: number, ny: number, shine = false) => {
  if (shine && Math.hypot(nx + 0.4, ny + 0.55) < 0.22) return 4;
  const v = -(nx * 0.55 + ny * 0.85);
  return v > 0.4 ? 3 : v > -0.45 ? 2 : 1;
};
const ell = (cx: number, cy: number, rx: number, ry: number) => (x: number, y: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const ellShade = (cx: number, cy: number, rx: number, ry: number, shine = false) => (x: number, y: number) => roundShade((x - cx) / rx, (y - cy) / ry, shine);
/** Cloth: lighter on the left, darker on the right. */
const sideShade = (x0: number, x1: number) => (x: number) => { const t = (x - x0) / Math.max(1, x1 - x0); return t < 0.3 ? 3 : t > 0.72 ? 1 : 2; };

// head geometry, in head coordinates (origin = the neck, bottom middle)
const HC = { x: 0, y: -12.5, rx: 13, ry: 12 };

function head(f: Facing) {
  const p = new Piece();
  p.fill(-14, -26, 14, 0, ell(HC.x, HC.y, HC.rx, HC.ry), 'skin', ellShade(HC.x, HC.y, HC.rx, HC.ry));
  if (f === 'down') {
    for (const ex of [-6, 4]) {
      p.set(ex, -14, 'eyes', 1); p.set(ex + 1, -14, 'eyes', 1);
      p.set(ex, -13, 'eyes', 2); p.set(ex + 1, -13, 'white', 3);
      p.set(ex, -12, 'eyes', 2); p.set(ex + 1, -12, 'eyes', 3);
    }
    p.set(-1, -8, 'mouth', 2); p.set(0, -8, 'mouth', 2);
  } else if (f === 'right') {
    p.set(7, -14, 'eyes', 1); p.set(8, -14, 'eyes', 1);
    p.set(7, -13, 'white', 3); p.set(8, -13, 'eyes', 2);
    p.set(7, -12, 'eyes', 3); p.set(8, -12, 'eyes', 2);
    p.set(10, -8, 'mouth', 2);
    for (let y = -15; y <= -11; y++) p.set(-1, y, 'skin', 1); // ear
    p.set(0, -13, 'skin', 1);
  }
  return p.outline();
}

/** Hair, front layer (over the face) or back layer (behind the head; the long cut only). */
function hair(style: string, f: Facing, layer: 'front' | 'back') {
  const p = new Piece();
  const { x: cx, y: cy, rx, ry } = HC;
  const cap = ell(cx, cy, rx + 1.5, ry + 1.5);
  const sh = ellShade(cx, cy, rx + 1.5, ry + 1.5, true);
  if (style === 'none') return null;
  if (layer === 'back') {
    if (style !== 'long' || f === 'up') return null;
    const x0 = f === 'right' ? -rx - 2 : -rx - 2;
    const x1 = f === 'right' ? 2 : rx + 2;
    p.fill(x0, cy, x1, cy + 17, (x, y) => y < cy + 16 || Math.abs(x - (x0 + x1) / 2) < (x1 - x0) / 2 - 2, 'hair', x => sideShade(x0, x1)(x) - (x > (x0 + x1) / 2 ? 0 : 0));
    return p.outline();
  }
  // the cap: the top of the head, with a ragged fringe on the face side
  const fringe = (x: number) => (Math.abs(x) % 4 < 2 ? 0 : 2);
  if (f === 'down') p.fill(-15, -27, 15, 2, (x, y) => cap(x, y) && (y < cy - 3 + fringe(x) || (Math.abs(x) > 10 && y < cy + 3)), 'hair', sh);
  if (f === 'up') p.fill(-15, -27, 15, 2, (x, y) => cap(x, y) && y < cy + 7, 'hair', sh);
  if (f === 'right') p.fill(-15, -27, 15, 2, (x, y) => cap(x, y) && (y < cy - 3 + (x > 4 ? fringe(x) : 0) || (x < 1 && y < cy + 6) || (x < -4 && y < cy + 9)), 'hair', sh);
  if (style === 'long') {
    if (f === 'down') for (const s of [-1, 1]) p.fill(s < 0 ? -rx - 2 : rx - 2, cy - 2, s < 0 ? -rx + 2 : rx + 2, cy + 15, () => true, 'hair', x => (s < 0 ? (x < -rx ? 3 : 2) : x > rx ? 1 : 2));
    if (f === 'up') p.fill(-rx - 1, cy, rx + 1, cy + 16, (x, y) => y < cy + 15 || Math.abs(x) < rx - 1, 'hair', sideShade(-rx - 1, rx + 1));
  }
  if (style === 'bun') {
    const bx = f === 'right' ? -4 : 0;
    const by = cy - ry - (f === 'right' ? 2 : 3);
    p.fill(bx - 5, by - 5, bx + 5, by + 5, ell(bx, by, 4.5, 4.5), 'hair', ellShade(bx, by, 4.5, 4.5, true));
  }
  return p.outline();
}

function beard(style: string, f: Facing) {
  if (style === 'none' || f === 'up') return null;
  const p = new Piece();
  const { x: cx, y: cy, rx, ry } = HC;
  const head = ell(cx, cy, rx, ry);
  const front = (x: number) => f !== 'right' || x > -1;
  if (style === 'stubble') p.fill(-rx, cy + 4, rx, 0, (x, y) => head(x, y) && front(x) && (x + y) % 2 === 0 && !(y === -8 && Math.abs(x - (f === 'right' ? 10 : -0.5)) < 2), 'hair', () => 1);
  if (style === 'full') {
    const chin = ell(f === 'right' ? 5 : 0, -4, rx - 4, 7);
    const mx = f === 'right' ? 9 : -0.5; // moustache over the mouth, then the beard from the jaw down
    p.fill(-rx, -10, rx, 4, (x, y) => front(x) && ((y === -9 && Math.abs(x - mx) < 3.5) || (y >= -7 && (head(x, y) || chin(x, y)) && Math.abs(x - (f === 'right' ? 3 : 0)) <= rx - 2)), 'hair', ellShade(f === 'right' ? 5 : 0, -5, rx - 2, 8));
    for (const x of f === 'right' ? [10] : [-1, 0]) p.del(x, -8);
    for (const x of f === 'right' ? [10] : [-1, 0]) p.set(x, -8, 'mouth', 2);
  }
  return p.outline();
}

function body(outfit: string, f: Facing) {
  const p = new Piece();
  const hw = f === 'right' ? 7.5 : 10.5;
  const cloth = outfit === 'robe' ? 'robe' : 'tunic';
  const bottom = outfit === 'robe' ? 7 : -1;
  const round = (x: number, y: number) => { const top = -16; const r = 4; const ex = Math.abs(x) - (hw - r); return !(y < top + r && ex > 0 && Math.hypot(ex, y - (top + r)) > r); };
  const flare = (y: number) => (outfit === 'robe' && y > -6 ? Math.floor((y + 6) / 3) : 0);
  p.fill(-hw - 4, -16, hw + 4, bottom, (x, y) => Math.abs(x) <= hw + flare(y) && round(x, y), cloth, x => sideShade(-hw, hw)(x));
  const beltY = outfit === 'robe' ? -8 : -5;
  for (let x = -Math.floor(hw); x <= Math.floor(hw); x++) for (const y of [beltY, beltY + 1]) if (p.get(x, y)) p.set(x, y, 'belt', y === beltY ? 2 : 1);
  if (f === 'down') p.set(0, beltY, 'belt', 4);
  if (f !== 'up') for (let y = -15; y <= -13; y++) for (let x = -2; x <= 2; x++) if (Math.abs(x) + (y + 15) <= 2) p.set(x + (f === 'right' ? 3 : 0), y, cloth, 1); // collar
  return p.outline();
}

function arm(outfit: string, pose: 'hang' | 'up' | 'fwd') {
  const p = new Piece();
  const cloth = outfit === 'robe' ? 'robe' : 'tunic';
  for (let i = 0; i <= 12; i++) {
    for (let j = -2; j <= 2; j++) {
      const hand = i >= 9;
      if (hand && (Math.abs(j) === 2 && (i === 9 || i === 12))) continue;
      const m: Mat = hand ? 'skin' : cloth;
      const s = hand ? (j < 0 ? 3 : j > 0 ? 1 : 2) : j < -1 ? 3 : j > 0 ? 1 : 2;
      if (pose === 'hang') p.set(j, i, m, s);
      if (pose === 'up') p.set(j, -i, m, s);
      if (pose === 'fwd') p.set(i, j, m, j < 0 ? 3 : j > 0 ? 1 : 2);
    }
  }
  return p.outline();
}

function leg(outfit: string, f: Facing) {
  const p = new Piece();
  for (let y = 0; y <= 9; y++) {
    for (let x = -3; x <= 3; x++) {
      const boot = y >= 6;
      if (boot && f === 'right' && x === 3 && y < 8) continue;
      p.set(x, y, boot ? 'boots' : outfit === 'robe' ? 'robe' : 'trousers', x < -1 ? 3 : x > 1 ? 1 : 2);
    }
  }
  if (f === 'right') for (const y of [8, 9]) p.set(4, y, 'boots', 1);
  return p.outline();
}

/* ------------------------------------------------------------------ pack + write */

const pieces: [string, Piece][] = [];
const add = (key: string, p: Piece | null) => p && p.px.size && pieces.push([key, p]);
const FACINGS: Facing[] = ['down', 'up', 'right'];
for (const f of FACINGS) {
  for (const race of LOOK_SLOTS.race) add(pieceKey('head', race, f, 'base'), head(f));
  for (const h of LOOK_SLOTS.hair) for (const layer of ['front', 'back'] as const) add(pieceKey('hair', h, f, layer), hair(h, f, layer));
  for (const b of LOOK_SLOTS.beard) add(pieceKey('beard', b, f, 'base'), beard(b, f));
  for (const o of LOOK_SLOTS.outfit) {
    add(pieceKey('body', o, f, 'base'), body(o, f));
    if (f !== 'up') add(pieceKey('leg', o, f, 'base'), leg(o, f));
    if (f !== 'up') for (const pose of f === 'right' ? (['hang', 'up', 'fwd'] as const) : (['hang', 'up'] as const)) add(pieceKey('arm', o, f, pose), arm(o, pose));
  }
}

const W = 256;
let x = 0, y = 0, rowH = 0;
const index: PartsIndex = { w: W, h: 0, pieces: {} };
const placed: [Piece, number, number, number, number][] = [];
for (const [key, p] of pieces) {
  const xs = [...p.px.keys()].map(k => Number(k.split(',')[0]));
  const ys = [...p.px.keys()].map(k => Number(k.split(',')[1]));
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const w = Math.max(...xs) - minX + 1, h = Math.max(...ys) - minY + 1;
  if (x + w > W) (x = 0), (y += rowH + 1), (rowH = 0);
  index.pieces[key] = [x, y, w, h, -minX, -minY];
  placed.push([p, x, y, minX, minY]);
  x += w + 1;
  rowH = Math.max(rowH, h);
}
index.h = y + rowH;
const buf = Buffer.alloc(W * index.h * 4);
for (const [p, ox, oy, minX, minY] of placed) {
  for (const [k, v] of p.px) {
    const [px, py] = k.split(',').map(Number);
    const c = RAMP(v.m)[v.s];
    const i = ((oy + py - minY) * W + ox + px - minX) * 4;
    buf[i] = parseInt(c.slice(1, 3), 16);
    buf[i + 1] = parseInt(c.slice(3, 5), 16);
    buf[i + 2] = parseInt(c.slice(5, 7), 16);
    buf[i + 3] = 255;
  }
}
const dir = path.join(import.meta.dirname, '..', 'assets', 'looks');
fs.mkdirSync(dir, { recursive: true });
await sharp(buf, { raw: { width: W, height: index.h, channels: 4 } }).png({ palette: true, colours: 256, dither: 0 }).toFile(path.join(dir, 'parts.png'));
fs.writeFileSync(path.join(dir, 'parts.json'), JSON.stringify(index) + '\n');
console.log(`${pieces.length} pieces, ${W}x${index.h}, ${fs.statSync(path.join(dir, 'parts.png')).size} bytes`);
