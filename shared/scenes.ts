// Scene helpers shared by the DM's scene editor and the server: fitting a grid on a map picture and
// auto-wall suggestions sampled from it. Pure functions (no DOM), tested in tests/scenes.test.ts.
import type { Scene } from './types.ts';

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
