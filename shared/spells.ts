// Rules data shared by the engine (server/rules) and the action bar (shared/hotbar.ts): spells, weapon
// ranges, skills, class tables and small dice-text helpers. Ported from the Mithos bridge (aidm-node.mjs).
import type { Ability, Attack, Character, Sheet } from './types.ts';

export type SpellKind = 'atk' | 'save' | 'auto' | 'heal' | 'buff' | 'mark' | 'area' | 'move' | 'util';
export type Shape = 'circle' | 'cone' | 'line' | 'cube';

export interface SpellDef {
  lvl: number;
  kind: SpellKind;
  range?: number; // ft; 0/undefined = self or touch handled by kind
  dmg?: string; // dice, scaled by character level for cantrips
  type?: string; // damage type
  save?: Ability;
  half?: boolean; // half damage on a save
  hurt?: string; // Toll the Dead: bigger die against a wounded target
  bonus?: boolean; // bonus action
  count?: number; // targets (Bless 3, Magic Missile 3 darts)
  cond?: string; // condition on a failed save / on the buffed creature
  text?: string;
  // area: `origin: 'self'` = from the caster towards the aim point (cone, line, cube) or around the caster
  // (circle); 'point' = centred on the aim point, within `range`.
  shape?: Shape;
  size?: number;
  origin?: 'self' | 'point';
  self?: boolean; // marks on the caster (Divine Favor)
  weaponOnly?: boolean;
  dice?: string; // mark damage
  mod?: boolean; // add the casting modifier to the damage
}

const SP = (lvl: number, kind: SpellKind, o: Partial<SpellDef> = {}): SpellDef => ({ lvl, kind, ...o });

export const SPELLS: Record<string, SpellDef> = {
  'fire bolt': SP(0, 'atk', { range: 120, dmg: '1d10', type: 'fire' }),
  'ray of frost': SP(0, 'atk', { range: 60, dmg: '1d8', type: 'cold' }),
  'chill touch': SP(0, 'atk', { range: 120, dmg: '1d8', type: 'necrotic' }),
  'eldritch blast': SP(0, 'atk', { range: 120, dmg: '1d10', type: 'force' }),
  'shocking grasp': SP(0, 'atk', { range: 5, dmg: '1d8', type: 'lightning' }),
  'produce flame': SP(0, 'atk', { range: 30, dmg: '1d8', type: 'fire' }),
  'thorn whip': SP(0, 'atk', { range: 30, dmg: '1d6', type: 'piercing' }),
  'sacred flame': SP(0, 'save', { range: 60, save: 'dex', dmg: '1d8', type: 'radiant' }),
  'toll the dead': SP(0, 'save', { range: 60, save: 'wis', dmg: '1d8', type: 'necrotic', hurt: '1d12' }),
  'poison spray': SP(0, 'save', { range: 10, save: 'con', dmg: '1d12', type: 'poison' }),
  'vicious mockery': SP(0, 'save', { range: 60, save: 'wis', dmg: '1d4', type: 'psychic' }),
  'acid splash': SP(0, 'save', { range: 60, save: 'dex', dmg: '1d6', type: 'acid' }),
  'word of radiance': SP(0, 'area', { shape: 'circle', size: 5, origin: 'self', save: 'con', dmg: '1d6', type: 'radiant' }),
  'thunderclap': SP(0, 'area', { shape: 'circle', size: 5, origin: 'self', save: 'con', dmg: '1d6', type: 'thunder' }),
  'guidance': SP(0, 'buff', { range: 5, text: '+1d4 to one ability check' }),
  'spare the dying': SP(0, 'buff', { range: 5, cond: 'stable', text: 'is stabilised' }),
  'magic missile': SP(1, 'auto', { range: 120, dmg: '1d4+1', type: 'force', count: 3, text: '3 darts that never miss' }),
  'guiding bolt': SP(1, 'atk', { range: 120, dmg: '4d6', type: 'radiant' }),
  'inflict wounds': SP(1, 'atk', { range: 5, dmg: '3d10', type: 'necrotic' }),
  'witch bolt': SP(1, 'atk', { range: 30, dmg: '1d12', type: 'lightning' }),
  'chromatic orb': SP(1, 'atk', { range: 90, dmg: '3d8', type: 'fire' }),
  'ray of sickness': SP(1, 'atk', { range: 60, dmg: '2d8', type: 'poison' }),
  'burning hands': SP(1, 'area', { shape: 'cone', size: 15, origin: 'self', save: 'dex', dmg: '3d6', type: 'fire', half: true }),
  'thunderwave': SP(1, 'area', { shape: 'cube', size: 15, origin: 'self', save: 'con', dmg: '2d8', type: 'thunder', half: true }),
  'dissonant whispers': SP(1, 'save', { range: 60, save: 'wis', dmg: '3d6', type: 'psychic', half: true }),
  'cure wounds': SP(1, 'heal', { range: 5, dmg: '1d8' }),
  'healing word': SP(1, 'heal', { range: 60, dmg: '1d4', bonus: true }),
  'bless': SP(1, 'buff', { range: 30, count: 3, cond: 'blessed', text: '+1d4 to attacks and saves' }),
  'bane': SP(1, 'save', { range: 30, save: 'cha', count: 3, cond: 'baned', text: '-1d4 to attacks and saves' }),
  'shield of faith': SP(1, 'buff', { range: 60, bonus: true, cond: 'shield of faith', text: '+2 AC' }),
  'mage armor': SP(1, 'buff', { range: 5, text: 'AC 13 + DEX' }),
  "hunter's mark": SP(1, 'mark', { bonus: true, range: 90, dice: '1d6', weaponOnly: true, text: '+1d6 damage on weapon hits against it' }),
  'hex': SP(1, 'mark', { bonus: true, range: 90, dice: '1d6', text: '+1d6 necrotic on hits against it' }),
  'divine favor': SP(1, 'mark', { bonus: true, self: true, dice: '1d4', weaponOnly: true, text: '+1d4 radiant on weapon hits' }),
  'sleep': SP(1, 'area', { shape: 'circle', size: 20, origin: 'point', range: 90, dmg: '5d8', cond: 'asleep', text: '5d8 HP worth of creatures fall asleep, weakest first' }),
  'faerie fire': SP(1, 'area', { shape: 'cube', size: 20, origin: 'point', range: 60, save: 'dex', cond: 'outlined', text: 'outlined: attacks against them have advantage' }),
  'entangle': SP(1, 'area', { shape: 'cube', size: 20, origin: 'point', range: 90, save: 'str', cond: 'restrained', text: 'restrained' }),
  'shatter': SP(2, 'area', { shape: 'circle', size: 10, origin: 'point', range: 60, save: 'con', dmg: '3d8', type: 'thunder', half: true }),
  'scorching ray': SP(2, 'atk', { range: 120, dmg: '2d6', type: 'fire', text: '3 rays (one roll here)' }),
  'spiritual weapon': SP(2, 'atk', { range: 60, dmg: '1d8', type: 'force', mod: true, bonus: true }),
  'misty step': SP(2, 'move', { range: 30, bonus: true, text: 'teleport up to 30 ft' }),
  'hold person': SP(2, 'save', { range: 60, save: 'wis', cond: 'paralyzed', text: 'paralyzed' }),
  'aid': SP(2, 'buff', { range: 30, count: 3, text: '+5 max HP' }),
  'fireball': SP(3, 'area', { shape: 'circle', size: 20, origin: 'point', range: 150, save: 'dex', dmg: '8d6', type: 'fire', half: true }),
  'lightning bolt': SP(3, 'area', { shape: 'line', size: 100, origin: 'self', save: 'dex', dmg: '8d6', type: 'lightning', half: true }),
};

// Utility spells: no mechanics, the log says what they do. The first 12 are cantrips.
const UTIL: [string, string][] = [
  ['light', 'an object sheds bright light for an hour'], ['mage hand', 'a spectral hand moves a small object (30 ft)'],
  ['prestidigitation', 'a small magic trick'], ['minor illusion', 'a sound or a small image'], ['mending', 'repairs a break or tear'],
  ['message', 'whispers a message to someone within 120 ft'], ['druidcraft', 'a small nature effect'],
  ['thaumaturgy', 'a minor wonder (booming voice, tremors)'], ['resistance', '+1d4 to one saving throw'],
  ['true strike', 'advantage on the next attack against one target'], ['friends', 'advantage on CHA checks against one creature'],
  ['dancing lights', 'up to four floating lights'], ['detect magic', 'senses magic within 30 ft'], ['identify', 'learns what a magic item does'],
  ['feather fall', 'up to five falling creatures float down'], ['find familiar', 'summons a familiar spirit'],
  ['comprehend languages', 'understands any spoken language'], ['speak with animals', 'can talk with beasts'],
  ['disguise self', 'looks like someone else'], ['silent image', 'an image up to a 15 ft cube'], ['fog cloud', 'a 20 ft sphere of thick fog'],
  ['jump', 'jumps three times as far'], ['longstrider', '+10 ft speed'], ['expeditious retreat', 'Dash as a bonus action'],
  ['charm person', 'a humanoid is charmed (WIS save)'], ['command', 'a one-word command (WIS save)'],
  ['heroism', 'immune to fear, temporary HP each turn'], ['sanctuary', 'attackers must make a WIS save first'],
  ['protection from evil and good', 'protected from fiends, undead and the like'], ['goodberry', 'ten berries that each heal 1 HP'],
  ['animal friendship', 'a beast is charmed (WIS save)'], ['alarm', 'an alarm for 8 hours'], ['unseen servant', 'an invisible servant for an hour'],
];
UTIL.forEach(([k, text], i) => (SPELLS[k] ??= SP(i < 12 ? 0 : 1, 'util', { text })));

export const spellKey = (name: string) => name.trim().toLowerCase();
export const spellOf = (name: string): SpellDef | undefined => SPELLS[spellKey(name)];
export const title = (s: string) => s.replace(/(^|[\s(-])([a-z])/g, (_m, a, b) => a + b.toUpperCase());

/* ------------------------------------------------------------------ weapons */

const RANGED: [RegExp, number, number][] = [[/longbow/i, 150, 600], [/heavy crossbow/i, 100, 400], [/hand crossbow/i, 30, 120], [/crossbow/i, 80, 320], [/shortbow|\bbow\b/i, 80, 320], [/sling/i, 30, 120], [/blowgun/i, 25, 100], [/\bdarts?\b/i, 20, 60]];
const THROWN: [RegExp, number, number][] = [[/javelin/i, 30, 120], [/dagger|handaxe|light hammer|\bspear\b|trident/i, 20, 60]];
const FINESSE = /dagger|rapier|shortsword|short sword|scimitar|whip|dart/i;
const REACH = /glaive|halberd|pike|whip|lance/i;

export interface WeaponInfo {
  reach: number; // melee reach in ft (0 = no melee: bows)
  range?: [number, number]; // normal / long range in ft
  thrown: boolean;
  finesse: boolean;
}

/** Reach and range of an attack: from its range text ("80/320 ft", "reach 10 ft"), else from the name. */
export function weaponInfo(a: Attack): WeaponInfo {
  const txt = a.range || '';
  const rm = /(\d+)\s*\/\s*(\d+)/.exec(txt);
  const reachM = /reach\s*(\d+)/i.exec(txt);
  const single = !rm && !reachM && /(\d+)\s*ft/i.exec(txt);
  const known = RANGED.find(r => r[0].test(a.name));
  const thrown = THROWN.find(r => r[0].test(a.name));
  const range: [number, number] | undefined = rm ? [+rm[1], +rm[2]] : single ? [+single[1], +single[1]] : known ? [known[1], known[2]] : thrown ? [thrown[1], thrown[2]] : undefined;
  // a ranged-only weapon (bow, or a range without "reach"/thrown) has no melee
  const rangedOnly = !!known || (!!range && !thrown && !reachM && !/thrown/i.test(txt));
  return { reach: rangedOnly ? 0 : reachM ? +reachM[1] : REACH.test(a.name) ? 10 : 5, range, thrown: !!thrown || /thrown/i.test(txt), finesse: FINESSE.test(a.name) };
}

/* -------------------------------------------------------------- dice text */

const TYPES = /\b(acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)\b/i;

/** "1d6+3 piercing" -> { expr: "1d6+3", type: "piercing" }. */
export function splitDmg(s: string): { expr: string; type: string } {
  const type = (TYPES.exec(s)?.[1] || '').toLowerCase();
  const expr = (s.replace(TYPES, '').match(/[+-]?\s*(\d*d\d+|\d+)(\s*[+-]\s*(\d*d\d+|\d+))*/)?.[0] || '0').replace(/\s+/g, '');
  return { expr, type };
}

/** Multiplies every die count: "1d10+2" x2 -> "2d10+2" (cantrip scaling). */
export const scaleDice = (expr: string, f: number) => (f === 1 ? expr : expr.replace(/(\d*)d(\d+)/g, (_m, n, s) => `${(Number(n) || 1) * f}d${s}`));

/** Average of a dice expression ("2d6+3" -> 10). */
export function avgDice(expr: string) {
  let t = 0;
  for (const m of expr.replace(/\s+/g, '').matchAll(/([+-]?)(?:(\d*)d(\d+)|(\d+))/g)) {
    const sign = m[1] === '-' ? -1 : 1;
    t += sign * (m[4] ? Number(m[4]) : (Number(m[2]) || 1) * (Number(m[3]) + 1) / 2);
  }
  return t;
}

/* ------------------------------------------------------------- characters */

export const SKILLS: Record<string, Ability> = {
  acrobatics: 'dex', animal_handling: 'wis', arcana: 'int', athletics: 'str', deception: 'cha', history: 'int', insight: 'wis',
  intimidation: 'cha', investigation: 'int', medicine: 'wis', nature: 'int', perception: 'wis', performance: 'cha', persuasion: 'cha',
  religion: 'int', sleight_of_hand: 'dex', stealth: 'dex', survival: 'wis',
};
const ABIL_NAMES: Record<string, Ability> = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };

/** "Persuasion", "sleight of hand", "CHA", "charisma" -> "persuasion" / "cha"; null when unknown. */
export function skillKey(s: string): string | null {
  const k = String(s || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!k) return null;
  if (SKILLS[k]) return k;
  if (ABIL_NAMES[k]) return ABIL_NAMES[k];
  if (Object.values(ABIL_NAMES).includes(k as Ability)) return k;
  return Object.keys(SKILLS).find(x => x.startsWith(k)) || null;
}
export const skillLabel = (k: string) => (k.length === 3 ? k.toUpperCase() : title(k.replace(/_/g, ' ')));

export const mod = (score: number) => Math.floor(((Number.isFinite(score) ? score : 10) - 10) / 2);

/** Check bonus for a skill or ability key: the sheet's skill value, else the ability modifier. */
export function checkBonus(sh: Sheet, key: string) {
  if (sh.skills[key] !== undefined) return sh.skills[key];
  return mod(sh.abilities[(SKILLS[key] || key) as Ability]);
}

const CLASSES = ['barbarian', 'bard', 'cleric', 'druid', 'fighter', 'monk', 'paladin', 'ranger', 'rogue', 'sorcerer', 'warlock', 'wizard', 'artificer'];
const CAST: Record<string, Ability> = { cleric: 'wis', druid: 'wis', ranger: 'wis', monk: 'wis', wizard: 'int', artificer: 'int', bard: 'cha', sorcerer: 'cha', warlock: 'cha', paladin: 'cha' };

export interface Stats {
  cls: string; // lower-case class, '' when unknown
  level: number;
  prof: number;
  castAb?: Ability;
  spellDc: number;
  spellAtk: number;
  castMod: number;
  slotsMax: number[]; // index 0 = level 1
  life: boolean; // Life domain cleric
}

export function statsOf(c: Character): Stats {
  const sh = c.sheet;
  const clsText = (sh.cls || '').toLowerCase();
  const cls = CLASSES.find(x => clsText.includes(x)) || '';
  const level = Math.max(1, Math.min(20, sh.level || Number(/\d+/.exec(clsText)?.[0]) || 1));
  const prof = 2 + Math.floor((level - 1) / 4);
  const castAb = CAST[cls];
  const castMod = castAb ? mod(sh.abilities[castAb]) : 0;
  let slotsMax = sh.slots;
  if (!slotsMax) {
    const full = ['bard', 'cleric', 'druid', 'sorcerer', 'wizard'].includes(cls), half = ['paladin', 'ranger', 'artificer'].includes(cls);
    const cl = full ? level : half && level >= 2 ? Math.ceil(level / 2) : 0;
    slotsMax = [];
    if (cl) slotsMax.push(cl === 1 ? 2 : cl === 2 ? 3 : 4);
    if (cl >= 3) slotsMax.push(cl === 3 ? 2 : 3);
    if (cl >= 5) slotsMax.push(cl === 5 ? 2 : 3);
    if (cls === 'warlock') {
      slotsMax = Array(Math.min(5, Math.ceil(level / 2))).fill(0);
      slotsMax[slotsMax.length - 1] = level === 1 ? 1 : level < 11 ? 2 : 3;
    }
  }
  return { cls, level, prof, castAb, castMod, spellDc: 8 + prof + castMod, spellAtk: prof + castMod, slotsMax, life: /\blife\b/.test(clsText) };
}

/** Saving throw bonus: the sheet's total when given, else the modifier plus proficiency. */
export function saveBonus(c: Character, ab: Ability) {
  const sh = c.sheet;
  return sh.saves[ab] ?? mod(sh.abilities[ab]) + (sh.saveProf.includes(ab) ? statsOf(c).prof : 0);
}

export const acOf = (c: Character) => c.sheet.ac + (c.conditions.includes('shield of faith') ? 2 : 0);

/** Cantrip damage dice multiply at levels 5, 11, 17. */
export const cantripScale = (level: number) => (level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1);
