// Spells from Xanathar's Guide to Everything and Tasha's Cauldron of Everything (Booming Blade and Green-Flame
// Blade as Tasha's reprints them) that the artificer's list names. Kept apart from the PHB level files: the spell
// audit (tests/spell-audit) checks those against the PHB and these against its own XGE_TCE table. Row format: def.ts.
// Narrated (the DM rules): Skywrite, Catnap, Transmute Rock, Pyrotechnics' smoke. shortcut: Warding Wind's area
// halves the speed of everyone else inside (its difficult terrain), Flame Arrows counts hits, not shots fired.
import { spell as S, type SpellDef } from './def.ts';

const ELEMENTS = ['acid', 'cold', 'fire', 'lightning', 'thunder'];
export const SKILLS = ['acrobatics', 'animal_handling', 'arcana', 'athletics', 'deception', 'history', 'insight', 'intimidation', 'investigation',
  'medicine', 'nature', 'perception', 'performance', 'persuasion', 'religion', 'sleight_of_hand', 'stealth', 'survival'];

export const XGE_TCE: Record<string, SpellDef> = {
  // cantrips
  'booming blade': S(0, 'atk', 'evo', 'A', 5, 'SM', '1r', 'KSW', { blade: 'boom', type: 'thunder', melee: true }),
  'create bonfire': S(0, 'area', 'con', 'A', 60, 'VS', 'C1m', 'DKSW', { shape: 'cube', size: 5, origin: 'point', save: 'dex', dmg: '1d8', type: 'fire', zone: { on: ['cast', 'enter', 'end'] } }),
  'frostbite': S(0, 'save', 'evo', 'A', 60, 'VS', 'inst', 'DKSW', { save: 'con', dmg: '1d6', type: 'cold', cond: 'frostbitten', timed: 'tend' }),
  'green-flame blade': S(0, 'atk', 'evo', 'A', 5, 'SM', 'inst', 'KSW', { blade: 'leap', type: 'fire', melee: true, count: 2, near: 5 }),
  'lightning lure': S(0, 'save', 'evo', 'A', 15, 'V', 'inst', 'KSW', { save: 'str', dmg: '1d8', type: 'lightning', push: -10, lure: true }),
  'magic stone': S(0, 'atk', 'tra', 'B', 60, 'VS', '1m', 'DK', { dmg: '1d6', type: 'bludgeoning', mod: true, flat: true, noFirst: true, again: 'action', shots: 3 }), // book: touch (the pebbles); 60 ft is the throw
  'sword burst': S(0, 'area', 'con', 'A', 'self', 'V', 'inst', 'KSW', { shape: 'circle', size: 5, origin: 'self', save: 'dex', dmg: '1d6', type: 'force' }),
  // 1st level
  'absorb elements': S(1, 'mark', 'abj', 'R', 'self', 'S', '1r', 'DRSW', { self: true, once: true, melee: true, weaponOnly: true, dice: '1d6', picks: ELEMENTS, pickAs: 'type', until: 'end', up: { dmg: '1d6' } }),
  'catapult': S(1, 'save', 'tra', 'A', 60, 'S', 'inst', 'SW', { save: 'dex', dmg: '3d8', type: 'bludgeoning', up: { dmg: '1d8' } }),
  'snare': S(1, 'area', 'abj', '1m', 'touch', 'SM', '8h', 'DRW', { shape: 'circle', size: 5, origin: 'point', save: 'dex', cond: 'restrained', repeat: 'dex', zone: { on: ['enter'], once: true } }),
  "tasha's caustic brew": S(1, 'area', 'evo', 'A', 'self', 'VSM', 'C1m', 'SW', { shape: 'line', size: 30, origin: 'self', save: 'dex', type: 'acid', cond: 'caustic', turnDmg: '2d4', escape: 'scrape', up: { dmg: '2d4' } }),
  // 2nd level
  'pyrotechnics': S(2, 'area', 'tra', 'A', 60, 'VS', 'inst', 'BSW', { shape: 'circle', size: 10, origin: 'point', save: 'con', cond: 'blinded', timed: 'end' }),
  'skywrite': S(2, 'util', 'tra', 'A+r', 'self', 'VS', 'C1h', 'BDW'),
  'warding wind': S(2, 'buff', 'evo', 'A', 'self', 'V', 'C10m', 'BDSW', { shape: 'circle', size: 10, origin: 'self', zone: { on: [], follow: true, inside: 'buffeted' } }),
  // 3rd level
  'catnap': S(3, 'util', 'enc', 'A', 30, 'SM', '10m', 'BSW', { count: 3, up: { count: 1 } }),
  'flame arrows': S(3, 'mark', 'tra', 'A', 'touch', 'VS', 'C1h', 'DRSW', { self: true, ranged: true, weaponOnly: true, dice: '1d6', type: 'fire', shots: 12, up: { count: 2 } }),
  'intellect fortress': S(3, 'buff', 'abj', 'A', 30, 'V', 'C1h', 'BKSW', { cond: 'fortified', count: 1, up: { count: 1 } }),
  'tiny servant': S(3, 'util', 'tra', '1m', 'touch', 'VS', '8h', 'W', { up: {}, control: 'summon', summon: { from: 'servant', cr: 0, n: 1, more: { 4: 3, 5: 5, 6: 7, 7: 9, 8: 11, 9: 13 } } }),
  // 4th level
  'elemental bane': S(4, 'save', 'tra', 'A', 90, 'VS', 'C1m', 'DKW', { save: 'con', cond: 'elemental bane', picks: ELEMENTS, count: 1, up: { count: 1 } }),
  'summon construct': S(4, 'util', 'con', 'A', 90, 'VSM', 'C1h', 'W', { up: {}, control: 'summon', summon: { from: 'construct spirit', cr: 0, n: 1, spirit: true } }),
  // 5th level
  'skill empowerment': S(5, 'buff', 'tra', 'A', 'touch', 'VS', 'C1h', 'BSW', { cond: 'empowered', picks: SKILLS }),
  'transmute rock': S(5, 'util', 'tra', 'A', 120, 'VSM', 'perm', 'DW'),
};
