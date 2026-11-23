// Paladin behaviour (data: shared/classes/paladin.ts). Hooks: server/rules/classes.ts.
import type { Feature } from '../../../shared/classes/index.ts';
import { usesLeft } from '../../../shared/hotbar.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../../table.ts';
import { spendUse } from '../classes.ts';
import { isRefusal, target, tooFar } from '../combat.ts';
import { ftPer, has, heal, name } from '../core.ts';

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[]): Result {
  switch (f.id) {
    case 'lay-on-hands': {
      const r = target(ctx, targets.length ? targets : [me]);
      if (isRefusal(r)) return r;
      if (has(r.c, 'dead')) return refuse('err.isDead', { name: name(r.c) });
      const far = tooFar(ctx, me, r.t, ftPer(ctx.state), f.name);
      if (far) return far;
      const need = r.c.sheet.hp.max - r.c.sheet.hp.cur;
      if (!need) return refuse('err.fullHp', { name: name(r.c) });
      const amt = Math.min(usesLeft(c, f), need);
      spendUse(c, f, amt);
      heal(ctx, r.c, amt, f.name);
      return { data: { target: name(r.c), healed: amt } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}
