// Rules data shared by the engine (server/rules) and the action bar (shared/hotbar.ts): spells, weapon
// ranges, skills, class tables and small dice-text helpers. The spells themselves: shared/spells/ (PHB levels 0-3).
import type { Ability, Attack, Character, Sheet } from './types.ts';
import { SKILLS, classLevels, mod, multiSlots, profBonus, slotsFor, type ClassLevel } from './classes/common.ts';
import { CLASSES } from './classes/index.ts';
import { CLASS_IDS, type ClassId } from './classes/types.ts';
import { exhaustionOf } from './classes/barbarian.ts';

export { ALL_SPELLS as SPELLS, addDice, cantripScale, classSpells, scaleDice, spellCount, spellDice, upcasts } from './spells/index.ts';
export type { CasterClass, CastTime, School, Shape, SpellDef, SpellKind, Zone, ZoneHit } from './spells/index.ts';
import { featSpells } from './feats.ts';
import { itemFx } from './magic.ts';
import { ALL_SPELLS as SPELLS, classSpells, type CasterClass, type SpellDef } from './spells/index.ts';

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

/** A stat block's extra damage after "plus" ("1d8+3 slashing plus 1d6 necrotic" -> [{ 1d6, necrotic }]). */
export const ridersOf = (s: string) => s.split(/\bplus\b/i).slice(1).map(splitDmg).filter(r => r.expr !== '0');

/** Average damage of an attack's damage text, riders included. */
export const avgHit = (s: string) => avgDice(splitDmg(s).expr) + ridersOf(s).reduce((t, r) => t + avgDice(r.expr), 0);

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

export { SKILLS, mod };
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

/** Check bonus for a skill or ability key: the sheet's skill value, else the ability modifier. */
export function checkBonus(sh: Sheet, key: string) {
  if (sh.skills[key] !== undefined) return sh.skills[key];
  return mod(sh.abilities[(SKILLS[key] || key) as Ability]);
}

export interface Stats {
  cls: ClassId | ''; // the class (shared/classes), '' when unknown
  sub: string; // subclass id, '' when none
  level: number;
  prof: number;
  castAb?: Ability;
  spellDc: number;
  spellAtk: number;
  castMod: number;
  castLevel: number; // the level spells scale with (cantrip tiers): the class level, or a creature's caster level
  slotsMax: number[]; // index 0 = level 1
  life: boolean; // Life domain cleric
  classes: ClassLevel[]; // every class with its level and subclass (multiclassing); the first is `cls`
}

/** A class's spellcasting (its own, or its subclass's: Eldritch Knight, Arcane Trickster). */
const castingOf = (e: ClassLevel) => CLASSES[e.id]?.spellcasting || CLASSES[e.id]?.subclasses.find(s => s.id === e.subclass)?.spellcasting;
/** The spell is one this class casts: on its list, or its subclass's (domain spells, patron spells). */
export function castsAs(e: ClassLevel, key: string) {
  const sc = castingOf(e), sp = SPELLS[key];
  if (!sc || !sp) return false;
  const sub = CLASSES[e.id].subclasses.find(s => s.id === e.subclass);
  return (sc.list === 'artificer' ? classSpells('artificer').includes(key) : sp.classes.includes(sc.list as CasterClass)) || !!sub?.expanded?.includes(key) || Object.values(sub?.spells || {}).some(l => l.includes(key));
}

/** Class, level and the numbers that follow from them (class data in shared/classes). Sheets without a
 *  classId (NPCs, old saves) are read from the cls text ("Cleric 1 (Life)"). Multiclassed sheets: `level` is the
 *  character level (proficiency, cantrips), slots from the multiclass table; `spell` = the spell being cast or shown:
 *  its DC and attack use the ability of the class that casts it (else the best of the character's casting abilities). */
export function statsOf(c: Character, spell?: string): Stats {
  const sh = c.sheet;
  const clsText = (sh.cls || '').toLowerCase();
  const cls = (sh.classId && CLASSES[sh.classId] ? sh.classId : CLASS_IDS.find(x => clsText.includes(x))) || '';
  const level = Math.max(1, Math.min(20, sh.level || Number(/\d+/.exec(clsText)?.[0]) || 1));
  const fx = itemFx(c); // magic items: Rod of the Pact Keeper, Wand of the War Mage, Ioun Stone of Mastery
  const prof = profBonus(level) + (fx.prof || 0);
  const def = cls ? CLASSES[cls] : undefined;
  const sub = def?.subclasses.find(x => x.id === sh.subclass);
  const listed = classLevels(sh).filter(e => CLASSES[e.id]);
  const classes: ClassLevel[] = listed.length ? listed : cls ? [{ id: cls, level, subclass: sub?.id }] : [];
  const multi = classes.length > 1;
  let sc = def?.spellcasting || sub?.spellcasting;
  let dcAb = def?.dcAbility;
  if (multi) {
    const casting = classes.filter(e => castingOf(e));
    const best = (list: ClassLevel[]) => list.reduce<ClassLevel | undefined>((a, b) => (!a || mod(sh.abilities[castingOf(b)!.ability]) > mod(sh.abilities[castingOf(a)!.ability]) ? b : a), undefined);
    const by = (spell && casting.filter(e => castsAs(e, spell))) || [];
    const pick = best(by.length ? by : casting);
    sc = pick ? castingOf(pick) : undefined;
    dcAb = classes.map(e => CLASSES[e.id].dcAbility).find(Boolean); // the monk's Ki DC
  }
  const own = sh.spellcasting; // a creature's own (stat block) spellcasting wins
  // granted spells (grant_spell) on a sheet without a casting ability use its best of INT/WIS/CHA
  const castAb = own?.ability || sc?.ability || dcAb || (sh.granted?.length ? (['int', 'wis', 'cha'] as const).reduce((a, b) => (sh.abilities[b] > sh.abilities[a] ? b : a)) : undefined);
  const castMod = castAb ? mod(sh.abilities[castAb]) : 0;
  const slotsMax = sh.slots || (multi ? multiSlots(classes.map(e => ({ kind: castingOf(e)?.kind, level: e.level }))) : sc ? slotsFor(sc.kind, level) : []);
  return {
    cls, sub: sub?.id || '', level, prof, castAb, castMod, spellDc: (own?.dc ?? 8 + prof + castMod) + (fx.spellDc || 0), spellAtk: (own?.atk ?? prof + castMod) + (fx.spellAtk || 0),
    castLevel: Math.max(1, Math.min(20, own?.level || level)), slotsMax, life: classes.some(e => e.subclass === 'life') || /\blife\b/.test(clsText), classes,
  };
}

/** A creature's innate spell (no slot): its uses per day (0 = at will), when the spell isn't also one it casts
 *  with slots (those come first). */
export function innateOf(sh: Sheet, key: string): number | undefined {
  const own = classInnate(sh).find(g => g.spells.includes(key)); // the class's (ClassDef.innate) win: Mystic Arcanum is also in `spells`
  if (own) return own.per;
  if (sh.spells.some(x => spellKey(x) === key)) return;
  const given = sh.granted?.find(g => g.key === key && g.per !== undefined); // the DM's grant_spell
  if (given) return given.per;
  const feat = featSpells(sh).find(f => f.key === key); // Magic Initiate, Fey Touched...: at will or once per long rest
  if (feat) return feat.per;
  return sh.spellcasting?.innate?.find(g => g.spells.some(x => spellKey(x) === key))?.per;
}
const classInnate = (sh: Sheet) => classLevels(sh).flatMap(e => CLASSES[e.id]?.innate?.(sh) || []);
/** Every innate spell key of a creature. */
export const innateSpells = (sh: Sheet) => [...(sh.spellcasting?.innate || []).flatMap(g => g.spells.map(spellKey)), ...classInnate(sh).flatMap(g => g.spells), ...featSpells(sh).map(f => f.key), ...(sh.granted || []).filter(g => g.per !== undefined).map(g => g.key)];
/** The resource that counts an innate spell's uses today. */
export const dayKey = (key: string) => `day:${key}`;

/** Saving throw bonus: the sheet's total when given, else the modifier plus proficiency. */
export function saveBonus(c: Character, ab: Ability) {
  const sh = c.sheet;
  return sh.saves[ab] ?? mod(sh.abilities[ab]) + (sh.saveProf.includes(ab) ? statsOf(c).prof : 0);
}

/** Armour class with spell effects: Mage Armor (13 + DEX), Barkskin (at least 16), Shield (+5), Shield of
 *  Faith and Haste (+2), Warding Bond (+1), Slow (-2). */
export function acOf(c: Character) {
  const has = (x: string) => c.conditions.includes(x);
  const ids = statsOf(c).classes.map(e => e.id);
  let ac = c.sheet.ac;
  for (const id of ids) ac = CLASSES[id].ac?.(c, ac) || ac; // the classes: Unarmored Defense (each takes the better AC: two don't stack)
  if (!ids.includes('fighter') && c.sheet.feats?.length) ac = CLASSES.fighter.ac!(c, ac); // the fighter's Defense / Evasive Footwork through Fighting Initiate / Martial Adept
  if (has('mage armor')) ac = Math.max(ac, 13 + mod(c.sheet.abilities.dex));
  if (has('barkskin')) ac = Math.max(ac, 16);
  return ac + (has('shield') ? 5 : 0) + (has('shield of faith') ? 2 : 0) + (has('hasted') ? 2 : 0) + (has('warding bond') ? 1 : 0) - (has('slowed') ? 2 : 0);
}

/** A spell's range in feet for this caster: the spell's, through the class's `spellRange` (Eldritch Spear). */
export function rangeOf(c: Character, key: string) {
  const ft = SPELLS[key]?.range || 0, ids = statsOf(c).classes.map(e => e.id);
  let out = ft;
  for (const id of ids) out = CLASSES[id].spellRange?.(c, key, out) || out;
  if (!ids.includes('warlock') && c.sheet.feats?.some(f => f.id === 'eldritch-adept')) out = CLASSES.warlock.spellRange!(c, key, out); // Eldritch Spear through Eldritch Adept
  if (!ids.includes('sorcerer') && c.conditions.includes('distant')) out = CLASSES.sorcerer.spellRange!(c, key, out); // Distant Spell through Metamagic Adept
  return SPELLS[key]?.kind === 'atk' && c.sheet.feats?.some(f => f.id === 'spell-sniper') ? out * 2 : out; // Spell Sniper
}

/** Walking speed in feet: the sheet's, through the class's `speed` (Fast Movement, Unarmored Movement). Grappled and
 *  restrained make it 0 (not under Freedom of Movement); exhaustion halves it (level 2) or makes it 0 (level 5);
 *  grappling someone (dragging them along) halves it; a surprised creature can't move on its first turn. */
export function speedOf(c: Character) {
  const ids = statsOf(c).classes.map(e => e.id), has = (x: string) => c.conditions.includes(x);
  if (has('stopped') || has('surprised')) return 0; // Sentinel: speed 0 for the rest of the turn
  if ((has('grappled') || has('restrained')) && !has('free moving')) return 0;
  const tired = exhaustionOf(c);
  if (tired >= 5) return 0;
  let ft: number | undefined;
  for (const id of ids) ft = CLASSES[id].speed?.(c, ft ?? c.sheet.speed) ?? ft; // Fast Movement and Unarmored Movement add up
  // spells: Fly 60 ft, Gaseous Form 10 ft, Longstrider +10, Ray of Frost -10, Haste doubles, Slow and Spirit Guardians halve, Otto's dance stops it
  if (has('dancing') || has('levitating')) return 0; // Levitate: it floats and can only push itself along walls
  let v = has('flying') ? Math.max(60, ft ?? c.sheet.speed) : has('gaseous') ? 10 : (ft ?? c.sheet.speed);
  if (!has('gaseous') && !has('prone')) v = Math.max(v, c.sheet.speeds?.fly || 0); // a stat block's fly speed when it is faster (knocked prone: on the ground)
  v += (has('longstrider') ? 10 : 0) - (has('chilled') ? 10 : 0);
  if (has('hasted') || has('speedy')) v *= 2; // speedy: Boots of Speed (doubling twice doesn't stack)
  if (has('slowed')) v /= 2;
  if (has('halfspeed') || has('buffeted')) v /= 2; // inside Spirit Guardians, inside someone's Warding Wind
  if (has('sphered')) v /= 2; // Otiluke's Resilient Sphere: it rolls the sphere at half its speed
  if (tired >= 2) v /= 2;
  // shortcut: dragging a creature two or more sizes smaller doesn't halve it by the PHB; not told apart
  if (has('grappling')) v /= 2;
  return Math.max(0, Math.floor(v));
}
/** Dashes taken this turn: 'dashing' is one, 'dashing:N' N (Dash with the action, then Cunning Action's Dash: 2). */
export const dashesOf = (c: Character) => Math.max(c.conditions.includes('dashing') ? 1 : 0, ...c.conditions.filter(x => x.startsWith('dashing:')).map(x => Number(x.slice(8)) || 0));
/** The movement a creature has this turn: its speed (speedOf), once more for each Dash. The server's move budget;
 *  the clients show the same (feet left, reachable squares, aim range). */
export const moveSpeed = (c: Character) => speedOf(c) * (1 + dashesOf(c));
/** Crawling (prone, PHB): every foot moved costs 1 more (3 in difficult terrain, not 4). The server charges it
 *  (shared/collision.ts moveCost), the clients pass `crawl` to reachable. */
export const crawlCost = (c: Character) => (c.conditions.includes('prone') ? 2 : 1);

