// monsterTurn: the engine plays an NPC's turn at once from the fight's tactics (free text the AI sets once
// with `tactics`) and the creature's own (library `tactics`). Keywords: "casters first", "weakest",
// "flee at half" / "flee below 5" / "flee below 30%", "keep distance" (ranged), "hold" (no moving),
// "finish the downed", "spells first" / "caster" (spells count more, keeps its distance), "support" /
// "heal allies", "aggressive" (always closes in), "skirmisher" (keeps its distance, picks the weakest),
// "boss" (daily spells and slots cost half, control stays worth it all fight). Without "casters" / "weakest" its
// target is one it reaches this turn, wounded, concentrating, casting or low-AC ones before the nearest
// (tactic-hint.ts foeScore).
// Each turn it rates every square it can walk to: the best of its attack (all of a Multiattack) and its best
// spell from there (monster-spells.ts pickSpell), minus the risk of standing next to an enemy for ranged
// creatures (a bow first, "keep distance", spellcasters without a Multiattack), plus getting closer to the
// target for melee ones; it walks there, then casts or attacks. With
// nothing in reach from any square it Dashes: melee creatures toward the target, ranged ones only until
// their longest spell or shot reaches it. It walks around walls and enemies (through allies), opens a closed door
// that is its only way (doorWay), never targets its charmer and never walks closer to what frightens it.
import type { Attack, Character, GameState, Id, Token } from '../../shared/types.ts';
import { hasRaceTrait } from '../../shared/races.ts';
import { perSquare } from '../../shared/grid.ts';
import { HIT, pickSpell, type SpellPlan } from './monster-spells.ts';
import { castSpell, escapeSpell } from './spells.ts';
import { buildEntries, castTag, holdingSpell, humanHolder, weaponsOf } from '../../shared/hotbar.ts';
import { avgHit, moveSpeed, statsOf, weaponInfo } from '../../shared/spells.ts';
import { msg } from '../../shared/i18n/index.ts';
import { crowd, findPath, lineCrosses, reachable, segmentClear, type Sq } from '../../shared/collision.ts';
import { useDoor } from './doors.ts';
import { doorsNear } from '../../shared/doors.ts';
import { charOfToken, isDmSide, scene, tokenOf, tokenOfChar, type Ctx, type Handler } from '../table.ts';
import { advance, combatHandlers, weaponAttack } from './combat.ts';
import { hooks } from './classes.ts';
import { bark, bodies, freeAt, adjFt, ftPer, gap, has, hostile, isOut, moveScene, name, sizeSq, standUp, stuckBy } from './core.ts';
import { escapeGrapple, grapple } from './bactions.ts';
import { reachOf as oaReach } from './opportunity.ts';
import { pickAbility, search, useAbility, type AbilityPlan } from './monster-actions.ts';
import { abilityBlock, actionsOf } from '../../shared/monster-actions.ts';
import { boxesSee, sees } from '../../shared/vision.ts';
import { interrupted, provokingWalk, type WalkOpts } from './opportunity.ts';
import { foeScore, reachOf, tacticsOf } from './tactic-hint.ts';

type Pos = { x: number; y: number; size: number };

export function parseTactics(text = '') {
  const t = text.toLowerCase();
  // "flee at half", "flees below 30%", "retreats under 10", "flee when bloodied" (= half)
  const flee = /(?:flee|retreat|run away|runs away)(?:s|ing)?\s*(?:at|below|under|when|if)?\s*(?:hp\s*)?(half|bloodied|\d+\s*%?)/.exec(t);
  return {
    casters: /casters|healers?\b/.test(t), // "kill the healer first" goes for them, it doesn't make this one a healer
    spells: /spells? first|\bcaster\b/.test(t), // plays as a caster: spells count more, keeps its distance
    support: /support|heal(?!ers?\b)/.test(t), // heals allies sooner
    weakest: /weak|lowest|wounded|skirmish/.test(t),
    distance: /keep (?:their |its )?distance|ranged|snipe|skirmish/.test(t),
    // not "guard": "veterans guard Zoran" (protect him) froze the whole fight, Zoran too; not the spells Hold Person / Monster
    // nor "don't hold back" (all-out: it stood still all fight)
    hold: /\bhold\b(?! (?:person|monster|back|nothing))|stay put/.test(t) && !/(?:n't|not|never|no)\s+hold/.test(t),
    finish: /finish|downed|fallen/.test(t),
    aggressive: /aggress|berserk|reckless|charge/.test(t), // closes in even with a bow or spells
    boss: /\bboss\b/.test(t), // daily spells first, control all fight
    grapple: /grappl/.test(t), // grabs its target first (the Grapple action, server/rules/bactions.ts)
    flee: flee ? (flee[1] === 'half' || flee[1] === 'bloodied' ? { pct: 50 } : flee[1].includes('%') ? { pct: parseInt(flee[1]) } : { hp: parseInt(flee[1]) }) : null,
  };
}

const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const countOf = (w: string) => COUNT[w.toLowerCase()] ?? (parseInt(w) || 0);

/** A creature's Multiattack trait ("Multiattack. The ogre makes two attacks: one with its bite and one with its
 *  claws.", 2024 "makes three Rend attacks", the editor's "one bite, one claw") -> how many attacks a turn and
 *  the named ones it found among its attacks. Unreadable counts are 2. Without the trait, a creature with class
 *  levels gets its Extra Attack (the class `attacks` hook: engine-played PCs, NPCs with a class). */
export function multiattackOf(c: Character, attacks: Attack[]): { n: number; named: Attack[] } | undefined {
  const f = c.sheet.features.find(x => /^multiattack\b/i.test(x));
  if (!f) {
    const n = hooks.attacks(c);
    return n >= 2 ? { n, named: [] } : undefined;
  }
  const text = f.replace(/^multiattack\.?\s*/i, '').split(/\bor\b|alternatively/i)[0]; // the first routine only
  const find = (w: string) => {
    const k = w.toLowerCase().trim().replace(/s$/, '');
    return attacks.find(a => { const n = a.name.toLowerCase(); return n.includes(k) || k.includes(n.replace(/s$/, '')); });
  };
  const named: Attack[] = [];
  const re = /\b(one|two|three|four|five|six|\d+)\s+(?:(?:melee|ranged|weapon)\s+)?(?:attacks?\s+)?(?:with\s+(?:its|his|her|their)\s+)?([a-z' -]+?)(?=\s*(?:[,.;:]|\band\b|$))/gi;
  for (const m of text.matchAll(re)) {
    const a = find(m[2]);
    if (a) for (let i = 0; i < countOf(m[1]); i++) named.push(a);
  }
  const n = Math.max(countOf(/makes\s+(\w+)/i.exec(text)?.[1] || '') || 2, named.length);
  return n >= 2 ? { n, named: named.slice(0, n) } : undefined;
}

type AtkPick = { w: Attack; value: number; melee: boolean };

/** The best attack from a position against a target: usable, then by average damage (riders included, halved at a disadvantage). */
function bestAttack(ctx: Ctx, attacks: Attack[], from: Pos, foe: Token, foes: Token[]) {
  const s = ctx.state;
  const dist = gap(s, from, foe);
  let best: AtkPick | undefined;
  for (const w of attacks) {
    const wi = weaponInfo(w);
    const melee = dist <= wi.reach;
    if (!melee && !(wi.range && dist <= wi.range[1])) continue;
    if (!boxesSee(scene(s), from, foe)) continue; // no line of sight from there
    const hindered = !melee && (dist > wi.range![0] || foes.some(f => gap(s, from, f) <= adjFt(s)));
    const value = avgHit(w.damage) * (hindered ? 0.5 : 1);
    if (!best || value > best.value) best = { w, value, melee };
  }
  return best;
}

/** The squares a walker can't pass (5e, as for players' moves: shared/collision.ts crowd): a hostile creature's,
 *  unless one is two sizes bigger. Allies, neutrals and the fallen don't block. */
function blockers(ctx: Ctx, t: Token) {
  const s = ctx.state, me = charOfToken(s, t.id);
  // hostile by teams too (core.ts hostile): its foes count as the other side
  const others = bodies(s).filter(b => b.t.id !== t.id && !b.t.hidden && !isOut(b.c)).map(b => ({ x: b.t.x, y: b.t.y, size: b.t.size, side: me && hostile(me, b.c) ? 'foe' : 'friend' }));
  return crowd({ x: t.x, y: t.y, size: t.size, side: 'friend', nimble: !!me && hasRaceTrait(me.sheet, 'halfling_nimbleness') }, others, perSquare(scene(s).grid)).occupied;
}

/** The scene as this token moves over it (flyers over low obstacles and difficult terrain: core.ts moveScene). */
const pathScene = (ctx: Ctx, t: Token) => moveScene(ctx.state, charOfToken(ctx.state, t.id));

/** Squares the token can walk to (around walls and enemies) with `budget` squares of movement and stand on. */
function squares(ctx: Ctx, t: Token, budget: number): (Pos & { steps: number })[] {
  const s = ctx.state;
  // fine scenes (1 ft cells): every 5th cell each way is plenty and keeps the turn fast (a 30 ft move has
  // ~2800 cells); the 5 ft lattice always lands in a 5 ft reach band around a target
  const k = perSquare(scene(s).grid);
  return [{ x: t.x, y: t.y, size: t.size, steps: 0 }, ...reachable(pathScene(ctx, t), t, t.size, budget * ftPer(s), blockers(ctx, t))
    .filter(p => (p.x !== t.x || p.y !== t.y) && (k === 1 || ((p.x - t.x) % k === 0 && (p.y - t.y) % k === 0)) && freeAt(s, p.x, p.y, t.size, t.id))
    .map(p => ({ x: p.x, y: p.y, size: t.size, steps: p.steps }))];
}

/** The way there: the straight line when no wall or enemy is in the way, else around them. */
function wayTo(ctx: Ctx, t: Token, p: Pos): Sq[] {
  const occ = blockers(ctx, t), sc = pathScene(ctx, t);
  if (segmentClear(sc, t, p, t.size) && (!occ || !lineCrosses(t, p, occ))) return [[t.x, t.y], [p.x, p.y]];
  return findPath(sc, t, p, t.size, undefined, occ) ?? [[t.x, t.y], [p.x, p.y]];
}

/** Walks there on the straight line, or around walls and enemies when one is in the way; leaving a reach on the
 *  way provokes opportunity attacks (a player's answer pauses the turn: it runs again from there). */
const walkTo = (ctx: Ctx, t: Token, p: Pos, then: WalkOpts['then']) =>
  p.x === t.x && p.y === t.y ? undefined : provokingWalk(ctx, t, wayTo(ctx, t, p), { count: true, then });

/** No way to its target but through a closed door: it opens one next to it (a free object interaction, true),
 *  else the door's square is where it heads. Locked doors stay shut (doors.ts useDoor logs the try). */
function doorWay(ctx: Ctx, c: Character, t: Token, goal: Token): Pos | boolean {
  const sc = scene(ctx.state);
  const shut = (sc.doors || []).filter(d => !d.open && !d.locked);
  if (!shut.length) return false;
  const size = Math.min(t.size, perSquare(sc.grid)); // a 5 ft probe: big creatures squeeze (shortcut)
  if (findPath(sc, t, goal, size)) return false; // a way already
  const opened = { ...sc, doors: (sc.doors || []).map(d => (d.locked ? d : { ...d, open: true })) };
  const path = findPath(opened, t, goal, size);
  if (!path) return false;
  const door = path.map(([x, y]) => shut.find(d => d.cells.some(k => {
    const [dx, dy] = k.split(',').map(Number);
    return dx >= x && dx < x + size && dy >= y && dy < y + size;
  }))).find(Boolean);
  if (!door) return false;
  if (doorsNear(sc, t).some(d => d.id === door.id)) return typeof useDoor(ctx, c, t, door.id, true) !== 'string';
  const [x, y] = door.cells[0].split(',').map(Number);
  return { x, y, size: 1 };
}

/** The creatures whose spell put this condition on `c` (Charm Person's caster, Fear's). */
const condFrom = (s: GameState, c: Character, cond: string) =>
  Object.values(s.characters).filter(x => x.id !== c.id && has(c, cond) && x.effects?.some(e => e.conds?.includes(cond) && e.targets.includes(c.id)));

/** An engine-played PC's turn at 0 HP: its death save (the deathSave action ends the turn). */
const deathSaveTurn = (ctx: Ctx, c: Character) => combatHandlers.deathSave(ctx, { char: c.id });

export const monsterHandlers: Record<string, Handler> = {
  monsterTurn(ctx, a: { token?: Id; next?: boolean; searched?: boolean }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM runs monster turns';
    const s = ctx.state, cb = s.combat;
    const tokId = a.token || cb?.order[cb.turn]?.tokenId;
    const tok = tokId ? tokenOf(s, tokId) : undefined;
    if (!tok) return 'Whose turn? (no token)';
    const c = charOfToken(s, tok.id);
    if (!c) return 'That is not a creature';
    if (humanHolder(s, c)) return `${name(c)} is played by a player`; // an offline player's battle extra falls back to the AI
    // in a fight only the creature whose turn it is acts (else it acts out of turn and `next` ends someone else's turn)
    if (cb && cb.order[cb.turn]?.tokenId !== tok.id) return `It is not ${name(c)}'s turn`;
    if (isOut(c)) {
      if (!cb || !a.next) return `${name(c)} can't act (down)`;
      // an engine-played PC at 0 HP: its turn is the death save (which ends it); else the turn just goes on
      if (c.kind === 'pc' && has(c, 'down') && !has(c, 'stable') && !has(c, 'dead')) return deathSaveTurn(ctx, c);
      return { data: { name: name(c), down: true, next: advance(ctx) } };
    }
    const eco = cb?.economy[c.id];
    const tac = parseTactics(tacticsOf(s, c)); // the fight's (enemies only) + its own
    const out: Record<string, unknown> = { name: name(c) };
    // a player still deciding on a reaction (Shield) keeps the turn open: ending it now would decline for them
    const finish = (r: Record<string, unknown>) =>
      Object.values(s.characters).some(x => x.ask) ? { data: { ...r, waiting: 'reaction' } } : { data: { ...r, ...(a.next && cb ? { next: advance(ctx) } : {}) } };
    const again = { type: 'monsterTurn', args: { token: tok.id, next: a.next }, actor: ctx.actor };
    // an opportunity attack on the way: a player decides (the turn goes on after the answer), or it fell
    const cut = (r: ReturnType<typeof walkTo>) => (!interrupted(r) ? undefined : isOut(c) ? finish({ ...out, fell: true }) : { data: { ...out, waiting: 'reaction' } });
    const stuck = stuckBy(c);
    if (stuck) {
      ctx.log('act', msg('log.isCond', { name: name(c), _cond: `cond.${stuck}` }));
      return finish({ ...out, stuck });
    }
    if (has(c, 'surprised')) return finish({ ...out, surprised: true }); // its first turn: no move, no action (bactions.ts)
    // knocked prone: it gets up first (half its speed), when it has the movement for it
    if (has(c, 'prone') && !standUp(ctx, c)) out.stood = true;

    // held by a Web, Entangle or Black Tentacles: the action goes on breaking free
    if (holdingSpell(s, c) && (!eco || eco.action)) {
      const r = escapeSpell(ctx, c);
      if (eco) eco.action = false;
      out.escape = (r as { data?: unknown }).data;
    }
    // charmed: never against the one who charmed it (5e)
    const charmers = condFrom(s, c, 'charmed').map(x => x.id);
    const foes = bodies(s).filter(b => hostile(c, b.c) && !charmers.includes(b.c.id) && !has(b.c, 'dead') && !has(b.c, 'sphered') && !has(b.c, 'banished') && (tac.finish || !isOut(b.c)) && (!has(b.c, 'hidden') || gap(s, tok, b.t) <= adjFt(s)));
    const foeToks = foes.filter(b => !isOut(b.c)).map(b => b.t);
    if (!foes.length) {
      // foes hiding somewhere: it spends its action on a Search (Perception against their Stealth), then goes for
      // those it found with the movement it has left
      const hiding = bodies(s).some(b => hostile(c, b.c) && has(b.c, 'hidden') && !isOut(b.c) && !charmers.includes(b.c.id));
      if (hiding && (!eco || eco.action) && !a.searched) {
        const found = search(ctx, c, tok);
        if (eco) eco.action = false;
        if (!found.length) return finish({ ...out, searched: [] });
        const r = monsterHandlers.monsterTurn(ctx, { ...a, searched: true });
        return r && typeof r === 'object' ? { data: { ...out, searched: found, ...(r.data as object) } } : r;
      }
      ctx.log('act', msg('log.waits', { name: name(c) }));
      // nobody in the fight is hostile to anyone any more: tell the DM side the fight is over (end_combat)
      const left = cb ? cb.order.map(o => charOfToken(s, o.tokenId)).filter((x): x is Character => !!x && !isOut(x)) : [];
      const over = !!cb && !left.some(x => left.some(y => hostile(x, y)));
      return finish({ ...out, waited: true, ...(over ? { noFoes: true } : {}) });
    }
    const step = ftPer(s);
    // frightened: it never walks closer to what frightens it while it can see it (5e)
    const fears = condFrom(s, c, 'frightened').flatMap(x => { const t = tokenOfChar(s, x.id); return t && sees(s, c, tok, t) ? [t] : []; });
    const walkable = (n: number) => squares(ctx, tok, n).filter(p => fears.every(f => gap(s, p, f) >= gap(s, tok, f)));
    const budget = tac.hold ? 0 : Math.max(0, Math.floor((moveSpeed(c) - (eco?.moved || 0)) / step));

    // flee: as far from every enemy as a Dash gets it; cornered (no square farther away), it fights on
    const hp = c.sheet.hp;
    const far = (p: Pos) => Math.min(...foeToks.map(f => gap(s, p, f)));
    const fleeTo = tac.flee && (tac.flee.pct !== undefined ? hp.cur <= (hp.max * tac.flee.pct) / 100 : hp.cur <= tac.flee.hp!)
      ? walkable(budget * 2).sort((p, q) => far(q) - far(p))[0] : undefined;
    if (fleeTo && !(far(fleeTo) > far(tok))) {
      ctx.log('act', msg('log.cornered', { name: name(c) }));
      out.cornered = true;
    } else if (fleeTo) {
      const to = fleeTo;
      const w = cut(walkTo(ctx, tok, to, again));
      if (w) return w;
      if (eco) eco.action = false;
      ctx.log('act', msg('log.flees', { name: name(c) }));
      return finish({ ...out, fled: true, at: [tok.x, tok.y] });
    }

    const attacks = weaponsOf(c);
    const multi = multiattackOf(c, attacks);
    const casts = c.sheet.spells.length > 0 || !!c.sheet.spellcasting?.innate?.length;
    // ranged: a bow first, "keep distance", or a spellcaster without a Multiattack (spells are its main thing)
    const ranged = !tac.aggressive && (tac.distance || weaponInfo(attacks[0]).reach === 0 || (casts && (tac.spells || !multi)));
    const caster = (x: Character) => x.sheet.spells.length > 0 || !!statsOf(x).castAb;
    // without other orders: one it reaches this turn, the wounded, concentrating or casting ones before the nearest
    const reachFt = reachOf(c), worth = new Map(foes.map(b => [b, foeScore(s, tok, b, budget * step, reachFt)]));
    // it goes for those it can see (shared/vision.ts); unseen ones only when it sees nobody (it heard them)
    const seen = foes.filter(b => sees(s, c, tok, b.t));
    const ranked = (seen.length ? seen : foes).slice().sort((p, q) =>
      (tac.casters ? Number(caster(q.c)) - Number(caster(p.c)) : 0) || (tac.weakest ? p.c.sheet.hp.cur - q.c.sheet.hp.cur : 0) || worth.get(p)! - worth.get(q)!);
    let target = ranked[0];
    // a closed door in the way: opened when it stands next to it, else where it heads (doorWay)
    const door = budget > 0 ? doorWay(ctx, c, tok, target.t) : false;
    if (door === true) out.door = 'opened';
    const spellFoes = (seen.length ? seen : foes).filter(b => !isOut(b.c)).map(b => b.t);

    const castNow = (p: SpellPlan) => {
      const keep = JSON.stringify({ r: c.resources, e: c.effects, k: c.conditions });
      const r = castSpell(ctx, c, tok, p.key, p.targets, { at: p.at, ...(p.slot ? { slot: p.slot } : {}) });
      if (typeof r === 'string') {
        const k = JSON.parse(keep);
        Object.assign(c, { resources: k.r, effects: k.e, conditions: k.k });
        return undefined;
      }
      if (eco) eco[p.cost] = false;
      const tag = castTag(c, p.key, p.cost, s);
      if (eco && tag) (eco.spells ??= []).push(tag); // the bonus-action spell rule (shared/hotbar.ts spellBlock)
      return { name: p.key, ...(p.slot ? { slot: p.slot } : {}), ...((r as { data?: object }).data || {}) };
    };
    // a bonus-action spell comes on top of the turn (from where it stands)
    if (casts && (!eco || eco.bonus)) {
      const b = pickSpell(ctx, c, tok, spellFoes, tac, eco, 'bonus');
      const done = b && castNow(b);
      if (done) out.bonusSpell = done;
    }

    // its attack from a square: the best one, or the whole Multiattack when that does more
    const attackPlan = (p: Pos) => {
      const one = bestAttack(ctx, attacks, p, target.t, foeToks);
      if (!one) return undefined;
      if (!multi) return { ...one, seq: [one.w] };
      const seq = [...multi.named, ...Array<Attack>(multi.n - multi.named.length).fill(one.w)];
      const value = seq.reduce((v, w) => v + (bestAttack(ctx, [w], p, target.t, foeToks)?.value || 0), 0);
      return value > one.value ? { ...one, value, seq } : { ...one, seq: [one.w] };
    };
    const canAct = !eco || eco.action;
    // every square it can walk to: what it could do there, and how good the square is
    const spellAt = new Map<string, SpellPlan | undefined>();
    // its stat block abilities (a breath weapon that is charged): rated like an area spell, allies kept out
    const abilities = canAct && actionsOf(c).some(x => !x.legendary && !x.lair && !abilityBlock(s, c, x));
    const abilityAt = new Map<string, AbilityPlan | undefined>();
    const rate = (p: Pos & { steps: number }) => {
      const atk = canAct ? attackPlan(p) : undefined;
      const wv = atk ? atk.value * HIT : 0;
      const key = `${p.x},${p.y}`; // the spell doesn't depend on the target: once per square
      if (canAct && casts && !spellAt.has(key)) spellAt.set(key, pickSpell(ctx, c, { ...tok, x: p.x, y: p.y }, spellFoes, tac, eco, 'action'));
      if (abilities && !abilityAt.has(key)) abilityAt.set(key, pickAbility(ctx, c, { ...tok, x: p.x, y: p.y }, spellFoes, 'action'));
      const sp0 = spellAt.get(key), ab = abilityAt.get(key);
      const useAb = !!ab && ab.value >= wv && ab.value >= (sp0?.value ?? 0);
      const sp = useAb ? undefined : sp0;
      const useSpell = !!sp && sp.value >= wv;
      const value = useAb ? ab!.value : useSpell ? sp!.value : wv;
      const meleeAtk = !useSpell && !useAb && !!atk?.melee;
      const adjacent = foeToks.some(f => gap(s, p, f) <= step);
      const travel = p.steps + Math.hypot(p.x - tok.x, p.y - tok.y) / 1000; // a straight line wins ties
      const score = value - travel * 0.01 + (ranged
        ? -(adjacent ? 4 : 0) - (meleeAtk ? 2 : 0) // ranged: away from enemies, shoot or cast
        : (meleeAtk ? 1 : 0) - (gap(s, p, target.t) / step) * 0.2); // melee: closer to the target
      return { p, value, score, atk: useSpell || useAb ? undefined : atk, spell: useSpell ? sp : undefined, ability: useAb ? ab : undefined };
    };
    const around = walkable(budget);
    const bestOf = () => around.map(rate).reduce((x, y) => (y.score > x.score ? y : x));
    let pick = bestOf();
    // nothing to do against the one it wanted (out of reach behind others, out of sight): the next foe it can hit
    // this turn, rather than walking up to someone and doing nothing
    if (!pick.value && canAct) for (const alt of ranked.slice(1).filter(b => !isOut(b.c))) {
      const was = target;
      target = alt;
      const p = bestOf();
      if (p.value) { pick = p; break; }
      target = was;
    }

    // grappled with nothing to hit from here: the action goes on breaking free (bactions.ts escapeGrapple)
    if (!pick.value && canAct && has(c, 'grappled') && c.grappledBy) {
      out.escape = (escapeGrapple(ctx, c) as { data?: unknown }).data;
      if (eco) eco.action = false;
      return finish(out);
    }
    // nothing to do from any square: Dash (or just walk, the action spent) toward the target; ranged
    // creatures only until their longest spell or shot reaches, never into melee
    let dashed = false;
    if (!pick.value) {
      const longest = Math.max(step, ...buildEntries(c, s).filter(e => !e.disabled && e.cost === 'action' && (e.kind === 'spell' || e.kind === 'weapon')).map(e => e.rangeFt || 0));
      const aim = typeof door === 'object' ? door : target.t;
      const want = aim !== target.t ? step : ranged ? longest : step;
      dashed = canAct && budget > 0;
      const away = (p: Pos & { steps: number }) => Math.max(0, gap(s, p, aim) - want) / step + (boxesSee(scene(s), p, aim) ? 0 : 3)
        + (ranged && foeToks.some(f => gap(s, p, f) <= step) ? 20 : 0) + p.steps * 0.01;
      const to = walkable(dashed ? budget * 2 : budget).reduce((x, y) => (away(y) < away(x) ? y : x));
      dashed &&= to.x !== tok.x || to.y !== tok.y;
      pick = { p: to, value: 0, score: 0, atk: undefined, spell: undefined, ability: undefined };
    }

    if (pick.p.x !== tok.x || pick.p.y !== tok.y) out.at = [pick.p.x, pick.p.y];
    const w = cut(walkTo(ctx, tok, pick.p, again));
    if (w) return w;
    if (dashed) {
      if (eco) eco.action = false;
      ctx.log('act', msg('log.dashesTo', { name: name(c), target: name(target.c) }));
      return finish({ ...out, dashed: true, at: [tok.x, tok.y] });
    }
    if (pick.ability) {
      if (cb?.round === 1) bark(ctx, c, 'taunt');
      const ab = pick.ability, r = useAbility(ctx, c, tok, ab.id, ab.target ? [ab.target] : [], ab.at);
      if (typeof r !== 'string') {
        if (eco) eco.action = false;
        return finish({ ...out, ability: (r as { data?: unknown } | undefined)?.data });
      }
      pick.atk = attackPlan(tok); // it couldn't: the attack from where it now stands
    }
    if (pick.spell) {
      if (cb?.round === 1) bark(ctx, c, 'taunt');
      const done = castNow(pick.spell);
      if (done) return finish({ ...out, spell: done });
      pick.atk = attackPlan(tok); // the cast failed: the attack from where it now stands
    }
    if (!pick.atk || !canAct) {
      ctx.log('act', msg(!canAct ? 'log.alreadyActed' : 'log.cantReach', { name: name(c) }));
      return finish(out);
    }
    if (cb?.round === 1) bark(ctx, c, 'taunt');
    // the attack, or each attack of a Multiattack: the next foe in reach when the target falls
    // shortcut: a held hit (a player's Shield prompt) doesn't pause the rest of a Multiattack; pause it if that matters
    const done: Record<string, unknown>[] = [];
    let tgt = target.t, seq = pick.atk.seq;
    // a grappler (its stat block or tactics say "grapple"): the first attack grabs the target when it isn't held yet
    const tcg = charOfToken(s, tgt.id);
    if ((tac.grapple || c.sheet.features.some(f => /grappl/i.test(f))) && pick.atk.melee && tcg && !isOut(tcg) && !has(c, 'grappling') && !(has(tcg, 'grappled') && tcg.grappledBy === c.id)
      && gap(s, tok, tgt) <= Math.max(adjFt(s), oaReach(c)) && sizeSq(s, tgt) <= sizeSq(s, tok) + 1) {
      const g = grapple(ctx, c, tok, [tgt]);
      if (typeof g !== 'string') {
        done.push({ name: 'Grapple', ...(g as { data: object }).data });
        seq = seq.slice(1);
      }
    }
    for (const wpn of seq) {
      const tc = charOfToken(s, tgt.id);
      if (!tc || has(tc, 'dead') || (isOut(tc) && !tac.finish)) {
        const next = foeToks.find(f => { const x = charOfToken(s, f.id); return x && !isOut(x) && bestAttack(ctx, [wpn], tok, f, foeToks); });
        if (!next) break;
        tgt = next;
      }
      if (!bestAttack(ctx, [wpn], tok, tgt, foeToks)) continue; // this one doesn't reach
      const r = weaponAttack(ctx, c, tok, wpn, tgt);
      if (typeof r === 'string') {
        if (!done.length) return r;
        break;
      }
      done.push({ name: wpn.name, ...(r as { data: object }).data });
      if (isOut(c)) break; // a reaction (Hellish Rebuke) dropped it
    }
    if (!done.length) {
      ctx.log('act', msg('log.cantReach', { name: name(c) }));
      return finish(out);
    }
    if (eco) eco.action = false;
    return finish({ ...out, attack: done[0], ...(done.length > 1 ? { attacks: done } : {}) });
  },
};
