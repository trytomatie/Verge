// How a map's overlay (Scene.map.over: whole walls, top and face, cut from the map) is split for drawing: one piece
// per 5 ft square that has any opaque pixel, each sorted with the tokens by depth. A piece's depth is the wall's base
// line: the lowest pixel of the wall below it in the same pixel column (where the face meets the floor). A token
// whose square ends above that line is behind the wall and hidden by it; one below it is in front. A long wall
// running north-south has its base far south, so the depth is capped at two squares below the piece: a token beside
// such a wall is not tucked behind it. Units are grid cells, like a token's zIndex (tokens.ts: dy + size); tokens
// win ties.
import { perSquare } from '../../../shared/grid.ts';

export interface OverPiece {
  x: number; // px in the overlay picture (= world px)
  y: number;
  w: number;
  h: number;
  z: number; // zIndex among the tokens
  cell: [number, number]; // the grid cell that decides whether the piece shows (fog, vision)
}

type G = { size: number; offsetX: number; offsetY: number; feet: number; cols: number; rows: number };

const solid = (v: number) => v > 8;

/** The pieces of a w x h overlay whose alpha channel is `alpha` (one byte per pixel). */
export function overPieces(alpha: ArrayLike<number>, w: number, h: number, grid: G): OverPiece[] {
  const k = perSquare(grid), S = grid.size * k, ox = grid.offsetX, oy = grid.offsetY;
  // base[i]: for a solid pixel, the y just below the end of its solid run down the column
  const base = new Int32Array(w * h);
  for (let x = 0; x < w; x++) {
    let end = 0;
    for (let y = h - 1; y >= 0; y--) {
      if (!solid(alpha[y * w + x])) continue;
      if (y === h - 1 || !solid(alpha[(y + 1) * w + x])) end = y + 1;
      base[y * w + x] = end;
    }
  }
  const out: OverPiece[] = [];
  for (let r = Math.floor(-oy / S); oy + r * S < h; r++)
    for (let c = Math.floor(-ox / S); ox + c * S < w; c++) {
      const x0 = Math.max(0, Math.round(ox + c * S)), y0 = Math.max(0, Math.round(oy + r * S));
      const x1 = Math.min(w, Math.round(ox + (c + 1) * S)), y1 = Math.min(h, Math.round(oy + (r + 1) * S));
      if (x1 <= x0 || y1 <= y0) continue;
      let low = -1;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (solid(alpha[y * w + x])) low = Math.max(low, base[y * w + x]);
      if (low < 0) continue;
      const mid = Math.floor(k / 2);
      const z = Math.min((low - oy) / grid.size, (r + 3) * k); // cells; capped two squares below the piece
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, z: z - 0.001, cell: [c * k + mid, r * k + mid] });
    }
  return out;
}
