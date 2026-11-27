// The rest of a creature's stat block in a fight (shared/monster-actions.ts reads it): recharge and daily abilities
// (a breath weapon: an area, a save, damage and a condition, resolved here), legendary actions at the end of other
// creatures' turns, Legendary Resistance on a failed save that matters, lair actions on initiative 20 (losing ties)
// when the scene is the lair, Search for hidden foes, flyers falling when knocked prone, repeat saves against the
// conditions these abilities bring, and loot piles from dead monsters when the fight ends.
// The DM (or the AI DM) uses an ability from the action bar (`use` with "mon:<id>", shared/hotbar.ts); engine-played
// monsters pick them in monsterTurn (server/rules/monster.ts) through pickAbility; legendary and lair actions of
// creatures no player holds go off by themselves.
import type { Ability, Character, GameState, Token } from '../../shared/types.ts';
import { abilityBlock, actionsOf, legendaryPoints, legendaryResistance, rechargeKey, type MonsterAction } from '../../shared/monster-actions.ts';
import { humanHolder, weaponsOf } from '../../shared/hotbar.ts';
import { avgDice, avgHit, checkBonus, weaponInfo } from '../../shared/spells.ts';
import { crNum } from '../../shared/statblock.ts';
import { msg } from '../../shared/i18n/index.ts';
import { boxesSee } from '../../shared/vision.ts';
import { charOfToken, refuse, scene, tokenOf, tokenOfChar, type Ctx, type Result } from '../table.ts';
import { bodies, checkRoll, dropConds, gap, has, hostile, inArea, isOut, monsterHooks, name, pointFt, rollEv, saveRoll, settle, stuckBy, damage, type Hit } from './core.ts';
import { hooks } from './classes.ts';
import { weaponAttack } from './combat.ts';
import { shopHandlers } from '../shop.ts';
import { remainsMarker } from '../../shared/markers.ts';

const HIT = 0.65; // as monster-spells.ts: the chance a save or attack goes the monster's way
const CONTROL = 12; // worth of a condition that takes a foe out for a while (monster-spells.ts)
const OUT = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'asleep', 'incapacitated', 'down'];

const used = (c: Character, k: string) => c.resources?.[k] || 0;
/** Engine-played: no player holds it (a battle extra, a summon's owner). */
const engineOwns = (s: GameState, c: Character) => c.kind === 'npc' && !humanHolder(s, c);

/* ------------------------------------------------------------------ resolving */

/** The creatures an area ability from `me` aimed at `at` covers (walls stop it: a clear line from its origin). */
function inside(s: GameState, c: Character, me: Token, a: MonsterAction, at: [number, number]) {
  const ar = a.area!, sc = scene(s);
  const from = ar.origin === 'point' ? { x: at[0], y: at[1], size: 1 } : me;
  return bodies(s).filter(b => b.c.id !== c.id && !has(b.c, 'dead') && inArea(s, ar.shape, ar.sizeFt, ar.origin, me, at, b.t, ar.widthFt) && boxesSee(sc, from, b.t));
}

/** Uses an ability: checks it can, spends it (recharge, a daily use, legendary actions, the lair's round) and
 *  resolves it: an attack, a search, or a save for everyone in its area (one damage roll, half on a save, Evasion
 *  through the class hooks) with its condition on those who fail. The action economy is the caller's. */
export function useAbility(ctx: Ctx, c: Character, me: Token, id: string, targets: Token[] = [], at?: [number, number]): Result {
  const s = ctx.state;
  const a = actionsOf(c).find(x => x.id === id);
  if (!a) return refuse('err.noEntry', { name: name(c), action: id });
  const why = abilityBlock(s, c, a);
  if (why) return why;
  const sc = scene(s);
  let hitList: { t: Token; c: Character }[] = [];
  let wpn: ReturnType<typeof weaponsOf>[number] | undefined;
  if (a.attack) {
    wpn = weaponsOf(c).find(w => w.name === a.attack);
    if (!wpn) return refuse('err.byHand');
    if (!targets[0]) return refuse('err.pickTarget');
  } else if (a.area) {
    const aim: [number, number] | undefined = at || (targets[0] ? [targets[0].x, targets[0].y] : undefined);
    if (!aim) return refuse('err.pickTarget');
    if (a.area.origin === 'point' && !a.lair && a.area.rangeFt && pointFt(s, me, aim) > a.area.rangeFt) return refuse('err.tooFarPoint', { ft: a.area.rangeFt });
    at = aim;
    hitList = inside(s, c, me, a, aim);
  } else if (a.one) {
    const t = targets[0], tc = t && charOfToken(s, t.id);
    if (!t || !tc) return refuse('err.pickTarget');
    if (gap(s, me, t) > a.one.rangeFt) return refuse('err.tooFarPoint', { ft: a.one.rangeFt });
    if (!boxesSee(sc, me, t)) return refuse('err.noSight', { name: name(tc) });
    hitList = [{ t, c: tc }];
  }
  // spend it (an attack that refuses below rolls the whole action back)
  const res = (c.resources ??= {});
  if (a.recharge || a.rest) res[rechargeKey(a)] = 1;
  if (a.day) res[rechargeKey(a)] = used(c, rechargeKey(a)) + 1;
  if (a.legendary) res.leg = used(c, 'leg') + a.legendary;
  if (a.lair && s.combat) {
    s.combat.lairRound = s.combat.round;
    res.lairLast = actionsOf(c).indexOf(a);
  }
  ctx.log('act', msg(a.legendary ? 'log.maLegendary' : a.lair ? 'log.maLair' : 'log.maUses', { name: name(c), what: a.name }), { who: name(c) });
  ctx.emit({ type: 'anim', token: me.id, anim: a.attack ? 'attack' : 'cast', ...(targets[0] ? { target: targets[0].id } : {}) });
  if (wpn) return weaponAttack(ctx, c, me, wpn, targets[0]);
  if (a.detect) return { data: { ability: a.name, found: search(ctx, c, me) } };
  if (a.area && at) ctx.emit({ type: 'fx', fx: fxOf(a.type), from: me.id, at });
  const rolled = a.dmg ? Math.max(0, rollEv(ctx, name(c), `${a.name} damage`, a.dmg).total) : 0;
  const hits: Hit[] = [];
  const out: Record<string, string> = {};
  for (const b of hitList) {
    const x = b.c, sv = a.save!;
    const conds = a.cond ? [a.cond] : undefined;
    const total = saveRoll(ctx, x, sv.ab, conds, sv.dc, 0, { by: c.id });
    const ok = total >= sv.dc;
    const dmg = rolled ? hooks.saveDamage({ ctx, c: x, ab: sv.ab, saved: ok, half: !!a.half, rolled, amount: ok ? (a.half ? Math.floor(rolled / 2) : 0) : rolled }) : 0;
    hits.push({ char: x.id, damage: dmg, type: a.type, cond: !ok && a.cond ? a.cond : undefined, by: c.id });
    // a lasting condition: the target saves again at the end of each of its turns (afterTurn); prone just happens
    if (!ok && a.cond && a.cond !== 'prone') (x.resources ??= {})[`msave:${a.cond}:${sv.ab}`] = sv.dc;
    out[name(x)] = ok ? 'saved' : 'failed';
    ctx.log('roll', msg('log.maSave', { what: a.name, target: name(x), sv: total, dc: sv.dc, dmg, type: a.type ? ' ' + a.type : '', _ab: `ab.${sv.ab}`, _res: ok ? 'frag.saved' : 'frag.failed', _dmg: dmg ? 'frag.saveDmg' : '' }), { who: name(c) });
  }
  if (!hitList.length) ctx.log('act', msg('log.maNobody', { what: a.name }), { who: name(c) });
  settle(ctx, `${name(c)}: ${a.name}`, hits);
  return { data: { ability: a.name, ...(rolled ? { damage: rolled } : {}), saves: out } };
}

/** A spell effect that looks like the ability on the map (the client draws spell fx by name). */
const fxOf = (type?: string) =>
  ({ fire: 'burning hands', cold: 'cone of cold', lightning: 'lightning bolt', poison: 'poison spray', acid: 'acid splash', necrotic: 'chill touch', thunder: 'thunderwave', radiant: 'sacred flame' })[type || ''] || 'thunderwave';

/* ------------------------------------------------------------------ choosing */

export interface AbilityPlan { id: string; value: number; at?: [number, number]; target?: Token }

/** The best ability to use from square `me` (or undefined): areas rated by the foes inside (damage capped by
 *  their HP, a condition on a foe not already out of the fight) minus allies caught in it (friendly fire counts
 *  one and a half times), single targets by the best one in range. `kind`: its action abilities, its legendary
 *  options with at most `points` cost, or its lair actions. */
export function pickAbility(ctx: Ctx, c: Character, me: Token, foes: Token[], kind: 'action' | 'legendary' | 'lair', points = 3, skip?: string): AbilityPlan | undefined {
  const s = ctx.state, sc = scene(s);
  const list = actionsOf(c).filter(a => a.id !== skip && (kind === 'legendary' ? a.legendary && a.legendary <= points : kind === 'lair' ? a.lair : !a.legendary && !a.lair) && !abilityBlock(s, c, a));
  if (!list.length) return;
  const foeIds = new Set(foes.map(t => t.charId));
  const hpOf = (x: Character) => x.sheet.hp.cur + x.sheet.hp.temp;
  const worth = (x: Character, d: number) => (d >= hpOf(x) ? hpOf(x) + 4 : d);
  const immune = (x: Character, k: string) => !!(x.libraryId && s.library[x.libraryId]?.condImmune?.includes(k));
  const condWorth = (a: MonsterAction, x: Character) => (!a.cond || OUT.some(k => has(x, k)) || has(x, a.cond) || immune(x, a.cond) ? 0 : a.cond === 'prone' ? 3 : CONTROL);
  const each = (a: MonsterAction, x: Character) => {
    const d = a.dmg ? avgDice(a.dmg) : 0;
    return worth(x, d) * (a.half ? 0.8 : HIT) + condWorth(a, x) * HIT;
  };
  let best: AbilityPlan | undefined;
  const offer = (p: AbilityPlan, a: MonsterAction) => {
    p.value -= a.day ? 2 : 0; // a daily use is scarcer than a recharge
    if (kind === 'legendary') p.value /= a.legendary || 1; // worth per legendary action spent
    if (p.value > 0 && (!best || p.value > best.value)) best = p;
  };
  for (const a of list) {
    if (a.attack) {
      const w = weaponsOf(c).find(x => x.name === a.attack);
      if (!w) continue;
      const wi = weaponInfo(w);
      const t = foes.find(f => { const d = gap(s, me, f); return (d <= wi.reach || (!!wi.range && d <= wi.range[1])) && boxesSee(sc, me, f); });
      if (t) offer({ id: a.id, value: avgHit(w.damage) * HIT, target: t }, a);
      continue;
    }
    if (a.detect) {
      if (bodies(s).some(b => hostile(c, b.c) && has(b.c, 'hidden') && !isOut(b.c))) offer({ id: a.id, value: 1 }, a);
      continue;
    }
    if (a.one) {
      const t = foes.filter(f => gap(s, me, f) <= a.one!.rangeFt && boxesSee(sc, me, f)).map(f => ({ f, v: each(a, s.characters[f.charId!]) })).sort((p, q) => q.v - p.v)[0];
      if (t) offer({ id: a.id, value: t.v, target: t.f }, a);
      continue;
    }
    if (!a.area) continue;
    const ar = a.area;
    const self = ar.origin === 'self' && ar.shape === 'circle';
    const points: [number, number][] = self ? [[me.x, me.y]] : foes
      .filter(t => (ar.origin === 'point' ? a.lair || !ar.rangeFt || pointFt(s, me, [t.x, t.y]) <= ar.rangeFt : gap(s, me, t) <= ar.sizeFt))
      .map(t => [t.x, t.y]);
    for (const at of points) {
      let value = 0, foeIn = false;
      for (const b of inside(s, c, me, a, at)) {
        if (foeIds.has(b.c.id) && !isOut(b.c)) (value += each(a, b.c)), (foeIn = true);
        else if (!hostile(c, b.c) && !isOut(b.c)) value -= each(a, b.c) * 1.5;
      }
      if (foeIn) offer({ id: a.id, value, at }, a);
    }
  }
  return best;
}

/* ------------------------------------------------------------------ the fight's rhythm */

const fightFoes = (s: GameState, c: Character) =>
  bodies(s).filter(b => hostile(c, b.c) && !isOut(b.c) && !has(b.c, 'hidden') && !has(b.c, 'banished') && !has(b.c, 'sphered')).map(b => b.t);

/** The start of a creature's own turn: its legendary actions come back, spent recharge abilities roll a d6. */
export function turnStart(ctx: Ctx, c: Character) {
  const res = c.resources;
  if (!res) return;
  delete res.leg;
  for (const a of actionsOf(c)) {
    if (!a.recharge || !res[rechargeKey(a)]) continue;
    const d = ctx.rng(6);
    const back = d >= a.recharge;
    if (back) delete res[rechargeKey(a)];
    ctx.log('roll', msg(back ? 'log.maRecharged' : 'log.maRecharging', { name: name(c), what: a.name, d }), { secret: true });
  }
}

/** The end of creature `ended`'s turn: it saves again against conditions from abilities, then each engine-played
 *  legendary creature (not the one whose turn it was) may take one legendary action. */
export function afterTurn(ctx: Ctx, ended: Character) {
  const s = ctx.state;
  for (const k of Object.keys(ended.resources || {})) {
    if (!k.startsWith('msave:') || has(ended, 'dead')) continue;
    const [, cond, ab] = k.split(':'), dc = ended.resources![k];
    if (!has(ended, cond)) { delete ended.resources![k]; continue; }
    const sv = saveRoll(ctx, ended, ab as Ability, [cond], dc);
    const ok = sv >= dc;
    ctx.log('roll', msg('log.maRepeat', { name: name(ended), sv, dc, _ab: `ab.${ab}`, _cond: `cond.${cond}`, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(ended) });
    if (ok) {
      dropConds(ended, x => x === cond);
      delete ended.resources![k];
    }
  }
  const cb = s.combat;
  for (const o of cb?.order || []) {
    if (Object.values(s.characters).some(x => x.ask)) return; // a player is deciding on a reaction
    const t = tokenOf(s, o.tokenId), c = t && charOfToken(s, t.id);
    if (!t || !c || c.id === ended.id || isOut(c) || stuckBy(c) || !engineOwns(s, c)) continue;
    const left = legendaryPoints(c.sheet) - used(c, 'leg');
    if (left <= 0) continue;
    const p = pickAbility(ctx, c, t, fightFoes(s, c), 'legendary', left);
    if (p) useAbility(ctx, c, t, p.id, p.target ? [p.target] : [], p.at);
  }
}

/** Lair actions: on initiative 20 (losing ties), once a round, when the fight's scene is the lair (Scene.lair):
 *  call it when the turn moves to someone below 20. The first creature in the fight with lair actions (engine-played)
 *  uses one it didn't use last round; when the engine can't resolve any of them, the DM gets their text. */
export function lairTurn(ctx: Ctx) {
  const s = ctx.state, cb = s.combat;
  if (!cb || !scene(s)?.lair || cb.lairRound === cb.round || (cb.order[cb.turn]?.init ?? 0) >= 20) return;
  const owner = cb.order.map(o => charOfToken(s, o.tokenId)).find(c => !!c && !isOut(c) && actionsOf(c).some(a => a.lair));
  if (!owner) return;
  cb.lairRound = cb.round;
  const t = tokenOfChar(s, owner.id)!;
  const list = actionsOf(owner).filter(a => a.lair);
  const last = actionsOf(owner)[owner.resources?.lairLast ?? -1]?.id; // not the same one two rounds running
  if (engineOwns(s, owner)) {
    const p = pickAbility(ctx, owner, t, fightFoes(s, owner), 'lair', 3, last);
    if (p && typeof useAbility(ctx, owner, t, p.id, p.target ? [p.target] : [], p.at) !== 'string') return;
  }
  ctx.log('sys', msg('log.maLairByHand', { name: name(owner), list: list.map(a => `${a.name}: ${a.text}`).join(' | ') }), { secret: true });
}

/* ------------------------------------------------------------------ search */

/** Search (an action): a Perception check against the Stealth of each hostile creature hiding where it could see
 *  them (their Hide roll, else 10 + Stealth); those it beats are found (no longer hidden). Returns their names. */
export function search(ctx: Ctx, c: Character, me: Token): string[] {
  const s = ctx.state, sc = scene(s);
  const total = checkRoll(ctx, c, 'perception', 'Perception (Search)').total;
  const found: string[] = [];
  for (const b of bodies(s)) {
    if (!hostile(c, b.c) || !has(b.c, 'hidden') || isOut(b.c) || !boxesSee(sc, me, b.t)) continue;
    const dc = b.c.resources?.stealth ?? 10 + checkBonus(b.c.sheet, 'stealth');
    if (total < dc) continue;
    dropConds(b.c, x => x === 'hidden');
    found.push(name(b.c));
  }
  ctx.log('roll', msg(found.length ? 'log.searchFound' : 'log.searchNone', { total, names: found.join(', ') }), { who: name(c) });
  return found;
}

/* ------------------------------------------------------------------ the fight's end, loot */

/** Coins a monster with no listed gear carries: a small roll by CR (gp; under CR 1 in silver). Beasts, oozes,
 *  plants and swarms carry none. */
export function coinRoll(ctx: Ctx, c: Character): number {
  const tpl = c.libraryId ? ctx.state.library[c.libraryId] : undefined;
  if (/beast|ooze|plant|swarm/i.test(tpl?.type || '')) return 0;
  const cr = crNum(tpl?.cr ?? String(c.sheet.level));
  const d = ctx.rng(6) + ctx.rng(6);
  return cr < 1 ? d / 10 : d * (cr <= 4 ? 1 : cr <= 10 ? 10 : cr <= 16 ? 50 : 100);
}

/** The fight is over: conditions from abilities end, and each dead monster (not the party's, not a summon) with
 *  gear or gold on its sheet leaves a loot pile where it fell (Settings.autoLoot, default on); one that lists
 *  nothing leaves a few coins (Settings.lootCoins, default on). Its sheet is emptied so nothing comes twice. */
export function fightOver(ctx: Ctx) {
  const s = ctx.state;
  for (const c of Object.values(s.characters)) {
    for (const k of Object.keys(c.resources || {})) {
      if (!k.startsWith('msave:')) continue;
      const cond = k.split(':')[1];
      dropConds(c, x => x === cond);
      delete c.resources![k];
    }
  }
  if (s.settings.autoLoot === false) return;
  for (const b of bodies(s)) {
    const c = b.c;
    if (c.kind !== 'npc' || !has(c, 'dead') || c.side === 'party' || c.owner || c.resources?.looted) continue;
    const items = c.sheet.inventory.slice();
    let gold = c.sheet.gold;
    if (!items.length && !gold && s.settings.lootCoins !== false) gold = coinRoll(ctx, c);
    (c.resources ??= {}).looted = 1;
    if (!items.length && !gold) continue;
    // the pile shows what is left of the creature: bones and gear for people, a beast's remains otherwise
    const r = shopHandlers.lootPile(ctx, { x: b.t.x, y: b.t.y, name: name(c), items, gold, pic: remainsMarker(c.libraryId ? s.library[c.libraryId]?.type : undefined) });
    if (typeof r === 'string') continue;
    c.sheet.inventory = [];
    c.sheet.gold = 0;
  }
}

/* ------------------------------------------------------------------ hooks */

/** Legendary Resistance: an engine-played creature with uses left turns a failed save into a success when it
 *  matters: the failure brings a condition it isn't immune to (Hold Monster, Banishment, a breath that paralyzes). */
monsterHooks.resist = (ctx, c, _ab, against) => {
  if (!engineOwns(ctx.state, c) || isOut(c)) return false;
  const max = legendaryResistance(c.sheet);
  if (!max || used(c, 'lres') >= max) return false;
  // shortcut: a save against damage only is never worth a use (half damage on a big spell might be); weigh damage if bosses melt
  const tpl = c.libraryId ? ctx.state.library[c.libraryId] : undefined;
  if (!(against || []).some(k => k !== 'concentration' && !tpl?.condImmune?.includes(k))) return false;
  (c.resources ??= {}).lres = used(c, 'lres') + 1;
  ctx.log('act', msg('log.legResist', { name: name(c), left: max - used(c, 'lres') }));
  return true;
};

/** A flyer (fly speed, no hover) knocked prone in a fight falls. shortcut: Verge has no heights, so it falls 10 ft
 *  (1d6 bludgeoning); track altitude if fights in the air need it. */
monsterHooks.prone = (ctx, c) => {
  const sp = c.sheet.speeds;
  if (!sp?.fly || sp.hover || !ctx.state.combat || isOut(c)) return;
  ctx.log('act', msg('log.falls', { name: name(c) }));
  const n = rollEv(ctx, name(c), 'Falling', '1d6').total;
  damage(ctx, c, n, { type: 'bludgeoning' });
};
