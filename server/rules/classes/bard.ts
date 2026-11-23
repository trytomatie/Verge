// Bard behaviour (data: shared/classes/bard.ts). Hooks: server/rules/classes.ts.
import type { Feature } from '../../../shared/classes/index.ts';
import { msg, nest } from '../../../shared/i18n/index.ts';
import { statsOf } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../../table.ts';
import { spendUse } from '../classes.ts';
import { isRefusal, target } from '../combat.ts';
import { addCond, name } from '../core.ts';

export function use(ctx: Ctx, c: Character, _me: Token, f: Feature, targets: Token[]): Result {
  switch (f.id) {
    case 'bardic-inspiration': {
      const r = target(ctx, targets, 'an ally');
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.inspireSelf');
      addCond(r.c, 'inspired'); // shortcut: the inspiration die isn't rolled into anything yet
      spendUse(c, f);
      ctx.log('act', msg('log.inspires', { target: name(r.c), ...nest(f.text!(statsOf(c).level), '_text') }), { who: name(c) });
      return { data: { inspired: name(r.c) } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}
