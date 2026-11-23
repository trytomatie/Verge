// Scene helpers shared by the DM's scene editor and the server: fitting a grid on a map picture and
// auto-wall suggestions sampled from it (walls vs low furniture), and where the party arrives. Pure functions (no DOM), tested in tests/scenes.test.ts.
import type { Scene } from './types.ts';
import { isBlocked, reachable } from './collision.ts';

export type Grid = Scene['grid'];

/** Limits for a scene's grid (the server refuses anything outside). */
export const GRID_LIMITS = { size: [8, 1000], feet: [1, 100], squares: [1, 200] } as const;

/** Whole squares that fit on a w x h px picture with this square size and offset (at least 1 each way). */
export function gridFit(w: number, h: number, size: number, offsetX = 0, offsetY = 0) {
  const fit = (len: number, off: number) => Math.max(1, Math.min(GRID_LIMITS.squares[1], Math.floor((len - off) / size)));
  return { cols: fit(w, offsetX), rows: fit(h, offsetY) };
}

/** Square size and offset from a box the DM dragged over n x n squares, corner to corner (n = 1: one square). */
export function gridFromBox(x0: number, y0: number, x1: number, y1: number, n: number) {
  const size = Math.round(((Math.abs(x1 - x0) + Math.abs(y1 - y0)) / 2 / n) * 10) / 10;
  if (!(size >= GRID_LIMITS.size[0])) return null;
  const mod = (v: number) => Math.round((((v % size) + size) % size) * 10) / 10;
  return { size, offsetX: mod(Math.min(x0, x1)), offsetY: mod(Math.min(y0, y1)) };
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
