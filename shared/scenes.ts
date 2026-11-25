// Scene helpers shared by the DM's scene editor and the server: fitting a grid on a map picture and
// auto-wall suggestions sampled from it (walls vs low furniture), and where the party arrives. Pure functions (no DOM), tested in tests/scenes.test.ts.
import type { GameState, Scene } from './types.ts';
import { isBlocked, reachable } from './collision.ts';

export type Grid = Scene['grid'];

/** No map picture and no tile kit: an empty grid (a new campaign's Start scene). */
export const blankScene = (sc: Scene | undefined) => !!sc && !sc.map && !sc.kit;

/** The campaign has only one scene and it is blank: the next scene made should open at once. */
export const onlyBlankScene = (s: Pick<GameState, 'scenes'>) => {
  const all = Object.values(s.scenes);
  return all.length === 1 && blankScene(all[0]);
};

/** Limits for a scene's grid (the server refuses anything outside). */
// Fine scenes (feet = 1, shared/grid.ts) have 1 ft cells: a smaller cell size in px and more of them.
export const GRID_LIMITS = { size: [8, 1000], feet: [5, 100], squares: [1, 200], fineSize: [1, 200], cells: [1, 1000] } as const;

/** Whole squares that fit on a w x h px picture with this square size and offset (at least 1 each way);
 *  `fine`: 1 ft cells (up to GRID_LIMITS.cells each way). */
export function gridFit(w: number, h: number, size: number, offsetX = 0, offsetY = 0, fine = false) {
  const max = fine ? GRID_LIMITS.cells[1] : GRID_LIMITS.squares[1];
  const fit = (len: number, off: number) => Math.max(1, Math.min(max, Math.floor((len - off) / size)));
  return { cols: fit(w, offsetX), rows: fit(h, offsetY) };
}

/** Square size and offset from a box the DM dragged over n x n squares, corner to corner (n = 1: one square). */
export function gridFromBox(x0: number, y0: number, x1: number, y1: number, n: number) {
  const size = Math.round(((Math.abs(x1 - x0) + Math.abs(y1 - y0)) / 2 / n) * 10) / 10;
  if (!(size >= GRID_LIMITS.size[0])) return null;
  const mod = (v: number) => Math.round((((v % size) + size) % size) * 10) / 10;
  return { size, offsetX: mod(Math.min(x0, x1)), offsetY: mod(Math.min(y0, y1)) };
}

/** A fine grid's scale (px per foot = the cell size) from a line the DM dragged over something `ft` feet long. */
export function scaleFromLine(x0: number, y0: number, x1: number, y1: number, ft: number) {
  const size = Math.round((Math.hypot(x1 - x0, y1 - y0) / ft) * 100) / 100;
  return ft > 0 && size >= GRID_LIMITS.fineSize[0] && size <= GRID_LIMITS.fineSize[1] ? size : null;
}

/**
 * Wall suggestions from the picture: `rgba` covers exactly the grid's squares, `k` x `k` pixels per square
 * (the editor draws the map scaled that way onto a canvas). A square is suggested when it is much darker
 * than the map's typical square (walls, rock, void) or much busier than calm floor (edge-heavy: stonework,
 * rubble, shelves, barrels).
 * Returns "x,y" keys. Only suggestions: the DM accepts or erases them.
 */
export function autoWalls(rgba: ArrayLike<number>, cols: number, rows: number, k: number, opts: { dark?: number; busy?: number } = {}): string[] {
  const W = cols * k;
  const lum = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };
  const L: number[] = [], E: number[] = [];
  for (let cy = 0; cy < rows; cy++)
    for (let cx = 0; cx < cols; cx++) {
      let sum = 0, edge = 0;
      for (let y = cy * k; y < (cy + 1) * k; y++)
        for (let x = cx * k; x < (cx + 1) * k; x++) {
          const v = lum(x, y);
          sum += v;
          if (x + 1 < (cx + 1) * k) edge += Math.abs(v - lum(x + 1, y));
          if (y + 1 < (cy + 1) * k) edge += Math.abs(v - lum(x, y + 1));
        }
      L.push(sum / (k * k));
      E.push(edge / (k * k));
    }
  // references: the median brightness, and the edge level of calm floor (the quietest quarter of squares;
  // tuned on the ported pixel-art maps, where walls are textured more than they are dark)
  const quantile = (a: number[], q: number) => [...a].sort((p, r) => p - r)[Math.floor(a.length * q)] || 0;
  const mL = quantile(L, 0.5), floorE = quantile(E, 0.25);
  const dark = opts.dark ?? 0.7, busy = opts.busy ?? 2.2;
  const out: string[] = [];
  for (let i = 0; i < L.length; i++)
    if (L[i] < mL * dark || (E[i] > floorE * busy && E[i] > 12)) out.push(`${i % cols},${Math.floor(i / cols)}`);
  return out;
}

/**
 * Splits wall suggestions into real walls and low furniture (Scene.low: blocks movement, not sight). Real
 * walls hang together: a group of touching squares (8-way) that reaches the picture's edge, is big (16+
 * squares) or spans half the map's longer side is a wall; a small island inside the room (a table, the
 * bar, a crate stack) is furniture. Only suggestions: the DM clicks squares to change the kind.
 */
export function splitFurniture(keys: string[], cols: number, rows: number): { walls: string[]; low: string[] } {
  const left = new Set(keys), walls: string[] = [], low: string[] = [];
  const span = Math.max(cols, rows) / 2;
  for (const k0 of keys) {
    if (!left.has(k0)) continue;
    left.delete(k0);
    const group = [k0];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < group.length; i++) {
      const [x, y] = group[i].split(',').map(Number);
      x0 = Math.min(x0, x), y0 = Math.min(y0, y), x1 = Math.max(x1, x), y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const n = `${x + dx},${y + dy}`;
          if (left.delete(n)) group.push(n);
        }
    }
    const edge = x0 === 0 || y0 === 0 || x1 === cols - 1 || y1 === rows - 1;
    const wall = edge || group.length >= 16 || Math.max(x1 - x0, y1 - y0) + 1 >= span;
    (wall ? walls : low).push(...group);
  }
  return { walls, low };
}

/** The nearest top-left cell to (x, y) (rings outward, `from` = the first ring) where a token of `size`
 *  fits: inside the grid, off the walls, not overlapping another token (`skip`: one to ignore). */
export function freeSpot(sc: Scene, x: number, y: number, size: number, from = 0, skip?: string): { x: number; y: number } | undefined {
  const boxes = Object.values(sc.tokens).filter(t => t.id !== skip);
  const ok = (i: number, j: number) => !isBlocked(sc, i, j, size) && !boxes.some(b => i < b.x + b.size && b.x < i + size && j < b.y + b.size && b.y < j + size);
  x = Math.round(x), y = Math.round(y);
  for (let r = from; r < Math.max(sc.grid.cols, sc.grid.rows); r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) === r && ok(x + dx, y + dy)) return { x: x + dx, y: y + dy };
}

/**
 * Where the party arrives on a scene ("bring the party"): one top-left square per token size, starting at
 * the scene's entry (Scene.entry) or else its middle, then the nearest squares a token can walk to from
 * there (so nobody lands behind a wall), never on a wall or overlapping `taken` boxes (other tokens).
 * A blocked start moves to the nearest open square first. Falls back to the start when the map is full.
 */
export function arrivalSquares(sc: Scene, sizes: number[], taken: { x: number; y: number; size: number }[] = []): { x: number; y: number }[] {
  const { cols, rows } = sc.grid;
  const e = /^(\d+),(\d+)$/.exec(sc.entry || '');
  let start = e && +e[1] < cols && +e[2] < rows ? { x: +e[1], y: +e[2] } : { x: Math.floor(cols / 2), y: Math.floor(rows / 2) };
  if (isBlocked(sc, start.x, start.y)) {
    let best: { x: number; y: number; d: number } | undefined;
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const d = Math.hypot(x - start.x, y - start.y);
        if ((!best || d < best.d) && !isBlocked(sc, x, y)) best = { x, y, d };
      }
    if (best) start = { x: best.x, y: best.y };
  }
  // nearest by steps, then by straight distance (a round huddle, not a line)
  const spots = reachable(sc, start).sort((a, b) => a.steps - b.steps || Math.hypot(a.x - start.x, a.y - start.y) - Math.hypot(b.x - start.x, b.y - start.y));
  const boxes = [...taken];
  const overlaps = (x: number, y: number, s: number) => boxes.some(b => x < b.x + b.size && b.x < x + s && y < b.y + b.size && b.y < y + s);
  return sizes.map(size => {
    const p = spots.find(q => !isBlocked(sc, q.x, q.y, size) && !overlaps(q.x, q.y, size)) || start;
    boxes.push({ x: p.x, y: p.y, size });
    return { x: p.x, y: p.y };
  });
}
