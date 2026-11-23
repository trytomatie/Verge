// Rogue behaviour (data: shared/classes/rogue.ts). Hooks: server/rules/classes.ts.
import type { Feature } from '../../../shared/classes/index.ts';
import { hasFeature } from '../../../shared/hotbar.ts';
import { statsOf } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../../table.ts';
import type { HitInfo } from '../classes.ts';
import { common } from '../combat.ts';
import { allyNextTo, stamp } from '../core.ts';

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[]): Result {
  switch (f.id) {
    case 'cunning-dash':
    case 'cunning-disengage':
    case 'cunning-hide':
      return common(ctx, c, me, f.id.slice(8), targets);
  }
  return refuse('err.featPassive', { name: f.name });
}

/** Sneak Attack: once a turn, a finesse or ranged weapon hit with advantage, or with an ally next to the
 *  target and no disadvantage. */
export function hit(x: HitInfo) {
  const { att, a, ctx } = x, s = ctx.state;
  if (!hasFeature(att, 'sneak-attack') || a.spell || !(a.finesse || !a.melee) || x.advantage < 0) return;
  if (x.advantage === 0 && !allyNextTo(s, att, x.tgt, x.ttok)) return;
  if (att.resources?._sneak === stamp(s)) return;
  x.extra(`+${Math.ceil(statsOf(att).level / 2)}d6`, 'Sneak Attack');
  (att.resources ??= {})._sneak = stamp(s);
}
