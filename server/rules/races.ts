// Racial traits that change rolls and damage (a hook module like the classes, server/rules/classes.ts): Gnome
// Cunning, Fey Ancestry, Brave, Dwarven / Stout Resilience, Lucky (halfling), Relentless Endurance, Savage Attacks.
// The trait data is shared/races.ts.
// shortcut: Breath Weapon has no bar entry yet (the DM rolls it); Halfling Nimbleness isn't in the movement rules;
// Lucky covers attack rolls and saves with a known DC, not ability checks.
import { msg } from '../../shared/i18n/index.ts';
import { hasRaceTrait } from '../../shared/races.ts';
import { resisted } from '../../shared/statblock.ts';
import { ALL_SPELLS } from '../../shared/spells/index.ts';
import type { Character } from '../../shared/types.ts';
import type { DamageInfo, HitInfo, RolledInfo, RollInfo, SavedInfo } from './classes.ts';
import { name, rollEv } from './core.ts';

/** Gnome Cunning: advantage on INT, WIS and CHA saves against magic (a spell or a magic item's power, when the save knows it);
 *  Fey Ancestry (elves, half-elves, drow): advantage on saves against being charmed; Brave (halflings): against being
 *  frightened; Dwarven / Stout Resilience: against being poisoned. */
export function roll(x: RollInfo) {
  if (x.kind !== 'save') return;
  const sh = x.c.sheet;
  if (['int', 'wis', 'cha'].includes(x.ability) && x.spell && (ALL_SPELLS[x.spell] || x.spell.startsWith('item:')) && hasRaceTrait(sh, 'gnome_cunning')) x.adv(1, 'gnome cunning');
  if (x.against?.includes('charmed') && hasRaceTrait(sh, 'fey_ancestry')) x.adv(1, 'fey ancestry');
  if (x.against?.includes('frightened') && hasRaceTrait(sh, 'brave')) x.adv(1, 'brave');
  if (x.against?.includes('poisoned') && (hasRaceTrait(sh, 'dwarven_resilience') || hasRaceTrait(sh, 'stout_resilience'))) x.adv(1, 'resilience');
}

/** Fey Ancestry: magic can't put them to sleep (Sleep passes over them, Eyebite's sleep doesn't land). */
export function immune(c: Character, cond: string) {
  return cond === 'asleep' && hasRaceTrait(c.sheet, 'fey_ancestry');
}

/** Lucky (halflings): a natural 1 on an attack roll is rolled again. */
export function rolled(x: RolledInfo) {
  if (x.nat !== 1 || !hasRaceTrait(x.att.sheet, 'lucky')) return;
  x.ctx.log('act', msg('log.raceLucky', { name: name(x.att) }));
  x.nat = rollEv(x.ctx, name(x.att), 'Lucky', '1d20').total;
  x.total += x.nat - 1;
}

/** Lucky (halflings): a failed save (known DC) on a natural 1 is rolled again. */
export function saved(x: SavedInfo) {
  if (x.nat() !== 1 || !hasRaceTrait(x.c.sheet, 'lucky')) return x.total;
  x.ctx.log('act', msg('log.raceLucky', { name: name(x.c) }));
  return x.again();
}

/** Savage Attacks (half-orcs): a melee weapon crit rolls one weapon damage die more, added as a number (a crit would
 *  double it otherwise). */
export function hit(x: HitInfo) {
  const die = /d(\d+)/.exec(x.a.dmg)?.[1];
  if (!x.crit || !x.a.melee || x.a.spell || !die || !hasRaceTrait(x.att.sheet, 'savage_attacks')) return;
  x.extra(`+${rollEv(x.ctx, name(x.att), 'Savage Attacks', `1d${die}`).total}`, 'savage');
}

/** Relentless Endurance (half-orcs): dropped to 0 HP but not killed outright, once per long rest: 1 HP instead.
 *  The sheet's resistances come after the hooks (core.ts damage), so they are counted here.
 *  shortcut: with a vulnerability the rounding may leave 2 HP; Elemental Adept's ignored resistance isn't counted. */
export function damaged(x: DamageInfo) {
  const c = x.c, hp = c.sheet.hp;
  if (c.kind !== 'pc' || hp.cur <= 0 || x.amount <= 0 || c.resources?._relentlessEnd || !hasRaceTrait(c.sheet, 'relentless_endurance')) return x.amount;
  const real = x.resisted ? x.amount : resisted(c.sheet, x.amount, x.type);
  const over = real - hp.temp - hp.cur; // what's left after reaching 0
  if (over < 0 || over >= hp.max) return x.amount; // still standing, or killed outright (massive damage)
  (c.resources ??= {})._relentlessEnd = 1; // a long rest clears it
  x.ctx.log('act', msg('log.raceRelentless', { name: name(c) }));
  const want = hp.temp + hp.cur - 1; // the damage that leaves 1 HP, after the sheet's resistance
  return real === x.amount ? want : real < x.amount ? want * 2 : Math.floor(want / 2);
}
