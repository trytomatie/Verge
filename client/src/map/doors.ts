// Doors on the map (Scene.doors, shared/doors.ts), drawn as pixel art in one Graphics: a wooden leaf with
// plank seams, a highlight and a brass handle while closed; two posts and the leaf swung aside while open; a
// small padlock when the door is locked (players see that only once they tried it). One art pixel is 1/16 of
// a 5 ft square, so a door looks the same on normal and fine scenes; every rect is snapped to that pixel.
import type { Graphics } from 'pixi.js';
import type { Scene } from '../../../shared/types.ts';
import { doorBox } from '../../../shared/doors.ts';
import { keySet, perSquare } from '../../../shared/grid.ts';

const INK = 0x1e130a, WOOD = 0x8b5a2b, SEAM = 0x5e3b1c, LIGHT = 0xb07a40, BRASS = 0xf0c860, POST = 0x4a4650;

export function drawDoors(g: Graphics, sc: Scene, dm: boolean) {
  const { size, offsetX: ox, offsetY: oy } = sc.grid;
  const unit = size * perSquare(sc.grid), p = Math.max(1, Math.round(unit / 16));
  const snap = (v: number) => Math.round(v / p) * p;
  const walls = keySet(sc.walls || []);
  const propped = new Set(Object.values(sc.tokens).filter(t => t.prop?.door).map(t => `${t.x},${t.y}`));
  for (const d of sc.doors || []) {
    if (d.cells.some(k => propped.has(k))) continue; // its door object shows it
    const b = doorBox(d);
    const X = ox + b.x * size, Y = oy + b.y * size, W = b.w * size, H = b.h * size;
    // a vertical door (its long axis runs down): taller than wide, or a square one in a wall running up and down
    const wall = (x: number, y: number) => walls.has(`${x},${y}`);
    const upDown = wall(b.x, b.y - 1) || wall(b.x, b.y + b.h), sideways = wall(b.x - 1, b.y) || wall(b.x + b.w, b.y);
    const across = W < H || (W === H && upDown && !sideways);
    const L = across ? H : W, T = across ? W : H;
    // a rect in door space (a along the door, c across it) -> world
    const rect = (a: number, c: number, la: number, lc: number, color: number, alpha = 1) => {
      const [x, y, w, h] = across ? [X + c, Y + a, lc, la] : [X + a, Y + c, la, lc];
      g.rect(snap(x), snap(y), Math.max(p, snap(w)), Math.max(p, snap(h))).fill({ color, alpha });
    };
    const lt = Math.min(T, Math.max(2 * p, snap(unit * 0.25))); // leaf thickness
    const c0 = (T - lt) / 2; // the leaf sits in the middle of the wall's thickness
    if (dm) for (const k of d.cells) { // the DM sees which cells are door (for editing)
      const [cx, cy] = k.split(',').map(Number);
      g.rect(ox + cx * size, oy + cy * size, size, size).stroke({ width: 1, color: 0xd08a3c, alpha: 0.5, pixelLine: true });
    }
    if (!d.open) {
      rect(-p, c0 - p, L + 2 * p, lt + 2 * p, INK);
      rect(0, c0, L, lt, WOOD);
      if (lt >= 3 * p) {
        rect(0, c0, L, p, LIGHT);
        for (let a = 4 * p; a < L - p; a += 4 * p) rect(a, c0 + p, p, lt - p, SEAM);
      }
      rect(L * 0.75, c0 + lt / 2 - p / 2, p, p, BRASS);
    } else {
      // posts at both ends, the leaf turned 90 degrees on the first one, the doorway dotted
      const post = Math.max(p, Math.min(2 * p, L / 6));
      rect(-p, c0 - p, post + p, lt + 2 * p, POST);
      rect(L - post, c0 - p, post + p, lt + 2 * p, POST);
      const len = Math.min(L * 0.8, unit);
      const swing = (la: number, lc: number) => (across ? [lc, la] : [la, lc]); // the leaf runs across the door
      const [lw, lh] = swing(lt, len);
      const lx = across ? X + c0 + lt : X + post, ly = across ? Y + post : Y + c0 + lt;
      g.rect(snap(lx) - p, snap(ly) - p, snap(lw) + 2 * p, snap(lh) + 2 * p).fill({ color: INK, alpha: 0.9 });
      g.rect(snap(lx), snap(ly), Math.max(p, snap(lw)), Math.max(p, snap(lh))).fill({ color: WOOD, alpha: 0.95 });
      for (let a = post + p; a < L - post - p; a += 3 * p) rect(a, c0 + lt / 2 - p / 2, p, p, BRASS, 0.55);
    }
    if (d.locked) {
      // padlock: shackle over a brass body with a keyhole, in the middle of the door
      const s = Math.max(3 * p, snap(unit * 0.3)), cx = snap((across ? X + W / 2 : X + L / 2) - s / 2), cy = snap((across ? Y + L / 2 : Y + H / 2) - s / 2);
      g.rect(cx - p, cy - p, s + 2 * p, s + 2 * p).fill({ color: INK });
      g.rect(cx + p, cy - 2 * p, s - 2 * p, p).fill({ color: INK });
      g.rect(cx, cy, s, s).fill({ color: BRASS });
      g.rect(cx + snap(s / 2) - p / 2, cy + p, p, Math.max(p, s - 2 * p)).fill({ color: INK });
    }
  }
}
