// Doors (Scene.doors, shared/doors.ts): opening, closing, locking, and the DM's door editing.
//
// Cost: opening or closing a door is a free object interaction. In a fight a player does it on their own
// turn (like the bar's other free actions); it costs no action, bonus action or movement.
// shortcut: 5e's "one free object interaction per turn" isn't counted, add an Economy flag if it matters.
//
// A locked door doesn't open for a creature. That isn't a refusal (a refused action is rolled back, and the
// players should keep what they learned): the try is logged with a hint and the door is marked `known`, so
// players see its lock from then on. Only the DM side locks and unlocks (thieves' tools and checks: later).
import type { Character, Door, Id, Scene, Token } from '../../shared/types.ts';
import { msg } from '../../shared/i18n/index.ts';
import { doorAt, doorBlocked, doorsNear, editDoors } from '../../shared/doors.ts';
import { actingChar, turnBlock } from '../../shared/hotbar.ts';
import { controls, isDmSide, newId, refuse, scene, tokenOfChar, type Ctx, type Handler, type Result } from '../table.ts';
import { has, name } from './core.ts';

/** Changes one door (a new list: collision and vision cache on it). Unlocking forgets that it was known. */
function setDoor(sc: Scene, id: Id, patch: Partial<Door>) {
  sc.doors = (sc.doors || []).map(d => {
    if (d.id !== id) return d;
    const n: Door = { ...d, ...patch };
    if (!n.open) delete n.open;
    if (!n.locked) delete n.locked, delete n.known;
    if (!n.known) delete n.known;
    return n;
  });
}

/** A creature next to a door opens or closes it (`open` unset: the other way round). `doorId` unset: the nearest. */
export function useDoor(ctx: Ctx, c: Character, me: Token, doorId?: Id, open?: boolean): Result {
  const sc = scene(ctx.state), who = name(c);
  const near = doorsNear(sc, me);
  const d = doorId ? near.find(x => x.id === doorId) : near[0];
  if (!d) return refuse(doorId && sc.doors?.some(x => x.id === doorId) ? 'err.doorFar' : 'err.noDoorNear');
  const want = open ?? !d.open;
  if (want === !!d.open) return { data: { door: d.id, open: want } };
  if (want && d.locked) {
    setDoor(sc, d.id, { known: true });
    ctx.log('act', msg('log.doorLocked'), { who });
    return { data: { door: d.id, open: false, locked: true } };
  }
  if (!want && doorBlocked(sc, d)) return refuse('err.doorBlocked');
  setDoor(sc, d.id, { open: want });
  ctx.emit({ type: 'sfx', name: 'door' });
  ctx.log('act', msg(want ? 'log.doorOpens' : 'log.doorCloses'), { who });
  return { data: { door: d.id, open: want } };
}

/** Cells "x,y" inside the grid, or null. */
function cellsIn(sc: Scene, list: unknown): string[] | null {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return null;
  const out: string[] = [];
  for (const k of list) {
    const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(String(k));
    if (!m || +m[1] >= sc.grid.cols || +m[2] >= sc.grid.rows) return null;
    out.push(`${+m[1]},${+m[2]}`);
  }
  return out;
}

const findDoor = (sc: Scene, a: { door?: Id; x?: number; y?: number }) =>
  a.door !== undefined ? sc.doors?.find(d => d.id === a.door) : a.x !== undefined && a.y !== undefined ? doorAt(sc, Math.round(a.x), Math.round(a.y)) : undefined;

export const doorHandlers: Record<string, Handler> = {
  /** Open / close a door (`open` unset: toggle), given by id or by one of its cells (x, y).
   *  A creature (`char`; a player: their PC whose turn it is) must stand within 5 ft. The DM side without
   *  `char` changes any door on any scene, and locks / unlocks with `locked`. */
  door(ctx, a: { door?: Id; x?: number; y?: number; char?: Id; open?: boolean; locked?: boolean; scene?: Id }) {
    const s = ctx.state;
    if (isDmSide(ctx.actor) && !a.char) {
      const sc = a.scene ? s.scenes[a.scene] : scene(s);
      if (!sc) return 'No such scene';
      const d = findDoor(sc, a);
      if (!d) return refuse('err.noDoor');
      const patch: Partial<Door> = {};
      if (a.open !== undefined || a.locked === undefined) patch.open = a.open ?? !d.open;
      if (a.locked !== undefined) patch.locked = !!a.locked;
      setDoor(sc, d.id, patch);
      if (patch.open !== undefined && patch.open !== !!d.open && sc === scene(s)) ctx.emit({ type: 'sfx', name: 'door' });
      if (a.locked !== undefined && !!a.locked !== !!d.locked) ctx.log('sys', msg(a.locked ? 'log.doorLock' : 'log.doorUnlock'), { secret: true });
      const now = sc.doors!.find(x => x.id === d.id)!;
      return { data: { door: d.id, open: !!now.open, locked: !!now.locked } };
    }
    if (a.locked !== undefined) return refuse('err.notAllowed');
    const c = a.char ? s.characters[a.char] : ctx.actor.role === 'player' ? actingChar(s, ctx.actor.id) : undefined;
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    const me = tokenOfChar(s, c.id);
    if (!me) return refuse('err.notOnMap', { name: name(c) });
    if (has(c, 'dead')) return refuse('err.isDead', { name: name(c) });
    if (has(c, 'down')) return refuse('err.downRollSave', { name: name(c) });
    if (ctx.actor.role === 'player') {
      const why = turnBlock(s, c, 'free');
      if (why) return why;
      const stuck = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious'].find(x => has(c, x));
      if (stuck) return refuse('err.stuck', { name: name(c), _cond: `cond.${stuck}` });
    }
    const sc = scene(s);
    const d = findDoor(sc, a);
    if ((a.door !== undefined || a.x !== undefined) && !d) return refuse('err.noDoor');
    return useDoor(ctx, c, me, d?.id, a.open);
  },

  /** The DM's door editing on a scene (the active one by default): `add` = groups of cells (each group one door,
   *  joined to a door it touches; a flat list of cells = one group), `remove` = cells taken out of doors, then
   *  `open` / `locked` for the added doors (new ones start closed and unlocked). */
  doors(ctx, a: { scene?: Id; add?: unknown[]; remove?: unknown[]; open?: boolean; locked?: boolean; clear?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = a.scene ? ctx.state.scenes[a.scene] : scene(ctx.state);
    if (!sc) return 'No such scene';
    const raw = a.add === undefined ? [] : Array.isArray(a.add) ? (a.add.every(g => typeof g === 'string') ? [a.add] : a.add) : null;
    const groups = raw?.map(g => cellsIn(sc, g));
    const remove = cellsIn(sc, a.remove);
    if (!groups || groups.some(g => !g) || !remove) return `Cells are "x,y" inside the ${sc.grid.cols}x${sc.grid.rows} grid`;
    let list = a.clear ? [] : sc.doors || [];
    const state = { open: a.open, locked: a.locked };
    for (const g of groups as string[][]) if (g.length) list = editDoors(list, g, [], state, () => newId('d'));
    if (remove.length) list = editDoors(list, [], remove, {}, () => newId('d'));
    sc.doors = list.length ? list : undefined;
    return { data: { doors: list.length } };
  },
};
