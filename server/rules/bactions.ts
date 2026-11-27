// Core actions and conditions of the 5e 2014 PHB that aren't anyone's class: Grapple (and escaping or letting go),
// Ready, surprise at the start of a fight, the Hide rule's "not while clearly seen", and exhaustion. Hooks like a class
// module (server/rules/classes.ts all(): attack, roll, attacked, turnStart, turnEnd, rest); battleAfter runs after
// every action that went through (server/table.ts act): grapples that end, readied actions whose trigger came.
//
// Grapple: Character.grappledBy on the grappled creature ('grappled': speed 0), 'grappling' on the grappler (half speed:
// it drags the other along, moveHooks.drag). It ends when the grappler is incapacitated or they end up out of reach.
// Ready: Character.ready (the entry, the trigger); a readied spell is cast at once (slot spent) and held with
// concentration (spells.ts readySpell). Triggers: reach / range (opportunity.ts provokingWalk stops the walk there),
// attacks (`attacked` hook), acts (the chosen creature's turn shows it did something), other (the DM fires it).
// The trigger uses the reaction; a player is asked (Character.ask.ready), the AI and monsters take it at once.
import type { Character, Id, OpportunityPause, ReadyAction, Token } from '../../shared/types.ts';
import type { HotbarEntry } from '../../shared/rules-api.ts';
import { exhaustionOf } from '../../shared/classes/barbarian.ts';
import { buildEntries, entrySpell, humanPlays, pickThrowable, turnBlock } from '../../shared/hotbar.ts';
import { SPELLS, checkBonus } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import { coverOf, darkvisionOf, lightLevels, sees } from '../../shared/vision.ts';
import { footprint } from '../../shared/collision.ts';
import { roll as rollDice } from '../dice.ts';
import { charOfToken, controls, isDmSide, newId, refuse, scene, tokenOf, tokenOfChar, type Ctx, type Handler, type Result } from '../table.ts';
import type { AttackedInfo, AttackInfo, RollInfo } from './classes.ts';
import {
  addCond, adjFt, bodies, checkRoll, dropConds, forced, freeAt, gap, has, hostile, isOut, moveHooks, name, provoke, setExhaustion, signed, sizeSq, stuckBy,
} from './core.ts';
import { combatHandlers } from './combat.ts';
import { reachOf, resumeWalk } from './opportunity.ts';
import { castSpell, condHeld, endEffect, readySpell } from './spells.ts';

const isRefusal = (x: unknown): x is string => typeof x === 'string';

/* ---------------------------------------------------------------- exhaustion */

/** Exhaustion 3+: disadvantage on attack rolls. */
export function attack(x: AttackInfo) {
  if (exhaustionOf(x.att) >= 3) x.adv(-1, 'exhausted');
}

/** Exhaustion: disadvantage on ability checks (initiative too) from level 1, on saving throws from level 3. */
export function roll(x: RollInfo) {
  const e = exhaustionOf(x.c);
  if ((e >= 1 && x.kind !== 'save') || (e >= 3 && x.kind === 'save')) x.adv(-1, 'exhausted');
}

/** A long rest takes one level of exhaustion away (and its hit points are back in full with the maximum). */
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  if (kind !== 'long' || !exhaustionOf(c)) return;
  setExhaustion(ctx, c, exhaustionOf(c) - 1);
  c.sheet.hp.cur = c.sheet.hp.max;
}

/* -------------------------------------------------------------------- grapple */

/** How far a creature holds on: 5 ft, or its melee reach. */
const holdFt = (ctx: Ctx, c: Character) => Math.max(adjFt(ctx.state), reachOf(c));

/** Grapple (PHB, replaces one attack of the Attack action): a creature within reach, at most one size larger; your
 *  Athletics against its Athletics or Acrobatics (its pick: the better). A win grapples it (speed 0). */
export function grapple(ctx: Ctx, c: Character, me: Token, targets: Token[]): Result {
  const s = ctx.state, t = targets[0], tc = t && charOfToken(s, t.id);
  if (!t) return refuse('err.pickTarget');
  if (!tc) return refuse('err.notCreature');
  if (tc.id === c.id) return refuse('err.grappleSelf');
  if (has(tc, 'dead')) return refuse('err.alreadyDead', { name: name(tc) });
  const d = gap(s, me, t), reach = holdFt(ctx, c);
  if (d > reach) return refuse('err.tooFarTo', { name: name(tc), d, what: 'Grapple', ft: reach });
  if (sizeSq(s, t) > sizeSq(s, me) + 1) return refuse('err.grappleTooBig', { name: name(tc) });
  if (tc.grappledBy === c.id && has(tc, 'grappled')) return refuse('err.alreadyGrappling', { name: name(tc) });
  provoke(ctx, c, tc);
  const mine = checkRoll(ctx, c, 'athletics', `Grapple -> ${name(tc)}`).total;
  const resist = checkBonus(tc.sheet, 'athletics') >= checkBonus(tc.sheet, 'acrobatics') ? 'athletics' : 'acrobatics';
  const theirs = checkRoll(ctx, tc, resist, 'Resists the grapple').total;
  ctx.emit({ type: 'anim', token: me.id, anim: 'attack', target: t.id });
  if (mine <= theirs) { // a tie leaves things as they are
    ctx.log('roll', msg('log.grappleFail', { target: name(tc), mine, theirs }), { who: name(c) });
    return { data: { success: false, mine, theirs } };
  }
  if (!addCond(tc, 'grappled', ctx)) return { data: { success: false, immune: true } };
  tc.grappledBy = c.id;
  addCond(c, 'grappling');
  ctx.log('roll', msg('log.grappleOk', { target: name(tc), mine, theirs }), { who: name(c) });
  return { data: { success: true, mine, theirs } };
}

/** Escape a grapple (an action): your Athletics or Acrobatics (the better) against the grappler's Athletics. */
export function escapeGrapple(ctx: Ctx, c: Character): Result {
  const g = c.grappledBy ? ctx.state.characters[c.grappledBy] : undefined;
  if (!has(c, 'grappled') || !c.grappledBy) return refuse('err.notGrappled', { name: name(c) });
  if (!g) return (endGrapple(ctx, c), { data: { escaped: true } });
  const key = checkBonus(c.sheet, 'acrobatics') > checkBonus(c.sheet, 'athletics') ? 'acrobatics' : 'athletics';
  const mine = checkRoll(ctx, c, key, 'Escape grapple').total;
  const theirs = checkRoll(ctx, g, 'athletics', 'Holds on').total;
  const ok = mine > theirs; // a tie: it holds on
  ctx.log('roll', msg(ok ? 'log.grappleEscape' : 'log.grappleHolds', { by: name(g), mine, theirs }), { who: name(c) });
  if (ok) endGrapple(ctx, c, true);
  return { data: { escaped: ok, mine, theirs } };
}

/** Let go of every creature this one grapples (free). */
export function release(ctx: Ctx, c: Character): Result {
  const held = Object.values(ctx.state.characters).filter(x => x.grappledBy === c.id);
  if (!held.length && !has(c, 'grappling')) return refuse('err.notGrappling', { name: name(c) });
  for (const x of held) endGrapple(ctx, x);
  dropConds(c, x => x === 'grappling');
  return { data: { released: held.map(name) } };
}

/** The grapple on `tc` is over: 'grappled' comes off (unless a spell holds it too), the grappler stops 'grappling' once it holds nobody. */
export function endGrapple(ctx: Ctx, tc: Character, quiet = false) {
  const g = tc.grappledBy ? ctx.state.characters[tc.grappledBy] : undefined;
  delete tc.grappledBy;
  if (!condHeld(ctx, tc.id, 'grappled')) dropConds(tc, x => x === 'grappled');
  if (g && !Object.values(ctx.state.characters).some(x => x.grappledBy === g.id)) dropConds(g, x => x === 'grappling');
  if (!quiet) ctx.log('act', msg('log.grappleEnds', { name: name(tc), by: g ? name(g) : '?' }));
}

/** After every action: a grapple ends when the grappler is gone, down or incapacitated, when one of them is no longer
 *  grappled / grappling (the DM took it off, Freedom of Movement), or when they are out of reach of each other (a shove,
 *  a teleport, the grappled creature pushed away). */
function syncGrapples(ctx: Ctx) {
  const s = ctx.state;
  for (const c of Object.values(s.characters)) {
    if (!c.grappledBy) continue;
    const g = s.characters[c.grappledBy], gt = g && tokenOfChar(s, g.id), ct = tokenOfChar(s, c.id);
    const over = !g || !gt || !ct || isOut(g) || !!stuckBy(g) || has(c, 'dead') || !has(c, 'grappled') || !has(g, 'grappling') || gap(s, gt, ct) > holdFt(ctx, g);
    if (over) endGrapple(ctx, c);
  }
  for (const c of Object.values(s.characters)) if (has(c, 'grappling') && !Object.values(s.characters).some(x => x.grappledBy === c.id)) dropConds(c, x => x === 'grappling');
}

/** A grappler walked (core.ts walk, the move handler): the creatures it holds come along, to the last square of its way
 *  still within reach (else the nearest free square within reach). With no room, the grapple ends (syncGrapples). */
moveHooks.drag = (ctx, t, path) => {
  const s = ctx.state, c = charOfToken(s, t.id);
  if (!c || !has(c, 'grappling')) return;
  const reach = holdFt(ctx, c);
  for (const x of Object.values(s.characters).filter(y => y.grappledBy === c.id)) {
    const xt = tokenOfChar(s, x.id);
    if (!xt || gap(s, t, xt) <= reach) continue;
    const ok = (px: number, py: number) => gap(s, { x: px, y: py, size: xt.size }, t) <= reach && freeAt(s, px, py, xt.size, xt.id);
    let to: [number, number] | undefined;
    for (let i = path.length - 2; i >= 0 && !to; i--) {
      const [px, py] = [Math.round(path[i][0]), Math.round(path[i][1])];
      if (ok(px, py)) to = [px, py];
    }
    if (!to) {
      const r = Math.ceil(reach / (scene(s).grid.feet || 5)) + xt.size;
      let best = Infinity;
      for (let py = Math.round(t.y) - r; py <= Math.round(t.y) + r; py++)
        for (let px = Math.round(t.x) - r; px <= Math.round(t.x) + r; px++) {
          const d = Math.hypot(px - xt.x, py - xt.y);
          if (d < best && ok(px, py)) (best = d), (to = [px, py]);
        }
    }
    if (to) {
      forced(ctx, xt, to[0], to[1]);
      ctx.log('act', msg('log.dragged', { name: name(x), by: name(c) }));
    }
  }
};

/* ---------------------------------------------------------------------- ready */

const READY_ACTS = ['act:dash', 'act:disengage', 'act:dodge', 'act:hide', 'act:help', 'act:grapple', 'act:shove', 'act:throw'];
export const READY_TRIGGERS: ReadyAction['trigger'][] = ['reach', 'range', 'attacks', 'acts', 'other'];
/** Can this bar entry be readied: a weapon attack, a spell cast with an action, or one of the common actions? */
export const readiable = (e: HotbarEntry) =>
  e.kind === 'weapon' || (e.id.startsWith('spell:') && SPELLS[entrySpell(e.id)]?.time === 'action') || READY_ACTS.includes(e.id);

/** Able to take its readied action now: in the fight with its reaction, not knocked out or incapacitated, not asked something else. */
function canReady(ctx: Ctx, c: Character) {
  const eco = ctx.state.combat?.economy[c.id];
  return !!c.ready && !!eco && eco.reaction && !c.ask && !isOut(c) && !stuckBy(c);
}
const entryOf = (ctx: Ctx, c: Character) => (c.ready ? buildEntries(c, ctx.state).find(e => e.id === c.ready!.action) : undefined);
/** How far the readied entry reaches (a throw: the long range of what is thrown). */
function rangeOf(ctx: Ctx, c: Character, e: HotbarEntry) {
  if (e.id === 'act:throw') return pickThrowable(c, c.ready?.item)?.longFt || 0;
  return e.rangeFt || (e.target === 'token' ? adjFt(ctx.state) : 0);
}

/** Where a walk first brings the mover within the reach or range a readied action waits for (opportunity.ts): the index
 *  into the walk's points and who readied it. */
export function readyStops(ctx: Ctx, mover: Character, t: Token, pts: { x: number; y: number }[], done: Id[]) {
  const s = ctx.state;
  let at = -1, who: { t: Token; c: Character }[] = [];
  for (const b of bodies(s)) {
    const r = b.c.ready;
    if (!r || (r.trigger !== 'reach' && r.trigger !== 'range') || b.t.id === t.id || done.includes(b.c.id) || !hostile(b.c, mover) || !canReady(ctx, b.c)) continue;
    if (r.who && r.who !== t.id) continue;
    const e = entryOf(ctx, b.c);
    if (!e) continue;
    const ft = r.trigger === 'reach' ? holdFt(ctx, b.c) : rangeOf(ctx, b.c, e) || adjFt(s);
    const inside = (p: { x: number; y: number }) => gap(s, { x: Math.round(p.x), y: Math.round(p.y), size: t.size }, b.t) <= ft;
    const i = pts.findIndex((p, k) => k > 0 && inside(p) && !inside(pts[k - 1]));
    if (i < 0 || !sees(s, b.c, b.t, { ...pts[i], size: t.size })) continue;
    if (at < 0 || i < at) (at = i), (who = [b]);
    else if (i === at) who.push(b);
  }
  return { at, who };
}

/** The trigger came for `rc`'s readied action (by token `by`): a player is asked ('wait'; `pause`: the walk that waits
 *  for the answer), anyone else takes it at once. */
export function triggerReady(ctx: Ctx, rc: Character, by: Token, pause?: OpportunityPause): 'wait' | undefined {
  if (!canReady(ctx, rc)) return;
  if (humanPlays(ctx.state, rc)) {
    const bc = charOfToken(ctx.state, by.id), byName = bc ? name(bc) : by.name || '?';
    rc.ask = { id: newId('r'), spell: '', by: bc?.id || by.id, byName, ready: { target: by.id, ...(pause ? { oa: pause } : {}) } };
    ctx.log('act', msg('log.readyWait', { name: name(rc), target: byName }));
    return 'wait';
  }
  fireReady(ctx, rc, by);
}

/** A player's answer to "Use your readied action?" (also a declined or unanswered one: it stays readied). */
export function answerReady(ctx: Ctx, c: Character, a: NonNullable<NonNullable<Character['ask']>['ready']>, yes: boolean, expired = false) {
  if (yes) fireReady(ctx, c, a.target ? tokenOf(ctx.state, a.target) : undefined);
  if (a.oa && !expired) resumeWalk(ctx, a.oa);
}

/** The readied action goes off at `target` (the triggering creature): its reaction is spent, its action and movement
 *  stay as they were. A readied spell is let go (its slot was spent when it was readied). Out of range: it keeps waiting. */
export function fireReady(ctx: Ctx, c: Character, target?: Token): Result {
  const s = ctx.state, r = c.ready, me = tokenOfChar(s, c.id);
  if (!r) return refuse('err.noReady', { name: name(c) });
  if (!me) return refuse('err.notOnMap', { name: name(c) });
  const eco = s.combat?.economy[c.id];
  if (eco && !eco.reaction) return refuse('err.reactionUsed');
  if (isOut(c) || stuckBy(c)) return refuse('err.readyCant', { name: name(c) });
  const e = entryOf(ctx, c), key = e?.kind === 'spell' ? entrySpell(e.id) : '';
  const held = r.effect ? c.effects?.find(x => x.id === r.effect) : undefined;
  if (!e || (r.effect && !held)) { // the entry is gone, or concentration broke: the spell is lost
    delete c.ready;
    ctx.log('act', msg('log.readyLost', { name: name(c) }));
    return { data: { lost: true } };
  }
  if (e.target === 'token' && !target) return refuse('err.readyTarget', { name: name(c) });
  if (target && e.target !== 'self' && e.target !== 'none') {
    const d = gap(s, me, target), ft = rangeOf(ctx, c, e);
    if (ft && d > ft) {
      ctx.log('act', msg('log.readyFar', { name: name(c), target: charOfToken(s, target.id)?.sheet.name || target.name || '?', d, ft }));
      return { data: { far: true } };
    }
  }
  const tl = e.target === 'token' && target ? [target] : [];
  const at: [number, number] | undefined = e.target === 'area' && target ? [Math.round(target.x), Math.round(target.y)] : undefined;
  ctx.log('act', msg('log.readyGoes', { name: name(c) }), { who: name(c) });
  const keep = eco ? { ...eco, spells: eco.spells && [...eco.spells] } : undefined;
  delete c.ready;
  let out: Result;
  if (key) {
    if (held) endEffect(ctx, c, held, true);
    out = castSpell(ctx, c, me, key, tl, { prepaid: r.slot || undefined, at, pick: r.item });
  } else {
    const dm: Ctx = Object.assign(Object.create(ctx), { actor: { role: 'dm' } });
    out = combatHandlers.use(dm, { char: c.id, action: r.action, targets: tl.map(x => x.id), at, item: r.item });
  }
  if (eco && keep) Object.assign(eco, keep, { reaction: false });
  if (isRefusal(out)) {
    if (!key) c.ready = r; // it couldn't go (no sight): still readied
    if (eco) eco.reaction = !!keep?.reaction && !key;
  }
  return out;
}

/** Ready (an action): the entry and the trigger. Out of a fight there is nothing to wait for. */
function readyAction(ctx: Ctx, a: { char: Id; action: string; trigger: string; who?: Id; text?: string; item?: string; slot?: number }): Result {
  const s = ctx.state, c = s.characters[a.char];
  if (!c) return refuse('err.noChar');
  if (!controls(ctx, c.id)) return refuse('err.notYourChar');
  const me = tokenOfChar(s, c.id);
  if (!me) return refuse('err.notOnMap', { name: name(c) });
  if (isOut(c)) return refuse('err.isDown', { name: name(c) });
  if (!s.combat) return refuse('err.readyFight');
  if (ctx.actor.role === 'player' || ctx.actor.role === 'ai') {
    const why = turnBlock(s, c, 'action');
    if (why) return why;
    const stuck = stuckBy(c);
    if (stuck) return refuse('err.stuck', { name: name(c), _cond: `cond.${stuck}` });
  }
  if (c.ready) return refuse('err.readyAlready', { name: name(c) });
  const e = buildEntries(c, s).find(x => x.id === a.action);
  if (!e) return refuse('err.noEntry', { name: name(c), action: String(a.action) });
  if (e.disabled) return e.disabledMsg || e.disabled;
  if (!readiable(e)) return refuse('err.cantReady');
  const trigger = a.trigger as ReadyAction['trigger'];
  if (!READY_TRIGGERS.includes(trigger)) return refuse('err.readyTrigger');
  const who = a.who ? tokenOf(s, a.who) : undefined;
  if (a.who && !who) return refuse('err.noToken');
  if (trigger === 'acts' && (!who || who.id === me.id)) return refuse('err.readyWho');
  const text = String(a.text || '').trim().slice(0, 200);
  if (trigger === 'other' && !text) return refuse('err.readyText');
  const key = e.kind === 'spell' ? entrySpell(e.id) : '';
  if (key && has(c, 'raging')) return refuse('err.rageNoSpells');
  if (e.id === 'act:throw' && !pickThrowable(c, a.item)) return refuse('err.noThrowable', { item: String(a.item ?? '') });
  let spell: { slot: number; effect: Id } | undefined;
  if (key) {
    const r = readySpell(ctx, c, key, a.slot);
    if (isRefusal(r)) return r;
    spell = r;
  }
  c.ready = { action: e.id, trigger, ...(who ? { who: who.id } : {}), ...(text && trigger === 'other' ? { text } : {}), ...(a.item ? { item: String(a.item) } : {}), ...(spell ? { slot: spell.slot, effect: spell.effect } : {}) };
  const eco = s.combat.economy[c.id];
  if (eco) eco.action = false;
  const named = key ? { act: '', _act: `sp.${key}` } : e.id.startsWith('act:') ? { act: '', _act: `hb.${e.id.slice(4)}` } : { act: e.name, _act: '' };
  const whoName = who ? charOfToken(s, who.id)?.sheet.name || who.name || '?' : '';
  ctx.log('act', msg('log.readies', { ...named, _trig: `ready.trig.${trigger}`, who: whoName, text }), { who: name(c) });
  return { data: { readied: e.name, trigger, ...(spell ? { slot: spell.slot } : {}) } };
}

/** The trigger 'attacks': a hostile creature (or the chosen one) made an attack roll; answered after the action. */
export function attacked(x: AttackedInfo) {
  const s = x.ctx.state;
  if (!s.combat) return;
  for (const b of bodies(s)) {
    const r = b.c.ready;
    if (r?.trigger !== 'attacks' || r.fired || b.c.id === x.att.id || (r.who ? r.who !== x.atok.id : !hostile(b.c, x.att))) continue;
    r.fired = x.atok.id;
  }
}

/** Did the creature on this turn do anything yet (moved, its action or bonus action used)? */
const acted = (ctx: Ctx, c: Character) => {
  const e = ctx.state.combat?.economy[c.id];
  return !!e && (!e.action || !e.bonus || e.moved > 0);
};
/** The trigger 'acts': the chosen creature did something on its turn. */
function markActs(ctx: Ctx, c: Character, tok: Token) {
  if (!acted(ctx, c)) return;
  for (const x of Object.values(ctx.state.characters)) if (x.ready?.trigger === 'acts' && x.ready.who === tok.id && !x.ready.fired && x.id !== c.id) x.ready.fired = tok.id;
}

/* -------------------------------------------------------------------- surprise */

/** Who is surprised when a fight starts: the tokens the DM names (`list`; an empty list: nobody), else those the DM
 *  marked 'surprised' beforehand, plus everyone whose every foe in the fight is hidden (a hidden token or Hide) and whose
 *  passive Perception is below each hidden foe's Stealth (rolled now, out of sight). */
export function surprisedAt(ctx: Ctx, fighters: { t: Token; c: Character }[], list?: Id[]): { t: Token; c: Character }[] {
  if (list) return fighters.filter(f => list.includes(f.t.id));
  const out = fighters.filter(f => has(f.c, 'surprised'));
  const hidden = (f: { t: Token; c: Character }) => !!f.t.hidden || has(f.c, 'hidden');
  if (!fighters.some(hidden)) return out;
  const stealth = new Map<Id, number>();
  const stealthOf = (f: { t: Token; c: Character }) => {
    if (!stealth.has(f.c.id)) {
      const r = rollDice(`1d20${signed(checkBonus(f.c.sheet, 'stealth'))}`, ctx.rng);
      stealth.set(f.c.id, r?.total ?? 0);
      ctx.log('roll', msg('log.ambushStealth', { name: name(f.c), total: r?.total ?? 0 }), { secret: true });
    }
    return stealth.get(f.c.id)!;
  };
  for (const f of fighters) {
    if (out.includes(f) || hidden(f) || isOut(f.c)) continue;
    const foes = fighters.filter(x => hostile(f.c, x.c) && !isOut(x.c));
    if (!foes.length || !foes.every(hidden)) continue;
    const passive = 10 + checkBonus(f.c.sheet, 'perception');
    if (foes.every(x => stealthOf(x) > passive)) out.push(f);
  }
  return out;
}

/** The start of a creature's turn: a readied action not taken lapses (a held spell with it); a surprised creature
 *  can't move or act on this turn and has no reaction until it ends. */
export function turnStart(ctx: Ctx, c: Character) {
  if (c.ready) {
    const e = c.ready.effect ? c.effects?.find(x => x.id === c.ready!.effect) : undefined;
    if (e) endEffect(ctx, c, e, true);
    delete c.ready;
    ctx.log('act', msg('log.readyLapses', { name: name(c) }));
  }
  const eco = ctx.state.combat?.economy[c.id];
  if (has(c, 'surprised') && eco) {
    Object.assign(eco, { action: false, bonus: false, reaction: false });
    ctx.log('act', msg('log.surprisedTurn', { name: name(c) }));
  }
}

/** The end of a creature's turn: surprise is over (its reaction is back); the trigger 'acts' when it did something. */
export function turnEnd(ctx: Ctx, c: Character) {
  const tok = tokenOfChar(ctx.state, c.id);
  if (tok) markActs(ctx, c, tok);
  if (has(c, 'surprised')) {
    dropConds(c, x => x === 'surprised');
    const eco = ctx.state.combat?.economy[c.id];
    if (eco) eco.reaction = true;
  }
}

/** The fight is over: readied actions and the helps' targets with it (a held spell's effect ends with the fight's spells). */
export function battleFightOver(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) {
    if (c.ready) {
      const e = c.ready.effect ? c.effects?.find(x => x.id === c.ready!.effect) : undefined;
      if (e) endEffect(ctx, c, e, true);
      delete c.ready;
    }
    for (const k of Object.keys(c.resources || {})) if (k.startsWith('_helpvs:')) delete c.resources![k];
  }
}

/* ------------------------------------------------------------------------ hide */

/** PHB: you can't hide from a creature that sees you clearly. The hostile creature that does (it sees you, you have no
 *  cover from it, and you stand in bright light, or in dim light it sees through with darkvision), else undefined.
 *  shortcut: Skulker, Mask of the Wild and Naturally Stealthy aren't exceptions here (a creature in the way is cover). */
export function seenClearlyBy(ctx: Ctx, c: Character, me: Token): Character | undefined {
  const s = ctx.state, sc = scene(s);
  if (has(c, 'invisible')) return;
  const light = (sc.light || 'bright') === 'bright' ? undefined : lightLevels(s, sc);
  const lvl = light ? Math.max(0, ...footprint(Math.round(me.x), Math.round(me.y), me.size).map(([x, y]) => (x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows ? light[y * sc.grid.cols + x] : 0))) : 2;
  const others = bodies(s).filter(b => b.c.id !== c.id && !has(b.c, 'dead'));
  return bodies(s).find(b => {
    if (!hostile(c, b.c) || isOut(b.c) || stuckBy(b.c) || !sees(s, b.c, b.t, me)) return false;
    if (lvl < 2 && !(lvl === 1 && darkvisionOf(s, b.c) > 0)) return false; // dim light or darkness: lightly obscured to it
    return !coverOf(sc, b.t, me, others.filter(o => o.c.id !== b.c.id).map(o => o.t));
  })?.c;
}

/* -------------------------------------------------------------------- after acts */

/** After every action that went through (server/table.ts act): grapples that ended, readied spells whose concentration
 *  broke, and the readied actions whose trigger came ('attacks', 'acts') get their answer now. */
export function battleAfter(ctx: Ctx) {
  const s = ctx.state;
  syncGrapples(ctx);
  if (!s.combat) return;
  for (const c of Object.values(s.characters)) {
    if (c.ready?.effect && !c.effects?.some(e => e.id === c.ready!.effect)) {
      delete c.ready;
      ctx.log('act', msg('log.readyLost', { name: name(c) }));
    }
  }
  const cb = s.combat, curTok = tokenOf(s, cb.order[cb.turn]?.tokenId), cur = curTok && charOfToken(s, curTok.id);
  if (cur && curTok) markActs(ctx, cur, curTok);
  for (const c of Object.values(s.characters)) {
    const by = c.ready?.fired;
    if (!by) continue;
    delete c.ready!.fired;
    const t = tokenOf(s, by);
    if (t) triggerReady(ctx, c, t);
  }
}

/* ---------------------------------------------------------------------- handlers */

export const bactionHandlers: Record<string, Handler> = {
  /** Ready an action: { char, action (a bar entry id), trigger, who?, text?, item?, slot? }. */
  ready: readyAction,

  /** DM: the readied action of `char` goes off now (a free-text trigger came), at `target`. */
  readyFire(ctx, a: { char: Id; target?: Id }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    const t = a.target ? tokenOf(ctx.state, a.target) : undefined;
    if (a.target && !t) return refuse('err.noToken');
    return fireReady(ctx, c, t);
  },

  /** DM: a creature's exhaustion level (0-6), or `delta` levels more or fewer. */
  setExhaustion(ctx, a: { char: Id; level?: number; delta?: number }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    const n = a.level ?? exhaustionOf(c) + Number(a.delta || 0);
    if (!Number.isFinite(n)) return refuse('err.exhaustionLevel');
    setExhaustion(ctx, c, n);
    return { data: { name: name(c), level: exhaustionOf(c), hp: { ...c.sheet.hp } } };
  },
};
