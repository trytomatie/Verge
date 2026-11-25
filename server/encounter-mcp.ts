// The AI's prepared fights (spread into server/mcp.ts; engine in server/encounters.ts): prepare_encounter,
// edit_encounter, list_encounters, remove_encounter, start_encounter. A prepared fight is DM-only; starting it
// (by hand, or by its trigger: a PC entering an area, a door opening) places the creatures, rolls initiative,
// sets the tactics and narrates the opening line in one step (one undo).
import { z } from 'zod';
import type { GameState, PreparedFight, Scene } from '../shared/types.ts';
import { shapesCells, type CellShape } from '../shared/doors.ts';
import { fightLine } from './encounters.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;

const SHAPE = z.union([z.string(), z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int().optional(), h: z.number().int().optional(), outline: z.boolean().optional() })]);
const GROUP = z.object({
  creature: z.string().describe('Library creature id or name (list_npcs)'),
  count: z.number().int().min(1).max(20).optional().describe('How many (default 1)'),
  area: z.string().optional().describe('Named area they start in (set_area)'),
  cells: z.array(SHAPE).optional().describe('Or the cells they start on, one creature per spot in this order ("x,y", lines, {x,y,w,h})'),
});
type GroupArg = { creature: string; count?: number; area?: string; cells?: CellShape[] };

export function encounterTools({ run, st, pick }: { run: Run; st: () => GameState; pick: Pick }): Tool[] {
  const sceneOf = (q?: string): Scene | string => {
    const s = st();
    if (!q) return s.scenes[s.activeScene] || 'No scene open';
    return pick(Object.values(s.scenes), q, x => x.id, x => x.name, 'scene');
  };
  const fightOf = (sc: Scene, q: string): PreparedFight | string => pick(sc.encounters || [], q, e => e.id, e => e.name, 'prepared fight');
  /** The tool's groups as the action's: library ids and flat cells; a string = refused. */
  const groupsOf = (sc: Scene, list: GroupArg[] | undefined) => {
    if (!list) return undefined;
    const out = [];
    for (const g of list) {
      const tpl = pick(Object.values(st().library), g.creature, x => x.id, x => x.sheet.name, 'library creature');
      if (typeof tpl === 'string') return tpl;
      let cells: string[] | undefined;
      if (g.cells?.length) {
        const r = shapesCells(g.cells, sc.grid.cols, sc.grid.rows);
        if (typeof r === 'string') return `Refused: ${r}`;
        cells = r.flat();
      }
      out.push({ libraryId: tpl.id, count: g.count, area: g.area, cells });
    }
    return out;
  };
  const trigger = (a: { trigger_area?: string; trigger_door?: string; by_hand?: boolean }) =>
    a.by_hand ? null : a.trigger_area ? { area: a.trigger_area } : a.trigger_door ? { door: a.trigger_door } : undefined;
  const fields = {
    hidden: z.boolean().optional().describe('They start hidden: only you and the DM see them until revealed (reveal)'),
    tactics: z.string().optional().describe('Monster tactics, as set_tactics takes them ("goblins rush the weakest; the archer stays on the ridge")'),
    trigger_area: z.string().optional().describe('Starts by itself when a PC walks into this named area'),
    trigger_door: z.string().optional().describe('Starts by itself when this door opens (door id from look_at_table, or "x,y" of one of its cells)'),
    narration: z.string().optional().describe('Opening line narrated when it starts (1-2 sentences)'),
    scene: z.string().optional().describe('Scene id or name (default: the active one)'),
  };
  const after = (sc: Scene, id: string) => {
    const s = st(), scn = s.scenes[sc.id], e = scn?.encounters?.find(x => x.id === id);
    return e ? fightLine(s, scn, e, true) : 'ok';
  };

  return [
    {
      name: 'prepare_encounter',
      description:
        'Prepare a fight for a scene (DM-only, players see nothing): which library creatures and how many, where each group starts (a named area from set_area, or cells), hidden or seen, tactics, when it starts (trigger_area: a PC walks into that area; trigger_door: that door opens; neither: by hand with start_encounter) and an opening line. A trigger fires once. ' +
        'Starting it places the creatures, rolls initiative (or they join a fight going on), sets the tactics and narrates the line, all as one step. Answers with the difficulty for the party (as encounter rates it).',
      shape: { name: z.string(), creatures: z.array(GROUP).min(1), ...fields },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const groups = groupsOf(sc, a.creatures);
        if (typeof groups === 'string') return groups;
        const r = run('encounterPrep', { scene: sc.id, name: a.name, groups, hidden: a.hidden, tactics: a.tactics, trigger: trigger(a), narration: a.narration });
        if (r.startsWith('Refused')) return r;
        const id = /"id":"([^"]+)"/.exec(r)?.[1] || '';
        return `Prepared: ${after(sc, id)}`;
      },
    },
    {
      name: 'edit_encounter',
      description: 'Change a prepared fight (id or name): give only what changes; creatures replaces all groups. by_hand=true removes its trigger; again=true arms a started one again (its trigger may fire once more).',
      shape: { id: z.string(), name: z.string().optional(), creatures: z.array(GROUP).optional(), by_hand: z.boolean().optional(), again: z.boolean().optional(), ...fields },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const e = fightOf(sc, a.id);
        if (typeof e === 'string') return e;
        const groups = groupsOf(sc, a.creatures);
        if (typeof groups === 'string') return groups;
        const r = run('encounterPrep', { scene: sc.id, id: e.id, name: a.name, groups, hidden: a.hidden, tactics: a.tactics, trigger: trigger(a), narration: a.narration, done: a.again ? false : undefined });
        return r.startsWith('Refused') ? r : `Changed: ${after(sc, e.id)}`;
      },
    },
    {
      name: 'list_encounters',
      description: 'The prepared fights of a scene (default: the active one) with groups, where, hidden or seen, trigger, difficulty, tactics and opening line.',
      shape: { scene: z.string().optional() },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const s = st();
        return sc.encounters?.length ? sc.encounters.map(e => '- ' + fightLine(s, sc, e, true)).join('\n') : `No prepared fights on ${sc.name} (prepare_encounter makes one).`;
      },
    },
    {
      name: 'remove_encounter',
      description: 'Delete a prepared fight (id or name).',
      shape: { id: z.string(), scene: z.string().optional() },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        const e = fightOf(sc, a.id);
        if (typeof e === 'string') return e;
        const r = run('encounterRemove', { scene: sc.id, id: e.id });
        return r.startsWith('Refused') ? r : `Removed ${e.name}.`;
      },
    },
    {
      name: 'start_encounter',
      description: 'Start a prepared fight of the active scene now (id or name), whatever its trigger: creatures placed, initiative rolled (or they join the fight going on), tactics set, opening line narrated. One undo takes it all back.',
      shape: { id: z.string() },
      fn: a => {
        const sc = sceneOf();
        if (typeof sc === 'string') return sc;
        const e = fightOf(sc, a.id);
        if (typeof e === 'string') return e;
        return run('encounterStart', { id: e.id });
      },
    },
    {
      name: 'scale_fight',
      description:
        "Bring a fight up to the table's difficulty setting (look_at_table's first line names it) with creatures from the campaign library: the same kind as those in the fight when the library has them, else a fitting CR, fewest creatures first, never past the band's top. " +
        'fight = a prepared fight (id or name): its groups grow (more of a creature in it, or a new group where its kin stands). Without fight: the enemies on the active scene (a fight about to start or just started) get new tokens next to their kin, out of the party\'s sight when possible, hidden if their kin is; in a fight they roll initiative and join. ' +
        'Use it when a fight is rated below the target (start_combat, list_encounters and look_at_table say so), especially after the party grew or levelled. It only adds; a fight above the target stays as it is.',
      shape: { fight: z.string().optional().describe('Prepared fight id or name; leave out for the enemies on the map'), scene: z.string().optional().describe('Scene of the prepared fight (default: the active one)') },
      fn: a => {
        const sc = sceneOf(a.scene);
        if (typeof sc === 'string') return sc;
        if (!a.fight) return run('scaleFight', {});
        const e = fightOf(sc, a.fight);
        if (typeof e === 'string') return e;
        const r = run('scaleFight', { scene: sc.id, fight: e.id });
        return r.startsWith('Refused') ? r : `${r}\nNow: ${after(sc, e.id)}`;
      },
    },
  ];
}
