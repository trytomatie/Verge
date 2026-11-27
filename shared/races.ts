// PHB races and subraces as data for character creation (shared/create.ts builds the sheet from them).
// Texts: `race.<id>` (race or subrace name), `trait.<id>` / `trait.<id>.text` (our own short summaries,
// not the PHB text), `tongue.<id>` (languages). Merged into the dictionaries via shared/i18n/create.*.ts.
// Like the class files, this may only import types (en.ts imports it for its texts).
import type { Ability } from './types.ts';

/** A pick the race offers. key = label prefix of the options: 'ab' (ability), 'skill', 'tongue', 'prof'
 *  (a tool), 'cantrip' (a spell key from `list`, labels `sp.<key>`), 'dragon' (draconic ancestry). */
export interface RaceChoice {
  id: string;
  count: number;
  key: 'ab' | 'skill' | 'tongue' | 'prof' | 'cantrip' | 'dragon';
  options?: string[]; // fixed options (cantrip: filled from the spell list `list` at run time)
  list?: string; // cantrip: class spell list id
  exclude?: Ability[]; // ab: abilities the race already raises (Half-Elf)
}

export interface RaceBase {
  id: string;
  name: string; // English
  abilities: Partial<Record<Ability, number>>;
  speed?: number;
  darkvision?: number;
  size?: 'small' | 'medium';
  skills?: string[];
  weapons?: string[]; // proficiency keys (`prof.<x>`)
  armor?: string[];
  tools?: string[];
  languages?: string[];
  traits: string[]; // trait ids (sheet feature = the English name in TRAIT_NAMES)
  choices?: RaceChoice[];
  resist?: string[];
  spells?: Record<number, string[]>; // innate spells by character level (spell keys)
  hpPerLevel?: number; // Dwarven Toughness
}
export interface RaceDef extends RaceBase {
  speed: number;
  size: 'small' | 'medium';
  languages: string[];
  subraces: RaceBase[];
}

export const LANGUAGES = ['common', 'dwarvish', 'elvish', 'giant', 'gnomish', 'goblin', 'halfling', 'orc', 'abyssal', 'celestial', 'draconic', 'deep-speech', 'infernal', 'primordial', 'sylvan', 'undercommon'];
const ANY_LANG = LANGUAGES.filter(l => l !== 'common');
const SKILLS_ALL = ['acrobatics', 'animal_handling', 'arcana', 'athletics', 'deception', 'history', 'insight', 'intimidation', 'investigation', 'medicine', 'nature', 'perception', 'performance', 'persuasion', 'religion', 'sleight_of_hand', 'stealth', 'survival'];
/** Draconic ancestry: colour -> breath and resistance damage type. */
export const DRAGON_TYPES: Record<string, string> = { black: 'acid', blue: 'lightning', brass: 'fire', bronze: 'lightning', copper: 'acid', gold: 'fire', green: 'poison', red: 'fire', silver: 'cold', white: 'cold' };

/** Breath Weapon by ancestry (PHB p. 34): a 5 by 30 ft line (DEX save) or a 15 ft cone (DEX or CON save). */
const LINE = { shape: 'line', size: 30, save: 'dex' } as const, CONE = { shape: 'cone', size: 15, save: 'dex' } as const, CCONE = { shape: 'cone', size: 15, save: 'con' } as const;
export const BREATH: Record<string, { shape: 'line' | 'cone'; size: number; save: Ability }> = {
  black: LINE, blue: LINE, brass: LINE, bronze: LINE, copper: LINE, gold: CONE, red: CONE, green: CCONE, silver: CCONE, white: CCONE,
};
/** Breath Weapon damage by character level: 2d6, 3d6 at 6, 4d6 at 11, 5d6 at 16. */
export const breathDice = (level: number) => `${level >= 16 ? 5 : level >= 11 ? 4 : level >= 6 ? 3 : 2}d6`;
/** A dragonborn's ancestry colour: from the sheet's "Draconic Ancestry: Red (fire)" line (character creation writes it),
 *  else the first colour of its damage resistance. */
export function ancestryOf(sh: { features: string[]; resist?: string[] }): string | undefined {
  const line = sh.features.find(f => /^draconic ancestry/i.test(f))?.toLowerCase() || '';
  return Object.keys(DRAGON_TYPES).find(k => new RegExp(`\\b${k}\\b`).test(line)) || Object.keys(DRAGON_TYPES).find(k => sh.resist?.includes(DRAGON_TYPES[k]));
}

export const RACES: RaceDef[] = [
  {
    id: 'dwarf', name: 'Dwarf', abilities: { con: 2 }, speed: 25, size: 'medium', darkvision: 60, resist: ['poison'],
    weapons: ['battleaxe', 'handaxe', 'light-hammer', 'warhammer'], languages: ['common', 'dwarvish'],
    traits: ['darkvision', 'dwarven_resilience', 'dwarven_combat_training', 'stonecunning'],
    choices: [{ id: 'dwarf-tool', count: 1, key: 'prof', options: ['smiths-tools', 'brewers-supplies', 'masons-tools'] }],
    subraces: [
      { id: 'hill-dwarf', name: 'Hill Dwarf', abilities: { wis: 1 }, traits: ['dwarven_toughness'], hpPerLevel: 1 },
      { id: 'mountain-dwarf', name: 'Mountain Dwarf', abilities: { str: 2 }, armor: ['light', 'medium'], traits: ['dwarven_armor_training'] },
    ],
  },
  {
    id: 'elf', name: 'Elf', abilities: { dex: 2 }, speed: 30, size: 'medium', darkvision: 60, skills: ['perception'], languages: ['common', 'elvish'],
    traits: ['darkvision', 'keen_senses', 'fey_ancestry', 'trance'],
    subraces: [
      {
        id: 'high-elf', name: 'High Elf', abilities: { int: 1 }, weapons: ['longsword', 'shortsword', 'shortbow', 'longbow'], traits: ['elf_weapon_training', 'cantrip'],
        choices: [{ id: 'high-elf-cantrip', count: 1, key: 'cantrip', list: 'wizard' }, { id: 'high-elf-tongue', count: 1, key: 'tongue', options: ANY_LANG.filter(l => l !== 'elvish') }],
      },
      { id: 'wood-elf', name: 'Wood Elf', abilities: { wis: 1 }, speed: 35, weapons: ['longsword', 'shortsword', 'shortbow', 'longbow'], traits: ['elf_weapon_training', 'fleet_of_foot', 'mask_of_the_wild'] },
      {
        id: 'drow', name: 'Drow', abilities: { cha: 1 }, darkvision: 120, weapons: ['rapier', 'shortsword', 'hand-crossbow'], traits: ['superior_darkvision', 'sunlight_sensitivity', 'drow_magic', 'drow_weapon_training'],
        spells: { 1: ['dancing lights'], 3: ['faerie fire'], 5: ['darkness'] },
      },
    ],
  },
  {
    id: 'halfling', name: 'Halfling', abilities: { dex: 2 }, speed: 25, size: 'small', languages: ['common', 'halfling'], traits: ['lucky', 'brave', 'halfling_nimbleness'],
    subraces: [
      { id: 'lightfoot', name: 'Lightfoot', abilities: { cha: 1 }, traits: ['naturally_stealthy'] },
      { id: 'stout', name: 'Stout', abilities: { con: 1 }, resist: ['poison'], traits: ['stout_resilience'] },
    ],
  },
  {
    id: 'human', name: 'Human', abilities: { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 }, speed: 30, size: 'medium', languages: ['common'], traits: [],
    choices: [{ id: 'human-tongue', count: 1, key: 'tongue', options: ANY_LANG }],
    subraces: [],
  },
  {
    id: 'dragonborn', name: 'Dragonborn', abilities: { str: 2, cha: 1 }, speed: 30, size: 'medium', languages: ['common', 'draconic'],
    traits: ['draconic_ancestry', 'breath_weapon', 'damage_resistance'],
    choices: [{ id: 'ancestry', count: 1, key: 'dragon', options: Object.keys(DRAGON_TYPES) }],
    subraces: [],
  },
  {
    id: 'gnome', name: 'Gnome', abilities: { int: 2 }, speed: 25, size: 'small', darkvision: 60, languages: ['common', 'gnomish'], traits: ['darkvision', 'gnome_cunning'],
    subraces: [
      { id: 'forest-gnome', name: 'Forest Gnome', abilities: { dex: 1 }, traits: ['natural_illusionist', 'speak_with_small_beasts'], spells: { 1: ['minor illusion'] } },
      { id: 'rock-gnome', name: 'Rock Gnome', abilities: { con: 1 }, tools: ['tinkers-tools'], traits: ['artificers_lore', 'tinker'] },
    ],
  },
  {
    id: 'half-elf', name: 'Half-Elf', abilities: { cha: 2 }, speed: 30, size: 'medium', darkvision: 60, languages: ['common', 'elvish'],
    traits: ['darkvision', 'fey_ancestry', 'skill_versatility'],
    choices: [
      { id: 'half-elf-abilities', count: 2, key: 'ab', options: ['str', 'dex', 'con', 'int', 'wis'], exclude: ['cha'] },
      { id: 'half-elf-skills', count: 2, key: 'skill', options: SKILLS_ALL },
      { id: 'half-elf-tongue', count: 1, key: 'tongue', options: ANY_LANG.filter(l => l !== 'elvish') },
    ],
    subraces: [],
  },
  {
    id: 'half-orc', name: 'Half-Orc', abilities: { str: 2, con: 1 }, speed: 30, size: 'medium', darkvision: 60, skills: ['intimidation'], languages: ['common', 'orc'],
    traits: ['darkvision', 'menacing', 'relentless_endurance', 'savage_attacks'],
    subraces: [],
  },
  {
    id: 'tiefling', name: 'Tiefling', abilities: { cha: 2, int: 1 }, speed: 30, size: 'medium', darkvision: 60, resist: ['fire'], languages: ['common', 'infernal'],
    traits: ['darkvision', 'hellish_resistance', 'infernal_legacy'],
    spells: { 1: ['thaumaturgy'], 3: ['hellish rebuke'], 5: ['darkness'] },
    subraces: [],
  },
];

export const raceOf = (id?: string) => RACES.find(r => r.id === id);
export const subraceOf = (r: RaceDef | undefined, id?: string) => r?.subraces.find(s => s.id === id);

/** More words in a race text that name a race (or one of its kin from other books, which share its traits here). */
const RACE_WORDS: Record<string, string[]> = {
  elf: ['elven', 'elves', 'eladrin', 'shadar-kai', 'sea elf', 'avariel'],
  gnome: ['gnomish', 'svirfneblin', 'deep gnome'],
  dwarf: ['dwarven', 'dwarves', 'duergar'],
};

/** Does a creature of this race have the trait (Gnome Cunning, Fey Ancestry)? By the sheet's race id (character
 *  creation), or by a race or subrace named in its race text (a ported PC's "Rock Gnome", an NPC's "drow", "Elven").
 *  When the text clearly names other races than the id's (a sheet left on 'human' whose race reads "Wood Elf"),
 *  the text wins: it is what the player or DM wrote last. */
export function hasRaceTrait(sh: { raceId?: string; subrace?: string; race?: string }, trait: string): boolean {
  const text = (sh.race || '').toLowerCase();
  const said = (w: string) => new RegExp(`(^|[^a-z])${w.toLowerCase().replace(/[- ]/g, '[- ]')}($|[^a-z])`).test(text);
  const named = (b: RaceBase, id = b.id) => [b.id, b.name, ...(RACE_WORDS[id] || [])].some(said);
  const r = raceOf(sh.raceId);
  const inText = text ? RACES.filter(x => named(x) || x.subraces.some(sb => named(sb, ''))) : [];
  if (r && (!inText.length || inText.includes(r))) return r.traits.includes(trait) || !!subraceOf(r, sh.subrace)?.traits.includes(trait);
  return inText.some(x => x.traits.includes(trait) || x.subraces.some(sb => sb.traits.includes(trait) && named(sb, '')));
}

/** English trait names, as they go on the sheet's feature list. */
export const TRAIT_NAMES: Record<string, string> = {
  darkvision: 'Darkvision', superior_darkvision: 'Superior Darkvision', dwarven_resilience: 'Dwarven Resilience', dwarven_combat_training: 'Dwarven Combat Training',
  stonecunning: 'Stonecunning', dwarven_toughness: 'Dwarven Toughness', dwarven_armor_training: 'Dwarven Armor Training', keen_senses: 'Keen Senses',
  fey_ancestry: 'Fey Ancestry', trance: 'Trance', elf_weapon_training: 'Elf Weapon Training', cantrip: 'Cantrip', fleet_of_foot: 'Fleet of Foot',
  mask_of_the_wild: 'Mask of the Wild', sunlight_sensitivity: 'Sunlight Sensitivity', drow_magic: 'Drow Magic', drow_weapon_training: 'Drow Weapon Training',
  lucky: 'Lucky', brave: 'Brave', halfling_nimbleness: 'Halfling Nimbleness', naturally_stealthy: 'Naturally Stealthy', stout_resilience: 'Stout Resilience',
  draconic_ancestry: 'Draconic Ancestry', breath_weapon: 'Breath Weapon', damage_resistance: 'Damage Resistance', gnome_cunning: 'Gnome Cunning',
  natural_illusionist: 'Natural Illusionist', speak_with_small_beasts: 'Speak with Small Beasts', artificers_lore: "Artificer's Lore", tinker: 'Tinker',
  skill_versatility: 'Skill Versatility', menacing: 'Menacing', relentless_endurance: 'Relentless Endurance', savage_attacks: 'Savage Attacks',
  hellish_resistance: 'Hellish Resistance', infernal_legacy: 'Infernal Legacy',
};

const TRAITS_EN: Record<string, string> = {
  darkvision: 'You see in dim light within 60 ft as if it were bright, and in darkness as if dim (no colours).',
  superior_darkvision: 'Like darkvision, but out to 120 ft.',
  dwarven_resilience: 'Advantage on saves against poison, and resistance to poison damage.',
  dwarven_combat_training: 'Proficient with battleaxes, handaxes, light hammers and warhammers.',
  stonecunning: 'History checks about stonework count as proficient, with double the bonus.',
  dwarven_toughness: 'One extra hit point at every level.',
  dwarven_armor_training: 'Proficient with light and medium armor.',
  keen_senses: 'Proficient in Perception.',
  fey_ancestry: 'Advantage on saves against being charmed; magic cannot put you to sleep.',
  trance: 'Four hours of meditation give you the rest others get from eight hours of sleep.',
  elf_weapon_training: 'Proficient with longswords, shortswords, shortbows and longbows.',
  cantrip: 'You know one wizard cantrip of your choice (INT is its ability).',
  fleet_of_foot: 'Your walking speed is 35 ft.',
  mask_of_the_wild: 'You can try to hide when only lightly hidden by nature: foliage, rain, mist.',
  sunlight_sensitivity: 'Disadvantage on attacks and sight-based Perception while you or the target stand in direct sunlight.',
  drow_magic: 'Dancing Lights; Faerie Fire once a day from level 3, Darkness from level 5 (CHA).',
  drow_weapon_training: 'Proficient with rapiers, shortswords and hand crossbows.',
  lucky: 'When you roll a 1 on an attack, check or save, roll again and use the new roll.',
  brave: 'Advantage on saves against being frightened.',
  halfling_nimbleness: 'You can move through the space of any creature larger than you.',
  naturally_stealthy: 'You can try to hide behind a creature at least one size larger than you.',
  stout_resilience: 'Advantage on saves against poison, and resistance to poison damage.',
  draconic_ancestry: 'Your dragon colour decides your breath weapon and your resistance.',
  breath_weapon: 'An action on the bar, once per short or long rest: 2d6 of your ancestry\'s damage in a line or cone (3d6 at level 6, 4d6 at 11, 5d6 at 16); DEX or CON save (DC 8 + CON + proficiency) for half.',
  damage_resistance: 'Resistance to the damage type of your ancestry.',
  gnome_cunning: 'Advantage on INT, WIS and CHA saves against magic.',
  natural_illusionist: 'You know the Minor Illusion cantrip (INT).',
  speak_with_small_beasts: 'You can share simple ideas with small beasts.',
  artificers_lore: 'History checks about magic items, alchemy and devices add double proficiency.',
  tinker: "Proficient with tinker's tools; you build tiny clockwork toys.",
  skill_versatility: 'Proficient in two skills of your choice.',
  menacing: 'Proficient in Intimidation.',
  relentless_endurance: 'Once per long rest, when dropped to 0 HP but not killed outright, you drop to 1 HP instead.',
  savage_attacks: 'On a melee weapon critical hit, roll one weapon damage die once more and add it.',
  hellish_resistance: 'Resistance to fire damage.',
  infernal_legacy: 'Thaumaturgy; Hellish Rebuke once a day from level 3, Darkness from level 5 (CHA).',
};

const TRAITS_DE: Record<string, string> = {
  darkvision: 'Du siehst in dämmrigem Licht bis 60 ft wie bei hellem, in Dunkelheit wie bei dämmrigem (ohne Farben).',
  superior_darkvision: 'Wie Dunkelsicht, aber bis 120 ft.',
  dwarven_resilience: 'Vorteil auf Rettungswürfe gegen Gift und Resistenz gegen Giftschaden.',
  dwarven_combat_training: 'Geübt mit Streitäxten, Handäxten, leichten Hämmern und Kriegshämmern.',
  stonecunning: 'Geschichtswürfe über Steinmetzarbeit gelten als geübt, mit doppeltem Bonus.',
  dwarven_toughness: 'Auf jeder Stufe ein Trefferpunkt mehr.',
  dwarven_armor_training: 'Geübt mit leichter und mittelschwerer Rüstung.',
  keen_senses: 'Geübt in Wahrnehmung.',
  fey_ancestry: 'Vorteil auf Rettungswürfe gegen Bezauberung; Magie kann dich nicht einschläfern.',
  trance: 'Vier Stunden Meditation erholen dich wie andere acht Stunden Schlaf.',
  elf_weapon_training: 'Geübt mit Langschwertern, Kurzschwertern, Kurzbögen und Langbögen.',
  cantrip: 'Du kennst einen Zaubertrick der Magier nach Wahl (Attribut: INT).',
  fleet_of_foot: 'Deine Bewegungsrate beträgt 35 ft.',
  mask_of_the_wild: 'Du kannst dich verstecken, wenn dich nur Natur leicht verdeckt: Laub, Regen, Nebel.',
  sunlight_sensitivity: 'Nachteil auf Angriffe und Wahrnehmung per Sicht, wenn du oder das Ziel in direktem Sonnenlicht steht.',
  drow_magic: 'Tanzende Lichter; ab Stufe 3 einmal täglich Feenfeuer, ab Stufe 5 Dunkelheit (CHA).',
  drow_weapon_training: 'Geübt mit Rapieren, Kurzschwertern und Handarmbrüsten.',
  lucky: 'Würfelst du eine 1 bei Angriff, Probe oder Rettungswurf, würfle neu und nimm den neuen Wurf.',
  brave: 'Vorteil auf Rettungswürfe gegen Furcht.',
  halfling_nimbleness: 'Du kannst dich durch den Platz jeder größeren Kreatur bewegen.',
  naturally_stealthy: 'Du kannst dich hinter einer mindestens eine Größe größeren Kreatur verstecken.',
  stout_resilience: 'Vorteil auf Rettungswürfe gegen Gift und Resistenz gegen Giftschaden.',
  draconic_ancestry: 'Deine Drachenfarbe bestimmt Odemwaffe und Resistenz.',
  breath_weapon: 'Eine Aktion auf der Leiste, einmal pro kurzer oder langer Rast: 2d6 Schaden deiner Abstammung in einer Linie oder einem Kegel (3d6 ab Stufe 6, 4d6 ab 11, 5d6 ab 16); GES- oder KON-Rettungswurf (SG 8 + KON + Übung) für die Hälfte.',
  damage_resistance: 'Resistenz gegen die Schadensart deiner Abstammung.',
  gnome_cunning: 'Vorteil auf INT-, WEI- und CHA-Rettungswürfe gegen Magie.',
  natural_illusionist: 'Du kennst den Zaubertrick Kleine Illusion (INT).',
  speak_with_small_beasts: 'Du kannst kleinen Tieren einfache Gedanken mitteilen.',
  artificers_lore: 'Geschichtswürfe über magische Gegenstände, Alchemie und Apparate erhalten doppelte Übung.',
  tinker: 'Geübt mit Tüftlerwerkzeug; du baust kleine Uhrwerk-Spielzeuge.',
  skill_versatility: 'Geübt in zwei Fertigkeiten deiner Wahl.',
  menacing: 'Geübt in Einschüchtern.',
  relentless_endurance: 'Einmal pro langer Rast: Fällst du auf 0 TP, ohne sofort zu sterben, bleibst du bei 1 TP.',
  savage_attacks: 'Bei einem kritischen Nahkampftreffer mit einer Waffe würfelst du einen Schadenswürfel zusätzlich.',
  hellish_resistance: 'Resistenz gegen Feuerschaden.',
  infernal_legacy: 'Thaumaturgie; ab Stufe 3 einmal täglich Höllischer Tadel, ab Stufe 5 Dunkelheit (CHA).',
};

const TRAIT_NAMES_DE: Record<string, string> = {
  darkvision: 'Dunkelsicht', superior_darkvision: 'Überlegene Dunkelsicht', dwarven_resilience: 'Zwergische Unverwüstlichkeit', dwarven_combat_training: 'Zwergische Kampfausbildung',
  stonecunning: 'Steingespür', dwarven_toughness: 'Zwergische Zähigkeit', dwarven_armor_training: 'Zwergische Rüstungsausbildung', keen_senses: 'Geschärfte Sinne',
  fey_ancestry: 'Feenblut', trance: 'Trance', elf_weapon_training: 'Elfische Waffenausbildung', cantrip: 'Zaubertrick', fleet_of_foot: 'Leichtfüßig',
  mask_of_the_wild: 'Maske der Wildnis', sunlight_sensitivity: 'Empfindlich gegen Sonnenlicht', drow_magic: 'Drow-Magie', drow_weapon_training: 'Drow-Waffenausbildung',
  lucky: 'Glückspilz', brave: 'Tapfer', halfling_nimbleness: 'Halblingsflinkheit', naturally_stealthy: 'Natürlich verstohlen', stout_resilience: 'Robuste Unverwüstlichkeit',
  draconic_ancestry: 'Drachenabstammung', breath_weapon: 'Odemwaffe', damage_resistance: 'Schadensresistenz', gnome_cunning: 'Gnomengerissenheit',
  natural_illusionist: 'Geborener Illusionist', speak_with_small_beasts: 'Mit kleinen Tieren sprechen', artificers_lore: 'Wissen des Handwerkers', tinker: 'Tüftler',
  skill_versatility: 'Vielseitigkeit', menacing: 'Bedrohlich', relentless_endurance: 'Unerbittliche Ausdauer', savage_attacks: 'Wilde Angriffe',
  hellish_resistance: 'Höllische Resistenz', infernal_legacy: 'Höllisches Erbe',
};

const TONGUES_EN: Record<string, string> = {
  common: 'Common', dwarvish: 'Dwarvish', elvish: 'Elvish', giant: 'Giant', gnomish: 'Gnomish', goblin: 'Goblin', halfling: 'Halfling', orc: 'Orc', abyssal: 'Abyssal',
  celestial: 'Celestial', draconic: 'Draconic', 'deep-speech': 'Deep Speech', infernal: 'Infernal', primordial: 'Primordial', sylvan: 'Sylvan', undercommon: 'Undercommon',
};
const TONGUES_DE: Record<string, string> = {
  common: 'Gemeinsprache', dwarvish: 'Zwergisch', elvish: 'Elfisch', giant: 'Riesisch', gnomish: 'Gnomisch', goblin: 'Goblinisch', halfling: 'Halblingisch', orc: 'Orkisch',
  abyssal: 'Abyssisch', celestial: 'Celestisch', draconic: 'Drakonisch', 'deep-speech': 'Tiefensprache', infernal: 'Infernalisch', primordial: 'Urtümlich', sylvan: 'Sylvanisch',
  undercommon: 'Gemeinsprache der Unterreiche',
};

const RACE_DE: Record<string, string> = {
  dwarf: 'Zwerg', 'hill-dwarf': 'Hügelzwerg', 'mountain-dwarf': 'Bergzwerg', elf: 'Elf', 'high-elf': 'Hochelf', 'wood-elf': 'Waldelf', drow: 'Drow',
  halfling: 'Halbling', lightfoot: 'Leichtfuß', stout: 'Robuster Halbling', human: 'Mensch', dragonborn: 'Drachenblütiger', gnome: 'Gnom', 'forest-gnome': 'Waldgnom',
  'rock-gnome': 'Felsgnom', 'half-elf': 'Halbelf', 'half-orc': 'Halbork', tiefling: 'Tiefling',
};

const prefix = (p: string, o: Record<string, string>, suffix = '') => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${p}${k}${suffix}`, v]));
const names = Object.fromEntries(RACES.flatMap(r => [r, ...r.subraces]).map(r => [`race.${r.id}`, r.name]));

export const raceTexts = {
  en: { ...names, ...prefix('trait.', TRAIT_NAMES), ...prefix('trait.', TRAITS_EN, '.text'), ...prefix('tongue.', TONGUES_EN) } as Record<string, string>,
  de: { ...prefix('race.', RACE_DE), ...prefix('trait.', TRAIT_NAMES_DE), ...prefix('trait.', TRAITS_DE, '.text'), ...prefix('tongue.', TONGUES_DE) } as Record<string, string>,
};
