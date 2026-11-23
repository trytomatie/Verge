// Using an item from the bag (hotbar entry `item:<key>`, shared/hotbar.ts): a healing potion heals its
// drinker and is used up. shortcut: only healing potions do something; others need the DM (narrate).
import { msg } from '../../shared/i18n/index.ts';
import { defOf, findLine, ITEMS, takeItem } from '../../shared/items.ts';
import type { Character, Token } from '../../shared/types.ts';
import { refuse, type Ctx, type Result } from '../table.ts';
import { heal, name, rollEv } from './core.ts';

export function useItem(ctx: Ctx, c: Character, me: Token, key: string): Result {
  const d = ITEMS[key];
  const i = c.sheet.inventory.findIndex(l => defOf(l)?.key === key);
  if (!d || i < 0 || findLine(c.sheet.inventory, i) < 0) return refuse('err.noItem', { item: key });
  if (!d.heal) return refuse('err.cantUse', { item: d.name });
  const r = rollEv(ctx, name(c), d.name, d.heal, { token: me.id });
  takeItem(c.sheet.inventory, i, 1);
  ctx.log('act', msg('log.drink', { name: name(c), _item: `item.${key}` }));
  heal(ctx, c, r.total, d.name);
  return { data: { healed: r.total } };
}
