// Spells that reach past one roll (shared/spells data flags, called from server/rules/spells.ts): riders over time
// (Melf's Acid Arrow's later burn, Phantasmal Force's turn damage, Heat Metal's drop-or-suffer), who a spell can
// touch at all (willing creatures, humanoids, INT, Sleep's immunities), what a target leaves behind when a spell
// lets it go (Calm Emotions' suppressed charms come back, sides it changed come back).
import type { Character, Id, SpellEffect, Token } from '../../shared/types.ts';
import { SPELLS, avgHit, speedOf, spellDice, statsOf, title, weaponInfo, type SpellDef } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import { weaponsOf } from '../../shared/hotbar.ts';
import { reachable } from '../../shared/collision.ts';
import { perSquare } from '../../shared/grid.ts';
import { boxesSee } from '../../shared/vision.ts';
import { charOfToken, refuse, scene, tokenOf, tokenOfChar, type Ctx } from '../table.ts';
import { hooks } from './classes.ts';
import { addCond, bodies, freeAt, ftPer, gap, has, hostile, isOut, name, rollEv, saveRoll, settle, spellHooks, stamp } from './core.ts';
import { condHeld, endEffect, freeTarget } from './spells.ts';
import { heldBy, typeOf } from './spell-conds.ts';
import { provokingWalk } from './opportunity.ts';
import { weaponAttack } from './combat.ts';

const spKey = (key: string) => `sp.${key}`;

/* ------------------------------------------------------------------ who it touches */

/** Is this creature a humanoid (a PC, or a creature whose type is unknown or says so)? */
export function humanoidOk(ctx: Ctx, x: Character) {
  const t = typeOf(ctx.state, x);
  return x.kind === 'pc' || !t || /humanoid/.test(t) || !/aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|monstrosity|ooze|plant|undead/.test(t);
}

/** Creatures this spell can't affect at all (Tasha's: INT 4 or less; Crown of Madness, Calm Emotions: humanoids only). */
export function unaffected(ctx: Ctx, sp: SpellDef, x: Character) {
  return (!!sp.minInt && x.sheet.abilities.int < sp.minInt) || (!!sp.humanoid && !humanoidOk(ctx, x));
}

/** Sleep passes over undead, creatures immune to being charmed and the fey-blooded (elves: magic can't put them to sleep). */
export function sleepless(ctx: Ctx, x: Character) {
  const tpl = x.libraryId ? ctx.state.library[x.libraryId] : undefined;
  return /undead/.test(typeOf(ctx.state, x)) || !!tpl?.condImmune?.includes('charmed') || hooks.immune(x, 'charmed', ctx) || /\belf\b|elven|half-elf|drow/i.test(x.sheet.race || '');
}

/** The duration in rounds for this slot (Hex: 8 hours from a 3rd-level slot, Dominate Beast: 10 minutes from 5th). */
export function roundsFor(sp: SpellDef, slot: number) {
  let r = sp.rounds;
  for (const [l, n] of Object.entries(sp.longer || {})) if (slot >= Number(l)) r = n;
  return r;
}

/** Why a melee attack can't reach between these two (Levitate: one floats 20 ft up), or undefined. */
export function reachBlock(att: Character, tgt: Character): string | undefined {
  if (has(att, 'levitating') !== has(tgt, 'levitating')) return 'levitating';
}

/* ------------------------------------------------------------------ riders */

/** Melf's Acid Arrow: a missed arrow still splashes half; a hit burns again at the end of the target's next turn. */
export function arrowAfter(ctx: Ctx, c: Character, key: string, sp: SpellDef, slot: number, hits: { char: Id; miss?: boolean; held?: boolean }[]) {
  const s = ctx.state, st = statsOf(c);
  for (const h of hits) {
    if (h.held) continue;
    if (h.miss && sp.missHalf) {
      const n = Math.floor(Math.max(0, rollEv(ctx, name(c), `${title(key)} damage`, spellDice(sp, slot, st.castLevel)).total) / 2);
      settle(ctx, `${name(c)}: ${title(key)}`, [{ char: h.char, damage: n, type: sp.type, by: c.id, spell: true }]);
    } else if (!h.miss && sp.later) {
      if (s.combat) (c.effects ??= []).push({ id: `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, spell: key, slot, left: 2, targets: [h.char], later: true, set: stamp(s) });
      else laterHit(ctx, c, key, sp, slot, h.char);
    }
  }
}
function laterHit(ctx: Ctx, c: Character, key: string, sp: SpellDef, slot: number, id: Id) {
  const n = Math.max(0, rollEv(ctx, name(c), `${title(key)} damage`, spellDice(sp, slot, statsOf(c).castLevel, sp.later)).total);
  settle(ctx, `${name(c)}: ${title(key)}`, [{ char: id, damage: n, type: sp.type, by: c.id, spell: true }]);
}

/** The end of a creature's turn: the later burns waiting for it (Melf's Acid Arrow). */
export function ridersTurnEnd(ctx: Ctx, c: Character) {
  const now = stamp(ctx.state);
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (!e.later || !e.targets.includes(c.id) || e.set === now) continue;
      x.effects = x.effects!.filter(y => y !== e);
      if (!has(c, 'dead')) laterHit(ctx, x, e.spell, SPELLS[e.spell], e.slot, c.id);
    }
  }
}

/** The start of a held creature's turn: Phantasmal Force's 1d6 psychic. */
export function ridersTurnStart(ctx: Ctx, c: Character) {
  for (const x of Object.values(ctx.state.characters)) {
    for (const e of x.effects || []) {
      const sp = SPELLS[e.spell];
      if (!sp?.turnDmg || !e.targets.includes(c.id) || has(c, 'dead') || c.sheet.hp.cur <= 0) continue;
      const n = Math.max(0, rollEv(ctx, name(x), `${title(e.spell)} damage`, spellDice(sp, e.slot, statsOf(x).castLevel, sp.turnDmg)).total);
      settle(ctx, `${name(x)}: ${title(e.spell)}`, [{ char: c.id, damage: n, type: sp.type, by: x.id, spell: true }]);
    }
  }
}

const METAL = /sword|axe|mace|dagger|spear|halberd|glaive|pike|trident|flail|morningstar|hammer|\bpick\b|scimitar|rapier|sickle|lance|chain|plate|\bmail\b|scale|splint|breastplate|shield|iron|steel|helm|gauntlet/i;
const METAL_ARMOR = /chain|plate|\bmail\b|scale|splint|breastplate/i;
/** What metal the creature holds (a weapon it can drop) or wears (armor): Heat Metal needs one. */
export function metalOf(c: Character) {
  const weapon = weaponsOf(c).find(w => METAL.test(w.name));
  const armor = c.sheet.inventory.find(l => METAL_ARMOR.test(l)) || (c.sheet.features.find(f => METAL_ARMOR.test(f.split('.')[0])) ?? undefined);
  return weapon || armor ? { weapon: weapon?.name, armor } : undefined;
}

/** Heat Metal's damage landed: a CON save or it drops the weapon; if it keeps the metal (saved, or wears it), it
 *  has disadvantage on attacks and checks until the start of the caster's next turn. */
export function heatAfter(ctx: Ctx, c: Character, tc: Character) {
  const m = metalOf(tc);
  if (!m || has(tc, 'dead') || tc.sheet.hp.cur <= 0) return;
  const dc = statsOf(c).spellDc;
  const sv = saveRoll(ctx, tc, 'con', undefined, dc);
  const ok = sv >= dc;
  ctx.log('roll', msg('log.repeatSave', { name: name(tc), _sp: spKey('heat metal'), sv, dc, _ab: 'ab.con', _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(tc) });
  if (!ok && m.weapon) {
    addCond(tc, 'disarmed', ctx);
    ctx.log('act', msg('log.dropsHot', { name: name(tc), item: m.weapon }));
    return;
  }
  if (addCond(tc, 'heated', ctx)) spellHooks.timed?.(ctx, tc, 'heated', { end: 'start', of: c.id });
}

/* ------------------------------------------------------------------ casting riders */

/** After a cast made its effect: what the picked option does (Calm Emotions: charms suppressed or hostility gone). */
export function afterCast(ctx: Ctx, c: Character, e: SpellEffect) {
  const s = ctx.state;
  if (SPELLS[e.spell]?.control === 'dominate') {
    // Dominate: it joins the caster's side and obeys it (its player, or the AI / the engine for an NPC caster)
    for (const id of e.targets) {
      const x = s.characters[id];
      if (!x || x.id === c.id) continue;
      (e.sides ??= {})[id] = x.side;
      x.side = c.side;
      x.owner = c.id;
      ctx.log('act', msg('log.dominated', { name: name(x), owner: name(c) }));
    }
  }
  if (e.spell === 'calm emotions') {
    for (const id of e.targets) {
      const x = s.characters[id];
      if (!x) continue;
      if (e.pick === 'indifferent') {
        if (!hostile(c, x)) continue;
        (e.sides ??= {})[id] = x.side;
        x.side = 'neutral';
        ctx.log('act', msg('log.indifferent', { name: name(x) }));
      } else x.conditions = x.conditions.filter(k => k !== 'charmed' && k !== 'frightened'); // suppressed while it lasts
    }
  }
}

/* ------------------------------------------------------------------ taking over a turn */

/** The creature's turn is over (Command, Confusion): no action, bonus action or movement left. */
function spendTurn(ctx: Ctx, c: Character) {
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) Object.assign(eco, { action: false, bonus: false, moved: 1e4, attacks: 0, hasteAction: false });
}

/** Squares the token can walk to with `ft` feet of movement (and stand on), with their paths. */
function walkable(ctx: Ctx, t: Token, ft: number) {
  const s = ctx.state, k = perSquare(scene(s).grid);
  return reachable(scene(s), t, t.size, Math.max(0, ft)).filter(p => (k === 1 || ((p.x - t.x) % k === 0 && (p.y - t.y) % k === 0)) && (p.x === t.x && p.y === t.y || freeAt(s, p.x, p.y, t.size, t.id))).map(p => ({ ...p, size: t.size }));
}
const moveLeft = (ctx: Ctx, c: Character) => speedOf(c) - (ctx.state.combat?.economy[c.id]?.moved || 0);
const walkPath = (ctx: Ctx, t: Token, p: { x: number; y: number; path: () => [number, number][] }, count = true) =>
  p.x === t.x && p.y === t.y ? undefined : provokingWalk(ctx, t, p.path(), { count });

/** Runs as far from `from` as `ft` feet of movement get it (Command: flee, Eyebite: panicked, Dissonant Whispers). */
function runFrom(ctx: Ctx, t: Token, from: Token, ft: number, count = true) {
  const list = walkable(ctx, t, ft);
  if (!list.length) return;
  const best = list.reduce((a, b) => (gap(ctx.state, b, from) > gap(ctx.state, a, from) || (gap(ctx.state, b, from) === gap(ctx.state, a, from) && b.ft < a.ft) ? b : a));
  walkPath(ctx, t, best, count);
}

/** The best melee weapon it has, and a creature other than itself in reach (the caster's pick first). */
function meleeVictim(ctx: Ctx, c: Character, t: Token, pick?: (b: { t: Token; c: Character }) => number) {
  const s = ctx.state;
  const w = weaponsOf(c).filter(a => weaponInfo(a).reach > 0).sort((a, b) => avgHit(b.damage) - avgHit(a.damage))[0];
  if (!w) return;
  const reach = weaponInfo(w).reach;
  const near = bodies(s).filter(b => b.c.id !== c.id && !isOut(b.c) && !has(b.c, 'banished') && gap(s, t, b.t) <= reach);
  if (!near.length) return;
  const b = pick ? near.slice().sort((x, y) => pick(x) - pick(y))[0] : near.length === 1 ? near[0] : near[rollEv(ctx, name(c), 'Confusion (target)', `1d${near.length}`).total - 1];
  return { w, b };
}

/** The start of a creature's turn in a fight: spells that decide what it does (Command, Confusion, Crown of
 *  Madness, Eyebite's panic). Players and monsters alike: the engine plays the forced part, the rest of the
 *  turn is theirs. */
export function controlTurnStart(ctx: Ctx, c: Character) {
  const s = ctx.state, eco = s.combat?.economy[c.id], t = tokenOfChar(s, c.id);
  if (!eco || !t || isOut(c) || ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified'].some(k => has(c, k))) return;
  // Command: the word it obeys
  const cmd = has(c, 'commanded') ? heldBy(s, c, 'command') : undefined;
  if (cmd) {
    const word = cmd.e.picks?.[c.id] ?? cmd.e.pick ?? 'halt', from = tokenOfChar(s, cmd.x.id);
    const target = name(cmd.x);
    if (word === 'approach' && from) {
      const list = walkable(ctx, t, moveLeft(ctx, c));
      const best = list.length ? list.reduce((a, b) => (gap(s, b, from) < gap(s, a, from) || (gap(s, b, from) === gap(s, a, from) && b.ft < a.ft) ? b : a)) : undefined;
      if (best) walkPath(ctx, t, best);
    } else if (word === 'flee' && from) runFrom(ctx, t, from, moveLeft(ctx, c) + speedOf(c)); // the fastest way: it Dashes
    else if (word === 'drop') addCond(c, 'disarmed', ctx);
    else if (word === 'grovel') addCond(c, 'prone', ctx);
    ctx.log('act', msg(`log.cmd.${word}`, { name: name(c), target }));
    spendTurn(ctx, c);
    return;
  }
  // Confusion: a d10 says what it does this turn (no reactions while confused)
  if (has(c, 'confused')) {
    eco.reaction = false;
    const d = rollEv(ctx, name(c), 'Confusion', '1d10').total;
    if (d === 1) {
      const dirs = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
      const [dx, dy] = dirs[rollEv(ctx, name(c), 'Confusion (direction)', '1d8').total - 1];
      const n = Math.floor(moveLeft(ctx, c) / ftPer(s));
      let to: [number, number] = [t.x, t.y];
      for (let i = 1; i <= n; i++) {
        const q: [number, number] = [t.x + dx * i, t.y + dy * i];
        if (!freeAt(s, q[0], q[1], t.size, t.id)) break;
        to = q;
      }
      if (to[0] !== t.x || to[1] !== t.y) provokingWalk(ctx, t, [[t.x, t.y], to], { count: true });
      ctx.log('act', msg('log.conf.wander', { name: name(c) }));
      spendTurn(ctx, c);
    } else if (d <= 6) {
      ctx.log('act', msg('log.conf.idle', { name: name(c) }));
      spendTurn(ctx, c);
    } else if (d <= 8) {
      const v = meleeVictim(ctx, c, t);
      if (v) {
        ctx.log('act', msg('log.conf.lash', { name: name(c), target: name(v.b.c) }));
        weaponAttack(ctx, c, t, v.w, v.b.t);
      } else ctx.log('act', msg('log.conf.flail', { name: name(c) }));
      spendTurn(ctx, c);
    } else ctx.log('act', msg('log.conf.free', { name: name(c) }));
    return;
  }
  // Crown of Madness: before moving, a melee attack on the creature the caster picked (else on one of the caster's foes)
  const crown = has(c, 'charmed') ? heldBy(s, c, 'crown of madness') : undefined;
  if (crown && eco.action) {
    const pick = crown.e.on ? tokenOf(s, crown.e.on) : undefined;
    const v = meleeVictim(ctx, c, t, b => (b.t.id === pick?.id ? 0 : b.c.id === crown.x.id ? 3 : hostile(crown.x, b.c) ? 1 : 2));
    if (v) {
      ctx.log('act', msg('log.crownAttack', { name: name(c), target: name(v.b.c), _sp: spKey('crown of madness') }));
      weaponAttack(ctx, c, t, v.w, v.b.t);
      eco.action = false;
    }
  }
  // Eyebite, panicked: it Dashes away from the caster; 60 ft away and out of its sight, the panic ends
  for (const x of Object.values(s.characters)) {
    const e = x.effects?.find(y => y.spell === 'eyebite' && y.targets.includes(c.id) && (y.picks?.[c.id] ?? y.pick) === 'panicked');
    const from = e && tokenOfChar(s, x.id);
    if (!e || !from || !has(c, 'frightened')) continue;
    if (gap(s, t, from) >= 60 && !boxesSee(scene(s), from, t)) {
      freeTarget(ctx, x, e, c.id);
      continue;
    }
    runFrom(ctx, t, from, moveLeft(ctx, c) + speedOf(c));
    eco.action = false;
    ctx.log('act', msg('log.panicked', { name: name(c) }));
  }
}

/** The end of a creature's turn: Eyebite's sickened save; Crown of Madness ends when its caster didn't keep it. */
export function controlTurnEnd(ctx: Ctx, c: Character) {
  const s = ctx.state, now = stamp(s);
  for (const e of [...(c.effects || [])]) if (SPELLS[e.spell]?.keep && e.set !== now && e.kept !== now) endEffect(ctx, c, e);
  for (const x of Object.values(s.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (e.spell !== 'eyebite' || !e.targets.includes(c.id) || (e.picks?.[c.id] ?? e.pick) !== 'sickened') continue;
      const dc = e.dc ?? statsOf(x).spellDc, sv = saveRoll(ctx, c, 'wis', ['sickened'], dc);
      ctx.log('roll', msg('log.repeatSave', { name: name(c), _sp: spKey('eyebite'), sv, dc, _ab: 'ab.wis', _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
      if (sv >= dc) freeTarget(ctx, x, e, c.id);
    }
  }
}

/** Crown of Madness' action to keep it going: no slot, and the caster may name its victim (`targets[0]`). */
export function keepUp(ctx: Ctx, c: Character, key: string, targets: Token[]) {
  const e = c.effects?.find(y => y.spell === key);
  if (!e) return refuse('err.pickTarget');
  e.kept = stamp(ctx.state);
  if (targets[0]) e.on = targets[0].id;
  ctx.log('act', msg('log.spCasts', { _sp: spKey(key), _up: '' }), { who: name(c) });
  return { data: { kept: title(key), victim: targets[0] ? charOfToken(ctx.state, targets[0].id)?.sheet.name : undefined }, hold: { targets: [] as Id[] } };
}

/** Dissonant Whispers: a creature that failed spends its reaction running from the caster, as far as its speed goes. */
export function fleeWhispers(ctx: Ctx, c: Character, ids: Id[]) {
  const s = ctx.state, from = tokenOfChar(s, c.id);
  if (!from) return;
  for (const id of ids) {
    const x = s.characters[id], t = tokenOfChar(s, id), eco = s.combat?.economy[id];
    if (!x || !t || isOut(x) || (eco && !eco.reaction) || ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious'].some(k => has(x, k))) continue;
    if (eco) eco.reaction = false;
    ctx.log('act', msg('log.whispersFlee', { name: name(x), target: name(c) }));
    runFrom(ctx, t, from, speedOf(x), false);
  }
}

/** A target leaves an effect (it saved, broke free, the spell ended): what the spell changed on it comes back. */
export function targetFreed(ctx: Ctx, x: Character, e: SpellEffect, id: Id) {
  const s = ctx.state, c = s.characters[id];
  if (!c) return;
  const side = e.sides?.[id];
  if (side) {
    c.side = side;
    delete e.sides![id];
    if (c.owner === x.id) delete c.owner;
  }
  if (e.spell === 'calm emotions') for (const k of ['charmed', 'frightened']) if (condHeld(ctx, id, k, e)) addCond(c, k); // suppressed charms come back
}
