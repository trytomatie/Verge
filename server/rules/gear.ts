// Equipment in play (rules in shared/gear.ts): ammunition spent per shot and half of it found again after the
// fight, thrown weapons that land on the map as a pickup (returning weapons fly back), costly spell components.
import { msg } from '../../shared/i18n/index.ts';
import { addItem, parseLine, takeItem } from '../../shared/items.ts';
import { dropMissing } from '../../shared/equip.ts';
import { componentFor, returns, underGear, weaponLine } from '../../shared/gear.ts';
import type { Attack, Character, Token } from '../../shared/types.ts';
import { refuse, scene, type Ctx } from '../table.ts';
import { besides, newPile } from '../shop.ts';
import { name } from './core.ts';
import { weaponMarker } from '../../shared/markers.ts';

const SPENT = 'ammo:';

/** One shot: one piece off the line, counted for the recovery after the fight. */
export function spendAmmo(c: Character, shot: { i: number; name: string }) {
  takeItem(c.sheet.inventory, shot.i, 1);
  const res = (c.resources ??= {});
  res[SPENT + shot.name] = (res[SPENT + shot.name] || 0) + 1;
}

/** After a fight: everyone finds half of the ammunition they shot (rounded down) and gets it back. */
export function recoverAmmo(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) {
    for (const [k, spent] of Object.entries(c.resources || {})) {
      if (!k.startsWith(SPENT)) continue;
      delete c.resources![k];
      const n = Math.floor(spent / 2), item = k.slice(SPENT.length);
      if (!n) continue;
      addItem(c.sheet.inventory, item, n);
      ctx.log('act', msg('log.ammoBack', { name: name(c), n, item, spent }), { secret: c.kind === 'npc' });
    }
  }
}

/** A thrown weapon leaves the hand: one comes out of the bag (unequipped when it was the last) and lands on the target's
 *  square on a hit, next to it on a miss, as a loot pile; more of the same thrower's throws stack there. A returning
 *  weapon flies back instead. A weapon that isn't in the bag (a stat block's javelins) isn't counted. */
export function landThrown(ctx: Ctx, c: Character, w: Attack, t: Token, hit: boolean) {
  if (!underGear(c)) return;
  if (returns(w.name)) {
    ctx.log('act', msg('log.thrownBack', { name: name(c), item: w.name }));
    return;
  }
  const i = weaponLine(c.sheet, w);
  if (i < 0 || !scene(ctx.state)) return;
  const item = parseLine(c.sheet.inventory[i]).name;
  takeItem(c.sheet.inventory, i, 1);
  dropMissing(c);
  const [x, y] = hit ? [Math.round(t.x), Math.round(t.y)] : besides(ctx.state, t);
  const sc = scene(ctx.state);
  const pile = Object.values(sc.tokens).find(k => k.loot?.thrown && !k.hidden && !k.prop && k.x === x && k.y === y) || newPile(ctx.state, x, y, item);
  pile.loot!.thrown = true;
  addItem(pile.loot!.items, item, 1);
  // the picture of the weapon lying there; two kinds of weapon on one square: a weapon pile
  pile.pic = pile.loot!.items.length > 1 ? weaponMarker('') : weaponMarker(item);
  ctx.log('act', msg('log.thrownLands', { name: name(c), item }));
}

/** A PC casting with a slot needs a spell's costly component in the bag: a refusal naming it, else undefined. */
export function componentBlock(c: Character, key: string): string | undefined {
  const cmp = c.kind === 'pc' ? componentFor(c.sheet, key) : undefined;
  return cmp && cmp.line < 0 ? refuse('err.noComponent', { _item: `item.${cmp.item.key}` }) : undefined;
}

/** After the cast: a component the spell uses up is gone. */
export function useComponent(ctx: Ctx, c: Character, key: string) {
  const cmp = c.kind === 'pc' ? componentFor(c.sheet, key) : undefined;
  if (!cmp?.consumed || cmp.line < 0) return;
  const item = parseLine(c.sheet.inventory[cmp.line]).name;
  takeItem(c.sheet.inventory, cmp.line, 1);
  ctx.log('act', msg('log.componentUsed', { name: name(c), item, _sp: `sp.${key}` }));
}
