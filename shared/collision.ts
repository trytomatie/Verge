// Collision on the map grid: walls are blocked cells (Scene.walls, "x,y"); everything else is walkable.
// Pure functions, used by the server (moves, approach, monster turns) and the client (path preview).
// Cells are 5 ft squares or 1 ft cells on fine scenes (shared/grid.ts): the search costs steps in feet.
import type { Scene } from './types.ts';
import { pathFeet as feetOfPath } from './grid.ts';

export type Sq = [number, number];
type Pt = { x: number; y: number };

/** How far a token's box may overlap a blocked square and still count as clear (brushing an edge). */
const EPS = 0.1;

export const sqKey = (x: number, y: number) => `${x},${y}`;

const NO_WALLS: string[] = [];
const NO_DOORS: object = [];

/** The squares map objects (Token.prop with a block) stand on: `full` ones block movement and sight (a well, a
 *  stall), `low` ones block movement and give half cover but not sight (a crate, a bench). Recomputed per call (a
 *  cheap pass over the tokens); `sig` names the set so the lists built from it can be cached. */
export function objectCells(scene: Partial<Pick<Scene, 'tokens'>>): { full: string[]; low: string[]; sig: string } {
  const full: string[] = [], low: string[] = [];
  for (const t of Object.values(scene.tokens || {})) {
    const b = t.prop?.block;
    if (!b) continue;
    const n = Math.max(1, Math.round(t.size || 1));
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) (b === 'full' ? full : low).push(sqKey(Math.round(t.x) + dx, Math.round(t.y) + dy));
  }
  full.sort();
  low.sort();
  return { full, low, sig: full.length || low.length ? full.join(';') + '|' + low.join(';') : '' };
}

/** A small cache keyed by two lists (replaced on change, never changed in place) and a string. */
function memo2<T>() {
  const m = new WeakMap<object, WeakMap<object, Map<string, T>>>();
  return (a: object, b: object, sig: string, make: () => T): T => {
    let inner = m.get(a);
    if (!inner) m.set(a, (inner = new WeakMap()));
    let bySig = inner.get(b);
    if (!bySig) inner.set(b, (bySig = new Map()));
    let v = bySig.get(sig);
    if (v === undefined) {
      if (bySig.size > 16) bySig.clear(); // objects move: old sets are not coming back soon
      bySig.set(sig, (v = make()));
    }
    return v;
  };
}
const blockMemo = memo2<string[]>();
/** The cells that block right now: the walls, minus every door cell (a door overrides the wall under it),
 *  plus the cells of closed doors (Scene.doors), plus the squares of blocking map objects (objectCells). The same
 *  list while walls, doors and objects stay the same, so the grids below cache on it. */
export function blockingWalls(scene: Pick<Scene, 'walls' | 'doors'> & Partial<Pick<Scene, 'tokens'>>): string[] {
  const doors = scene.doors, obj = objectCells(scene);
  if (!doors?.length && !obj.sig) return scene.walls || NO_WALLS;
  return blockMemo(scene.walls || NO_WALLS, doors || NO_DOORS, obj.sig, () => {
    const doorCells = new Set((doors || []).flatMap(d => d.cells));
    const base = [...(scene.walls || NO_WALLS).filter(k => !doorCells.has(k)), ...(doors || []).filter(d => !d.open).flatMap(d => d.cells)];
    const have = new Set(base), extra: string[] = [];
    for (const k of [...obj.full, ...obj.low]) if (!have.has(k)) (have.add(k), extra.push(k));
    return [...base, ...extra];
  });
}

const lowMemo = memo2<string[]>();
/** The low cells (Scene.low: furniture painted into the map) and the squares of low map objects: they block
 *  movement and give half cover, never sight. The same list while both stay the same. */
export function lowCells(scene: Pick<Scene, 'low'> & Partial<Pick<Scene, 'tokens'>>): string[] {
  const obj = objectCells(scene);
  if (!obj.low.length) return scene.low || NO_WALLS;
  return lowMemo(scene.low || NO_WALLS, NO_DOORS, obj.sig, () => [...new Set([...(scene.low || NO_WALLS), ...obj.low])]);
}

/** The walls as a cell grid with a summed-area table (a token's whole box is checked in O(1)). Cached per
 *  blocking list (blockingWalls: walls and closed doors). */
type Cells = { cols: number; rows: number; wall: Uint8Array; sat: Int32Array };
const cellCache = new WeakMap<object, Cells>();
function cellsOf(scene: Scene): Cells {
  const { cols, rows } = scene.grid;
  const list = blockingWalls(scene);
  const old = cellCache.get(list);
  if (old && old.cols === cols && old.rows === rows) return old;
  const wall = new Uint8Array(cols * rows);
  for (const k of list) {
    const c = k.indexOf(','), x = +k.slice(0, c), y = +k.slice(c + 1);
    if (x >= 0 && y >= 0 && x < cols && y < rows) wall[y * cols + x] = 1;
  }
  const W = cols + 1, sat = new Int32Array(W * (rows + 1));
  for (let y = 0; y < rows; y++)
    for (let x = 0, run = 0; x < cols; x++) (run += wall[y * cols + x]), (sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + run);
  const out = { cols, rows, wall, sat };
  cellCache.set(list, out);
  return out;
}
/** Is the whole box (integer corner) inside the grid and free of walls? */
function boxFree(c: Cells, x: number, y: number, size: number) {
  if (x < 0 || y < 0 || x + size > c.cols || y + size > c.rows) return false;
  const W = c.cols + 1, s = c.sat;
  return s[(y + size) * W + x + size] - s[y * W + x + size] - s[(y + size) * W + x] + s[y * W + x] === 0;
}

/** The squares a token of `size` at (x, y) covers (positions may be fractional). */
export function footprint(x: number, y: number, size = 1): Sq[] {
  const out: Sq[] = [];
  for (let j = Math.floor(y + EPS); j < Math.ceil(y + size - EPS); j++)
    for (let i = Math.floor(x + EPS); i < Math.ceil(x + size - EPS); i++) out.push([i, j]);
  return out;
}

function blockedIn(c: Cells, x: number, y: number, size: number, ignore?: Set<number>) {
  if (Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(size) && !ignore) return !boxFree(c, x, y, size);
  for (let j = Math.floor(y + EPS); j < Math.ceil(y + size - EPS); j++)
    for (let i = Math.floor(x + EPS); i < Math.ceil(x + size - EPS); i++) {
      if (i < 0 || j < 0 || i >= c.cols || j >= c.rows) return true;
      const k = j * c.cols + i;
      if (c.wall[k] && !ignore?.has(k)) return true;
    }
  return false;
}

/** Does a token of `size` at (x, y) overlap a wall or stick out of the map? */
export function isBlocked(scene: Scene, x: number, y: number, size = 1) {
  return blockedIn(cellsOf(scene), x, y, size);
}

/** Can a token slide in a straight line from `from` to `to`? Walls already under it at the start don't
 *  count, so a token standing in a freshly drawn wall can still step out. */
export function segmentClear(scene: Scene, from: Pt, to: Pt, size = 1) {
  if (!blockingWalls(scene).length) return true;
  const c = cellsOf(scene);
  const ignore = new Set<number>();
  for (const [i, j] of footprint(from.x, from.y, size)) if (i >= 0 && j >= 0 && i < c.cols && j < c.rows && c.wall[j * c.cols + i]) ignore.add(j * c.cols + i);
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 0.1));
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    if (blockedIn(c, from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k, size, ignore.size ? ignore : undefined)) return false;
  }
  return true;
}

/** Feet along a path of squares: diagonals count as straight moves (5e); straight-line feet on fine scenes. */
export const pathFeet = (path: Sq[], feetPer = 5) => feetOfPath(path, feetPer);

/* ---------------------------------------------------------------- terrain */

type Terrain = { hard: (x: number, y: number, size: number) => boolean; wind: (ax: number, ay: number, bx: number, by: number, size: number) => boolean };
const terrainMemo = new WeakMap<object, { winds: unknown; cols: number; t: Terrain }>();
const NO_TERRAIN: Terrain = { hard: () => false, wind: () => false };
/** A summed-area table over "x,y" cells: is any cell of a box in the set? */
function boxSet(keys: string[], cols: number, rows: number) {
  const W = cols + 1, sat = new Int32Array(W * (rows + 1)), m = new Uint8Array(cols * rows);
  for (const k of keys) {
    const c = k.indexOf(','), x = +k.slice(0, c), y = +k.slice(c + 1);
    if (x >= 0 && y >= 0 && x < cols && y < rows) m[y * cols + x] = 1;
  }
  for (let y = 0; y < rows; y++) for (let x = 0, run = 0; x < cols; x++) (run += m[y * cols + x]), (sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + run);
  return (x: number, y: number, size: number) => {
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(cols, x + size), y1 = Math.min(rows, y + size);
    return x1 > x0 && y1 > y0 && sat[y1 * W + x1] - sat[y0 * W + x1] - sat[y1 * W + x0] + sat[y0 * W + x0] > 0;
  };
}
/** Difficult terrain and wind on the scene (spell zones: Scene.difficult, Scene.winds, set by the server). */
function terrainOf(scene: Scene): Terrain {
  if (!scene.difficult?.length && !scene.winds?.length) return NO_TERRAIN;
  const key = scene.difficult || NO_WALLS, { cols, rows } = scene.grid;
  const m = terrainMemo.get(key);
  if (m && m.winds === scene.winds && m.cols === cols) return m.t;
  const hard = scene.difficult?.length ? boxSet(scene.difficult, cols, rows) : () => false;
  const winds = (scene.winds || []).map(w => ({ at: w.at, in: boxSet(w.cells, cols, rows) }));
  const t: Terrain = {
    hard,
    // Gust of Wind: a step that ends inside the wind closer to its source
    wind: (ax, ay, bx, by, size) => winds.some(w => w.in(bx, by, size) && Math.hypot(bx - w.at[0], by - w.at[1]) < Math.hypot(ax - w.at[0], ay - w.at[1]) - 0.01),
  };
  terrainMemo.set(key, { winds: scene.winds, cols, t });
  return t;
}

/** Feet a walk along `path` costs: its length, with every step into difficult terrain (or against the wind) counted
 *  twice. What movement is charged (server/rules/core.ts walk, the move action). */
export function moveFeet(scene: Scene, path: Sq[], feetPer = scene.grid.feet || 5, size = 1) {
  const base = feetOfPath(path, feetPer), tr = terrainOf(scene);
  if (tr === NO_TERRAIN) return base;
  let extra = 0;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
    const step = feetPer === 1 ? Math.hypot(bx - ax, by - ay) / n : feetPer;
    let px = ax, py = ay;
    for (let k = 1; k <= n; k++) {
      const x = Math.round(ax + ((bx - ax) * k) / n), y = Math.round(ay + ((by - ay) * k) / n);
      if (tr.hard(x, y, size)) extra += step;
      if (tr.wind(px, py, x, y, size)) extra += step;
      px = x, py = y;
    }
  }
  return base + (feetPer === 1 ? Math.round(extra) : extra);
}

/** Feet of movement a walk along `path` uses: moveFeet, plus its length again when crawling (prone, PHB: 1 extra foot
 *  per foot, so 3 per foot in difficult terrain, not 4). The server charges this; reachable(..., crawl) agrees. */
export function moveCost(scene: Scene, path: Sq[], size = 1, crawl = false, feetPer = scene.grid.feet || 5) {
  return moveFeet(scene, path, feetPer, size) + (crawl ? feetOfPath(path, feetPer) : 0);
}

type Node = { x: number; y: number; steps: number; g: number; prev: number };
const DIRS: Sq[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Dijkstra (A* when there is a goal) over cells, 8-way, diagonals never cut a blocked corner. `g` is the
 *  cost in steps: on 5 ft squares a diagonal costs a hair more than a straight step (so equal-length paths
 *  come out straight), on fine scenes it costs sqrt 2. `maxCost` bounds g. `occupied` marks more cells a
 *  token can't stand on (e.g. enemies). The start cell is never checked. `crawl`: every step costs one more (prone). */
function search(scene: Scene, from: Pt, size: number, maxCost: number, occupied?: (x: number, y: number) => boolean, goal?: Pt, crawl = false) {
  const c = cellsOf(scene), cols = c.cols;
  const fine = scene.grid.feet === 1, diag = fine ? Math.SQRT2 : 1.001;
  const start: Node = { x: Math.round(from.x), y: Math.round(from.y), steps: 0, g: 0, prev: -1 };
  const free = (x: number, y: number) => boxFree(c, x, y, size) && !occupied?.(x, y);
  const tr = terrainOf(scene); // difficult terrain and wind: a step costs double
  const h = (n: Pt) => {
    if (!goal) return 0;
    const dx = Math.abs(n.x - goal.x), dy = Math.abs(n.y - goal.y);
    return fine ? Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy) : Math.max(dx, dy);
  };
  const id = (x: number, y: number) => y * cols + x;
  const seen = new Map<number, Node>([[id(start.x, start.y), start]]);
  const done = new Set<number>();
  const open: Node[] = [start]; // binary heap on f = g + h
  const fs: number[] = [h(start)];
  const swap = (a: number, b: number) => {
    [open[a], open[b]] = [open[b], open[a]];
    [fs[a], fs[b]] = [fs[b], fs[a]];
  };
  const push = (n: Node) => {
    let i = open.push(n) - 1;
    fs.push(n.g + h(n));
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (fs[p] <= fs[i]) break;
      swap(p, i);
      i = p;
    }
  };
  const pop = () => {
    const top = open[0], last = open.pop()!, lf = fs.pop()!;
    if (open.length) {
      open[0] = last;
      fs[0] = lf;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < open.length && fs[l] < fs[m]) m = l;
        if (r < open.length && fs[r] < fs[m]) m = r;
        if (m === i) break;
        swap(m, i);
        i = m;
      }
    }
    return top;
  };
  while (open.length) {
    const n = pop();
    const k = id(n.x, n.y);
    if (done.has(k)) continue;
    done.add(k);
    if (goal && n.x === goal.x && n.y === goal.y) break;
    for (const [dx, dy] of DIRS) {
      const x = n.x + dx, y = n.y + dy;
      if (x < 0 || y < 0 || x >= cols || y >= c.rows) continue;
      const nk = id(x, y);
      if (done.has(nk)) continue;
      const g = n.g + (dx && dy ? diag : 1) * ((tr === NO_TERRAIN ? 1 : 1 + Number(tr.hard(x, y, size)) + Number(tr.wind(n.x, n.y, x, y, size))) + Number(crawl));
      if (g > maxCost) continue;
      const old = seen.get(nk);
      if (old && old.g <= g) continue;
      if (!free(x, y)) continue;
      if (dx && dy && (!free(n.x + dx, n.y) || !free(n.x, n.y + dy))) continue;
      const m: Node = { x, y, steps: n.steps + 1, g, prev: k };
      seen.set(nk, m);
      push(m);
    }
  }
  return { seen, done, id };
}

function trace(seen: Map<number, Node>, k: number): Sq[] {
  const out: Sq[] = [];
  for (let n = seen.get(k); n; n = n.prev >= 0 ? seen.get(n.prev) : undefined) out.unshift([n.x, n.y]);
  return out;
}

/** The search's cost bound for `maxFeet`: whole steps on 5 ft squares (the 1.001 diagonals fit under the
 *  +0.5); on fine scenes the straight-line feet that still round to maxFeet. */
function costFor(scene: Scene, maxFeet?: number) {
  if (maxFeet === undefined) return Infinity;
  const feet = scene.grid.feet || 5;
  return feet === 1 ? maxFeet + 0.49 : Math.floor(maxFeet / feet + 1e-9) + 0.5;
}

/** The shortest square path for a token of `size` from `from` (rounded to its square) to the square `to`,
 *  within `maxFeet` if given; null if walls (or `occupied` squares) leave no way. Starts with `from` as given. */
export function findPath(scene: Scene, from: Pt, to: Pt, size = 1, maxFeet?: number, occupied?: (x: number, y: number) => boolean): Sq[] | null {
  const goal = { x: Math.round(to.x), y: Math.round(to.y) };
  if (goal.x < 0 || goal.y < 0 || goal.x >= scene.grid.cols || goal.y >= scene.grid.rows) return null;
  const { seen, done, id } = search(scene, from, size, costFor(scene, maxFeet), occupied, goal);
  if (!done.has(id(goal.x, goal.y))) return null;
  const path = trace(seen, id(goal.x, goal.y));
  if (path[0][0] !== from.x || path[0][1] !== from.y) path.unshift([from.x, from.y]);
  return path;
}

/** Every square a token of `size` can walk to from `from` within `maxFeet`, with the path to each and its
 *  cost in feet (`ft`). `crawl`: prone, every step costs one more (moveCost). */
export function reachable(scene: Scene, from: Pt, size = 1, maxFeet?: number, occupied?: (x: number, y: number) => boolean, crawl = false) {
  const { seen, done } = search(scene, from, size, costFor(scene, maxFeet), occupied, undefined, crawl);
  const feet = scene.grid.feet || 5, fine = feet === 1;
  return [...done].map(k => {
    const n = seen.get(k)!;
    return { x: n.x, y: n.y, steps: n.steps, ft: fine ? Math.round(n.g) : Math.round(n.g) * feet, path: () => trace(seen, k) }; // g: steps, difficult ones twice
  });
}

/* ------------------------------------------------------------- other creatures */

type Body = Pt & { size: number; side?: string; nimble?: boolean }; // nimble: Halfling Nimbleness (a Small walker)
/** 5e size steps from a token's 5 ft squares: Tiny 0, Medium 2, Large 3, Huge 4, Gargantuan 5.
 *  shortcut: one square counts as Medium (Small is one square too), read the creature's size when it matters. */
export const sizeRank = (squares: number) => (squares < 1 ? 0 : squares < 2 ? 2 : Math.min(5, Math.floor(squares) + 1));
/** Sides that fight each other (neutral fights nobody); the same rule as the server's hostile(). */
export const sidesHostile = (a?: string, b?: string) => !!a && !!b && a !== b && a !== 'neutral' && b !== 'neutral';

/** The creatures around a walker (5e): it moves through an ally's space, through a hostile creature's only when
 *  one of them is at least two sizes bigger, and never ends its move in another creature's space.
 *  `occupied` is for findPath / reachable (top-left positions it can't pass), `taken` where it can't stop.
 *  `perSquare`: cells per 5 ft square (5 on fine scenes). Halfling Nimbleness (`walker.nimble`): a Small walker moves
 *  through the space of any creature larger than it. */
export function crowd(walker: Body, others: Body[], perSquare = 1) {
  const over = (o: Body, x: number, y: number) => x < o.x + o.size && o.x < x + walker.size && y < o.y + o.size && o.y < y + walker.size;
  const rank = (cells: number) => sizeRank(cells / perSquare);
  const mine = walker.nimble && walker.size <= perSquare ? 1 : rank(walker.size); // a one-square halfling is Small
  const walls = others.filter(o => sidesHostile(walker.side, o.side) && (walker.nimble ? rank(o.size) <= mine : Math.abs(rank(o.size) - mine) < 2));
  return {
    occupied: walls.length ? (x: number, y: number) => walls.some(o => over(o, x, y)) : undefined,
    taken: (x: number, y: number) => others.some(o => over(o, x, y)),
  };
}

/** Does the straight walk from `from` to `to` cross a position `occupied` marks (sampled every quarter cell)? */
export function lineCrosses(from: Pt, to: Pt, occupied: (x: number, y: number) => boolean) {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) * 4));
  for (let i = 1; i <= n; i++) if (occupied(Math.round(from.x + ((to.x - from.x) * i) / n), Math.round(from.y + ((to.y - from.y) * i) / n))) return true;
  return false;
}
