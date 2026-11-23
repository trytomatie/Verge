// Metamagic in the bar's cast popover (BG3-style toggles above the slot buttons): which of the sorcerer's
// known options a spell takes, what each costs, why one can't be picked, and what a pick does to the aim.
import { METAMAGIC, metaCost, metaFits, metaOptions, pointsLeft } from '../../../shared/classes/sorcerer.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { SPELLS } from '../../../shared/spells.ts';
import type { Character } from '../../../shared/types.ts';

/** One toggle: `why` set = shown greyed out ('fit': not for this spell, 'points': not enough sorcery points). */
export type MetaOpt = { id: string; cost: number; why?: 'fit' | 'points' };

const spellOf = (e: HotbarEntry) => (e.kind === 'spell' && e.id.startsWith('spell:') ? SPELLS[e.id.slice(6)] : undefined);

/** Every Metamagic option the caster knows, for this spell: fitting ones from `metaOptions`, the rest greyed. */
export function metaFor(c: Character, e: HotbarEntry): MetaOpt[] {
  const sp = spellOf(e);
  if (!sp) return [];
  const fit = metaOptions(c, sp);
  const p = c.sheet.choices?.metamagic;
  const known = c.sheet.classId === 'sorcerer' && c.sheet.level >= 3 ? (Array.isArray(p) ? p : p ? [p] : []) : [];
  return METAMAGIC.filter(id => known.includes(id)).map(id => {
    const o = fit.find(x => x.id === id);
    return o ? { id, cost: o.cost, ...(o.ok ? {} : { why: 'points' as const }) } : { id, cost: metaCost(id, sp.lvl), why: 'fit' as const };
  });
}

/** Toggle `id` in the picks: one option, Empowered may join it; the total must stay within the points left. */
export function toggleMeta(picked: string[], id: string, opts: MetaOpt[], left: number): string[] {
  if (picked.includes(id)) return picked.filter(x => x !== id);
  const next = id === 'empowered' ? [...picked, id] : [...picked.filter(x => x === 'empowered'), id];
  const cost = next.reduce((t, x) => t + (opts.find(o => o.id === x)?.cost || 0), 0);
  return cost > left ? [id] : next;
}

/** Can the picks go with this slot level? (Twinned stops fitting when the upcast reaches a second target.) */
export const metaSlotOk = (c: Character, e: HotbarEntry, picked: string[], slot: number) =>
  (sp => !sp || picked.every(id => metaFits(id, sp, slot || sp.lvl, c.sheet.level)))(spellOf(e));

/** The entry as the aim should see it: Twinned picks two creatures, Distant doubles the range (touch: 30 ft),
 *  Quickened costs the bonus action. */
export function metaEntry(e: HotbarEntry, picked: string[]): HotbarEntry {
  let x = e;
  if (picked.includes('twinned') && e.target === 'token') x = { ...x, count: 2 };
  if (picked.includes('distant') && x.rangeFt) x = { ...x, rangeFt: x.rangeFt <= 5 ? 30 : x.rangeFt * 2 };
  if (picked.includes('quickened') && x.cost === 'action') x = { ...x, cost: 'bonus' };
  return x;
}

export { pointsLeft };
