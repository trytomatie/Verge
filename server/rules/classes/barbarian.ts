// Barbarian behaviour (data: shared/classes/barbarian.ts). Hooks: server/rules/classes.ts.
import { rageBonus } from '../../../shared/classes/barbarian.ts';
import type { Feature } from '../../../shared/classes/index.ts';
import { msg, nest } from '../../../shared/i18n/index.ts';
import { statsOf } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../../table.ts';
import { spendUse, type AttackInfo, type DamageInfo, type HitInfo } from '../classes.ts';
import { addCond, dropConds, has, name } from '../core.ts';

export function use(ctx: Ctx, c: Character, me: Token, f: Feature): Result {
  const who = name(c);
  switch (f.id) {
    case 'rage':
      addCond(c, 'raging');
      spendUse(c, f);
      ctx.emit({ type: 'anim', token: me.id, anim: 'rage' });
      ctx.log('act', msg('log.rages', nest(f.text!(statsOf(c).level), '_text')), { who });
      return { data: { done: f.id } };
    case 'reckless-attack':
      addCond(c, 'reckless');
      ctx.log('act', msg('log.reckless'), { who });
      return { data: { done: f.id } };
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Reckless Attack: advantage on your melee attacks, and on attacks against you. */
export function attack(x: AttackInfo) {
  if (has(x.tgt, 'reckless')) x.adv(1, 'reckless target');
  if (has(x.att, 'reckless') && x.a.melee) x.adv(1, 'reckless');
}

/** Rage: extra damage on melee weapon hits. */
export function hit(x: HitInfo) {
  if (x.a.melee && !x.a.spell && has(x.att, 'raging')) x.extra(`+${rageBonus(statsOf(x.att).level)}`, 'rage');
}

/** Rage: resistance to bludgeoning, piercing and slashing damage. */
export function damaged(x: DamageInfo) {
  return has(x.c, 'raging') && (!x.type || /bludg|pierc|slash/.test(x.type)) ? Math.floor(x.amount / 2) : x.amount;
}

/** Reckless Attack lasts until your next turn. */
export function turnStart(_ctx: Ctx, c: Character) {
  dropConds(c, x => x === 'reckless');
}
