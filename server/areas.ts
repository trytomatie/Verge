// Named areas (Scene.areas, shared/areas.ts): the DM's area tool and the AI's set_area / remove_area.
//   area {scene?, id? | name, cells?, add?, remove?, rename?}: an area found by id or name gets its cells set
//     (`cells`), added to or taken away; `rename` renames it. Otherwise a new area `name` with `cells` / `add`.
//     An area left without cells goes.
//   areaRemove {scene?, id}: id or name.
// DM side only; players never see areas (server/view.ts). One action = one undo step.
import type { Area, Id, Scene } from '../shared/types.ts';
import { isDmSide, newId, refuse, scene, type Handler } from './table.ts';

const MAX_NAME = 40;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Cells "x,y" inside the grid, normalised and without repeats; null when anything is off. */
function cellsIn(sc: Scene, list: unknown): string[] | null {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return null;
  const out = new Set<string>();
  for (const k of list) {
    const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(String(k));
    if (!m || +m[1] >= sc.grid.cols || +m[2] >= sc.grid.rows) return null;
    out.add(`${+m[1]},${+m[2]}`);
  }
  return [...out];
}

/** The area with exactly this id or name (no prefixes: "the bar" must not edit "the barn"). */
const exact = (sc: Scene, q: unknown) => {
  const n = norm(String(q ?? ''));
  return n ? sc.areas?.find(a => a.id === q || norm(a.name) === n) : undefined;
};
const sceneOf = (s: Parameters<Handler>[0]['state'], id?: Id) => (id ? s.scenes[id] : scene(s));
/** A prepared fight still waiting that uses this area (to place monsters, or as its trigger). */
const usedBy = (sc: Scene, a: Area) => sc.encounters?.find(e => !e.done && (e.groups.some(g => g.area === a.id) || (e.trigger && 'area' in e.trigger && e.trigger.area === a.id)));

export const areaHandlers: Record<string, Handler> = {
  area(ctx, a: { scene?: Id; id?: Id; name?: string; cells?: string[]; add?: string[]; remove?: string[]; rename?: string }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = sceneOf(ctx.state, a.scene);
    if (!sc) return 'No such scene';
    const set = a.cells === undefined ? undefined : cellsIn(sc, a.cells), add = cellsIn(sc, a.add), remove = cellsIn(sc, a.remove);
    if (set === null || !add || !remove) return refuse('err.area.cells', { cols: sc.grid.cols, rows: sc.grid.rows });
    const nameOk = (n: string, self?: Area) => {
      const name = n.trim().slice(0, MAX_NAME);
      if (!norm(name)) return refuse('err.area.name');
      if (sc.areas?.some(x => x !== self && norm(x.name) === norm(name))) return refuse('err.area.taken', { name });
      return { name };
    };
    let area = exact(sc, a.id) || exact(sc, a.name);
    if (!area) {
      const n = nameOk(String(a.name ?? ''));
      if (typeof n === 'string') return n;
      const cells = [...new Set([...(set || []), ...add])].filter(k => !remove.includes(k));
      if (!cells.length) return refuse('err.area.empty');
      area = { id: newId('a'), name: n.name, cells };
      sc.areas = [...(sc.areas || []), area];
      return { data: { area: area.id, name: area.name, cells: cells.length } };
    }
    const cells = new Set(set ?? area.cells);
    for (const k of add) cells.add(k);
    for (const k of remove) cells.delete(k);
    const next: Area = { ...area, cells: [...cells] };
    if (a.rename !== undefined) {
      const n = nameOk(String(a.rename), area);
      if (typeof n === 'string') return n;
      next.name = n.name;
    }
    if (!next.cells.length) return areaHandlers.areaRemove(ctx, { scene: sc.id, id: area.id });
    sc.areas = sc.areas!.map(x => (x === area ? next : x)); // replaced, never changed in place (keySet caches the list)
    return { data: { area: next.id, name: next.name, cells: next.cells.length } };
  },

  areaRemove(ctx, a: { scene?: Id; id: Id }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = sceneOf(ctx.state, a.scene);
    if (!sc) return 'No such scene';
    const area = exact(sc, a.id);
    if (!area) return refuse('err.area.none', { name: String(a.id ?? '') });
    const fight = usedBy(sc, area);
    if (fight) return refuse('err.area.used', { name: area.name, fight: fight.name });
    sc.areas = sc.areas!.filter(x => x !== area);
    if (!sc.areas.length) delete sc.areas;
    return { data: { removed: area.name } };
  },
};
