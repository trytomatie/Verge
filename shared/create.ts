// Character creation and level-up rules, shared by the screens (client/src/create, live preview) and the
// server (server/rules/create.ts validates and applies). Everything is read from the data: races
// (shared/races.ts), backgrounds (shared/backgrounds.ts), classes (shared/classes: features with
// `choices`, subclasses, spellcasting tables) and spells (shared/spells: class lists). No class is named here.
//
// Validation returns a message (msg key + params, refusal keys `err.cc.*`) or null when all is well.
import { BACKGROUNDS, backgroundOf, TOOL_GROUPS } from './backgrounds.ts';
import { MULTI_PROFS, SKILL_KEYS, SKILLS, classLevels, mod, multiMissing, profBonus, sheetSlots, slotsFor } from './classes/common.ts';
import { alwaysPrepared, CLASSES, setClasses } from './classes/index.ts';
import type { ClassDef, ClassFeature, ClassId, Spellcasting, SubclassDef } from './classes/types.ts';
import { CLASS_IDS } from './classes/types.ts';
import { applyFeat, featAbility, featHp, validateFeat } from './feat-rules.ts';
import type { SheetFeat } from './feats.ts';
import { msg, tr } from './i18n/index.ts';
import { DRAGON_TYPES, LANGUAGES, RACES, TRAIT_NAMES, raceOf, subraceOf, type RaceBase, type RaceChoice } from './races.ts';
import { ALL_SPELLS, classSpells } from './spells/index.ts';
import { ensureAmmo } from './gear.ts';
import type { CasterClass } from './spells/def.ts';
import { ABILITIES, type Ability, type Attack, type Character, type Sheet } from './types.ts';

export type Picks = Record<string, string | string[]>;
export type Scores = Record<Ability, number>;

/* ------------------------------------------------------------------ abilities */

export const POINT_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
export const POINTS = 27;
export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
export type Method = 'pointbuy' | 'array' | 'roll';
export const pointsSpent = (base: Scores) => ABILITIES.reduce((n, a) => n + (POINT_COST[base[a]] ?? 99), 0);
const sameMultiset = (a: number[], b: number[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** 4d6, drop the lowest, six times. */
export function rollScores(rng: (sides: number) => number): number[] {
  return Array.from({ length: 6 }, () => {
    const d = [rng(6), rng(6), rng(6), rng(6)].sort((x, y) => x - y);
    return d[1] + d[2] + d[3];
  });
}

/** Starting gold instead of equipment (PHB p. 143): [d4 count, multiplier]. */
export const START_GOLD: Record<ClassId, [number, number]> = {
  barbarian: [2, 10], bard: [5, 10], cleric: [5, 10], druid: [2, 10], fighter: [5, 10], monk: [5, 1],
  paladin: [5, 10], ranger: [5, 10], rogue: [4, 10], sorcerer: [3, 10], warlock: [4, 10], wizard: [4, 10], artificer: [5, 10], // artificer: TCE
};

/** Ability Score Improvement levels (PHB): every class at 4/8/12/16/19, fighters also at 6/14, rogues at 10.
 *  A class feature whose id starts with 'asi' marks more levels. */
const ASI_LEVELS = [4, 8, 12, 16, 19];
const ASI_EXTRA: Partial<Record<ClassId, number[]>> = { fighter: [6, 14], rogue: [10] };
export const isAsiLevel = (def: ClassDef, level: number) =>
  ASI_LEVELS.includes(level) || !!ASI_EXTRA[def.id]?.includes(level) || def.features.some(f => f.level === level && f.id.startsWith('asi'));

/* ------------------------------------------------------------------ weapons and armor */
// shortcut: own small PHB tables; switch to shared/items.ts once that catalog is committed.

type Weapon = { dice: string; type: string; cat: 'simple' | 'martial'; finesse?: boolean; ranged?: boolean };
const W = (dice: string, type: string, cat: 'simple' | 'martial', flags = ''): Weapon => ({ dice, type, cat, finesse: flags.includes('f'), ranged: flags.includes('r') });
export const WEAPONS: Record<string, Weapon> = {
  'light crossbow': W('1d8', 'piercing', 'simple', 'r'), 'hand crossbow': W('1d6', 'piercing', 'martial', 'r'), 'heavy crossbow': W('1d10', 'piercing', 'martial', 'r'),
  'light hammer': W('1d4', 'bludgeoning', 'simple'), 'war pick': W('1d8', 'piercing', 'martial'), greatclub: W('1d8', 'bludgeoning', 'simple'),
  club: W('1d4', 'bludgeoning', 'simple'), dagger: W('1d4', 'piercing', 'simple', 'f'), handaxe: W('1d6', 'slashing', 'simple'), javelin: W('1d6', 'piercing', 'simple'),
  mace: W('1d6', 'bludgeoning', 'simple'), quarterstaff: W('1d6', 'bludgeoning', 'simple'), sickle: W('1d4', 'slashing', 'simple'), spear: W('1d6', 'piercing', 'simple'),
  dart: W('1d4', 'piercing', 'simple', 'fr'), shortbow: W('1d6', 'piercing', 'simple', 'r'), sling: W('1d4', 'bludgeoning', 'simple', 'r'),
  battleaxe: W('1d8', 'slashing', 'martial'), flail: W('1d8', 'bludgeoning', 'martial'), glaive: W('1d10', 'slashing', 'martial'), greataxe: W('1d12', 'slashing', 'martial'),
  greatsword: W('2d6', 'slashing', 'martial'), halberd: W('1d10', 'slashing', 'martial'), lance: W('1d12', 'piercing', 'martial'), longsword: W('1d8', 'slashing', 'martial'),
  maul: W('2d6', 'bludgeoning', 'martial'), morningstar: W('1d8', 'piercing', 'martial'), pike: W('1d10', 'piercing', 'martial'), rapier: W('1d8', 'piercing', 'martial', 'f'),
  scimitar: W('1d6', 'slashing', 'martial', 'f'), shortsword: W('1d6', 'piercing', 'martial', 'f'), trident: W('1d6', 'piercing', 'martial'), warhammer: W('1d8', 'bludgeoning', 'martial'),
  whip: W('1d4', 'slashing', 'martial', 'f'), longbow: W('1d8', 'piercing', 'martial', 'r'), blowgun: W('1', 'piercing', 'martial', 'r'),
};
const WEAPON_NAMES = Object.keys(WEAPONS).sort((a, b) => b.length - a.length);
const ARMOR: [string, number, 'light' | 'medium' | 'heavy'][] = [
  ['studded leather', 12, 'light'], ['padded', 11, 'light'], ['leather', 11, 'light'], ['chain shirt', 13, 'medium'], ['hide', 12, 'medium'], ['scale mail', 14, 'medium'],
  ['breastplate', 14, 'medium'], ['half plate', 15, 'medium'], ['ring mail', 14, 'heavy'], ['chain mail', 16, 'heavy'], ['splint', 17, 'heavy'], ['plate', 18, 'heavy'],
];
export const weaponIn = (item: string) => WEAPON_NAMES.find(w => item.toLowerCase().includes(w));

/** AC from the armor and shield in the inventory (no armor: 10 + DEX). */
export function acFrom(inventory: string[], dex: number) {
  const inv = inventory.map(i => i.toLowerCase());
  const armor = ARMOR.find(([n]) => inv.some(i => i.includes(n) && !/\bkit\b/.test(i)));
  const m = mod(dex);
  const base = !armor ? 10 + m : armor[2] === 'light' ? armor[1] + m : armor[2] === 'medium' ? armor[1] + Math.min(2, m) : armor[1];
  return base + (inv.some(i => /\bshield\b/.test(i)) ? 2 : 0);
}

const proficientWith = (sh: Sheet, w: string) => {
  const list = sh.profs?.weapons || [];
  return list.includes(WEAPONS[w].cat) || list.includes(w.replace(/ /g, '-'));
};

/** One attack line for a known weapon, from the sheet's scores and proficiencies. */
export function attackFor(sh: Sheet, w: string): Attack {
  const d = WEAPONS[w];
  const ab = d.ranged && !d.finesse ? sh.abilities.dex : d.finesse ? Math.max(sh.abilities.str, sh.abilities.dex) : sh.abilities.str;
  const m = mod(ab);
  const name = w.replace(/(^|\s)([a-z])/g, (_x, s, c) => s + c.toUpperCase());
  return { name, bonus: m + (proficientWith(sh, w) ? profBonus(sh.level) : 0), damage: `${d.dice}${m ? (m > 0 ? `+${m}` : m) : ''} ${d.type}` };
}

/* ------------------------------------------------------------------ class data, read generically */

export const subOf = (def: ClassDef, id?: string): SubclassDef | undefined => def.subclasses.find(s => s.id === id);
/** A stand-in creature for `when` checks of features (warlock invocations, pact boons) and alwaysPrepared. */
const asChar = (sh: Partial<Sheet>): Character => ({ id: '_', kind: 'pc', side: 'party', conditions: [], sheet: { ...sh } as Sheet });
const hasFeat = (f: ClassFeature, c: Character) => f.level <= c.sheet.level && (!f.when || f.when(c));

/** The features gained going from `from` (level 0 = a new character) to `to`: class and subclass features
 *  up to the level whose `when` holds with the picks, minus what the sheet had before. Picks can unlock
 *  more features (a pact boon, an invocation), so the screens recompute this after every pick. */
export function gainedFeatures(def: ClassDef, from: Partial<Sheet> & { level: number }, to: Partial<Sheet> & { level: number }): ClassFeature[] {
  const oldC = asChar(from), newC = asChar(to);
  const oldSub = subOf(def, from.subclass), newSub = subOf(def, to.subclass);
  const had = new Set([...def.features, ...(oldSub?.features || [])].filter(f => from.level > 0 && hasFeat(f, oldC)));
  return [...def.features, ...(newSub?.features || [])].filter(f => hasFeat(f, newC) && !had.has(f));
}

/** What a feature's pick does to the sheet. Choice.grants when the class sets it; otherwise skill picks of
 *  a feature called expertise-* give expertise, other skill picks give proficiency. */
export function grantsOf(f: ClassFeature): 'skill' | 'expertise' | 'skill+expertise' | undefined {
  const c = f.choices;
  if (!c) return;
  if (c.grants) return c.grants;
  if (c.key !== 'skill') return;
  return f.id.startsWith('expertise') ? 'expertise' : 'skill';
}

export interface SpellPlan {
  sc: Spellcasting;
  maxLvl: number; // highest spell level castable (0 = cantrips only)
  cantrips: number; // cantrips known in total
  known: number; // spells known in total (known casters), spellbook size (wizard); 0 for prepared casters
  book: boolean; // spellbook: `known` spells in the book, `prepared` of them prepared
  prepared: number; // prepared spells (prepared casters and spellbooks), 0 otherwise
  cantripList: string[]; // spell keys
  spellList: string[]; // levelled spell keys up to maxLvl (subclass `expanded` spells included)
  always: string[]; // always prepared (classes alwaysPrepared: domain, oath, circle spells); shown locked, not stored
  fixedCantrips: string[]; // cantrips that come by themselves, counted in `cantrips` (Spellcasting.always)
  schools?: string[]; // known spells must be of these schools ...
  anySchool: number; // ... except this many
}

/** Which spells a class (+ subclass) at `level` picks. null = no spellcasting. `choices` feed the
 *  subclass's picked spells (Circle of the Land terrain). */
export function spellPlan(def: ClassDef, sub: SubclassDef | undefined, level: number, abilities: Scores, choices?: Picks): SpellPlan | null {
  const sc = def.spellcasting || sub?.spellcasting;
  if (!sc) return null;
  const slots = slotsFor(sc.kind, level);
  const maxLvl = slots.length;
  const list = sc.list as CasterClass;
  const spellList = [...new Set([...classSpells(list, maxLvl), ...(sub?.expanded || []).filter(k => ALL_SPELLS[k] && ALL_SPELLS[k].lvl <= maxLvl)])].filter(k => ALL_SPELLS[k]?.lvl > 0);
  const always = alwaysPrepared({ classId: def.id, subclass: sub?.id, level, choices } as Sheet).filter(k => ALL_SPELLS[k]);
  return {
    sc, maxLvl, always,
    fixedCantrips: sc.always || [],
    schools: sc.schools,
    anySchool: sc.anySchool?.(level) || 0,
    cantrips: sc.cantrips(level),
    known: maxLvl ? sc.known?.(level) || 0 : 0,
    book: !!(sc.known && sc.prepared),
    prepared: maxLvl && sc.prepared ? sc.prepared(level, mod(abilities[sc.ability])) : 0,
    cantripList: classSpells(list, 0),
    spellList,
  };
}

/* ------------------------------------------------------------------ picks */

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);

/** null when `picks` are `count` distinct entries of `options` (fewer only when there aren't enough options). */
function checkPicks(picks: unknown, count: number, options: string[], what: string): string | null {
  const p = asList(picks);
  const need = Math.min(count, options.length);
  if (p.length !== need || new Set(p).size !== p.length) return msg('err.cc.pickN', { n: need, _what: what });
  const bad = p.find(x => !options.includes(x));
  return bad ? msg('err.cc.badPick', { pick: bad, _what: what }) : null;
}

/** The options of a race choice (cantrips come from the class list it names). */
export const raceChoiceOptions = (c: RaceChoice) => (c.key === 'cantrip' ? classSpells((c.list || 'wizard') as CasterClass, 0) : c.options || []);
export const raceChoices = (race?: RaceBase, sub?: RaceBase) => [...(race?.choices || []), ...(sub?.choices || [])];

/** Class tools that are a pick ('instrument') count once each; the rest are fixed. */
export const toolPicks = (tools: string[]) => tools.filter(x => TOOL_GROUPS[x]);
export const fixedTools = (tools: string[]) => tools.filter(x => !TOOL_GROUPS[x]);

/** Splits an equipment option into inventory lines: "Leather armor, longbow, 20 arrows" -> 3 lines. */
export const itemsOf = (option: string) =>
  option.split(/,\s*|\s+and\s+/).map(s => s.trim().replace(/^(an?|and)\s+/i, '')).filter(Boolean).map(s => s[0].toUpperCase() + s.slice(1))
    .flatMap(s => GENERIC_WEAPONS[s] || [counted(s)]);

/** "Two daggers" -> "Dagger (2)" (a stack the thrown ones come off), "Quiver of 20 arrows" -> "20 arrows" (counted ammunition). */
const WORD_N: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, ten: 10 };
function counted(s: string) {
  const q = /^quiver of (.+)$/i.exec(s);
  if (q) return q[1];
  const m = /^(two|three|four|five|ten)\s+(.+)$/i.exec(s), w = m && weaponIn(m[2]);
  return m && w ? `${w[0].toUpperCase()}${w.slice(1)} (${WORD_N[m[1].toLowerCase()]})` : s;
}

/** "A martial weapon" & co. become a real weapon, so the new PC has an attack on the bar.
 *  shortcut: fixed picks, a weapon picker in the builder when players want to choose. */
const GENERIC_WEAPONS: Record<string, string[]> = {
  'Martial weapon': ['Longsword'], 'Martial melee weapon': ['Longsword'], 'Two martial weapons': ['Longsword', 'Shortsword'],
  'Simple weapon': ['Spear'], 'Simple melee weapon': ['Spear'], 'Two simple melee weapons': ['Handaxe (2)'],
};

/* ------------------------------------------------------------------ character creation */

export interface CreateInput {
  name: string;
  race: string;
  subrace?: string;
  raceChoices?: Record<string, string[]>; // race choice id -> picks
  cls: ClassId;
  subclass?: string; // when the class picks it at level 1
  choices?: Picks; // level-1 feature id -> pick(s)
  skills: string[]; // the class's skill picks
  classTools?: string[]; // one per pick-type class tool ('instrument'), in order
  equipment?: number[]; // the option picked in each class equipment row
  gold?: boolean; // starting gold instead of class and background equipment
  background: string;
  bgTools?: string[]; // one per pick-type background tool, in order
  bgLanguages?: string[];
  method: Method;
  base: Scores; // scores before racial bonuses
  cantrips?: string[];
  spells?: string[]; // known spells / spellbook
  prepared?: string[];
  portrait?: string;
  sprite?: string;
}

/** Final ability scores: the base plus the race's bonuses and picks (Half-Elf +1 to two). */
export function scoresOf(inp: Pick<CreateInput, 'race' | 'subrace' | 'raceChoices' | 'base'>): Scores {
  const race = raceOf(inp.race), sub = subraceOf(race, inp.subrace);
  const out = { ...inp.base };
  for (const r of [race, sub]) for (const [a, n] of Object.entries(r?.abilities || {})) out[a as Ability] += n;
  for (const c of raceChoices(race, sub)) if (c.key === 'ab') for (const a of asList(inp.raceChoices?.[c.id])) if (ABILITIES.includes(a as Ability)) out[a as Ability] += 1;
  return out;
}

/** Skills the creation gives before the class picks: race (fixed and picked) and background. */
export function givenSkills(inp: Partial<CreateInput>): string[] {
  const race = raceOf(inp.race), sub = subraceOf(race, inp.subrace);
  const picked = raceChoices(race, sub).filter(c => c.key === 'skill').flatMap(c => asList(inp.raceChoices?.[c.id]));
  return [...(race?.skills || []), ...(sub?.skills || []), ...picked, ...(backgroundOf(inp.background)?.skills || [])];
}

/** Languages before the background's free picks. */
export function givenLanguages(inp: Partial<CreateInput>): string[] {
  const race = raceOf(inp.race), sub = subraceOf(race, inp.subrace);
  const picked = raceChoices(race, sub).filter(c => c.key === 'tongue').flatMap(c => asList(inp.raceChoices?.[c.id]));
  return [...new Set([...(race?.languages || []), ...(sub?.languages || []), ...picked])];
}

/** Skill proficiencies (and expertise) after the feature picks of `features`, applied to `skills`. */
function applyGrants(features: ClassFeature[], picks: Picks, skills: Set<string>, expertise: Set<string>, tools: Set<string>): string | null {
  for (const f of features) {
    const g = grantsOf(f);
    if (!g) continue;
    for (const p of asList(picks[f.id])) {
      const tool = p.replace(/_/g, '-'); // 'thieves_tools' option = the 'thieves-tools' proficiency
      const has = skills.has(p) || tools.has(tool);
      if (g === 'skill' && has) return msg('err.cc.alreadyProf', { _skill: `skill.${p}` });
      if (g === 'expertise' && !has) return msg('err.cc.notProf', { _skill: `skill.${p}` });
      if (g !== 'expertise') skills.add(p);
      if (g !== 'skill') expertise.add(p);
    }
  }
  return null;
}

/** Checks a creation against the data. `rolled`: the server's 4d6 scores for method 'roll'. */
export function validateCreate(inp: CreateInput, rolled?: number[]): string | null {
  if (!inp || typeof inp !== 'object') return msg('err.cc.bad');
  const race = raceOf(inp.race);
  if (!race) return msg('err.cc.race');
  const sub = subraceOf(race, inp.subrace);
  if (race.subraces.length && !sub) return msg('err.cc.subrace');
  for (const c of raceChoices(race, sub)) {
    const e = checkPicks(inp.raceChoices?.[c.id], c.count, raceChoiceOptions(c), `ccw.${c.key}`);
    if (e) return e;
  }
  const def = CLASSES[inp.cls];
  if (!def) return msg('err.cc.cls');
  const csub = subOf(def, inp.subclass);
  if (def.subclassLevel <= 1 && !csub) return msg('err.cc.subclass');
  if (def.subclassLevel > 1 && inp.subclass) return msg('err.cc.subclass');
  const bg = backgroundOf(inp.background);
  if (!bg) return msg('err.cc.background');

  // abilities
  const base = inp.base;
  if (!base || ABILITIES.some(a => !Number.isInteger(base[a]))) return msg('err.cc.scores');
  if (inp.method === 'pointbuy') {
    if (ABILITIES.some(a => !(base[a] in POINT_COST))) return msg('err.cc.scores');
    if (pointsSpent(base) > POINTS) return msg('err.cc.points', { n: POINTS });
  } else if (inp.method === 'array') {
    if (!sameMultiset(ABILITIES.map(a => base[a]), STANDARD_ARRAY)) return msg('err.cc.array');
  } else if (inp.method === 'roll') {
    if (!rolled || !sameMultiset(ABILITIES.map(a => base[a]), rolled)) return msg('err.cc.rolls');
  } else return msg('err.cc.scores');

  // skills: class picks from its list, nothing twice across race, class and background
  const e1 = checkPicks(inp.skills, def.skills.count, def.skills.from, 'ccw.skills');
  if (e1) return e1;
  const all = [...givenSkills(inp), ...asList(inp.skills)];
  const dup = all.find((s, i) => all.indexOf(s) !== i);
  if (dup) return msg('err.cc.dupSkill', { _skill: `skill.${dup}` });

  // tools and languages
  const ctp = toolPicks(def.tools);
  if (asList(inp.classTools).length !== ctp.length || ctp.some((g, i) => !TOOL_GROUPS[g].includes(asList(inp.classTools)[i]))) return msg('err.cc.tools');
  const btp = toolPicks(bg.tools);
  if (asList(inp.bgTools).length !== btp.length || btp.some((g, i) => !TOOL_GROUPS[g].includes(asList(inp.bgTools)[i]))) return msg('err.cc.tools');
  const known = givenLanguages(inp);
  const e2 = checkPicks(inp.bgLanguages || [], bg.languages, LANGUAGES.filter(l => !known.includes(l)), 'ccw.languages');
  if (e2) return e2;

  // equipment
  if (!inp.gold) {
    const eq = inp.equipment || [];
    if (eq.length !== def.equipment.length || def.equipment.some((row, i) => !Number.isInteger(eq[i]) || eq[i] < 0 || eq[i] >= row.length)) return msg('err.cc.equipment');
  }

  // level-1 feature picks
  const feats = gainedFeatures(def, { level: 0 }, { level: 1, classId: def.id, subclass: csub?.id, choices: inp.choices || {} });
  for (const f of feats) {
    if (!f.choices) continue;
    const e = checkPicks(inp.choices?.[f.id], f.choices.count, f.choices.options, `hb.${f.id}`);
    if (e) return e;
  }
  const tools = new Set([...fixedTools(def.tools), ...asList(inp.classTools), ...fixedTools(bg.tools), ...asList(inp.bgTools), ...(race.tools || []), ...(sub?.tools || [])]);
  const e3 = applyGrants(feats, inp.choices || {}, new Set(all), new Set(), tools);
  if (e3) return e3;

  // spells, then the name (the last step)
  const e4 = checkSpells(spellPlan(def, csub, 1, scoresOf(inp), inp.choices), inp, [], true, null, feats, inp.choices || {});
  if (e4) return e4;
  const name = String(inp.name || '').trim();
  return !name || name.length > 40 ? msg('err.cc.name') : null;
}

/** Spell keys picked through feature choices with key 'sp' (Pact of the Tome cantrips, ritual picks). */
export const featureSpells = (features: ClassFeature[], picks: Picks) => features.filter(f => f.choices?.key === 'sp').flatMap(f => asList(picks[f.id]));

/** A feature pick of spells that IS the class's own cantrip or spell pick (the wizard's Cantrips and
 *  Spellbook features: options all from the class list): 'cantrip' / 'known'; extra spells (Pact of the
 *  Tome, any class's list) give undefined and come on top. */
export function spellPickKind(plan: SpellPlan | null, f: ClassFeature): 'cantrip' | 'known' | undefined {
  const c = f.choices;
  if (!plan || c?.key !== 'sp' || !c.options.length) return;
  if (c.options.every(o => plan.cantripList.includes(o))) return 'cantrip';
  // spells above the slot levels (Mystic Arcanum) are no known-spell pick: they come on top
  if (c.options.every(o => ALL_SPELLS[o]?.lvl > 0 && ALL_SPELLS[o].lvl <= plan.maxLvl && classSpells(plan.sc.list as CasterClass).includes(o))) return 'known';
}

/** How many cantrips / known spells to pick now in the spell step: the plan's numbers minus the plan before
 *  (fixed cantrips such as Mage Hand come by themselves when the spellcasting is new), minus what feature
 *  picks of the class's own spells cover (feats: the features gained now). */
/** School-bound casters (Arcane Trickster, Eldritch Knight): how many known spells from other schools are used and allowed,
 *  and which further picks are blocked (null when the plan has no school rule). `have`: spells known before, `picked`: chosen now. */
export function schoolLimit(plan: SpellPlan, have: Iterable<string>, picked: string[]) {
  if (!plan.schools) return null;
  const off = (k: string) => plan.spellList.includes(k) && !plan.schools!.includes(ALL_SPELLS[k]?.school);
  const used = new Set([...have, ...picked].filter(off)).size;
  return { schools: plan.schools, used, max: plan.anySchool, off, blocked: (k: string) => off(k) && !picked.includes(k) && used >= plan.anySchool };
}

export function spellCounts(plan: SpellPlan, before: SpellPlan | null | undefined, feats: ClassFeature[] = []) {
  const by = (k: string) => feats.filter(f => spellPickKind(plan, f) === k).reduce((n, f) => n + f.choices!.count, 0);
  return {
    cantrips: Math.max(0, plan.cantrips - (before ? before.cantrips : plan.fixedCantrips.length) - by('cantrip')),
    known: Math.max(0, plan.known - (before?.known || 0) - by('known')),
  };
}

/** Spell picks against a plan. `have` = spell keys the sheet already holds; `fresh` = all counts are new. */
function checkSpells(plan: SpellPlan | null, inp: { cantrips?: string[]; spells?: string[]; prepared?: string[] }, have: string[], fresh: boolean, before: SpellPlan | null | undefined, feats: ClassFeature[], picks: Picks): string | null {
  const c = asList(inp.cantrips), p = inp.prepared;
  const s = [...asList(inp.spells), ...feats.filter(f => spellPickKind(plan, f) === 'known').flatMap(f => asList(picks[f.id]))];
  if (!plan) return c.length || s.length || asList(p).length ? msg('err.cc.noSpells') : null;
  const n = spellCounts(plan, fresh ? null : before, feats);
  const e1 = checkPicks(c, n.cantrips, plan.cantripList.filter(k => !have.includes(k) && !plan.fixedCantrips.includes(k)), 'ccw.cantrips');
  if (e1) return e1;
  const e2 = checkPicks(asList(inp.spells), n.known, plan.spellList.filter(k => !have.includes(k)), 'ccw.spells');
  if (e2) return e2;
  // school-bound casters (Eldritch Knight, Arcane Trickster): only `anySchool` known spells from elsewhere
  if (plan.schools) {
    const off = [...have, ...s].filter(k => plan.spellList.includes(k) && !plan.schools!.includes(ALL_SPELLS[k].school));
    if (off.length > plan.anySchool) return msg('err.cc.school', { n: plan.anySchool });
  }
  if (!plan.prepared) return asList(p).length ? msg('err.cc.noPrepare') : null;
  const pool = plan.book ? [...have.filter(k => ALL_SPELLS[k]?.lvl > 0), ...s] : plan.spellList;
  if (p === undefined && !fresh) return null; // level-up: keep what is prepared
  const pp = asList(p);
  const need = Math.min(plan.prepared, pool.filter(k => !plan.always.includes(k)).length);
  if (fresh ? pp.length !== need : pp.length > plan.prepared) return msg('err.cc.pickN', { n: need, _what: 'ccw.prepared' });
  if (new Set(pp).size !== pp.length) return msg('err.cc.pickN', { n: need, _what: 'ccw.prepared' });
  const bad = pp.find(k => !pool.includes(k));
  return bad ? msg('err.cc.badPick', { pick: bad, _what: 'ccw.prepared' }) : null;
}

const spellName = (k: string) => k.replace(/(^|[\s/-])([a-z])/g, (_m, a, b) => a + b.toUpperCase());
const EN = 'en' as const;
const en = (key: string) => tr(EN, key); // sheet lines stay English (campaign content)
const pickText = (f: ClassFeature, v: unknown) => asList(v).map(o => en(`${f.choices!.key}.${o}`)).join(', ');
const featLine = (f: ClassFeature, picks: Picks) => (f.choices && picks[f.id] ? `${f.name}: ${pickText(f, picks[f.id])}` : f.name);
const innate = (race: RaceBase | undefined, sub: RaceBase | undefined, from: number, to: number) =>
  [race, sub].flatMap(r => Object.entries(r?.spells || {}).filter(([l]) => Number(l) >= from && Number(l) <= to).flatMap(([, ks]) => ks));
const clsText = (def: ClassDef, level: number, sub?: SubclassDef) => `${def.name} ${level}${sub ? ` (${sub.name})` : ''}`;

/** Saves, skills, initiative and attacks from scores, proficiencies and level. Sheets made here (raceId set)
 *  get their weapon attacks rebuilt; other attacks (hand-made sheets, magic weapons) get `profDelta` added. */
export function derive(sh: Sheet, profDelta = 0) {
  const p = profBonus(sh.level);
  sh.saves = Object.fromEntries(sh.saveProf.map(a => [a, mod(sh.abilities[a]) + p]));
  if (sh.profs) {
    const skills: Record<string, number> = {};
    for (const k of SKILL_KEYS) {
      const n = (sh.profs.skills.includes(k) ? p : 0) + (sh.profs.expertise?.includes(k) ? p : 0);
      if (n) skills[k] = mod(sh.abilities[SKILLS[k]]) + n;
    }
    sh.skills = skills;
  }
  sh.initBonus = mod(sh.abilities.dex);
  sh.attacks = sh.attacks.map(a => {
    const w = weaponIn(a.name);
    return w && sh.raceId && a.name.toLowerCase() === w ? attackFor(sh, w) : { ...a, bonus: a.bonus + profDelta };
  });
}

/** The sheet a (valid) creation makes. `gold`: rolled starting gold when `inp.gold`. */
export function buildSheet(inp: CreateInput, gold = 0): Sheet {
  const race = raceOf(inp.race) || RACES[0], sub = subraceOf(race, inp.subrace);
  const def = CLASSES[inp.cls] || CLASSES[CLASS_IDS[0]];
  const csub = subOf(def, inp.subclass);
  const bg = backgroundOf(inp.background) || BACKGROUNDS[0];
  const abilities = scoresOf({ ...inp, race: race.id });
  const picks: Picks = { ...(inp.choices || {}) };
  const rc = inp.raceChoices || {};

  const skills = new Set([...givenSkills({ ...inp, race: race.id, background: bg.id }), ...asList(inp.skills)]);
  const expertise = new Set<string>();
  const tools = new Set([...fixedTools(def.tools), ...asList(inp.classTools), ...fixedTools(bg.tools), ...asList(inp.bgTools), ...(race.tools || []), ...(sub?.tools || []),
    ...raceChoices(race, sub).filter(c => c.key === 'prof').flatMap(c => asList(rc[c.id]))]);
  const feats = gainedFeatures(def, { level: 0 }, { level: 1, classId: def.id, subclass: csub?.id, choices: picks });
  applyGrants(feats, picks, skills, expertise, tools);
  for (const t of csub?.profs?.tools || []) tools.add(t);

  const languages = [...new Set([...givenLanguages({ ...inp, race: race.id }), ...asList(inp.bgLanguages)])];
  const dragon = asList(rc.ancestry)[0];
  const traitLine = (id: string) =>
    id === 'darkvision' || id === 'superior_darkvision' ? `${TRAIT_NAMES[id]} ${sub?.darkvision || race.darkvision || 60} ft`
    : id === 'draconic_ancestry' && dragon ? `${TRAIT_NAMES[id]}: ${en(`dragon.${dragon}`)} (${DRAGON_TYPES[dragon]})`
    : TRAIT_NAMES[id] || id;
  const features = [
    ...[...race.traits, ...(sub?.traits || [])].map(traitLine),
    ...feats.map(f => featLine(f, picks)),
    bg.feature,
    `Languages: ${languages.map(l => en(`tongue.${l}`)).join(', ')}`,
  ];

  // the background's "Artisan's tools" / "Musical instrument" is the tool picked for it
  const bgPick = (item: string) => {
    const at = toolPicks(bg.tools).findIndex(g => (item === "Artisan's tools" && g.includes('artisan')) || (item === 'Musical instrument' && g.includes('instrument')));
    return at >= 0 && asList(inp.bgTools)[at] ? en(`prof.${asList(inp.bgTools)[at]}`) : item;
  };
  const inventory = inp.gold ? [] : [...def.equipment.flatMap((row, i) => itemsOf(row[inp.equipment?.[i] ?? 0] || row[0])), ...bg.equipment.map(bgPick)];
  const plan = spellPlan(def, csub, 1, abilities, picks);
  const cantrips = [...asList(inp.cantrips), ...(plan?.fixedCantrips || []), ...featureSpells(feats, picks), ...raceChoices(race, sub).filter(c => c.key === 'cantrip').flatMap(c => asList(rc[c.id])), ...innate(race, sub, 1, 1)];
  const known = asList(inp.spells);
  const prepared = asList(inp.prepared);
  const spellKeys = [...new Set([...cantrips, ...(plan?.book ? known : plan?.prepared ? prepared : known)])]; // always-prepared spells: the bar adds them (alwaysPrepared)
  const conMod = mod(abilities.con);
  const hp = Math.max(1, def.hitDie + conMod) + (sub?.hpPerLevel || race.hpPerLevel || 0) + (csub?.hpPerLevel || 0);
  const resist = [...new Set([...(race.resist || []), ...(sub?.resist || []), ...(dragon ? [DRAGON_TYPES[dragon]] : [])])];

  const sh: Sheet = {
    name: String(inp.name).trim().slice(0, 40),
    race: sub?.name || race.name,
    raceId: race.id,
    subrace: sub?.id,
    cls: clsText(def, 1, csub),
    classId: def.id,
    level: 1,
    subclass: csub?.id,
    choices: Object.keys(picks).length ? picks : undefined,
    profs: {
      skills: [...skills],
      expertise: [...expertise],
      armor: [...new Set([...def.armor, ...(race.armor || []), ...(sub?.armor || []), ...(csub?.profs?.armor || [])])],
      weapons: [...new Set([...def.weapons, ...(race.weapons || []), ...(sub?.weapons || []), ...(csub?.profs?.weapons || [])])],
      tools: [...tools],
    },
    hitDiceUsed: 0,
    background: bg.name,
    portrait: inp.portrait || undefined,
    sprite: inp.sprite || undefined,
    abilities,
    ac: acFrom(inventory, abilities.dex),
    speed: sub?.speed || race.speed,
    initBonus: 0,
    hp: { cur: hp, max: hp, temp: 0 },
    saves: {},
    saveProf: [...def.saves],
    skills: {},
    attacks: [],
    spells: spellKeys.map(spellName),
    ...(plan?.book ? { prepared: prepared.map(spellName) } : {}),
    features,
    inventory,
    gold: inp.gold ? gold : bg.gold,
    ...(resist.length ? { resist } : {}),
  };
  const seen = new Set<string>();
  for (const it of inventory) {
    const w = weaponIn(it);
    if (w && !seen.has(w)) (seen.add(w), sh.attacks.push(attackFor(sh, w)));
  }
  derive(sh);
  ensureAmmo(sh); // starting gold bought no arrows yet: a bow still comes with some (shared/gear.ts)
  sh.gearRules = true;
  return sh;
}

/* ------------------------------------------------------------------ level-up */

/** XP needed for each character level 1-20 (PHB p. 15). */
export const XP_LEVELS = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000];
/** The character level an XP total reaches. */
export const levelForXp = (xp: number) => XP_LEVELS.filter(n => (xp || 0) >= n).length || 1;

export interface LevelInput {
  cls?: ClassId; // the class that gains the level (multiclassing); unset = the sheet's first class
  multiSkills?: string[]; // multiclassing into a class that brings skill picks (bard, ranger, rogue)
  multiTools?: string[]; // ... or tool picks (the bard's instrument), one per pick, in order
  subclass?: string;
  choices?: Picks; // feature id -> pick(s) for the features gained now
  asi?: Partial<Scores>; // +2 to one or +1 to two
  feat?: SheetFeat; // instead of the asi (optional rule, Settings.feats): shared/feats.ts
  cantrips?: string[]; // new cantrips
  spells?: string[]; // new known spells / spellbook entries
  prepared?: string[]; // the whole prepared list (omit to keep it)
  swap?: { from: string; to: string }; // known casters: replace one known spell (swappable) with another of the list
  hp: 'roll' | 'avg';
}

/** Known spells a level-up may replace (PHB: bard, ranger, sorcerer, warlock, Eldritch Knight, Arcane Trickster
 *  "replace one of the spells you know"): the sheet's leveled spells from the class list, not a feature pick
 *  (Pact of the Tome, Mystic Arcanum), a DM grant or a racial spell. Empty for prepared casters and spellbooks. */
export function swappable(sh: Sheet, plan: SpellPlan | null | undefined): string[] {
  if (!plan?.known || plan.book || !sh.classId) return [];
  const owned = classLevels(sh).flatMap(e => [...CLASSES[e.id].features, ...(subOf(CLASSES[e.id], e.subclass)?.features || [])]); // multiclassed: every class's picks
  const race = raceOf(sh.raceId), rsub = subraceOf(race, sh.subrace);
  const fixed = new Set([...featureSpells(owned, sh.choices || {}), ...(sh.granted || []).map(g => g.key), ...innate(race, rsub, 1, 20)]);
  return [...new Set(keysOf(sh))].filter(k => ALL_SPELLS[k]?.lvl > 0 && plan.spellList.includes(k) && !fixed.has(k));
}

const swapKeys = (inp: LevelInput) => (inp.swap ? { from: String(inp.swap.from || '').trim().toLowerCase(), to: String(inp.swap.to || '').trim().toLowerCase() } : undefined);

/** null when the level-up's spell swap (if any) is allowed; `plan` = the new level's. */
function checkSwap(sh: Sheet, inp: LevelInput, plan: SpellPlan | null): string | null {
  const sw = swapKeys(inp);
  if (!sw) return null;
  if (!plan?.known || plan.book) return msg('err.cc.swapNone');
  const { from, to } = sw;
  const taken = new Set([...keysOf(sh), ...asList(inp.spells), ...featureSpells(levelOffer(sh, inp.subclass, inp.choices, sh.abilities, inp.cls)?.features || [], inp.choices || {})]);
  if (!swappable(sh, plan).includes(from) || !plan.spellList.includes(to) || taken.has(to)) return msg('err.cc.swap');
  return null;
}

export interface LevelOffer {
  def: ClassDef; // the class that gains the level (multiclassing: LevelInput.cls)
  level: number; // the new level in that class
  total: number; // the new character level
  newClass: boolean; // multiclassing into a class the character didn't have
  missing: Ability[][]; // newClass: ability groups below 13 (the class's or a current class's prerequisites); empty = allowed
  multiSkills: { count: number; from: string[] }; // newClass: skill picks the class brings (bard, ranger, rogue)
  multiTools: string[]; // newClass: tool picks the class brings ('instrument' for the bard)
  subclasses: SubclassDef[]; // to pick from now (empty = none to pick)
  sub?: SubclassDef; // the subclass after this level (the pick, when given)
  features: ClassFeature[]; // gained now (with the picks given: a pick may unlock more)
  asi: boolean;
  plan: SpellPlan | null;
  before: SpellPlan | null;
  hitDie: number;
  avgHp: number; // what "take the average" gives (CON, racial and subclass extras included)
  hpBonus: number; // added to a rolled die
  profFrom: number;
  profTo: number;
}

/** Extra HP per level from the race (Dwarven Toughness). */
const raceHp = (sh: Sheet) => subraceOf(raceOf(sh.raceId), sh.subrace)?.hpPerLevel || raceOf(sh.raceId)?.hpPerLevel || 0;

/** The classes a sheet could take its next level in: its own, then the others with the multiclass prerequisites they
 *  miss (13 in the new class's abilities and every current class's, PHB p. 163; empty = allowed). */
export function levelClasses(sh: Sheet): { cls: ClassId; level: number; missing: Ability[][] }[] {
  const have = classLevels(sh);
  if (!have.length || sh.level >= 20) return [];
  const blocked = have.flatMap(e => multiMissing(sh.abilities, e.id));
  return [
    ...have.map(e => ({ cls: e.id, level: e.level, missing: [] as Ability[][] })),
    ...CLASS_IDS.filter(id => !have.some(e => e.id === id)).map(id => ({ cls: id, level: 0, missing: [...multiMissing(sh.abilities, id), ...blocked] })),
  ];
}

/** What the next level brings for this sheet; `subPick` and `picks` are what the screen has chosen so far. `cls`: the
 *  class that gains the level (multiclassing; default the sheet's first class). Features, ASI, subclass and spells
 *  follow the level in that class; proficiency the character level. */
export function levelOffer(sh: Sheet, subPick?: string, picks?: Picks, abilities = sh.abilities, cls?: ClassId): LevelOffer | null {
  const id = cls || sh.classId;
  const def = id ? CLASSES[id] : undefined;
  if (!def || !sh.classId || sh.level >= 20) return null;
  const entry = classLevels(sh).find(e => e.id === def.id);
  const from = entry?.level || 0, level = from + 1, newClass = !entry;
  const had = subOf(def, entry?.subclass);
  const pickNow = !had && level >= def.subclassLevel;
  const sub = had || (pickNow ? subOf(def, subPick) : undefined);
  const choices = { ...(sh.choices || {}), ...(picks || {}) };
  const have = classLevels(sh);
  const after = [...have.filter(e => e.id !== def.id), { id: def.id, level, subclass: sub?.id }]; // class levels after it (`when` checks read them)
  const features = gainedFeatures(def, { ...sh, level: from, subclass: had?.id }, { ...sh, level, subclass: sub?.id, choices, classes: after.length > 1 ? after : undefined });
  const conMod = mod(abilities.con);
  // a subclass picked late (a sheet that skipped it) brings its HP for the earlier levels too
  const extra = raceHp(sh) + featHp(sh) + (sub?.hpPerLevel || 0) * (had ? 1 : level);
  const mp = MULTI_PROFS[def.id];
  const missing = newClass ? [...multiMissing(sh.abilities, def.id), ...classLevels(sh).flatMap(e => multiMissing(sh.abilities, e.id))] : [];
  return {
    def, level, sub, features, total: sh.level + 1, newClass, missing,
    multiSkills: newClass && mp.skills ? { count: mp.skills, from: mp.from || SKILL_KEYS } : { count: 0, from: [] },
    multiTools: newClass ? toolPicks(mp.tools || []) : [],
    subclasses: pickNow ? def.subclasses : [],
    asi: isAsiLevel(def, level),
    plan: spellPlan(def, sub, level, abilities, choices),
    before: newClass ? null : spellPlan(def, had, from, sh.abilities, sh.choices),
    hitDie: def.hitDie,
    avgHp: Math.max(1, def.hitDie / 2 + 1 + conMod) + extra,
    hpBonus: conMod + extra,
    profFrom: profBonus(sh.level),
    profTo: profBonus(sh.level + 1),
  };
}

const keysOf = (sh: Sheet) => sh.spells.map(s => s.trim().toLowerCase());

/** Options of `f` already picked through another feature with the same choice key (Metamagic at 3 and 10,
 *  invocations, maneuvers at 3 / 7 / 10, a second Fighting Style): on the sheet, or in `picks` (this level-up's
 *  other features). Never offered again, and validateLevel refuses them. Spells and skills have their own checks. */
export function pickedBefore(sh: Sheet, f: ClassFeature, picks?: Picks): Set<string> {
  const key = f.choices?.key;
  if (!sh.classId || !key || key === 'sp' || key === 'skill') return new Set();
  // every class's features: a Fighting Style picked as a fighter is not picked again as a paladin (multiclassing)
  const all = Object.values(CLASSES).flatMap(def => [...def.features, ...def.subclasses.flatMap(s => s.features)]);
  return new Set(all.filter(o => o.id !== f.id && o.choices?.key === key).flatMap(o => [...asList(sh.choices?.[o.id]), ...asList(picks?.[o.id])]));
}

/** Checks a level-up against the data. `noFeats`: the table switched the feat rule off. */
export function validateLevel(sh: Sheet, inp: LevelInput, opts: { noFeats?: boolean } = {}): string | null {
  if (!inp || typeof inp !== 'object') return msg('err.cc.bad');
  if (inp.cls !== undefined && !CLASSES[inp.cls]) return msg('err.cc.cls');
  let o = levelOffer(sh, inp.subclass, inp.choices, sh.abilities, inp.cls);
  if (!o) return msg('err.cc.maxLevel');
  if (o.missing.length) return msg('err.cc.multiReq', { _cls: `cls.${o.def.id}`, abs: o.missing.map(g => g.map(a => a.toUpperCase()).join('/')).join(', ') });
  if (o.subclasses.length && !o.sub) return msg('err.cc.subclass');
  if (!o.subclasses.length && inp.subclass && inp.subclass !== o.sub?.id) return msg('err.cc.subclass');
  if (inp.hp !== 'roll' && inp.hp !== 'avg') return msg('err.cc.hp');
  // multiclassing into a class that brings a skill or tool pick
  if (o.newClass) {
    const e0 = checkPicks(inp.multiSkills || [], o.multiSkills.count, o.multiSkills.from.filter(k => !sh.profs?.skills.includes(k)), 'ccw.skills');
    if (e0) return e0;
    const mt = asList(inp.multiTools);
    if (mt.length !== o.multiTools.length || o.multiTools.some((g, i) => !TOOL_GROUPS[g].includes(mt[i]))) return msg('err.cc.tools');
  } else if (asList(inp.multiSkills).length || asList(inp.multiTools).length) return msg('err.cc.bad');
  for (const f of o.features) {
    if (!f.choices) continue;
    const have = f.choices.key === 'sp' ? keysOf(sh) : [...pickedBefore(sh, f, inp.choices)];
    const e = checkPicks(inp.choices?.[f.id], f.choices.count, f.choices.options.filter(x => !have.includes(x)), `hb.${f.id}`);
    if (e) return e;
  }
  const e1 = applyGrants(o.features, inp.choices || {}, new Set([...(sh.profs?.skills || []), ...(o.newClass ? asList(inp.multiSkills) : [])]), new Set(sh.profs?.expertise || []), new Set(sh.profs?.tools || []));
  if (e1) return e1;
  if (inp.feat) {
    if (!o.asi) return msg('err.cc.featNoAsi');
    if (opts.noFeats) return msg('err.cc.noFeats');
    if (inp.asi && Object.values(inp.asi).some(Boolean)) return msg('err.cc.featBoth');
    const e = validateFeat(sh, inp.feat);
    if (e) return e;
  } else if (o.asi) {
    const ups = Object.entries(inp.asi || {}).filter(([, n]) => n);
    if (ups.some(([a, n]) => !ABILITIES.includes(a as Ability) || (n !== 1 && n !== 2) || sh.abilities[a as Ability] + (n as number) > 20)) return msg('err.cc.asi');
    if (ups.reduce((t, [, n]) => t + (n as number), 0) !== 2) return msg('err.cc.asi');
  } else if (inp.asi && Object.values(inp.asi).some(Boolean)) return msg('err.cc.asi');
  o = levelOffer(sh, inp.subclass, inp.choices, withAsi(sh.abilities, o.asi ? (inp.feat ? featAsi(inp.feat) : inp.asi) : undefined), inp.cls)!;
  const e2 = checkSwap(sh, inp, o.plan);
  if (e2) return e2;
  const sw = swapKeys(inp);
  const have = sw ? [...keysOf(sh).filter(k => k !== sw.from), sw.to] : keysOf(sh);
  return checkSpells(o.plan, inp, have, !o.before, o.before, o.features, inp.choices || {});
}

/** A feat's +1 as an asi (half-feats). */
const featAsi = (f: SheetFeat): Partial<Scores> => { const a = featAbility(f); return a ? { [a]: 1 } : {}; };

const withAsi = (ab: Scores, asi?: Partial<Scores>) => {
  const out = { ...ab };
  for (const a of ABILITIES) out[a] += asi?.[a] || 0;
  return out;
};

/** Applies a (valid) level-up to the sheet. `hpGain`: the rolled or average hit points. */
export function applyLevel(sh: Sheet, inp: LevelInput, hpGain: number) {
  const o = levelOffer(sh, inp.subclass, inp.choices, withAsi(sh.abilities, undefined), inp.cls)!;
  const feat = isAsiLevel(o.def, o.level) ? inp.feat : undefined;
  const asi = isAsiLevel(o.def, o.level) && !feat ? inp.asi : undefined;
  const oldProf = profBonus(sh.level);
  const oldKeys = keysOf(sh);
  const before = classLevels(sh);
  const hadSub = !!before.find(e => e.id === o.def.id)?.subclass;
  // the class's new level (a new class goes last); Sheet.classes, classId / subclass, level and the cls text follow
  setClasses(sh, o.newClass ? [...before, { id: o.def.id, level: 1, subclass: o.sub?.id }] : before.map(e => (e.id === o.def.id ? { ...e, level: o.level, subclass: o.sub?.id || e.subclass } : e)));
  sh.abilities = withAsi(sh.abilities, asi);
  sh.hp.max += hpGain;
  sh.hp.cur += hpGain;
  const picks: Picks = { ...(sh.choices || {}) };
  for (const f of o.features) if (f.choices && inp.choices?.[f.id] !== undefined) picks[f.id] = f.choices.count === 1 ? asList(inp.choices[f.id])[0] : asList(inp.choices[f.id]);
  if (Object.keys(picks).length) sh.choices = picks;
  sh.profs ??= { skills: [], expertise: [], armor: [...o.def.armor], weapons: [...o.def.weapons], tools: [...o.def.tools] };
  const skills = new Set([...sh.profs.skills, ...(o.newClass ? asList(inp.multiSkills) : [])]), expertise = new Set(sh.profs.expertise || []), tools = new Set(sh.profs.tools);
  applyGrants(o.features, picks, skills, expertise, tools);
  if (o.newClass) {
    // multiclassing: the class's multiclass proficiencies (PHB p. 164), no saving throws
    const mp = MULTI_PROFS[o.def.id];
    sh.profs.armor = [...new Set([...sh.profs.armor, ...(mp.armor || [])])];
    sh.profs.weapons = [...new Set([...sh.profs.weapons, ...(mp.weapons || [])])];
    for (const t of [...fixedTools(mp.tools || []), ...asList(inp.multiTools)]) tools.add(t);
    for (const k of asList(inp.multiSkills)) skills.add(k);
  }
  if (o.sub && !hadSub) {
    // the subclass's bonus proficiencies (War Domain: heavy armor, martial weapons)
    sh.profs.armor = [...new Set([...sh.profs.armor, ...(o.sub.profs?.armor || [])])];
    sh.profs.weapons = [...new Set([...sh.profs.weapons, ...(o.sub.profs?.weapons || [])])];
    for (const t of o.sub.profs?.tools || []) tools.add(t);
  }
  Object.assign(sh.profs, { skills: [...skills], expertise: [...expertise], tools: [...tools] });
  for (const f of o.features) {
    const line = featLine(f, picks);
    if (!sh.features.includes(line)) sh.features.push(line);
  }
  for (const f of o.features) f.gain?.(sh); // sheet changes a feature brings (Primal Champion, Diamond Soul)
  if (feat) applyFeat(sh, feat, o.total); // ability, saves, proficiencies, speed, Tough's HP; its spells come from featSpells
  if (asi) sh.features.push(`Ability Score Improvement: ${ABILITIES.filter(a => asi[a]).map(a => `${a.toUpperCase()} +${asi[a]}`).join(', ')}`);

  // spells: new cantrips and known ones, picked spells (Pact of the Tome), the prepared list, racial spells
  const race = raceOf(sh.raceId), rsub = subraceOf(race, sh.subrace);
  const plan = spellPlan(o.def, o.sub, o.level, sh.abilities, picks);
  let keys = [...oldKeys, ...asList(inp.cantrips), ...asList(inp.spells), ...featureSpells(o.features, picks), ...innate(race, rsub, o.total, o.total)];
  if (plan && !o.before) keys.push(...plan.fixedCantrips); // spellcasting new at this level (Eldritch Knight, Arcane Trickster)
  const sw = swapKeys(inp);
  if (sw) keys = [...keys.filter(k => k !== sw.from), sw.to];
  if (plan?.prepared && !plan.book && inp.prepared) {
    // the class's prepared list replaces its leveled class spells; other classes' spells stay (multiclassing)
    const owned = classLevels(sh).flatMap(e => [...CLASSES[e.id].features, ...(subOf(CLASSES[e.id], e.subclass)?.features || [])]);
    const keep = new Set([...innate(race, rsub, 1, o.total), ...featureSpells(owned, picks), ...(sh.granted || []).map(g => g.key)]);
    keys = [...keys.filter(k => ALL_SPELLS[k]?.lvl === 0 || keep.has(k) || !ALL_SPELLS[k] || !plan.spellList.includes(k)), ...asList(inp.prepared)];
  }
  if (plan?.book && inp.prepared) sh.prepared = asList(inp.prepared).map(spellName);
  const names = new Map(sh.spells.map(s => [s.trim().toLowerCase(), s]));
  sh.spells = [...new Set(keys)].map(k => names.get(k) || spellName(k));
  if (plan && sh.slots) sh.slots = sheetSlots({ ...sh, slots: undefined });
  derive(sh, profBonus(sh.level) - oldProf);
}
