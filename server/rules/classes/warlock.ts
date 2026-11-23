// Warlock behaviour (data: shared/classes/warlock.ts). Hooks: server/rules/classes.ts.
import type { Recovery } from '../../../shared/classes/types.ts';
import { statsOf } from '../../../shared/spells.ts';
import type { Character } from '../../../shared/types.ts';
import type { Ctx } from '../../table.ts';

/** Pact Magic: the slots come back on a short rest too. */
export function rest(_ctx: Ctx, c: Character, kind: Recovery) {
  if (kind !== 'short' || statsOf(c).cls !== 'warlock' || !c.resources) return;
  for (const k of Object.keys(c.resources)) if (k.startsWith('slot')) delete c.resources[k];
}
