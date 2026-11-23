// Feat rules shared by the level-up screen and the server (shared/create.ts calls them): the options of a
// feat's choices, prerequisites, checking a pick and applying it to a sheet. Data: shared/feats.ts.
import { ARTISAN, GAMING, INSTRUMENTS } from './backgrounds.ts';
import { FIGHTING_STYLES, SKILL_KEYS } from './classes/common.ts';
import { MANEUVERS } from './classes/fighter.ts';
import { CLASSES } from './classes/index.ts';
import { METAMAGIC } from './classes/sorcerer.ts';
import { INVOCATIONS } from './classes/warlock.ts';
import { featOf, FEATS, type FeatChoice, type FeatDef, type SheetFeat } from './feats.ts';
import { msg } from './i18n/index.ts';
import { LANGUAGES, raceOf } from './races.ts';
import { ALL_SPELLS, classSpells } from './spells/index.ts';
import type { CasterClass } from './spells/def.ts';
import type { Ability, Sheet } from './types.ts';

export const TOOLS = [...ARTISAN, ...INSTRUMENTS, ...GAMING, 'disguise-kit', 'forgery-kit', 'herbalism-kit', 'navigators-tools', 'poisoners-kit', 'thieves-tools', 'vehicles-land', 'vehicles-water'];
const SPELL_LISTS: CasterClass[] = ['bard', 'cleric', 'druid', 'paladin', 'ranger', 'sorcerer', 'warlock', 'wizard'];
// the weapon names of shared/create.ts WEAPONS (kept here to avoid an import cycle), as proficiency ids
export const FEAT_WEAPONS = ['club', 'dagger', 'greatclub', 'handaxe', 'javelin', 'light-hammer', 'mace', 'quarterstaff', 'sickle', 'spear', 'light-crossbow', 'dart', 'shortbow', 'sling',
  'battleaxe', 'flail', 'glaive', 'greataxe', 'greatsword', 'halberd', 'lance', 'longsword', 'maul', 'morningstar', 'pike', 'rapier', 'scimitar', 'shortsword', 'trident', 'war-pick',
  'warhammer', 'whip', 'blowgun', 'hand-crossbow', 'heavy-crossbow', 'longbow'];

const keysOf = (sh: Sheet) => new Set(sh.spells.map(s => s.trim().toLowerCase()));
/** Every class choice on the sheet (styles, maneuvers, Metamagic, invocations...). */
const classPicks = (sh: Sheet) => new Set(Object.values(sh.choices || {}).flat());
/** The label key prefix of a choice's options (`<key>.<option>`). */
export function choiceKey(ch: FeatChoice, opt?: string): string {
  switch (ch.from) {
    case 'skill': case 'expertise': return 'skill';
    case 'skilltool': return opt && SKILL_KEYS.includes(opt) ? 'skill' : 'prof';
    case 'tool': case 'artisan': case 'weapon': return 'prof';
    case 'language': return 'tongue';
    case 'maneuver': return 'maneuver';
    case 'meta': return 'meta';
    case 'inv': return 'inv';
    case 'style': return 'style';
    case 'dmg': return 'fdmg';
    case 'caster': case 'ritualist': return 'cls';
    case 'spell': return 'sp';
  }
}

/** The options of a choice for this sheet; `picks` = the feat's picks so far (Magic Initiate's class, Prodigy's skill). */
export function featOptions(ch: FeatChoice, sh: Sheet, picks: Record<string, string[]> = {}): string[] {
  const skills = new Set(sh.profs?.skills || []), tools = new Set(sh.profs?.tools || []);
  if (ch.options && ch.from !== 'skill') return ch.options;
  switch (ch.from) {
    case 'skill': return (ch.options || SKILL_KEYS).filter(k => !skills.has(k));
    case 'skilltool': return [...SKILL_KEYS.filter(k => !skills.has(k)), ...TOOLS.filter(k => !tools.has(k))];
    case 'tool': return TOOLS.filter(k => !tools.has(k));
    case 'artisan': return ARTISAN.filter(k => !tools.has(k));
    case 'language': return LANGUAGES.filter(l => l !== 'common');
    case 'weapon': return FEAT_WEAPONS.filter(w => !(sh.profs?.weapons || []).includes(w));
    // class options the sheet already has (a fighter's style, a sorcerer's Metamagic) can't be taken again
    case 'maneuver': return MANEUVERS.filter(o => !classPicks(sh).has(o));
    case 'meta': return METAMAGIC.filter(o => !classPicks(sh).has(o));
    case 'inv': return INVOCATIONS.filter(o => !classPicks(sh).has(o));
    case 'style': return FIGHTING_STYLES.filter(o => !classPicks(sh).has(o));
    case 'expertise': {
      const mine = Object.entries(picks).filter(([id]) => id !== ch.id).flatMap(([, v]) => v).filter(k => SKILL_KEYS.includes(k));
      const exp = new Set(sh.profs?.expertise || []);
      return SKILL_KEYS.filter(k => (skills.has(k) || mine.includes(k)) && !exp.has(k));
    }
    case 'spell': {
      const s = ch.spell!;
      const list = s.list === 'any' ? SPELL_LISTS : [(s.list || picks[s.listFrom || '']?.[0]) as CasterClass].filter(l => SPELL_LISTS.includes(l));
      const have = keysOf(sh);
      return [...new Set(list.flatMap(l => classSpells(l, s.lvl)))].filter(k => {
        const d = ALL_SPELLS[k];
        return d && d.lvl === s.lvl && !have.has(k) && (!s.schools || s.schools.includes(d.school)) && (!s.ritual || d.ritual) && (!s.attack || d.kind === 'atk');
      }).sort();
    }
    default: return [];
  }
}

/** The prerequisite as a message (for tooltips), or '' when the feat has none. */
export function preText(d: FeatDef): string {
  const p = d.pre;
  if (!p) return '';
  const bits: string[] = [];
  if (p.min) bits.push(msg('feat.pre.min', { abs: p.min[0].map(a => a.toUpperCase()).join('/'), n: p.min[1] }));
  if (p.armor) bits.push(msg(`feat.pre.armor.${p.armor}`));
  if (p.martial) bits.push(msg('feat.pre.martial'));
  if (p.caster) bits.push(msg(`feat.pre.caster.${p.caster}`));
  if (p.race) bits.push(msg('feat.pre.race', { races: p.race.map(r => raceName(r)).join(', ') }));
  if (p.small) bits.push(msg('feat.pre.small'));
  return bits.join('; ');
}
const raceName = (id: string) => raceOf(id)?.name || id.replace(/-/g, ' ').replace(/(^|\s)([a-z])/g, (_m, a, b) => a + b.toUpperCase());

/** Does the sheet meet the feat's prerequisite? */
export function preOk(d: FeatDef, sh: Sheet): boolean {
  const p = d.pre;
  if (!p) return true;
  if (p.min && !p.min[0].some(a => (sh.abilities[a] || 0) >= p.min![1])) return false;
  if (p.armor && !(sh.profs?.armor || []).includes(p.armor)) return false;
  if (p.martial && !(sh.profs?.weapons || []).includes('martial')) return false;
  if (p.caster === 'spell' && !sh.spells.length) return false;
  if (p.caster === 'class') {
    const def = sh.classId ? CLASSES[sh.classId] : undefined;
    if (!def?.spellcasting && !def?.subclasses.find(s => s.id === sh.subclass)?.spellcasting) return false;
  }
  if (p.race || p.small) {
    const race = raceOf(sh.raceId);
    const ids = [sh.raceId, sh.subrace, (sh.race || '').toLowerCase().replace(/\s+/g, '-')].filter(Boolean) as string[];
    const byRace = !!p.race?.some(r => ids.includes(r));
    if (!byRace && !(p.small && race?.size === 'small')) return false;
  }
  return true;
}

/** The +1 a feat pick gives (none when the ability is already 20). */
export function featAbility(f: SheetFeat | undefined): Ability | undefined {
  const d = featOf(f?.id);
  if (!d?.ab) return;
  return d.ab.length === 1 ? d.ab[0] : f!.ab && d.ab.includes(f!.ab) ? f!.ab : undefined;
}

/** Checks a feat pick for the sheet (before the level is applied). */
export function validateFeat(sh: Sheet, f: SheetFeat): string | null {
  const d = featOf(f?.id);
  if (!d) return msg('err.cc.feat');
  const name = d.name;
  if (sh.feats?.some(x => x.id === d.id)) return msg('err.cc.featTaken', { name });
  if (!preOk(d, sh)) return msg('err.cc.featPre', { name, what: preText(d) });
  if (d.ab && d.ab.length > 1 && !featAbility(f)) return msg('err.cc.featAb', { name });
  const picks = f.picks || {};
  for (const ch of d.choices || []) {
    const p = Array.isArray(picks[ch.id]) ? picks[ch.id].map(String) : [];
    const opts = featOptions(ch, sh, picks);
    const need = Math.min(ch.count, opts.length);
    if (p.length !== need || new Set(p).size !== p.length) return msg('err.cc.pickN', { n: need, _what: `featc.${ch.id}` });
    const bad = p.find(x => !opts.includes(x));
    if (bad) return msg('err.cc.badPick', { pick: bad, _what: `featc.${ch.id}` });
  }
  return null;
}

/** Applies a (valid) feat to the sheet at `level` (the new level): ability, saves, proficiencies, speed, HP,
 *  resistances, languages; the feat goes on the sheet's list (its spells come from featSpells). */
export function applyFeat(sh: Sheet, f: SheetFeat, level: number) {
  const d = featOf(f.id);
  if (!d) return;
  const ab = featAbility(f);
  if (ab) sh.abilities[ab] = Math.min(20, sh.abilities[ab] + 1);
  if (d.save && ab && !sh.saveProf.includes(ab)) sh.saveProf.push(ab);
  const picks: Record<string, string[]> = {};
  for (const ch of d.choices || []) picks[ch.id] = (f.picks?.[ch.id] || []).map(String);
  const profs = (sh.profs ??= { skills: [], expertise: [], armor: [], weapons: [], tools: [] });
  const add = (list: string[], xs: string[]) => { for (const x of xs) if (!list.includes(x)) list.push(x); };
  add(profs.armor, d.armor || []);
  add(profs.tools, d.tools || []);
  const langs = [...(d.languages || [])];
  for (const ch of d.choices || []) {
    const p = picks[ch.id];
    if (ch.from === 'skill') add(profs.skills, p);
    if (ch.from === 'skilltool') (add(profs.skills, p.filter(x => SKILL_KEYS.includes(x))), add(profs.tools, p.filter(x => !SKILL_KEYS.includes(x))));
    if (ch.from === 'tool' || ch.from === 'artisan') add(profs.tools, p);
    if (ch.from === 'weapon') add(profs.weapons, p);
    if (ch.from === 'expertise') add((profs.expertise ??= []), p);
    if (ch.from === 'language') langs.push(...p);
  }
  if (langs.length) {
    const i = sh.features.findIndex(x => x.startsWith('Languages:'));
    const names = langs.map(l => l.replace(/(^|-)([a-z])/g, (_m, a, b) => (a ? ' ' : '') + b.toUpperCase()));
    if (i >= 0) sh.features[i] += `, ${names.join(', ')}`;
    else sh.features.push(`Languages: ${names.join(', ')}`);
  }
  if (d.speed) sh.speed += d.speed;
  if (d.hpPerLevel) (sh.hp.max += d.hpPerLevel * level), (sh.hp.cur += d.hpPerLevel * level);
  if (d.resist) sh.resist = [...new Set([...(sh.resist || []), ...d.resist])];
  (sh.feats ??= []).push({ id: d.id, ...(ab ? { ab } : {}), ...(Object.keys(picks).length ? { picks } : {}) });
}

/** Extra HP a level brings from the sheet's feats (Tough). */
export const featHp = (sh: Sheet) => (sh.feats || []).reduce((n, f) => n + (featOf(f.id)?.hpPerLevel || 0), 0);
/** The feats a sheet may still take (prerequisites met, not taken). */
export const featsOpen = (sh: Sheet) => FEATS.filter(d => !sh.feats?.some(x => x.id === d.id) && preOk(d, sh));

/** A complete feat pick from what is given (the AI's grant_level / create_pc): the +1 goes to the highest
 *  allowed ability under 20, missing picks take the first options. */
export function autoFeat(sh: Sheet, id: string, ab?: string, given: Record<string, string[]> = {}): SheetFeat {
  const d = featOf(id)!;
  const picks: Record<string, string[]> = {};
  for (const ch of d.choices || []) {
    const opts = featOptions(ch, sh, picks);
    const g = (given[ch.id] || []).map(String);
    picks[ch.id] = g.length ? g : opts.slice(0, ch.count);
  }
  let a = d.ab?.find(x => x === ab);
  if (!a && d.ab?.length) a = [...d.ab].sort((x, y) => (sh.abilities[y] < 20 ? sh.abilities[y] : -1) - (sh.abilities[x] < 20 ? sh.abilities[x] : -1))[0];
  return { id: d.id, ...(a ? { ab: a } : {}), ...(Object.keys(picks).length ? { picks } : {}) };
}
