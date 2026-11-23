// The shape of a spell and a compact row helper for the data files (level0.ts .. level6.ts).
// Names and descriptions are not here: they are translation keys `sp.<key>` / `sp.<key>.text` in
// shared/i18n/spells.en.ts and spells.de.ts. Mechanics are resolved by server/rules/spells.ts.
import type { Ability } from '../types.ts';

/** How the engine resolves a spell. 'util' = the DM narrates; the cast is logged with its description. */
export type SpellKind = 'atk' | 'save' | 'auto' | 'heal' | 'buff' | 'mark' | 'area' | 'move' | 'util';
export type Shape = 'circle' | 'cone' | 'line' | 'cube';
export type School = 'abj' | 'con' | 'div' | 'enc' | 'evo' | 'ill' | 'nec' | 'tra';
/** The eight PHB spellcasting classes (Eldritch Knights and Arcane Tricksters use the wizard list). */
export type CasterClass = 'bard' | 'cleric' | 'druid' | 'paladin' | 'ranger' | 'sorcerer' | 'warlock' | 'wizard';
export type CastTime = 'action' | 'bonus' | 'reaction' | '1m' | '10m' | '1h' | '8h' | '24h';

export interface SpellDef {
  lvl: number;
  kind: SpellKind;
  school: School;
  time: CastTime;
  ritual?: boolean;
  range?: number; // ft; 0 = self, 5 = touch (see `touch`); undefined = self
  touch?: boolean;
  comp: string; // "V,S,M"
  dur: string; // "inst", "1r", "1m", "10m", "1h", "2h", "8h", "24h", "7d", "10d", "30d", "perm", "special"
  rounds: number; // the duration in rounds (0 = instantaneous)
  conc?: boolean;
  classes: CasterClass[];
  bonus?: boolean; // = time 'bonus' (kept for older readers)
  reaction?: boolean; // = time 'reaction'
  // --- mechanics
  dmg?: string; // dice; cantrips scale it at levels 5/11/17
  type?: string; // damage type
  save?: Ability;
  half?: boolean; // half damage on a save
  hurt?: string; // Toll the Dead: the bigger die against a wounded target
  count?: number; // targets, rays, darts
  beams?: boolean; // Eldritch Blast: one beam per cantrip tier, each its own attack
  cond?: string; // condition(s) on a failed save / a hit / the buffed creature, "a,b" for several
  repeat?: Ability; // the condition's creature saves again at the end of each of its turns
  shape?: Shape;
  size?: number;
  width?: number; // a line's width in ft (default 5: Gust of Wind 10)
  near?: number; // the other targets must be within this many ft of the first (Acid Splash 5, Chain Lightning 30)
  sphere?: number; // all targets inside one sphere of this radius in ft (Mass Cure Wounds 30)
  origin?: 'self' | 'point';
  self?: boolean; // marks on the caster (Divine Favor, smites)
  once?: boolean; // the mark ends after the first hit it adds damage to (smites)
  weaponOnly?: boolean;
  dice?: string; // mark damage
  mod?: boolean; // add the casting modifier to the damage
  noMod?: boolean; // healing without the casting modifier
  temp?: string; // temporary HP (False Life, Armor of Agathys)
  maxHp?: number; // Aid: max and current HP up
  cures?: string[]; // conditions it ends (Lesser Restoration; on a heal too: Heal)
  drain?: boolean; // heals the caster by half the damage (Vampiric Touch)
  tick?: string; // damage on each failed repeat save (Phantasmal Killer; type = `type`, upcast by up.dmg)
  noKill?: boolean; // its damage leaves the target at 1 HP at least (Harm)
  pool?: boolean; // Sleep, Color Spray: rolled HP worth of creatures, weakest first
  again?: 'action' | 'bonus'; // while it lasts the caster repeats the attack/effect for this cost, no slot
  noFirst?: boolean; // the cast itself only sets it up (Flame Blade); the effect comes with `again`
  aura?: number; // ft around the caster: foes starting their turn there save (Spirit Guardians)
  special?: 'shield' | 'rebuke' | 'dispel' | 'revivify' | 'counter';
  foes?: boolean; // an area that only touches the caster's foes (with `count`: at most that many, Slow)
  up?: { dmg?: string; count?: number; every?: number; hp?: number; temp?: number }; // per slot level above
}

export type Row = Partial<Omit<SpellDef, 'lvl' | 'kind' | 'school' | 'time' | 'comp' | 'dur' | 'rounds' | 'classes'>>;

const ROUNDS: Record<string, number> = { inst: 0, '1r': 1, '1m': 10, '10m': 100, '1h': 600, '8h': 4800, '2h': 1200, '24h': 14400, '7d': 100800, '10d': 144000, '30d': 432000, perm: 1e9, special: 1e9 };
const CLS: Record<string, CasterClass> = { B: 'bard', C: 'cleric', D: 'druid', P: 'paladin', R: 'ranger', S: 'sorcerer', K: 'warlock', W: 'wizard' };
const TIME: Record<string, CastTime> = { A: 'action', B: 'bonus', R: 'reaction', '1m': '1m', '10m': '10m', '1h': '1h', '8h': '8h', '24h': '24h' };

/**
 * One spell: `time` A/B/R/1m/10m/1h with "+r" for a ritual; `range` in ft or 'self'/'touch'; `dur` with a
 * leading "C" for concentration ("C1m"); `cls` letters B C D P R S K(warlock) W.
 */
export function spell(lvl: number, kind: SpellKind, school: School, time: string, range: number | 'self' | 'touch', comp: string, dur: string, cls: string, o: Row = {}): SpellDef {
  const [t, r] = time.split('+');
  const conc = dur.startsWith('C');
  const d = conc ? dur.slice(1) : dur;
  if (!(d in ROUNDS) || !TIME[t]) throw new Error(`bad spell row: ${time} ${dur}`);
  return {
    lvl, kind, school, time: TIME[t], comp: comp.split('').join(','), dur: d, rounds: ROUNDS[d], classes: cls.split('').map(x => CLS[x]),
    ...(r ? { ritual: true } : {}),
    ...(conc ? { conc: true } : {}),
    ...(t === 'B' ? { bonus: true } : t === 'R' ? { reaction: true } : {}),
    ...(range === 'self' ? { range: 0 } : range === 'touch' ? { range: 5, touch: true } : { range }),
    ...o,
  };
}
