// Feat behaviour (data: shared/feats.ts). One more hook module next to the class modules: server/rules/classes.ts
// runs these hooks for every creature after the classes', and `feature()` in combat.ts sends the feats' bar
// entries (FEAT_ACTIONS, `feat:feat-*`) to `use` here. Every hook checks hasFeat first.
//
// shortcut: what isn't here is narrated from the feat's text (the sheet tooltip says which feats are
// automated): reaction feats (Defensive Duelist, Mage Slayer, Bountiful Luck, Second Chance, Sentinel's
// "attacks someone else"), Great Weapon Master's bonus attack, Polearm Master's "enters your reach",
// Elemental Adept's 1s as 2s, Fighting Initiate / Martial Adept / Metamagic Adept / Eldritch Adept options
// (the class hooks read only the class's own picks). Add them when a table misses one.
import type { Feature } from '../../shared/classes/index.ts';
import { defOf, findItem } from '../../shared/items.ts';
import { equipOf } from '../../shared/equip.ts';
import { featPick, hasFeat } from '../../shared/feats.ts';
import { weaponsOf } from '../../shared/hotbar.ts';
import { msg } from '../../shared/i18n/index.ts';
import { mod, splitDmg, statsOf } from '../../shared/spells.ts';
import type { Attack, Character, Token } from '../../shared/types.ts';
import { sees } from '../../shared/vision.ts';
import { refuse, type Ctx, type Result } from '../table.ts';
import type { AttackInfo, AttackedInfo, DamageInfo, HitInfo, RolledInfo, RollInfo, UseOpts } from './classes.ts';
import { spendUse } from './classes.ts';
import { common, isRefusal, liveTarget, weaponAttack } from './combat.ts';
import { addCond, bodies, coverAc, dropConds, ftPer, gap, has, heal, hostile, isOut, name, stamp } from './core.ts';

const res = (c: Character) => (c.resources ??= {});
const POLEARM = /glaive|halberd|quarterstaff|\bspear\b/i;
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
  if (x.opportunity && x.hit && hasFeat(x.att, 'sentinel') && !isOut(x.tgt)) {
    addCond(x.tgt, 'stopped', x.ctx);
    x.ctx.log('act', msg('log.sentinel', { name: name(x.tgt) }));
  }
}

export function roll(x: RollInfo) {
  if (x.kind === 'init') {
    if (hasFeat(x.c, 'alert')) x.bonus += '+5';
    return;
  }
  luck(x.c, x.adv);
  if (x.kind !== 'save') return;
  if (x.against?.includes('concentration') && hasFeat(x.c, 'war-caster')) x.adv(1, 'war-caster');
  if (x.against?.includes('poisoned') && hasFeat(x.c, 'infernal-constitution')) x.adv(1, 'infernal-constitution');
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
  for (const k of ['feat-inspire', 'feat-orcish-fury', '_healed']) delete r[k]; // once per short or long rest
  for (const k of Object.keys(r)) if (k.startsWith('mob:')) delete r[k];
  void ctx, kind;
}

/** Elemental Adept: the attacker's damage of its element ignores resistance (core.ts damage). */
export const adeptIgnores = (by: Character | undefined, type?: string) => !!type && hasFeat(by, 'elemental-adept') && featPick(by, 'elemental-adept', 'element').includes(type);
/** Mobile: the mover attacked this foe in melee this turn, so it gets no opportunity attack (opportunity.ts). */
export const mobileSafe = (ctx: Ctx, mover: Character, foe: Character) => hasFeat(mover, 'mobile') && mover.resources?.[`mob:${foe.id}`] === stamp(ctx.state);
/** Sentinel: opportunity attacks even when the mover Disengaged. */
export const sentinelIgnoresDisengage = (foe: Character) => hasFeat(foe, 'sentinel');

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
  }
  return refuse('err.featPassive', { name: f.name });
}
