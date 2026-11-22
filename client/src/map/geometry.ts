// Pure grid geometry for the map: distances, reachable squares, area templates. Positions are in grid
// squares; a square (x, y) covers [x, x+1) x [y, y+1). 5e default: a diagonal step costs one square.

export type Sq = [number, number];
export type Dir = 'down' | 'up' | 'left' | 'right';
export interface Box { x: number; y: number; size: number }
export type Shape = 'circle' | 'cone' | 'line' | 'cube';

export const key = (x: number, y: number) => `${x},${y}`;
export const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/** Feet of a path (list of squares), step by step. */
export function pathFeet(path: Sq[], feet: number) {
  let n = 0;
  for (let i = 1; i < path.length; i++) n += cheb(path[i - 1][0], path[i - 1][1], path[i][0], path[i][1]);
  return n * feet;
}

/** Feet between two creatures (edge to edge, like 5e reach: adjacent = 1 square). */
export function gapFeet(a: Box, b: Box, feet: number) {
  const dx = Math.max(0, b.x - (a.x + a.size - 1), a.x - (b.x + b.size - 1));
  const dy = Math.max(0, b.y - (a.y + a.size - 1), a.y - (b.y + b.size - 1));
  return Math.max(dx, dy) * feet;
}

/** The way to face for a step (dx, dy); keeps `prev` when there is no step. */
export function facingTo(dx: number, dy: number, prev: Dir = 'down'): Dir {
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return prev;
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
        if (Math.abs(px * uy - py * ux) <= 0.5 + 1e-6) add(x, y);
      } else if (Math.hypot(px, py) <= L + edge + 1e-6 && Math.acos(Math.min(1, along / Math.hypot(px, py))) <= half) add(x, y);
    }
  return out;
}
