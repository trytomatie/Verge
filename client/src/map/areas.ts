// Named areas on the DM's map (Scene.areas, shared/areas.ts): a faint outline around each area's cells (only the
// edges where a cell borders one outside it, so an L-shaped room reads as one shape) with its name in a corner.
// The DM only: players never get areas. Redrawn when the areas or the grid change.
import { Container, Graphics, Text } from 'pixi.js';
import type { Scene } from '../../../shared/types.ts';
import { unitPx } from '../../../shared/grid.ts';

const FONT = "'DotGothic16', monospace"; // the UI's pixel font (index.html loads it)
const LINE = 0xc4b5fd, FILL = 0x8b5cf6;

export class AreaLayer {
  root = new Container();
  private g = new Graphics();
  private labels = new Container();
  private sig = '';
  constructor() {
    this.root.addChild(this.g, this.labels);
  }

  update(sc: Scene, dm: boolean) {
    const sig = dm ? JSON.stringify([sc.grid, sc.areas]) : '';
    if (sig === this.sig) return;
    this.sig = sig;
    this.g.clear();
    for (const l of this.labels.removeChildren()) l.destroy();
    if (!dm || !sc.areas?.length) return;
    const { size, offsetX: ox, offsetY: oy } = sc.grid;
    const fs = Math.max(9, Math.round(unitPx(sc.grid) / 3.6));
    for (const a of sc.areas) {
      const cells = new Set(a.cells);
      let top: [number, number] | null = null;
      for (const k of a.cells) {
        const [x, y] = k.split(',').map(Number);
        if (!top || y < top[1] || (y === top[1] && x < top[0])) top = [x, y];
        this.g.rect(ox + x * size, oy + y * size, size, size);
      }
      this.g.fill({ color: FILL, alpha: 0.07 });
      for (const k of a.cells) {
        const [x, y] = k.split(',').map(Number);
        const X = ox + x * size, Y = oy + y * size;
        if (!cells.has(`${x},${y - 1}`)) this.g.moveTo(X, Y).lineTo(X + size, Y);
        if (!cells.has(`${x},${y + 1}`)) this.g.moveTo(X, Y + size).lineTo(X + size, Y + size);
        if (!cells.has(`${x - 1},${y}`)) this.g.moveTo(X, Y).lineTo(X, Y + size);
        if (!cells.has(`${x + 1},${y}`)) this.g.moveTo(X + size, Y).lineTo(X + size, Y + size);
      }
      this.g.stroke({ width: 1, color: LINE, alpha: 0.6, pixelLine: true });
      if (!top) continue;
      const label = new Text({ text: a.name, resolution: 2, style: { fontFamily: FONT, fontWeight: '700', fontSize: fs, fill: LINE, stroke: { color: 0x0c0b0f, width: 3, join: 'round' } } });
      label.alpha = 0.85;
      label.position.set(Math.round(ox + top[0] * size + 3), Math.round(oy + top[1] * size + 2));
      this.labels.addChild(label);
    }
  }

  destroy() {
    this.root.destroy({ children: true });
  }
}
