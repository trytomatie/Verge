// The AI's map tools (spread into server/mcp.ts): see the scene's picture with a coordinate grid and the
// collision on top (view_map, an image), start from the editor's wall heuristic (suggest_walls), then fix
// walls, low furniture and doors with cells, lines, polylines and rectangles (set_walls, set_doors).
import { z } from 'zod';
import type { GameState, Scene } from '../shared/types.ts';
import { isFine } from '../shared/grid.ts';
import { doorBox, shapesCells, type CellShape } from '../shared/doors.ts';
import { MAX_SIDE, parseRegion, renderMap, suggestWalls } from './mapview.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
export type ToolOut = string | { text: string; image: { data: string; mimeType: string } };
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => ToolOut | Promise<ToolOut> };
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;
/** The file on disk behind a campaign URL (/c/maps/...), if it exists. */
export type MapFile = (url: string) => string | undefined;

const SHAPE = z.union([z.string(), z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int().optional(), h: z.number().int().optional(), outline: z.boolean().optional() })]);
const SHAPES = z.array(SHAPE);
const SHAPES_TEXT = 'Shapes (cells are 1 ft on a fine-grid scene): "x,y" one cell; "x1,y1-x2,y2" a straight line of cells between two cells, more points for a polyline ("2,2-20,2-20,14"; lines step without diagonal gaps, so they seal sight); {x,y,w,h} a filled rectangle, outline=true only its border.';

/** One line per door: id, cells, state. */
export function doorLines(sc: Scene): string {
  if (!sc.doors?.length) return 'Doors: none';
  return 'Doors: ' + sc.doors.map(d => {
    const b = doorBox(d);
    const at = b.w * b.h === 1 ? `${b.x},${b.y}` : `${b.x},${b.y}-${b.x + b.w - 1},${b.y + b.h - 1}`;
    return `${d.id} at ${at} (${d.cells.length} cell${d.cells.length > 1 ? 's' : ''}) ${d.open ? 'open' : 'closed'}${d.locked ? ' locked' : ''}`;
  }).join('; ');
}

export function mapTools({ run, st, pick, mapFile }: { run: Run; st: () => GameState; pick: Pick; mapFile?: MapFile }): Tool[] {
  const sceneOf = (q?: string): Scene | string => {
    const s = st();
    if (!q) return s.scenes[s.activeScene] || 'No scene open';
    return pick(Object.values(s.scenes), q, x => x.id, x => x.name, 'scene');
  };
  const fileOf = (sc: Scene) => (sc.map && mapFile ? mapFile(sc.map.url) : undefined);
  const flat = (shapes: CellShape[] | undefined, sc: Scene) => {
    const r = shapesCells(shapes, sc.grid.cols, sc.grid.rows);
    return typeof r === 'string' ? r : r.flat();
  };

  return [
    {
      name: 'view_map',
      description:
        `See a scene's map picture (default: the active one) as an image, at most ${MAX_SIDE} px on its long side: cell numbers in the margins (x on top, y on the left; each number sits over its cell), labelled grid lines every few cells (5 ft blocks on fine scenes), and on top the current walls (red), low furniture (teal), closed doors (orange), open doors (green), locked doors (purple frame) and tokens (white boxes). ` +
        'region="x1,y1-x2,y2" (two corner cells) or {x,y,w,h} crops and zooms in on part of a big map; every=N labels every N cells. Use it before and after placing walls and doors.',
      shape: { scene: z.string().optional(), region: z.union([z.string(), z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })]).optional(), every: z.number().int().optional(), max: z.number().int().optional() },
      fn: async a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const region = parseRegion(a.region, sc.grid.cols, sc.grid.rows);
        if (typeof region === 'string') return `Refused: ${region}`;
        const file = fileOf(sc);
        const img = await renderMap(sc, file, { region, every: a.every, max: Math.max(200, Math.min(MAX_SIDE, a.max || MAX_SIDE)) });
        if (typeof img === 'string') return `Refused: ${img}`;
        const fine = isFine(sc.grid), unit = fine ? 'cells of 1 ft (grid lines every 5 ft)' : `squares of ${sc.grid.feet} ft`;
        const text = [
          `${sc.name} (${sc.id}): ${sc.grid.cols}x${sc.grid.rows} ${unit}. Showing x ${region.x}-${region.x + region.w - 1}, y ${region.y}-${region.y + region.h - 1}; one cell = ${Math.round(img.cellPx * 10) / 10} px, numbers every ${img.every} cells.${file ? '' : ' (No map picture: a plain background.)'}`,
          `Walls: ${sc.walls?.length || 0} cells${sc.low?.length ? `, ${sc.low.length} of them low furniture` : ''}. ${doorLines(sc)}.`,
        ].join('\n');
        return { text, image: { data: img.png.toString('base64'), mimeType: 'image/png' } };
      },
    },
    {
      name: 'suggest_walls',
      description:
        "Start the collision of a scene from its map picture: the scene editor's heuristic marks dark or busy squares (5 ft blocks on fine scenes) as walls and small islands inside rooms as low furniture. It is only a guess: apply=true (default) REPLACES the scene's walls and low furniture with it (doors stay), apply=false only reports the counts. Then view_map to check it and fix it with set_walls / set_doors.",
      shape: { scene: z.string().optional(), apply: z.boolean().optional() },
      fn: async a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const file = fileOf(sc);
        if (!file) return 'Refused: this scene has no map picture to read';
        const r = await suggestWalls(sc, file);
        if (typeof r === 'string') return `Refused: ${r}`;
        const counts = `${r.walls.length} wall cells and ${r.low.length} low furniture cells`;
        if (a.apply === false) return `Suggested ${counts} (not applied).`;
        const set = run('walls', { scene: sc.id, set: [...r.walls, ...r.low] });
        if (set.startsWith('Refused')) return set;
        if (r.low.length) {
          const low = run('walls', { scene: sc.id, add: r.low, low: true });
          if (low.startsWith('Refused')) return low;
        }
        return `Applied ${counts} to ${sc.name} (replacing its walls). Now view_map scene=${sc.id} and fix what's wrong: erase with set_walls remove, add walls with lines and rectangles, put doors on the gaps with set_doors.`;
      },
    },
    {
      name: 'set_walls',
      description:
        `Mark blocked cells (walls, pillars, deep water) on a scene (default: the active one): tokens path around them and walls block sight. ${SHAPES_TEXT} ` +
        'set replaces all walls, then add, then remove (erase; also clears low furniture there). low=true marks the set/added cells as low furniture instead (tables, counters, crates: block movement, give half cover, never block sight). rough=true works on difficult terrain instead (mud, rubble, undergrowth: moving there costs double; set/add/remove act on it, not on the walls). Doors go on with set_doors (a door over a wall cell replaces it). After generating or opening a map: suggest_walls, view_map, then fix it here.',
      shape: { scene: z.string().optional(), set: SHAPES.optional(), add: SHAPES.optional(), remove: SHAPES.optional(), low: z.boolean().optional(), rough: z.boolean().optional() },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const set = a.set && flat(a.set, sc), add = flat(a.add, sc), remove = flat(a.remove, sc);
        for (const x of [set, add, remove]) if (typeof x === 'string') return `Refused: ${x}`;
        return run('walls', { scene: sc.id, set: set || undefined, add, remove, low: a.low, rough: a.rough });
      },
    },
    {
      name: 'set_doors',
      description:
        `Doors on a scene (default: the active one). A closed door blocks movement and sight like a wall, an open one neither; players open and close doors within 5 ft (a free action), a locked one stays shut for them until you unlock it. ${SHAPES_TEXT} ` +
        'add = shapes, each one door (put it across the gap in the wall; a door over wall cells replaces them; touching door cells join one door; on a fine scene span the doorway, e.g. "20,10-24,10"); new doors start closed, or as open / locked say. remove = shapes whose cells stop being doors (erase). door=<id or "x,y"> with open / locked changes one door. Lists the doors.',
      shape: { scene: z.string().optional(), add: SHAPES.optional(), remove: SHAPES.optional(), door: z.string().optional(), open: z.boolean().optional(), locked: z.boolean().optional(), clear: z.boolean().optional() },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const out: string[] = [];
        if (a.clear) out.push(run('doors', { scene: sc.id, clear: true }));
        if (a.add?.length) {
          const groups = shapesCells(a.add, sc.grid.cols, sc.grid.rows);
          if (typeof groups === 'string') return `Refused: ${groups}`;
          out.push(run('doors', { scene: sc.id, add: groups, open: a.open, locked: a.locked }));
        }
        if (a.remove?.length) {
          const cells = flat(a.remove, sc);
          if (typeof cells === 'string') return `Refused: ${cells}`;
          out.push(run('doors', { scene: sc.id, remove: cells }));
        }
        if (a.door) {
          const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(a.door);
          out.push(run('door', { scene: sc.id, ...(m ? { x: +m[1], y: +m[2] } : { door: a.door }), open: a.open, locked: a.locked }));
        }
        const refused = out.find(x => x.startsWith('Refused'));
        if (refused) return refused;
        return doorLines(st().scenes[sc.id]);
      },
    },
  ];
}
