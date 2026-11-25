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
  const sub = subclassOf(sh);
  const by = [...Object.entries(sub?.spells || {}), ...Object.entries(sub?.pickSpells?.(sh) || {})];
  const granted = (sh.granted || []).filter(g => g.per === undefined).map(g => g.key); // the DM's grant_spell
  return [...by.filter(([l]) => (sh.level || 1) >= Number(l)).flatMap(([, list]) => list), ...granted];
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
  if (sh.classId) return false;
  const text = (sh.cls || '').toLowerCase();
  const id = CLASS_IDS.find(x => text.includes(x));
  if (!id) return false;
  const def = CLASSES[id];
  sh.classId = id;
  const subText = /\(([^)]+)\)/.exec(text)?.[1].trim();
  const sub = subText ? def.subclasses.find(s => s.id === subText || s.name.toLowerCase().includes(subText)) : undefined;
  if (sub) sh.subclass = sub.id;
  for (const f of [...def.features, ...(sub?.features || [])]) {
    if (!f.choices || f.level > sh.level) continue;
    const line = sh.features.find(x => x.toLowerCase().startsWith(`${f.name.toLowerCase()}:`));
    if (!line) continue;
    const said = line.slice(f.name.length + 1).toLowerCase().replace(/[_-]/g, ' ');
    const picks = f.choices.options.filter(o => said.includes(o.replace(/[_-]/g, ' '))).slice(0, f.choices.count);
    if (picks.length) (sh.choices ??= {})[f.id] = f.choices.count === 1 ? picks[0] : picks;
  }
  const prof = common.profBonus(sh.level);
  const over = (k: string) => (sh.skills[k] ?? -99) - common.mod(sh.abilities[common.SKILLS[k]]);
  const skills = common.SKILL_KEYS.filter(k => over(k) >= prof);
  sh.profs = { skills, expertise: skills.filter(k => over(k) >= 2 * prof), armor: [...def.armor, ...(sub?.profs?.armor || [])], weapons: [...def.weapons, ...(sub?.profs?.weapons || [])], tools: [...def.tools, ...(sub?.profs?.tools || [])] };
  return true;
}
