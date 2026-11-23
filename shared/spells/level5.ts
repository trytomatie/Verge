// 5th-level spells (PHB). Row format: def.ts.
// shortcut: mixed damage (Flame Strike, Destructive Wave) counts as one type; Cloudkill doesn't drift and
// zones hurt only when cast (see server/rules/spells.ts); summons and objects (Animate Objects, Conjure
// Elemental) are narrated, the DM places their tokens.
import { spell as S, type SpellDef } from './def.ts';

export const LEVEL5: Record<string, SpellDef> = {
  'animate objects': S(5, 'util', 'tra', 'A', 120, 'VS', 'C1m', 'BSW'),
  'antilife shell': S(5, 'util', 'abj', 'A', 'self', 'VS', 'C1h', 'D'),
  'awaken': S(5, 'util', 'tra', '1h', 'touch', 'VSM', 'inst', 'BD'), // shortcut: the 8-hour cast shown as an hour
  'banishing smite': S(5, 'mark', 'abj', 'B', 'self', 'V', 'C1m', 'P', { self: true, once: true, weaponOnly: true, dice: '5d10', type: 'force' }),
  "bigby's hand": S(5, 'atk', 'evo', 'A', 120, 'VSM', 'C1m', 'W', { dmg: '4d8', type: 'force', again: 'bonus', up: { dmg: '2d8' } }),
  'circle of power': S(5, 'util', 'abj', 'A', 'self', 'V', 'C10m', 'P'),
  'cloudkill': S(5, 'area', 'con', 'A', 120, 'VS', 'C10m', 'SW', { shape: 'circle', size: 20, origin: 'point', save: 'con', dmg: '5d8', type: 'poison', half: true, up: { dmg: '1d8' } }),
  'commune': S(5, 'util', 'div', '1m+r', 'self', 'VSM', '1m', 'C'),
  'commune with nature': S(5, 'util', 'div', '1m+r', 'self', 'VS', 'inst', 'DR'),
  'cone of cold': S(5, 'area', 'evo', 'A', 'self', 'VSM', 'inst', 'SW', { shape: 'cone', size: 60, origin: 'self', save: 'con', dmg: '8d8', type: 'cold', half: true, up: { dmg: '1d8' } }),
  'conjure elemental': S(5, 'util', 'con', '1m', 90, 'VSM', 'C1h', 'DW'),
  'conjure volley': S(5, 'area', 'con', 'A', 150, 'VSM', 'inst', 'R', { shape: 'circle', size: 40, origin: 'point', save: 'dex', dmg: '8d8', type: 'piercing', half: true }),
  'contact other plane': S(5, 'util', 'div', '1m+r', 'self', 'V', '1m', 'KW'),
  'contagion': S(5, 'atk', 'nec', 'A', 'touch', 'VS', '7d', 'CD', { cond: 'poisoned' }),
  'creation': S(5, 'util', 'ill', '1m', 30, 'VSM', 'special', 'SW'),
  'destructive wave': S(5, 'area', 'evo', 'A', 'self', 'V', 'inst', 'P', { shape: 'circle', size: 30, origin: 'self', foes: true, save: 'con', dmg: '10d6', type: 'thunder', half: true, cond: 'prone' }),
  'dispel evil and good': S(5, 'util', 'abj', 'A', 'self', 'VSM', 'C1m', 'CP'),
  'dominate person': S(5, 'save', 'enc', 'A', 60, 'VS', 'C1m', 'BSW', { save: 'wis', cond: 'charmed' }),
  'dream': S(5, 'util', 'ill', '1m', 'self', 'VSM', '8h', 'BKW'), // shortcut: range "special" shown as self
  'flame strike': S(5, 'area', 'evo', 'A', 60, 'VSM', 'inst', 'C', { shape: 'circle', size: 10, origin: 'point', save: 'dex', dmg: '8d6', type: 'fire', half: true, up: { dmg: '1d6' } }),
  'geas': S(5, 'util', 'enc', '1m', 60, 'V', '30d', 'BCDPW'),
  'greater restoration': S(5, 'buff', 'abj', 'A', 'touch', 'VSM', 'inst', 'BCD', { cures: ['charmed', 'petrified', 'cursed', 'enfeebled'] }),
  'hallow': S(5, 'util', 'evo', '1h', 'touch', 'VSM', 'perm', 'C'), // shortcut: the 24-hour cast shown as an hour
  'hold monster': S(5, 'save', 'enc', 'A', 90, 'VSM', 'C1m', 'BKSW', { save: 'wis', cond: 'paralyzed', repeat: 'wis', count: 1, up: { count: 1 } }),
  'insect plague': S(5, 'area', 'con', 'A', 300, 'VSM', 'C10m', 'CDS', { shape: 'circle', size: 20, origin: 'point', save: 'con', dmg: '4d10', type: 'piercing', half: true, up: { dmg: '1d10' } }),
  'legend lore': S(5, 'util', 'div', '10m', 'self', 'VSM', 'inst', 'BCW'),
  'mass cure wounds': S(5, 'heal', 'evo', 'A', 60, 'VS', 'inst', 'BCD', { dmg: '3d8', count: 6, up: { dmg: '1d8' } }),
  'mislead': S(5, 'buff', 'ill', 'A', 'self', 'S', 'C1h', 'BW', { cond: 'invisible' }),
  'modify memory': S(5, 'save', 'enc', 'A', 30, 'VS', 'C1m', 'BW', { save: 'wis', cond: 'charmed' }),
  'passwall': S(5, 'util', 'tra', 'A', 30, 'VSM', '1h', 'W'),
  'planar binding': S(5, 'util', 'abj', '1h', 60, 'VSM', '24h', 'BCDW'),
  'raise dead': S(5, 'heal', 'nec', '1h', 'touch', 'VSM', 'inst', 'BCP', { special: 'revivify' }),
  "rary's telepathic bond": S(5, 'util', 'div', 'A+r', 30, 'VSM', '1h', 'W'),
  'reincarnate': S(5, 'util', 'tra', '1h', 'touch', 'VSM', 'inst', 'D'),
  'scrying': S(5, 'util', 'div', '10m', 'self', 'VSM', 'C10m', 'BCDKW'),
  'seeming': S(5, 'util', 'ill', 'A', 30, 'S', '8h', 'BSW'),
  'swift quiver': S(5, 'util', 'tra', 'B', 'touch', 'VSM', 'C1m', 'R'),
  'telekinesis': S(5, 'util', 'tra', 'A', 60, 'VS', 'C10m', 'SW'),
  'teleportation circle': S(5, 'util', 'con', '1m', 10, 'VM', '1r', 'BSW'),
  'tree stride': S(5, 'util', 'con', 'A', 'self', 'VS', 'C1m', 'DR'),
  'wall of force': S(5, 'util', 'evo', 'A', 120, 'VSM', 'C10m', 'W'),
  'wall of stone': S(5, 'util', 'evo', 'A', 120, 'VSM', 'C10m', 'DSW'),
};
