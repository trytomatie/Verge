// 8th-level spells (PHB). Row format: def.ts.
// shortcut: Power Word Stun and Sunburst are instantaneous in the book; their stun / blindness is held for a
// minute here so the repeat saves have an effect to end (it ends sooner on a save). Earthquake knocks prone and
// breaks concentration, its fissures and collapsing buildings are the DM's; Feeblemind's new save every 30
// days is the DM's. Narrated (the DM rules): Animal Shapes, Antimagic Field, Antipathy/Sympathy, Clone,
// Control Weather, Demiplane, Glibness, Telepathy, Tsunami.
import { spell as S, type SpellDef } from './def.ts';

export const LEVEL8: Record<string, SpellDef> = {
  'animal shapes': S(8, 'util', 'tra', 'A', 30, 'VS', 'C24h', 'D'),
  'antimagic field': S(8, 'util', 'abj', 'A', 'self', 'VSM', 'C1h', 'CW'),
  'antipathy/sympathy': S(8, 'util', 'enc', '1h', 60, 'VSM', '10d', 'DW'),
  'clone': S(8, 'util', 'nec', '1h', 'touch', 'VSM', 'inst', 'W'),
  'control weather': S(8, 'util', 'tra', '10m', 'self', 'VSM', 'C8h', 'CDW'),
  'demiplane': S(8, 'util', 'con', 'A', 60, 'S', '1h', 'KW'),
  'dominate monster': S(8, 'save', 'enc', 'A', 60, 'VS', 'C1h', 'BKSW', { save: 'wis', cond: 'charmed', broken: 'save', control: 'dominate', longer: { 9: 4800 } }),
  'earthquake': S(8, 'area', 'evo', 'A', 500, 'VSM', 'C1m', 'CDS', { shape: 'circle', size: 100, origin: 'point', save: 'dex', cond: 'prone', difficult: true, zone: { on: ['cast', 'start'], conc: true } }),
  'feeblemind': S(8, 'save', 'enc', 'A', 150, 'VSM', 'inst', 'BDKW', { save: 'int', dmg: '4d6', type: 'psychic', cond: 'feebleminded' }),
  'glibness': S(8, 'util', 'tra', 'A', 'self', 'V', '1h', 'BK'),
  'holy aura': S(8, 'buff', 'abj', 'A', 'self', 'VSM', 'C1m', 'C', { aura: 30, allies: true, zone: { on: [], follow: true, inside: 'holy aura' } }),
  'incendiary cloud': S(8, 'area', 'con', 'A', 150, 'VS', 'C1m', 'SW', { shape: 'circle', size: 20, origin: 'point', save: 'dex', dmg: '10d8', type: 'fire', half: true, zone: { on: ['cast', 'enter', 'end'], drift: 10 } }),
  'maze': S(8, 'save', 'con', 'A', 60, 'VS', 'C10m', 'W', { cond: 'banished', count: 1, control: 'banish' }), // no save; the INT check (DC 20) to get out is the DM's
  'mind blank': S(8, 'buff', 'abj', 'A', 'touch', 'VS', '24h', 'BW', { cond: 'mind blank' }),
  'power word stun': S(8, 'save', 'enc', 'A', 60, 'V', '1m', 'BKSW', { cond: 'stunned', repeat: 'con', count: 1, hpMax: 150 }),
  'sunburst': S(8, 'area', 'evo', 'A', 150, 'VSM', '1m', 'DSW', { shape: 'circle', size: 60, origin: 'point', save: 'con', dmg: '12d6', type: 'radiant', half: true, cond: 'blinded', repeat: 'con' }),
  'telepathy': S(8, 'util', 'evo', 'A', 'self', 'VM', '24h', 'W'), // shortcut: range "unlimited" shown as self
  'tsunami': S(8, 'util', 'con', '1m', 'self', 'VS', 'C1m', 'D'), // shortcut: range "sight" shown as self; book: up to 6 rounds
};
