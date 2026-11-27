// The class contract: everything the rules, the action bar, the sheet and the level-up / character
// creation screens need to know about a PHB class. One file per class (shared/classes/<id>.ts) exports a
// ClassDef; index.ts collects them. Server-side behaviour lives in server/rules/classes/<id>.ts.
// How to add or finish a class: docs/classes.md.
//
// These files may only import types, ./common.ts and ../i18n/msg.ts: en.ts imports them for their
// dictionaries, so anything that imports the dictionaries back would be an import cycle.
import type { Ability, Character, Sheet } from '../types.ts';

export type ClassId = 'barbarian' | 'bard' | 'cleric' | 'druid' | 'fighter' | 'monk' | 'paladin' | 'ranger' | 'rogue' | 'sorcerer' | 'warlock' | 'wizard' | 'artificer';
// the 12 PHB classes, then the Artificer (Tasha's Cauldron of Everything)
export const CLASS_IDS: ClassId[] = ['barbarian', 'bard', 'cleric', 'druid', 'fighter', 'monk', 'paladin', 'ranger', 'rogue', 'sorcerer', 'warlock', 'wizard', 'artificer'];

export type Recovery = 'short' | 'long';
export type Cost = 'action' | 'bonus' | 'reaction' | 'free';
export type Target = 'none' | 'self' | 'token' | 'area';

/** Something the level-up screen offers (Fighting Style, Expertise, Favored Enemy...). The pick is saved
 *  in Sheet.choices[<feature id>]: a string when count is 1, else a string[]. Option labels are the keys
 *  `${key}.${option}` (e.g. key 'skill' -> 'skill.stealth', key 'style' -> 'style.defense'). */
export interface Choice {
  count: number;
  options: string[];
  key: string;
  /** What a pick does to the sheet (character creation / level-up, shared/create.ts): 'skill' = proficiency,
   *  'expertise' = expertise in a proficient skill, 'skill+expertise' = both (Blessings of Knowledge).
   *  Unset: skill picks of a feature whose id starts with 'expertise' give expertise, other skill picks
   *  proficiency; any other key changes nothing but Sheet.choices. */
  grants?: 'skill' | 'expertise' | 'skill+expertise';
}

/** One entry of a feature's menu on the bar: name (and nameMsg), a short hint line (a msg). */
export interface PickOption {
  id: string;
  name: string;
  nameMsg?: string;
  hint?: string;
}

/** A class or subclass feature. Name key `hb.<id>`, text key `hb.<id>.text` (in the class's dictionaries). */
export interface ClassFeature {
  id: string; // unique across all classes (the hotbar entry is `feat:<id>`, uses are counted in Character.resources[id])
  name: string; // English (the AI, logs, matching named features on NPC sheets)
  level: number; // class level it comes at
  cost?: Cost; // set = it gets an entry on the action bar; unset = sheet only
  target?: Target; // default 'self'
  ally?: boolean; // meant for allies
  rangeFt?: number; // reach of a 'token' feature (default 5: the user walks next to the target first)
  max?: (level: number, c: Character) => number; // uses (Lay on Hands: the pool)
  pool?: (level: number, c: Character) => { left: number; max: number }; // the uses the bar shows when `max` comes from a shared pool (ki)
  blocked?: (c: Character) => string | undefined; // why it can't be used right now (a msg; the bar greys it out: Second Wind at full HP)
  rest?: Recovery; // when the uses come back (a long rest restores everything)
  passive?: boolean; // on the bar only as information ("added by itself")
  peace?: string; // only outside a fight (rituals, an hour of work): the refusal key, shown on the bar during one
  text?: (level: number) => string; // a shared/i18n message: msg(key hb.<id>.text, params)
  choices?: Choice;
  picks?: (c: Character) => PickOption[] | undefined; // a "which one?" menu on the bar (Wild Shape forms); the pick is sent as `item`; undefined = no menu right now
  when?: (c: Character) => boolean; // only with this pick (an invocation, a pact boon); the feature exists only when true
  granted?: (c: Character) => boolean; // had whatever the class, level and subclass: a feat's pick (Martial Adept's maneuvers, Eldritch Adept's invocation)
  gain?: (sh: Sheet) => void; // changes the sheet once, at the level-up that brings the feature, before saves / skills / attacks are derived (Primal Champion: +4 STR and CON; Diamond Soul: every save)
}

export interface Spellcasting {
  ability: Ability;
  kind: 'full' | 'half' | 'third' | 'pact' | 'artificer'; // slot table (common.ts slotsFor; 'artificer': half caster rounded up, slots from level 1)
  list: string; // spell list id: shared/spells classSpells(list) (= the class id; EK / AT: 'wizard')
  cantrips: (level: number) => number; // cantrips known at this class level
  known?: (level: number) => number; // spells known (bard, ranger, sorcerer, warlock, EK, AT); wizard: spells in the book
  prepared?: (level: number, abilityMod: number) => number; // spells prepared each day (cleric, druid, paladin, wizard)
  ritual?: boolean; // can cast ritual spells as rituals
  schools?: string[]; // spells known (not cantrips) must be of these schools (shared/spells School: AT 'enc','ill')
  anySchool?: (level: number) => number; // ...except this many, which may be of any school
  always?: string[]; // cantrips always known, counted in `cantrips` (AT: mage hand)
}

export interface SubclassDef {
  id: string; // unique across all classes; name key `sub.<id>`
  name: string;
  features: ClassFeature[];
  spells?: Record<number, string[]>; // always prepared / known extra spells by class level (domain, oath spells)
  pickSpells?: (sh: Sheet) => Record<number, string[]>; // the same, decided by a pick (Circle of the Land: terrain, bonus cantrip)
  expanded?: string[]; // spells added to the class's list, still to be learned (warlock patrons)
  spellcasting?: Spellcasting; // Eldritch Knight, Arcane Trickster
  hpPerLevel?: number; // extra max HP per class level (Draconic Resilience: 1); maxHpAt adds it
  profs?: { armor?: string[]; weapons?: string[]; tools?: string[] }; // bonus proficiencies on top of the class's (War Domain: heavy, martial)
}

export interface ClassDef {
  id: ClassId; // name key `cls.<id>`
  name: string;
  hitDie: number; // 12 = d12
  primary: Ability[];
  saves: Ability[];
  armor: string[]; // 'light' | 'medium' | 'heavy' | 'shields'; label key `prof.<x>`
  weapons: string[]; // 'simple' | 'martial' | a weapon ('rapier'); label key `prof.<x>`
  tools: string[]; // 'thieves-tools', 'instrument' (one entry per pick); label key `prof.<x>`
  skills: { count: number; from: string[] }; // skill keys (shared/spells.ts SKILLS)
  equipment: string[][]; // starting equipment: each row is one pick between options (one option = fixed)
  spellcasting?: Spellcasting;
  dcAbility?: Ability; // the ability of the class's own save DCs when it has no spellcasting (monk: Ki)
  unarmedDie?: (level: number) => string; // Martial Arts: 'd4' (unarmed strikes also use the better of STR/DEX)
  // derived stats for creatures of this class (shared, so the sheet, the bar and the engine agree):
  ac?: (c: Character, ac: number) => number; // AC from the sheet's (Unarmored Defense); see acOf in shared/spells.ts
  speed?: (c: Character, ft: number) => number; // speed from the sheet's (Fast Movement, Unarmored Movement); speedOf
  spellRange?: (c: Character, key: string, ft: number) => number; // a spell's range in ft (Eldritch Spear); rangeOf
  // spells the class casts without a slot, like a creature's innate ones (shared/spells.ts innateOf): `per` uses
  // a long rest (0 = at will), cast at the spell's own level. Warlock: at-will invocations, Mystic Arcanum
  innate?: (sh: Sheet) => { per: number; spells: string[] }[];
  subclassLevel: number;
  subclasses: SubclassDef[];
  features: ClassFeature[];
  en: Record<string, string>; // this class's texts (feature names `hb.<id>`, `cls.<id>`, `sub.<id>`, options...)
  de: Record<string, string>; // German, same keys (tests/i18n.test.ts checks)
}
