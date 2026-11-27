// 9th-level spells (PHB). Row format: def.ts.
// shortcut: Meteor Swarm's four 40 ft spheres are one; Mass Heal shares out its 700 HP in the order the targets
// are picked (each up to its maximum); Storm of Vengeance only plays its first round (thunder, deafened), the
// rounds after are the DM's; True Polymorph turns a creature into a beast like Polymorph (other creatures,
// objects and making it permanent are the DM's). Narrated (the DM rules): Astral Projection, Gate,
// Imprisonment, Prismatic Wall, Shapechange, Time Stop, Wish.
import { spell as S, type SpellDef } from './def.ts';

export const LEVEL9: Record<string, SpellDef> = {
  'astral projection': S(9, 'util', 'nec', '1h', 10, 'VSM', 'special', 'CKW'),
  'foresight': S(9, 'buff', 'div', '1m', 'touch', 'VSM', '8h', 'BDKW', { cond: 'foresight' }),
  'gate': S(9, 'util', 'con', 'A', 60, 'VSM', 'C1m', 'CSW'),
  'imprisonment': S(9, 'util', 'abj', '1m', 30, 'VSM', 'perm', 'KW'),
  'mass heal': S(9, 'heal', 'evo', 'A', 60, 'VS', 'inst', 'C', { dmg: '700', noMod: true, pool: true, count: 20, living: true, cures: ['blinded', 'deafened'] }), // "any number of creatures": 20
  'meteor swarm': S(9, 'area', 'evo', 'A', 5280, 'VS', 'inst', 'SW', { shape: 'circle', size: 40, origin: 'point', save: 'dex', dmg: '20d6+20d6', type: 'fire', split: { dice: '20d6', type: 'bludgeoning' }, half: true }),
  'power word heal': S(9, 'heal', 'evo', 'A', 'touch', 'VS', 'inst', 'B', { dmg: '1000', noMod: true, cures: ['charmed', 'frightened', 'paralyzed', 'stunned'] }), // all its hit points
  'power word kill': S(9, 'save', 'enc', 'A', 60, 'V', 'inst', 'BKSW', { count: 1, hpMax: 100, slay: true }),
  'prismatic wall': S(9, 'util', 'abj', 'A', 60, 'VS', '10m', 'W'),
  'shapechange': S(9, 'util', 'tra', 'A', 'self', 'VM', 'C1h', 'DW'),
  'storm of vengeance': S(9, 'area', 'con', 'A', 1000, 'VS', 'C1m', 'D', { shape: 'circle', size: 360, origin: 'point', save: 'con', dmg: '2d6', type: 'thunder', cond: 'deafened' }), // range: sight
  'time stop': S(9, 'util', 'tra', 'A', 'self', 'V', 'inst', 'SW'),
  'true polymorph': S(9, 'save', 'tra', 'A', 30, 'VSM', 'C1h', 'BKW', { save: 'wis', cond: 'polymorphed', willing: true, control: 'polymorph' }),
  'true resurrection': S(9, 'heal', 'nec', '1h', 'touch', 'VSM', 'inst', 'CD', { special: 'revivify' }),
  'weird': S(9, 'area', 'ill', 'A', 120, 'VS', 'C1m', 'W', { shape: 'circle', size: 30, origin: 'point', save: 'wis', cond: 'frightened', repeat: 'wis', tick: '4d10', type: 'psychic' }),
  'wish': S(9, 'util', 'con', 'A', 'self', 'V', 'inst', 'SW'),
};
