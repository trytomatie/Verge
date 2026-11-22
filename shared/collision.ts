// Collision on the map grid: walls are blocked squares (Scene.walls, "x,y"); everything else is walkable.
// Pure functions, used by the server (moves, approach, monster turns) and the client (path preview).
import type { Scene } from './types.ts';

export type Sq = [number, number];
type Pt = { x: number; y: number };

/** How far a token's box may overlap a blocked square and still count as clear (brushing an edge). */
const EPS = 0.1;

export const sqKey = (x: number, y: number) => `${x},${y}`;
const wallsOf = (scene: Scene) => new Set(scene.walls || []);

/** The squares a token of `size` at (x, y) covers (positions may be fractional). */
export function footprint(x: number, y: number, size = 1): Sq[] {
  const out: Sq[] = [];
  for (let j = Math.floor(y + EPS); j < Math.ceil(y + size - EPS); j++)
    for (let i = Math.floor(x + EPS); i < Math.ceil(x + size - EPS); i++) out.push([i, j]);
  return out;
}

function blockedIn(scene: Scene, walls: Set<string>, x: number, y: number, size: number, ignore?: Set<string>) {
  const g = scene.grid;
  return footprint(x, y, size).some(([i, j]) => {
    if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) return true;
    const k = sqKey(i, j);
    return walls.has(k) && !ignore?.has(k);
  });
}

/** Does a token of `size` at (x, y) overlap a wall or stick out of the map? */
export function isBlocked(scene: Scene, x: number, y: number, size = 1) {
  return blockedIn(scene, wallsOf(scene), x, y, size);
}

/** Can a token slide in a straight line from `from` to `to`? Walls already under it at the start don't
 *  count, so a token standing in a freshly drawn wall can still step out. */
export function segmentClear(scene: Scene, from: Pt, to: Pt, size = 1) {
  const walls = wallsOf(scene);
  if (!walls.size) return true;
  const ignore = new Set(footprint(from.x, from.y, size).map(([i, j]) => sqKey(i, j)));
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 0.1));
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    if (blockedIn(scene, walls, from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k, size, ignore)) return false;
  }
  return true;
}

/** Feet along a path of squares: diagonals count as straight moves (5e). */
export const pathFeet = (path: Sq[], feetPer = 5) =>
  path.slice(1).reduce((n, p, i) => n + Math.max(Math.abs(p[0] - path[i][0]), Math.abs(p[1] - path[i][1])), 0) * feetPer;

type Node = { x: number; y: number; steps: number; g: number; prev?: string };
const DIRS: Sq[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Dijkstra (A* when there is a goal) over squares, 8-way, diagonals never cut a blocked corner. A diagonal
 *  costs a hair more than a straight step, so equal-length paths come out straight. `occupied` marks more
 *  squares a token can't stand on (e.g. enemies). The start square is never checked. */
function search(scene: Scene, from: Pt, size: number, maxSteps: number, occupied?: (x: number, y: number) => boolean, goal?: Pt) {
  const walls = wallsOf(scene);
  const start: Node = { x: Math.round(from.x), y: Math.round(from.y), steps: 0, g: 0 };
  const free = (x: number, y: number) => !blockedIn(scene, walls, x, y, size) && !occupied?.(x, y);
  const h = (n: Pt) => (goal ? Math.max(Math.abs(n.x - goal.x), Math.abs(n.y - goal.y)) : 0);
  const seen = new Map<string, Node>([[sqKey(start.x, start.y), start]]);
  const done = new Set<string>();
  const open: Node[] = [start]; // binary heap on g + h
  const f = (n: Node) => n.g + h(n);
  const push = (n: Node) => {
    let i = open.push(n) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f(open[p]) <= f(open[i])) break;
      [open[p], open[i]] = [open[i], open[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = open[0], last = open.pop()!;
    if (open.length) {
      open[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < open.length && f(open[l]) < f(open[m])) m = l;
        if (r < open.length && f(open[r]) < f(open[m])) m = r;
        if (m === i) break;
        [open[m], open[i]] = [open[i], open[m]];
        i = m;
      }
    }
    return top;
  };
  while (open.length) {
    const n = pop();
    const k = sqKey(n.x, n.y);
    if (done.has(k)) continue;
    done.add(k);
    if (goal && n.x === goal.x && n.y === goal.y) break;
    if (n.steps >= maxSteps) continue;
    for (const [dx, dy] of DIRS) {
      const x = n.x + dx, y = n.y + dy, nk = sqKey(x, y);
      if (done.has(nk) || !free(x, y)) continue;
      if (dx && dy && (!free(n.x + dx, n.y) || !free(n.x, n.y + dy))) continue;
      const g = n.g + (dx && dy ? 1.001 : 1);
      const old = seen.get(nk);
      if (old && old.g <= g) continue;
      const m: Node = { x, y, steps: n.steps + 1, g, prev: k };
      seen.set(nk, m);
      push(m);
    }
  }
  return { seen, done };
}

function trace(seen: Map<string, Node>, x: number, y: number): Sq[] {
  const out: Sq[] = [];
  for (let n = seen.get(sqKey(x, y)); n; n = n.prev ? seen.get(n.prev) : undefined) out.unshift([n.x, n.y]);
  return out;
}

const stepsFor = (scene: Scene, maxFeet?: number) => (maxFeet === undefined ? Infinity : Math.floor(maxFeet / (scene.grid.feet || 5) + 1e-9));

/** The shortest square path for a token of `size` from `from` (rounded to its square) to the square `to`,
 *  within `maxFeet` if given; null if walls (or `occupied` squares) leave no way. Starts with `from` as given. */
export function findPath(scene: Scene, from: Pt, to: Pt, size = 1, maxFeet?: number, occupied?: (x: number, y: number) => boolean): Sq[] | null {
  const goal = { x: Math.round(to.x), y: Math.round(to.y) };
  const { seen, done } = search(scene, from, size, stepsFor(scene, maxFeet), occupied, goal);
  if (!done.has(sqKey(goal.x, goal.y))) return null;
  const path = trace(seen, goal.x, goal.y);
  if (path[0][0] !== from.x || path[0][1] !== from.y) path.unshift([from.x, from.y]);
  return path;
}

/** Every square a token of `size` can walk to from `from` within `maxFeet`, with the path to each. */
export function reachable(scene: Scene, from: Pt, size = 1, maxFeet?: number, occupied?: (x: number, y: number) => boolean) {
  const { seen, done } = search(scene, from, size, stepsFor(scene, maxFeet), occupied);
  return [...done].map(k => {
    const n = seen.get(k)!;
    return { x: n.x, y: n.y, steps: n.steps, path: () => trace(seen, n.x, n.y) };
  });
}
