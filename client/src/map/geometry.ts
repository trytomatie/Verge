// Pure grid geometry for the map: distances, reachable squares, area templates. Positions are in grid
// squares; a square (x, y) covers [x, x+1) x [y, y+1). 5e default: a diagonal step costs one square.

import { boxFeet, pathFeet as gridPathFeet } from '../../../shared/grid.ts';

export type Sq = [number, number];
export type Dir = 'down' | 'up' | 'left' | 'right';
export interface Box { x: number; y: number; size: number }
export type Shape = 'circle' | 'cone' | 'line' | 'cube' | 'wall'; // wall: across the aim, centred on the aimed square

export const key = (x: number, y: number) => `${x},${y}`;
export const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/** Feet of a path (list of squares), step by step (straight-line feet on fine scenes: shared/grid.ts). */
export const pathFeet = (path: Sq[], feet: number) => gridPathFeet(path, feet);

/** Feet between two creatures (edge to edge, like 5e reach: adjacent = 1 square; fine scenes: shared/grid.ts). */
export const gapFeet = (a: Box, b: Box, feet: number) => boxFeet(a, b, feet);

/** The way to face for a step (dx, dy); keeps `prev` when there is no step. */
export function facingTo(dx: number, dy: number, prev: Dir = 'down'): Dir {
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return prev;
  // (nearly) diagonal: keep facing whichever of the two ways it already faced, no flipping between them
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (Math.abs(ax - ay) < 0.25 * Math.max(ax, ay) && (prev === (dx > 0 ? 'right' : 'left') || prev === (dy > 0 ? 'down' : 'up'))) return prev;
  return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
}

/** Squares covered by a box. */
export function boxSquares(b: Box): Sq[] {
  const out: Sq[] = [];
  for (let y = b.y; y < b.y + b.size; y++) for (let x = b.x; x < b.x + b.size; x++) out.push([x, y]);
  return out;
}

/** Where a creature can end its move with `leftFt` feet left: [x, y, feet] for each top-left square
 *  (its own square excluded), inside the grid, not overlapping a `blocked` square ("x,y").
 *  shortcut: no walls or difficult terrain yet (straight Chebyshev reach), add a BFS when the map has them. */
export function reachable(from: Box, leftFt: number, feet: number, cols: number, rows: number, blocked: Set<string>): [number, number, number][] {
  const r = Math.floor(Math.max(0, leftFt) / feet);
  const out: [number, number, number][] = [];
  for (let y = from.y - r; y <= from.y + r; y++)
    for (let x = from.x - r; x <= from.x + r; x++) {
      if (x === from.x && y === from.y) continue;
      if (x < 0 || y < 0 || x + from.size > cols || y + from.size > rows) continue;
      if (boxSquares({ x, y, size: from.size }).some(([a, b]) => blocked.has(key(a, b)))) continue;
      out.push([x, y, cheb(from.x, from.y, x, y) * feet]);
    }
  return out;
}

export interface AreaOpts {
  shape: Shape;
  sizeFt: number; // radius (circle), side (cube), length (cone, line)
  widthFt?: number; // a line's width (default 5 ft)
  feet: number; // per square
  at: Sq; // hovered square: centre of circle/cube
  origin: Box; // the caster: cones and lines start at its centre
  dir: [number, number]; // unit vector from the caster toward the pointer (cone, line)
  cols: number;
  rows: number;
}

/** Squares inside an area template (BG3-style preview; a square counts when its centre is inside). */
export function areaSquares(o: AreaOpts): Sq[] {
  const L = o.sizeFt / o.feet;
  const out: Sq[] = [];
  const add = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < o.cols && y < o.rows) out.push([x, y]);
  };
  if (o.shape === 'cube') {
    const n = Math.max(1, Math.round(L));
    const x0 = o.at[0] - Math.floor((n - 1) / 2), y0 = o.at[1] - Math.floor((n - 1) / 2);
    for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) add(x, y);
    return out;
  }
  if (o.shape === 'wall') {
    // across the line from the caster to the aimed square, centred on it (server/rules/core.ts inArea)
    const px = o.at[0] + 0.5, py = o.at[1] + 0.5, ox = o.origin.x + o.origin.size / 2, oy = o.origin.y + o.origin.size / 2;
    const l = Math.hypot(px - ox, py - oy), [ux, uy] = l ? [(px - ox) / l, (py - oy) / l] : [1, 0];
    const thick = (o.widthFt || o.feet) / o.feet / 2 + 0.21, r = Math.ceil(L / 2) + 1;
    for (let y = o.at[1] - r; y <= o.at[1] + r; y++)
      for (let x = o.at[0] - r; x <= o.at[0] + r; x++) {
        const dx = x + 0.5 - px, dy = y + 0.5 - py;
        if (Math.abs(-dx * uy + dy * ux) <= L / 2 + 1e-6 && Math.abs(dx * ux + dy * uy) <= thick) add(x, y);
      }
    return out;
  }
  if (o.shape === 'circle') {
    const cx = o.at[0] + 0.5, cy = o.at[1] + 0.5, r = Math.ceil(L);
    for (let y = o.at[1] - r; y <= o.at[1] + r; y++)
      for (let x = o.at[0] - r; x <= o.at[0] + r; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= L + 1e-6) add(x, y);
    return out;
  }
  const len = Math.hypot(o.dir[0], o.dir[1]) || 1;
  const ux = o.dir[0] / len, uy = o.dir[1] / len;
  const ox = o.origin.x + o.origin.size / 2, oy = o.origin.y + o.origin.size / 2;
  const reach = Math.ceil(L + o.origin.size);
  const half = Math.atan(0.5) + 1e-6; // 5e cone: as wide as it is long at the end
  const own = new Set(boxSquares(o.origin).map(([x, y]) => key(x, y)));
  for (let y = Math.floor(oy) - reach; y <= Math.floor(oy) + reach; y++)
    for (let x = Math.floor(ox) - reach; x <= Math.floor(ox) + reach; x++) {
      if (own.has(key(x, y))) continue;
      const px = x + 0.5 - ox, py = y + 0.5 - oy;
      const along = px * ux + py * uy; // distance along the direction
      const edge = o.origin.size / 2; // measured from the caster's edge
      if (along <= 0 || along > L + edge + 1e-6) continue;
      if (o.shape === 'line') {
        if (Math.abs(px * uy - py * ux) <= (o.widthFt || o.feet) / o.feet / 2 + 1e-6) add(x, y);
      } else if (Math.hypot(px, py) <= L + edge + 1e-6 && Math.acos(Math.min(1, along / Math.hypot(px, py))) <= half) add(x, y);
    }
  return out;
}

/* ---- pixel-perfect zoom ---- */

// Zoom levels as screen (device) pixels per sprite pixel: whole numbers from 1:1 up keep pixel art crisp;
// below 1:1 sprites go smooth anyway, so a few halving-ish steps are enough.
const SUB_STEPS = [0.75, 0.5, 0.35, 0.25, 0.18, 0.125, 0.09, 0.0625];

/** The zoom steps between `min` and `max` (device px per sprite px), smallest first. */
export function zoomSteps(min: number, max: number): number[] {
  const out = SUB_STEPS.filter(s => s >= min * 0.999 && s <= max).reverse();
  for (let s = 1; s <= max; s++) if (s >= min * 0.999) out.push(s);
  return out.length ? out : [Math.min(1, max)];
}

/** The step for showing the whole map: the largest that fits, or crops at most ~15% (else the smallest). */
export function fitStep(steps: number[], fit: number): number {
  return [...steps].reverse().find(s => s <= fit * 1.15) ?? steps[0];
}

/** The step `dir` (+1 in, -1 out) from the one nearest to `s`. */
export function stepFrom(steps: number[], s: number, dir: number): number {
  let i = 0;
  for (let j = 1; j < steps.length; j++) if (Math.abs(Math.log(steps[j] / s)) < Math.abs(Math.log(steps[i] / s))) i = j;
  return steps[Math.max(0, Math.min(steps.length - 1, i + dir))];
}
