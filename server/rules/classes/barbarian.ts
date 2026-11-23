// Barbarian behaviour (data: shared/classes/barbarian.ts). Hooks: server/rules/classes.ts.
// Scratch values in Character.resources (cleared by a long rest): _rageLeft (rounds), _rageAt (turn stamp the
// rage began), _fed (attacked a foe or took damage since the last turn end), _atk (stamp of the last own attack).
import { exhaustionOf, rageBonus, totemOf, wearsHeavy } from '../../../shared/classes/barbarian.ts';
import type { Feature } from '../../../shared/classes/index.ts';
import { hasFeature, turnInfo, weaponsOf } from '../../../shared/hotbar.ts';
import { msg, nest } from '../../../shared/i18n/index.ts';
import { statsOf, weaponInfo } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../../table.ts';
import { spendUse, type AttackInfo, type DamageInfo, type HitInfo, type RollInfo } from '../classes.ts';
import { isRefusal, liveTarget, weaponAttack } from '../combat.ts';
import { addCond, bodies, dropConds, ftPer, gap, has, hostile, isOut, name, setDead, stamp } from '../core.ts';
import type { AttackSpec } from '../core.ts';
import { endConcentration } from '../spells.ts';

const RAGE_ROUNDS = 10; // 1 minute
const res = (c: Character) => (c.resources ??= {});
const done = (f: Feature): Result => ({ data: { done: f.id } });
// Rage and Reckless Attack only work with Strength: a finesse weapon counts when STR is the better score
const strMelee = (c: Character, a: AttackSpec) => a.melee && !a.spell && (!a.finesse || c.sheet.abilities.str >= c.sheet.abilities.dex);
const NO_SENSE = ['blinded', 'deafened', 'incapacitated', 'asleep', 'paralyzed', 'stunned', 'unconscious', 'down'];

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[]): Result {
  const who = name(c), s = ctx.state, r = res(c);
  switch (f.id) {
    case 'rage':
      if (has(c, 'raging')) {
        endRage(ctx, c); // ending it is a bonus action too
        return done(f);
      }
      if (wearsHeavy(c)) return refuse('err.rageHeavy');
      addCond(c, 'raging');
      spendUse(c, f);
      Object.assign(r, { _rageLeft: RAGE_ROUNDS, _rageAt: stamp(s) });
      endConcentration(ctx, c, true); // no concentration while raging
      // shortcut: casting spells while raging isn't blocked (barbarians have none); block it in castSpell when a race or feat gives one
      ctx.emit({ type: 'anim', token: me.id, anim: 'rage' });
      ctx.log('act', msg('log.rages', nest(f.text!(statsOf(c).level), '_text')), { who });
      return done(f);
    case 'reckless-attack':
      if (s.combat && r._atk === stamp(s)) return refuse('err.recklessLate');
      addCond(c, 'reckless');
      ctx.log('act', msg('log.reckless'), { who });
      return done(f);
    case 'frenzy':
      if (!has(c, 'raging')) return refuse('err.notRaging');
      if (r._rageAt !== stamp(s)) return refuse('err.frenzyNow');
      addCond(c, 'frenzied');
      ctx.log('act', msg('log.frenzy'), { who });
      return done(f);
    case 'frenzy-attack': {
      if (!has(c, 'frenzied') || !has(c, 'raging')) return refuse('err.notFrenzied');
      if (s.combat && r._rageAt === stamp(s)) return refuse('err.frenzyFirstTurn');
      const w = weaponsOf(c).find(x => weaponInfo(x).reach > 0);
      if (!w) return refuse('err.noMeleeWeapon');
      const t = liveTarget(ctx, targets);
      if (isRefusal(t)) return t;
      return weaponAttack(ctx, c, me, w, t.t);
    }
    case 'ritual-beast-sense':
    case 'ritual-speak-animals':
      if (s.combat) return refuse('err.ritualFight');
      ctx.log('act', msg('log.ritual', { _sp: `hb.${f.id}` }), { who });
      return done(f);
    case 'eagle-dash':
      if (totemOf(c) !== 'eagle') return refuse('err.needsEagle');
      if (!has(c, 'raging')) return refuse('err.notRaging');
      if (wearsHeavy(c)) return refuse('err.rageHeavy');
      addCond(c, 'dashing');
      ctx.log('act', msg('log.eagleDash'), { who });
      return done(f);
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Ends a rage (time up, faded, knocked out, or by choice); a frenzy then costs a level of exhaustion. */
function endRage(ctx: Ctx, c: Character, faded = false) {
  dropConds(c, x => x === 'raging');
  ctx.log('act', msg(faded ? 'log.rageFizzles' : 'log.rageEnds', { name: name(c) }));
  settleFrenzy(ctx, c);
}

/** A frenzy whose rage is over (also when a fight's end cleared 'raging') leaves one level of exhaustion. */
function settleFrenzy(ctx: Ctx, c: Character) {
  if (!has(c, 'frenzied') || has(c, 'raging')) return;
  dropConds(c, x => x === 'frenzied');
  setExhaustion(ctx, c, exhaustionOf(c) + 1);
}

function setExhaustion(ctx: Ctx, c: Character, n: number) {
  n = Math.max(0, Math.min(6, n));
  dropConds(c, x => x.startsWith('exhaustion:'));
  if (!n) return;
  addCond(c, `exhaustion:${n}`);
  ctx.log('act', msg('log.exhaustion', { name: name(c), n }));
  if (n >= 6) setDead(ctx, c);
}

/** Rage stays only while you attack foes or get hurt: remember that it happened since the last turn end. */
const feed = (c: Character) => void (hasFeature(c, 'rage') && (res(c)._fed = 1));

/** Reckless Attack, Rage upkeep, Wolf totem, exhaustion 3+. */
export function attack(x: AttackInfo) {
  const { att, tgt, a, ctx } = x, s = ctx.state;
  if (hostile(att, tgt)) feed(att);
  const mine = !s.combat || turnInfo(s).charId === att.id;
  if (mine && hasFeature(att, 'reckless-attack')) res(att)._atk = stamp(s);
  if (has(tgt, 'reckless')) x.adv(1, 'reckless target');
  if (has(att, 'reckless') && mine && strMelee(att, a)) x.adv(1, 'reckless');
  // Wolf: friends of a raging wolf-totem barbarian have advantage on melee attacks against foes next to them
  if (a.melee && !a.spell) {
    const wolf = bodies(s).find(b => b.c.id !== att.id && b.c.side === att.side && has(b.c, 'raging') && totemOf(b.c) === 'wolf' && hasFeature(b.c, 'totem-spirit') && hostile(b.c, tgt) && gap(s, b.t, x.ttok) <= ftPer(s));
    if (wolf) x.adv(1, 'wolf totem');
  }
  // shortcut: exhaustion effects live here because Frenzy is its only source; move them to core when another one appears
  if (exhaustionOf(att) >= 3) x.adv(-1, 'exhausted');
}

/** Rage: extra damage on Strength melee weapon hits. */
export function hit(x: HitInfo) {
  if (has(x.att, 'raging') && strMelee(x.att, x.a)) x.extra(`+${rageBonus(statsOf(x.att).level)}`, 'rage');
}

/** Rage: resistance to bludgeoning, piercing and slashing (Bear totem: everything but psychic). */
export function damaged(x: DamageInfo) {
  const c = x.c;
  if (x.amount > 0) feed(c);
  if (!has(c, 'raging')) return x.amount;
  if (isOut(c)) {
    endRage(x.ctx, c); // knocked out
    return x.amount;
  }
  const bear = totemOf(c) === 'bear' && hasFeature(c, 'totem-spirit');
  const resists = bear ? !/psychic/.test(x.type || '') : !x.type || /bludg|pierc|slash/.test(x.type);
  return resists ? Math.floor(x.amount / 2) : x.amount;
}

/** Rage: advantage on STR checks and saves. Danger Sense: advantage on DEX saves. Exhaustion. */
export function roll(x: RollInfo) {
  const c = x.c;
  settleFrenzy(x.ctx, c);
  if (has(c, 'raging') && x.ability === 'str') x.adv(1, 'rage');
  if (x.kind === 'save' && x.ability === 'dex' && hasFeature(c, 'danger-sense') && !NO_SENSE.some(k => has(c, k))) x.adv(1, 'danger sense');
  const e = exhaustionOf(c);
  if ((e >= 1 && x.kind === 'check') || (e >= 3 && x.kind === 'save')) x.adv(-1, 'exhausted');
}

/** Reckless Attack ends; a rage counts down its minute and ends when you are knocked out. */
export function turnStart(ctx: Ctx, c: Character) {
  dropConds(c, x => x === 'reckless');
  settleFrenzy(ctx, c);
  if (!has(c, 'raging')) return;
  const r = res(c);
  r._rageLeft = (r._rageLeft ?? RAGE_ROUNDS) - 1;
  if (isOut(c) || r._rageLeft <= 0) endRage(ctx, c);
}

/** A rage fades when your turn ends without an attack on a foe or damage taken since your last turn. */
export function turnEnd(ctx: Ctx, c: Character) {
  if (!hasFeature(c, 'rage')) return;
  const r = res(c);
  if (has(c, 'raging') && !r._fed) endRage(ctx, c, true);
  delete r._fed;
}

/** A frenzy that outlasted the fight costs its exhaustion now; a long rest removes one level. */
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  settleFrenzy(ctx, c);
  if (kind === 'long' && exhaustionOf(c)) setExhaustion(ctx, c, exhaustionOf(c) - 1);
}
