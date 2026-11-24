// Cheered on by Twitch chat (server/stream.ts): a PC carrying the condition 'cheered' adds 1d4 to its next
// attack roll, saving throw or ability check, like Bardic Inspiration, then the condition is gone. A hook
// module run after the classes (server/rules/classes.ts all()). 'cheered' is a fight condition: the fight's
// end clears an unused one.
import { msg } from '../../shared/i18n/index.ts';
import type { Character } from '../../shared/types.ts';
import type { Ctx } from '../table.ts';
import type { AttackInfo, RollInfo } from './classes.ts';
import { dropConds, has, name } from './core.ts';

export const CHEER = 'cheered';
export const CHEER_DIE = '1d4';

function spend(ctx: Ctx, c: Character) {
  dropConds(c, x => x === CHEER);
  ctx.log('act', msg('log.cheerUsed', { name: name(c) }), { who: name(c) });
}

export function attack(x: AttackInfo) {
  if (!has(x.att, CHEER)) return;
  x.bonus += `+${CHEER_DIE}`;
  spend(x.ctx, x.att);
}

export function roll(x: RollInfo) {
  if (x.kind === 'init' || !has(x.c, CHEER)) return;
  x.bonus += `+${CHEER_DIE}`;
  spend(x.ctx, x.c);
}
