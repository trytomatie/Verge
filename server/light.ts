// Light on a scene (shared/vision.ts does the seeing): the DM sets the light level and places or removes
// light sources (lamps, braziers, a campfire). Creatures carrying a torch or lantern light themselves.
import type { Id } from '../shared/types.ts';
import { isDmSide, newId, refuse, scene, type Handler } from './table.ts';

const LEVELS = ['bright', 'dim', 'dark'];

export const lightHandlers: Record<string, Handler> = {
  /** { scene?, level?, add?: {x, y, bright?, dim?}, remove?: light id or "x,y", toggle?: ["x,y"], clear? } */
  light(ctx, a: { scene?: Id; level?: string; add?: { x: number; y: number; bright?: number; dim?: number }; remove?: string; toggle?: string[]; clear?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = a.scene ? ctx.state.scenes[a.scene] : scene(ctx.state);
    if (!sc) return 'No such scene';
    if (a.level !== undefined) {
      if (!LEVELS.includes(a.level)) return 'level is bright, dim or dark';
      sc.light = a.level === 'bright' ? undefined : (a.level as 'dim' | 'dark');
    }
    if (a.clear) sc.lights = undefined;
    if (a.remove !== undefined) {
      const before = sc.lights?.length || 0;
      sc.lights = (sc.lights || []).filter(l => l.id !== a.remove && `${l.x},${l.y}` !== a.remove);
      if (sc.lights.length === before) return 'No light there';
    }
    // the DM's light brush: a square with a light loses it, one without gets a torch-like light
    for (const k of Array.isArray(a.toggle) ? a.toggle : []) {
      const [x, y] = String(k).split(',').map(Number);
      if (!(x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows)) continue;
      const had = (sc.lights || []).some(l => l.x === x && l.y === y);
      sc.lights = had ? sc.lights!.filter(l => l.x !== x || l.y !== y) : [...(sc.lights || []), { id: newId('l'), x, y, bright: 20, dim: 20 }];
    }
    if (a.add) {
      const x = Math.round(Number(a.add.x)), y = Math.round(Number(a.add.y));
      if (!(x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows)) return `The light must be inside the ${sc.grid.cols}x${sc.grid.rows} grid`;
      const bright = Math.max(0, Math.min(120, Number(a.add.bright ?? 20))), dim = Math.max(0, Math.min(120, Number(a.add.dim ?? bright)));
      (sc.lights ??= []).push({ id: newId('l'), x, y, bright, dim });
    }
    if (!sc.lights?.length) sc.lights = undefined;
    return { data: { level: sc.light || 'bright', lights: sc.lights?.length || 0 } };
  },
};
