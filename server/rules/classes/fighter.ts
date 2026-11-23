// Fighter behaviour (data: shared/classes/fighter.ts). Hooks: server/rules/classes.ts.
import type { Feature } from '../../../shared/classes/index.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { statsOf } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../../table.ts';
import { spendUse } from '../classes.ts';
import { heal, name, rollEv } from '../core.ts';

export function use(ctx: Ctx, c: Character, _me: Token, f: Feature): Result {
  const who = name(c);
  switch (f.id) {
    case 'second-wind': {
      const r = rollEv(ctx, who, 'Second Wind', `1d10+${statsOf(c).level}`);
      heal(ctx, c, r.total, 'Second Wind');
      spendUse(c, f);
      return { data: { healed: r.total } };
    }
    case 'action-surge': {
      const eco = ctx.state.combat?.economy[c.id];
      if (eco) eco.action = true;
      spendUse(c, f);
      ctx.log('act', msg('log.surges'), { who });
      return { data: { done: f.id } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}
