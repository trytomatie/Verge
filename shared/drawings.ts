// Map drawings and measuring, shared by the server (validation, server/drawings.ts) and the map renderer
// (client/src/map/drawings.ts): the palette, the limits, the 5e template shapes and the distance rule.
// Everything is in squares (0,0 = the grid's top left corner); a square is `feet` feet.
import type { Drawing } from './types.ts';
import { cellFeet } from './grid.ts';

/** The pixel palette: parchment white, ink, blood, ember, gold, moss, sky, arcane. */
export const PALETTE = ['#f1e7cf', '#1b1a20', '#d9473f', '#ef8f2f', '#f2cf4a', '#5fbf5a', '#4f9fdf', '#a26be0'] as const;
export const KINDS = ['pen', 'line', 'rect', 'circle', 'text', 'template'] as const;
export const TEMPLATES = ['sphere', 'cube', 'cone', 'line'] as const;
export const WIDTHS = [1, 2, 3, 5] as const; // sprite pixels (a square is 40)
export const LIMITS = { perScene: 300, penPoints: 500, text: 120, sizeFt: [5, 300] as const };

/** Distance in feet from the square under a to the square under b: 5e grid counting, diagonals cost the
 *  same as straight steps (the engine's movement rule, server/table.ts `feet`). */
export function measureFeet(ax: number, ay: number, bx: number, by: number, feet = 5) {
  return cellFeet(Math.floor(bx) - Math.floor(ax), Math.floor(by) - Math.floor(ay), feet); // straight-line feet on fine scenes
}

/** A template's size from a drag: whole multiples of 5 ft, at least 5. */
export const dragFeet = (dx: number, dy: number, feet = 5) => Math.max(5, Math.round((Math.hypot(dx, dy) * feet) / 5) * 5);

/** What to draw, in squares: an outline polygon (closed), an open polyline, a circle or an ellipse. */
export type Outline =
  | { poly: number[] }
  | { path: number[] }
  | { circle: [number, number, number] }
  | { ellipse: [number, number, number, number] }
  | { text: [number, number] };

/** The shape of a drawing. Templates: sphere = radius from the start point, cube = a square of side
 *  sizeFt with a corner on the start point toward the end point, cone = as wide as it is far, line = 5 ft wide. */
export function outlineOf(d: Pick<Drawing, 'kind' | 'pts' | 'shape' | 'sizeFt'>, feet = 5): Outline {
  const p = d.pts;
  const [x0, y0, x1 = x0, y1 = y0] = p;
  switch (d.kind) {
    case 'pen': return { path: p };
    case 'line': return { path: [x0, y0, x1, y1] };
    case 'rect': return { poly: [x0, y0, x1, y0, x1, y1, x0, y1] };
    case 'circle': return { ellipse: [(x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2] };
    case 'text': return { text: [x0, y0] };
  }
  const L = (d.sizeFt || 5) / feet;
  if (d.shape === 'sphere') return { circle: [x0, y0, L] };
  if (d.shape === 'cube') {
    const sx = x1 < x0 ? -1 : 1, sy = y1 < y0 ? -1 : 1;
    return { poly: [x0, y0, x0 + sx * L, y0, x0 + sx * L, y0 + sy * L, x0, y0 + sy * L] };
  }
  let ux = x1 - x0, uy = y1 - y0;
  const len = Math.hypot(ux, uy);
  if (len < 1e-6) (ux = 1), (uy = 0); // no direction yet: point right
  else (ux /= len), (uy /= len);
  const ex = x0 + ux * L, ey = y0 + uy * L;
  if (d.shape === 'cone') return { poly: [x0, y0, ex - uy * L / 2, ey + ux * L / 2, ex + uy * L / 2, ey - ux * L / 2] };
  const h = 5 / feet / 2; // line: 5 ft wide
  return { poly: [x0 - uy * h, y0 + ux * h, ex - uy * h, ey + ux * h, ex + uy * h, ey - ux * h, x0 + uy * h, y0 - ux * h] };
}

const segDist = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const k = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - ax - k * dx, py - ay - k * dy);
};
const inPoly = (x: number, y: number, p: number[]) => {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
  return inside;
};

/** Is the point (squares) on the drawing, within `tol` squares? Filled shapes (templates) count inside too;
 *  text counts in a box of about `textW` squares to its right. */
export function hitDrawing(d: Drawing, x: number, y: number, tol: number, feet = 5, textW = 2): boolean {
  const o = outlineOf(d, feet);
  if ('text' in o) return x >= o.text[0] - tol && x <= o.text[0] + textW && Math.abs(y - o.text[1]) <= 0.4 + tol;
  if ('circle' in o) {
    const r = Math.hypot(x - o.circle[0], y - o.circle[1]);
    return d.kind === 'template' ? r <= o.circle[2] + tol : Math.abs(r - o.circle[2]) <= tol;
  }
  if ('ellipse' in o) {
    const [cx, cy, rx, ry] = o.ellipse;
    const k = Math.hypot((x - cx) / Math.max(rx, 1e-6), (y - cy) / Math.max(ry, 1e-6));
    return Math.abs(k - 1) * Math.min(rx, ry) <= tol || (rx < tol && ry < tol && Math.hypot(x - cx, y - cy) <= tol);
  }
  const p = 'poly' in o ? [...o.poly, o.poly[0], o.poly[1]] : o.path;
  if ('poly' in o && d.kind === 'template' && inPoly(x, y, o.poly)) return true;
  if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= tol;
  for (let i = 0; i + 3 < p.length; i += 2) if (segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= tol) return true;
  return false;
}

/** Drops pen points closer than `min` squares to the last kept one (the stroke stays small on the wire). */
export function thinPoints(pts: number[], min = 0.08): number[] {
  const out = pts.slice(0, 2);
  for (let i = 2; i + 1 < pts.length; i += 2)
    if (Math.hypot(pts[i] - out[out.length - 2], pts[i + 1] - out[out.length - 1]) >= min || i + 2 >= pts.length) out.push(pts[i], pts[i + 1]);
  return out;
}
