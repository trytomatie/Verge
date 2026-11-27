// Every PHB spell of levels 0-9 (data files level0..level9.ts), the Xanathar's / Tasha's spells the artificer
// list names (xge-tce.ts), class spell lists, and the scaling rules shared by the action bar and the engine:
// cantrips at levels 5/11/17, upcasting by slot level.
import { ARTIFICER_SPELLS } from './artificer.ts';
import type { CasterClass, SpellDef } from './def.ts';
import { LEVEL0 } from './level0.ts';
import { LEVEL1 } from './level1.ts';
import { LEVEL2 } from './level2.ts';
import { LEVEL3 } from './level3.ts';
import { LEVEL4 } from './level4.ts';
import { LEVEL5 } from './level5.ts';
import { LEVEL6 } from './level6.ts';
import { LEVEL7 } from './level7.ts';
import { LEVEL8 } from './level8.ts';
import { LEVEL9 } from './level9.ts';
import { XGE_TCE } from './xge-tce.ts';
import { SIGHT_SPELLS } from './sight.ts';

export type { CasterClass, CastTime, School, Shape, SpellDef, SpellKind, Zone, ZoneHit } from './def.ts';

/** Spell key (lower-case English name) -> definition. */
export const ALL_SPELLS: Record<string, SpellDef> = { ...LEVEL0, ...LEVEL1, ...LEVEL2, ...LEVEL3, ...LEVEL4, ...LEVEL5, ...LEVEL6, ...LEVEL7, ...LEVEL8, ...LEVEL9, ...XGE_TCE };
for (const k of SIGHT_SPELLS) if (ALL_SPELLS[k]) ALL_SPELLS[k] = { ...ALL_SPELLS[k], sight: true }; // "a creature you can see"

const byLevel = (a: string, b: string) => ALL_SPELLS[a].lvl - ALL_SPELLS[b].lvl || a.localeCompare(b);

const ARTIFICER = new Set(ARTIFICER_SPELLS);

/** The spell keys a class can learn or prepare, cantrips first, up to `maxLevel` (Eldritch Knights and
 *  Arcane Tricksters: use 'wizard'; the artificer's list is its own table, shared/spells/artificer.ts). */
export function classSpells(cls: CasterClass, maxLevel = 9): string[] {
  const on = cls === 'artificer' ? (k: string) => ARTIFICER.has(k) : (k: string) => ALL_SPELLS[k].classes.includes(cls);
  return Object.keys(ALL_SPELLS).filter(k => on(k) && ALL_SPELLS[k].lvl <= maxLevel).sort(byLevel);
}

/** Cantrip damage dice multiply at levels 5, 11, 17. */
export const cantripScale = (level: number) => (level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1);

/** Multiplies every die count: "1d10+2" x2 -> "2d10+2". */
export const scaleDice = (expr: string, f: number) => (f === 1 ? expr : expr.replace(/(\d*)d(\d+)/g, (_m, n, s) => `${(Number(n) || 1) * f}d${s}`));

/** "3d6" + "2d6" -> "5d6"; different dice are appended ("1d8+3" + "1d6" -> "1d8+3+1d6"). */
export function addDice(a: string, b: string) {
  if (!b) return a;
  const m = /^(\d*)d(\d+)$/.exec(b);
  if (m) {
    const re = new RegExp(`(^|[+-])(\\d*)d${m[2]}(?!\\d)`);
    if (re.test(a)) return a.replace(re, (_x, sign, n) => `${sign}${(Number(n) || 1) + (Number(m[1]) || 1)}d${m[2]}`);
  }
  return `${a}+${b}`;
}

/** Slot levels above the spell's own that count for its upcast bonus (Spiritual Weapon: every 2). */
const steps = (sp: SpellDef, slot: number) => Math.floor(Math.max(0, slot - sp.lvl) / (sp.up?.every || 1));

/** The damage (or healing) dice of a spell cast with `slot` by a caster of character level `level`. */
export function spellDice(sp: SpellDef, slot: number, level: number, dice = sp.dmg || '') {
  if (!dice) return '';
  if (sp.lvl === 0) return sp.beams || sp.flat ? dice : scaleDice(dice, cantripScale(level));
  const n = steps(sp, slot);
  if (!n || !sp.up?.dmg) return dice;
  return addDice(dice, /^\d+$/.test(sp.up.dmg) ? String(Number(sp.up.dmg) * n) : scaleDice(sp.up.dmg, n)); // Heal: +10 a level
}

/** Targets / rays / darts / beams for that slot and level. */
export function spellCount(sp: SpellDef, slot: number, level: number) {
  if (sp.beams) return cantripScale(level);
  return (sp.count || 1) + steps(sp, slot) * (sp.up?.count || 0);
}

/** Does a higher slot change anything for this spell? (Only then the bar asks which slot.) */
export const upcasts = (sp: SpellDef) => !!sp.up && sp.lvl > 0;
