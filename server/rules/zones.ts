// Spell areas that stay on the map while the spell lasts (SpellDef.zone, data in shared/spells/): Moonbeam, Cloud of
// Daggers, Spirit Guardians, Cloudkill, Insect Plague, Hunger of Hadar, Stinking Cloud, Sleet Storm, Spike Growth,
// Web, Grease, Black Tentacles, Flaming Sphere, Guardian of Faith and the walls. The caster's SpellEffect keeps
// where it is (`zone`); a creature is hit when it appears, when it enters (the first time on a turn, pushed in
// too), starts or ends its turn inside, or moves inside, as each spell's `zone` says; one hit a turn at most.
// After every action syncZones puts each zone's cells on the scene (drawn by the client, read by collision.ts for
// difficult terrain and vision.ts for magical darkness and fog). Globe of Invulnerability and Antilife Shell are
// barriers (globeBlocks, shellBlocks, the walk's fence).
// shortcut: a wall is a straight line across the aim (no Wall of Fire ring or hot side, no Wall of Ice panels),
// and only moves through core.walk (fights, pushes, approaches) trigger them.
import type { Character, GameState, Scene, SceneZone, SpellEffect, Token } from '../../shared/types.ts';
import { SPELLS, scaleDice, spellDice, statsOf, title, type SpellDef, type ZoneHit } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import type { Sq } from '../../shared/collision.ts';
import { refuse, tokenOfChar, type Ctx } from '../table.ts';
import { addCond, bodies, dropConds, ftPer, has, hostile, inArea, isOut, name, pointFt, rollEv, saveRoll, settle, spellHooks, stamp } from './core.ts';
import { concOf, condHeld, endConcentration, endEffect, saves } from './spells.ts';
import { typeOf } from './spell-conds.ts';
import { surfaceMoved, surfacesOn } from './surfaces.ts';
import { SLOW_SURFACES } from '../../shared/surfaces.ts';

type Running = { x: Character; e: SpellEffect; sp: SpellDef; key: string };
const spKey = (key: string) => `sp.${key}`;

/** Every zone on the map: its caster, effect and spell. */
function zones(ctx: Ctx): Running[] {
  const out: Running[] = [];
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of x.effects || []) {
      const sp = SPELLS[e.spell];
      if (sp?.zone?.follow && !e.held) e.zone ??= { at: [0, 0], from: { x: 0, y: 0, size: 1 } }; // older saves: an aura needs no place
      if (sp?.zone && e.zone) out.push({ x, e, sp, key: e.spell });
    }
  }
  return out;
}
const running = (z: Running) => !!z.x.effects?.includes(z.e);

/** Is this token inside the zone, or within `pad` ft of it (ending a turn near a wall of fire)? */
export function inZone(ctx: Ctx, z: Running, t: Token, pad = 0) {
  const s = ctx.state, { x, e, sp } = z;
  if (sp.zone!.follow) {
    const me = tokenOfChar(s, x.id);
    if (me && t.id === me.id) return !!sp.allies; // an aura of the caster's side includes the caster
    return !!me && inArea(s, 'circle', (sp.aura || sp.size || 0) + pad, 'self', me, [me.x, me.y], t);
  }
  const at = e.zone!.at, f = e.zone!.from;
  const from = { id: '', x: f.x, y: f.y, size: f.size } as Token;
  const shape = sp.shape || 'circle';
  const size = (e.zone!.size ?? sp.size ?? 0) + (shape === 'circle' ? pad : shape === 'wall' ? 0 : pad * 2);
  // a line or cone runs from where the caster stood toward the aim (Gust of Wind); the rest sit on the aimed point
  const origin = shape === 'line' || shape === 'cone' ? 'self' : 'point';
  return inArea(s, shape, size, origin, from, at, t, (sp.width || 5) + (shape === 'wall' ? pad * 2 : 0));
}

/** Who it touches: everyone, or only the caster's foes (Spirit Guardians, Guardian of Faith). */
const touches = (z: Running, c: Character) => !has(c, 'dead') && (!z.sp.foes || hostile(z.x, c)) && (!z.sp.allies || !hostile(z.x, c));

/** The zone's effect on these creatures: its own (dmg, save, condition) or `alt` (another moment's effect). */
function hit(ctx: Ctx, z: Running, chars: Character[], alt?: ZoneHit) {
  const { x, e, sp, key } = z, zone = sp.zone!;
  if (!chars.length || !running(z)) return;
  const now = stamp(ctx.state);
  for (const c of chars) (e.zone!.hits ??= {})[c.id] = now;
  const st = statsOf(x), dc = e.dc ?? st.spellDc;
  const spec: SpellDef = alt ? { ...sp, dmg: alt.dmg ?? sp.dmg, type: alt.type ?? sp.type, save: alt.save, half: alt.half, cond: undefined } : sp;
  // creatures it already holds: Black Tentacles squeeze them (no save), Web doesn't catch them twice
  const held = alt ? [] : chars.filter(c => e.targets.includes(c.id) && !!sp.cond);
  const fresh = chars.filter(c => !held.includes(c));
  const dice = alt?.dmg ?? spellDice(sp, e.slot, st.castLevel);
  if (!fresh.length && !(zone.held && held.length)) return;
  const rolled = dice ? Math.max(0, rollEv(ctx, name(x), `${title(key)} damage`, dice).total) : 0;
  let dealt = 0;
  if (zone.held && held.length && rolled) {
    settle(ctx, `${name(x)}: ${title(key)}`, held.map(c => ({ char: c.id, damage: rolled, type: sp.type, by: x.id, spell: true })));
    dealt += rolled * held.length;
  }
  if (fresh.length) {
    const r = saves(ctx, x, key, spec, fresh, rolled, dc, e.slot);
    if (spec.cond && r.failed.length) {
      e.targets = [...new Set([...e.targets, ...r.failed])];
      e.conds = spec.cond.split(',');
      if (sp.repeat) e.save ??= { ab: sp.repeat, dc }; // Snare: a save at the end of each of its turns
    }
    if (zone.once) {
      // a trap (Snare): sprung, the area is gone; the spell lasts while it holds someone
      delete e.zone;
      if (!e.targets.length) endEffect(ctx, x, e, true);
    }
    for (const id of r.failedAll) {
      const eco = zone.lose ? ctx.state.combat?.economy[id] : undefined;
      if (eco) {
        eco.action = false; // Stinking Cloud: the turn's action goes on retching
        ctx.log('act', msg('log.zoneLose', { name: name(ctx.state.characters[id]), _sp: spKey(key) }));
      }
    }
    dealt += r.failedAll.length * rolled + (fresh.length - r.failedAll.length) * (spec.half ? Math.floor(rolled / 2) : 0);
  }
  if (zone.pool && rolled) {
    e.zone!.dealt = (e.zone!.dealt || 0) + dealt;
    if (e.zone!.dealt >= zone.pool) endEffect(ctx, x, e); // Guardian of Faith: 60 damage dealt, it vanishes
  }
}

/** Conditions only for those inside (Hunger of Hadar's blindness, Spirit Guardians' half speed), kept up to date. */
export function zoneInside(ctx: Ctx) {
  for (const z of zones(ctx)) {
    const cond = z.sp.zone!.inside;
    if (!cond) continue;
    const now = new Set(bodies(ctx.state).filter(b => touches(z, b.c) && inZone(ctx, z, b.t)).map(b => b.c.id));
    for (const id of z.e.targets.filter(id => !now.has(id))) {
      z.e.targets = z.e.targets.filter(x => x !== id);
      const c = ctx.state.characters[id];
      if (c && !condHeld(ctx, id, cond, z.e)) dropConds(c, y => y === cond);
    }
    for (const id of now) {
      if (z.e.targets.includes(id)) continue;
      z.e.targets.push(id);
      z.e.conds = [cond];
      addCond(ctx.state.characters[id], cond, ctx);
    }
  }
}

/** A zone was just cast: everyone hit by its appearance counts as hit this turn; the inside conditions apply. */
export function zoneCast(ctx: Ctx, c: Character, e: SpellEffect) {
  const z: Running = { x: c, e, sp: SPELLS[e.spell], key: e.spell };
  if (z.sp.zone!.on.includes('cast')) {
    const now = stamp(ctx.state);
    for (const b of bodies(ctx.state)) if (touches(z, b.c) && inZone(ctx, z, b.t)) (e.zone!.hits ??= {})[b.c.id] = now;
  }
  zoneInside(ctx);
}

/** The caster moves the zone with `again` (Moonbeam: an action, 60 ft; Flaming Sphere: a bonus action, 30 ft and a
 *  ram into the creature on the aimed square). Returns a refusal or the creatures it hit. */
export function zoneShift(ctx: Ctx, c: Character, me: Token, e: SpellEffect, at: [number, number]): string | string[] {
  const s = ctx.state, sp = SPELLS[e.spell], zone = sp.zone!, z: Running = { x: c, e, sp, key: e.spell };
  const d = pointFt(s, { x: e.zone!.at[0], y: e.zone!.at[1], size: 1 }, at);
  if (zone.shift && d > zone.shift) return refuse('err.tooFarFor', { d, what: title(e.spell), ft: zone.shift });
  e.zone!.at = at;
  e.zone!.from = { x: me.x, y: me.y, size: me.size };
  const now = stamp(s);
  if (zone.quiet) return (zoneInside(ctx), []); // Gust of Wind: a new direction blows nobody over by itself
  const list = zone.ram
    ? bodies(s).filter(b => b.c.id !== c.id && touches(z, b.c) && at[0] >= b.t.x && at[0] < b.t.x + b.t.size && at[1] >= b.t.y && at[1] < b.t.y + b.t.size).slice(0, 1)
    : bodies(s).filter(b => touches(z, b.c) && inZone(ctx, z, b.t) && e.zone!.hits?.[b.c.id] !== now);
  hit(ctx, z, list.map(b => b.c));
  zoneInside(ctx);
  return list.map(b => name(b.c));
}

/** The start of a creature's turn: the caster's clouds drift, then the zones it stands in act (and Sleet Storm
 *  shakes its concentration). */
export function zoneTurnStart(ctx: Ctx, c: Character) {
  const s = ctx.state, f = ftPer(s);
  for (const z of zones(ctx)) {
    const ft = z.sp.zone!.drift, me = tokenOfChar(s, c.id);
    if (z.x.id !== c.id || !ft || !me) continue;
    const at = z.e.zone!.at, dx = at[0] - me.x, dy = at[1] - me.y, l = Math.hypot(dx, dy);
    if (l) z.e.zone!.at = [Math.round(at[0] + (dx / l) * (ft / f)), Math.round(at[1] + (dy / l) * (ft / f))]; // Cloudkill rolls away
  }
  zoneInside(ctx);
  const t = tokenOfChar(s, c.id);
  if (!t || isOut(c)) return;
  const now = stamp(s);
  for (const z of zones(ctx)) {
    if (!running(z) || !touches(z, c) || !inZone(ctx, z, t)) continue;
    const zone = z.sp.zone!;
    if (zone.conc && concOf(c)) {
      const dc = z.e.dc ?? statsOf(z.x).spellDc;
      const sv = saveRoll(ctx, c, 'con', ['concentration'], dc);
      ctx.log('roll', msg('log.concSave', { _sp: spKey(concOf(c)!.spell), sv, dc, _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
      if (sv < dc) endConcentration(ctx, c, true);
    }
    if (zone.on.includes('start') && z.e.zone!.hits?.[c.id] !== now) hit(ctx, z, [c]);
  }
}

/** The end of a creature's turn inside a zone (or near it: Wall of Fire, Flaming Sphere). */
export function zoneTurnEnd(ctx: Ctx, c: Character) {
  const t = tokenOfChar(ctx.state, c.id);
  if (!t || isOut(c)) return;
  for (const z of zones(ctx)) {
    const zone = z.sp.zone!;
    if (!running(z) || !touches(z, c) || !(zone.on.includes('end') || zone.end) || !inZone(ctx, z, t, zone.near || 0)) continue;
    if (zone.on.includes('end')) hit(ctx, z, [c]);
    if (zone.end) hit(ctx, z, [c], zone.end);
  }
}

/** Every square a walk passes, the first one included (straight segments between the path's corners). */
function squaresOf(path: Sq[]): Sq[] {
  const out: Sq[] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
    for (let k = 1; k <= n; k++) out.push([Math.round(ax + ((bx - ax) * k) / n), Math.round(ay + ((by - ay) * k) / n)]);
  }
  return out;
}

/** A token walked or was pushed: zones it entered act, Spike Growth cuts it for every 5 ft inside. */
spellHooks.moved = (ctx, t, path) => {
  surfaceMoved(ctx, t, path); // fire, acid, ice, grease stepped into (optional rule, server/rules/surfaces.ts)
  const list = zones(ctx);
  if (!list.length) return;
  const c = t.charId ? ctx.state.characters[t.charId] : undefined;
  if (c && !has(c, 'dead')) {
    const squares = squaresOf(path), now = stamp(ctx.state), f = ftPer(ctx.state);
    for (const z of list) {
      if (!running(z) || !touches(z, c)) continue;
      const zone = z.sp.zone!;
      const inAt = (q: Sq) => inZone(ctx, z, { ...t, x: q[0], y: q[1] });
      const inside = squares.map(inAt);
      if (zone.move) {
        const steps = Math.floor((inside.slice(1).filter(Boolean).length * f) / 5);
        if (steps) {
          const n = Math.max(0, rollEv(ctx, name(z.x), `${title(z.key)} damage`, scaleDice(zone.move, steps)).total);
          settle(ctx, `${name(z.x)}: ${title(z.key)}`, [{ char: c.id, damage: n, type: z.sp.type, by: z.x.id, spell: true }]);
        }
      }
      if (!inside[0] && inside.slice(1).some(Boolean) && (zone.on.includes('enter') || zone.enter) && z.e.zone!.hits?.[c.id] !== now) hit(ctx, z, [c], zone.enter);
    }
  }
  // Antilife Shell: its caster walked it onto a creature it keeps out: the spell ends
  for (const z of list) {
    if (!z.sp.shell || z.x.id !== t.charId || !running(z)) continue;
    if (bodies(ctx.state).some(b => shellKeepsOut(ctx, z, b.c) && inZone(ctx, z, b.t))) endEffect(ctx, z.x, z.e);
  }
  zoneInside(ctx);
};

/* ------------------------------------------------------------------ the scene's view of the zones */

/** The cells a zone covers ("x,y"), searched in a box around it. */
function cellsOf(ctx: Ctx, z: Running): string[] {
  const s = ctx.state, sc = s.scenes[s.activeScene], f = ftPer(s), sp = z.sp;
  const me = sp.zone!.follow ? tokenOfChar(s, z.x.id) : undefined;
  if (sp.zone!.follow && !me) return [];
  const ft = (z.e.zone!.size ?? sp.size ?? 0) + (sp.aura || 0) + (sp.width || 5);
  const r = Math.ceil(ft / f) + 2;
  const c = me ? [me.x + me.size / 2, me.y + me.size / 2] : sp.shape === 'line' || sp.shape === 'cone' ? [z.e.zone!.from.x, z.e.zone!.from.y] : z.e.zone!.at;
  const out: string[] = [];
  for (let y = Math.max(0, Math.floor(c[1] - r)); y <= Math.min(sc.grid.rows - 1, Math.ceil(c[1] + r)); y++)
    for (let x = Math.max(0, Math.floor(c[0] - r)); x <= Math.min(sc.grid.cols - 1, Math.ceil(c[0] + r)); x++)
      if (inZone(ctx, z, { id: '#cell', x, y, size: 1 })) out.push(`${x},${y}`);
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** After every action (server/table.ts act): the active scene's zones as everyone sees them, and what the rules
 *  read from the scene: difficult terrain (shared/collision.ts), magical darkness and fog (shared/vision.ts), wind. */
export function syncZones(s: GameState) {
  const sc = s.scenes[s.activeScene];
  if (!sc) return;
  const ctx = { state: s } as Ctx;
  const out: SceneZone[] = [], hard = new Set<string>(), dark = new Set<string>(), fog = new Set<string>(), winds: NonNullable<Scene['winds']> = [];
  for (const z of zones(ctx)) {
    const cells = cellsOf(ctx, z);
    if (!cells.length) continue;
    out.push({ id: z.e.id, spell: z.key, by: z.x.id, cells });
    if (z.sp.difficult) for (const k of cells) hard.add(k);
    if (z.sp.obscure === 'dark') for (const k of cells) dark.add(k);
    if (z.sp.obscure === 'fog') for (const k of cells) fog.add(k);
    if (z.sp.zone!.wind) winds.push({ cells, at: [z.e.zone!.from.x, z.e.zone!.from.y] });
  }
  for (const k of sc.rough || []) hard.add(k); // difficult terrain the DM painted (the walls handler's `rough`)
  // surfaces (optional rule, server/rules/surfaces.ts): ice and grease are difficult terrain, steam blocks sight like fog
  if (surfacesOn(s)) for (const [k, sf] of Object.entries(sc.surfaces || {})) {
    if (SLOW_SURFACES.includes(sf.k)) hard.add(k);
    else if (sf.k === 'steam') fog.add(k);
  }
  const set = <K extends 'zones' | 'difficult' | 'obscured' | 'winds'>(k: K, v: Scene[K] | undefined) => {
    if (v === undefined) delete sc[k];
    else if (!same(sc[k], v)) sc[k] = v;
  };
  set('zones', out.length ? out : undefined);
  set('difficult', hard.size ? [...hard] : undefined);
  set('obscured', dark.size || fog.size ? { ...(dark.size ? { dark: [...dark] } : {}), ...(fog.size ? { fog: [...fog] } : {}) } : undefined);
  set('winds', winds.length ? winds : undefined);
}

/* ------------------------------------------------------------------ barriers */

/** Globe of Invulnerability: a spell of this slot cast from outside can't reach a creature inside (5th level or
 *  lower, one more level for each slot above 6th). */
export function globeBlocks(ctx: Ctx, caster: Character, target: Character, slot: number) {
  const s = ctx.state, ct = tokenOfChar(s, caster.id), tt = tokenOfChar(s, target.id);
  if (!tt || caster.id === target.id) return false;
  return zones(ctx).some(z => z.sp.globe && running(z) && slot <= 5 + Math.max(0, z.e.slot - 6) && inZone(ctx, z, tt) && !(ct && inZone(ctx, z, ct)));
}

/** Is this creature inside a Silence (no spoken spells, no thunder damage)? */
export function inSilence(ctx: Ctx, c: Character) {
  const t = tokenOfChar(ctx.state, c.id);
  return !!t && zones(ctx).some(z => z.sp.obscure === 'silence' && running(z) && inZone(ctx, z, t));
}

/** Does this Antilife Shell keep the creature out (anyone but its caster, undead and constructs)? */
const shellKeepsOut = (ctx: Ctx, z: Running, c: Character) => c.id !== z.x.id && !has(c, 'dead') && !/undead|construct/.test(typeOf(ctx.state, c));

/** Antilife Shell: a creature it keeps out can't reach through it (melee) to someone inside. */
export function shellBlocks(ctx: Ctx, att: Character, tgt: Character) {
  const s = ctx.state, at = tokenOfChar(s, att.id), tt = tokenOfChar(s, tgt.id);
  if (!at || !tt) return false;
  return zones(ctx).some(z => z.sp.shell && running(z) && shellKeepsOut(ctx, z, att) && !inZone(ctx, z, at) && inZone(ctx, z, tt));
}

/** Antilife Shell: the part of a walk a creature it keeps out may take (it stops at the barrier). */
spellHooks.fence = (ctx, t, path) => {
  const c = t.charId ? ctx.state.characters[t.charId] : undefined;
  const list = c ? zones(ctx).filter(z => z.sp.shell && running(z) && shellKeepsOut(ctx, z, c) && !inZone(ctx, z, t)) : [];
  if (!list.length) return path;
  const out: Sq[] = [path[0]];
  for (const q of squaresOf(path).slice(1)) {
    if (list.some(z => inZone(ctx, z, { ...t, x: q[0], y: q[1] }))) break;
    out.push(q);
  }
  return out;
};
