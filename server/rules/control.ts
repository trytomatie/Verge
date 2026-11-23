// Spells that reach past one roll (shared/spells data flags, called from server/rules/spells.ts): riders over time
// (Melf's Acid Arrow's later burn, Phantasmal Force's turn damage, Heat Metal's drop-or-suffer), who a spell can
// touch at all (willing creatures, humanoids, INT, Sleep's immunities), what a target leaves behind when a spell
// lets it go (Calm Emotions' suppressed charms come back, sides it changed come back).
import type { Character, Id, SpellEffect } from '../../shared/types.ts';
import { SPELLS, spellDice, statsOf, title, type SpellDef } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import { weaponsOf } from '../../shared/hotbar.ts';
import { type Ctx } from '../table.ts';
import { hooks } from './classes.ts';
import { addCond, has, hostile, name, rollEv, saveRoll, settle, spellHooks, stamp } from './core.ts';
import { condHeld } from './spells.ts';
import { typeOf } from './spell-conds.ts';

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
