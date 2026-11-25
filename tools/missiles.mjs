// Draws the projectile sheet assets/sprites/fx-missiles.png and its index.json entry (kind fx): arrow, bolt,
// javelin, dart and a spinning hand axe, pointing right (the map turns them along their flight, map/effects.ts
// `shot`). Pixel art from the strings below, with a 1 px dark outline added around every shape.
// usage: node tools/missiles.mjs
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const CELL = 24;
const PAL = { w: '#8a5a2b', W: '#b07a3f', m: '#c9ccd6', M: '#f2f4f8', f: '#e8e2d0', r: '#c0392b', s: '#6b6f7a' };
const OUT = [29, 22, 34]; // the outline colour (#1d1622, like the UI kit)

/** Each picture: rows of palette letters ('.' = empty), drawn centred in a cell. */
const ARROW = [
  'rr...................',
  '.ff..............M...',
  '..fwwwwwwwwwwwwwwMMM.',
  '.ff..............M...',
  'rr...................',
];
const BOLT = [
  'f...........M.',
  'ffWwwwwwwwwmMM',
  'f...........M.',
];
const JAVELIN = [
  '...................mM.',
  'wwwwwwwwwwwwwwwwwwmMMM',
  '...................mM.',
];
const DART = [
  'r.....M',
  'rmmmmMM',
  'r.....M',
];
const AXE = [
  '.....MM.',
  '....mMMM',
  'wwwwwmMM',
  '....mMMM',
  '.....MM.',
];

const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
/** Rotates a picture 90° clockwise `n` times. */
function rot(p, n) {
  let g = p.map(r => [...r]);
  for (let k = 0; k < n; k++) g = g[0].map((_, x) => g.map(r => r[x]).reverse());
  return g.map(r => r.join(''));
}

/** One cell's RGBA buffer with the picture centred and outlined. */
function cell(pic) {
  const buf = Buffer.alloc(CELL * CELL * 4);
  const h = pic.length, w = pic[0].length, ox = Math.floor((CELL - w) / 2), oy = Math.floor((CELL - h) / 2);
  const on = (x, y) => y >= 0 && y < h && x >= 0 && x < w && pic[y][x] !== '.';
  const put = (x, y, c) => { const i = ((oy + y) * CELL + ox + x) * 4; buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = 255; };
  for (let y = -1; y <= h; y++) for (let x = -1; x <= w; x++) {
    if (on(x, y)) put(x, y, hex(PAL[pic[y][x]]));
    else if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => on(x + dx, y + dy))) put(x, y, OUT);
  }
  return buf;
}

const anims = [
  ['fx_arrow', [ARROW]],
  ['fx_bolt', [BOLT]],
  ['fx_javelin', [JAVELIN]],
  ['fx_dart', [DART]],
  ['fx_axe', [AXE, rot(AXE, 1), rot(AXE, 2), rot(AXE, 3)]], // spins in flight
];
const cols = Math.max(...anims.map(([, f]) => f.length));
const sheet = Buffer.alloc(cols * CELL * anims.length * CELL * 4);
const entry = { id: 'fx-missiles', name: 'Fx Missiles', kind: 'fx', w: CELL, h: CELL, anims: {}, fps: { fx_axe: 16 }, loops: ['fx_axe'] };
anims.forEach(([name, frames], row) => {
  entry.anims[name] = frames.map((pic, col) => {
    const b = cell(pic);
    for (let y = 0; y < CELL; y++) b.copy(sheet, ((row * CELL + y) * cols * CELL + col * CELL) * 4, y * CELL * 4, (y + 1) * CELL * 4);
    return [col * CELL, row * CELL];
  });
});
await sharp(sheet, { raw: { width: cols * CELL, height: anims.length * CELL, channels: 4 } }).png().toFile(path.join(root, 'assets/sprites/fx-missiles.png'));
const idxFile = path.join(root, 'assets/sprites/index.json');
const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')).filter(s => s.id !== entry.id);
idx.push(entry);
fs.writeFileSync(idxFile, JSON.stringify(idx, null, 1) + '\n');
console.log('fx-missiles.png:', Object.keys(entry.anims).join(', '));
