// Spell areas that stay on the map (Scene.zones, synced by the server after every action: Spirit Guardians,
// Cloudkill as it drifts, Web, Darkness, Fog Cloud, Silence, the walls...): a translucent wash of the spell's
// colour over its cells, a stipple of brighter pixels inside and a hard pixel edge where it ends. Drawn under
// the fog and the darkness overlay, so players see only the parts they can see.
import { Graphics } from 'pixi.js';
import type { Scene } from '../../../shared/types.ts';
import { spellFxOf } from './spellfx.ts';
import { SURFACE_SPELLS } from '../../../shared/surfaces.ts';

/** Colour and strength per spell: its effect colour, with fixed looks for darkness, fog and silence. */
function lookOf(spell: string): { c: number; a: number; dots: number } {
  if (spell === 'darkness') return { c: 0x0b0614, a: 0.62, dots: 0x2a1840 };
  if (spell === 'fog cloud') return { c: 0xd9dee8, a: 0.5, dots: 0xffffff };
  if (spell === 'silence') return { c: 0x93c5fd, a: 0.12, dots: 0xdbeafe };
  const fx = spellFxOf(spell);
  return { c: fx?.c ?? 0xa78bfa, a: 0.28, dots: fx?.c2 ?? 0xffffff };
}

export class ZoneLayer {
  readonly root = new Graphics();
  private sig = '';
  private skip = false;

  /** Redraws when the zones (or the grid) changed. `surfaces`: the surfaces rule is on, so Grease shows as the
   *  grease it left (map/surfaces.ts), not as a wash. */
  update(sc: Scene, surfaces = false) {
    const g = sc.grid;
    this.skip = surfaces;
    const sig = JSON.stringify([surfaces, g.size, g.offsetX, g.offsetY, g.feet, (sc.zones || []).map(z => [z.id, z.spell, z.cells.length, z.cells[0], z.cells[z.cells.length - 1]])]);
    if (sig === this.sig) return;
    this.sig = sig;
    this.draw(sc);
  }

  private draw(sc: Scene) {
    const G = this.root, g = sc.grid, u = g.size, fine = g.feet === 1;
    G.clear();
    for (const z of sc.zones || []) {
      if (this.skip && SURFACE_SPELLS[z.spell]?.looks) continue;
      const { c, a, dots } = lookOf(z.spell);
      const set = new Set(z.cells);
      const rows = new Map<number, number[]>();
      for (const k of z.cells) {
        const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
        (rows.get(y) || rows.set(y, []).get(y)!).push(x);
      }
      // the wash: one rectangle per run of cells in a row
      for (const [y, xs] of rows) {
        xs.sort((p, q) => p - q);
        for (let i = 0; i < xs.length; ) {
          let j = i;
          while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
          G.rect(g.offsetX + xs[i] * u, g.offsetY + y * u, (j - i + 1) * u, u);
          i = j + 1;
        }
      }
      G.fill({ color: c, alpha: a });
      // a stipple of brighter pixels (5 ft squares only: fine cells are too small for it)
      if (!fine) {
        const p = Math.max(2, Math.round(u / 10));
        for (const k of z.cells) {
          const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
          const ox = g.offsetX + x * u, oy = g.offsetY + y * u, odd = (x + y) % 2;
          for (const [fx, fy] of odd ? [[0.25, 0.25], [0.75, 0.75]] : [[0.75, 0.25], [0.25, 0.75]]) G.rect(Math.round(ox + fx * u), Math.round(oy + fy * u), p, p);
        }
        G.fill({ color: dots, alpha: Math.min(0.6, a + 0.25) });
      }
      // the edge: a hard line on every side where the area stops
      const w = Math.max(2, Math.round(u / (fine ? 2 : 16)));
      for (const k of z.cells) {
        const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
        const ox = g.offsetX + x * u, oy = g.offsetY + y * u;
        if (!set.has(`${x},${y - 1}`)) G.rect(ox, oy, u, w);
        if (!set.has(`${x},${y + 1}`)) G.rect(ox, oy + u - w, u, w);
        if (!set.has(`${x - 1},${y}`)) G.rect(ox, oy, w, u);
        if (!set.has(`${x + 1},${y}`)) G.rect(ox + u - w, oy, w, u);
      }
      G.fill({ color: c, alpha: Math.min(0.9, a + 0.45) });
    }
  }

  destroy() {
    this.root.destroy();
  }
}
