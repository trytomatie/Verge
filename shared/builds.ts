// Suggested builds: a ready starter character per class for new players (the creation screen starts from
// it, "Suggested build" fills it in) and for the AI (MCP create_pc), plus sensible level-up picks
// (MCP grant_level). Everything is picked from the data through shared/create.ts, so a build always
// validates; the per-class tables below only say what to prefer.
import { TOOL_GROUPS, backgroundOf } from './backgrounds.ts';
import { CLASSES } from './classes/index.ts';
import type { ClassFeature, ClassId } from './classes/types.ts';
import {
  featureSpells, gainedFeatures, givenLanguages, givenSkills, grantsOf, levelOffer, pickedBefore, raceChoiceOptions, raceChoices, scoresOf, spellCounts, spellPickKind,
  spellPlan, STANDARD_ARRAY, subOf, toolPicks, type CreateInput, type LevelInput, type Picks, type Scores, type SpellPlan,
} from './create.ts';
import { featAbility } from './feat-rules.ts';
import { LANGUAGES, raceOf, subraceOf } from './races.ts';
import { ALL_SPELLS } from './spells/index.ts';
import { ABILITIES, type Ability, type Sheet } from './types.ts';

export interface StarterBuild {
  name: string; // a default character name
  race: string;
  subrace?: string;
  background: string;
  abilities: Ability[]; // priority: the standard array in this order, ASIs go to the front
  skills: string[]; // preferred skills (class, race and expertise picks)
  subclass: string; // taken at level 1 or when it comes due
  equipment?: number[]; // the option per class equipment row (default: the first)
  picks?: Record<string, string[]>; // preferred options by feature id, race choice id or choice key ('style')
  spells?: string[]; // preferred spells, cantrips and levelled, best first
  why: string; // one line for the AI and the creation screen (English)
}

export const STARTERS: Record<ClassId, StarterBuild> = {
  barbarian: {
    name: 'Grukk', race: 'half-orc', background: 'outlander', abilities: ['str', 'con', 'dex', 'wis', 'cha', 'int'],
    skills: ['athletics', 'perception', 'intimidation', 'survival'], subclass: 'totem-warrior', picks: { totem: ['bear'] },
    why: 'Half-Orc greataxe barbarian: rage, big hits, very hard to drop (Bear Totem at 3).',
  },
  bard: {
    name: 'Lirien', race: 'half-elf', background: 'entertainer', abilities: ['cha', 'dex', 'con', 'wis', 'int', 'str'],
    skills: ['persuasion', 'deception', 'perception', 'insight', 'stealth', 'investigation', 'arcana'], subclass: 'lore',
    spells: ['vicious mockery', 'minor illusion', 'light', 'mage hand', 'healing word', 'dissonant whispers', 'faerie fire', 'sleep', 'heroism', 'shatter', 'invisibility', 'hold person', 'hypnotic pattern', 'dispel magic'],
    why: 'Half-Elf support bard: Bardic Inspiration, Healing Word, crowd control, the party face.',
  },
  cleric: {
    name: 'Brother Aldric', race: 'dwarf', subrace: 'hill-dwarf', background: 'acolyte', abilities: ['wis', 'con', 'str', 'dex', 'cha', 'int'],
    skills: ['medicine', 'persuasion', 'insight', 'history'], subclass: 'life',
    spells: ['sacred flame', 'guidance', 'toll the dead', 'spare the dying', 'bless', 'healing word', 'guiding bolt', 'cure wounds', 'shield of faith', 'spiritual weapon', 'aid', 'spirit guardians', 'revivify', 'mass healing word'],
    why: 'Hill Dwarf Life cleric: armoured healer with Bless and Spiritual Weapon, tough to kill.',
  },
  druid: {
    name: 'Faelan', race: 'elf', subrace: 'wood-elf', background: 'hermit', abilities: ['wis', 'con', 'dex', 'int', 'str', 'cha'],
    skills: ['perception', 'nature', 'animal_handling', 'insight'], subclass: 'land', picks: { terrain: ['forest'], beast: ['wolf'] },
    spells: ['produce flame', 'shillelagh', 'guidance', 'thorn whip', 'healing word', 'entangle', 'faerie fire', 'cure wounds', 'thunderwave', 'moonbeam', 'spike growth', 'barkskin', 'call lightning', 'conjure animals'],
    why: 'Wood Elf Land druid: Entangle and Healing Word, Wild Shape for scouting.',
  },
  fighter: {
    name: 'Bram', race: 'human', background: 'soldier', abilities: ['str', 'con', 'dex', 'wis', 'int', 'cha'],
    skills: ['athletics', 'perception', 'intimidation', 'survival'], subclass: 'champion', picks: { style: ['defense'] },
    why: 'Human sword-and-board fighter: chain mail, shield, Second Wind and Action Surge; simple and sturdy.',
  },
  monk: {
    name: 'Shen', race: 'elf', subrace: 'wood-elf', background: 'hermit', abilities: ['dex', 'wis', 'con', 'str', 'int', 'cha'],
    skills: ['acrobatics', 'stealth', 'insight', 'athletics'], subclass: 'open-hand', equipment: [0, 1, 0],
    why: 'Wood Elf Open Hand monk: fast, many strikes, Flurry of Blows knocks foes prone.',
  },
  paladin: {
    name: 'Seraphina', race: 'human', background: 'noble', abilities: ['str', 'cha', 'con', 'wis', 'dex', 'int'],
    skills: ['athletics', 'intimidation', 'insight', 'medicine'], subclass: 'devotion', picks: { style: ['defense'] },
    spells: ['bless', 'cure wounds', 'shield of faith', 'divine favor', 'command', 'searing smite', 'aid', 'magic weapon', 'lesser restoration', 'revivify', 'aura of vitality'],
    why: 'Human Devotion paladin: heavy armour and shield, Lay on Hands and Divine Smite.',
  },
  ranger: {
    name: 'Kaelen', race: 'elf', subrace: 'wood-elf', background: 'outlander', abilities: ['dex', 'wis', 'con', 'str', 'int', 'cha'],
    skills: ['perception', 'stealth', 'nature', 'animal_handling', 'insight', 'investigation'], subclass: 'hunter', equipment: [1, 0, 1, 0],
    picks: { enemy: ['humanoids'], terrain: ['forest'], style: ['archery'], prey: ['colossus-slayer'] },
    spells: ["hunter's mark", 'cure wounds', 'goodberry', 'ensnaring strike', 'pass without trace', 'spike growth', 'lesser restoration', 'conjure animals', 'lightning arrow'],
    why: "Wood Elf archer ranger: longbow, Hunter's Mark, stealthy scout.",
  },
  rogue: {
    name: 'Pip', race: 'halfling', subrace: 'lightfoot', background: 'criminal', abilities: ['dex', 'con', 'wis', 'int', 'cha', 'str'],
    skills: ['stealth', 'perception', 'acrobatics', 'investigation', 'insight', 'sleight_of_hand', 'athletics'], subclass: 'thief',
    why: 'Lightfoot Halfling rogue: Sneak Attack, Cunning Action, lockpicking and scouting.',
  },
  sorcerer: {
    name: 'Vex', race: 'dragonborn', background: 'sage', abilities: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
    skills: ['persuasion', 'insight', 'deception', 'intimidation'], subclass: 'draconic', equipment: [0, 1, 0, 0],
    picks: { ancestry: ['red'], dragon: ['red'], meta: ['quickened', 'twinned'], 'metamagic-10': ['empowered'] },
    spells: ['fire bolt', 'ray of frost', 'light', 'mage hand', 'prestidigitation', 'magic missile', 'shield', 'sleep', 'burning hands', 'scorching ray', 'misty step', 'hold person', 'fireball', 'haste', 'counterspell'],
    why: 'Red Dragonborn Draconic sorcerer: natural armour, fire blasts, Shield for safety.',
  },
  warlock: {
    name: 'Mordai', race: 'tiefling', background: 'sage', abilities: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
    skills: ['deception', 'intimidation', 'investigation', 'religion'], subclass: 'fiend', equipment: [0, 1, 0, 0],
    picks: { inv: ['agonizing-blast', 'armor-of-shadows', 'devils-sight', 'mire-the-mind', 'dreadful-word', 'ascendant-step', 'repelling-blast'], pact: ['chain'], familiar: ['imp'], 'mystic-arcanum-6': ['circle of death'] },
    spells: ['eldritch blast', 'minor illusion', 'mage hand', 'hex', 'armor of agathys', 'hellish rebuke', 'misty step', 'hold person', 'invisibility', 'counterspell', 'fly', 'hunger of hadar'],
    why: 'Tiefling Fiend warlock: Eldritch Blast with Hex every turn, short-rest slots.',
  },
  wizard: {
    name: 'Elowen', race: 'elf', subrace: 'high-elf', background: 'sage', abilities: ['int', 'con', 'dex', 'wis', 'cha', 'str'],
    skills: ['investigation', 'insight', 'arcana', 'history', 'medicine'], subclass: 'evocation', equipment: [0, 1, 0, 0],
    spells: ['fire bolt', 'mage hand', 'ray of frost', 'light', 'minor illusion', 'magic missile', 'shield', 'mage armor', 'sleep', 'burning hands', 'detect magic', 'find familiar', 'thunderwave',
      'misty step', 'scorching ray', 'web', 'hold person', 'invisibility', 'fireball', 'counterspell', 'haste', 'fly', 'lightning bolt'],
    why: 'High Elf Evocation wizard: Magic Missile, Shield and Sleep at 1, Fireball at 5.',
  },
  artificer: {
    name: 'Tilda Cogsworth', race: 'gnome', subrace: 'rock-gnome', background: 'guild-artisan', abilities: ['int', 'con', 'dex', 'wis', 'str', 'cha'],
    skills: ['arcana', 'investigation', 'perception', 'sleight_of_hand', 'insight', 'persuasion'], subclass: 'battle-smith', equipment: [0, 1, 0, 0],
    picks: {
      infusion: ['enhanced-weapon', 'enhanced-defense', 'homunculus-servant', 'replicate-bag-of-holding', 'repulsion-shield', 'resistant-armor', 'radiant-weapon', 'helm-of-awareness'],
      model: ['guardian'],
    },
    spells: ['fire bolt', 'mending', 'guidance', 'cure wounds', 'faerie fire', 'shield', 'heroism', 'grease', 'aid', 'web', 'heat metal', 'magic weapon', 'haste', 'revivify', 'fly', 'dispel magic'],
    why: 'Rock Gnome Battle Smith artificer: scale mail, a steel defender from level 3, infusions and support spells.',
  },
};

/* ------------------------------------------------------------------ picking helpers */

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);
/** `options` with the preferred ones first (in preference order), the rest in their own order. */
const ordered = (options: string[], prefs: string[] = []) => [...prefs.filter(p => options.includes(p)), ...options.filter(o => !prefs.includes(o))];
const lvl = (k: string) => ALL_SPELLS[k]?.lvl ?? 0;
/** Spells: preferred first, then the highest spell level (a new slot level wants its spells). */
const bySpell = (options: string[], prefs: string[] = []) =>
  [...new Set(prefs.filter(p => options.includes(p))), ...options.filter(o => !prefs.includes(o)).sort((a, b) => lvl(b) - lvl(a))];

interface Known { skills: Set<string>; expertise: Set<string>; tools: Set<string>; spells: Set<string> }

/** Fills the picks of every feature in `feats` that has none yet (in `picks`), updating `known`. */
function pickFeatures(feats: ClassFeature[], picks: Picks, known: Known, b: StarterBuild, sh?: Sheet) {
  for (const f of feats) {
    const c = f.choices;
    if (!c || picks[f.id] !== undefined) continue;
    const g = grantsOf(f);
    const prefs = b.picks?.[f.id] || b.picks?.[c.key] || (c.key === 'skill' ? b.skills : c.key === 'sp' ? b.spells : undefined);
    const before = sh ? pickedBefore(sh, f, picks) : new Set<string>(); // a second Favored Enemy / Fighting Style: not the first one again
    const ok = (o: string) => {
      if (before.has(o)) return false;
      if (c.key === 'sp') return !known.spells.has(o);
      if (g === 'expertise') return (known.skills.has(o) || known.tools.has(o.replace(/_/g, '-'))) && !known.expertise.has(o);
      if (g === 'skill' || g === 'skill+expertise') return !known.skills.has(o);
      return true;
    };
    const opts = c.options.filter(ok);
    const got = (c.key === 'sp' ? bySpell(opts, prefs) : ordered(opts, prefs)).slice(0, c.count);
    picks[f.id] = c.count === 1 ? got[0] ?? '' : got;
    for (const o of got) {
      if (c.key === 'sp') known.spells.add(o);
      if (g && g !== 'expertise') known.skills.add(o);
      if (g && g !== 'skill') known.expertise.add(o);
    }
  }
}

/** Cantrips, known spells and the prepared list for a spell plan. `have`: spell keys the sheet holds;
 *  `prepNow`: the prepared list now (kept after the preferred spells);`bookHave`: spellbook spells already owned. */
function pickSpells(plan: SpellPlan, before: SpellPlan | null, feats: ClassFeature[], picks: Picks, have: Set<string>, b: StarterBuild, prepNow: string[], bookHave: string[]) {
  const n = spellCounts(plan, before, feats);
  const taken = new Set([...have, ...featureSpells(feats, picks)]);
  const cantrips = bySpell(plan.cantripList.filter(k => !taken.has(k) && !plan.fixedCantrips.includes(k)), b.spells).slice(0, n.cantrips);
  let pool = plan.spellList.filter(k => !taken.has(k));
  if (plan.schools) {
    // school-bound casters: off-school spells only within the allowance
    const off = [...have].filter(k => plan.spellList.includes(k) && !plan.schools!.includes(ALL_SPELLS[k].school)).length;
    const inSchool = bySpell(pool.filter(k => plan.schools!.includes(ALL_SPELLS[k].school)), b.spells);
    const outSchool = bySpell(pool.filter(k => !plan.schools!.includes(ALL_SPELLS[k].school)), b.spells).slice(0, Math.max(0, plan.anySchool - off));
    pool = [...inSchool, ...outSchool];
  } else pool = bySpell(pool, b.spells);
  const spells = pool.slice(0, n.known);
  let prepared: string[] | undefined;
  if (plan.prepared) {
    const bookNew = feats.filter(f => spellPickKind(plan, f) === 'known').flatMap(f => asList(picks[f.id]));
    const from = (plan.book ? [...bookHave, ...spells, ...bookNew] : plan.spellList).filter(k => !plan.always.includes(k));
    // preferred spells first, then what is prepared now, then the highest level
    prepared = bySpell(from, [...(b.spells || []), ...prepNow]).slice(0, plan.prepared);
  }
  return { cantrips, spells, prepared };
}

/* ------------------------------------------------------------------ character creation */

/** A complete, valid level-1 creation for class `cls`. `given` keeps what the player (or the AI) chose
 *  already: name, race, subrace, background, ability scores (with method), subclass, skills. */
export function starterBuild(cls: ClassId, given: Partial<CreateInput> = {}): CreateInput {
  const def = CLASSES[cls];
  const b = STARTERS[cls];
  const race = raceOf(given.race) || raceOf(b.race)!;
  const sub = subraceOf(race, given.subrace) || (race.id === b.race ? subraceOf(race, b.subrace) : undefined) || race.subraces[0];
  const bg = backgroundOf(given.background) || backgroundOf(b.background)!;
  const base = given.base && given.method ? given.base : (Object.fromEntries(b.abilities.map((a, i) => [a, STANDARD_ARRAY[i]])) as Scores);
  const inp: CreateInput = {
    name: given.name ?? b.name, race: race.id, subrace: sub?.id, cls, background: bg.id,
    method: given.base && given.method ? given.method : 'array', base, skills: [], raceChoices: {},
    equipment: def.equipment.map((row, i) => Math.min(row.length - 1, given.equipment?.[i] ?? b.equipment?.[i] ?? 0)),
    portrait: given.portrait, sprite: given.sprite,
  };
  const csub = def.subclassLevel <= 1 ? subOf(def, given.subclass) || subOf(def, b.subclass) || def.subclasses[0] : undefined;
  inp.subclass = csub?.id;

  // race picks (cantrips last: they must not take the class's)
  const rc: Record<string, string[]> = {};
  const choices = raceChoices(race, sub);
  for (const c of choices) {
    if (c.key === 'cantrip') continue;
    const opts = raceChoiceOptions(c);
    const kept = asList(given.raceChoices?.[c.id]);
    if (kept.length === c.count && kept.every(o => opts.includes(o))) {
      rc[c.id] = kept;
      continue;
    }
    const prefs = b.picks?.[c.id] || (c.key === 'ab' ? b.abilities : c.key === 'skill' ? [...b.skills, ...opts].filter(s => !def.skills.from.includes(s)) /* the class's skills stay for the class */ : c.key === 'dragon' ? b.picks?.ancestry : undefined);
    const avoid = new Set(c.key === 'skill' ? givenSkills({ ...inp, raceChoices: rc }) : c.key === 'tongue' ? givenLanguages({ ...inp, raceChoices: rc }) : []);
    rc[c.id] = ordered(opts.filter(o => !avoid.has(o) && !(c.exclude || []).includes(o as Ability)), prefs).slice(0, c.count);
  }
  inp.raceChoices = rc;

  // class skills, tools, background picks
  const given0 = new Set(givenSkills(inp));
  const kept = asList(given.skills);
  inp.skills = kept.length === def.skills.count && kept.every(s => def.skills.from.includes(s) && !given0.has(s))
    ? kept
    : ordered(def.skills.from.filter(s => !given0.has(s)), b.skills).slice(0, def.skills.count);
  const usedTools = new Set<string>();
  const toolOf = (g: string) => {
    const t = TOOL_GROUPS[g].find(x => !usedTools.has(x)) || TOOL_GROUPS[g][0];
    usedTools.add(t);
    return t;
  };
  inp.classTools = toolPicks(def.tools).map(toolOf);
  inp.bgTools = toolPicks(bg.tools).map(toolOf);
  const langs = givenLanguages(inp);
  inp.bgLanguages = LANGUAGES.filter(l => !langs.includes(l)).slice(0, bg.languages);

  // level-1 feature picks, then spells
  const picks: Picks = {};
  const toolsAll = new Set([...def.tools, ...bg.tools, ...inp.classTools, ...inp.bgTools, ...(race.tools || []), ...(sub?.tools || [])]);
  const known: Known = { skills: new Set([...given0, ...inp.skills]), expertise: new Set(), tools: toolsAll, spells: new Set() };
  for (let i = 0; i < 4; i++) {
    const feats = gainedFeatures(def, { level: 0 }, { level: 1, classId: def.id, subclass: csub?.id, choices: picks });
    const before = Object.keys(picks).length;
    pickFeatures(feats, picks, known, b);
    if (Object.keys(picks).length === before) break;
  }
  inp.choices = picks;
  const feats = gainedFeatures(def, { level: 0 }, { level: 1, classId: def.id, subclass: csub?.id, choices: picks });
  const plan = spellPlan(def, csub, 1, scoresOf(inp), picks);
  if (plan) {
    const sp = pickSpells(plan, null, feats, picks, new Set(), b, [], []);
    inp.cantrips = sp.cantrips;
    inp.spells = sp.spells;
    inp.prepared = sp.prepared || [];
  } else Object.assign(inp, { cantrips: [], spells: [], prepared: [] });
  const mine = new Set([...asList(inp.cantrips), ...featureSpells(feats, picks)]);
  for (const c of choices.filter(x => x.key === 'cantrip')) rc[c.id] = ordered(raceChoiceOptions(c).filter(o => !mine.has(o)), b.spells).slice(0, c.count);
  return inp;
}

/* ------------------------------------------------------------------ level-up */

/** The ASI for a sheet: +2 to the first ability of the build's priority that has room, else +1/+1. */
function autoAsi(sh: Sheet, order: Ability[]): Partial<Scores> | undefined {
  const all = [...order, ...ABILITIES.filter(a => !order.includes(a))];
  const first = all.find(a => sh.abilities[a] <= 18);
  const odd = all.find(a => sh.abilities[a] === 19);
  if (odd && (!first || all.indexOf(odd) < all.indexOf(first))) {
    const other = all.find(a => a !== odd && sh.abilities[a] <= 19);
    return other ? { [odd]: 1, [other]: 1 } : undefined;
  }
  return first ? { [first]: 2 } : undefined;
}

/** A complete level-up input for the sheet's next level. `given` wins where set (subclass, feature picks,
 *  asi, cantrips, spells, prepared, hp); everything else is picked sensibly from the class's suggested build. */
export function autoLevel(sh: Sheet, given: Partial<LevelInput> = {}): LevelInput {
  const cls = given.cls && given.cls !== sh.classId ? given.cls : undefined; // multiclassing: the class that gains the level
  const id = cls || sh.classId;
  const def = id ? CLASSES[id] : undefined;
  const b = id ? STARTERS[id] : undefined;
  const o0 = def && levelOffer(sh, undefined, undefined, sh.abilities, cls);
  if (!def || !b || !o0) return { hp: given.hp || 'avg', ...given } as LevelInput;
  const subclass = o0.subclasses.length ? (subOf(def, given.subclass) || subOf(def, b.subclass) || o0.subclasses[0]).id : given.subclass;
  const have = new Set(sh.spells.map(s => s.trim().toLowerCase()));
  const known: Known = { skills: new Set(sh.profs?.skills || []), expertise: new Set(sh.profs?.expertise || []), tools: new Set(sh.profs?.tools || []), spells: new Set(have) };
  const picks: Picks = { ...(given.choices || {}) };
  for (const v of Object.values(picks)) for (const o of asList(v)) known.spells.add(o);
  let o = levelOffer(sh, subclass, picks, sh.abilities, cls)!;
  for (let i = 0; i < 4; i++) {
    const n = Object.keys(picks).length;
    pickFeatures(o.features, picks, known, b, sh);
    o = levelOffer(sh, subclass, picks, sh.abilities, cls)!;
    if (Object.keys(picks).length === n) break;
  }
  const feat = o.asi ? given.feat : undefined; // a feat instead of the asi (validated by the level-up)
  const asi = o.asi && !feat ? given.asi || autoAsi(sh, b.abilities) : undefined;
  const ab = { ...sh.abilities };
  for (const a of ABILITIES) ab[a] += asi?.[a] || 0;
  const fa = featAbility(feat);
  if (fa) ab[fa] += 1;
  o = levelOffer(sh, subclass, picks, ab, cls)!;
  const out: LevelInput = { hp: given.hp || 'avg', ...(cls ? { cls } : {}), subclass, choices: Object.keys(picks).length ? picks : undefined, asi, ...(feat ? { feat } : {}) };
  if (o.plan) {
    const prepNow = o.plan.book ? (sh.prepared || []).map(s => s.toLowerCase()) : [...have].filter(k => lvl(k) > 0);
    const bookHave = [...have].filter(k => o.plan!.spellList.includes(k) && lvl(k) > 0);
    const sp = pickSpells(o.plan, o.before, o.features, picks, have, b, prepNow, bookHave);
    out.cantrips = given.cantrips || sp.cantrips;
    out.spells = given.spells || sp.spells;
    if (given.prepared || sp.prepared) out.prepared = given.prepared || sp.prepared;
    if (given.swap) out.swap = given.swap; // replace a known spell (known casters), only when asked
  }
  if (o.newClass) {
    // multiclassing: the class's skill pick (from the build's skills first) and its tool picks
    const free = o.multiSkills.from.filter(k => !known.skills.has(k));
    if (o.multiSkills.count) out.multiSkills = given.multiSkills || [...free.filter(k => b.skills.includes(k)), ...free].filter((k, i, a) => a.indexOf(k) === i).slice(0, o.multiSkills.count);
    if (o.multiTools.length) out.multiTools = given.multiTools || o.multiTools.map(g => TOOL_GROUPS[g][0]);
  }
  return out;
}
