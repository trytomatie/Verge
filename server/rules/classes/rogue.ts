// Rogue behaviour (data: shared/classes/rogue.ts). Hooks: server/rules/classes.ts.
import type { Feature } from '../../../shared/classes/index.ts';
import { sneakDice } from '../../../shared/classes/rogue.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { hasFeature, humanPlays, clsLevel, levelOf, used } from '../../../shared/hotbar.ts';
import { SKILLS, mod, speedOf, spellKey, statsOf } from '../../../shared/spells.ts';
import type { Character, GameState, Id, Token } from '../../../shared/types.ts';
import { sees } from '../../../shared/vision.ts';
import { charOfToken, refuse, type Ctx, type Result } from '../../table.ts';
import { offerReaction, type AttackInfo, type AttackedInfo, type CastingInfo, type HitInfo, type RolledInfo, type RollInfo, type SaveDamageInfo, type UseOpts } from '../classes.ts';
import { common, isRefusal, target, tooFar } from '../combat.ts';
import { addCond, allyNextTo, checkRoll, dropConds, has, heal, isOut, name, natOf, rollEv, saveRoll, signed, stamp } from '../core.ts';

const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious'];
/** A player at the table answers their own reactions; everyone else (AI, NPCs) decides at once. */
const asks = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);
const canReact = (ctx: Ctx, c: Character) => !isOut(c) && !INCAP.some(x => has(c, x)) && !c.ask && ctx.state.combat?.economy[c.id]?.reaction !== false;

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
      const total = toolsRoll(ctx, c, "Thieves' tools (Fast Hands)");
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
    case 'uncanny-dodge':
      return dodgeBack(ctx, c);
    case 'infiltration-expertise':
      ctx.log('act', msg('log.rogue.infiltration'), { who });
      return { data: { infiltration: true } };
    case 'stroke-of-luck': {
      if (has(c, 'luck-ready')) {
        dropConds(c, x => x === 'luck-ready');
        ctx.log('act', msg('log.rogue.luckOff'), { who });
        return { data: { ready: false } };
      }
      addCond(c, 'luck-ready');
      ctx.log('act', msg('log.rogue.luckOn'), { who });
      return { data: { ready: true } };
    }
    case 'versatile-trickster': {
      if (!c.sheet.spells.some(x => spellKey(x) === 'mage hand')) return refuse('err.rogue.noMageHand');
      const r = target(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.attackSelf');
      const far = tooFar(ctx, me, r.t, 30, f.name);
      if (far) return far;
      dropConds(c, x => x.startsWith('mark:versatile-trickster:'));
      c.conditions.push(`mark:versatile-trickster:${r.t.id}`);
      (c.resources ??= {})._trickAt = stamp(ctx.state);
      ctx.log('act', msg('log.rogue.trickster', { target: name(r.c) }), { who });
      return { data: { target: name(r.c) } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Uncanny Dodge answered "yes" (the rogue's, or the Hunter's Superior Hunter's Defense pick): the player was asked
 *  after the hit landed (attacked below), the dodged half comes back. */
export function dodgeBack(ctx: Ctx, c: Character): Result {
  const n = c.resources?._dodge || 0;
  if (!n || c.resources?._dodgeAt !== stamp(ctx.state)) return refuse('err.rogue.noDodge');
  delete c.resources!._dodge;
  delete c.resources!._dodgeAt;
  const back = Math.ceil(n / 2);
  heal(ctx, c, back, 'Uncanny Dodge');
  ctx.log('act', msg('log.rogue.dodge', { n: back }), { who: name(c) });
  return { data: { dodged: back } };
}

/** Proficient in this check's skill (or thieves' tools)? From Sheet.profs, else guessed from the sheet's totals. */
function proficient(c: Character, key: string) {
  const sh = c.sheet;
  if (sh.profs) return sh.profs.skills.includes(key) || !!sh.profs.expertise?.includes(key);
  const ab = SKILLS[key];
  return !!ab && sh.skills[key] !== undefined && sh.skills[key] >= mod(sh.abilities[ab]) + statsOf(c).prof;
}

/** A thieves' tools check (rogues are proficient): Reliable Talent lifts a natural 9 or lower to 10. */
function toolsRoll(ctx: Ctx, c: Character, label: string) {
  const r = rollEv(ctx, name(c), label, `1d20${signed(toolsBonus(c))}`);
  const nat = natOf(r);
  return hasFeature(c, 'reliable-talent') && nat < 10 ? r.total + 10 - nat : r.total;
}

let unseenAttacker = false; // set in `attack`, read by the same attack's `attacked`
/** Uncanny Dodge: an attacker the rogue can see hits it. The AI and NPCs halve it at once; a player at the
 *  table is asked (the bar entry or the prompt answers it, and the halved part is healed back). */
export function attacked(x: AttackedInfo) {
  const { att, tgt, ctx, out } = x;
  const unseen = unseenAttacker;
  unseenAttacker = false;
  deathStrike(x);
  // the Hunter's Superior Hunter's Defense pick works the same (shared/classes/ranger.ts)
  const dodge = hasFeature(tgt, 'uncanny-dodge') ? 'uncanny-dodge' : hasFeature(tgt, 'superior-uncanny-dodge') ? 'superior-uncanny-dodge' : '';
  if (out.miss || out.held || !(out.damage > 0) || att.id === tgt.id || !dodge || !canReact(ctx, tgt)) return;
  if (unseen || !sees(ctx.state, tgt, x.ttok, x.atok)) return;
  if (asks(ctx, tgt)) {
    Object.assign((tgt.resources ??= {}), { _dodge: out.damage, _dodgeAt: stamp(ctx.state) });
    offerReaction(ctx, tgt, dodge, att);
    return;
  }
  const n = Math.ceil(out.damage / 2);
  out.damage -= n;
  const eco = ctx.state.combat?.economy[tgt.id];
  if (eco) eco.reaction = false;
  ctx.log('act', msg('log.rogue.dodge', { n }), { who: name(tgt) });
}

/** Death Strike (Assassin 17): a hit on a surprised creature, CON save DC 8 + DEX + proficiency or double damage.
 *  shortcut: a hit held for a reaction (Shield) is left as it is. */
function deathStrike(x: AttackedInfo) {
  const { att, tgt, ctx, out } = x;
  if (!x.hit || out.miss || out.held || !has(tgt, 'surprised') || !hasFeature(att, 'death-strike')) return;
  const dc = 8 + mod(att.sheet.abilities.dex) + statsOf(att).prof;
  if (saveRoll(ctx, tgt, 'con', undefined, dc, 0, { by: att.id }) >= dc) return void ctx.log('act', msg('log.rogue.deathStrikeSaved', { target: name(tgt) }), { who: name(att) });
  out.damage *= 2;
  for (const p of out.parts || []) p.damage *= 2;
  ctx.log('act', msg('log.rogue.deathStrike', { target: name(tgt), n: out.damage + (out.parts || []).reduce((n, p) => n + p.damage, 0) }), { who: name(att) });
}

/** Stroke of Luck (20): a missed attack becomes a hit (not a natural 1: it always misses here). Readied from the bar
 *  by a player; the AI and NPCs use it by themselves on a miss. One use per short rest. */
export function rolled(x: RolledInfo) {
  const { att, ctx } = x;
  if (x.total >= x.ac || x.nat === 1 || !hasFeature(att, 'stroke-of-luck') || used(att, 'stroke-of-luck') >= 1) return;
  if (!has(att, 'luck-ready') && asks(ctx, att)) return;
  x.total = x.ac;
  spendLuck(att);
  ctx.log('act', msg('log.rogue.luckHit'), { who: name(att) });
}
function spendLuck(c: Character) {
  (c.resources ??= {})['stroke-of-luck'] = used(c, 'stroke-of-luck') + 1;
  dropConds(c, x => x === 'luck-ready');
}

/** Evasion: a DEX save for half damage takes none on a success and half on a failure. */
export function saveDamage(x: SaveDamageInfo) {
  // the Hunter's Superior Hunter's Defense can pick Evasion (shared/classes/ranger.ts)
  const hunter = hasFeature(x.c, 'superior-hunters-defense') && x.c.sheet.choices?.['superior-hunters-defense'] === 'evasion';
  if (x.ab !== 'dex' || !x.half || !(hasFeature(x.c, 'evasion') || hunter)) return x.amount;
  const dmg = Math.min(x.amount, x.saved ? 0 : Math.floor(x.rolled / 2));
  if (dmg < x.amount) x.ctx.log('act', msg('log.rogue.evasion', { target: name(x.c), dmg, was: x.amount }), { who: name(x.c) });
  return dmg;
}

/** Magical Ambush: the Arcane Trickster casting while hidden; saves rolled during that cast get disadvantage.
 *  shortcut: "hidden" is one condition (not per creature), and only the saves of the cast itself count, not
 *  later ones the same turn. Set in `casting`, cleared in `cast` (and on a new turn: a refused cast). */
let ambush: { by: Id; at: number } | undefined;
export function casting(x: CastingInfo) {
  ambush = hasFeature(x.c, 'magical-ambush') && has(x.c, 'hidden') ? { by: x.c.id, at: stamp(x.ctx.state) } : undefined;
}
export function cast() {
  ambush = undefined;
}

/** Reliable Talent (proficient checks: d20 at least 10), Supreme Sneak (Stealth with advantage after moving at
 *  most half speed this turn; out of a fight always), Magical Ambush (saves against the hidden caster's spell). */
export function roll(x: RollInfo) {
  const { c, ctx } = x;
  if (x.kind === 'check' && hasFeature(c, 'reliable-talent') && proficient(c, x.key)) x.min = Math.max(x.min || 0, 10);
  if (x.kind === 'check' && x.key === 'stealth' && hasFeature(c, 'supreme-sneak')) {
    const moved = ctx.state.combat?.economy[c.id]?.moved || 0;
    if (moved <= speedOf(c) / 2) x.adv(1, 'supreme-sneak');
  }
  if (x.kind === 'save' && ambush && ambush.by !== c.id && ambush.at === stamp(ctx.state)) x.adv(-1, 'magical-ambush');
  // Slippery Mind: proficiency in WIS saves (added here, so it also counts for multiclassed and hand-made sheets)
  if (x.kind === 'save' && x.ability === 'wis' && hasFeature(c, 'slippery-mind') && !c.sheet.saveProf.includes('wis') && c.sheet.saves.wis === undefined) x.bonus += `+${statsOf(c).prof}`;
  // Stroke of Luck, readied: the next ability check counts as a 20 (the DC isn't known here, so it isn't saved for a failure)
  if (x.kind === 'check' && has(c, 'luck-ready') && used(c, 'stroke-of-luck') < 1) {
    x.min = 20;
    spendLuck(c);
    ctx.log('act', msg('log.rogue.luckCheck'), { who: name(c) });
  }
}

/** Thieves' tools: the sheet's total if it has one, else DEX + proficiency (rogues have it), twice with Expertise. */
export function toolsBonus(c: Character) {
  const sh = c.sheet;
  if (sh.skills.thieves_tools !== undefined) return sh.skills.thieves_tools;
  const st = statsOf(c);
  const prof = levelOf(c, 'rogue') > 0 || !!sh.profs?.tools.includes('thieves-tools');
  const expert = [sh.choices?.expertise, sh.choices?.['expertise-rogue'], sh.profs?.expertise].flat().includes('thieves_tools');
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
  // Uncanny Dodge needs to see the attacker: hidden and invisible ones show themselves by attacking (core.ts)
  unseenAttacker = has(x.att, 'invisible') || has(x.att, 'hidden');
  // Elusive: no attack roll has advantage against the rogue while it isn't incapacitated (core.ts nets only disadvantage)
  if (hasFeature(x.tgt, 'elusive') && !isOut(x.tgt) && !INCAP.some(k => has(x.tgt, k)) && !has(x.tgt, 'petrified')) x.noAdv = true;
  // Versatile Trickster: the mage hand next to the creature, this turn
  if (x.att.conditions.includes(`mark:versatile-trickster:${x.ttok.id}`) && x.att.resources?._trickAt === stamp(x.ctx.state)) x.adv(1, 'versatile-trickster');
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
  x.extra(`+${sneakDice(clsLevel(att, 'rogue'))}d6`, 'Sneak Attack');
  if (s.combat) (att.resources ??= {})._sneak = 1;
}

/** A new turn: everyone may Sneak Attack again (a fight's first turn too). */
export function turnStart(ctx: Ctx) {
  ambush = undefined;
  for (const c of Object.values(ctx.state.characters)) if (c.resources?._sneak) delete c.resources._sneak;
  reflexes(ctx);
}

/** Thief's Reflexes (17): a second turn in the first round at initiative - 10 (not when surprised or still waiting to
 *  roll). Put in the order when the fight's first turn starts, taken out again once round 2 has begun.
 *  shortcut: the second turn is a second order entry of the same token; a thief joining a running fight gets none. */
function reflexes(ctx: Ctx) {
  const cb = ctx.state.combat;
  if (!cb) return;
  if (cb.round === 1 && cb.turn === 0) {
    for (const o of [...cb.order]) {
      const c = charOfToken(ctx.state, o.tokenId);
      if (!c || o.waiting || has(c, 'surprised') || !hasFeature(c, 'thiefs-reflexes') || cb.order.filter(x => x.tokenId === o.tokenId).length > 1) continue;
      const init = o.init - 10;
      let at = cb.order.findIndex((x, j) => j > cb.turn && (x.waiting || x.init < init));
      if (at < 0) at = cb.order.length;
      cb.order.splice(at, 0, { tokenId: o.tokenId, init });
      ctx.log('sys', msg('log.rogue.reflexes', { name: name(c), init }));
    }
  } else if (cb.round > 1) {
    const cur = cb.order[cb.turn];
    const seen = new Set<string>();
    const keep = cb.order.filter(o => (seen.has(o.tokenId) ? false : (seen.add(o.tokenId), true)));
    if (keep.length === cb.order.length) return;
    cb.order = keep;
    const i = keep.indexOf(cur);
    cb.turn = i >= 0 ? i : Math.max(0, keep.findIndex(o => o.tokenId === cur?.tokenId));
  }
}

/** Surprise ends when the surprised creature's first turn does. Versatile Trickster lasts the turn. */
export function turnEnd(_ctx: Ctx, c: Character) {
  if (has(c, 'surprised')) dropConds(c, x => x === 'surprised');
  dropConds(c, x => x.startsWith('mark:versatile-trickster:'));
}

export function rest(_ctx: Ctx, c: Character) {
  dropConds(c, x => x === 'surprised');
}
