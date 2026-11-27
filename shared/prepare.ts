// Class chores between fights, shared by the screens (client/src/player/ClassWindow.tsx) and the server
// (server/rules/classui.ts validates and applies):
// - Prepare spells: prepared casters (cleric, druid, paladin, artificer: from the class list; wizard: from the
//   spellbook) pick their prepared list again. Always-prepared spells (domain, oath, circle, granted) are shown
//   locked and don't count. Where the list lives: the wizard's in Sheet.prepared (Sheet.spells = the book);
//   the others' leveled class spells in Sheet.spells, as character creation and level-up write them.
// - Copy a spell into a wizard's spellbook from a spell scroll: 50 gp and 2 hours per spell level (half for the
//   school's Savant), the scroll is used up (PHB p. 114).
// Validation returns a message (msg key + params) or null when all is well.
import { classLevels, levelIn, mod, slotsFor } from './classes/common.ts';
import { alwaysPrepared, CLASSES } from './classes/index.ts';
import { spellbookOf } from './classes/wizard.ts';
import { msg } from './i18n/msg.ts';
import { defOf } from './items.ts';
import { scrollSpell } from './magic.ts';
import { ALL_SPELLS, classSpells } from './spells/index.ts';
import type { ClassId } from './classes/types.ts';
import type { CasterClass, School } from './spells/def.ts';
import type { Ability, Sheet } from './types.ts';

const key = (s: string) => s.trim().toLowerCase();
const spellName = (k: string) => k.replace(/(^|[\s/-])([a-z])/g, (_m, a, b) => a + b.toUpperCase());
const byLevel = (a: string, b: string) => ALL_SPELLS[a].lvl - ALL_SPELLS[b].lvl || a.localeCompare(b);

/** What the Prepare spells window offers. */
export interface PrepOffer {
  cls: ClassId; // the class that prepares (multiclassed: each preparing class has its own list)
  book: boolean; // wizard: options are the spellbook's leveled spells
  ability: Ability; // the casting ability (the count is its modifier + level or half level)
  max: number; // how many may be prepared (at least 1)
  half: boolean; // the count adds half the level (paladin, artificer), else the level
  maxLvl: number; // highest spell level with slots
  always: string[]; // always prepared: shown locked, not counted
  options: string[]; // the spells that can be ticked, by level
  prepared: string[]; // ticked now (may be more than max on an old sheet: the window asks to drop some)
}

/** The resource that marks "prepared since the last long rest" (settings.prepRest): one per class when multiclassed. */
export const prepKey = (sh: Sheet, cls?: ClassId) => (classLevels(sh).length > 1 && cls ? `_prepped:${cls}` : '_prepped');

/** The sheet's classes that prepare spells now (multiclassed: maybe several, each with its own count). */
export const prepClasses = (sh: Sheet): ClassId[] => classLevels(sh).map(e => e.id).filter(id => !!prepOffer(sh, id));

/** null when the sheet's class doesn't prepare spells (or not yet: a level 1 paladin). `cls`: which of its classes
 *  (multiclassed); unset = the first that prepares. Counts and spell levels follow that class's own level (PHB). */
export function prepOffer(sh: Sheet, cls?: ClassId): PrepOffer | null {
  const id = cls || classLevels(sh).find(e => CLASSES[e.id]?.spellcasting?.prepared)?.id;
  const def = id ? CLASSES[id] : undefined;
  const sc = def?.spellcasting; // subclass spellcasting (Eldritch Knight, Arcane Trickster) knows its spells
  if (!def || !sc?.prepared || !levelIn(sh, def.id)) return null;
  const L = levelIn(sh, def.id);
  const maxLvl = slotsFor(sc.kind, L).length;
  const max = maxLvl ? sc.prepared(L, mod(sh.abilities[sc.ability])) : 0;
  if (!max) return null;
  const sub = def.subclasses.find(s => s.id === classLevels(sh).find(e => e.id === def.id)?.subclass);
  const always = [...new Set(alwaysPrepared(sh).map(key))].filter(k => ALL_SPELLS[k]?.lvl > 0);
  const book = !!sc.known;
  let options: string[], prepared: string[];
  if (book) {
    const sb = spellbookOf(sh);
    options = sb.book.filter(k => !always.includes(k));
    prepared = sb.prepared.filter(k => options.includes(k));
  } else {
    options = [...new Set([...classSpells(sc.list as CasterClass, maxLvl), ...(sub?.expanded || [])])].filter(k => ALL_SPELLS[k] && ALL_SPELLS[k].lvl > 0 && ALL_SPELLS[k].lvl <= maxLvl && !always.includes(k));
    prepared = [...new Set((classLevels(sh).length > 1 ? sh.spells : sh.prepared || sh.spells).map(key))].filter(k => options.includes(k)); // multiclassed: Sheet.prepared is the wizard's
  }
  return { cls: def.id, book, ability: sc.ability, max, half: sc.kind !== 'full', maxLvl, always, options: options.sort(byLevel), prepared: prepared.sort(byLevel) };
}

/** null when `spells` (keys or names) is a list the sheet may prepare now; always-prepared ones are ignored. */
export function validatePrepare(sh: Sheet, spells: unknown, cls?: ClassId): string | null {
  const o = prepOffer(sh, cls);
  if (!o) return msg('err.prep.none');
  if (!Array.isArray(spells)) return msg('err.prep.bad');
  const keys = [...new Set(spells.map(s => key(String(s))))].filter(k => !o.always.includes(k));
  const bad = keys.find(k => !o.options.includes(k));
  if (bad) return ALL_SPELLS[bad] ? msg(o.book ? 'err.prep.notInBook' : 'err.prep.notOnList', { _sp: `sp.${bad}` }) : msg('err.prep.unknown', { spell: bad.slice(0, 60) });
  if (keys.length > o.max) return msg('err.prep.tooMany', { n: o.max });
  return null;
}

/** Writes a (valid) prepared list to the sheet; returns the keys now prepared (always-prepared left out). */
export function applyPrepare(sh: Sheet, spells: string[], cls?: ClassId): string[] {
  const o = prepOffer(sh, cls)!;
  const keys = [...new Set(spells.map(key))].filter(k => o.options.includes(k)).sort(byLevel);
  if (o.book) {
    sh.prepared = keys.map(spellName);
    return keys;
  }
  // leveled class spells are the prepared list: swap them, keep everything else (cantrips, racial and feature
  // spells, spells from other lists) and the names as the sheet spells them. Multiclassed: a wizard's book stays in
  // Sheet.spells and its list in Sheet.prepared.
  // shortcut: a spell on two of the character's class lists (Cure Wounds: cleric and druid) counts for both preparing classes
  const names = new Map(sh.spells.map(s => [key(s), s]));
  const book = classLevels(sh).some(e => e.id !== o.cls && CLASSES[e.id]?.spellcasting?.known && CLASSES[e.id]?.spellcasting?.prepared);
  const otherKnown = new Set(book ? spellbookOf(sh).book : []);
  sh.spells = [...sh.spells.filter(s => !o.options.includes(key(s)) || otherKnown.has(key(s))), ...keys.filter(k => !otherKnown.has(k)).map(k => names.get(k) || spellName(k))];
  if (!book) delete sh.prepared;
  return keys;
}

/* ------------------------------------------------------------------ copying into a spellbook */

const SCHOOLS: Record<School, string> = { abj: 'abjuration', con: 'conjuration', div: 'divination', enc: 'enchantment', evo: 'evocation', ill: 'illusion', nec: 'necromancy', tra: 'transmutation' };

/** Gold and hours to copy a spell into the book: 50 gp and 2 hours a level, half for the school's Savant. */
export function copyCost(sh: Sheet, k: string): { gold: number; hours: number; savant: boolean } {
  const sp = ALL_SPELLS[k];
  const savant = levelIn(sh, 'wizard') >= 2 && classLevels(sh).some(e => e.id === 'wizard' && e.subclass === SCHOOLS[sp.school]);
  const f = savant ? 0.5 : 1;
  return { gold: 50 * sp.lvl * f, hours: 2 * sp.lvl * f, savant };
}

/** null when the wizard can write spell `k` into the book (gold and the scroll are the server's to check). */
export function canCopy(sh: Sheet, k: string): string | null {
  if (!levelIn(sh, 'wizard')) return msg('err.copy.notWizard');
  const sp = ALL_SPELLS[k];
  if (!sp) return msg('err.prep.unknown', { spell: k.slice(0, 60) });
  if (!sp.lvl || !classSpells('wizard').includes(k)) return msg('err.copy.notWizardSpell', { _sp: `sp.${k}` });
  if (spellbookOf(sh).book.includes(k)) return msg('err.copy.have', { _sp: `sp.${k}` });
  if (sp.lvl > slotsFor('full', levelIn(sh, 'wizard')).length) return msg('err.copy.tooHigh', { _sp: `sp.${k}`, n: sp.lvl });
  return null;
}

/** The spell scrolls in the bag a wizard could copy now: inventory index, spell key, cost. */
export function copyOffer(sh: Sheet): { i: number; spell: string; gold: number; hours: number; savant: boolean }[] {
  if (!levelIn(sh, 'wizard')) return [];
  const out: { i: number; spell: string; gold: number; hours: number; savant: boolean }[] = [];
  sh.inventory.forEach((line, i) => {
    const k = scrollOf(line);
    if (k && !canCopy(sh, k) && !out.some(x => x.spell === k)) out.push({ i, spell: k, ...copyCost(sh, k) });
  });
  return out.sort((a, b) => byLevel(a.spell, b.spell));
}

/** The spell a bag line holds when it is a spell scroll. */
const scrollOf = (line: string) => (defOf(line)?.type === 'scroll' ? scrollSpell(line) : undefined);

/** The bag line of a spell scroll holding `k`, or -1. */
export const scrollLine = (sh: Sheet, k: string) => sh.inventory.findIndex(l => scrollOf(l) === k);
