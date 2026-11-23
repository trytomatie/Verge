// Monk behaviour (data: shared/classes/monk.ts). Hooks: server/rules/classes.ts.
import type { Feature } from '../../../shared/classes/index.ts';
import { weaponsOf } from '../../../shared/hotbar.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../../table.ts';
import { weaponAttack } from '../combat.ts';

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[]): Result {
  switch (f.id) {
    case 'martial-arts':
      return weaponAttack(ctx, c, me, weaponsOf(c).find(w => /unarmed/i.test(w.name))!, targets[0] || me);
  }
  return refuse('err.featPassive', { name: f.name });
}
