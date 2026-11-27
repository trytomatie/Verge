// 7th-level spells (PHB). Row format: def.ts.
// shortcut: Delayed Blast Fireball bursts at once (no waiting bead, no concentration, no growing damage); Fire
// Storm's ten 10 ft cubes are one 30 ft cube; Prismatic Spray's d8 per creature is one ray the caster picks
// for everyone (the indigo and violet rays are the DM's); Regenerate's 1 HP a round and regrown limbs are
// narrated. Narrated (the DM rules): Conjure Celestial (no celestial summons yet), Divine Word, Etherealness,
// Forcecage, Mirage Arcane, the Mansion, Plane Shift, Project Image, Reverse Gravity, Sequester, Simulacrum,
// Symbol, Teleport.
import { spell as S, type SpellDef } from './def.ts';

export const LEVEL7: Record<string, SpellDef> = {
  'conjure celestial': S(7, 'util', 'con', '1m', 90, 'VS', 'C1h', 'C'),
  'delayed blast fireball': S(7, 'area', 'evo', 'A', 150, 'VSM', 'inst', 'SW', { shape: 'circle', size: 20, origin: 'point', save: 'dex', dmg: '12d6', type: 'fire', half: true, up: { dmg: '1d6' } }), // book: concentration, up to 1 minute
  'divine word': S(7, 'util', 'evo', 'B', 30, 'V', 'inst', 'C'),
  'etherealness': S(7, 'util', 'tra', 'A', 'self', 'VS', '8h', 'BCKSW'),
  'finger of death': S(7, 'save', 'nec', 'A', 60, 'VS', 'inst', 'KSW', { save: 'con', dmg: '7d8+30', type: 'necrotic', half: true }),
  'fire storm': S(7, 'area', 'evo', 'A', 150, 'VS', 'inst', 'CDS', { shape: 'cube', size: 30, origin: 'point', save: 'dex', dmg: '7d10', type: 'fire', half: true }),
  'forcecage': S(7, 'util', 'evo', 'A', 100, 'VSM', '1h', 'BKW'),
  'mirage arcane': S(7, 'util', 'ill', '10m', 'self', 'VS', '10d', 'BDW'), // shortcut: range "sight" shown as self
  "mordenkainen's magnificent mansion": S(7, 'util', 'con', '1m', 300, 'VSM', '24h', 'BW'),
  "mordenkainen's sword": S(7, 'atk', 'evo', 'A', 60, 'VSM', 'C1m', 'BW', { dmg: '3d10', type: 'force', melee: true, again: 'bonus' }),
  'plane shift': S(7, 'util', 'con', 'A', 'touch', 'VSM', 'inst', 'CDKSW'),
  'prismatic spray': S(7, 'area', 'evo', 'A', 'self', 'VSM', 'inst', 'SW', { shape: 'cone', size: 60, origin: 'self', save: 'dex', dmg: '10d6', type: 'fire', half: true, picks: ['fire', 'acid', 'lightning', 'poison', 'cold'], pickAs: 'type' }),
  'project image': S(7, 'util', 'ill', 'A', 'self', 'VSM', 'C24h', 'BW'), // shortcut: range "500 miles" shown as self
  'regenerate': S(7, 'heal', 'tra', '1m', 'touch', 'VSM', '1h', 'BCD', { dmg: '4d8+15', noMod: true }),
  'resurrection': S(7, 'heal', 'nec', '1h', 'touch', 'VSM', 'inst', 'BC', { special: 'revivify' }),
  'reverse gravity': S(7, 'util', 'tra', 'A', 100, 'VSM', 'C1m', 'DSW'),
  'sequester': S(7, 'util', 'tra', 'A', 'touch', 'VSM', 'perm', 'W'),
  'simulacrum': S(7, 'util', 'ill', '12h', 'touch', 'VSM', 'perm', 'W'),
  'symbol': S(7, 'util', 'abj', '1m', 'touch', 'VSM', 'perm', 'BCDW'),
  'teleport': S(7, 'util', 'con', 'A', 10, 'V', 'inst', 'BSW'),
};
