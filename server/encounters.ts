// Prepared fights (Scene.encounters, DM-only): what (library creatures with counts), where (a named area or
// cells per group), seen or hidden, tactics, when it starts (a PC entering an area, a door opening, or by
// hand) and an opening line. Starting one does it all in one action, through the engine's own handlers, so one
// undo takes it all back: the tokens appear (placeToken), the fight starts with initiative rolled (startCombat;
// during a fight they join it), the tactics are set and the line is narrated.
//   encounterPrep {scene?, id?, name, groups, hidden?, tactics?, trigger?, narration?, done?}: new, or changes
//     the one with that id (fields left out stay). trigger {area} | {door} | null (by hand).
//   encounterRemove {scene?, id}; encounterStart {id} (the active scene's).
// Triggers (table.ts act: triggerSnap before an action, fireTriggers after it): a PC who wasn't in the area now
// is, or the door was closed and now is open. Each fires once (`done`); not while the DM prepares (settings.prep).
import type { Door, FightGroup, GameState, Id, PreparedFight, Scene } from '../shared/types.ts';
import { english, msg } from '../shared/i18n/index.ts';
import { areaOf, boxInArea, spotsIn } from '../shared/areas.ts';
import { doorAt, doorBox } from '../shared/doors.ts';
import { sizeCells } from '../shared/grid.ts';
import { sizeSquares } from '../shared/statblock.ts';
import { assess } from '../shared/encounter.ts';
import { core, isDmSide, newId, refuse, type Ctx, type Handler, type Result } from './table.ts';
import { rulesHandlers } from './rules/index.ts';
import { bodies, buffered, has } from './rules/core.ts';
import { difficultyHandlers } from './difficulty.ts';
import { bandName, difficultyOf, SETTING_NAME, targetOf } from '../shared/difficulty.ts';

const MAX_GROUPS = 10, MAX_COUNT = 20, MAX_TEXT = 500, MAX_NAME = 60;
const sceneOf = (s: GameState, id?: Id) => s.scenes[id || s.activeScene];

/** Cells "x,y" inside the grid, normalised; null when anything is off. */
function cellsIn(sc: Scene, list: unknown): string[] | null {
  if (!Array.isArray(list)) return null;
  const out: string[] = [];
  for (const k of list) {
    const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(String(k));
    if (!m || +m[1] >= sc.grid.cols || +m[2] >= sc.grid.rows) return null;
    if (!out.includes(`${+m[1]},${+m[2]}`)) out.push(`${+m[1]},${+m[2]}`);
  }
  return out;
}
const doorOf = (sc: Scene, q: unknown): Door | undefined => {
  const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(String(q ?? ''));
  return m ? doorAt(sc, +m[1], +m[2]) : sc.doors?.find(d => d.id === q);
};

type Input = { name?: string; groups?: { libraryId: Id; count?: number; area?: string; cells?: string[] }[]; hidden?: boolean; tactics?: string; trigger?: { area?: string; door?: string } | null; narration?: string; done?: boolean };

/** A checked prepared fight from the input over the old one (fields left out stay), or a refusal. */
function cleanFight(s: GameState, sc: Scene, a: Input, old?: PreparedFight): PreparedFight | string {
  const name = String(a.name ?? old?.name ?? '').trim().slice(0, MAX_NAME);
  if (!name) return refuse('err.fight.name');
  let groups: FightGroup[] = old?.groups || [];
  if (a.groups !== undefined) {
    if (!Array.isArray(a.groups) || !a.groups.length) return refuse('err.fight.what');
    if (a.groups.length > MAX_GROUPS) return refuse('err.fight.groups', { n: MAX_GROUPS });
    groups = [];
    for (const g of a.groups) {
      const tpl = s.library[g?.libraryId];
      if (!tpl) return refuse('err.fight.noCreature', { name: String(g?.libraryId ?? '') });
      const count = Math.max(1, Math.min(MAX_COUNT, Math.round(Number(g.count ?? 1)) || 1));
      const out: FightGroup = { libraryId: tpl.id, count };
      if (g.area) {
        const ar = areaOf(sc, g.area);
        if (!ar) return refuse('err.area.none', { name: String(g.area) });
        out.area = ar.id;
      } else if (g.cells?.length) {
        const cells = cellsIn(sc, g.cells);
        if (!cells) return refuse('err.area.cells', { cols: sc.grid.cols, rows: sc.grid.rows });
        out.cells = cells;
      } else return refuse('err.fight.where', { name: tpl.sheet.name });
      groups.push(out);
    }
  }
  if (!groups.length) return refuse('err.fight.what');
  let trigger = old?.trigger;
  if (a.trigger === null || (a.trigger && !a.trigger.area && !a.trigger.door)) trigger = undefined;
  else if (a.trigger?.area) {
    const ar = areaOf(sc, a.trigger.area);
    if (!ar) return refuse('err.area.none', { name: String(a.trigger.area) });
    trigger = { area: ar.id };
  } else if (a.trigger?.door) {
    const d = doorOf(sc, a.trigger.door);
    if (!d) return refuse('err.fight.noDoor', { door: String(a.trigger.door) });
    trigger = { door: d.id };
  }
  const text = (v: unknown, was?: string) => (v === undefined ? was : String(v).trim().slice(0, MAX_TEXT) || undefined);
  const f: PreparedFight = { id: old?.id || newId('e'), name, groups };
  const hidden = a.hidden ?? old?.hidden, tactics = text(a.tactics, old?.tactics), narration = text(a.narration, old?.narration), done = a.done ?? old?.done;
  if (hidden) f.hidden = true;
  if (tactics) f.tactics = tactics;
  if (trigger) f.trigger = trigger;
  if (narration) f.narration = narration;
  if (done) f.done = true;
  return f;
}

/** The PCs (living) standing in the area, by name. */
function pcsIn(s: GameState, sc: Scene, areaId: Id): string[] {
  const ar = sc.areas?.find(x => x.id === areaId);
  if (!ar) return [];
  return Object.values(sc.tokens).flatMap(t => {
    const c = t.charId ? s.characters[t.charId] : undefined;
    return c?.kind === 'pc' && !has(c, 'dead') && boxInArea(ar, t) ? [c.sheet.name] : [];
  });
}

/** Starts a prepared fight on the active scene: places its creatures, starts the fight (or they join the one
 *  going on), sets the tactics, narrates the opening line, marks it done. Everything is checked before the
 *  first change, so a trigger never leaves half a fight behind. */
function startFight(ctx: Ctx, sc: Scene, e: PreparedFight, why: string): Result {
  const s = ctx.state;
  if (s.activeScene !== sc.id) return refuse('err.fight.otherScene', { name: e.name });
  // first the checks: every creature still in the library, every group with somewhere to stand
  const plan = [];
  for (const g of e.groups) {
    const tpl = s.library[g.libraryId];
    if (!tpl) return refuse('err.fight.noCreature', { name: g.libraryId });
    const cells = g.area ? sc.areas?.find(a => a.id === g.area)?.cells : g.cells;
    if (!cells?.length) return refuse('err.fight.where', { name: tpl.sheet.name });
    plan.push({ g, tpl, cells, size: sizeCells(sizeSquares(tpl.size), sc.grid) });
  }
  const taken = Object.values(sc.tokens).map(t => ({ x: t.x, y: t.y, size: t.size }));
  const placed: Id[] = [];
  for (const { g, tpl, cells, size } of plan) {
    for (const p of spotsIn(sc, cells, Array(g.count).fill(size), taken, !g.area)) {
      const r = core.placeToken(ctx, { libraryId: tpl.id, x: p.x, y: p.y, hidden: e.hidden || undefined });
      if (typeof r === 'string') return r;
      taken.push({ ...p, size });
      placed.push((r as { data: { token: Id } }).data.token);
    }
  }
  const joining = !!s.combat;
  if (!joining) {
    // everyone visible and alive, plus the hidden newcomers (players don't see them in the order)
    const tokens = bodies(s).filter(b => (!b.t.hidden || placed.includes(b.t.id)) && !has(b.c, 'dead')).map(b => b.t.id);
    const r = rulesHandlers.startCombat(ctx, { tokens });
    if (typeof r === 'string') return r;
  } else if (e.hidden) for (const id of placed) rulesHandlers.joinFight(ctx, { token: id }); // visible ones joined on placing
  if (e.tactics) {
    const old = joining ? s.combat?.tactics : undefined;
    rulesHandlers.tactics(ctx, { text: old ? `${old}; ${e.tactics}` : e.tactics });
  }
  if (e.narration) core.narrate(ctx, { text: e.narration, banner: true });
  sc.encounters = (sc.encounters || []).map(x => (x.id === e.id ? { ...x, done: true } : x));
  ctx.log('sys', msg('log.fightStarts', { name: e.name, why }), { secret: true });
  return { data: { fight: e.id, tokens: placed, joined: joining } };
}

export const encounterHandlers: Record<string, Handler> = {
  ...difficultyHandlers, // scaleFight (server/difficulty.ts)

  encounterPrep(ctx, a: Input & { scene?: Id; id?: Id }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = sceneOf(ctx.state, a.scene);
    if (!sc) return 'No such scene';
    const old = a.id ? sc.encounters?.find(e => e.id === a.id) : undefined;
    if (a.id && !old) return refuse('err.fight.none', { name: a.id });
    const f = cleanFight(ctx.state, sc, a, old);
    if (typeof f === 'string') return f;
    sc.encounters = old ? sc.encounters!.map(e => (e === old ? f : e)) : [...(sc.encounters || []), f];
    return { data: { id: f.id } };
  },

  encounterRemove(ctx, a: { scene?: Id; id: Id }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = sceneOf(ctx.state, a.scene);
    if (!sc?.encounters?.some(e => e.id === a.id)) return refuse('err.fight.none', { name: String(a.id ?? '') });
    sc.encounters = sc.encounters.filter(e => e.id !== a.id);
    if (!sc.encounters.length) delete sc.encounters;
  },

  encounterStart: buffered((ctx, a: { scene?: Id; id: Id }) => {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = sceneOf(ctx.state, a.scene);
    const e = sc?.encounters?.find(x => x.id === a.id);
    if (!sc || !e) return refuse('err.fight.none', { name: String(a.id ?? '') });
    return startFight(ctx, sc, e, 'started by the DM');
  }),
};

/* ------------------------------------------------------------------ triggers */

/** What the triggers compare against: the scene, the waiting triggers (fight id -> its trigger), those with a PC
 *  in their area, the open doors. A fight prepared or given a new trigger by this very action waits for the next
 *  time (PCs already standing in the area must walk out and in again). */
export type TriggerSnap = { scene: Id; armed: Map<Id, string>; inside: Set<Id>; open: Set<Id> };
const armed = (s: GameState) => (s.settings.prep ? [] : (sceneOf(s)?.encounters || []).filter(e => e.trigger && !e.done));

/** Taken before every action (server/table.ts act). Cheap when the scene has no waiting trigger. */
export function triggerSnap(s: GameState): TriggerSnap {
  const sc = sceneOf(s), list = armed(s);
  if (!sc || !list.length) return { scene: s.activeScene, armed: new Map(), inside: new Set(), open: new Set() };
  const inside = new Set(list.filter(e => e.trigger && 'area' in e.trigger && pcsIn(s, sc, e.trigger.area).length).map(e => e.id));
  return { scene: sc.id, armed: new Map(list.map(e => [e.id, JSON.stringify(e.trigger)])), inside, open: new Set((sc.doors || []).filter(d => d.open).map(d => d.id)) };
}

/** After a successful action: starts each waiting prepared fight whose trigger happened (a PC walked into its
 *  area, its door opened). `ctx` acts as the DM. True when one started (the action then gets an undo step even
 *  if it normally has none, like a move). A fight that can't start says why in a secret log line. */
export function fireTriggers(ctx: Ctx, before: TriggerSnap): boolean {
  const s = ctx.state, sc = sceneOf(s);
  if (!sc) return false;
  const same = before.scene === sc.id; // a scene switch: whoever arrived inside an area counts as entering it
  let fired = false;
  for (const e of armed(s)) {
    const tr = e.trigger!;
    if (same && before.armed.get(e.id) !== JSON.stringify(tr)) continue; // just prepared or changed: from the next action on
    let why = '';
    if ('area' in tr) {
      const who = pcsIn(s, sc, tr.area);
      if (who.length && !(same && before.inside.has(e.id))) why = `${who[0]} entered ${sc.areas?.find(a => a.id === tr.area)?.name}`;
    } else if (same && sc.doors?.some(d => d.id === tr.door && d.open) && !before.open.has(tr.door)) why = 'its door opened';
    if (!why) continue;
    const r = startFight(ctx, sc, e, why);
    if (typeof r === 'string') ctx.log('sys', msg('log.fightCant', { name: e.name, why: english(r) }), { secret: true });
    else fired = true;
  }
  return fired;
}

/* ------------------------------------------------------------------ for the AI */

/** Difficulty of a prepared fight for the whole party (5e DMG XP rules, shared/encounter.ts). */
export function rateFight(s: GameState, e: PreparedFight): string {
  const levels = Object.values(s.characters).filter(c => c.kind === 'pc').map(c => c.sheet.level || 1);
  if (!levels.length) return '';
  const group = e.groups.flatMap(g => Array.from({ length: g.count }, () => ({ name: s.library[g.libraryId]?.sheet.name || '?', cr: s.library[g.libraryId]?.cr })));
  const r = assess(levels, group);
  if (r.unknown.length === group.length) return 'difficulty unknown (no CR on these creatures; set one in the creature editor)';
  const tg = targetOf(r.budget, difficultyOf(s));
  const off = r.adjusted < tg.lo ? ' BELOW the target: scale_fight fight=<id> adds creatures' : r.adjusted > tg.hi ? ' above the target' : ' on target';
  return `${r.rating.toUpperCase()} (${r.xp} XP x${r.mult} = ${r.adjusted}; ${SETTING_NAME[tg.setting]} wants ${bandName(tg)} ${tg.lo}-${tg.hi}:${off})${r.unknown.length ? `, ${new Set(r.unknown).size} without CR not counted` : ''}`;
}

/** "Goblin x3 in the bar, Archer on 2 cells" */
export function fightWhat(s: GameState, sc: Scene, e: PreparedFight): string {
  return e.groups.map(g => `${s.library[g.libraryId]?.sheet.name || g.libraryId}${g.count > 1 ? ` x${g.count}` : ''} ${g.area ? `in ${sc.areas?.find(a => a.id === g.area)?.name || '(area gone)'}` : `at ${g.cells?.slice(0, 4).join(' ')}${(g.cells?.length || 0) > 4 ? ' ...' : ''}`}`).join(', ');
}

/** "a PC enters the ridge" / "door d1 (4,3) opens" / "by hand" */
export function fightWhen(sc: Scene, e: PreparedFight): string {
  const tr = e.trigger;
  if (!tr) return 'by hand (start_encounter)';
  if ('area' in tr) return `when a PC enters ${sc.areas?.find(a => a.id === tr.area)?.name || '(area gone)'}`;
  const d = sc.doors?.find(x => x.id === tr.door), b = d && doorBox(d);
  return `when door ${tr.door}${b ? ` (${b.x},${b.y})` : ' (gone)'} opens`;
}

/** One line about a prepared fight. */
export function fightLine(s: GameState, sc: Scene, e: PreparedFight, long = false): string {
  const bits = [`[${e.id}] ${e.name}: ${fightWhat(s, sc, e)}`, e.hidden ? 'hidden' : 'seen', `starts ${fightWhen(sc, e)}`];
  const rate = rateFight(s, e);
  if (rate) bits.push(rate);
  if (long && e.tactics) bits.push(`tactics: ${e.tactics}`);
  if (long && e.narration) bits.push(`opening line: "${e.narration}"`);
  if (e.done) bits.push('STARTED already');
  return bits.join('; ');
}

/** The active scene's prepared fights for look_at_table ([] when none). */
export function encounterLines(s: GameState): string[] {
  const sc = sceneOf(s);
  if (!sc?.encounters?.length) return [];
  return ['Prepared fights (DM-only; start_encounter, edit_encounter, list_encounters):', ...sc.encounters.map(e => '  ' + fightLine(s, sc, e))];
}
