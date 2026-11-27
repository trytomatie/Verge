// Opportunity attacks: a creature that leaves a hostile's reach by moving (on its turn, not Disengaged; not
// teleporting or being pushed) lets that hostile spend its reaction on one melee attack. The walk is split
// where it leaves the reach: the mover walks there, the attack is resolved, and the walk goes on if the
// mover still can. Monsters and AI-run creatures decide at once (always, unless their tactics say "no
// opportunity attacks"); a player's PC gets the "Opportunity attack?" prompt (Character.ask, answered with
// `react`) and the walk waits for the answer: then the rest of the path is walked, or the paused monster
// turn / bar action runs again from where the mover stopped. Unanswered by the end of the turn = declined.
// A Polearm Master's polearm reach provokes on the way in too (feats.ts polearmReach).
import type { Attack, Character, OpportunityPause, Token } from '../../shared/types.ts';
import type { Sq } from '../../shared/collision.ts';
import { moveCost } from '../../shared/collision.ts';
import { weaponsOf, humanPlays } from '../../shared/hotbar.ts';
import { avgDice, splitDmg, weaponInfo } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import { sees } from '../../shared/vision.ts';
import { charOfToken, newId, tokenOf, tokenOfChar, type Ctx, type Result } from '../table.ts';
import { bodies, gap, has, hostile, isOut, moveScene, name, spellHooks, walk } from './core.ts';
import { isRefusal, weaponAttack } from './combat.ts';
import { rulesHandlers } from './index.ts';
import { mobileSafe, polearmReach, sentinelIgnoresDisengage } from './feats.ts';
import { tacticsOf } from './tactic-hint.ts';
import { readyStops, triggerReady } from './bactions.ts';

const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified']; // core.ts STUCK
/** Can't keep walking after the attack (or at all). */
const stopped = (c: Character) => isOut(c) || INCAP.some(x => has(c, x)) || has(c, 'restrained') || has(c, 'grappled') || has(c, 'stopped');
/** An invisible mover is seen only by a creature that sees the invisible (See Invisibility, True Seeing, truesight or
 *  blindsight in its senses); PHB: an opportunity attack needs a hostile you can see. */
const seesMover = (ctx: Ctx, f: Character, mover: Character) => !has(mover, 'invisible') || has(f, 'true seeing') || has(f, 'see invisibility')
  || /truesight|blindsight/i.test([f.libraryId && ctx.state.library[f.libraryId]?.senses, ...f.sheet.features].filter(Boolean).join('\n'));

/** A creature's melee weapons with their reach in feet. */
const meleeOf = (c: Character) => weaponsOf(c).map(w => ({ w, reach: weaponInfo(w).reach })).filter(m => m.reach > 0);
export const reachOf = (c: Character) => Math.max(0, ...meleeOf(c).map(m => m.reach));

/** Able to react now: in the fight with its reaction left, awake, not already asked something. */
function ready(ctx: Ctx, c: Character) {
  const eco = ctx.state.combat?.economy[c.id];
  return !!eco && eco.reaction && !c.ask && !isOut(c) && !INCAP.some(x => has(c, x));
}
/** A player at the table answers for their PC; everyone else (monsters, AI-run PCs) decides at once. */
const asksPlayer = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);
/** Tactics may tell monsters to let people go ("no opportunity attacks"). */
function holdsBack(ctx: Ctx, c: Character) {
  if (c.kind === 'pc') return false;
  const tac = tacticsOf(ctx.state, c); // the fight's tactics are the enemies'
  return /\b(no|never|without|ignore)\s+opportunity/i.test(tac);
}

/** The walk as positions about a tenth of a square apart (grid walks: the squares it passes), each with the
 *  index of the path point it is heading for. */
function dense(path: Sq[], free: boolean) {
  const r = (v: number) => (free ? Math.round(v * 100) / 100 : Math.round(v));
  const out = [{ x: path[0][0], y: path[0][1], seg: 0 }];
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.1));
    for (let k = 1; k <= n; k++) {
      const x = k === n ? bx : r(ax + ((bx - ax) * k) / n), y = k === n ? by : r(ay + ((by - ay) * k) / n);
      const last = out[out.length - 1];
      if (x !== last.x || y !== last.y) out.push({ x, y, seg: i });
    }
  }
  return out;
}

/** The opportunity attack itself: the best melee weapon that reaches, the reaction spent. */
function strike(ctx: Ctx, c: Character, me: Token, target: Token) {
  const d = gap(ctx.state, me, target);
  const w = meleeOf(c).filter(m => m.reach >= d).sort((a, b) => avgDice(splitDmg(b.w.damage).expr) - avgDice(splitDmg(a.w.damage).expr))[0]?.w as Attack | undefined;
  const eco = ctx.state.combat?.economy[c.id];
  if (!w || !eco) return;
  eco.reaction = false;
  ctx.log('act', msg('log.oaAttack', { name: name(c), target: name(charOfToken(ctx.state, target.id)!) }), { who: name(c) });
  const r = weaponAttack(ctx, c, me, w, target, true); // class hooks see x.opportunity
  if (isRefusal(r)) eco.reaction = true; // couldn't swing after all (no line of sight): keep it
}

export type WalkOpts = { free?: boolean; run?: boolean; count?: boolean; then?: OpportunityPause['then']; done?: string[] }; // done: had their chance on this walk

/** Walks token `t` along `path` (path[0] = where it stands), stopping wherever it leaves a hostile's reach
 *  for the opportunity attack. Returns { data: { paused } } while a player decides, { data: { stopped } }
 *  when the attack ended the walk. `count` adds the feet to the turn's movement. `then`: what to run again
 *  after a player's answer instead of walking on (the paused monster turn or bar action). */
export function provokingWalk(ctx: Ctx, t: Token, path: Sq[], o: WalkOpts = {}): Result {
  const s = ctx.state, c = charOfToken(s, t.id);
  const eco = c && s.combat?.economy[c.id];
  if (spellHooks.fence) path = spellHooks.fence(ctx, t, path); // Antilife Shell: it stops at the barrier
  if (o.count && eco) eco.moved += moveCost(moveScene(s, c), path, t.size, !!c && has(c, 'prone')); // difficult terrain costs double (not for flyers), crawling one more
  const end = path[path.length - 1];
  const plain = () => void walk(ctx, t, end[0], end[1], false, path, o.run);
  if (!s.combat || !c || path.length < 2) return plain();
  // Disengaged: only Sentinels still swing; Mobile: no swing from foes it attacked in melee this turn (server/rules/feats.ts)
  const free = (f: Character) => (!has(c, 'disengaged') || sentinelIgnoresDisengage(f)) && !mobileSafe(ctx, c, f);
  const foes = bodies(s).filter(b => b.t.id !== t.id && !o.done?.includes(b.c.id) && hostile(b.c, c) && ready(ctx, b.c) && reachOf(b.c) > 0 && !holdsBack(ctx, b.c) && free(b.c) && seesMover(ctx, b.c, c));
  const pts = dense(path, !!o.free);
  // readied actions waiting for a creature to come within reach or range (server/rules/bactions.ts)
  const rd = readyStops(ctx, c, t, pts, o.done || []);
  if (!foes.length && rd.at < 0) return plain();
  // where the walk leaves each reach (positions counted by the square the mover stands on), or enters a Polearm
  // Master's polearm reach (feats.ts): the first of the two
  let at = -1, who: typeof foes = [];
  for (const f of foes) {
    const reach = reachOf(f.c), pole = polearmReach(f.c);
    const inside = (p: { x: number; y: number }, ft = reach) => gap(s, { x: Math.round(p.x), y: Math.round(p.y), size: t.size }, f.t) <= ft;
    const left = pts.findIndex((p, k) => k < pts.length - 1 && inside(p) && !inside(pts[k + 1]));
    const entered = pole ? pts.findIndex((p, k) => k > 0 && inside(p, pole) && !inside(pts[k - 1], pole)) : -1;
    const i = left < 0 ? entered : entered < 0 ? left : Math.min(left, entered);
    if (i < 0 || !sees(s, f.c, f.t, { ...pts[i], size: t.size })) continue; // only a creature that sees it go
    if (at < 0 || i < at) (at = i), (who = [f]);
    else if (i === at) who.push(f);
  }
  // a readied trigger first (or at the same spot): it goes off there, the opportunity attacks wait for their own spot
  let readiers: typeof rd.who = [];
  if (rd.at >= 0 && (at < 0 || rd.at <= at)) {
    if (rd.at < at || at < 0) who = [];
    at = rd.at;
    readiers = rd.who;
  }
  if (at < 0) return plain();
  // off-grid walks (WASD, approach) stop on the square they leave the reach from: the swing must reach them
  const stop = { x: Math.round(pts[at].x), y: Math.round(pts[at].y), seg: pts[at].seg };
  const walked: Sq[] = [...path.slice(0, stop.seg), [stop.x, stop.y]];
  if (walked.length > 1) walk(ctx, t, stop.x, stop.y, false, walked, o.run);
  const tail = path.slice(Math.max(1, stop.seg));
  if (tail[0] && tail[0][0] === stop.x && tail[0][1] === stop.y) tail.shift();
  const pause: OpportunityPause = { id: newId('oa'), token: t.id, path: [[stop.x, stop.y], ...tail], ...(o.free ? { free: true } : {}), ...(o.then ? { then: o.then } : {}), done: [...(o.done || []), ...who.map(f => f.c.id), ...readiers.map(f => f.c.id)] };
  let waiting = false;
  for (const f of who) {
    if (asksPlayer(ctx, f.c)) {
      f.c.ask = { id: newId('r'), spell: '', feature: 'opportunity', by: c.id, byName: name(c), oa: pause };
      ctx.log('act', msg('log.oaWait', { name: name(f.c), target: name(c) }));
      waiting = true;
    } else strike(ctx, f.c, f.t, t);
  }
  for (const f of readiers) if (triggerReady(ctx, f.c, t, pause) === 'wait') waiting = true;
  if (waiting) return { data: { paused: 'reaction', at: [stop.x, stop.y] } };
  if (stopped(c)) return { data: { stopped: true, at: [stop.x, stop.y] } };
  return provokingWalk(ctx, t, pause.path, { free: o.free, then: o.then, done: pause.done });
}

/** Did a provokingWalk pause for a player or end the mover's walk? */
export function interrupted(r: Result) {
  const d = r && typeof r === 'object' ? (r.data as { paused?: string; stopped?: boolean }) : undefined;
  return !!(d?.paused || d?.stopped);
}

/** A player's answer to "Opportunity attack?" (or the turn ended unanswered: `expired`). Once nobody else
 *  is deciding about the same walk, the walk goes on (or the paused action runs again). */
export function answerOpportunity(ctx: Ctx, c: Character, pause: OpportunityPause, yes: boolean, expired = false) {
  const s = ctx.state, t = tokenOf(s, pause.token), me = tokenOfChar(s, c.id);
  if (yes && t && me && !isOut(c) && !INCAP.some(x => has(c, x)) && s.combat?.economy[c.id]?.reaction) strike(ctx, c, me, t);
  if (!expired) resumeWalk(ctx, pause);
}

/** A paused walk goes on once nobody is deciding about it any more (an opportunity attack or a readied action, both
 *  Character.ask): the rest of the path, then the paused action from where the mover stands. */
export function resumeWalk(ctx: Ctx, pause: OpportunityPause) {
  const s = ctx.state, t = tokenOf(s, pause.token);
  if (!t || Object.values(s.characters).some(x => x.ask?.oa?.id === pause.id || x.ask?.ready?.oa?.id === pause.id)) return;
  const mover = charOfToken(s, t.id);
  if (!mover || stopped(mover)) return;
  // the rest of the walk (it may stop again at the next reach), then the paused action from there
  const r = provokingWalk(ctx, t, pause.path, { free: pause.free, then: pause.then, done: pause.done });
  if (interrupted(r) || !pause.then) return;
  const h = rulesHandlers[pause.then.type];
  const sub: Ctx = Object.assign(Object.create(ctx), { actor: pause.then.actor });
  h?.(sub, pause.then.args); // a refusal here (out of actions, target gone) just ends it
}
