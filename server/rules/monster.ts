// monsterTurn: the engine plays an NPC's turn at once from the fight's tactics (free text the AI sets once
// with `tactics`). Keywords: "casters first", "weakest", "flee at half" / "flee below 5" / "flee below 30%",
// "keep distance" (ranged), "hold" (no moving), "finish the downed". Default: approach the nearest enemy
// within speed and use the best attack; monsters whose first attack is ranged keep their distance.
// Spellcasters (sheet spells / spellcasting) weigh their spells against the attack (monster-spells.ts pickSpell);
// "spells first" / "caster" makes spells count more and keeps it at range, "support" / "heal allies" heals sooner.
import type { Attack, Character, Id, Token } from '../../shared/types.ts';
import { HIT, pickSpell, type SpellPlan } from './monster-spells.ts';
import { castSpell } from './spells.ts';
import { weaponsOf } from '../../shared/hotbar.ts';
import { avgDice, speedOf, splitDmg, statsOf, weaponInfo } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import { reachable } from '../../shared/collision.ts';
import { charOfToken, isDmSide, scene, tokenOf, type Ctx, type Handler } from '../table.ts';
import { advance, weaponAttack } from './combat.ts';
import { bark, bodies, freeAt, ftPer, gap, has, hostile, isOut, name, route } from './core.ts';
import { boxesSee, sees } from '../../shared/vision.ts';
import { interrupted, provokingWalk, type WalkOpts } from './opportunity.ts';

type Pos = { x: number; y: number; size: number };

export function parseTactics(text = '') {
  const t = text.toLowerCase();
  const flee = /flee\s*(?:at|below|under|when)?\s*(half|\d+\s*%?)/.exec(t);
  return {
    casters: /casters/.test(t),
    spells: /spells? first|\bcaster\b/.test(t), // plays as a caster: spells count more, keeps its distance
    support: /support|heal/.test(t), // heals allies sooner
    weakest: /weak|lowest|wounded/.test(t),
    distance: /keep (?:their |its )?distance|ranged|snipe/.test(t),
    hold: /\bhold\b|\bguard\b|stay put/.test(t),
    finish: /finish|downed|fallen/.test(t),
    flee: flee ? (flee[1] === 'half' ? { pct: 50 } : flee[1].includes('%') ? { pct: parseInt(flee[1]) } : { hp: parseInt(flee[1]) }) : null,
  };
}

/** The best attack from a position against a target: usable, then by average damage (halved at a disadvantage). */
function bestAttack(ctx: Ctx, c: Character, attacks: Attack[], from: Pos, foe: Token, foes: Token[]) {
  const s = ctx.state;
  const dist = gap(s, from, foe);
  let best: { w: Attack; value: number; melee: boolean } | undefined;
  for (const w of attacks) {
    const wi = weaponInfo(w);
    const melee = dist <= wi.reach;
    if (!melee && !(wi.range && dist <= wi.range[1])) continue;
    if (!boxesSee(scene(s), from, foe)) continue; // no line of sight from there
    const hindered = !melee && (dist > wi.range![0] || foes.some(f => gap(s, from, f) <= ftPer(s)));
    const value = avgDice(splitDmg(w.damage).expr) * (hindered ? 0.5 : 1);
    if (!best || value > best.value) best = { w, value, melee };
  }
  return best;
}

/** Squares the token can walk to (around walls) with `budget` squares of movement and stand on. */
function squares(ctx: Ctx, t: Token, budget: number): (Pos & { steps: number })[] {
  const s = ctx.state;
  return [{ x: t.x, y: t.y, size: t.size, steps: 0 }, ...reachable(scene(s), t, t.size, budget * ftPer(s))
    .filter(p => (p.x !== t.x || p.y !== t.y) && freeAt(s, p.x, p.y, t.size, t.id))
    .map(p => ({ x: p.x, y: p.y, size: t.size, steps: p.steps }))];
}

/** Walks there on the straight line, or around the walls when one is in the way; leaving a reach on the way
 *  provokes opportunity attacks (a player's answer pauses the turn: it runs again from there). */
const walkTo = (ctx: Ctx, t: Token, p: Pos, then: WalkOpts['then']) =>
  p.x === t.x && p.y === t.y ? undefined : provokingWalk(ctx, t, route(ctx.state, t, p.x, p.y) ?? [[t.x, t.y], [p.x, p.y]], { count: true, then });

export const monsterHandlers: Record<string, Handler> = {
  monsterTurn(ctx, a: { token?: Id; next?: boolean }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM runs monster turns';
    const s = ctx.state, cb = s.combat;
    const tokId = a.token || cb?.order[cb.turn]?.tokenId;
    const tok = tokId ? tokenOf(s, tokId) : undefined;
    if (!tok) return 'Whose turn? (no token)';
    const c = charOfToken(s, tok.id);
    if (!c) return 'That is not a creature';
    if (c.player) return `${name(c)} is played by a player`;
    if (isOut(c)) return `${name(c)} can't act (down)`;
    const eco = cb?.economy[c.id];
    const tac = parseTactics([cb?.tactics, c.libraryId && s.library[c.libraryId]?.tactics].filter(Boolean).join('; ')); // the fight's + its own
    const out: Record<string, unknown> = { name: name(c) };
    // a player still deciding on a reaction (Shield) keeps the turn open: ending it now would decline for them
    const finish = (r: Record<string, unknown>) =>
      Object.values(s.characters).some(x => x.ask) ? { data: { ...r, waiting: 'reaction' } } : { data: { ...r, ...(a.next && cb ? { next: advance(ctx) } : {}) } };
    const again = { type: 'monsterTurn', args: { token: tok.id, next: a.next }, actor: ctx.actor };
    // an opportunity attack on the way: a player decides (the turn goes on after the answer), or it fell
    const cut = (r: ReturnType<typeof walkTo>) => (!interrupted(r) ? undefined : isOut(c) ? finish({ ...out, fell: true }) : { data: { ...out, waiting: 'reaction' } });
    const stuck = ['asleep', 'paralyzed', 'stunned', 'incapacitated'].find(x => has(c, x));
    if (stuck) {
      ctx.log('act', msg('log.isCond', { name: name(c), _cond: `cond.${stuck}` }));
      return finish({ ...out, stuck });
    }

    const foes = bodies(s).filter(b => hostile(c, b.c) && !has(b.c, 'dead') && (tac.finish || !isOut(b.c)) && (!has(b.c, 'hidden') || gap(s, tok, b.t) <= ftPer(s)));
    const foeToks = foes.filter(b => !isOut(b.c)).map(b => b.t);
    if (!foes.length) {
      ctx.log('act', msg('log.waits', { name: name(c) }));
      return finish({ ...out, waited: true });
    }
    const step = ftPer(s);
    const budget = tac.hold ? 0 : Math.max(0, Math.floor((speedOf(c) * (has(c, 'dashing') ? 2 : 1) - (eco?.moved || 0)) / step));

    // flee: as far from every enemy as a Dash gets it
    const hp = c.sheet.hp;
    if (tac.flee && (tac.flee.pct !== undefined ? hp.cur <= (hp.max * tac.flee.pct) / 100 : hp.cur <= tac.flee.hp!)) {
      const far = (p: Pos) => Math.min(...foeToks.map(f => gap(s, p, f)));
      const to = squares(ctx, tok, budget * 2).sort((p, q) => far(q) - far(p))[0];
      const w = cut(walkTo(ctx, tok, to, again));
      if (w) return w;
      if (eco) eco.action = false;
      ctx.log('act', msg('log.flees', { name: name(c) }));
      return finish({ ...out, fled: true, at: [tok.x, tok.y] });
    }

    const attacks = weaponsOf(c);
    const casts = c.sheet.spells.length > 0 || !!c.sheet.spellcasting?.innate?.length;
    const ranged = tac.distance || weaponInfo(attacks[0]).reach === 0 || (casts && tac.spells);
    const caster = (x: Character) => x.sheet.spells.length > 0 || !!statsOf(x).castAb;
    const near = (b: { t: Token }) => gap(s, tok, b.t);
    // it goes for those it can see (shared/vision.ts); unseen ones only when it sees nobody (it heard them)
    const seen = foes.filter(b => sees(s, c, tok, b.t));
    const target = (seen.length ? seen : foes).slice().sort((p, q) =>
      (tac.casters ? Number(caster(q.c)) - Number(caster(p.c)) : 0) || (tac.weakest ? p.c.sheet.hp.cur - q.c.sheet.hp.cur : 0) || near(p) - near(q))[0];

    // where to stand: melee monsters want a melee attack, ranged ones a clean shot away from enemies
    const plan = (b: number) => {
      let best: { p: Pos; score: number; atk?: ReturnType<typeof bestAttack> } | undefined;
      for (const p of squares(ctx, tok, b)) {
        const atk = bestAttack(ctx, c, attacks, p, target.t, foeToks);
        // a straight line wins ties between squares that cost the same
        const travel = p.steps + Math.hypot(p.x - tok.x, p.y - tok.y) / 1000;
        const adjacent = foeToks.some(f => gap(s, p, f) <= step);
        const score = !atk ? 1000 + gap(s, p, target.t) * 10 + travel
          : ranged ? (atk.melee ? 300 : 0) + (adjacent ? 100 : 0) - atk.value + travel
          : (atk.melee ? 0 : 500) + travel;
        if (!best || score < best.score) best = { p, score, atk };
      }
      return best!;
    };
    let pick = plan(budget);
    let dashed = false;
    if (!pick.atk && budget && (!eco || eco.action)) {
      pick = plan(budget * 2);
      pick.atk = undefined;
      dashed = true;
    }

    // a spell instead of the attack (from where it stands); a bonus-action spell comes on top of the turn
    const spellFoes = (seen.length ? seen : foes).filter(b => !isOut(b.c)).map(b => b.t);
    const castNow = (p: SpellPlan) => {
      const keep = JSON.stringify({ r: c.resources, e: c.effects, k: c.conditions });
      const r = castSpell(ctx, c, tok, p.key, p.targets, { at: p.at });
      if (typeof r === 'string') {
        const k = JSON.parse(keep);
        Object.assign(c, { resources: k.r, effects: k.e, conditions: k.k });
        return undefined;
      }
      if (eco) eco[p.cost] = false;
      return { name: p.key, ...((r as { data?: object }).data || {}) };
    };
    let spell = casts ? pickSpell(ctx, c, tok, spellFoes, tac, eco) : undefined;
    if (spell?.cost === 'bonus') {
      const done = castNow(spell);
      if (done) out.bonusSpell = done;
      spell = casts ? pickSpell(ctx, c, tok, spellFoes, tac, eco) : undefined;
      if (spell?.cost === 'bonus') spell = undefined;
    }
    if (spell && (!eco || eco.action) && spell.value >= (pick.atk && !dashed ? pick.atk.value * HIT : 0)) {
      if (cb?.round === 1) bark(ctx, c, 'taunt');
      const done = castNow(spell);
      if (done) return finish({ ...out, spell: done });
    }
    if (pick.p.x !== tok.x || pick.p.y !== tok.y) out.at = [pick.p.x, pick.p.y];
    const w = cut(walkTo(ctx, tok, pick.p, again));
    if (w) return w;
    if (dashed) {
      if (eco) eco.action = false;
      ctx.log('act', msg('log.dashesTo', { name: name(c), target: name(target.c) }));
      return finish({ ...out, dashed: true, at: [tok.x, tok.y] });
    }
    if (!pick.atk || (eco && !eco.action)) {
      ctx.log('act', msg(eco && !eco.action ? 'log.alreadyActed' : 'log.cantReach', { name: name(c) }));
      return finish(out);
    }
    if (cb?.round === 1) bark(ctx, c, 'taunt');
    const r = weaponAttack(ctx, c, tok, pick.atk.w, target.t);
    if (typeof r === 'string') return r;
    if (eco) eco.action = false;
    return finish({ ...out, attack: { name: pick.atk.w.name, ...(r as { data: object }).data } });
  },
};
