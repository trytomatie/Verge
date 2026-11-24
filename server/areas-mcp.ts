// The AI's named areas (spread into server/mcp.ts): set_area marks or changes an area ("the bar", "the ridge")
// with the same cell shapes as set_walls, remove_area takes one away. Areas are DM-only (players never see
// them); look_at_table lists them and says who stands in which.
import { z } from 'zod';
import type { GameState, Scene, Token } from '../shared/types.ts';
import { shapesCells, type CellShape } from '../shared/doors.ts';
import { areaOf, areaSpan, spotsIn } from '../shared/areas.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;

const SHAPE = z.union([z.string(), z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int().optional(), h: z.number().int().optional(), outline: z.boolean().optional() })]);
const SHAPES = z.array(SHAPE);

/** "Areas: the bar (12,3-18,9, 49 squares); ..." for look_at_table, or '' when the scene has none. */
export function areaLine(sc: Scene): string {
  if (!sc.areas?.length) return '';
  const unit = sc.grid.feet === 1 ? 'cells' : 'squares';
  return `Areas (DM-only; set_area / remove_area): ${sc.areas.map(a => `${a.name} (${areaSpan(a)}, ${a.cells.length} ${unit})`).join('; ')}`;
}

/** Where a token goes when it moves into a named area of the active scene: a free spot in it, nearest its
 *  middle (shared/areas.ts spotsIn), or a refusal naming the areas there are. */
export function areaSpot(s: GameState, t: Token, name: string): { x: number; y: number } | string {
  const sc = s.scenes[s.activeScene];
  const ar = areaOf(sc, name);
  if (!sc || !ar) return `No area "${name}" (have: ${sc?.areas?.map(a => a.name).join(', ') || 'none; set_area marks one'})`;
  const taken = Object.values(sc.tokens).filter(o => o.id !== t.id).map(o => ({ x: o.x, y: o.y, size: o.size }));
  return spotsIn(sc, ar.cells, [t.size], taken)[0];
}

export function areaTools({ run, st, pick }: { run: Run; st: () => GameState; pick: Pick }): Tool[] {
  const sceneOf = (q?: string): Scene | string => {
    const s = st();
    if (!q) return s.scenes[s.activeScene] || 'No scene open';
    return pick(Object.values(s.scenes), q, x => x.id, x => x.name, 'scene');
  };
  const flat = (shapes: CellShape[] | undefined, sc: Scene) => {
    if (!shapes) return undefined;
    const r = shapesCells(shapes, sc.grid.cols, sc.grid.rows);
    return typeof r === 'string' ? r : r.flat();
  };
  return [
    {
      name: 'set_area',
      description:
        'Mark a named area on a scene (default: the active one): "the bar", "the ridge", "the cellar door". Only you and the DM see areas. look_at_table then says who stands in which, prepare_encounter places monsters in one or starts a fight when a PC walks in, move_token can walk to one. ' +
        'A new name makes a new area from `cells`; an existing name: `cells` replaces its cells, `add` / `remove` change them, `rename` renames it. ' +
        'Shapes (1 ft cells on a fine-grid scene): "x,y" one cell; "x1,y1-x2,y2" a line of cells; {x,y,w,h} a filled rectangle (the usual way to mark a room or a ridge).',
      shape: { name: z.string(), cells: SHAPES.optional(), add: SHAPES.optional(), remove: SHAPES.optional(), rename: z.string().optional(), scene: z.string().optional() },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const cells = flat(a.cells, sc), add = flat(a.add, sc), remove = flat(a.remove, sc);
        for (const r of [cells, add, remove]) if (typeof r === 'string') return `Refused: ${r}`;
        if (!cells && !add && !remove && a.rename === undefined) return 'Give cells (a new area or new cells), add, remove or rename';
        const r = run('area', { scene: sc.id, name: a.name, cells, add, remove, rename: a.rename });
        if (r.startsWith('Refused')) return r;
        return areaLine(st().scenes[sc.id]) || 'ok';
      },
    },
    {
      name: 'remove_area',
      description: 'Take a named area off a scene (default: the active one). Refused while a prepared fight still uses it.',
      shape: { name: z.string(), scene: z.string().optional() },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const r = run('areaRemove', { scene: sc.id, id: a.name });
        return r.startsWith('Refused') ? r : `Removed. ${areaLine(st().scenes[sc.id]) || 'No areas left.'}`;
      },
    },
  ];
}
