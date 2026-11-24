// The map's unit. Positions, token sizes, walls and fog are in grid cells; a cell is `grid.feet` feet.
//
// Normal scenes: 5 ft squares (grid.feet = 5, or more), 5e grid counting: a diagonal step costs the same as
// a straight one and a creature next to you is 5 ft away (one square). A medium token is 1 cell.
//
// Fine scenes (grid.feet = 1): 1 ft cells, a medium token covers 5 x 5 cells (large 10, tiny 3). Distances
// are straight-line feet (a diagonal step costs 1.41 ft), rounded to whole feet; between creatures they are
// measured edge to edge (touching = 0 ft), so "within 5 ft" means a gap of up to 5 ft, like BG3 and the
// DMG's gridless rule.
//
// Rules convert at the edges: ranges and reach stay in feet, `ftPer(s)` turns feet into cells, `nearFt`
// is the "next to you" distance, `sizeCells` turns a creature size into token cells.
import type { Scene } from './types.ts';

type G = { feet: number } | undefined;
type Box = { x: number; y: number; size: number };

/** Is this a fine scene (1 ft cells)? */
export const isFine = (g: G) => g?.feet === 1;
const fineFt = (feet: number) => feet === 1;
/** Cells per 5 ft square: 5 on fine scenes, else 1. */
export const perSquare = (g: G) => (isFine(g) ? 5 : 1);
/** The "next to you" / "within 5 ft" distance: one square on normal scenes, 5 ft on fine ones. */
export const nearFt = (g: G) => (isFine(g) ? 5 : g?.feet || 5);
/** Token cells for a creature size in 5 ft squares (tiny 0.5, small / medium 1, large 2, huge 3...). */
export const sizeCells = (squares: number, g: G) => Math.max(1, Math.round(squares * perSquare(g)));
/** A token's creature size in 5 ft squares (1 = medium), whatever the scene's unit. */
export const cellsToSquares = (cells: number, g: G) => cells / perSquare(g);
/** Pixels per 5 ft (sprites, effects and zoom are scaled by this, not by the cell). */
export const unitPx = (g: { size: number; feet: number }) => g.size * perSquare(g);

/** Feet between two cells (point to point). */
export function cellFeet(dx: number, dy: number, feet: number) {
  return fineFt(feet) ? Math.round(Math.hypot(dx, dy)) : Math.max(Math.abs(dx), Math.abs(dy)) * feet;
}

/** Feet between two token boxes. Normal scenes count squares (next to = one square's feet). Fine scenes keep
 *  that 5 ft squares rule: the straight line between the nearest edges, rounded, plus 5 (touching = 5 ft, so a
 *  5 ft reach hits only a creature you touch, as on squares). Overlap = 0.
 *  (The user's call, for now: gridless edge to edge, touching = 0, is the other option; ask them again later.) */
export function boxFeet(a: Box, b: Box, feet: number) {
  const dx = Math.max(0, b.x - (a.x + a.size - 1), a.x - (b.x + b.size - 1));
  const dy = Math.max(0, b.y - (a.y + a.size - 1), a.y - (b.y + b.size - 1));
  if (!fineFt(feet)) return Math.max(dx, dy) * feet;
  if (!dx && !dy) return 0;
  return Math.round(Math.hypot(Math.max(0, dx - 1), Math.max(0, dy - 1))) + 5;
}

/** Feet along a path of cells: normal scenes count a diagonal as a straight step (5e); fine scenes add up
 *  the straight-line lengths and round once at the end. */
export function pathFeet(path: [number, number][], feet: number) {
  let n = 0;
  for (let i = 1; i < path.length; i++) {
    const dx = Math.abs(path[i][0] - path[i - 1][0]), dy = Math.abs(path[i][1] - path[i - 1][1]);
    n += fineFt(feet) ? Math.hypot(dx, dy) : Math.max(dx, dy);
  }
  return fineFt(feet) ? Math.round(n) : n * feet;
}

/* ------------------------------------------------------------------ cell sets */

/** "x,y" keys -> cell indices (y * cols + x); keys outside the grid are dropped. */
export function keysToMask(keys: readonly string[], cols: number, rows: number): Uint8Array {
  const m = new Uint8Array(cols * rows);
  for (const k of keys) {
    const c = k.indexOf(',');
    const x = +k.slice(0, c), y = +k.slice(c + 1);
    if (x >= 0 && y >= 0 && x < cols && y < rows) m[y * cols + x] = 1;
  }
  return m;
}

const sets = new WeakMap<readonly string[], Set<string>>();
/** A Set of "x,y" keys for a list that is replaced, never changed in place (walls, low, fog.revealed). */
export function keySet(keys: readonly string[]): Set<string> {
  let s = sets.get(keys);
  if (!s) sets.set(keys, (s = new Set(keys)));
  return s;
}

/** A list of "x,y" keys as run lengths over the cells, row by row ("r" + base-36 runs, starting with an
 *  empty run, comma separated): what goes over the wire for big scenes. */
export function packKeys(keys: readonly string[], cols: number, rows: number): string {
  return packMask(keysToMask(keys, cols, rows));
}
export function unpackKeys(packed: string, cols: number): string[] {
  const out: string[] = [];
  let i = 0, on = false;
  for (const r of packed.slice(1).split(',')) {
    const n = parseInt(r, 36) || 0;
    if (on) for (let k = i; k < i + n; k++) out.push(`${k % cols},${(k / cols) | 0}`);
    i += n;
    on = !on;
  }
  return out;
}
function packMask(m: ArrayLike<number>): string {
  const runs: string[] = [];
  let on = false, n = 0;
  for (let i = 0; i < m.length; i++) {
    if (!!m[i] !== on) runs.push(n.toString(36)), (on = !on), (n = 0);
    n++;
  }
  runs.push(n.toString(36));
  return 'r' + runs.join(',');
}

/** The vision digit string (Scene.vis) as runs of "digit,count" (base 36) and back. */
export function packDigits(s: string): string {
  const out: string[] = [];
  for (let i = 0; i < s.length; ) {
    let j = i + 1;
    while (j < s.length && s[j] === s[i]) j++;
    out.push(s[i] + (j - i).toString(36));
    i = j;
  }
  return out.join(',');
}
export function unpackDigits(p: string): string {
  return p ? p.split(',').map(r => r[0].repeat(parseInt(r.slice(1), 36))).join('') : '';
}

/** Big cell lists go over the wire packed (Scene.packed); the client unpacks them (net.ts). Scenes below
 *  this many cells are sent as they are. */
const PACK_FROM = 4000;
export function packScene(sc: Scene): Scene {
  const { cols, rows } = sc.grid;
  if (cols * rows < PACK_FROM) return sc;
  const packed: NonNullable<Scene['packed']> = {};
  const out: Scene = { ...sc, packed };
  if (sc.walls) (packed.walls = cachedPack(sc.walls, cols, rows)), delete out.walls;
  if (sc.low) (packed.low = cachedPack(sc.low, cols, rows)), delete out.low;
  if (sc.fog) (packed.fog = cachedPack(sc.fog.revealed, cols, rows)), (out.fog = { revealed: [] });
  if (sc.vis) (packed.vis = packDigits(sc.vis)), delete out.vis;
  return out;
}
export function unpackScene(sc: Scene): Scene {
  const p = sc.packed;
  if (!p) return sc;
  const cols = sc.grid.cols, out: Scene = { ...sc };
  delete out.packed;
  if (p.walls !== undefined) out.walls = unpackKeys(p.walls, cols);
  if (p.low !== undefined) out.low = unpackKeys(p.low, cols);
  if (p.fog !== undefined) out.fog = { revealed: unpackKeys(p.fog, cols) };
  if (p.vis !== undefined) out.vis = unpackDigits(p.vis);
  return out;
}
const packs = new WeakMap<readonly string[], { cols: number; rows: number; s: string }>();
function cachedPack(keys: readonly string[], cols: number, rows: number) {
  const c = packs.get(keys);
  if (c && c.cols === cols && c.rows === rows) return c.s;
  const s = packKeys(keys, cols, rows);
  packs.set(keys, { cols, rows, s });
  return s;
}

/* ------------------------------------------------------------- normal <-> fine */

const scaleKeys = (keys: readonly string[], k: number, cols: number, rows: number) => {
  const out = new Set<string>();
  for (const key of keys) {
    const [x, y] = key.split(',').map(Number);
    if (k > 1) {
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) if (x * k + i < cols && y * k + j < rows) out.add(`${x * k + i},${y * k + j}`);
    } else {
      const nx = Math.floor(x * k), ny = Math.floor(y * k);
      if (nx < cols && ny < rows) out.add(`${nx},${ny}`);
    }
  }
  return [...out];
};

/** Turns a scene into a fine one (to: 'fine', every square becomes 5 x 5 cells) or back (to: 'normal',
 *  5 x 5 cells become one square; a square is a wall / revealed when any of its cells was). Tokens, walls,
 *  low furniture, doors, fog, named areas, prepared fights' cells, entry, lights and drawings follow; the map
 *  picture stays where it is. */
export function convertScene(sc: Scene, to: 'fine' | 'normal'): void {
  const fine = isFine(sc.grid);
  if ((to === 'fine') === fine) return;
  const k = to === 'fine' ? 5 : 1 / 5;
  const g = sc.grid;
  const cols = Math.max(1, to === 'fine' ? g.cols * 5 : Math.ceil(g.cols / 5)), rows = Math.max(1, to === 'fine' ? g.rows * 5 : Math.ceil(g.rows / 5));
  sc.grid = { ...g, size: Math.round(g.size * (to === 'fine' ? 1 / 5 : 5) * 1000) / 1000, feet: to === 'fine' ? 1 : 5, cols, rows };
  const pos = (v: number) => (to === 'fine' ? v * 5 : Math.round(v / 5));
  for (const t of Object.values(sc.tokens)) {
    t.size = to === 'fine' ? t.size * 5 : Math.max(1, Math.round(t.size / 5));
    t.x = Math.max(0, Math.min(cols - t.size, pos(t.x)));
    t.y = Math.max(0, Math.min(rows - t.size, pos(t.y)));
    delete t.seenAt;
  }
  if (sc.walls) sc.walls = scaleKeys(sc.walls, k, cols, rows);
  if (sc.low) sc.low = scaleKeys(sc.low, k, cols, rows);
  if (sc.fog) sc.fog = { revealed: scaleKeys(sc.fog.revealed, k, cols, rows) };
  if (sc.doors) {
    // each door keeps its state; a square door becomes 5 x 5 cells, a fine door the squares it touched
    // (two doors shrinking onto one square: the first keeps it)
    const taken = new Set<string>();
    sc.doors = sc.doors.map(d => ({ ...d, cells: scaleKeys(d.cells, k, cols, rows).filter(c => !taken.has(c) && !!taken.add(c)) })).filter(d => d.cells.length);
    if (!sc.doors.length) delete sc.doors;
  }
  // named areas and the cells of prepared fights follow (a square -> 5 x 5 cells, cells -> the squares they touched)
  if (sc.areas) sc.areas = sc.areas.map(a => ({ ...a, cells: scaleKeys(a.cells, k, cols, rows) }));
  for (const e of sc.encounters || []) for (const gr of e.groups) if (gr.cells) gr.cells = scaleKeys(gr.cells, k, cols, rows);
  if (sc.entry) {
    const [x, y] = sc.entry.split(',').map(Number);
    sc.entry = to === 'fine' ? `${Math.min(cols - 1, x * 5 + 2)},${Math.min(rows - 1, y * 5 + 2)}` : `${Math.min(cols - 1, Math.floor(x / 5))},${Math.min(rows - 1, Math.floor(y / 5))}`;
  }
  // lights and drawings are in cells too (fractions allowed): scale them around the grid's corner
  for (const l of sc.lights || []) (l.x = to === 'fine' ? l.x * 5 + 2 : Math.floor(l.x / 5)), (l.y = to === 'fine' ? l.y * 5 + 2 : Math.floor(l.y / 5));
  for (const d of sc.drawings || []) d.pts = d.pts.map(v => v * (to === 'fine' ? 5 : 1 / 5));
  delete sc.vis;
}
