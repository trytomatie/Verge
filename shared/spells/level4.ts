// 4th-level spells (PHB). Row format: def.ts.
// shortcut: walls (Wall of Fire) hit a 10 ft block where they are aimed, only when cast; mixed damage (Ice
// Storm) counts as its main type; the size of a higher-slot Confusion stays 10 ft.
import { spell as S, type SpellDef } from './def.ts';

export const LEVEL4: Record<string, SpellDef> = {
  'arcane eye': S(4, 'util', 'div', 'A', 30, 'VSM', 'C1h', 'W'),
  'aura of life': S(4, 'buff', 'abj', 'A', 'self', 'V', 'C10m', 'P', { aura: 30, allies: true, zone: { on: [], follow: true, inside: 'aura of life' } }),
  'aura of purity': S(4, 'buff', 'abj', 'A', 'self', 'V', 'C10m', 'P', { aura: 30, allies: true, zone: { on: [], follow: true, inside: 'aura of purity' } }),
  'banishment': S(4, 'save', 'abj', 'A', 60, 'VSM', 'C1m', 'CKPSW', { save: 'cha', cond: 'banished', count: 1, up: { count: 1 } }),
  'blight': S(4, 'save', 'nec', 'A', 30, 'VS', 'inst', 'DKSW', { save: 'con', dmg: '8d8', type: 'necrotic', half: true, up: { dmg: '1d8' } }),
  'compulsion': S(4, 'area', 'enc', 'A', 'self', 'VS', 'C1m', 'B', { shape: 'circle', size: 30, origin: 'self', foes: true, save: 'wis', cond: 'compulsion', repeat: 'wis' }),
  'confusion': S(4, 'area', 'enc', 'A', 90, 'VSM', 'C1m', 'BDSW', { shape: 'circle', size: 10, origin: 'point', save: 'wis', cond: 'confused', repeat: 'wis', up: { size: 5 } }),
  'conjure minor elementals': S(4, 'util', 'con', '1m', 90, 'VS', 'C1h', 'DW'),
  'conjure woodland beings': S(4, 'util', 'con', 'A', 60, 'VSM', 'C1h', 'DR'),
  'control water': S(4, 'util', 'tra', 'A', 300, 'VSM', 'C10m', 'CDW'),
  'death ward': S(4, 'buff', 'abj', 'A', 'touch', 'VS', '8h', 'CP', { cond: 'death ward' }),
  'dimension door': S(4, 'move', 'con', 'A', 500, 'V', 'inst', 'BKSW'),
  'divination': S(4, 'util', 'div', 'A+r', 'self', 'VSM', 'inst', 'C'),
  'dominate beast': S(4, 'save', 'enc', 'A', 60, 'VS', 'C1m', 'DS', { save: 'wis', cond: 'charmed', beasts: true, broken: 'save', control: 'dominate', longer: { 5: 100, 6: 600, 7: 4800 } }),
  "evard's black tentacles": S(4, 'area', 'con', 'A', 90, 'VSM', 'C1m', 'W', { shape: 'cube', size: 20, origin: 'point', save: 'dex', dmg: '3d6', type: 'bludgeoning', cond: 'restrained', escape: 'strdex', zone: { on: ['cast', 'enter', 'start'], held: true } }),
  'fabricate': S(4, 'util', 'tra', '10m', 120, 'VSM', 'inst', 'W'),
  'fire shield': S(4, 'buff', 'evo', 'A', 'self', 'VSM', '10m', 'W', { cond: 'fire shield', picks: ['warm', 'chill'] }),
  'freedom of movement': S(4, 'buff', 'abj', 'A', 'touch', 'VSM', '1h', 'BCDR', { cond: 'free moving', cures: ['restrained', 'paralyzed', 'grappled'] }),
  'giant insect': S(4, 'util', 'tra', 'A', 30, 'VS', 'C10m', 'D'),
  'grasping vine': S(4, 'save', 'con', 'B', 30, 'VS', 'C1m', 'DR', { save: 'dex', push: -20, again: 'bonus', count: 1 }), // shortcut: the vine pulls toward the caster
  'greater invisibility': S(4, 'buff', 'ill', 'A', 'touch', 'VS', 'C1m', 'BSW', { cond: 'invisible' }),
  'guardian of faith': S(4, 'area', 'con', 'A', 30, 'V', '8h', 'C', { shape: 'circle', size: 10, origin: 'point', foes: true, save: 'dex', dmg: '20', type: 'radiant', half: true, zone: { on: ['enter', 'start'], pool: 60 } }),
  'hallucinatory terrain': S(4, 'util', 'ill', '10m', 300, 'VSM', '24h', 'BDKW'),
  'ice storm': S(4, 'area', 'evo', 'A', 300, 'VSM', 'inst', 'DSW', { shape: 'circle', size: 20, origin: 'point', save: 'dex', dmg: '2d8+4d6', type: 'bludgeoning', split: { dice: '4d6', type: 'cold' }, half: true, up: { dmg: '1d8' } }),
  "leomund's secret chest": S(4, 'util', 'con', 'A', 'touch', 'VSM', 'inst', 'W'),
  'locate creature': S(4, 'util', 'div', 'A', 'self', 'VSM', 'C1h', 'BCDPRW'),
  "mordenkainen's faithful hound": S(4, 'util', 'con', 'A', 30, 'VSM', '8h', 'W'),
  "mordenkainen's private sanctum": S(4, 'util', 'abj', '10m', 120, 'VSM', '24h', 'W'),
  "otiluke's resilient sphere": S(4, 'save', 'evo', 'A', 30, 'VSM', 'C1m', 'W', { save: 'dex', cond: 'sphered' }),
  'phantasmal killer': S(4, 'save', 'ill', 'A', 120, 'VS', 'C1m', 'W', { save: 'wis', cond: 'frightened', repeat: 'wis', tick: '4d10', type: 'psychic', up: { dmg: '1d10' } }),
  'polymorph': S(4, 'save', 'tra', 'A', 60, 'VSM', 'C1h', 'BDSW', { save: 'wis', cond: 'polymorphed' }),
  'staggering smite': S(4, 'mark', 'evo', 'B', 'self', 'V', 'C1m', 'P', { self: true, once: true, weaponOnly: true, melee: true, dice: '4d6', type: 'psychic', onHit: { save: 'wis', cond: 'staggered', timed: true } }),
  'stone shape': S(4, 'util', 'tra', 'A', 'touch', 'VSM', 'inst', 'CDW'),
  'stoneskin': S(4, 'buff', 'abj', 'A', 'touch', 'VSM', 'C1h', 'DRSW', { cond: 'stoneskin' }),
  'wall of fire': S(4, 'area', 'evo', 'A', 120, 'VSM', 'C1m', 'DSW', { shape: 'wall', size: 60, origin: 'point', save: 'dex', dmg: '5d8', type: 'fire', half: true, up: { dmg: '1d8' }, zone: { on: ['cast'], end: {}, near: 10 } }),
};
