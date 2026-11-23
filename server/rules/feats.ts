// Feat behaviour (data: shared/feats.ts). One more hook module next to the class modules: server/rules/classes.ts
// runs these hooks for every creature after the classes', and `feature()` in combat.ts sends the feats' bar
// entries (FEAT_ACTIONS, `feat:feat-*`) to `use` here. Every hook checks hasFeat first.
//
// Reactions (Defensive Duelist, Second Chance, Mage Slayer, Sentinel's strike) work like the classes': an online
// player is asked (offerReaction -> Character.ask, a yes runs `use` here), NPCs and AI-run PCs decide in the hook.
// Defensive Duelist and Second Chance ask after the hit like Parry (a yes gives the damage back when the attack
// misses after all); Bountiful Luck is taken by itself (a reroll of a 1 can't wait for an answer).
//
// shortcut: what isn't here is narrated from the feat's text (the sheet tooltip says which feats are
// automated). Bountiful Luck covers attack rolls and saves with a known DC, not ability checks; Mage Slayer's
// save advantage covers the cast's own saves, not later repeat saves. Add them when a table misses one.
import type { Feature } from '../../shared/classes/index.ts';
import { defOf, findItem } from '../../shared/items.ts';
import { equipOf } from '../../shared/equip.ts';
import { featPick, hasFeat } from '../../shared/feats.ts';
import { turnInfo, weaponsOf } from '../../shared/hotbar.ts';
import { msg } from '../../shared/i18n/index.ts';
import { mod, splitDmg, statsOf, weaponInfo } from '../../shared/spells.ts';
import type { Attack, Character, Id, Token } from '../../shared/types.ts';
import { sees } from '../../shared/vision.ts';
import { charOfToken, refuse, tokenOfChar, type Ctx, type Result } from '../table.ts';
import type { AttackInfo, AttackedInfo, CastInfo, CastingInfo, DamageInfo, HitInfo, RolledInfo, RollInfo, SavedInfo, UseOpts } from './classes.ts';
import { offerReaction, spendUse } from './classes.ts';
import { common, isRefusal, liveTarget, weaponAttack } from './combat.ts';
import { addCond, bodies, coverAc, dropConds, ftPer, gap, has, heal, hostile, isOut, name, rollEv, stamp } from './core.ts';

const res = (c: Character) => (c.resources ??= {});
const POLEARM = /glaive|halberd|quarterstaff|\bspear\b/i;
const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified'];
/** A player at the table answers their own reactions; everyone else (AI, NPCs) decides at once. */
const asks = (ctx: Ctx, c: Character) => c.kind === 'pc' && !!c.player && !!ctx.state.players[c.player]?.online;
const canReact = (ctx: Ctx, c: Character) => !isOut(c) && !INCAP.some(x => has(c, x)) && !c.ask && ctx.state.combat?.economy[c.id]?.reaction !== false;
const spendReaction = (ctx: Ctx, c: Character) => {
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) eco.reaction = false;
};
/** The melee weapon that reaches `ft` and hits hardest by its die (a real one before the unarmed strike). */
const meleeFor = (c: Character, ft: number) => {
  const ws = weaponsOf(c).filter(w => weaponInfo(w).reach > 0 && weaponInfo(w).reach >= ft);
  return ws.sort((a, b) => Number(/unarmed/i.test(a.name)) - Number(/unarmed/i.test(b.name)) || weaponDie(splitDmg(b.damage).expr) - weaponDie(splitDmg(a.damage).expr))[0];
};
/** A reaction attack: the reaction is spent; kept when the swing can't happen after all (no sight). */
function reactStrike(ctx: Ctx, c: Character, me: Token, t: Token, logKey: string) {
  const tc = charOfToken(ctx.state, t.id);
  const w = tc && meleeFor(c, gap(ctx.state, me, t));
  if (!tc || !w) return refuse('err.featNoMelee', { name: tc ? name(tc) : '?' });
  spendReaction(ctx, c);
  ctx.log('act', msg(logKey, { name: name(c), target: name(tc) }), { who: name(c) });
  const r = weaponAttack(ctx, c, me, w, t);
  const eco = ctx.state.combat?.economy[c.id];
  if (isRefusal(r) && eco) eco.reaction = true;
  return r;
}
/** Offers a reaction attack against `by` to a player (marked for the bar entry), or makes it for anyone else. */
function strikeBack(ctx: Ctx, c: Character, me: Token, by: Character, featureId: string, logKey: string) {
  const them = tokenOfChar(ctx.state, by.id);
  if (!them || !meleeFor(c, gap(ctx.state, me, them))) return;
  if (asks(ctx, c)) {
    res(c)[`_react:${featureId}:${by.id}`] = stamp(ctx.state);
    offerReaction(ctx, c, featureId, by);
    return;
  }
  reactStrike(ctx, c, me, them, logKey);
}
/** The creature casting a spell in this action, from `casting` to `cast` (Mage Slayer). */
const casters = new WeakMap<Ctx, Id>();
/** A creature a Mage Slayer just hit (its concentration save in this action has disadvantage). */
const slain = new WeakMap<Ctx, Id>();
const heavyWeapon = (a: { name: string }) => !!findItem(a.name)?.def.props?.includes('heavy');
const heavyArmor = (c: Character) => {
  const body = equipOf(c.sheet).body;
  return !!body && defOf(body)?.armor === 'heavy';
};
const weaponDie = (expr: string) => Number(/d(\d+)/.exec(expr)?.[1] || 0);
const powerOn = (x: AttackInfo) => has(x.att, 'power') && !x.a.spell && ((x.a.melee && heavyWeapon(x.a) && hasFeat(x.att, 'great-weapon-master')) || (!x.a.melee && hasFeat(x.att, 'sharpshooter')));
/** Spends a ready luck point (Lucky): advantage on this roll. */
function luck(c: Character, adv: (d: 1 | -1, why: string) => void) {
  if (!has(c, 'lucky')) return;
  dropConds(c, x => x === 'lucky');
  adv(1, 'lucky');
}

/* ------------------------------------------------------------------ hooks */

export function attack(x: AttackInfo) {
  const s = x.ctx.state, att = x.att, st = stamp(s);
  luck(att, x.adv);
  if (powerOn(x)) x.bonus += '-5';
  if (!x.a.spell && !x.a.melee) {
    if (x.a.longRange && hasFeat(att, 'sharpshooter')) x.adv(1, 'sharpshooter'); // cancels the long-range disadvantage
    const pressed = bodies(s).some(b => b.c.id !== att.id && hostile(att, b.c) && !isOut(b.c) && gap(s, x.atok, b.t) <= ftPer(s));
    if (pressed && hasFeat(att, 'crossbow-expert')) x.adv(1, 'crossbow-expert'); // cancels "enemy next to you"
  }
  // Alert: a creature it can't see gets no advantage for being unseen
  if (hasFeat(x.tgt, 'alert') && !x.helpless && (!sees(s, x.tgt, x.ttok, x.atok) || has(att, 'hidden') || has(att, 'invisible'))) x.adv(-1, 'alert');
  if (!x.a.spell && !x.opportunity) {
    res(att)._featAtk = st; // Shield Master: attacked this turn
    if (POLEARM.test(x.a.name)) res(att)._pole = st;
    if (x.a.melee && hasFeat(att, 'mobile')) res(att)[`mob:${x.tgt.id}`] = st;
  }
}

export function rolled(x: RolledInfo) {
  // Sharpshooter (weapons) and Spell Sniper (spells) ignore half and three-quarters cover
  const ignores = x.a.spell ? hasFeat(x.att, 'spell-sniper') : !x.a.melee && hasFeat(x.att, 'sharpshooter');
  if (ignores) x.ac -= coverAc(x.ctx.state, x.att, x.atok, x.tgt, x.ttok);
  const { ctx, att, tgt } = x;
  // Bountiful Luck: a friend's natural 1 is rolled again
  if (x.nat === 1 && luckFor(ctx, att, x.atok)) {
    x.nat = rollEv(ctx, name(att), 'Bountiful Luck', '1d20').total;
    x.total += x.nat - 1;
  }
  const hits = () => x.nat !== 1 && (x.nat >= x.critOn || x.total >= x.ac);
  if (!hits() || att.id === tgt.id || asks(ctx, tgt) || !canReact(ctx, tgt)) return; // players are asked after the hit (attacked)
  // Defensive Duelist (NPC / AI): when the proficiency bonus on AC turns the melee hit into a miss
  const prof = statsOf(tgt).prof;
  if (duelist(tgt, x) && x.nat < x.critOn && x.total < x.ac + prof) {
    spendReaction(ctx, tgt);
    x.ac += prof;
    ctx.log('act', msg('log.featDuelist', { name: name(tgt), ac: x.ac }), { who: name(tgt) });
    return;
  }
  // Second Chance (NPC / AI): the attacker rolls the d20 again
  if (secondChance(tgt)) {
    spendReaction(ctx, tgt);
    res(tgt)['feat-second-chance'] = 1;
    const n = rollEv(ctx, name(att), 'Second Chance', '1d20').total;
    x.total += n - x.nat;
    x.nat = n;
    ctx.log('roll', msg('log.featSecondChance', { target: name(att), total: x.total, ac: x.ac, _res: hits() ? 'frag.hit' : 'frag.miss' }), { who: name(tgt) });
  }
}

/** Defensive Duelist: a melee weapon attack on a creature holding a finesse weapon. shortcut: proficiency assumed */
const duelist = (c: Character, x: { a: AttackInfo['a'] }) => hasFeat(c, 'defensive-duelist') && x.a.melee && !x.a.spell && weaponsOf(c).some(w => weaponInfo(w).finesse && weaponInfo(w).reach > 0);
/** Second Chance: once per fight (rolling initiative) or rest. */
const secondChance = (c: Character) => hasFeat(c, 'second-chance') && !c.resources?.['feat-second-chance'];
/** Bountiful Luck: a halfling within 30 ft that sees `c` (a friend, not c itself) with its reaction left; spends it. */
function luckFor(ctx: Ctx, c: Character, ctok: Token) {
  const s = ctx.state;
  const b = bodies(s).find(b => b.c.id !== c.id && b.c.side === c.side && hasFeat(b.c, 'bountiful-luck') && canReact(ctx, b.c) && gap(s, b.t, ctok) <= 30 && sees(s, b.c, b.t, ctok));
  if (!b) return;
  spendReaction(ctx, b.c);
  ctx.log('act', msg('log.featBountiful', { name: name(b.c), target: name(c) }), { who: name(b.c) });
  return b.c;
}

export function hit(x: HitInfo) {
  const att = x.att, st = stamp(x.ctx.state);
  if (powerOn(x)) x.extra('+10', 'power');
  if (x.a.spell) return;
  const die = weaponDie(x.a.dmg);
  if (x.a.melee && die && hasFeat(att, 'savage-attacker') && res(att)._savage !== st) {
    // shortcut: rerolls dice showing half the die or less once, close to "roll twice, take either"
    res(att)._savage = st;
    x.reroll = Math.max(x.reroll, Math.floor(die / 2));
  }
  if (x.crit && die && /pierc/.test(x.a.type) && hasFeat(att, 'piercer')) x.extra(`+1d${die}`, 'piercer');
  if (die && hasFeat(att, 'orcish-fury') && !res(att)['feat-orcish-fury']) {
    res(att)['feat-orcish-fury'] = 1; // once per short rest: spent on the first hit
    x.extra(`+1d${die}`, 'orcish-fury');
  }
}

export function attacked(x: AttackedInfo) {
  const { ctx, att, tgt, out } = x, s = ctx.state, st = stamp(s);
  if (x.opportunity && x.hit && hasFeat(att, 'sentinel') && !isOut(tgt)) {
    addCond(tgt, 'stopped', ctx);
    ctx.log('act', msg('log.sentinel', { name: name(tgt) }));
  }
  if (x.hit && !x.a.spell && hasFeat(att, 'mage-slayer')) slain.set(ctx, tgt.id); // its concentration save (roll)
  // Great Weapon Master: a melee weapon crit or kill on your own turn opens the bonus attack.
  // shortcut: a kill is judged by the damage before resistances
  if (x.hit && !out.held && x.a.melee && !x.a.spell && s.combat && turnInfo(s).charId === att.id && hasFeat(att, 'great-weapon-master') && (x.crit || out.damage >= tgt.sheet.hp.cur + tgt.sheet.hp.temp)) {
    res(att)._gwmBonus = st;
    ctx.log('act', msg('log.featGwm', { name: name(att) }), { who: name(att) });
  }
  // Defensive Duelist / Second Chance for a player: asked after the hit, a yes gives the damage back on a miss (use)
  if (x.hit && !out.held && out.damage > 0 && att.id !== tgt.id && asks(ctx, tgt) && canReact(ctx, tgt)) {
    const id = duelist(tgt, x) && !x.crit && x.total < x.ac + statsOf(tgt).prof ? 'feat-duelist' : secondChance(tgt) ? 'feat-second-chance' : '';
    if (id) {
      for (const k of Object.keys(res(tgt))) if (k.startsWith('_back:')) delete res(tgt)[k];
      Object.assign(res(tgt), { [`_back:${att.id}`]: out.damage, _backAt: st, _backAc: x.ac, _backMod: x.total - x.nat });
      offerReaction(ctx, tgt, id, att);
    }
  }
  // Sentinel: a creature next to you attacked someone else (who hasn't the feat): a melee attack back
  if (!s.combat || isOut(att)) return;
  for (const b of bodies(s)) {
    if (b.c.id === att.id || b.c.id === tgt.id || !hasFeat(b.c, 'sentinel') || hasFeat(tgt, 'sentinel') || !hostile(b.c, att) || !canReact(ctx, b.c) || gap(s, b.t, x.atok) > ftPer(s)) continue;
    strikeBack(ctx, b.c, b.t, att, 'feat-sentinel', 'log.featSentinel');
    if (isOut(att)) return;
  }
}

/** Elemental Adept: while a spell of the picked element is cast, its damage dice treat a 1 as a 2.
 *  shortcut: every die of the spell's damage size during the cast (like Empowered Spell in sorcerer.ts) */
const adepts = new WeakMap<Ctx, () => void>();
export function casting(x: CastingInfo) {
  const { ctx, c, sp } = x;
  casters.set(ctx, c.id); // Mage Slayer: who is casting (roll, cast)
  if (!sp.dmg || !sp.type || sp.kind === 'heal' || !featPick(c, 'elemental-adept', 'element').includes(sp.type)) return;
  const faces = weaponDie(sp.dmg), base = ctx.rng;
  let on = true;
  ctx.rng = sides => {
    const v = base(sides);
    return on && sides === faces && v === 1 ? 2 : v;
  };
  adepts.set(ctx, () => void (on = false)); // off after the cast (another hook may have put its own rng back already)
}

/** Mage Slayer: a creature next to you cast a spell: a melee attack against it (after the spell). */
export function cast(x: CastInfo) {
  const { ctx, c } = x, s = ctx.state;
  casters.delete(ctx);
  adepts.get(ctx)?.();
  adepts.delete(ctx);
  const me = tokenOfChar(s, c.id);
  if (!s.combat || !me || isOut(c)) return;
  for (const b of bodies(s)) {
    if (b.c.id === c.id || !hasFeat(b.c, 'mage-slayer') || !hostile(b.c, c) || !canReact(ctx, b.c) || gap(s, b.t, me) > ftPer(s)) continue;
    strikeBack(ctx, b.c, b.t, c, 'feat-mage-slayer', 'log.featMageSlayer');
    if (isOut(c)) return;
  }
}

export function roll(x: RollInfo) {
  if (x.kind === 'init') {
    if (hasFeat(x.c, 'alert')) x.bonus += '+5';
    if (x.c.resources) delete x.c.resources['feat-second-chance']; // Second Chance: back when initiative is rolled
    return;
  }
  luck(x.c, x.adv);
  if (x.kind !== 'save') return;
  const ctx = x.ctx;
  if (x.against?.includes('concentration') && hasFeat(x.c, 'war-caster')) x.adv(1, 'war-caster');
  if (x.against?.includes('poisoned') && hasFeat(x.c, 'infernal-constitution')) x.adv(1, 'infernal-constitution');
  // Mage Slayer: the concentration save after its hit has disadvantage; saves against a spell cast within 5 ft advantage
  if (x.against?.includes('concentration') && slain.get(ctx) === x.c.id) {
    slain.delete(ctx);
    x.adv(-1, 'mage-slayer');
  }
  const by = casters.get(ctx), me = tokenOfChar(ctx.state, x.c.id), them = by && by !== x.c.id ? tokenOfChar(ctx.state, by) : undefined;
  if (them && me && hasFeat(x.c, 'mage-slayer') && gap(ctx.state, me, them) <= ftPer(ctx.state)) x.adv(1, 'mage-slayer');
}

/** Bountiful Luck: a failed save (known DC) on a natural 1 is rolled again. */
export function saved(x: SavedInfo) {
  const me = tokenOfChar(x.ctx.state, x.c.id);
  if (x.nat() !== 1 || !me || !luckFor(x.ctx, x.c, me)) return x.total;
  return x.again();
}

export function damaged(x: DamageInfo): number {
  if (x.amount > 0 && x.type && /bludg|pierc|slash/.test(x.type) && hasFeat(x.c, 'heavy-armor-master') && heavyArmor(x.c)) {
    // shortcut: every weapon counts as nonmagical
    x.ctx.log('act', msg('log.heavyArmor', { name: name(x.c) }));
    return Math.max(0, x.amount - 3);
  }
  return x.amount;
}

export function turnEnd(_ctx: Ctx, c: Character) {
  dropConds(c, x => x === 'stopped');
}

export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  const r = c.resources;
  if (!r) return;
  for (const k of ['feat-inspire', 'feat-orcish-fury', 'feat-second-chance', '_healed']) delete r[k]; // once per short or long rest
  for (const k of Object.keys(r)) if (/^(mob:|_react:|_back|_gwmBonus)/.test(k)) delete r[k];
  void ctx, kind;
}

/** Elemental Adept: the attacker's damage of its element ignores resistance (core.ts damage). */
export const adeptIgnores = (by: Character | undefined, type?: string) => !!type && hasFeat(by, 'elemental-adept') && featPick(by, 'elemental-adept', 'element').includes(type);
/** Mobile: the mover attacked this foe in melee this turn, so it gets no opportunity attack (opportunity.ts). */
export const mobileSafe = (ctx: Ctx, mover: Character, foe: Character) => hasFeat(mover, 'mobile') && mover.resources?.[`mob:${foe.id}`] === stamp(ctx.state);
/** Sentinel: opportunity attacks even when the mover Disengaged. */
export const sentinelIgnoresDisengage = (foe: Character) => hasFeat(foe, 'sentinel');
/** Polearm Master: the reach of a held glaive, halberd, pike, quarterstaff or spear, which creatures entering it
 *  provoke an opportunity attack from (opportunity.ts); 0 without the feat. */
export const polearmReach = (c: Character) =>
  hasFeat(c, 'polearm-master') ? Math.max(0, ...weaponsOf(c).filter(w => /glaive|halberd|pike|quarterstaff|\bspear\b/i.test(w.name)).map(w => weaponInfo(w).reach)) : 0;

/* ------------------------------------------------------------------ bar entries */

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts): Result {
  const who = name(c), st = stamp(ctx.state);
  void opts;
  switch (f.id) {
    case 'feat-gwm':
    case 'feat-sharpshooter': {
      const on = !has(c, 'power');
      if (on) addCond(c, 'power');
      else dropConds(c, x => x === 'power');
      ctx.log('act', msg(on ? 'log.featOn' : 'log.featOff', { name: who, _feat: `hb.${f.id}` }), { who });
      return { data: { power: on } };
    }
    case 'feat-lucky': {
      if (has(c, 'lucky')) {
        dropConds(c, x => x === 'lucky');
        res(c)['feat-lucky'] = Math.max(0, (res(c)['feat-lucky'] || 0) - 1);
        ctx.log('act', msg('log.luckyOff', { name: who }), { who });
        return { data: { lucky: false } };
      }
      addCond(c, 'lucky');
      spendUse(c, f);
      ctx.log('act', msg('log.luckyReady', { name: who }), { who });
      return { data: { lucky: true } };
    }
    case 'feat-polearm': {
      const w = weaponsOf(c).find(a => POLEARM.test(a.name));
      if (!w) return refuse('err.featNotPolearm');
      if (res(c)._pole !== st) return refuse('err.featNeedsAttack', { what: w.name });
      const t = liveTarget(ctx, targets);
      if (isRefusal(t)) return t;
      const { expr } = splitDmg(w.damage);
      const butt: Attack = { name: w.name, bonus: w.bonus, damage: `${expr.replace(/^\d*d\d+/, '1d4')} bludgeoning` };
      return weaponAttack(ctx, c, me, butt, t.t);
    }
    case 'feat-shield-shove': {
      if (!c.sheet.inventory.some(i => /\bshield\b/i.test(i))) return refuse('err.featNoShield');
      if (res(c)._featAtk !== st) return refuse('err.featNeedsAttack', { what: '-' });
      return common(ctx, c, me, 'shove', targets);
    }
    case 'feat-healer': {
      if (!c.sheet.inventory.some(i => /healer'?s?\s*kit/i.test(i))) return refuse('err.featNoKit');
      const t = targets[0];
      const tc = t?.charId ? ctx.state.characters[t.charId] : undefined;
      if (!tc || has(tc, 'dead')) return refuse('err.pickTarget');
      if (tc.sheet.hp.cur <= 0) {
        heal(ctx, tc, 1, "Healer's kit");
        delete tc.deathSaves;
        ctx.log('act', msg('log.healerUp', { name: who, target: name(tc) }), { who });
        return { data: { target: name(tc), hp: 1 } };
      }
      if (tc.resources?._healed) return refuse('err.featHealed', { name: name(tc) });
      const d = ctx.rng(6);
      const n = d + 4 + statsOf(tc).level;
      ctx.emit({ type: 'roll', who, label: "Healer's kit", expr: `1d6+${4 + statsOf(tc).level}`, dice: [d], total: n });
      res(tc)._healed = 1;
      heal(ctx, tc, n, "Healer's kit");
      return { data: { target: name(tc), healed: n } };
    }
    case 'feat-inspire': {
      if (ctx.state.combat) return refuse('err.featInFight');
      const n = Math.max(0, statsOf(c).level + mod(c.sheet.abilities.cha));
      const allies = bodies(ctx.state).filter(b => b.c.id !== c.id && b.c.side === c.side && !isOut(b.c) && gap(ctx.state, me, b.t) <= 30).slice(0, 5).map(b => b.c);
      const all = [c, ...allies];
      for (const x of all) x.sheet.hp.temp = Math.max(x.sheet.hp.temp, n);
      spendUse(c, f);
      ctx.log('act', msg('log.inspire', { name: who, targets: all.map(name).join(', '), n }), { who });
      return { data: { temp: n, targets: all.map(name) } };
    }
    case 'feat-gwm-strike': {
      if (res(c)._gwmBonus !== st) return refuse('err.featGwm');
      const t = liveTarget(ctx, targets);
      if (isRefusal(t)) return t;
      const w = meleeFor(c, gap(ctx.state, me, t.t));
      if (!w) return refuse('err.featNoMelee', { name: name(t.c) });
      delete res(c)._gwmBonus;
      return weaponAttack(ctx, c, me, w, t.t);
    }
    case 'feat-mage-slayer':
    case 'feat-sentinel': {
      // the creature that cast / attacked this turn (marked when the reaction was offered)
      const t = targets[0], tc = t && charOfToken(ctx.state, t.id);
      if (!t || !tc || res(c)[`_react:${f.id}:${tc.id}`] !== st || isOut(tc)) return refuse('err.featNoTrigger');
      delete res(c)[`_react:${f.id}:${tc.id}`];
      return reactStrike(ctx, c, me, t, f.id === 'feat-sentinel' ? 'log.featSentinel' : 'log.featMageSlayer');
    }
    case 'feat-duelist':
    case 'feat-second-chance': {
      // asked after the hit (attacked): `_back:<attacker>` = the damage taken, given back when it misses after all
      const r = res(c), key = Object.keys(r).find(k => k.startsWith('_back:'));
      const by = key ? ctx.state.characters[key.slice(6)] : undefined, back = key ? r[key] : 0, ac = r._backAc || 0;
      if (!key || !by || r._backAt !== st) return refuse('err.featNoTrigger');
      let miss = true; // Defensive Duelist: offered only when the proficiency bonus makes it miss
      if (f.id === 'feat-duelist') ctx.log('act', msg('log.featDuelistBack', { name: who, ac: ac + statsOf(c).prof }), { who });
      else {
        spendUse(c, f);
        const nat = rollEv(ctx, name(by), 'Second Chance', '1d20').total, total = nat + (r._backMod || 0);
        miss = nat === 1 || (nat < 20 && total < ac);
        ctx.log('roll', msg('log.featSecondChance', { target: name(by), total, ac, _res: miss ? 'frag.miss' : 'frag.hit' }), { who });
      }
      for (const k of [key, '_backAt', '_backAc', '_backMod']) delete r[k];
      if (miss) heal(ctx, c, back, f.name);
      return { data: { missed: miss } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}
