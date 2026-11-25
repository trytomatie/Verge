// Racial traits that change rolls (a hook module like the classes, server/rules/classes.ts): Gnome Cunning,
// Fey Ancestry. The trait data is shared/races.ts.
import { hasRaceTrait } from '../../shared/races.ts';
import { ALL_SPELLS } from '../../shared/spells/index.ts';
import type { Character } from '../../shared/types.ts';
import type { RollInfo } from './classes.ts';

/** Gnome Cunning: advantage on INT, WIS and CHA saves against magic (a spell or a magic item's power, when the save knows it);
 *  Fey Ancestry (elves, half-elves, drow): advantage on saves against being charmed. */
export function roll(x: RollInfo) {
  if (x.kind !== 'save') return;
  const sh = x.c.sheet;
  if (['int', 'wis', 'cha'].includes(x.ability) && x.spell && (ALL_SPELLS[x.spell] || x.spell.startsWith('item:')) && hasRaceTrait(sh, 'gnome_cunning')) x.adv(1, 'gnome cunning');
  if (x.against?.includes('charmed') && hasRaceTrait(sh, 'fey_ancestry')) x.adv(1, 'fey ancestry');
}

/** Fey Ancestry: magic can't put them to sleep (Sleep passes over them, Eyebite's sleep doesn't land). */
export function immune(c: Character, cond: string) {
  return cond === 'asleep' && hasRaceTrait(c.sheet, 'fey_ancestry');
}
