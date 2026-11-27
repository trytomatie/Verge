// Racial traits that change rolls and damage (a hook module like the classes, server/rules/classes.ts): Gnome
// Cunning, Fey Ancestry, Brave, Dwarven / Stout Resilience, Lucky (halfling), Relentless Endurance, Savage Attacks.
// The trait data is shared/races.ts.
// Breath Weapon (the bar entry: shared/hotbar.ts breathEntry) is used here; Halfling Nimbleness is in the movement rules
// (shared/collision.ts); Lucky covers attack rolls, saves with a known DC, ability checks and initiative.
import { msg } from '../../shared/i18n/index.ts';
import { BREATH_ID, breathOf } from '../../shared/hotbar.ts';
import type { Recovery } from '../../shared/classes/types.ts';
import { refuse, type Ctx, type Result } from '../table.ts';
import { hasRaceTrait } from '../../shared/races.ts';
import { ALL_SPELLS } from '../../shared/spells/index.ts';
import type { Character, Token } from '../../shared/types.ts';
import { hooks, sheetCost, type DamageInfo, type HitInfo, type RolledInfo, type RollInfo, type SavedInfo } from './classes.ts';
import { bodies, damage, has, inArea, name, rollEv, saveRoll } from './core.ts';

/** Gnome Cunning: advantage on INT, WIS and CHA saves against magic (a spell or a magic item's power, when the save knows it);
 *  Fey Ancestry (elves, half-elves, drow): advantage on saves against being charmed; Brave (halflings): against being
 *  frightened; Dwarven / Stout Resilience: against being poisoned. */
export function roll(x: RollInfo) {
  if (x.kind !== 'save') {
    if (hasRaceTrait(x.c.sheet, 'lucky')) x.reroll1 = 'log.raceLuckyCheck'; // Lucky on ability checks and initiative
    return;
  }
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
 *  The sheet's resistances come after the hooks (core.ts damage): counted with sheetCost. */
export function damaged(x: DamageInfo) {
  const c = x.c, hp = c.sheet.hp;
  if (c.kind !== 'pc' || hp.cur <= 0 || x.amount <= 0 || c.resources?._relentlessEnd || !hasRaceTrait(c.sheet, 'relentless_endurance')) return x.amount;
  const cost = sheetCost(x), real = cost.taken(x.amount);
  const over = real - hp.temp - hp.cur; // what's left after reaching 0
  if (over < 0 || over >= hp.max) return x.amount; // still standing, or killed outright (massive damage)
  (c.resources ??= {})._relentlessEnd = 1; // a long rest clears it
  x.ctx.log('act', msg('log.raceRelentless', { name: name(c) }));
  return cost.leaving(hp.temp + hp.cur - 1); // what leaves 1 HP
}

/** Breath Weapon (dragonborn): the ancestry's line or cone from the breather toward the aimed square; everyone inside
 *  saves (DC 8 + CON + proficiency) or takes the damage, half on a success. Once per short or long rest. */
export function breathe(ctx: Ctx, c: Character, me: Token, targets: Token[], at?: [number, number]): Result {
  const b = breathOf(c);
  if (!b) return refuse('err.unknownAction');
  if (c.resources?.[BREATH_ID]) return refuse('err.noneLeft');
  const aim = at || (targets[0] ? ([targets[0].x, targets[0].y] as [number, number]) : undefined);
  if (!aim) return refuse('err.pickSquare');
  const s = ctx.state, who = name(c);
  const hit = bodies(s).filter(x => x.c.id !== c.id && !has(x.c, 'dead') && inArea(s, b.shape, b.size, 'self', me, aim, x.t)).map(x => x.c);
  (c.resources ??= {})[BREATH_ID] = 1;
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', at: aim });
  const rolled = Math.max(0, rollEv(ctx, who, 'Breath Weapon', b.dice).total);
  ctx.log('act', msg('log.raceBreath', { name: who, _type: `dmg.${b.type}`, n: rolled, dc: b.dc }), { who });
  for (const t of hit) {
    const saved = saveRoll(ctx, t, b.save, undefined, b.dc, 0, { by: c.id }) >= b.dc;
    const amount = hooks.saveDamage({ ctx, c: t, ab: b.save, saved, half: true, rolled, amount: saved ? Math.floor(rolled / 2) : rolled });
    damage(ctx, t, amount, { type: b.type, by: c.id });
  }
  return { data: { rolled, hit: hit.map(name) } };
}

/** Breath Weapon comes back on a short rest (a long rest clears every resource). */
export function rest(_ctx: Ctx, c: Character, kind: Recovery) {
  if (kind === 'short' && c.resources) delete c.resources[BREATH_ID];
}
