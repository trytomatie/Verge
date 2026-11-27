// Small pieces several classes share: ability modifier, "value by level" tables, spell slot tables,
// fighting styles, proficiency labels. No imports from the rest of shared/ (see types.ts).
import type { Ability, Character, Sheet } from '../types.ts';
import { msg } from '../i18n/msg.ts';
import type { Choice, ClassFeature, ClassId, PickOption } from './types.ts';

/** A feature in one line: feat('danger-sense', 'Danger Sense', 2, { passive: true }). */
export const feat = (id: string, name: string, level: number, o: Partial<ClassFeature> = {}): ClassFeature => ({ id, name, level, ...o });

/** The picks of a feat on a sheet (Sheet.feats, shared/feats.ts): Fighting Initiate's style, Martial Adept's
 *  maneuvers, Metamagic Adept's options, Eldritch Adept's invocation. The class readers add them to their own. */
export const featPicks = (sh: Pick<Sheet, 'feats'>, id: string, choice: string): string[] => sh.feats?.find(f => f.id === id)?.picks?.[choice] || [];

/** Skill key -> its ability (re-exported by shared/spells.ts). */
export const SKILLS: Record<string, Ability> = {
  acrobatics: 'dex', animal_handling: 'wis', arcana: 'int', athletics: 'str', deception: 'cha', history: 'int', insight: 'wis',
  intimidation: 'cha', investigation: 'int', medicine: 'wis', nature: 'int', perception: 'wis', performance: 'cha', persuasion: 'cha',
  religion: 'int', sleight_of_hand: 'dex', stealth: 'dex', survival: 'wis',
};
export const SKILL_KEYS = Object.keys(SKILLS);
// Natural Explorer (ranger) and Circle of the Land (druid); label key `terrain.<x>`
export const TERRAINS = ['arctic', 'coast', 'desert', 'forest', 'grassland', 'mountain', 'swamp', 'underdark'];

/* ------------------------------------------------------------------ multiclassing */

/** One class of a character: its level in that class and its subclass. */
export interface ClassLevel {
  id: ClassId;
  level: number;
  subclass?: string;
}
type ClassSheet = Pick<Sheet, 'classes' | 'classId' | 'level' | 'subclass'>;

/** Every class of a sheet with its level (Sheet.classes when multiclassed, else the one class at the sheet's level).
 *  Empty for sheets without a class id (NPCs: statsOf reads their cls text). */
export function classLevels(sh: ClassSheet): ClassLevel[] {
  if (sh.classes && sh.classes.length > 1) return sh.classes;
  return sh.classId ? [{ id: sh.classId, level: Math.max(1, Math.min(20, sh.level || 1)), subclass: sh.subclass }] : [];
}
/** The sheet's level in one class; 0 when it doesn't have that class. */
export const levelIn = (sh: ClassSheet, cls: ClassId) => classLevels(sh).find(e => e.id === cls)?.level || 0;
/** The level a class's feature works at: the level in that class, else (a feature named on an NPC sheet or brought
 *  by a feat) the character level. The same as sh.level for single-class sheets. */
export const classLevel = (sh: ClassSheet, cls: ClassId) => levelIn(sh, cls) || Math.max(1, sh.level || 1);
/** Has this subclass (in any of its classes). */
export const hasSubclass = (sh: ClassSheet, sub: string) => sh.subclass === sub || classLevels(sh).some(e => e.subclass === sub);
/** A multiclassed sheet (two or more classes). */
export const isMulti = (sh: ClassSheet) => classLevels(sh).length > 1;

type CasterKind = 'full' | 'half' | 'third' | 'pact' | 'artificer';
/** Spell slots of a multiclassed spellcaster (PHB p. 164): full caster levels + half of paladin / ranger levels
 *  (rounded down) + a third of Eldritch Knight / Arcane Trickster levels (down) + half of artificer levels (up), on the
 *  full caster table. One spellcasting class alone uses its own table. Pact Magic slots are added at their own level. */
export function multiSlots(parts: { kind?: CasterKind; level: number }[]): number[] {
  const casters = parts.filter(p => p.kind && p.kind !== 'pact');
  let out: number[] = [];
  if (casters.length === 1) out = slotsFor(casters[0].kind!, casters[0].level);
  else if (casters.length > 1) {
    const cl = casters.reduce((n, p) => n + (p.kind === 'full' ? p.level : p.kind === 'half' ? Math.floor(p.level / 2) : p.kind === 'third' ? Math.floor(p.level / 3) : Math.ceil(p.level / 2)), 0);
    out = cl ? slotsFor('full', cl) : [];
  }
  const pact = parts.find(p => p.kind === 'pact');
  if (pact) {
    // shortcut: Pact Magic slots join the pool at their level (both kinds cast any of the character's spells, PHB); a short
    // rest gives back up to that many slots of that level (warlock rest), whichever pool they were spent from
    const ps = slotsFor('pact', pact.level), lvl = ps.length;
    out = Array.from({ length: Math.max(out.length, lvl) }, (_, i) => (out[i] || 0) + (i === lvl - 1 ? ps[i] : 0));
  }
  return out;
}

/** Multiclassing prerequisites (PHB p. 163; artificer: TCE): each group needs 13 in one of its abilities (fighter: STR
 *  or DEX; monk: DEX and WIS). A character needs them for its current classes and the new one. */
export const MULTI_REQ: Record<ClassId, Ability[][]> = {
  barbarian: [['str']], bard: [['cha']], cleric: [['wis']], druid: [['wis']], fighter: [['str', 'dex']], monk: [['dex'], ['wis']],
  paladin: [['str'], ['cha']], ranger: [['dex'], ['wis']], rogue: [['dex']], sorcerer: [['cha']], warlock: [['cha']], wizard: [['int']], artificer: [['int']],
};
/** The abilities a class still needs for multiclassing (empty = it may). */
export const multiMissing = (ab: Record<Ability, number>, cls: ClassId): Ability[][] => MULTI_REQ[cls].filter(g => !g.some(a => (ab[a] || 0) >= 13));
/** Proficiencies a class gives when a character multiclasses into it (PHB p. 164; TCE): far fewer than at level 1, no
 *  saving throws. `skills`: that many skill picks (from `from`, else any skill). */
export const MULTI_PROFS: Record<ClassId, { armor?: string[]; weapons?: string[]; tools?: string[]; skills?: number; from?: string[] }> = {
  barbarian: { armor: ['shields'], weapons: ['simple', 'martial'] },
  bard: { armor: ['light'], skills: 1, tools: ['instrument'] },
  cleric: { armor: ['light', 'medium', 'shields'] },
  druid: { armor: ['light', 'medium', 'shields'] },
  fighter: { armor: ['light', 'medium', 'shields'], weapons: ['simple', 'martial'] },
  monk: { weapons: ['simple', 'shortsword'] },
  paladin: { armor: ['light', 'medium', 'shields'], weapons: ['simple', 'martial'] },
  ranger: { armor: ['light', 'medium', 'shields'], weapons: ['simple', 'martial'], skills: 1, from: ['animal_handling', 'athletics', 'insight', 'investigation', 'nature', 'perception', 'stealth', 'survival'] },
  rogue: { armor: ['light'], skills: 1, tools: ['thieves-tools'], from: ['acrobatics', 'athletics', 'deception', 'insight', 'intimidation', 'investigation', 'perception', 'performance', 'persuasion', 'sleight_of_hand', 'stealth'] },
  sorcerer: {},
  warlock: { armor: ['light'], weapons: ['simple'] },
  wizard: {},
  artificer: { armor: ['light', 'medium', 'shields'], tools: ['thieves-tools', 'tinkers-tools'] },
};

/** Each class's caster kind (the class data's spellcasting.kind; here too because common.ts can't read the registry),
 *  and the subclasses that bring spellcasting (Eldritch Knight, Arcane Trickster). tests/classes/multiclass.test.ts checks. */
export const CASTER_KIND: Partial<Record<ClassId, CasterKind>> = { bard: 'full', cleric: 'full', druid: 'full', sorcerer: 'full', wizard: 'full', paladin: 'half', ranger: 'half', warlock: 'pact', artificer: 'artificer' };
export const THIRD_CASTERS = ['eldritch-knight', 'arcane-trickster'];
/** Max spell slots of a sheet: Sheet.slots (creatures), else the class tables (multiSlots for several classes). */
export function sheetSlots(sh: Pick<Sheet, 'classes' | 'classId' | 'level' | 'subclass' | 'slots'>): number[] {
  if (sh.slots) return sh.slots;
  return multiSlots(classLevels(sh).map(e => ({ kind: CASTER_KIND[e.id] || (THIRD_CASTERS.includes(e.subclass || '') ? 'third' : undefined), level: e.level })));
}

export const mod = (score: number) => Math.floor(((Number.isFinite(score) ? score : 10) - 10) / 2);
export const profBonus = (level: number) => 2 + Math.floor((Math.max(1, level) - 1) / 4);

/** A value that steps up at some levels: at({ 1: 2, 4: 3, 10: 4 })(5) = 3; 0 before the first level. */
export const at = (steps: Record<number, number>) => (level: number) => {
  let v = 0;
  for (const [l, n] of Object.entries(steps)) if (level >= Number(l)) v = n;
  return v;
};

// Full caster slots by caster level (PHB p. 113 etc.), index 0 = 1st-level slots.
const FULL: number[][] = [
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

/** Max spell slots per slot level (index 0 = 1st) for a caster kind at a class level. Pact Magic: all slots
 *  are of one level, so the array has zeros below it (the engine spends the lowest free slot >= the spell). */
export function slotsFor(kind: 'full' | 'half' | 'third' | 'pact' | 'artificer', level: number): number[] {
  const L = Math.max(1, Math.min(20, level));
  if (kind === 'pact') {
    const out = Array(Math.min(5, Math.ceil(L / 2))).fill(0);
    out[out.length - 1] = L === 1 ? 1 : L < 11 ? 2 : L < 17 ? 3 : 4;
    return out;
  }
  // the artificer is a half caster rounded up: slots from level 1 (TCE), caster level = half its level rounded up
  const cl = kind === 'full' ? L : kind === 'artificer' ? Math.ceil(L / 2) : kind === 'half' ? (L >= 2 ? Math.ceil(L / 2) : 0) : L >= 3 ? Math.ceil(L / 3) : 0;
  return cl ? [...FULL[cl - 1]] : [];
}

/** Spells known by Eldritch Knights and Arcane Tricksters (third casters) at a class level. */
export const thirdKnown = at({ 3: 3, 4: 4, 7: 5, 8: 6, 10: 7, 11: 8, 13: 9, 14: 10, 16: 11, 19: 12, 20: 13 });

/** Prepared casters: ability modifier + level (or half level), at least 1. */
export const preparedFull = (level: number, m: number) => Math.max(1, m + level);
export const preparedHalf = (level: number, m: number) => Math.max(1, m + Math.floor(level / 2));

/** A `picks` menu, or undefined (no menu) when it has nothing to offer. */
export const nonEmpty = <T>(list: T[]) => (list.length ? list : undefined);

/** Arcane Recovery / Natural Recovery menus (feature `picks`, sent as `item` "2,1"): the ways to spend up to
 *  `budget` slot levels on spent slots of levels 1-5 of a full caster, the biggest first; at most 12. */
export function recoveryPicks(c: Pick<Character, 'sheet' | 'resources'>, budget: number): PickOption[] {
  const spent = slotsFor('full', c.sheet.level || 1).slice(0, 5).map((max, i) => Math.min(max, c.resources?.[`slot${i + 1}`] || 0));
  const out: number[][] = [];
  const walk = (lvl: number, left: number, got: number[]) => {
    if (lvl < 1) return void (got.length && out.push(got));
    for (let n = Math.min(spent[lvl - 1] || 0, Math.floor(left / lvl)); n >= 0; n--) walk(lvl - 1, left - n * lvl, [...got, ...Array<number>(n).fill(lvl)]);
  };
  walk(Math.min(5, spent.length), budget, []);
  const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
  return out.sort((a, b) => sum(b) - sum(a)).slice(0, 12).map(x => ({ id: x.join(','), name: `Slots ${x.join(' + ')}`, nameMsg: msg('pick.recover', { slots: x.join(' + ') }), hint: msg('pick.recoverHint', { n: sum(x), max: budget }) }));
}

export const FIGHTING_STYLES = ['archery', 'defense', 'dueling', 'great-weapon', 'protection', 'two-weapon'];
export const fightingStyle = (options = FIGHTING_STYLES): Choice => ({ count: 1, options, key: 'style' });

export const en: Record<string, string> = {
  'prof.light': 'Light armor',
  'prof.medium': 'Medium armor',
  'prof.heavy': 'Heavy armor',
  'prof.shields': 'Shields',
  'prof.simple': 'Simple weapons',
  'prof.martial': 'Martial weapons',
  'prof.hand-crossbow': 'Hand crossbows',
  'prof.light-crossbow': 'Light crossbows',
  'prof.longsword': 'Longswords',
  'prof.rapier': 'Rapiers',
  'prof.shortsword': 'Shortswords',
  'prof.club': 'Clubs',
  'prof.dagger': 'Daggers',
  'prof.dart': 'Darts',
  'prof.javelin': 'Javelins',
  'prof.mace': 'Maces',
  'prof.quarterstaff': 'Quarterstaffs',
  'prof.scimitar': 'Scimitars',
  'prof.sickle': 'Sickles',
  'prof.sling': 'Slings',
  'prof.spear': 'Spears',
  'prof.thieves-tools': "Thieves' tools",
  'prof.herbalism-kit': 'Herbalism kit',
  'prof.instrument': 'A musical instrument',
  'prof.artisan-or-instrument': "Artisan's tools or a musical instrument",
  'style.archery': 'Archery',
  'style.defense': 'Defense',
  'style.dueling': 'Dueling',
  'style.great-weapon': 'Great Weapon Fighting',
  'style.protection': 'Protection',
  'style.two-weapon': 'Two-Weapon Fighting',
  'style.archery.text': '+2 to attack rolls with ranged weapons.',
  'style.defense.text': '+1 AC while you wear armor.',
  'style.dueling.text': '+2 damage with a melee weapon held in one hand when the other hand holds no weapon.',
  'style.great-weapon.text': 'Two-handed or versatile melee weapon held in two hands: reroll damage dice that show 1 or 2.',
  'style.protection.text': 'With a shield, as a reaction: an attacker gets disadvantage against a creature next to you.',
  'style.two-weapon.text': 'Add your ability modifier to the damage of the off-hand attack.',
  'terrain.arctic': 'Arctic',
  'terrain.coast': 'Coast',
  'terrain.desert': 'Desert',
  'terrain.forest': 'Forest',
  'terrain.grassland': 'Grassland',
  'terrain.mountain': 'Mountain',
  'terrain.swamp': 'Swamp',
  'terrain.underdark': 'Underdark',
  // conditions class features put on creatures (Turn Undead, Turn the Unholy; Lay on Hands, Divine Health)
  'cond.turned': 'turned',
  'sh.cond.turned': 'Must move away from the one who turned it and can only Dash or try to escape; no reactions. Ends when it takes damage.',
  'cond.diseased': 'diseased',
  'sh.cond.diseased': 'Suffers from a disease (its effects are up to the DM).',
  'pick.recover': 'Slots: {slots}',
  'pick.recoverHint': '{n} of {max} levels',
};

export const de: Record<string, string> = {
  'prof.light': 'Leichte Rüstung',
  'prof.medium': 'Mittelschwere Rüstung',
  'prof.heavy': 'Schwere Rüstung',
  'prof.shields': 'Schilde',
  'prof.simple': 'Einfache Waffen',
  'prof.martial': 'Kriegswaffen',
  'prof.hand-crossbow': 'Handarmbrüste',
  'prof.light-crossbow': 'Leichte Armbrüste',
  'prof.longsword': 'Langschwerter',
  'prof.rapier': 'Rapiere',
  'prof.shortsword': 'Kurzschwerter',
  'prof.club': 'Knüppel',
  'prof.dagger': 'Dolche',
  'prof.dart': 'Wurfpfeile',
  'prof.javelin': 'Wurfspeere',
  'prof.mace': 'Streitkolben',
  'prof.quarterstaff': 'Kampfstäbe',
  'prof.scimitar': 'Krummsäbel',
  'prof.sickle': 'Sicheln',
  'prof.sling': 'Schleudern',
  'prof.spear': 'Speere',
  'prof.thieves-tools': 'Diebeswerkzeug',
  'prof.herbalism-kit': 'Kräuterkundeausrüstung',
  'prof.instrument': 'Ein Musikinstrument',
  'prof.artisan-or-instrument': 'Handwerkszeug oder ein Musikinstrument',
  'style.archery': 'Bogenschießen',
  'style.defense': 'Verteidigung',
  'style.dueling': 'Duellieren',
  'style.great-weapon': 'Kampf mit großen Waffen',
  'style.protection': 'Schutz',
  'style.two-weapon': 'Kampf mit zwei Waffen',
  'style.archery.text': '+2 auf Angriffswürfe mit Fernkampfwaffen.',
  'style.defense.text': '+1 RK, solange du Rüstung trägst.',
  'style.dueling.text': '+2 Schaden mit einer einhändig geführten Nahkampfwaffe, wenn die andere Hand keine Waffe hält.',
  'style.great-weapon.text': 'Zweihändige oder beidhändig geführte vielseitige Nahkampfwaffe: Schadenswürfel mit 1 oder 2 neu würfeln.',
  'style.protection.text': 'Mit Schild, als Reaktion: ein Angreifer hat Nachteil gegen eine Kreatur neben dir.',
  'style.two-weapon.text': 'Addiere deinen Attributsmodifikator zum Schaden des Zweitwaffenangriffs.',
  'terrain.arctic': 'Arktis',
  'terrain.coast': 'Küste',
  'terrain.desert': 'Wüste',
  'terrain.forest': 'Wald',
  'terrain.grassland': 'Grasland',
  'terrain.mountain': 'Gebirge',
  'terrain.swamp': 'Sumpf',
  'terrain.underdark': 'Unterreich',
  'cond.turned': 'vertrieben',
  'sh.cond.turned': 'Muss sich vom Vertreibenden entfernen und kann nur spurten oder zu fliehen versuchen; keine Reaktionen. Endet, wenn es Schaden nimmt.',
  'cond.diseased': 'krank',
  'sh.cond.diseased': 'Leidet an einer Krankheit (die Wirkung bestimmt die SL).',
  'pick.recover': 'Plätze: {slots}',
  'pick.recoverHint': '{n} von {max} Graden',
};
