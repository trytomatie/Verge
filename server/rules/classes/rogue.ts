// Rogue behaviour (data: shared/classes/rogue.ts). Hooks: server/rules/classes.ts.
import type { Feature } from '../../../shared/classes/index.ts';
import { sneakDice } from '../../../shared/classes/rogue.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { hasFeature } from '../../../shared/hotbar.ts';
import { mod, spellKey, statsOf } from '../../../shared/spells.ts';
import type { Character, GameState, Token } from '../../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../../table.ts';
import type { AttackInfo, HitInfo, UseOpts } from '../classes.ts';
import { common } from '../combat.ts';
import { allyNextTo, checkRoll, dropConds, has, name, rollEv, signed } from '../core.ts';

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts): Result {
  const who = name(c);
  switch (f.id) {
    case 'cunning-dash':
    case 'cunning-disengage':
    case 'cunning-hide':
      // shortcut: Dash as an action plus Cunning Dash doesn't triple movement ('dashing' is one condition)
      return common(ctx, c, me, f.id.slice(8), targets);
    case 'fast-hands-sleight': {
      const total = checkRoll(ctx, c, 'sleight_of_hand', 'Sleight of Hand (Fast Hands)').total;
      ctx.log('roll', msg('log.rogue.sleight', { total }), { who });
      return { data: { sleightOfHand: total } };
    }
    case 'fast-hands-tools': {
      const total = rollEv(ctx, who, "Thieves' tools (Fast Hands)", `1d20${signed(toolsBonus(c))}`).total;
      ctx.log('roll', msg('log.rogue.tools', { total }), { who });
      return { data: { thievesTools: total } };
    }
    case 'fast-hands-object': {
      // shortcut: the object's effect is the DM's to narrate (no item effects in the engine yet)
      const q = String(opts.item ?? '').trim().toLowerCase();
      const item = q ? c.sheet.inventory.find(x => x.toLowerCase() === q) || c.sheet.inventory.find(x => x.toLowerCase().includes(q)) || String(opts.item) : '';
      ctx.log('act', item ? msg('log.rogue.object', { item }) : msg('log.rogue.objectAny'), { who });
      return { data: { used: item || true } };
    }
    case 'mage-hand-legerdemain': {
      if (!c.sheet.spells.some(x => spellKey(x) === 'mage hand')) return refuse('err.rogue.noMageHand');
      const total = checkRoll(ctx, c, 'sleight_of_hand', 'Sleight of Hand (Mage Hand)').total;
      ctx.log('roll', msg('log.rogue.hand', { total }), { who });
      return { data: { sleightOfHand: total } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Thieves' tools: the sheet's total if it has one, else DEX + proficiency (rogues have it), twice with Expertise. */
export function toolsBonus(c: Character) {
  const sh = c.sheet;
  if (sh.skills.thieves_tools !== undefined) return sh.skills.thieves_tools;
  const st = statsOf(c);
  const prof = st.cls === 'rogue' || !!sh.profs?.tools.includes('thieves-tools');
  const expert = [sh.choices?.expertise, sh.profs?.expertise].flat().includes('thieves_tools');
  return mod(sh.abilities.dex) + (prof ? st.prof * (expert ? 2 : 1) : 0);
}

/** Assassinate: hasn't the creature had a turn in this fight yet? (No fight: nobody has.)
 *  shortcut: by initiative order in round 1, so a creature joining later counts as having acted. */
function notActedYet(s: GameState, t: Token) {
  const cb = s.combat;
  if (!cb) return true;
  if (cb.round > 1) return false;
  const i = cb.order.findIndex(o => o.tokenId === t.id);
  return i < 0 || i > cb.turn;
}

/** Assassinate: advantage against creatures that haven't acted yet; hits on surprised creatures crit. */
export function attack(x: AttackInfo) {
  if (!hasFeature(x.att, 'assassinate')) return;
  if (notActedYet(x.ctx.state, x.ttok)) x.adv(1, 'assassinate');
  if (has(x.tgt, 'surprised')) x.critHit = true;
}

/** Sneak Attack: once a turn, a finesse or ranged weapon hit with advantage, or with an ally of yours next
 *  to the target and no disadvantage (advantage and disadvantage cancelling counts as neither). Out of a
 *  fight there are no turns, so no limit. The dice double on a crit (the damage roll doubles every die).
 *  shortcut: a thrown improvised object counts as a ranged weapon (AttackSpec doesn't say "weapon"). */
export function hit(x: HitInfo) {
  const { att, a, ctx } = x, s = ctx.state;
  if (!hasFeature(att, 'sneak-attack') || a.spell || !(a.finesse || !a.melee) || x.advantage < 0) return;
  if (x.advantage === 0 && !allyNextTo(s, att, x.tgt, x.ttok)) return;
  if (s.combat && att.resources?._sneak) return;
  x.extra(`+${sneakDice(statsOf(att).level)}d6`, 'Sneak Attack');
  if (s.combat) (att.resources ??= {})._sneak = 1;
}

/** A new turn: everyone may Sneak Attack again (a fight's first turn too). */
export function turnStart(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) if (c.resources?._sneak) delete c.resources._sneak;
}

/** Surprise ends when the surprised creature's first turn does. */
export function turnEnd(_ctx: Ctx, c: Character) {
  if (has(c, 'surprised')) dropConds(c, x => x === 'surprised');
}

export function rest(_ctx: Ctx, c: Character) {
  dropConds(c, x => x === 'surprised');
}
