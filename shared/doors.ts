// Doors on a scene (Scene.doors): groups of cells that block like a wall while closed and block nothing
// while open (collision.ts blockingWalls, used by moves, paths, sight, light and fog). A door cell overrides
// a wall on the same cell, so a door can be dropped into a wall line. Doors are few, so they go over the
// wire as they are (no run-length packing like walls).
//
// Who may do what (server/rules/doors.ts): a player opens and closes a door within 5 ft of their PC (a free
// object interaction, on their turn in a fight); a locked door doesn't open for them, and from then on they
// know it is locked (Door.known); the DM opens, closes, locks and unlocks any door, any time.
import type { Door, Scene, Token } from './types.ts';
import { boxFeet, nearFt } from './grid.ts';

type Box = Pick<Token, 'x' | 'y' | 'size'>;

const xy = (k: string) => {
  const c = k.indexOf(',');
  return [+k.slice(0, c), +k.slice(c + 1)] as const;
};

/** The door on cell (x, y), if any. */
export const doorAt = (sc: Pick<Scene, 'doors'>, x: number, y: number): Door | undefined => {
  const k = `${x},${y}`;
  return sc.doors?.find(d => d.cells.includes(k));
};

/** A door's bounding box in cells. */
export function doorBox(d: Door) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of d.cells) {
    const [x, y] = xy(k);
    x0 = Math.min(x0, x), y0 = Math.min(y0, y), x1 = Math.max(x1, x), y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Feet between a token's box and the nearest cell of a door (edge to edge, the scene's distance rule). */
export function doorGap(sc: Scene, d: Door, t: Box): number {
  let best = Infinity;
  for (const k of d.cells) {
    const [x, y] = xy(k);
    best = Math.min(best, boxFeet({ x: Math.round(t.x), y: Math.round(t.y), size: t.size || 1 }, { x, y, size: 1 }, sc.grid.feet || 5));
  }
  return best;
}

/** The doors within reach of a token (5 ft: next to it), nearest first. */
export function doorsNear(sc: Scene, t: Box): Door[] {
  const near = nearFt(sc.grid);
  return (sc.doors || []).map(d => ({ d, g: doorGap(sc, d, t) })).filter(x => x.g <= near).sort((a, b) => a.g - b.g).map(x => x.d);
}

/** Does any token overlap one of the door's cells (then it can't close)? */
export function doorBlocked(sc: Scene, d: Door): boolean {
  const cells = d.cells.map(xy);
  return Object.values(sc.tokens).some(t => !t.loot && !t.prop && cells.some(([x, y]) => x >= Math.floor(t.x + 0.1) && x < Math.ceil(t.x + (t.size || 1) - 0.1) && y >= Math.floor(t.y + 0.1) && y < Math.ceil(t.y + (t.size || 1) - 0.1)));
}

/** What players may know of the doors: the lock only once they have tried it (Door.known). */
export function playerDoors(doors: Door[] | undefined): Door[] | undefined {
  if (!doors?.length) return doors;
  return doors.map(d => (d.locked && !d.known ? { id: d.id, cells: d.cells, ...(d.open ? { open: true } : {}) } : d));
}

/**
 * Adds and removes door cells, then regroups: touching door cells (8-way) form one door, so a brush stroke or
 * a line becomes one door and a door painted next to another joins it (double doors open together). A group
 * keeps the id and state of the old door that had most of its cells (a door split in two: the bigger part keeps
 * the id); a new group is closed. `state` applies to every group that got added cells. Returns a new list.
 */
export function editDoors(old: Door[] | undefined, add: string[], remove: string[], state: { open?: boolean; locked?: boolean }, newId: () => string): Door[] {
  const owner = new Map<string, Door>();
  for (const d of old || []) for (const k of d.cells) owner.set(k, d);
  const cells = new Set(owner.keys());
  for (const k of add) cells.add(k);
  for (const k of remove) cells.delete(k);
  const added = new Set(add.filter(k => cells.has(k)));
  const out: Door[] = [], used = new Set<string>();
  const left = new Set(cells);
  for (const k0 of [...cells].sort(byCell)) {
    if (!left.delete(k0)) continue;
    const group = [k0];
    for (let i = 0; i < group.length; i++) {
      const [x, y] = xy(group[i]);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (left.delete(`${x + dx},${y + dy}`)) group.push(`${x + dx},${y + dy}`);
    }
    const votes = new Map<Door, number>();
    for (const k of group) {
      const o = owner.get(k);
      if (o) votes.set(o, (votes.get(o) || 0) + 1);
    }
    const best = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
    const id = best && !used.has(best.id) ? best.id : newId();
    used.add(id);
    const d: Door = { id, cells: group.sort(byCell) };
    let open = best?.open, locked = best?.locked;
    if (group.some(k => added.has(k))) {
      if (state.open !== undefined) open = state.open;
      if (state.locked !== undefined) locked = state.locked;
    }
    if (open) d.open = true;
    if (locked) d.locked = true;
    if (locked && best?.known) d.known = true;
    out.push(d);
  }
  return out;
}

const byCell = (a: string, b: string) => {
  const [ax, ay] = xy(a), [bx, by] = xy(b);
  return ay - by || ax - bx;
};

/* ------------------------------------------------------------------ shapes */

/** A shape of cells, as the AI and the DM tools give them: "x,y" one cell; "x1,y1-x2,y2[-x3,y3...]" a line
 *  through those points (4-connected: no diagonal gaps, so a wall drawn this way also seals sight);
 *  {x, y, w, h} a filled rectangle, with outline=true only its border (a room's walls). */
export type CellShape = string | { x: number; y: number; w?: number; h?: number; outline?: boolean };

/** The cells of a 4-connected line from (x0, y0) to (x1, y1), both ends included. */
export function lineCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const nx = Math.abs(x1 - x0), ny = Math.abs(y1 - y0), sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
  const out: [number, number][] = [[x0, y0]];
  let x = x0, y = y0;
  for (let ix = 0, iy = 0; ix < nx || iy < ny; ) {
    // step along the axis whose next grid line the true line crosses first (ties: y)
    if ((1 + 2 * ix) * ny < (1 + 2 * iy) * nx) (x += sx), ix++;
    else (y += sy), iy++;
    out.push([x, y]);
  }
  return out;
}

const MAX_SHAPE = 250_000;

/** Cells "x,y" of one shape, clipped to the grid; a string error when the shape can't be read. */
export function shapeCells(shape: CellShape, cols: number, rows: number): string[] | string {
  const out = new Set<string>();
  const put = (x: number, y: number) => x >= 0 && y >= 0 && x < cols && y < rows && out.add(`${x},${y}`);
  if (typeof shape === 'string') {
    const pts = shape.split('-').map(p => /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(p));
    if (!pts.length || pts.some(m => !m)) return `Can't read "${shape}": a cell is "x,y", a line "x1,y1-x2,y2" (more points for a polyline)`;
    const p = pts.map(m => [+m![1], +m![2]] as const);
    if (p.length === 1) put(p[0][0], p[0][1]);
    for (let i = 1; i < p.length; i++) for (const [x, y] of lineCells(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1])) put(x, y);
  } else {
    const { x, y } = shape, w = Math.max(1, Math.round(shape.w ?? 1)), h = Math.max(1, Math.round(shape.h ?? 1));
    if (![x, y, w, h].every(Number.isFinite)) return 'A rectangle is {x, y, w, h} in cells';
    if (w * h > MAX_SHAPE * 4) return 'That rectangle is too big';
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) if (!shape.outline || i === 0 || j === 0 || i === w - 1 || j === h - 1) put(x + i, y + j);
  }
  if (out.size > MAX_SHAPE) return 'That shape is too big';
  if (!out.size) return `${JSON.stringify(shape)} is not inside the ${cols}x${rows} grid (x 0-${cols - 1}, y 0-${rows - 1})`;
  return [...out];
}

/** Every shape's cells (one list per shape), or the first error. */
export function shapesCells(shapes: CellShape[] | undefined, cols: number, rows: number): string[][] | string {
  const out: string[][] = [];
  for (const s of shapes || []) {
    const c = shapeCells(s, cols, rows);
    if (typeof c === 'string') return c;
    out.push(c);
  }
  return out;
}
