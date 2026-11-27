// Class chores between fights; the rules are in shared/prepare.ts (shared with the class window):
//   prepareSpells {char, spells, cls?}  a prepared caster's new prepared list (keys or names); cls = which class of a
//                                       multiclassed PC (default: the first that prepares). Players: their own PC,
//                                       outside a fight; with settings.prepRest only once after each long rest
//                                       (resources._prepped, cleared by the long rest). The DM side: any PC.
//   copySpell {char, spell, free?}      a wizard writes a spell from a spell scroll in the bag into the spellbook:
//                                       50 gp and 2 hours a level (half for the school's Savant), the scroll is
//                                       used up. free (DM side only): no scroll and no gold (a found spellbook).
import { msg } from '../../shared/i18n/index.ts';
import { takeItem } from '../../shared/items.ts';
import { dropMissing } from '../../shared/equip.ts';
import { applyPrepare, canCopy, copyCost, copyOffer, prepClasses, prepKey, prepOffer, scrollLine, validatePrepare } from '../../shared/prepare.ts';
import type { ClassId } from '../../shared/classes/types.ts';
import { SPELLS, spellKey, title } from '../../shared/spells.ts';
import type { Character, GameState, Id } from '../../shared/types.ts';
import { controls, isDmSide, refuse, type Ctx, type Handler } from '../table.ts';

function pcFor(ctx: Ctx, id: Id): Character | string {
  const c = ctx.state.characters[id];
  if (!c || c.kind !== 'pc') return refuse('err.cc.notPc');
  if (!controls(ctx, c.id)) return refuse('err.notAllowed');
  if (ctx.state.combat) return refuse('err.prep.fight');
  return c;
}

/** For the AI (MCP prepare_spells without spells): what the PC prepares now and can prepare, in English. */
export function prepText(c: Character, s: GameState, cls?: ClassId): string {
  const sh = c.sheet, o = prepOffer(sh, cls);
  if (!o) return `${sh.name} does not prepare spells (only clerics, druids, paladins from level 2, wizards and artificers do).`;
  const multi = prepClasses(sh);
  const lines = [...(multi.length > 1 ? [`${sh.name} prepares spells for ${multi.join(' and ')} (each its own list; pass cls=<class> for the other). This is the ${o.cls} list.`] : []), `${sh.name} has ${o.prepared.length} of ${o.max} spells prepared (${o.ability.toUpperCase()} modifier + ${o.half ? 'half ' : ''}level, at least 1), chosen from ${o.book ? 'the spellbook' : 'the class spell list'}.`];
  if (o.always.length) lines.push(`Always prepared (not counted): ${o.always.map(title).join(', ')}.`);
  for (let l = 1; l <= o.maxLvl; l++) {
    const opts = o.options.filter(k => SPELLS[k].lvl === l);
    if (opts.length) lines.push(`Level ${l}: ${opts.map(k => title(k) + (o.prepared.includes(k) ? ' (prepared)' : '')).join(', ')}`);
  }
  const copies = copyOffer(sh);
  if (copies.length) lines.push(`Spell scrolls ${sh.name} could copy into the spellbook (copy_spell; ${sh.gold || 0} gp now): ${copies.map(x => `${title(x.spell)} (${x.gold} gp, ${x.hours} h)`).join(', ')}.`);
  lines.push(s.combat ? 'Not now: prepared spells change only outside a fight.' : s.settings.prepRest && c.resources?.[prepKey(sh, o.cls)] ? 'Already changed since the last long rest (table rule).' : 'To change it, call again with spells = the whole new list (leveled spells only; cantrips stay).');
  return lines.join('\n');
}

export const classUiHandlers: Record<string, Handler> = {
  prepareSpells(ctx, a: { char: Id; spells: string[]; cls?: ClassId }) {
    const c = pcFor(ctx, a.char);
    if (typeof c === 'string') return c;
    const dm = isDmSide(ctx.actor);
    const cls = a.cls ? prepOffer(c.sheet, a.cls)?.cls : prepOffer(c.sheet)?.cls;
    if (a.cls && !cls) return refuse('err.prep.none');
    const done = prepKey(c.sheet, cls);
    if (!dm && ctx.state.settings.prepRest && c.resources?.[done]) return refuse('err.prep.afterRest');
    const err = validatePrepare(c.sheet, a.spells, cls);
    if (err) return err;
    const keys = applyPrepare(c.sheet, a.spells, cls);
    if (!dm) (c.resources ??= {})[done] = 1;
    ctx.log('sys', msg('log.prep.done', { name: c.sheet.name, n: keys.length }));
    return { data: { prepared: keys } };
  },

  copySpell(ctx, a: { char: Id; spell: string; free?: boolean }) {
    const c = pcFor(ctx, a.char);
    if (typeof c === 'string') return c;
    const sh = c.sheet, k = spellKey(String(a.spell || ''));
    const err = canCopy(sh, k);
    if (err) return err;
    const free = !!a.free && isDmSide(ctx.actor);
    const cost = copyCost(sh, k);
    const i = scrollLine(sh, k);
    if (!free) {
      if (i < 0) return refuse('err.copy.noScroll', { _sp: `sp.${k}` });
      if ((sh.gold || 0) < cost.gold) return refuse('err.copy.gold', { n: cost.gold });
      sh.gold = Math.round(((sh.gold || 0) - cost.gold) * 100) / 100;
      takeItem(sh.inventory, i, 1);
      dropMissing(c);
    }
    sh.spells.push(title(k)); // into the book, not prepared (a wizard with a prepared list prepares it later)
    ctx.log('sys', msg(free ? 'log.copy.free' : 'log.copy.done', { name: sh.name, _sp: `sp.${k}`, gold: cost.gold, hours: cost.hours }));
    return { data: { spell: k, gold: free ? 0 : cost.gold, hours: cost.hours } };
  },
};
