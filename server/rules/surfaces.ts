// Surfaces on the ground (optional table rule Settings.surfaces, off by default; the reaction table and the spell
// table are in shared/surfaces.ts). Here they meet the game: spells and thrown flasks leave them or react with them
// (surfaceCast, surfaceThrow), creatures entering one or starting their turn in one get its effect (surfaceMoved
// from zones.ts' walk hook, surfaceTurnStart from spells.ts), they count down each round (surfaceRound from
// combat.ts), a fight's end puts out fire and steam, a rest clears them. The DM and the AI place, set off and
// remove them by hand (action `surface`, MCP set_surface). syncZones (zones.ts) turns ice and grease into
// difficult terrain and steam into fog for sight.
// shortcut: flying creatures are treated like walkers; surfaces live on the active scene's cells only (a scene
// switch keeps them where they are, untouched); there is no "wet" condition.
import type { Character, GameState, Id, Scene, SpellEffect, Token } from '../../shared/types.ts';
import { SPELLS, statsOf, type SpellDef } from '../../shared/spells.ts';
import { applySurface, cellsUnder, elementOf, SHOCK_DMG, SURFACE_HARM, SURFACE_KINDS, SURFACE_SPELLS, surfacesUnder, thrownSurface, tickSurfaces, type Element, type Reacted, type Surface, type SurfaceInput, type SurfaceKind } from '../../shared/surfaces.ts';
import { msg } from '../../shared/i18n/index.ts';
import type { Sq } from '../../shared/collision.ts';
import { isDmSide, refuse, scene, type Ctx, type Handler } from '../table.ts';
import { addCond, bodies, ftPer, has, inArea, isOut, name, pointFt, rollEv, saveRoll, settle, spellHooks, stamp } from './core.ts';
import { aimPoint } from './spells.ts';

export const surfacesOn = (s: GameState) => !!s.settings.surfaces;

/** Is the spell effect a surface came from still running (Grease, Sleet Storm: then their zone does the saves)? */
const running = (s: GameState, id?: Id) => !!id && Object.values(s.characters).some(c => c.effects?.some(e => e.id === id));

/** The cells of an area template ("x,y"), searched in a box around it. */
function areaCells(s: GameState, sc: Scene, shape: string, size: number, origin: 'self' | 'point', me: Token, at: [number, number], width = 5): string[] {
  const r = Math.ceil((size + width) / ftPer(s)) + 2;
  const c = origin === 'self' ? [me.x, me.y] : at;
  const out: string[] = [];
  for (let y = Math.max(0, Math.floor(c[1] - r)); y <= Math.min(sc.grid.rows - 1, Math.ceil(c[1] + r)); y++)
    for (let x = Math.max(0, Math.floor(c[0] - r)); x <= Math.min(sc.grid.cols - 1, Math.ceil(c[0] + r)); x++)
      if (inArea(s, shape, size, origin, me, at, { id: '#cell', x, y, size: 1 }, width)) out.push(`${x},${y}`);
  return out;
}

/** Living creatures standing on any of these cells (the active scene). */
function standing(s: GameState, cells: string[]) {
  const set = new Set(cells);
  return bodies(s).filter(b => !has(b.c, 'dead') && cellsUnder(b.t).some(k => set.has(k)));
}

/** A surface acts on a creature: fire and acid hurt, ice and grease trip (a DEX save). Once a turn per kind in a fight. */
export function surfaceAffect(ctx: Ctx, c: Character, kind: SurfaceKind, sf: Surface) {
  const s = ctx.state, sc = scene(s), h = SURFACE_HARM[kind];
  if (!h || !sc || has(c, 'dead')) return;
  if (h.cond && (running(s, sf.from) || has(c, h.cond))) return; // the spell's own zone saves; already down
  if (s.combat) {
    const now = stamp(s), k = `${c.id}|${kind}`;
    if (sc.surfaceHits?.[k] === now) return;
    (sc.surfaceHits ??= {})[k] = now;
  }
  if (h.dmg) {
    const n = Math.max(0, rollEv(ctx, name(c), `${kind} damage`, h.dmg).total);
    ctx.log('act', msg(kind === 'fire' ? 'log.surfFire' : 'log.surfAcid', { name: name(c) }));
    settle(ctx, `${name(c)}: ${kind}`, [{ char: c.id, damage: n, type: h.type, ...(sf.by ? { by: sf.by } : {}) }]);
  }
  if (h.cond && h.save) {
    const dc = sf.dc ?? h.dc ?? 10;
    const sv = saveRoll(ctx, c, h.save, [h.cond], dc);
    ctx.log('roll', msg('log.surfSlip', { name: name(c), sv, dc, _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
    if (sv < dc && addCond(c, h.cond, ctx)) ctx.log('act', msg('log.isCond', { name: name(c), _cond: `cond.${h.cond}` }));
  }
}

/** An element and/or a left surface on these cells of the active scene: the ground reacts, and the creatures standing
 *  where it caught fire burn, where the water froze save or are stuck, where lightning ran save or are shocked. */
export function surfaceReact(ctx: Ctx, cells: string[], inp: SurfaceInput, sc: Scene | undefined = scene(ctx.state)): Reacted | undefined {
  const s = ctx.state;
  if (!sc || !cells.length) return;
  const map = (sc.surfaces ??= {});
  const r = applySurface(map, cells, inp);
  if (!Object.keys(map).length) delete sc.surfaces;
  if (sc !== scene(s)) return r; // another scene: nobody stands there now
  const dc = inp.dc ?? 10, by = inp.by ? s.characters[inp.by] : undefined;
  if (r.ignited.length) {
    ctx.log('act', msg('log.surfIgnite'));
    for (const b of standing(s, r.ignited)) surfaceAffect(ctx, b.c, 'fire', map[cellsUnder(b.t).find(k => map[k]?.k === 'fire')!] || { k: 'fire', r: 1 });
  }
  if (r.steamed.length) ctx.log('act', msg('log.surfSteam'));
  else if (r.doused.length) ctx.log('act', msg('log.surfDouse'));
  if (r.frozen.length) {
    ctx.log('act', msg('log.surfFreeze'));
    for (const b of standing(s, r.frozen)) {
      const sv = saveRoll(ctx, b.c, 'dex', ['restrained'], dc);
      ctx.log('roll', msg('log.surfStuck', { name: name(b.c), sv, dc, _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(b.c) });
      if (sv >= dc || !addCond(b.c, 'restrained', ctx)) continue;
      ctx.log('act', msg('log.isCond', { name: name(b.c), _cond: 'cond.restrained' }));
      spellHooks.timed?.(ctx, b.c, 'restrained', { end: 'end', of: b.c.id }); // until the end of its next turn
    }
  }
  if (r.shocked.length) {
    const who = standing(s, r.shocked);
    ctx.log('act', msg('log.surfShock'));
    if (who.length) {
      const n = Math.max(0, rollEv(ctx, by ? name(by) : 'Lightning', 'Shock damage', SHOCK_DMG).total);
      const hits = who.map(b => {
        const sv = saveRoll(ctx, b.c, 'con', [], dc);
        const ok = sv >= dc;
        ctx.log('roll', msg('log.surfShockSave', { name: name(b.c), sv, dc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(b.c) });
        return { char: b.c.id, damage: ok ? Math.floor(n / 2) : n, type: 'lightning', ...(by ? { by: by.id } : {}), ...(ok ? {} : { cond: 'shocked', timed: { end: 'start' as const, of: b.c.id } }) };
      });
      settle(ctx, 'Lightning in the water', hits);
    }
  }
  return r;
}

/** A spell was cast (spells.ts cast, after it resolved): its element reacts with the ground in its area or under its
 *  targets, and it leaves its surface (shared/surfaces.ts SURFACE_SPELLS). `e` = its lasting effect, if any. */
export function surfaceCast(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, slot: number, targets: Token[], a: { at?: [number, number]; dir?: string }, e?: SpellEffect) {
  const s = ctx.state, sc = scene(s);
  if (!surfacesOn(s) || !sc) return;
  const left = SURFACE_SPELLS[key], element = elementOf(sp.type) || elementOf(sp.split?.type);
  if (!left && !element) return;
  let cells: string[] = [];
  if (left?.area) {
    const at = aimPoint(me, a);
    if (at && pointFt(s, me, at) <= (sp.range || 0)) cells = areaCells(s, sc, left.area.shape, left.area.size, 'point', me, at);
  } else if (sp.kind === 'area' && sp.shape) {
    const self = sp.origin === 'self' && sp.shape === 'circle';
    const at = self ? ([me.x, me.y] as [number, number]) : e?.zone?.at || aimPoint(me, a);
    const size = e?.zone?.size ?? (sp.size || 0) + Math.max(0, slot - sp.lvl) * (sp.up?.size || 0);
    if (at) cells = areaCells(s, sc, sp.shape, size, sp.origin === 'self' ? 'self' : 'point', e?.zone ? ({ id: '#from', ...e.zone.from } as Token) : me, at, sp.width || 5);
  } else cells = targets.filter(t => t.id !== me.id).flatMap(cellsUnder);
  cells = cells.filter(k => inGrid(sc, k));
  if (!cells.length) return;
  surfaceReact(ctx, cells, { element, leave: left?.leave, rounds: left?.rounds, dc: statsOf(c).spellDc, by: c.id, ...(e?.zone && SPELLS[key]?.zone ? { from: e.id } : {}) });
}

/** A thrown flask or torch landed on (or next to) the target: alchemist's fire burns there, oil and acid spill. */
export function surfaceThrow(ctx: Ctx, c: Character, item: string, target: Token) {
  const s = ctx.state, sc = scene(s), k = thrownSurface(item);
  if (!surfacesOn(s) || !sc || !k) return;
  surfaceReact(ctx, cellsUnder(target).filter(x => inGrid(sc, x)), { element: k.element, leave: k.leave, by: c.id });
}

/** The start of a creature's turn: what it stands in acts on it. */
export function surfaceTurnStart(ctx: Ctx, c: Character, t: Token | undefined) {
  const sc = scene(ctx.state);
  if (!surfacesOn(ctx.state) || !t || !sc?.surfaces || isOut(c)) return;
  for (const [kind, sf] of surfacesUnder(sc.surfaces, t)) surfaceAffect(ctx, c, kind, sf);
}

/** A token walked or was pushed: a surface it wasn't standing in at the start and steps into acts on it. */
export function surfaceMoved(ctx: Ctx, t: Token, path: Sq[]) {
  const s = ctx.state, sc = scene(s);
  const c = t.charId ? s.characters[t.charId] : undefined;
  if (!surfacesOn(s) || !sc?.surfaces || !c || has(c, 'dead') || path.length < 2) return;
  const start = surfacesUnder(sc.surfaces, { ...t, x: path[0][0], y: path[0][1] });
  const met = new Map<SurfaceKind, Surface>();
  for (const q of squaresOf(path).slice(1)) for (const [kind, sf] of surfacesUnder(sc.surfaces, { ...t, x: q[0], y: q[1] })) if (!start.has(kind) && !met.has(kind)) met.set(kind, sf);
  for (const [kind, sf] of met) surfaceAffect(ctx, c, kind, sf);
}

/** Every square a walk passes (straight segments between the path's corners). */
function squaresOf(path: Sq[]): Sq[] {
  const out: Sq[] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
    for (let k = 1; k <= n; k++) out.push([Math.round(ax + ((bx - ax) * k) / n), Math.round(ay + ((by - ay) * k) / n)]);
  }
  return out;
}

/** A new round of the fight: every surface on the active scene counts down; fire burns out. */
export function surfaceRound(ctx: Ctx) {
  const sc = scene(ctx.state);
  if (!surfacesOn(ctx.state) || !sc?.surfaces) return;
  const gone = tickSurfaces(sc.surfaces);
  if (!Object.keys(sc.surfaces).length) delete sc.surfaces;
  if (gone.length) ctx.log('sys', msg('log.surfFade'));
}

/** The fight is over: fire and steam are gone, the once-a-turn marks too. A rest clears the ground. */
export function surfaceFightOver(ctx: Ctx, rest = false) {
  for (const sc of Object.values(ctx.state.scenes)) {
    delete sc.surfaceHits;
    if (!sc.surfaces) continue;
    for (const [k, sf] of Object.entries(sc.surfaces)) if (rest || sf.k === 'fire' || sf.k === 'steam') delete sc.surfaces[k];
    if (!Object.keys(sc.surfaces).length) delete sc.surfaces;
  }
}

const inGrid = (sc: Scene, k: string) => {
  const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
  return x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows;
};

/** "x,y" cells inside the scene's grid, normalised; a string = the refusal. */
function cellList(sc: Scene, list: unknown): string[] | string {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return 'cells is a list of "x,y"';
  const out: string[] = [];
  for (const k of list) {
    const m = /^\s*(-?\d+)\s*,\s*(-?\d+)\s*$/.exec(String(k));
    if (!m || !inGrid(sc, `${+m[1]},${+m[2]}`)) return `Cell ${String(k)} is not inside the ${sc.grid.cols}x${sc.grid.rows} grid`;
    out.push(`${+m[1]},${+m[2]}`);
  }
  return out;
}

export const surfaceHandlers: Record<string, Handler> = {
  /** The DM side puts a surface on cells (it reacts with what is there), sets off an element on them (fire lights
   *  grease, cold freezes water, lightning shocks it), removes surfaces or clears the scene.
   *  { scene?, kind?, element?, cells?: ["x,y"], rounds?, dc? (saves against it, default 10), remove?: ["x,y"], clear? } */
  surface(ctx, a: { scene?: Id; kind?: string; element?: string; cells?: string[]; rounds?: number; dc?: number; remove?: string[]; clear?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const s = ctx.state;
    if (!surfacesOn(s)) return refuse('err.surfacesOff');
    const sc = a.scene ? s.scenes[a.scene] : scene(s);
    if (!sc) return 'No such scene';
    if (a.kind !== undefined && !SURFACE_KINDS.includes(a.kind as SurfaceKind)) return `kind is one of ${SURFACE_KINDS.join(', ')}`;
    if (a.element !== undefined && !['fire', 'cold', 'lightning'].includes(a.element)) return 'element is fire, cold or lightning';
    const cells = cellList(sc, a.cells), remove = cellList(sc, a.remove);
    if (typeof cells === 'string') return cells;
    if (typeof remove === 'string') return remove;
    if ((a.kind || a.element) && !cells.length) return 'Which cells? (cells: ["x,y", ...])';
    if (!a.kind && !a.element && !remove.length && !a.clear) return 'Nothing to do: give kind or element with cells, remove, or clear';
    if (a.clear) delete sc.surfaces;
    for (const k of remove) delete sc.surfaces?.[k];
    if (sc.surfaces && !Object.keys(sc.surfaces).length) delete sc.surfaces;
    const rounds = a.rounds === undefined ? undefined : Math.max(1, Math.min(1000, Math.round(Number(a.rounds)) || 1));
    const dc = a.dc === undefined ? undefined : Math.max(1, Math.min(30, Math.round(Number(a.dc)) || 10));
    const r = a.kind || a.element ? surfaceReact(ctx, cells, { leave: a.kind as SurfaceKind | undefined, element: a.element as Element | undefined, rounds, dc }, sc) : undefined;
    return { data: { surfaces: Object.keys(sc.surfaces || {}).length, ...(r ? { ignited: r.ignited.length, steamed: r.steamed.length, frozen: r.frozen.length, shocked: r.shocked.length, doused: r.doused.length } : {}) } };
  },
};
