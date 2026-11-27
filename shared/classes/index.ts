// The class registry and what follows from it: every feature in one list, hit points, and the migration
// that gives old sheets ("Rogue 1" in the cls text) their class id, subclass, picks and proficiencies.
import type { Sheet } from '../types.ts';
import { artificer } from './artificer.ts';
import { barbarian } from './barbarian.ts';
import { bard } from './bard.ts';
import { cleric } from './cleric.ts';
import * as common from './common.ts';
import { druid } from './druid.ts';
import { fighter } from './fighter.ts';
import { monk } from './monk.ts';
import { paladin } from './paladin.ts';
import { ranger } from './ranger.ts';
import { rogue } from './rogue.ts';
import { sorcerer } from './sorcerer.ts';
import { CLASS_IDS, type ClassDef, type ClassFeature, type ClassId, type SubclassDef } from './types.ts';
import { warlock } from './warlock.ts';
import { wizard } from './wizard.ts';

export const CLASSES: Record<ClassId, ClassDef> = { barbarian, bard, cleric, druid, fighter, monk, paladin, ranger, rogue, sorcerer, warlock, wizard, artificer };

/** A feature with the class (and subclass) it belongs to. */
export type Feature = ClassFeature & { cls: ClassId; sub?: string };

/** Every class and subclass feature (ids are unique, tests check). */
export const FEATURES: Feature[] = CLASS_IDS.flatMap(cls => [
  ...CLASSES[cls].features.map(f => ({ ...f, cls })),
  ...CLASSES[cls].subclasses.flatMap(s => s.features.map(f => ({ ...f, cls, sub: s.id }))),
]);

/** The texts of all classes (spread into shared/i18n/en.ts and de.ts). */
export const classTexts = {
  en: Object.assign({}, common.en, ...CLASS_IDS.map(id => CLASSES[id].en)) as Record<string, string>,
  de: Object.assign({}, common.de, ...CLASS_IDS.map(id => CLASSES[id].de)) as Record<string, string>,
};

export const subclassOf = (sh: Sheet): SubclassDef | undefined => (sh.classId ? CLASSES[sh.classId]?.subclasses.find(s => s.id === sh.subclass) : undefined);

/** Spells the subclass always has prepared at the sheet's level (domain, oath, circle spells; `SubclassDef.spells`).
 *  They don't count against the prepared number; the action bar adds them to the sheet's spells. */
export function alwaysPrepared(sh: Sheet): string[] {
  const out: string[] = [];
  for (const e of common.classLevels(sh)) { // each class's subclass at its own class level (multiclassing)
    const sub = CLASSES[e.id]?.subclasses.find(s => s.id === e.subclass);
    const by = [...Object.entries(sub?.spells || {}), ...Object.entries(sub?.pickSpells?.(sh) || {})];
    out.push(...by.filter(([l]) => e.level >= Number(l)).flatMap(([, list]) => list));
  }
  const granted = (sh.granted || []).filter(g => g.per === undefined).map(g => g.key); // the DM's grant_spell
  return [...out, ...granted];
}

/** The cls text of a sheet: "Wizard 5 (Evocation)", multiclassed "Fighter 5 (Champion) / Wizard 3". */
export function classText(list: common.ClassLevel[]): string {
  return list.map(e => {
    const def = CLASSES[e.id], sub = def?.subclasses.find(s => s.id === e.subclass);
    return `${def?.name || e.id} ${e.level}${sub ? ` (${sub.name})` : ''}`;
  }).join(' / ');
}

/** Writes a sheet's classes: Sheet.classes when there are two or more, classId / subclass of the first, level = the sum,
 *  and the cls text. */
export function setClasses(sh: Sheet, list: common.ClassLevel[]) {
  const clean = list.filter(e => CLASSES[e.id] && e.level > 0).map(e => ({ id: e.id, level: Math.min(20, Math.round(e.level)), ...(e.subclass ? { subclass: e.subclass } : {}) }));
  if (!clean.length) return;
  sh.classId = clean[0].id;
  sh.subclass = clean[0].subclass;
  if (!sh.subclass) delete sh.subclass;
  sh.level = Math.min(20, clean.reduce((n, e) => n + e.level, 0));
  if (clean.length > 1) sh.classes = clean;
  else delete sh.classes;
  sh.cls = classText(clean);
}

/** "Fighter 5 (Champion) / Wizard 3" -> its classes (two or more with a level each), else undefined. */
function parseMulti(text: string): common.ClassLevel[] | undefined {
  const parts = text.toLowerCase().split(/\s*[/,;+&]\s*|\s+and\s+/).map(p => {
    const id = CLASS_IDS.find(x => p.includes(x)), n = Number(/\d+/.exec(p)?.[0]);
    if (!id || !n) return;
    const subText = /\(([^)]+)\)/.exec(p)?.[1].trim();
    const sub = subText ? CLASSES[id].subclasses.find(s => s.id === subText || s.name.toLowerCase().includes(subText)) : undefined;
    return { id, level: n, ...(sub ? { subclass: sub.id } : {}) };
  });
  const ok = parts.filter(x => !!x) as common.ClassLevel[];
  return ok.length > 1 && ok.length === parts.length && new Set(ok.map(x => x.id)).size === ok.length ? ok : undefined;
}

/** Max HP at a level: the full hit die at level 1, then the fixed average (die / 2 + 1), CON each level, at least 1 a level,
 *  plus the subclass's hpPerLevel (Draconic Resilience). */
export function maxHpAt(cls: ClassId, level: number, conMod: number, sub?: string) {
  const d = CLASSES[cls].hitDie;
  const extra = (CLASSES[cls].subclasses.find(s => s.id === sub)?.hpPerLevel || 0) * Math.max(1, level);
  return Math.max(1, d + conMod) + Math.max(0, level - 1) * Math.max(1, d / 2 + 1 + conMod) + extra;
}

/** Fills classId, subclass, choices and profs of a sheet that only has the cls text (ported PCs, old saves).
 *  Picks are read from feature lines like "Fighting Style: Defense" or "Expertise: Sleight of Hand, Deception";
 *  skill proficiency and expertise from the skill totals. Returns whether it changed anything. */
export function migrateSheet(sh: Sheet): boolean {
  // multiclassing: Sheet.classes kept in step with classId / subclass / level; a lone entry is a single class again
  if (sh.classes) {
    const before = JSON.stringify([sh.classes, sh.classId, sh.subclass, sh.level]);
    setClasses(sh, sh.classes);
    if (JSON.stringify([sh.classes, sh.classId, sh.subclass, sh.level]) !== before) return true;
  }
  if (sh.classId) return false;
  const multi = parseMulti(sh.cls || '');
  const text = (sh.cls || '').toLowerCase();
  const id = multi ? multi[0].id : CLASS_IDS.find(x => text.includes(x));
  if (!id) return false;
  const def = CLASSES[id];
  const subText = /\(([^)]+)\)/.exec(text)?.[1].trim();
  // an old multiclass text ("Fighter 5 / Wizard 3"): every class with its level (setClasses), picks of each class's features
  const list: common.ClassLevel[] = multi || [{ id, level: sh.level || 1, subclass: subText ? def.subclasses.find(s => s.id === subText || s.name.toLowerCase().includes(subText))?.id : undefined }];
  if (multi) setClasses(sh, multi);
  sh.classId = id;
  if (list[0].subclass) sh.subclass = list[0].subclass;
  const subs = list.map(e => CLASSES[e.id].subclasses.find(s => s.id === e.subclass));
  const owned = list.flatMap((e, i) => [...CLASSES[e.id].features, ...(subs[i]?.features || [])].filter(f => f.level <= e.level));
  for (const f of owned) {
    if (!f.choices) continue;
    const line = sh.features.find(x => x.toLowerCase().startsWith(`${f.name.toLowerCase()}:`));
    if (!line) continue;
    const said = line.slice(f.name.length + 1).toLowerCase().replace(/[_-]/g, ' ');
    const picks = f.choices.options.filter(o => said.includes(o.replace(/[_-]/g, ' '))).slice(0, f.choices.count);
    if (picks.length) (sh.choices ??= {})[f.id] = f.choices.count === 1 ? picks[0] : picks;
  }
  const prof = common.profBonus(sh.level);
  const over = (k: string) => (sh.skills[k] ?? -99) - common.mod(sh.abilities[common.SKILLS[k]]);
  const skills = common.SKILL_KEYS.filter(k => over(k) >= prof);
  const more = list.slice(1).map(e => common.MULTI_PROFS[e.id]); // the proficiencies a class brings when multiclassing into it
  const all = (k: 'armor' | 'weapons' | 'tools') => [...new Set([...def[k], ...subs.flatMap(s => s?.profs?.[k] || []), ...more.flatMap(m => m[k] || [])])];
  sh.profs = { skills, expertise: skills.filter(k => over(k) >= 2 * prof), armor: all('armor'), weapons: all('weapons'), tools: all('tools') };
  return true;
}
