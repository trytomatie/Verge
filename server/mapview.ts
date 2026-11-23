// The scene's map picture for the AI, composed on the server with sharp (MCP view_map and suggest_walls):
// the picture (or a region of it) scaled to fit, a dark margin with cell numbers, grid lines (5 ft blocks
// on fine scenes), and the walls, low furniture, doors and tokens tinted on top. The overlay is drawn into
// the raw pixels here (rects and a 3 x 5 pixel digit font), so no fonts or SVG renderer are needed.
//
// sharp is loaded lazily: if its native binary is missing (a broken install), only these tools fail.
import { createRequire } from 'node:module';
import type SharpT from 'sharp';
import type { Scene } from '../shared/types.ts';
import { isFine } from '../shared/grid.ts';
import { autoWalls, splitFurniture } from '../shared/scenes.ts';

type Sharp = typeof SharpT;
let sharpMod: Sharp | undefined;
export function loadSharp(): Sharp | string {
  try {
    return (sharpMod ??= createRequire(import.meta.url)('sharp') as Sharp);
  } catch (e) {
    return `the image library (sharp) did not load: ${(e as Error).message}`;
  }
}

export type Region = { x: number; y: number; w: number; h: number };
export const MAX_SIDE = 1500;
const BG: RGB = [18, 21, 28];
type RGB = [number, number, number];

/** Reads "x1,y1-x2,y2" (corner cells, both included) or {x, y, w, h}; clipped to the grid. */
export function parseRegion(r: unknown, cols: number, rows: number): Region | string {
  let x0: number, y0: number, x1: number, y1: number;
  if (typeof r === 'string') {
    const m = /^\s*(\d+)\s*,\s*(\d+)\s*-\s*(\d+)\s*,\s*(\d+)\s*$/.exec(r);
    if (!m) return `region is "x1,y1-x2,y2" (two corner cells) or {x, y, w, h}`;
    [x0, y0, x1, y1] = [Math.min(+m[1], +m[3]), Math.min(+m[2], +m[4]), Math.max(+m[1], +m[3]), Math.max(+m[2], +m[4])];
  } else if (r && typeof r === 'object') {
    const o = r as Partial<Region>;
    if (![o.x, o.y, o.w, o.h].every(v => Number.isFinite(v))) return 'region {x, y, w, h} needs all four numbers';
    [x0, y0, x1, y1] = [o.x!, o.y!, o.x! + o.w! - 1, o.y! + o.h! - 1];
  } else return { x: 0, y: 0, w: cols, h: rows };
  x0 = Math.max(0, Math.round(x0)), y0 = Math.max(0, Math.round(y0));
  x1 = Math.min(cols - 1, Math.round(x1)), y1 = Math.min(rows - 1, Math.round(y1));
  if (x1 < x0 || y1 < y0) return `region is outside the ${cols}x${rows} grid`;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The part (sx, sy, sw, sh in picture px) of a picture as W x H raw RGBA, `bg` where the picture doesn't reach. */
async function regionPixels(sharp: Sharp, file: string | undefined, sx: number, sy: number, sw: number, sh: number, W: number, H: number, bg: RGB | null) {
  const out = Buffer.alloc(W * H * 4);
  if (bg) for (let i = 0; i < W * H; i++) out.set([bg[0], bg[1], bg[2], 255], i * 4);
  if (!file) return out;
  const meta = await sharp(file).metadata();
  const iw = meta.width || 0, ih = meta.height || 0;
  const ix0 = Math.max(0, Math.floor(sx)), iy0 = Math.max(0, Math.floor(sy)), ix1 = Math.min(iw, Math.ceil(sx + sw)), iy1 = Math.min(ih, Math.ceil(sy + sh));
  if (ix1 <= ix0 || iy1 <= iy0) return out;
  const kx = W / sw, ky = H / sh;
  const dw = Math.max(1, Math.round((ix1 - ix0) * kx)), dh = Math.max(1, Math.round((iy1 - iy0) * ky));
  const { data } = await sharp(file).extract({ left: ix0, top: iy0, width: ix1 - ix0, height: iy1 - iy0 }).resize(dw, dh, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const dx = Math.round((ix0 - sx) * kx), dy = Math.round((iy0 - sy) * ky);
  for (let y = 0; y < dh; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= H) continue;
    for (let x = 0; x < dw; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= W) continue;
      const s = (y * dw + x) * 4, t = (ty * W + tx) * 4, a = data[s + 3] / 255;
      for (let c = 0; c < 3; c++) out[t + c] = Math.round(data[s + c] * a + (bg ? bg[c] : 0) * (1 - a));
      out[t + 3] = bg ? 255 : data[s + 3];
    }
  }
  return out;
}

// 3 x 5 digits
const DIGITS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001010010', '111101111101111', '111101111001111'];

/** A raw RGBA canvas with blending rect fills and the digit font. */
function canvas(buf: Buffer, W: number, H: number) {
  const fill = (x: number, y: number, w: number, h: number, c: RGB, a = 1) => {
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y)), x1 = Math.min(W, Math.ceil(x + w)), y1 = Math.min(H, Math.ceil(y + h));
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        const t = (j * W + i) * 4;
        for (let k = 0; k < 3; k++) buf[t + k] = Math.round(buf[t + k] * (1 - a) + c[k] * a);
        buf[t + 3] = 255;
      }
  };
  const frame = (x: number, y: number, w: number, h: number, c: RGB, a = 1, t = 1) => {
    fill(x, y, w, t, c, a), fill(x, y + h - t, w, t, c, a), fill(x, y + t, t, h - 2 * t, c, a), fill(x + w - t, y + t, t, h - 2 * t, c, a);
  };
  /** Digits of n at (x, y) (top left), `s` px per font pixel. Returns the width. */
  const text = (s: string, x: number, y: number, px: number, c: RGB) => {
    for (let i = 0; i < s.length; i++) {
      const g = DIGITS[+s[i]];
      if (!g) continue;
      for (let j = 0; j < 5; j++) for (let k = 0; k < 3; k++) if (g[j * 3 + k] === '1') fill(x + i * 4 * px + k * px, y + j * px, px, px, c);
    }
  };
  return { fill, frame, text };
}
export const textWidth = (s: string, px: number) => s.length * 4 * px - px;

export interface MapImage {
  png: Buffer;
  width: number;
  height: number;
  /** One cell in image px, the label step in cells, and where the map area starts (after the margins). */
  cellPx: number;
  every: number;
  left: number;
  top: number;
  region: Region;
}

/** The map picture of a scene (or a region of it in cells) with the grid, labels and collision tinted on top,
 *  at most `max` px on its long side. `file`: the picture on disk (none: a plain background). */
export async function renderMap(sc: Scene, file: string | undefined, opts: { region?: Region; max?: number; every?: number } = {}): Promise<MapImage | string> {
  const sharp = loadSharp();
  if (typeof sharp === 'string') return sharp;
  const g = sc.grid, fine = isFine(g), block = fine ? 5 : 1;
  const r = opts.region || { x: 0, y: 0, w: g.cols, h: g.rows };
  const max = opts.max || MAX_SIDE;
  // labels: big enough to read (2 px per font pixel, 3 on a large picture), margins sized for the longest number
  const px = 2;
  const longest = String(Math.max(r.x + r.w - 1, r.y + r.h - 1)).length;
  const left = textWidth('0'.repeat(longest), px) + 8, top = 5 * px + 8;
  // a region of a few cells is zoomed in (up to 48 px per cell), a big map scaled down to fit
  const cellPx = Math.min(48, (max - left) / r.w, (max - top) / r.h);
  const MW = Math.max(1, Math.round(r.w * cellPx)), MH = Math.max(1, Math.round(r.h * cellPx));
  const W = MW + left, H = MH + top;
  const map = await regionPixels(sharp, file, g.offsetX + r.x * g.size, g.offsetY + r.y * g.size, r.w * g.size, r.h * g.size, MW, MH, BG);
  const buf = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) buf.set([BG[0], BG[1], BG[2], 255], i * 4);
  for (let y = 0; y < MH; y++) map.copy(buf, ((y + top) * W + left) * 4, y * MW * 4, (y + 1) * MW * 4);
  const cv = canvas(buf, W, H);
  const cx = (x: number) => left + (x - r.x) * cellPx, cy = (y: number) => top + (y - r.y) * cellPx;
  const inR = (x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
  const cells = (list: Iterable<string>, c: RGB, a: number) => {
    for (const k of list) {
      const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
      if (inR(x, y)) cv.fill(cx(x), cy(y), cellPx, cellPx, c, a);
    }
  };
  // collision: walls red, low furniture teal, closed doors orange, open doors green (a door overrides its wall)
  const doorCells = new Set((sc.doors || []).flatMap(d => d.cells)), low = new Set(sc.low || []);
  cells((sc.walls || []).filter(k => !low.has(k) && !doorCells.has(k)), [230, 40, 40], 0.5);
  cells([...low].filter(k => !doorCells.has(k)), [30, 200, 180], 0.5);
  for (const d of sc.doors || []) {
    cells(d.cells, d.open ? [60, 220, 80] : [255, 150, 20], 0.7);
    if (d.locked) for (const k of d.cells) {
      const [x, y] = k.split(',').map(Number);
      if (inR(x, y)) cv.frame(cx(x), cy(y), cellPx, cellPx, [120, 0, 160], 1, Math.max(1, Math.floor(cellPx / 6)));
    }
  }
  // grid: a line per cell when cells are big enough (per 5 ft block on fine scenes), labelled lines brighter
  const minor = block * cellPx >= 6 ? block : 0;
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].map(n => n * block);
  const every = opts.every && opts.every > 0 ? Math.round(opts.every) : steps.find(n => n * cellPx >= textWidth('0'.repeat(longest), px) + 10) || steps[steps.length - 1];
  for (let x = r.x; x <= r.x + r.w; x++) {
    const major = x % every === 0;
    if (!major && !(minor && x % minor === 0)) continue;
    cv.fill(Math.round(cx(x)) - (major ? 1 : 0), top, major ? 2 : 1, MH, major ? [255, 230, 120] : [255, 255, 255], major ? 0.75 : 0.25);
  }
  for (let y = r.y; y <= r.y + r.h; y++) {
    const major = y % every === 0;
    if (!major && !(minor && y % minor === 0)) continue;
    cv.fill(left, Math.round(cy(y)) - (major ? 1 : 0), MW, major ? 2 : 1, major ? [255, 230, 120] : [255, 255, 255], major ? 0.75 : 0.25);
  }
  // tokens: white boxes
  for (const t of Object.values(sc.tokens)) {
    if (t.x + t.size <= r.x || t.y + t.size <= r.y || t.x >= r.x + r.w || t.y >= r.y + r.h) continue;
    cv.frame(cx(t.x), cy(t.y), t.size * cellPx, t.size * cellPx, [255, 255, 255], 0.9, Math.max(1, Math.floor(cellPx * t.size / 12)));
  }
  // labels in the margins: each number centred on its cell (column numbers on top, row numbers on the left)
  const ink: RGB = [235, 225, 195];
  for (let x = Math.ceil(r.x / every) * every; x < r.x + r.w; x += every) {
    const s = String(x), w = textWidth(s, px);
    cv.text(s, Math.round(Math.min(W - w, Math.max(left, cx(x + 0.5) - w / 2))), 4, px, ink);
  }
  for (let y = Math.ceil(r.y / every) * every; y < r.y + r.h; y += every) {
    const s = String(y);
    cv.text(s, left - 4 - textWidth(s, px), Math.round(Math.min(H - 5 * px, Math.max(top, cy(y + 0.5) - 2.5 * px))), px, ink);
  }
  const png = await sharp(buf, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  return { png, width: W, height: H, cellPx, every, left, top, region: r };
}

/**
 * Wall suggestions from the map picture, the scene editor's heuristic (shared/scenes.ts autoWalls +
 * splitFurniture) run on the server: the picture sampled 8 px per square (per 5 ft block of cells on fine
 * scenes), dark or busy squares suggested, touching groups at the edge or big ones are walls, small islands low
 * furniture. Returns the cells.
 */
export async function suggestWalls(sc: Scene, file: string): Promise<{ walls: string[]; low: string[] } | string> {
  const sharp = loadSharp();
  if (typeof sharp === 'string') return sharp;
  const g = sc.grid, block = isFine(g) ? 5 : 1, k = 8;
  const cols = Math.ceil(g.cols / block), rows = Math.ceil(g.rows / block), sq = g.size * block;
  const rgba = await regionPixels(sharp, file, g.offsetX, g.offsetY, cols * sq, rows * sq, cols * k, rows * k, null);
  const { walls, low } = splitFurniture(autoWalls(rgba, cols, rows, k), cols, rows);
  const expand = (list: string[]) =>
    list.flatMap(q => {
      if (block === 1) return [q];
      const [x, y] = q.split(',').map(Number), out: string[] = [];
      for (let j = 0; j < block; j++) for (let i = 0; i < block; i++) if (x * block + i < g.cols && y * block + j < g.rows) out.push(`${x * block + i},${y * block + j}`);
      return out;
    });
  return { walls: expand(walls), low: expand(low) };
}
