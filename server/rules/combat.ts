// Fight flow (initiative, turns, economy), the action bar (`use`), death saves, rests, creative actions
// and the DM's rulings. Automatic judging: the engine rolls, applies and logs at once (see core.settle).
import type { HotbarEntry, Throwable } from '../../shared/rules-api.ts';
import type { Attack, Character, Combatant, Id, Token } from '../../shared/types.ts';
import { BREATH_ID, actingChar, buildEntries, castTag, entrySpell, spellBlock, FEATURES, holderOf, humanPlays, isUndead, playerTurn, pickThrowable, turnBlock, turnInfo, useUpItem, weaponsOf } from '../../shared/hotbar.ts';
import { SPELLS, checkBonus, innateOf, crawlCost, moveSpeed, ridersOf, skillKey, skillLabel, splitDmg, statsOf, title, weaponInfo } from '../../shared/spells.ts';
import { cleanNote, NOTE_ENTRIES, noteAsk } from '../../shared/spells/notes.ts';
import { dismissFamiliar, reachBlock, touchBlock } from './control.ts';
import { shellBlocks } from './zones.ts';
import { castSpell, concOf, declineAsks, endConcentration, escapeSpell, reapply, spellFightOver, spellRested, spellTurnEnd, spellTurnStart } from './spells.ts';
import { feedPotion, itemsFightOver, useItem } from './items.ts';
import { componentBlock, landThrown, recoverAmmo, spendAmmo, useComponent } from './gear.ts';
import { ammoFor, ammoKind, countsAmmo, loadingOf, magicalAttack } from '../../shared/gear.ts';
import { findItem } from '../../shared/items.ts';
import { msg } from '../../shared/i18n/index.ts';
import { MODULES, hooks, type UseOpts } from './classes.ts';
import type { Feature } from '../../shared/classes/index.ts';
import { FEAT_ACTIONS } from '../../shared/feats.ts';
import { use as featUse } from './feats.ts';
import { breathe } from './races.ts';
import { useDoor } from './doors.ts';
import { restDice } from './hitdice.ts';
import { logDifficulty } from './difficulty-log.ts';
import { recordStep } from '../replay.ts';
import { addRuling, gambitRuling } from '../dmtools.ts';
import { CONDITIONS } from '../../shared/statblock.ts';
import { surfaceFightOver, surfaceRound, surfaceThrow } from './surfaces.ts';
import { afterTurn, fightOver as abilitiesFightOver, lairTurn, turnStart as abilityTurnStart, useAbility } from './monster-actions.ts';
import { backMsg, charOfToken, controls, isDmSide, markDown, newId, refuse, scene, tokenOf, tokenOfChar, type Ctx, type Handler, type Result } from '../table.ts';
import { moveCost, reachable, segmentClear, type Sq } from '../../shared/collision.ts';
import { boxesSee, seesCreature } from '../../shared/vision.ts';
import { interrupted, provokingWalk, type WalkOpts } from './opportunity.ts';
import { battleFightOver, escapeGrapple, grapple, release, seenClearlyBy, surprisedAt } from './bactions.ts';
import {
  addCond, addDash, adjFt, asOneHit, attackRoll, bodies, checkRoll, damage, dropConds, dropHelp, freeAt, freshEconomy, ftPer, gap, has, hostile, initRoll, isDash, isFightCond, isOut,
  fightHooks, name, natOf, pointFt, provoke, rollEv, setDead, settle, signed, sizeSq, skillMsg, spellHooks, stamp, standUp, stuckBy, forced, applyHit, type Hit,
} from './core.ts';

type Refusal = string;
const kindOf = (action: string) => action.slice(0, action.indexOf(':'));
export const isRefusal = (x: unknown): x is Refusal => typeof x === 'string';

/* ----------------------------------------------------------------- turns */

function current(ctx: Ctx) {
  const cb = ctx.state.combat!;
  const tok = tokenOf(ctx.state, cb.order[cb.turn]?.tokenId);
  return { tok, c: tok ? charOfToken(ctx.state, tok.id) : undefined };
}

/** The start of a creature's turn: a fresh economy (the creative charges stay), Dodge ends, class hooks
 *  (Reckless Attack ends), spell durations. */
function startTurn(ctx: Ctx, ended?: Id) {
  const s = ctx.state, cb = s.combat!;
  const { tok, c } = current(ctx);
  if (!tok) return;
  if (c) {
    cb.economy[c.id] = { ...freshEconomy(s), creative: cb.economy[c.id]?.creative ?? s.settings.creativeCharges };
    dropConds(c, x => x === 'dodging');
    hooks.turnStart(ctx, c);
    spellTurnStart(ctx, c); // durations count down, auras
    abilityTurnStart(ctx, c); // legendary actions back, recharge rolls (rules/monster-actions.ts)
  }
  ctx.emit({ type: 'turn', token: tok.id, name: c ? name(c) : tok.name || '?', ...(ended ? { ended } : {}) });
  recordStep(s); // fight replay: the new turn is a step of its own (server/replay.ts)
}

/** Puts an order entry in its place by initiative (after the same or higher rolls, before those still waiting to
 *  roll), only among the entries from index `from` on. */
function slotIn(order: Combatant[], o: Combatant, from = 0) {
  let at = order.findIndex((x, j) => j >= from && (x.waiting || x.init < o.init));
  if (at < 0) at = order.length;
  order.splice(at, 0, o);
}

/** May the creature on this token take a turn (on the map, not dead or banished: no turns until it returns)? */
function canAct(ctx: Ctx, tokenId: Id, skip?: (tokenId: Id) => boolean) {
  const c = charOfToken(ctx.state, tokenId);
  return !!tokenOf(ctx.state, tokenId) && !skip?.(tokenId) && !(c && (has(c, 'dead') || has(c, 'banished')));
}

/** Ends the current turn and moves on, skipping the dead, tokens no longer on the map and those `skip` names
 *  (leaving the fight). A new round puts late initiative rollers (Combat order `late`) in their place.
 *  Nobody left who can take a turn: nothing changes (no turn for the dead, no rounds counting up), undefined.
 *  `ended`: the token whose turn the DM ended for its player (the new turn's event says so). */
export function advance(ctx: Ctx, skip?: (tokenId: Id) => boolean, ended?: Id) {
  const s = ctx.state, cb = s.combat!;
  if (!cb.order.some(o => canAct(ctx, o.tokenId, skip))) return undefined;
  recordStep(s); // fight replay: how the turn ended, before the next one starts (a monster's turn and the next in one action)
  const { c } = current(ctx);
  if (c) {
    dropConds(c, x => isDash(x) || x === 'disengaged');
    spellTurnEnd(ctx, c); // end-of-turn saves (Hold Person)
    hooks.turnEnd(ctx, c);
    afterTurn(ctx, c); // repeat saves against monster abilities, other creatures' legendary actions
  }
  for (let i = 0; i < cb.order.length; i++) {
    cb.turn++;
    if (cb.turn >= cb.order.length) {
      cb.turn = 0;
      cb.round++;
      ctx.log('sys', msg('log.round', { round: cb.round }));
      surfaceRound(ctx); // surfaces on the ground count down, fire burns out (optional rule)
      const late = cb.order.filter(o => o.late);
      if (late.length) {
        cb.order = cb.order.filter(o => !o.late);
        for (const o of late) slotIn(cb.order, (delete o.late, o));
      }
    }
    if (canAct(ctx, cb.order[cb.turn].tokenId, skip)) break;
  }
  lairTurn(ctx); // initiative 20 passed: the lair acts (Scene.lair)
  startTurn(ctx, ended);
  const n = current(ctx);
  return { token: n.tok?.id, name: n.c ? name(n.c) : n.tok?.name, kind: n.c?.kind, player: holderOf(s, n.c), round: cb.round };
}

/* --------------------------------------------------------------- helpers */

// target helpers, also for class modules (server/rules/classes/*)
export function target(ctx: Ctx, targets: Token[], what = 'a target'): { t: Token; c: Character } | Refusal {
  const t = targets[0];
  if (!t) return refuse(what === 'an ally' ? 'err.pickAlly' : 'err.pickTarget');
  const c = charOfToken(ctx.state, t.id);
  if (!c) return refuse('err.notCreature');
  return { t, c };
}
export const liveTarget = (ctx: Ctx, targets: Token[]) => {
  const r = target(ctx, targets);
  if (!isRefusal(r) && has(r.c, 'dead')) return refuse('err.alreadyDead', { name: name(r.c) });
  return r;
};
export const tooFar = (ctx: Ctx, me: Token, t: Token, ft: number, what: string) => {
  const d = gap(ctx.state, me, t);
  return d > ft ? refuse('err.tooFarTo', { name: nameOfTok(ctx, t), d, what, ft }) : undefined;
};
export const nameOfTok = (ctx: Ctx, t: Token) => charOfToken(ctx.state, t.id)?.sheet.name || t.name || '?';

/** BG3-style: a target out of range makes you walk to the nearest free square from which it is in range
 *  (straight when nothing is in the way, else around walls on the shortest square path), within the
 *  movement you have left (in a fight; out of one, up to twice your speed). The walk always ends on a whole
 *  square (5e grid; a straight slide used to stop between squares). Refuses if that's not enough;
 *  the table rolls the walk back with the refusal. */
function approach(ctx: Ctx, c: Character, me: Token, t: Token, rangeFt: number, then?: WalkOpts['then']): Result {
  const s = ctx.state;
  if (gap(s, me, t) <= rangeFt) return;
  const fp = ftPer(s);
  const eco = s.combat?.economy[c.id];
  const speed = moveSpeed(c);
  const crawl = !!s.combat && crawlCost(c) > 1; // prone: crawling costs one more foot per foot
  const budget = s.combat ? Math.max(0, speed - (eco?.moved || 0)) : speed * 2; // feet of movement
  const shown = Math.floor(budget / (crawl ? 2 : 1)); // the feet it could still crawl, for the refusal
  // fewest squares first; among those the one closest to the straight line (looks like walking at it)
  const along = (q: { x: number; y: number }) => Math.hypot(q.x - me.x, q.y - me.y);
  const to = reachable(scene(s), me, me.size, budget, undefined, crawl)
    .filter(q => gap(s, { ...q, size: me.size }, t) <= rangeFt && freeAt(s, q.x, q.y, me.size, me.id))
    .sort((a, b) => a.ft - b.ft || a.steps - b.steps || along(a) - along(b))[0];
  if (!to) return refuse('err.cantReach', { name: nameOfTok(ctx, t), ft: shown });
  const squares = to.path();
  if (squares[0][0] !== me.x || squares[0][1] !== me.y) squares.unshift([me.x, me.y]);
  const feet = moveCost(scene(s), squares, me.size, crawl, fp); // difficult terrain costs double, crawling one more
  if (feet > budget + 0.01) return refuse('err.cantReach', { name: nameOfTok(ctx, t), ft: shown });
  if (eco) eco.moved += feet;
  const path: Sq[] = segmentClear(scene(s), me, to, me.size) && !scene(s).difficult && !scene(s).zones?.some(z => SPELLS[z.spell]?.shell) ? [[me.x, me.y], [to.x, to.y]] : squares;
  return provokingWalk(ctx, me, path, { then }); // opportunity attacks on the way
}

/** A weapon attack (players' bar and monsters alike): reach, range, long range, then the roll. */
export function weaponAttack(ctx: Ctx, c: Character, me: Token, w0: Attack, t: Token, opportunity = false, ammoPick?: string): Result {
  let w = w0;
  const tc = charOfToken(ctx.state, t.id);
  if (!tc) return refuse('err.notCreature');
  if (t.id === me.id) return refuse('err.attackSelf');
  if (has(tc, 'dead')) return refuse('err.alreadyDead', { name: name(tc) });
  // ammunition (shared/gear.ts): a bow shoots arrows from the bag, one per shot; magic ammunition adds its +N
  const counted = countsAmmo(c, w), shot = counted ? ammoFor(c, w, ammoPick) : undefined;
  if (counted && !shot) return refuse('err.noAmmo', { what: w.name, _ammo: `item.${ammoKind(w)}` });
  const plus = shot ? findItem(shot.name)?.magic || 0 : 0;
  if (plus) w = { ...w, bonus: w.bonus + plus, damage: w.damage.replace(/^(\S+)/, m => `${m}+${plus}`) };
  provoke(ctx, c, tc);
  const wi = weaponInfo(w);
  const dist = gap(ctx.state, me, t);
  let melee = wi.reach > 0, longRange = false;
  if (dist > wi.reach) {
    if (!wi.range) return refuse('err.outOfReach', { name: name(tc), d: dist, what: w.name, reach: wi.reach });
    if (dist > wi.range[1]) return refuse('err.outOfRange', { name: name(tc), d: dist, what: w.name, near: wi.range[0], far: wi.range[1] });
    melee = false;
    longRange = dist > wi.range[0];
  }
  if (!boxesSee(scene(ctx.state), me, t)) return refuse('err.noSight', { name: name(tc) });
  const thrown = !melee && wi.thrown; // a dagger or javelin thrown from the attack: one hand, and it leaves it
  if (thrown && w.oneHand) w = { ...w, damage: w.oneHand };
  if (has(c, 'shillelagh') && /club|quarterstaff/i.test(w.name)) {
    // Shillelagh: WIS for the attack and damage, a d8
    const m = Math.floor((c.sheet.abilities.wis - 10) / 2);
    w = { ...w, bonus: statsOf(c).prof + m, damage: `1d8${signed(m)} bludgeoning` };
  }
  const { expr, type } = splitDmg(w.damage);
  const magical = magicalAttack(c, w) || plus > 0; // gets through "nonmagical" resistances (shared/gear.ts)
  const hit = attackRoll(ctx, c, me, tc, t, { name: w.name, bonus: w.bonus, dmg: expr, type, melee, finesse: wi.finesse, longRange, ...(magical ? { magical } : {}), ...(opportunity ? { opportunity } : {}), ...(w.hand === 'off' ? { offHand: true } : {}) });
  if (shot) spendAmmo(c, shot);
  // stat block riders ("plus 1d6 necrotic"): their own roll and damage type on a hit, doubled dice on a crit
  const riders: Hit[] = hit.miss ? [] : ridersOf(w.damage).map(r => ({
    char: tc.id, damage: Math.max(0, rollEv(ctx, name(c), `${w.name} ${r.type || 'damage'}`, r.expr, { crit: !!hit.crit }).total),
    type: r.type || undefined, crit: hit.crit, by: c.id, ...(magical ? { magical } : {}),
  }));
  if (thrown) landThrown(ctx, c, w, t, !hit.miss);
  // shortcut: a hit held for a reaction (Shield) carries its riders as the main type, keep them apart if it matters
  if (hit.held && tc.ask?.hit) (tc.ask.hit as Hit).damage += riders.reduce((n, r) => n + r.damage, 0);
  settle(ctx, `${name(c)}: ${w.name} -> ${name(tc)}`, hit.held ? [hit] : [hit, ...riders]);
  return { data: { target: name(tc), hit: !hit.miss, crit: !!hit.crit, damage: hitTotal(hit) + riders.reduce((n, r) => n + hitTotal(r), 0) } };
}

/** A hit's whole damage: its own type plus the extra dice of other types (Hex necrotic, a smite's radiant). */
const hitTotal = (h: Hit) => h.damage + (h.parts || []).reduce((n, p) => n + p.damage, 0);

/** A weapon attack at a breakable map object (Token.prop with hp): an object doesn't dodge, so it always hits; the
 *  weapon's damage comes off its HP. At 0 HP it breaks: the token goes, a broken door stays open. Objects have no AC,
 *  reactions, conditions or saves.
 *  shortcut: plain weapon attacks only (no spells, throws or riders at objects); widen when objects need it. */
function attackObject(ctx: Ctx, c: Character, me: Token, w: Attack, t: Token): Result {
  const p = t.prop!, hp = p.hp!;
  const wi = weaponInfo(w), dist = gap(ctx.state, me, t), what = t.name || 'object';
  if (dist > wi.reach && (!wi.range || dist > wi.range[1])) return refuse('err.outOfReach', { name: what, d: dist, what: w.name, reach: wi.reach });
  const { expr } = splitDmg(w.damage);
  const dmg = Math.max(0, rollEv(ctx, name(c), `${w.name} -> ${what}`, expr, { token: me.id }).total);
  hp.cur = Math.max(0, hp.cur - dmg);
  ctx.emit({ type: 'fx', fx: 'hit', from: me.id, to: t.id });
  if (hp.cur > 0) {
    ctx.log('act', msg('log.objHit', { name: name(c), what: w.name, obj: what, dmg, hp: hp.cur, max: hp.max }));
    return { data: { target: what, hit: true, crit: false, damage: dmg } };
  }
  // broken: a door's doorway stays open for good; the object leaves the map
  if (p.door) {
    const sc = scene(ctx.state), key = `${t.x},${t.y}`;
    if (sc.doors?.some(d => d.cells.includes(key))) sc.doors = sc.doors.map(d => (d.cells.includes(key) ? { ...d, open: true, locked: false } : d));
  }
  delete scene(ctx.state).tokens[t.id];
  ctx.log('act', msg('log.objBroken', { name: name(c), what: w.name, obj: what, dmg }));
  return { data: { target: what, hit: true, crit: false, damage: dmg, broken: true } };
}

/** Throw: a ranged attack with a thrown weapon, an inventory item (used up) or something nearby. */
function throwIt(ctx: Ctx, c: Character, me: Token, o: Throwable, targets: Token[]): Result {
  const r = liveTarget(ctx, targets);
  if (isRefusal(r)) return r;
  if (r.t.id === me.id) return refuse('err.attackSelf');
  const dist = gap(ctx.state, me, r.t);
  if (dist > o.longFt) return refuse('err.outOfRange', { name: name(r.c), d: dist, what: o.name, near: o.rangeFt, far: o.longFt });
  const { expr, type } = splitDmg(o.dmg);
  const harmless = o.undeadOnly && !isUndead(r.c); // holy water only burns fiends and undead
  const weapon = o.id.startsWith('w:') ? weaponsOf(c)[Number(o.id.slice(2))] : undefined;
  const hit = attackRoll(ctx, c, me, r.c, r.t, { name: o.name, bonus: o.hit, dmg: harmless ? '0' : expr, type, melee: false, longRange: dist > o.rangeFt, noShot: true, ...(weapon && magicalAttack(c, weapon) ? { magical: true } : {}) });
  ctx.emit({ type: 'fx', fx: o.fx, from: me.id, to: r.t.id });
  if (o.consumed) useUpItem(c.sheet.inventory, Number(o.id.slice(4)));
  if (weapon) landThrown(ctx, c, weapon, r.t, !hit.miss); // the weapon leaves the hand and lands as a pickup (server/rules/gear.ts)
  settle(ctx, `${name(c)}: ${o.name} -> ${name(r.c)}`, [hit]);
  if (o.consumed) surfaceThrow(ctx, c, o.name, r.t); // alchemist's fire burns, oil and acid spill (optional rule)
  return { data: { target: name(r.c), item: o.name, hit: !hit.miss, crit: !!hit.crit, damage: hitTotal(hit) } };
}

/* ------------------------------------------------- common actions, features */

/** The common actions (Dash, Dodge, Hide, Help, Shove, Talk); class modules reuse them (Cunning Action). */
export function common(ctx: Ctx, c: Character, me: Token, id: string, targets: Token[], o: { at?: [number, number]; item?: string } = {}): Result {
  const s = ctx.state, who = name(c);
  switch (id) {
    case 'escape': // out of a Web, Entangle or Black Tentacles (server/rules/spells.ts)
      return escapeSpell(ctx, c);
    case 'jump': {
      // Jump: a long jump of three times the Strength score in feet, in a straight line over creatures and rough ground
      if (!has(c, 'jumping') || !o.at) return refuse(o.at ? 'err.noEntry' : 'err.pickSquare', { name: who, action: 'act:jump' });
      const [x, y] = [Math.round(o.at[0]), Math.round(o.at[1])];
      const d = pointFt(s, me, [x, y]), eco = s.combat?.economy[c.id];
      const max = Math.min(c.sheet.abilities.str * 3, eco ? moveSpeed(c) - eco.moved : Infinity);
      if (d > max) return refuse('err.jumpFar', { d, ft: Math.max(0, Math.floor(max)) });
      if (!freeAt(s, x, y, me.size, me.id) || !segmentClear(scene(s), me, { x, y }, me.size)) return refuse('err.squareTaken');
      if (eco) eco.moved += d;
      const sx = Math.sign(x - me.x), sy = Math.sign(y - me.y);
      const before: Sq = d > ftPer(s) ? [x - sx, y - sy] : [me.x, me.y]; // only the landing counts for zones (it flies over the rest)
      ctx.emit({ type: 'walk', token: me.id, path: [[me.x, me.y], [x, y]] });
      Object.assign(me, { x, y });
      spellHooks.moved?.(ctx, me, [before, [x, y]]);
      ctx.log('act', msg('log.jumps', { d }), { who });
      return { data: { at: [x, y], ft: d } };
    }
    case 'door': // open or close the nearest door within 5 ft (server/rules/doors.ts)
      return useDoor(ctx, c, me);
    case 'feed': // give a potion to a creature next to you (server/rules/items.ts)
      return feedPotion(ctx, c, me, targets, o.item);
    case 'talk': {
      const t = targets[0];
      if (!t || t.id === me.id) return refuse('err.pickTarget');
      const to = nameOfTok(ctx, t);
      ctx.log('act', msg('log.talksTo', { target: to }), { who });
      return { data: { talkTo: t.id, name: to } };
    }
    case 'stand': { // up from prone: half the speed (core.ts standUp)
      const no = standUp(ctx, c);
      return no ?? { data: { done: 'stand' } };
    }
    case 'dash-bonus': // Expeditious Retreat
      addDash(c);
      ctx.log('act', msg('log.dash'), { who });
      return { data: { done: 'dash' } };
    case 'dash': // a second Dash (Cunning Action, Haste) stacks: three times the speed
    case 'dodge':
    case 'disengage':
      if (id === 'dash') addDash(c);
      else addCond(c, id === 'dodge' ? 'dodging' : 'disengaged');
      ctx.log('act', msg(`log.${id}`), { who });
      return { data: { done: id } };
    case 'ready': // the `ready` action says what and when (server/rules/bactions.ts)
      return refuse('err.readyHow');
    case 'grapple': // server/rules/bactions.ts
      return grapple(ctx, c, me, targets);
    case 'escape-grapple':
      return escapeGrapple(ctx, c);
    case 'release':
      return release(ctx, c);
    case 'hide': {
      // PHB: not while a foe sees you clearly (no cover, no dim light or darkness between you)
      const seer = seenClearlyBy(ctx, c, me);
      if (seer) return refuse('err.hideSeen', { name: name(seer) });
      const total = checkRoll(ctx, c, 'stealth', 'Stealth (Hide)').total;
      const watchers = bodies(s).filter(b => hostile(c, b.c) && !isOut(b.c));
      const dc = Math.max(0, ...watchers.map(b => 10 + checkBonus(b.c.sheet, 'perception')));
      const ok = total >= dc;
      if (ok) addCond(c, 'hidden');
      if (ok) (c.resources ??= {}).stealth = total; // what a Search must beat (rules/monster-actions.ts)
      if (ok) delete me.seenAt; // hidden again: players no longer know its square
      ctx.log('roll', msg(ok ? 'log.hideOk' : 'log.hideFail', { total }), { who });
      return { data: { stealth: total, hidden: ok } };
    }
    case 'help': {
      const r = target(ctx, targets, 'an ally');
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.helpSelf');
      if (hostile(c, r.c)) return refuse('err.helpAllies');
      // 5e: with an attack, you distract a creature within 5 ft of you and the ally's next attack against it has
      // advantage (o.item: that creature's token; none: the nearest); 'check': advantage on the ally's next ability check
      const near = bodies(s).filter(b => hostile(c, b.c) && !isOut(b.c) && gap(s, me, b.t) <= adjFt(s)).sort((x, y) => gap(s, me, x.t) - gap(s, me, y.t));
      const check = o.item === 'check';
      const foe = check ? undefined : o.item ? near.find(b => b.t.id === o.item) : near[0];
      if (!check && !foe) return refuse(o.item ? 'err.helpFoeFar' : 'err.helpEnemy');
      dropHelp(r.c);
      addCond(r.c, 'helped', ctx);
      (r.c.resources ??= {})[`_helpvs:${foe ? foe.t.id : 'check'}`] = 1;
      if (s.combat) spellHooks.timed?.(ctx, r.c, 'helped', { end: 'start', of: c.id }); // it lasts until the helper's next turn starts
      ctx.log('act', foe ? msg('log.helpsVs', { target: name(r.c), foe: name(foe.c) }) : msg('log.helpsCheck', { target: name(r.c) }), { who });
      return { data: { helped: name(r.c), ...(foe ? { against: name(foe.c) } : { check: true }) } };
    }
    case 'shove': {
      const r = liveTarget(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.shoveSelf');
      const far = tooFar(ctx, me, r.t, adjFt(s), 'Shove');
      if (far) return far;
      if (sizeSq(s, r.t) > sizeSq(s, me) + 1) return refuse('err.shoveTooBig', { name: name(r.c) }); // PHB: no more than one size larger
      const mine = checkRoll(ctx, c, 'athletics', `Shove -> ${name(r.c)}`).total;
      const resist = checkBonus(r.c.sheet, 'athletics') >= checkBonus(r.c.sheet, 'acrobatics') ? 'athletics' : 'acrobatics';
      const theirs = checkRoll(ctx, r.c, resist, 'Resists the shove').total;
      if (mine <= theirs) { // a contest's tie leaves things as they are
        ctx.log('roll', msg('log.shoveFail', { target: name(r.c), mine, theirs }), { who });
        return { data: { success: false } };
      }
      // 5 ft straight away from the shover (a side it lines up with stays put: a large creature beside you goes sideways)
      const away = (m: number, ms: number, t: number, ts: number) => (m + ms <= t ? 1 : t + ts <= m ? -1 : 0);
      const dx = away(me.x, me.size, r.t.x, r.t.size), dy = away(me.y, me.size, r.t.y, r.t.size), step = Math.round(5 / ftPer(s));
      const nx = r.t.x + dx * step, ny = r.t.y + dy * step;
      const push = !!(dx || dy) && freeAt(s, nx, ny, r.t.size, r.t.id) && segmentClear(scene(s), r.t, { x: nx, y: ny }, r.t.size);
      if (push) forced(ctx, r.t, nx, ny);
      else addCond(r.c, 'prone', ctx);
      ctx.log('roll', msg(push ? 'log.shovePush' : 'log.shoveProne', { target: name(r.c), mine, theirs }), { who });
      return { data: { success: true, pushed: push } };
    }
  }
  return refuse('err.unknownAction');
}

/** A class feature from the bar: the class's module runs it (server/rules/classes/<class>.ts). */
function feature(ctx: Ctx, c: Character, me: Token, id: string, targets: Token[], opts: UseOpts): Result {
  if (id === BREATH_ID) return breathe(ctx, c, me, targets, opts.at); // the dragonborn's Breath Weapon (server/rules/races.ts)
  const f = FEATURES.find(x => x.id === id);
  const ft = !f ? FEAT_ACTIONS.find(x => x.id === id) : undefined; // a feat's entry (shared/feats.ts): server/rules/feats.ts
  if (ft) return featUse(ctx, c, me, ft as unknown as Feature, targets, opts);
  if (!f) return refuse('err.unknownAction');
  const m = MODULES[f.cls];
  return m.use ? m.use(ctx, c, me, f, targets, opts) : refuse('err.featPassive', { name: f.name });
}

/* --------------------------------------------------------------- handlers */

/** What an open-ended spell makes or does (shared/spells/notes.ts): a log line, and from a player a 'cast'
 *  queue item the DM rules on like a gambit (allow, a check, or no). */
function castNote(ctx: Ctx, c: Character, key: string, note: string) {
  ctx.log('act', msg('log.castNote', { _sp: `sp.${key}`, text: note }), { who: name(c) });
  if (ctx.actor.role !== 'player') return;
  ctx.state.queue.push({ id: newId('q'), kind: 'cast', text: `${name(c)}: ${title(key)}: ${note}`, from: ctx.actor.id, data: { char: c.id, spent: false, spell: key } });
}

function spend(ctx: Ctx, c: Character, cost: HotbarEntry['cost']) {
  const eco = ctx.state.combat?.economy[c.id];
  if (!eco) return;
  if (cost === 'action') eco.action = false;
  if (cost === 'bonus') eco.bonus = false;
  if (cost === 'reaction') eco.reaction = false;
}

const charOfActor = (ctx: Ctx, id?: Id) => {
  if (id) return ctx.state.characters[id];
  if (ctx.actor.role === 'player') return actingChar(ctx.state, ctx.actor.id); // with battle extras: the one whose turn it is
};

/** What Haste's extra action allows (PHB: one weapon attack, Dash, Disengage, Hide, Use an Object). */
const hasteOk = (action: string) => action.startsWith('w:') || ['act:dash', 'act:disengage', 'act:hide'].includes(action);
/** An attack or a spell (or anything else that hurts someone): what a player can't do with no DM at the table. */
export const hostileEntry = (e: HotbarEntry) =>
  e.kind === 'spell' || e.kind === 'weapon' || e.id === 'act:throw' || e.id === 'act:shove' || e.id === 'act:grapple' || (e.target !== 'self' && !!e.damage && !/heal/i.test(e.damage));

/** A target that can't be picked: a charmed creature's charmer (for anything hostile), a banished or ethereal one. */
function targetBlock(s: Ctx['state'], c: Character, entry: HotbarEntry, tl: Token[]): Refusal | undefined {
  for (const t of tl) {
    const tc = charOfToken(s, t.id);
    if (!tc || tc.id === c.id) continue;
    if (has(tc, 'banished') || has(tc, 'ethereal')) return refuse('err.gone', { name: name(tc) });
    if (!entry.ally && has(c, 'charmed') && tc.effects?.some(e => e.conds?.includes('charmed') && e.targets.includes(c.id))) return refuse('err.charmedBy', { name: name(tc) });
    const key = entrySpell(entry.id);
    const melee = entry.kind === 'weapon' ? (entry.rangeFt || 5) <= 10 : key ? SPELLS[key]?.kind === 'atk' && !!SPELLS[key].melee : false;
    if (melee && reachBlock(c, tc)) return refuse('err.outOfReach', { name: name(tc) }); // Levitate: up out of reach
    if (melee && shellBlocks({ state: s } as Ctx, c, tc)) return refuse('err.shell', { name: name(c) }); // Antilife Shell: no reaching in
    const shut = !entry.ally && !(key && SPELLS[key]?.dust) ? touchBlock(c, tc) : undefined; // Otiluke's Resilient Sphere (Disintegrate breaks it)
    if (shut) return shut;
  }
}

/** A newcomer joins the running fight: rolls initiative and slots in; whose turn it is stays the same. */
function slotInFight(ctx: Ctx, t: Token, c: Character) {
  const s = ctx.state, cb = s.combat!;
  const init = initRoll(ctx, c, t.id);
  const cur = cb.order[cb.turn]?.tokenId;
  let at = cb.order.findIndex(o => o.init < init); // after everyone with the same or a higher roll
  if (at < 0) at = cb.order.length;
  cb.order.splice(at, 0, { tokenId: t.id, init });
  cb.turn = Math.max(0, cb.order.findIndex(o => o.tokenId === cur));
  cb.economy[c.id] = freshEconomy(s);
  ctx.log('sys', msg('log.joins', { name: name(c), init }), t.hidden ? { secret: true } : {}); // a hidden one joins unseen
  return init;
}
// a neutral turned hostile that was left out of the fight joins it (core.ts provoke), else it never gets a turn
fightHooks.join = (ctx, c) => {
  const t = tokenOfChar(ctx.state, c.id), cb = ctx.state.combat;
  if (t && cb && !t.hidden && !cb.order.some(o => o.tokenId === t.id)) slotInFight(ctx, t, c);
};

export const combatHandlers: Record<string, Handler> = {
  /** `surprised`: the tokens that are surprised (none: the DM's marks, or hidden attackers' Stealth against passive
   *  Perception; bactions.ts surprisedAt). */
  startCombat(ctx, a: { tokens?: Id[]; surprised?: Id[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM starts a fight';
    const s = ctx.state;
    if (s.combat) return 'A fight is already on';
    const list = a.tokens?.length
      ? [...new Set(a.tokens)].map(id => tokenOf(s, id)) // a token listed twice still gets one turn
      : bodies(s).filter(b => !b.t.hidden && !has(b.c, 'dead')).map(b => b.t);
    if (list.some(t => !t)) return 'No such token';
    // a hand-picked list (the AI's start_combat) also brings what the listed creatures own: a familiar, a summon, a steed
    if (a.tokens?.length) {
      const owners = new Set((list as Token[]).map(t => t.charId).filter(Boolean));
      for (const b of bodies(s)) if (b.c.owner && owners.has(b.c.owner) && !b.t.hidden && !has(b.c, 'dead') && !list.includes(b.t)) list.push(b.t);
    }
    const fighters = (list as Token[]).flatMap(t => {
      const c = charOfToken(s, t.id);
      return c ? [{ t, c }] : [];
    });
    if (!fighters.length) return 'Nobody to fight';
    // the party against nobody hostile: the neutral creatures in the fight are who it's against (else they all wait)
    // (not when two teams already fight each other: Character.team)
    if (fighters.some(f => f.c.side === 'party') && !fighters.some(f => f.c.side === 'enemy') && !fighters.some(x => fighters.some(y => hostile(x.c, y.c))))
      for (const f of fighters) if (f.c.kind === 'npc' && f.c.side === 'neutral') { f.c.side = 'enemy'; ctx.log('act', msg('log.turnsHostile', { name: name(f.c) })); }
    delete s.rest; // a fight ends the short rest's hit dice moment (server/rules/hitdice.ts)
    if (a.surprised?.some(id => !tokenOf(s, id))) return 'No such token';
    const surprised = surprisedAt(ctx, fighters, a.surprised); // before the fight's conditions (hidden) are cleared
    // table rule: PCs of online players wait at the end of the order until their player rolls (rollInitiative)
    const self = (c: Character) => !!s.settings.playersRollInit && humanPlays(s, c);
    const rolled = fighters.map(({ t, c }) => {
      const waiting = self(c);
      const init = waiting ? 0 : initRoll(ctx, c, t.id); // shown over its head
      dropConds(c, isFightCond);
      return { tokenId: t.id, init, dex: c.sheet.abilities.dex, c, waiting };
    });
    rolled.sort((x, y) => Number(x.waiting) - Number(y.waiting) || y.init - x.init || y.dex - x.dex);
    reapply(ctx); // spells cast before the fight keep their conditions (a Web stays a web)
    s.combat = { round: 1, turn: 0, order: rolled.map(r => ({ tokenId: r.tokenId, init: r.init, ...(r.waiting ? { waiting: true } : {}) })), economy: Object.fromEntries(rolled.map(r => [r.c.id, freshEconomy(s)])) };
    const initLine = (list: typeof rolled) => msg('log.initiative', { order: list.map(r => `${name(r.c)} ${r.waiting ? '?' : r.init}`).join(', ') });
    // a hidden fighter (an ambusher the DM put in the order) stays out of the players' line; the DM's line has everyone
    const shown = rolled.filter(r => !tokenOf(s, r.tokenId)?.hidden);
    if (shown.length < rolled.length) ctx.log('sys', initLine(rolled), { secret: true });
    if (shown.length) ctx.log('sys', initLine(shown));
    // surprised: no move or action on its first turn, no reaction until that turn ends (bactions.ts turnStart / turnEnd)
    for (const f of surprised) {
      addCond(f.c, 'surprised');
      s.combat.economy[f.c.id].reaction = false;
    }
    if (surprised.length) ctx.log('act', msg('log.surprised', { names: surprised.map(f => name(f.c)).join(', ') }));
    logDifficulty(ctx); // the rating against the table's difficulty setting (secret)
    lairTurn(ctx); // nobody at 20 or above: the lair acts first
    startTurn(ctx);
    return { data: { order: rolled.map(r => ({ token: r.tokenId, name: name(r.c), init: r.init })), ...(surprised.length ? { surprised: surprised.map(f => name(f.c)) } : {}) } };
  },

  /** DM: give a creature back its action / bonus action / reaction / movement / a gambit, or everything. */
  restoreEconomy(ctx, a: { char: Id; what?: 'all' | 'action' | 'bonus' | 'reaction' | 'move' | 'gambit' }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM restores actions';
    const s = ctx.state, cb = s.combat, c = s.characters[a.char];
    if (!cb) return 'No fight';
    if (!c) return 'No such character';
    const eco = (cb.economy[c.id] ||= freshEconomy(s));
    const what = a.what || 'all';
    if (what === 'all' || what === 'action') eco.action = true;
    if (what === 'all' || what === 'bonus') eco.bonus = true;
    if (what === 'all' || what === 'reaction') eco.reaction = true;
    if (what === 'all' || what === 'move') eco.moved = 0;
    if (what === 'gambit') eco.creative++;
    ctx.log('sys', msg('log.restored', { name: name(c), _what: `restore.${what}` }));
  },

  /** A newcomer joins the running fight: rolls initiative and slots in; whose turn it is stays the same. */
  joinFight(ctx, a: { token: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM adds to the fight';
    const s = ctx.state, cb = s.combat;
    if (!cb) return 'No fight';
    const t = tokenOf(s, a.token), c = t && charOfToken(s, t.id);
    if (!t || !c) return 'No such token';
    if (cb.order.some(o => o.tokenId === t.id)) return 'Already in the fight';
    // as at the start: a neutral joining a fight of the party against nobody hostile (left) is who it's against
    const inFight = cb.order.map(o => charOfToken(s, o.tokenId)).filter((x): x is Character => !!x && !has(x, 'dead'));
    if (c.kind === 'npc' && c.side === 'neutral' && !c.team && inFight.some(x => x.side === 'party') && !inFight.some(x => x.side === 'enemy')) {
      c.side = 'enemy';
      ctx.log('act', msg('log.turnsHostile', { name: name(c) }));
    }
    return { data: { init: slotInFight(ctx, t, c) } };
  },

  /** A player rolls their PC's initiative (settings.playersRollInit). Before its place in the order came up it
   *  slots in by the roll among those still to act this round; once its place came (its own turn: a waiting PC
   *  rolls before acting) it keeps that place until the round ends, so nobody acts twice in a round. */
  rollInitiative(ctx, a: { char?: Id }) {
    const s = ctx.state, cb = s.combat;
    if (!cb) return refuse('err.noFight');
    const c = charOfActor(ctx, a.char);
    if (!c || !controls(ctx, c.id)) return refuse('err.notYourChar');
    const t = tokenOfChar(s, c.id);
    const o = t && cb.order.find(x => x.tokenId === t.id);
    if (!t || !o?.waiting) return refuse('err.initRolled');
    const init = initRoll(ctx, c, t.id);
    // late either way: at the round's end it takes its place by the roll (also ahead of those who already acted)
    const i = cb.order.indexOf(o), next: Combatant = { tokenId: t.id, init, late: true };
    if (i > cb.turn) {
      cb.order.splice(i, 1);
      slotIn(cb.order, next, cb.turn + 1);
    } else cb.order[i] = next;
    ctx.log('sys', msg('log.rollsInit', { name: name(c), init }));
    return { data: { init } };
  },

  setInitiative(ctx, a: { order: { token: Id; init: number }[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits the order';
    const s = ctx.state, cb = s.combat;
    if (!cb) return 'No fight';
    if (!Array.isArray(a.order) || !a.order.length) return 'Give the order';
    if (a.order.some(o => !tokenOf(s, o.token))) return 'No such token';
    if (a.order.some(o => !charOfToken(s, o.token))) return 'Only creatures take turns';
    a.order = a.order.filter((o, i) => a.order.findIndex(x => x.token === o.token) === i); // a token twice: one turn (the first number)
    // the creature whose turn it is leaves the order (Leave fight): its turn ends, the next one that stays starts
    // (after the last one: a new round), not the top of the order in the same round
    const stays = new Set(a.order.map(o => o.token));
    if (!stays.has(cb.order[cb.turn]?.tokenId) && cb.order.some(o => stays.has(o.tokenId))) advance(ctx, id => !stays.has(id));
    const cur = cb.order[cb.turn]?.tokenId;
    // a PC still waiting to roll stays waiting (sorted last) unless the DM gave it another number
    const old = new Map(cb.order.map(o => [o.tokenId, o]));
    const list: Combatant[] = a.order.map(o => {
      const init = Number(o.init) || 0, was = old.get(o.token);
      return { tokenId: o.token, init, ...(was?.waiting && was.init === init ? { waiting: true } : {}) };
    });
    // those who had their turn this round (and the current one) keep their places until the round ends (then
    // slot in by the new numbers): moved to the front, nobody acts twice in a round
    const acted = cb.order.slice(0, cb.turn + 1).map(o => o.tokenId);
    const done = acted.flatMap(id => list.filter(o => o.tokenId === id).map(o => ({ ...o, late: true })));
    const rest = list.filter(o => !acted.includes(o.tokenId)).sort((x, y) => Number(!!x.waiting) - Number(!!y.waiting) || y.init - x.init);
    cb.order = [...done, ...rest];
    for (const o of cb.order) {
      const c = charOfToken(s, o.tokenId);
      if (c && !cb.economy[c.id]) cb.economy[c.id] = freshEconomy(s);
    }
    const i = cb.order.findIndex(o => o.tokenId === cur);
    cb.turn = Math.max(0, i);
    if (i < 0) startTurn(ctx);
  },

  nextTurn(ctx, a: { stuck?: string }) {
    const s = ctx.state;
    if (!s.combat) return refuse('err.noFight');
    if (ctx.actor.role === 'player' && s.settings.playerEndTurn === false) return refuse('err.dmEndsTurns');
    if (!isDmSide(ctx.actor) && !controls(ctx, current(ctx).c?.id)) return refuse('err.notYourTurn');
    // the app-run AI DM gave up on a turn it plays (server/aidm.ts): the DM hears it and why, it isn't silent
    if (ctx.actor.role === 'ai' && typeof a?.stuck === 'string') {
      const { c, tok } = current(ctx), nm = c ? name(c) : tok?.name || '?';
      ctx.log('sys', a.stuck ? msg('log.aiTurnEnded', { name: nm, why: a.stuck }) : msg('log.aiTurnEndedNoWhy', { name: nm }), { secret: true });
    }
    // the DM (or the AI DM) ends an online player's turn: the log and that player hear it, it isn't silent
    const theirs = isDmSide(ctx.actor) ? playerTurn(s) : undefined;
    if (theirs) ctx.log('sys', msg('log.dmEndedTurn', { name: name(theirs) }));
    const next = advance(ctx, undefined, theirs && tokenOfChar(s, theirs.id)?.id);
    return next ? { data: next } : refuse('err.nobodyToAct');
  },

  endCombat(ctx) {
    if (!isDmSide(ctx.actor)) return 'Only the DM ends a fight';
    const s = ctx.state;
    if (!s.combat) return 'No fight';
    // battle extras go back to their own player or the AI DM; each player keeps their own PC
    for (const [id, pid] of Object.entries(s.combat.extra || {})) if (s.characters[id]) ctx.log('sys', backMsg(s, s.characters[id], pid));
    declineAsks(ctx); // a hit waiting on a reaction answer (Shield) lands as if declined, it isn't dropped
    s.combat = null;
    for (const c of Object.values(s.characters)) dropConds(c, x => isFightCond(x) || x === 'prone'); // after the fight everyone gets up
    for (const t of Object.values(scene(s)?.tokens || {})) delete t.seenAt; // squares given away by attacking
    spellFightOver(ctx);
    battleFightOver(ctx); // readied actions (bactions.ts)
    surfaceFightOver(ctx); // fire and steam are gone
    ctx.log('sys', msg('log.fightOver'));
    itemsFightOver(ctx); // Ring of Regeneration, Sword of Wounding (server/rules/items.ts)
    recoverAmmo(ctx); // half the arrows shot are found again (server/rules/gear.ts)
    abilitiesFightOver(ctx); // conditions from monster abilities end, dead monsters leave loot (rules/monster-actions.ts)
  },

  tactics(ctx, a: { text: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM sets tactics';
    if (!ctx.state.combat) return 'No fight';
    ctx.state.combat.tactics = String(a.text || '').trim().slice(0, 500);
    ctx.log('sys', msg('log.tactics', { text: ctx.state.combat.tactics }), { secret: true });
  },

  use(ctx, a: { char: Id; action: string; targets?: Id[]; at?: [number, number]; dir?: string; item?: string; slot?: number; ritual?: boolean; meta?: string[]; note?: string }) {
    const s = ctx.state;
    const c = s.characters[a.char];
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    const me = tokenOfChar(s, c.id);
    if (!me) return refuse('err.notOnMap', { name: name(c) });
    if (has(c, 'dead')) return refuse('err.isDead', { name: name(c) });
    if (isOut(c)) return refuse('err.downRollSave', { name: name(c) });
    const entry = buildEntries(c, s).find(e => e.id === a.action);
    if (!entry) return refuse('err.noEntry', { name: name(c), action: String(a.action) });
    if (entry.disabled && !(a.ritual && entry.ritual)) return entry.disabledMsg || entry.disabled;
    if (a.action === 'act:drop-conc') { // free, any time, even on someone else's turn
      const e = concOf(c);
      if (e) ctx.log('act', msg('log.concDrop', { name: name(c), _sp: e.spell.startsWith('item:') ? `item.${e.spell.slice(5)}` : `sp.${e.spell}` }), { who: name(c) });
      endConcentration(ctx, c);
      return { data: { done: 'drop-conc' } };
    }
    if (a.action === 'act:dismiss-familiar') { // free, any time (BG3)
      const gone = dismissFamiliar(ctx, c);
      if (gone.length) ctx.log('act', msg('log.familiarDismissed', { name: name(c), names: gone.join(', ') }), { who: name(c) });
      return { data: { done: 'dismiss-familiar', gone } };
    }
    hooks.entry(ctx, c, entry, a); // class hooks may change it for this use (Metamagic: Quickened cost, Distant range)
    const spellKey = entry.kind === 'spell' ? entrySpell(a.action) : '';
    const tag = spellKey ? castTag(c, spellKey, entry.cost, s) : undefined;
    // an open-ended spell (Minor Illusion, Message): a player says what it makes or does (the DM side may skip it)
    const noteKey = spellKey || NOTE_ENTRIES[a.action] || ''; // Mage Hand Legerdemain asks like Mage Hand
    const note = noteKey && noteAsk(noteKey) ? cleanNote(a.note) : '';
    if (noteKey && noteAsk(noteKey) && !note && ctx.actor.role === 'player') return refuse('err.castNote', { _sp: `sp.${noteKey}` });
    if (spellKey && ctx.actor.role !== 'dm') {
      const why = spellBlock(s, c, spellKey, entry.cost); // the bonus-action spell rule (the DM may overrule)
      if (why) return why;
    }
    const player = ctx.actor.role === 'player';
    // nobody runs the world (no DM connected, the AI DM away): no attacks or spells, nobody could answer them
    if (player && ctx.dmAway && hostileEntry(entry)) return refuse('err.noDm');
    // the AI DM plays its creatures "like a player" (use_action): the turn, the economy and conditions count; only the
    // human DM may overrule them
    if (player || ctx.actor.role === 'ai') {
      const why = turnBlock(s, c, entry.cost, entry.kind === 'weapon' || a.action === 'act:grapple', hasteOk(a.action)); // a grapple is one of the Attack action's attacks
      if (why) return why;
      const stuck = stuckBy(c);
      if (stuck) return refuse('err.stuck', { name: name(c), _cond: `cond.${stuck}` });
    }
    const targets = (a.targets || []).map(id => tokenOf(s, id));
    if (targets.some(t => !t)) return refuse('err.noToken');
    const tl = targets as Token[];
    const no = targetBlock(s, c, entry, tl);
    if (no) return no;
    const thrown = a.action === 'act:throw' ? pickThrowable(c, a.item) : undefined;
    if (a.action === 'act:throw' && !thrown) return refuse('err.noThrowable', { item: String(a.item ?? '') });
    const rangeFt = thrown ? thrown.longFt : entry.rangeFt;
    // out of range: walk into range first (one target; area spells aim at a square instead)
    if (entry.target === 'token' && tl.length === 1 && rangeFt && tl[0].id !== me.id) {
      const moved = approach(ctx, c, me, tl[0], rangeFt, { type: 'use', args: a, actor: ctx.actor });
      if (isRefusal(moved)) return moved;
      if (interrupted(moved)) return moved; // an opportunity attack: waits for a player, or dropped the walker
    }
    // attacks and spells at a creature need line of sight to it (shared/vision.ts)
    const aimed = kindOf(a.action) === 'w' || kindOf(a.action) === 'spell' || !!thrown || (kindOf(a.action) === 'item' && (a.action.includes('|') || entry.hit !== undefined || !!entry.save)); // item spells and powers too
    const unseen = aimed && entry.target === 'token' ? tl.find(x => x.id !== me.id && !boxesSee(scene(s), me, x)) : undefined;
    if (unseen) return refuse('err.noSight', { name: nameOfTok(ctx, unseen) });
    // "a creature you can see" (Hold Person, Magic Missile, Healing Word...): not in darkness or magical darkness the
    // caster can't see through, not invisible unless it sees the invisible (players and the AI; the human DM may overrule)
    if (spellKey && SPELLS[spellKey]?.sight && (player || ctx.actor.role === 'ai')) {
      const hid = tl.find(x => !seesCreature(s, c, me, x));
      if (hid) return refuse('err.cantSeeTarget', { name: nameOfTok(ctx, hid), _sp: `sp.${spellKey}` });
    }
    const [kind, id] = [a.action.slice(0, a.action.indexOf(':')), a.action.slice(a.action.indexOf(':') + 1)];
    let r: Result;
    const eco0 = s.combat?.economy[c.id];
    const wpn = kind === 'w' ? weaponsOf(c)[Number(id)] : undefined;
    // Loading (crossbows): one shot per action, bonus action or reaction, whatever Extra Attack allows (shared/gear.ts)
    const loads = !!wpn && !!eco0 && loadingOf(c, wpn);
    if (loads && eco0!.loaded?.includes(entry.cost as 'action')) return refuse('err.loading', { what: wpn!.name });
    // a costly material component (Revivify's diamond): a PC casting with a slot needs it (server/rules/gear.ts)
    const comp = kind === 'spell' && innateOf(c.sheet, spellKey) === undefined ? componentBlock(c, spellKey) : undefined;
    if (comp && !(c.effects?.some(e => e.spell === spellKey) && (SPELLS[spellKey].again || SPELLS[spellKey].kind === 'mark'))) return comp;
    if (kind === 'w') {
      if (!tl[0]) return refuse('err.pickTarget');
      // two-weapon fighting: the off-hand attack comes after a weapon attack this turn (feats.ts stamps it)
      // shortcut: any weapon attack counts, not only the Attack action with a light melee weapon
      // a breakable map object (Token.prop.hp) takes the swing instead of a creature
      r = tl[0].prop?.hp ? attackObject(ctx, c, me, wpn!, tl[0]) : weaponAttack(ctx, c, me, wpn!, tl[0], false, a.item);
      if (loads && !isRefusal(r)) (eco0!.loaded ??= []).push(entry.cost as 'action');
    } else if (kind === 'spell') r = castSpell(ctx, c, me, id, tl, { at: a.at, dir: a.dir, slot: a.slot, ritual: a.ritual, meta: a.meta, pick: a.item }); else if (thrown) r = throwIt(ctx, c, me, thrown, tl);
    else if (kind === 'act') r = common(ctx, c, me, id, tl, { at: a.at, item: a.item });
    else if (kind === 'mon') r = useAbility(ctx, c, me, id, tl, a.at); // a stat block ability (rules/monster-actions.ts)
    else if (kind === 'item') r = useItem(ctx, c, me, id, tl, { at: a.at, dir: a.dir, slot: a.slot, item: a.item });
    else r = feature(ctx, c, me, id, tl, { at: a.at, dir: a.dir, item: a.item });
    if (isRefusal(r)) return r;
    if (kind === 'spell' && !comp && innateOf(c.sheet, spellKey) === undefined) useComponent(ctx, c, spellKey); // a consumed one is gone
    if (note && !(r && (r.data as { countered?: boolean } | undefined)?.countered)) castNote(ctx, c, noteKey, note);
    // Extra Attack: the Attack action's first weapon attack spends the action and leaves hooks.attacks - 1
    const eco = s.combat?.economy[c.id];
    // Haste's extra action: one weapon attack, Dash, Disengage or Hide once the action is spent
    const attackish = kind === 'w' || a.action === 'act:grapple'; // Grapple replaces one attack of the Attack action (PHB)
    if (eco && entry.cost === 'action' && !eco.action && eco.hasteAction && hasteOk(a.action) && !(attackish && eco.attacks)) {
      eco.hasteAction = false;
      return r;
    }
    if (eco && attackish && entry.cost === 'action') {
      if (!eco.action && eco.attacks) {
        eco.attacks--;
        return r;
      }
      eco.attacks = hooks.attacks(c) - 1;
    }
    spend(ctx, c, entry.cost);
    if (eco && tag) (eco.spells ??= []).push(tag);
    return r;
  },

  deathSave(ctx, a: { char?: Id }) {
    const s = ctx.state;
    const c = charOfActor(ctx, a.char);
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    if (has(c, 'dead')) return refuse('err.isDead', { name: name(c) });
    if (!has(c, 'down')) return refuse('err.notDown', { name: name(c) });
    if (has(c, 'stable')) return refuse('err.isStable', { name: name(c) });
    if (s.combat) {
      if (ctx.actor.role !== 'dm' && turnInfo(s).charId !== c.id) return refuse('err.deathSaveTurn'); // the AI too: a save is the dying PC's turn
      if (c.resources?._ds === stamp(s)) return refuse('err.alreadyRolled');
      (c.resources ??= {})._ds = stamp(s);
    }
    const r = rollEv(ctx, name(c), 'Death save', '1d20');
    const nat = natOf(r);
    const ds = (c.deathSaves ??= { ok: 0, fail: 0 });
    if (nat === 20) {
      c.sheet.hp.cur = 1;
      markDown(ctx, c);
      ctx.log('roll', msg('log.ds20'), { who: name(c) });
      const tok = tokenOfChar(s, c.id);
      if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: 1, heal: true });
      return { data: { roll: nat, up: true } };
    }
    if (nat === 1) ds.fail += 2;
    else if (nat >= 10) ds.ok++;
    else ds.fail++;
    ds.fail = Math.min(3, ds.fail);
    ctx.log('roll', msg(nat === 1 ? 'log.ds1' : nat >= 10 ? 'log.dsOk' : 'log.dsFail', { ok: ds.ok, fail: ds.fail }), { who: name(c) });
    if (ds.fail >= 3) setDead(ctx, c);
    else if (ds.ok >= 3) {
      addCond(c, 'stable');
      ctx.log('act', msg('log.stable', { name: name(c) }));
    }
    // a dying PC can do nothing else on its turn: the roll ends it (a 20 gets up and acts, above)
    const next = s.combat && current(ctx).c?.id === c.id ? advance(ctx) : undefined;
    return { data: { roll: nat, ...ds, dead: has(c, 'dead'), stable: has(c, 'stable'), ...(next ? { next } : {}) } };
  },

  rest(ctx, a: { kind: 'short' | 'long'; chars?: Id[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM calls a rest';
    const s = ctx.state;
    if (a.kind !== 'short' && a.kind !== 'long') return 'Short or long rest?';
    if (s.combat) return 'End the fight first';
    const list = a.chars?.length ? a.chars.map(id => s.characters[id]) : Object.values(s.characters).filter(c => c.kind === 'pc');
    if (list.some(c => !c)) return 'No such character';
    const rested = list.filter(c => !has(c, 'dead'));
    for (const c of rested) {
      dropConds(c, isFightCond);
      if (a.kind === 'long') {
        c.resources = Object.fromEntries(Object.entries(c.resources || {}).filter(([k]) => k.startsWith('chg:') || k === 'raised' || k === 'exhHp')); // item charges come back by their dice (items.ts rest); Raise Dead's penalty fades in spellRested
        Object.assign(c.sheet.hp, { cur: c.sheet.hp.max, temp: 0 });
        dropConds(c, x => x === 'down' || x === 'stable' || x === 'prone');
        c.deathSaves = undefined;
      } else {
        const res = c.resources || {};
        for (const f of FEATURES) if (f.rest === 'short') delete res[f.id];
        for (const k of Object.keys(res)) if (k.startsWith('rst:')) delete res[k]; // monster abilities that recharge after a rest
      }
      hooks.rest(ctx, c, a.kind); // Pact Magic slots, Arcane Recovery...
    }
    spellRested(ctx, rested, a.kind);
    surfaceFightOver(ctx, true); // an hour or more: the ground is clear
    ctx.log('sys', msg(a.kind === 'long' ? 'log.longRest' : 'log.shortRest', { names: rested.map(name).join(', ') }));
    const hd = restDice(ctx, rested, a.kind); // hit dice: half back on a long rest; spent on a short one (server/rules/hitdice.ts)
    return { data: { rested: rested.map(name), kind: a.kind, ...(a.kind === 'short' ? { hitDice: hd.spent, spending: hd.waiting } : {}) } };
  },

  creative(ctx, a: { char?: Id; text: string }) {
    const s = ctx.state;
    const c = charOfActor(ctx, a.char);
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    const text = String(a.text || '').trim().slice(0, 300);
    if (!text) return refuse('err.sayWhat');
    if (isOut(c)) return refuse('err.isDown', { name: name(c) });
    // out of a fight, or a PC not in the running one: free, any time, no charges
    const inFight = !!s.combat?.order.some(o => charOfToken(s, o.tokenId)?.id === c.id);
    const eco = inFight ? s.combat!.economy[c.id] : undefined;
    if (inFight) {
      if (ctx.actor.role === 'player' && turnInfo(s).charId !== c.id) return refuse('err.notYourTurn');
      if (s.combat!.order.find(o => o.tokenId === tokenOfChar(s, c.id)?.id)?.waiting) return refuse('err.rollInitFirst');
      if (eco && eco.creative <= 0) return refuse('err.noGambits');
      if (eco) eco.creative--;
    }
    const id = newId('q');
    s.queue.push({ id, kind: 'creative', text: `${name(c)}: ${text}`, from: ctx.actor.role === 'player' ? ctx.actor.id : undefined, data: { char: c.id, spent: !!eco, ...(eco ? { at: stamp(s) } : {}) } }); // at: the turn it was tried in
    ctx.log('act', msg('log.tries', { text }), { who: name(c) });
    return { data: { queue: id, left: eco?.creative } };
  },

  /** `cost` (gambits in a fight): what the attempt uses up, win or lose (default the action; a refused one costs
   *  nothing). `conds`: conditions a success puts on `targets`; `selfConds`: on the one who tried ("you both go down"). */
  rule(ctx, a: { queue: Id; allow: boolean; check?: { skill?: string; ability?: string; dc: number }; damage?: string | number; targets?: Id[]; text?: string; cost?: 'action' | 'bonus' | 'reaction' | 'free'; conds?: string[]; selfConds?: string[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM rules';
    const s = ctx.state;
    const q = s.queue.find(x => x.id === a.queue);
    if (!q) return 'No such queue item';
    if (q.kind !== 'creative' && q.kind !== 'ruling' && q.kind !== 'cast') return 'Nothing to rule on';
    const text = String(a.text || '').trim();
    s.queue = s.queue.filter(x => x !== q);
    if (q.kind === 'ruling') {
      const hits = (q.data as { hits: Hit[] }).hits;
      const override = a.damage === undefined || a.damage === '' ? undefined : Number(a.damage);
      if (override !== undefined && !Number.isFinite(override)) return 'Damage as a number for a ruling';
      if (a.allow) asOneHit(() => { for (const h of hits) applyHit(ctx, h, h.miss ? undefined : override); });
      ctx.log('act', text || msg(a.allow ? 'log.rulingStands' : 'log.rulingNone', { text: q.text }));
      return { data: { applied: !!a.allow } };
    }
    const d = q.data as { char: Id; spent: boolean; at?: number };
    const c = s.characters[d.char];
    if (!c) return 'That character is gone';
    addRuling(s, gambitRuling(q.text, a), true); // kept so later gambits get ruled the same way (server/dmtools.ts)
    // every line of the ruling is marked, so the player's screen can show the verdict (client/src/player/gambit.tsx)
    const ruling = { queue: q.id, char: c.id, allowed: !!a.allow };
    const sameTurn = !d.at || (!!s.combat && stamp(s) === d.at); // still the turn it was tried in
    if (!a.allow) {
      const eco = s.combat?.economy[c.id];
      if (eco && d.spent && sameTurn) eco.creative++; // a refused idea costs nothing (its turn's charge comes back)
      ctx.log('act', text || msg('log.ideaFails', { name: name(c) }), { ruling });
      return { data: { allowed: false } };
    }
    const bad = [...(a.conds || []), ...(a.selfConds || [])].find(x => !CONDITIONS.includes(String(x).toLowerCase()));
    if (bad) return `Unknown condition "${bad}" (one of: ${CONDITIONS.join(', ')})`;
    if (a.conds?.length && !a.targets?.length) return 'Give the targets (tokens) for the conditions';
    if (a.cost && !['action', 'bonus', 'reaction', 'free'].includes(a.cost)) return 'cost: action, bonus, reaction or free';
    // the attempt itself uses the turn's action (or what the DM says), whether it works or not: the action of the turn
    // it was tried in; ruled after that turn is over, it costs nothing (not the new turn's action)
    const eco = q.kind === 'creative' && d.spent && sameTurn ? s.combat?.economy[c.id] : undefined;
    const cost = a.cost || 'action';
    if (eco && cost !== 'free') eco[cost] = false;
    let success = true, total: number | undefined;
    if (a.check) {
      const key = skillKey(a.check.skill || a.check.ability || '');
      const dc = Math.round(Number(a.check.dc));
      if (!key) return `Unknown skill "${a.check.skill || a.check.ability}"`;
      if (!(dc > 0)) return 'Give the DC';
      total = checkRoll(ctx, c, key, `${skillLabel(key)} (DC ${dc})`).total;
      success = total >= dc;
      ctx.log('roll', msg('log.checkDc', { total, dc, _skill: skillMsg(key), _res: success ? 'frag.success' : 'frag.failure' }), { who: name(c), ruling });
    }
    const hurt: Record<string, number> = {};
    if (a.damage !== undefined && a.damage !== '') {
      const ts = (a.targets || []).map(id => charOfToken(s, id));
      if (!ts.length || ts.some(x => !x)) return 'Give the targets (tokens) for the damage';
      const { expr, type } = splitDmg(String(a.damage));
      if (success) {
        const n = Math.max(0, rollEv(ctx, name(c), 'Damage', expr).total);
        for (const x of ts as Character[]) {
          damage(ctx, x, n, { type: type || undefined });
          hurt[name(x)] = n;
        }
      }
    }
    const afflicted: Record<string, string[]> = {};
    if (success) {
      const put = (x: Character, list: string[] = []) => {
        for (const cond of list.map(v => String(v).toLowerCase())) if (addCond(x, cond, ctx)) {
          (afflicted[name(x)] ??= []).push(cond);
          ctx.log('act', msg('log.isCond', { name: name(x), _cond: `cond.${cond}` }), { ruling });
        }
      };
      for (const id of a.targets || []) { const x = charOfToken(s, id); if (x) put(x, a.conds); }
      put(c, a.selfConds);
    }
    if (text) ctx.log('act', text, { who: name(c), ruling });
    else if (!a.check) ctx.log('act', msg('log.ideaWorks', { name: name(c) }), { ruling }); // a bare yes still gets a line
    return { data: { allowed: true, success, total, damage: hurt, cost: eco ? cost : undefined, conditions: afflicted } };
  },
};
