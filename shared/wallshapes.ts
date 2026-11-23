// The DM's wall line and rectangle tools (client/src/map/wallshape.ts): which cells a line, polyline or box
// fills. Lines go through the same 4-connected rasteriser as the AI's set_walls shapes (shared/doors.ts
// lineCells / shapeCells), so a wall line drawn by hand and one the AI places are the same cells. A thickness
// above 1 (fine scenes: the 5 / 15 ft brush) stamps a square of that many cells, centred, on every cell.
import { lineCells, shapeCells } from './doors.ts';

export type Pt = readonly [number, number];

/** `to` snapped to the nearest 0 / 45 / 90 degree direction from `from` (Shift while drawing). */
export function snap45(from: Pt, to: Pt): Pt {
  const dx = to[0] - from[0], dy = to[1] - from[1], ax = Math.abs(dx), ay = Math.abs(dy);
  const TAN = Math.tan(Math.PI / 8); // 22.5 degrees: halfway between straight and diagonal
  if (ay <= ax * TAN) return [to[0], from[1]];
  if (ax <= ay * TAN) return [from[0], to[1]];
  const d = Math.round((ax + ay) / 2);
  return [from[0] + Math.sign(dx) * d, from[1] + Math.sign(dy) * d];
}

/** A square box with `from` as one corner and `to` setting the other corner's direction (Shift on a box). */
export function snapSquare(from: Pt, to: Pt): Pt {
  const dx = to[0] - from[0], dy = to[1] - from[1], d = Math.max(Math.abs(dx), Math.abs(dy));
  return [from[0] + (dx < 0 ? -d : d), from[1] + (dy < 0 ? -d : d)];
}

/** Every cell of `cells` grown to a size x size square around it (size 1: the cells themselves), inside the grid. */
function thicken(cells: Iterable<Pt>, size: number, cols: number, rows: number): string[] {
  const r = Math.floor(Math.max(1, size) / 2), out = new Set<string>();
  for (const [x, y] of cells)
    for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) if (i >= 0 && j >= 0 && i < cols && j < rows) out.add(`${i},${j}`);
  return [...out];
}

/** The cells of a line through `pts` (two points: one segment, more: a polyline), `size` cells thick. */
export function wallLineCells(pts: Pt[], size: number, cols: number, rows: number): string[] {
  if (!pts.length) return [];
  const line: Pt[] = pts.length === 1 ? [pts[0]] : [];
  for (let i = 1; i < pts.length; i++) line.push(...lineCells(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
  return thicken(line, size, cols, rows);
}

/** The cells of a box with corners `a` and `b` (both included): its outline, or filled; `size` cells thick. */
export function wallRectCells(a: Pt, b: Pt, size: number, filled: boolean, cols: number, rows: number): string[] {
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
  const box = shapeCells({ x, y, w: Math.abs(a[0] - b[0]) + 1, h: Math.abs(a[1] - b[1]) + 1, outline: !filled }, cols, rows);
  if (typeof box === 'string') return []; // outside the grid
  return size <= 1 ? box : thicken(box.map(k => k.split(',').map(Number) as unknown as Pt), size, cols, rows);
}
