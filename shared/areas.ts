// Named areas of a scene (Scene.areas): "the bar", "the ridge", "the cellar door". A set of cells the DM or the
// AI marks so both can talk about places by name: the AI's map in words (server/mapwords.ts) says who stands
// where, prepared fights (server/encounters.ts) place monsters in an area and start when a PC walks in, and
// move_token can take an area as its target. DM-only: players never get them (server/view.ts).
import type { Area, Scene, Token } from './types.ts';
import { footprint, isBlocked } from './collision.ts';
import { keySet } from './grid.ts';
import { arrivalSquares } from './scenes.ts';

type Box = Pick<Token, 'x' | 'y' | 'size'>;
const NONE: Area[] = [];

const xy = (k: string) => {
  const c = k.indexOf(',');
  return [+k.slice(0, c), +k.slice(c + 1)] as const;
};
// case, spaces and punctuation don't matter ("The Bar" = "the bar" = "thebar")
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The area with this id or name (case and punctuation ignored; a unique prefix will do). */
export function areaOf(sc: Pick<Scene, 'areas'> | undefined, q: string | undefined): Area | undefined {
  const list = sc?.areas || NONE, n = norm(String(q ?? ''));
  if (!n) return undefined;
  const hit = list.find(a => a.id === q) || list.find(a => norm(a.name) === n);
  if (hit) return hit;
  let pre = list.filter(a => norm(a.name).startsWith(n));
  if (!pre.length) pre = list.filter(a => norm(a.name).includes(n)); // "bar" finds "the bar"
  return pre.length === 1 ? pre[0] : undefined;
}

/** Does any cell of the token's box lie in the area? */
export function boxInArea(a: Area, b: Box): boolean {
  const cells = keySet(a.cells);
  return footprint(Math.round(b.x), Math.round(b.y), b.size).some(([x, y]) => cells.has(`${x},${y}`));
}

/** The areas a token stands in (any part of it). */
export const areasAt = (sc: Pick<Scene, 'areas'>, b: Box): Area[] => (sc.areas || NONE).filter(a => boxInArea(a, b));

/** The area's bounding box as text: "12,3-18,9" (or "4,5" for one cell). */
export function areaSpan(a: Area): string {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of a.cells) {
    const [x, y] = xy(k);
    x0 = Math.min(x0, x), y0 = Math.min(y0, y), x1 = Math.max(x1, x), y1 = Math.max(y1, y);
  }
  return x0 === x1 && y0 === y1 ? `${x0},${y0}` : `${x0},${y0}-${x1},${y1}`;
}

/** Where tokens of these sizes go in a set of cells: each on a free spot (no wall, no other token in `taken`),
 *  wholly inside the cells if it fits, else with its top-left cell inside, else the nearest free spot around
 *  (walking from the cells' middle, like the party arriving on a scene). `ordered`: try the cells in the given
 *  order (cells the DM picked one by one); otherwise from the middle outward. */
export function spotsIn(sc: Scene, cells: string[], sizes: number[], taken: Box[] = [], ordered = false): { x: number; y: number }[] {
  const pts = cells.map(xy);
  if (!pts.length) return sizes.map(() => ({ x: 0, y: 0 }));
  const cx = pts.reduce((n, p) => n + p[0], 0) / pts.length, cy = pts.reduce((n, p) => n + p[1], 0) / pts.length;
  const order = ordered ? pts : [...pts].sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
  const inside = new Set(cells), boxes = [...taken];
  const overlaps = (x: number, y: number, s: number) => boxes.some(b => x < b.x + b.size && b.x < x + s && y < b.y + b.size && b.y < y + s);
  const free = (x: number, y: number, s: number) => !isBlocked(sc, x, y, s) && !overlaps(x, y, s);
  const whole = (x: number, y: number, s: number) => footprint(x, y, s).every(([i, j]) => inside.has(`${i},${j}`));
  return sizes.map(size => {
    const p = order.find(([x, y]) => whole(x, y, size) && free(x, y, size)) || order.find(([x, y]) => free(x, y, size));
    const spot = p ? { x: p[0], y: p[1] } : arrivalSquares({ ...sc, entry: `${Math.round(cx)},${Math.round(cy)}` }, [size], boxes)[0];
    boxes.push({ ...spot, size });
    return spot;
  });
}

/** Drops cells outside the grid from the scene's areas and its prepared fights' groups (a smaller grid);
 *  an area left without cells goes. */
export function clipAreas(sc: Scene, keep: (k: string) => boolean) {
  if (sc.areas) {
    sc.areas = sc.areas.map(a => ({ ...a, cells: a.cells.filter(keep) })).filter(a => a.cells.length);
    if (!sc.areas.length) delete sc.areas;
  }
  for (const e of sc.encounters || []) for (const g of e.groups) if (g.cells) g.cells = g.cells.filter(keep);
}
