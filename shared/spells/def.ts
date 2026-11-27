// The shape of a spell and a compact row helper for the data files (level0.ts .. level9.ts).
// Names and descriptions are not here: they are translation keys `sp.<key>` / `sp.<key>.text` in
// shared/i18n/spells.en.ts and spells.de.ts. Mechanics are resolved by server/rules/spells.ts.
import type { Ability } from '../types.ts';

/** How the engine resolves a spell. 'util' = the DM narrates; the cast is logged with its description. */
export type SpellKind = 'atk' | 'save' | 'auto' | 'heal' | 'buff' | 'mark' | 'area' | 'move' | 'util';
export type Shape = 'circle' | 'cone' | 'line' | 'cube' | 'wall'; // wall: across the aim, centred on the aimed square
export type School = 'abj' | 'con' | 'div' | 'enc' | 'evo' | 'ill' | 'nec' | 'tra';
/** The eight PHB spellcasting classes (Eldritch Knights and Arcane Tricksters use the wizard list), and the
 *  artificer (TCE), whose list is its own table (shared/spells/artificer.ts), not a letter in the rows. */
export type CasterClass = 'bard' | 'cleric' | 'druid' | 'paladin' | 'ranger' | 'sorcerer' | 'warlock' | 'wizard' | 'artificer';
export type CastTime = 'action' | 'bonus' | 'reaction' | '1m' | '10m' | '1h' | '8h' | '12h' | '24h';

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
  pool?: boolean; // Sleep, Color Spray: rolled HP worth of creatures, weakest first; a heal (Mass Heal): the amount is shared out
  hpMax?: number; // creatures with more current HP are unaffected (Power Word Stun 150, Power Word Kill 100)
  slay?: boolean; // a creature it affects dies, a PC too (Power Word Kill; Death Ward still holds)
  again?: 'action' | 'bonus'; // while it lasts the caster repeats the attack/effect for this cost, no slot
  noFirst?: boolean; // the cast itself only sets it up (Flame Blade); the effect comes with `again`
  aura?: number; // ft around the caster: foes starting their turn there save (Spirit Guardians)
  special?: 'shield' | 'rebuke' | 'dispel' | 'revivify' | 'counter';
  foes?: boolean; // an area that only touches the caster's foes (with `count`: at most that many, Slow)
  up?: { dmg?: string; count?: number; every?: number; hp?: number; temp?: number; size?: number }; // per slot level above (size: ft more radius, Confusion)
  zone?: Zone; // the area stays on the map while the spell lasts (server/rules/zones.ts)
  escape?: 'str' | 'strdex' | 'int' | 'wis' | 'scrape'; // the held creature's action ends it for that creature: a STR (or STR/DEX) check, an Investigation check (Phantasmal Force), a WIS save (Otto's Irresistible Dance), no roll at all (Tasha's Caustic Brew: scraped off)
  // --- timing and riders (server/rules/spells.ts)
  until?: 'end'; // a 1-round spell lasts until the end of the caster's next turn (Color Spray, Guiding Bolt, Blade Ward)
  timed?: 'start' | 'end' | 'tstart' | 'tend'; // its condition ends at the start/end of the caster's next turn (t: the target's)
  rider?: Ability; // an attack's condition also needs a failed save of this ability (Ray of Sickness: CON)
  melee?: boolean; // a melee spell attack whatever the range (Thorn Whip); marks: only melee weapon hits (smites)
  ranged?: boolean; // marks: only ranged weapon hits (Hail of Thorns, Lightning Arrow)
  push?: number; // ft a failed save or a hit pushes the creature away (negative: pulls it closer)
  repeatDmg?: string; // `again` deals this automatically, no attack roll (Witch Bolt: 1d12)
  onHit?: OnHit; // a mark's rider when its weapon hit lands (smites)
  unseen?: boolean; // the repeat save only comes out of the caster's sight (Fear)
  sight?: boolean; // "a creature you can see": every target must be seen by the caster (shared/spells/sight.ts)
  tally?: string; // repeat saves are counted: three successes end it, three failures bring this condition (Flesh to Stone)
  beasts?: true | 'dull'; // only beasts are affected ('dull': with INT 3 or less, Animal Friendship)
  living?: boolean; // heals neither undead nor constructs (Prayer of Healing)
  broken?: 'damage' | 'save' | 'adv'; // damage ends it on that creature, or gives a new save (adv: with advantage)
  split?: { dice: string; type: string }; // the part of `dmg` of another damage type, rolled and resisted apart (Ice Storm; 'pick' = the chosen one)
  dust?: boolean; // a creature it drops to 0 HP is dead, a PC too (Disintegrate)
  drainMax?: boolean; // the hit point maximum drops by the damage for an hour (Harm)
  fightAdv?: boolean; // the target saves with advantage while the caster's side fights it (Charm Person)
  quiver?: boolean; // `again` makes two ranged weapon attacks (Swift Quiver)
  allies?: boolean; // a zone that only touches the caster and its allies (Circle of Power, Aura of Life)
  knock?: boolean; // opens the nearest locked door in range (Knock)
  picks?: string[]; // options to choose when casting (the bar's "which one?" menu, sent as `item`); the first is the default
  pickAs?: 'type' | 'cond' | 'cures'; // what the pick sets: the damage type, the condition (through pickCond), what it cures
  pickCond?: Record<string, string>; // pick -> condition (Enlarge/Reduce: reduce -> reduced)
  // --- control, bodies and riders (server/rules/control.ts)
  willing?: boolean; // creatures not hostile to the caster don't save: they take it (Levitate, Polymorph, Enlarge/Reduce)
  pickTemp?: Record<string, string>; // pick -> temporary HP dice (Enhance Ability, Bear's Endurance: con -> 2d6)
  minInt?: number; // creatures with a lower INT score are unaffected (Tasha's Hideous Laughter: 5)
  humanoid?: boolean; // only humanoids (Crown of Madness, Dominate Person): a known other type is unaffected
  notUndead?: boolean; // undead are unaffected (Hold Monster)
  longer?: Record<number, number>; // slot level -> duration in rounds from that slot up (Hex 3: 8 hours, Dominate Beast 5: 10 minutes)
  later?: string; // more damage at the end of the target's next turn after a hit (Melf's Acid Arrow 2d4; upcast by up.dmg)
  missHalf?: boolean; // a missed attack still deals half the damage (Melf's Acid Arrow)
  turnDmg?: string; // damage at the start of each of the held creature's turns (Phantasmal Force)
  metal?: boolean; // the target must hold or wear metal; it saves (CON) or drops it, else disadvantage (Heat Metal)
  keep?: boolean; // the caster's action each turn keeps it going, else it ends at the end of the caster's turn (Crown of Madness)
  flee?: boolean; // a failed save makes the creature spend its reaction moving away from the caster (Dissonant Whispers)
  control?: 'dominate' | 'polymorph' | 'banish' | 'sphere' | 'size' | 'weapon' | 'vine' | 'summon'; // server/rules/control.ts
  summon?: Summon; // creatures it brings (control 'summon')
  passenger?: boolean; // a teleport that takes one willing creature within 5 ft along (Dimension Door)
  obscure?: 'dark' | 'fog' | 'silence'; // a zone that hides what is inside or behind it (Darkness, Fog Cloud) or silences it (Silence)
  globe?: boolean; // a zone that stops spells of a lower level cast from outside (Globe of Invulnerability: below 6th, +1 a slot)
  shell?: boolean; // a zone around the caster that creatures other than undead and constructs can't enter (Antilife Shell)
  difficult?: boolean; // its zone is difficult terrain (Spike Growth, Web, Grease, Entangle, Sleet Storm)
  item?: { name: string; n: number }; // creates items in the caster's inventory (Goodberry: 10 berries)
  // --- Xanathar's / Tasha's (shared/spells/xge-tce.ts)
  blade?: 'boom' | 'leap'; // a melee weapon attack with the caster's weapon plus the spell (Booming Blade, Green-Flame Blade)
  flat?: boolean; // a cantrip whose dice don't grow at levels 5/11/17 (Magic Stone)
  shots?: number; // uses before it ends: `again` throws (Magic Stone 3), a mark's hits (Flame Arrows 12; up.count more a slot)
  lure?: boolean; // a failed save pulls the creature (`push`), and only then, within 5 ft, it takes the damage (Lightning Lure)
}

/** Creatures a summoning spell brings: `from` = where to pick them (shared/summons.ts groups, or library ids),
 *  `cr` = the highest CR, `n` = how many, `up` = slot -> highest CR from that slot up, `more` = slot -> count
 *  multiplier from that slot up, `stay` = they stay when the spell ends (Animate Dead: they turn on everyone). */
export interface Summon {
  from: string;
  cr: number;
  n?: number;
  up?: Record<number, number>;
  more?: Record<number, number>;
  stay?: boolean;
  spirit?: boolean; // its stat block grows with the slot level (Tasha's: Summon Construct; shared/summons.ts spiritTemplate)
}

/** What a smite does once its weapon hit lands. */
export interface OnHit {
  save?: Ability; // the target saves against `cond`, `push`, `prone`
  cond?: string;
  push?: number;
  prone?: boolean;
  timed?: boolean; // the condition lasts until the end of the target's next turn (Staggering Smite)
  repeat?: Ability; // a save at the end of each of its turns ends the condition (Blinding Smite)
  stays?: boolean; // the spell goes on after the hit (concentration): the condition lasts with it
  burn?: string; // damage at the start of each of the target's turns (Searing Smite, Ensnaring Strike)
  burnSave?: Ability; // ... unless it saves, which ends the spell (Searing Smite: CON)
  burnType?: string;
  banish?: number; // a target left at this many HP or fewer is banished (Banishing Smite: 50)
  reveal?: boolean; // an invisible target becomes visible (Branding Smite)
  burst?: { ft: number; dice: string; save: Ability; type: string; self?: boolean }; // creatures near the target save (self: the target too)
  replace?: boolean; // the mark's dice replace the weapon damage (Lightning Arrow)
}

/** A different effect of a zone at one moment (no `save` = it simply happens). */
export interface ZoneHit {
  dmg?: string;
  type?: string;
  save?: Ability;
  half?: boolean;
}

/** A spell area that stays: when the spell's own effect (dmg, type, save, half, cond) hits a creature inside. */
export interface Zone {
  on: ('cast' | 'enter' | 'start' | 'end')[]; // cast = everyone inside when it appears; enter = the first time on a turn
  enter?: ZoneHit; // entering does this instead (Wall of Ice, Wall of Thorns)
  end?: ZoneHit; // ending a turn inside (or within `near`) does this too (Hunger of Hadar's acid, Wall of Fire)
  near?: number; // ft around the area that count for ending a turn (Wall of Fire 10, Flaming Sphere 5)
  follow?: boolean; // centred on the caster (Spirit Guardians); else where it was aimed
  move?: string; // damage dice for every 5 ft a creature moves inside (Spike Growth)
  inside?: string; // a condition only while inside (Hunger of Hadar: blinded; Spirit Guardians: half speed)
  conc?: boolean; // a concentrating creature starting its turn inside saves (CON) or loses it (Sleet Storm)
  drift?: number; // ft it rolls away from the caster at the start of the caster's turns (Cloudkill)
  lose?: boolean; // a failed save costs the creature that turn's action (Stinking Cloud)
  pool?: number; // the damage it can deal in all before it vanishes (Guardian of Faith)
  held?: boolean; // a creature it already holds takes the damage at its turn start without a save (Black Tentacles)
  shift?: number; // ft the caster may move it with `again` (Moonbeam 60, Flaming Sphere 30)
  ram?: boolean; // moved onto a creature, that creature saves against it (Flaming Sphere)
  quiet?: boolean; // moving it (`again`) hits nobody by itself (Gust of Wind: a new direction)
  wind?: boolean; // moving toward the caster inside it costs double (Gust of Wind)
  once?: boolean; // a trap: the first creature it touches springs it, then only its hold on that creature stays (Snare)
}

export type Row = Partial<Omit<SpellDef, 'lvl' | 'kind' | 'school' | 'time' | 'comp' | 'dur' | 'rounds' | 'classes'>>;

const ROUNDS: Record<string, number> = { inst: 0, '1r': 1, '1m': 10, '10m': 100, '1h': 600, '8h': 4800, '2h': 1200, '24h': 14400, '7d': 100800, '10d': 144000, '30d': 432000, perm: 1e9, special: 1e9 };
const CLS: Record<string, CasterClass> = { B: 'bard', C: 'cleric', D: 'druid', P: 'paladin', R: 'ranger', S: 'sorcerer', K: 'warlock', W: 'wizard' };
const TIME: Record<string, CastTime> = { A: 'action', B: 'bonus', R: 'reaction', '1m': '1m', '10m': '10m', '1h': '1h', '8h': '8h', '12h': '12h', '24h': '24h' };

/**
 * One spell: `time` A/B/R/1m/10m/1h/8h/12h/24h with "+r" for a ritual; `range` in ft or 'self'/'touch'; `dur` with a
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
