// Equipment rules on top of the item data (PHB 2014): ammunition, loading, versatile weapons, thrown weapons
// that leave the hand, costly material components and magical weapons. Pure helpers: the action bar
// (shared/hotbar.ts) shows what they say, the engine (server/rules/combat.ts) applies them.
import { equipOf } from './equip.ts';
import { hasFeat } from './feats.ts';
import { addItem, defOf, findItem, ITEMS, parseLine, type ItemDef } from './items.ts';
import type { Attack, Character, Sheet } from './types.ts';

const hasProp = (d: ItemDef | undefined, p: string) => !!d?.props?.some(x => x === p || x.startsWith(p + ' '));

/* ------------------------------------------------------------------ ammunition */

export type AmmoKind = 'arrow' | 'bolt' | 'bullet' | 'needle';
const AMMO_KINDS: AmmoKind[] = ['arrow', 'bolt', 'bullet', 'needle'];

/** The ammunition a weapon attack shoots (bows: arrows, crossbows: bolts, slings: bullets, blowguns: needles), or
 *  undefined for anything else. Read from the catalog weapon, else from the attack's name (stat blocks). */
export function ammoKind(w: Attack): AmmoKind | undefined {
  const d = findItem(w.name)?.def;
  if (d && d.type === 'weapon' && !hasProp(d, 'ammunition')) return;
  const n = `${w.name} ${d?.name || ''}`.toLowerCase();
  if (/crossbow/.test(n)) return 'bolt';
  if (/(^|[^a-z])(long|short)?bow\b/.test(n)) return 'arrow';
  if (/\bsling\b/.test(n)) return 'bullet';
  if (/blowgun/.test(n)) return 'needle';
}

/** The ammunition kind of an inventory line ("Arrow (20)", "Arrow +1", "Sling bullet (10)"), if it is ammunition. */
export function ammoOfLine(line: string): AmmoKind | undefined {
  const d = defOf(line);
  if (d?.type !== 'ammo') return;
  if ((AMMO_KINDS as string[]).includes(d.key)) return d.key as AmmoKind;
  const n = `${line} ${d.name}`.toLowerCase();
  return /bolt/.test(n) ? 'bolt' : /bullet/.test(n) ? 'bullet' : /needle/.test(n) ? 'needle' : 'arrow'; // magic ammunition: arrows unless it says otherwise
}

/** The inventory lines (index, name, count) a weapon can shoot. */
export function ammoLines(sh: Sheet, w: Attack): { i: number; name: string; n: number }[] {
  const k = ammoKind(w);
  if (!k) return [];
  return sh.inventory.flatMap((l, i) => (ammoOfLine(l) === k ? [{ i, ...parseLine(l) }] : []));
}

/** A PC sheet under these equipment rules (`Sheet.gearRules`: set by character creation, and once on load with its
 *  starting ammunition); NPCs always are (they just shoot without limit when their bag has no arrows). */
export const underGear = (c: Character) => c.kind !== 'pc' || !!c.sheet.gearRules;

/** Does this creature count its shots? Anyone carrying that ammunition, and a PC under the rules. A monster's stat
 *  block bow without arrows in the bag shoots without limit, so does a PC sheet made some other way until the next
 *  load gives it arrows. */
export const countsAmmo = (c: Character, w: Attack) => !!ammoKind(w) && ((c.kind === 'pc' && !!c.sheet.gearRules) || ammoLines(c.sheet, w).length > 0);

/** The line a shot uses: the picked one (`pick`: a line name), else the first. Undefined when there is none. */
export function ammoFor(c: Character, w: Attack, pick?: string) {
  const list = ammoLines(c.sheet, w);
  const q = String(pick ?? '').trim().toLowerCase();
  return (q && list.find(x => x.name.toLowerCase() === q)) || list[0];
}

/** The ammunition item's name for a kind ("Arrow"). */
export const ammoName = (k: AmmoKind) => ITEMS[k].name;

/** Starting ammunition: a sheet with a bow, crossbow, sling or blowgun (an attack or a weapon in the bag) and none of its
 *  ammunition gets 20 (blowgun: 10 needles). Returns what it added. */
export function ensureAmmo(sh: Sheet): string[] {
  const weapons: Attack[] = [...sh.attacks, ...sh.inventory.filter(l => defOf(l)?.type === 'weapon').map(l => ({ name: parseLine(l).name, bonus: 0, damage: '' }))];
  const added: string[] = [];
  for (const k of new Set(weapons.map(ammoKind).filter((x): x is AmmoKind => !!x))) {
    if (sh.inventory.some(l => ammoOfLine(l) === k)) continue;
    const n = k === 'needle' ? 10 : 20;
    addItem(sh.inventory, ammoName(k), n);
    added.push(`${ammoName(k)} (${n})`);
  }
  return added;
}

/* ------------------------------------------------------------------ loading, versatile, thrown */

/** A weapon with the loading property (crossbows, blowguns): one shot per action, bonus action or reaction. */
export function loadingOf(c: Character, w: Attack): boolean {
  const d = findItem(w.name)?.def;
  const loading = d?.type === 'weapon' ? hasProp(d, 'loading') : /crossbow|blowgun/i.test(w.name);
  return loading && underGear(c) && !(hasFeat(c, 'crossbow-expert') && /crossbow/i.test(`${w.name} ${d?.name || ''}`)); // Crossbow Expert: crossbows only
}

/** A PC's versatile weapon held with the other hand free (no shield, no off-hand weapon): the versatile die. The
 *  attack comes back with that die and its one-handed damage in `oneHand`; otherwise unchanged. NPC stat blocks keep
 *  their numbers. */
export function versatile(c: Character, w: Attack): Attack {
  if (c.kind !== 'pc' || !c.sheet.gearRules || w.hand === 'off') return w;
  const d = findItem(w.name)?.def;
  const big = d?.type === 'weapon' ? d.props?.find(p => p.startsWith('versatile '))?.slice(10).trim() : undefined;
  const die = d?.dmg?.split(' ')[0];
  if (!big || !die || !w.damage.startsWith(die)) return w;
  const eq = equipOf(c.sheet);
  if (eq.off || c.sheet.attacks.some(a => a.hand === 'off')) return w;
  return { ...w, damage: big + w.damage.slice(die.length), oneHand: w.damage };
}

/** A weapon that comes back to the hand after a throw (the Dwarven Thrower, a weapon "of returning"). */
export const returns = (name: string) => findItem(name)?.def.key === 'dwarven-thrower' || /returning/i.test(name);

/** The inventory line of a weapon attack's item (by its line name, else by catalog item), -1 if it isn't in the bag. */
export function weaponLine(sh: Sheet, w: Attack): number {
  const n = w.name.toLowerCase();
  const i = sh.inventory.findIndex(l => parseLine(l).name.toLowerCase() === n);
  if (i >= 0) return i;
  const k = findItem(w.name)?.def.key;
  return k ? sh.inventory.findIndex(l => defOf(l)?.key === k && defOf(l)?.type === 'weapon') : -1;
}

/* ------------------------------------------------------------------ magical attacks */

/** Does this weapon attack count as magical against "resistance to nonmagical attacks"? A magic weapon (+N or a
 *  magic item), Magic Weapon or Shillelagh on the attacker, a monk's unarmed strike from level 6 (Ki-Empowered
 *  Strikes), a moon druid's beast-shape attacks (Primal Strike), a stat block's "Magic Weapons" trait. */
export function magicalAttack(c: Character, w: Attack): boolean {
  const f = findItem(w.name);
  if (f && (f.magic > 0 || (f.def.rarity && f.def.mtype !== 'potion'))) return true;
  if (/(^|\s)\+\d\b/.test(w.name)) return true;
  if (c.conditions.includes('magic weapon') || c.conditions.includes('shillelagh')) return true;
  const feats = c.sheet.features.map(x => x.toLowerCase());
  if (feats.some(x => /^magic(al)? weapons?\b/.test(x))) return true;
  if (/unarmed/i.test(w.name) && c.sheet.classId === 'monk' && c.sheet.level >= 6) return true;
  if (c.form && c.sheet.classId === 'druid' && c.sheet.subclass === 'moon' && c.sheet.level >= 6) return true;
  return false;
}

/* ------------------------------------------------------------------ costly material components */

/** Spells whose material component has a gold cost (PHB 2014): the item it needs (or a pricier one in `or`), and
 *  whether the spell uses it up. Components without a cost are covered by a pouch or focus and not tracked. */
export const COMPONENTS: Record<string, { item: string; or?: string[]; consumed?: boolean }> = {
  'chromatic orb': { item: 'diamond-50', or: ['diamond-300', 'diamond-500'] },
  'find familiar': { item: 'familiar-herbs', consumed: true },
  'identify': { item: 'pearl-100' },
  'illusory script': { item: 'lead-ink', consumed: true },
  'arcane lock': { item: 'gold-dust-25', consumed: true },
  'augury': { item: 'augury-tokens' },
  'continual flame': { item: 'ruby-dust-50', or: ['ruby-dust-1000'], consumed: true },
  'magic mouth': { item: 'jade-dust-10', or: ['jade-dust-25'], consumed: true },
  'warding bond': { item: 'platinum-rings' },
  'glyph of warding': { item: 'diamond-dust-200', consumed: true },
  'magic circle': { item: 'silver-iron-100', consumed: true },
  'nondetection': { item: 'diamond-dust-25', or: ['diamond-dust-100', 'diamond-dust-200'], consumed: true },
  'revivify': { item: 'diamond-300', or: ['diamond-500'], consumed: true },
  'divination': { item: 'incense-25', or: ['incense-250'], consumed: true },
  "leomund's secret chest": { item: 'secret-chest' },
  'stoneskin': { item: 'diamond-dust-100', or: ['diamond-dust-200'], consumed: true },
  'awaken': { item: 'agate-1000', consumed: true },
  'greater restoration': { item: 'diamond-dust-100', or: ['diamond-dust-200'], consumed: true },
  'hallow': { item: 'hallow-oils', consumed: true },
  'legend lore': { item: 'incense-250', consumed: true },
  'planar binding': { item: 'jewel-1000', consumed: true },
  'raise dead': { item: 'diamond-500', consumed: true },
  'reincarnate': { item: 'rare-unguents', consumed: true },
  'scrying': { item: 'scrying-focus' },
  'teleportation circle': { item: 'rare-chalks', consumed: true },
  'circle of death': { item: 'black-pearl-500', consumed: true },
  'contingency': { item: 'ivory-statuette' },
  "drawmij's instant summons": { item: 'sapphire-1000' },
  'find the path': { item: 'divining-tools' },
  'forbiddance': { item: 'ruby-dust-1000', consumed: true },
  "heroes' feast": { item: 'feast-bowl', consumed: true },
  'magic jar': { item: 'gem-vessel' },
  'programmed illusion': { item: 'jade-dust-25', consumed: true },
  // 7th-9th level (shortcut: Imprisonment's 500 gp per Hit Die and Clone's 2,000 gp vessel are the DM's)
  'forcecage': { item: 'ruby-dust-1500', consumed: true },
  'plane shift': { item: 'forked-rod' },
  'resurrection': { item: 'diamond-1000', consumed: true },
  'sequester': { item: 'gem-dust-5000', consumed: true },
  'simulacrum': { item: 'ruby-dust-1500', consumed: true },
  'symbol': { item: 'opal-dust-1000', consumed: true },
  'clone': { item: 'diamond-1000', consumed: true },
  'holy aura': { item: 'reliquary-1000' },
  'astral projection': { item: 'jacinth-1000', consumed: true },
  'gate': { item: 'diamond-5000' },
  'shapechange': { item: 'jade-circlet' },
  'true resurrection': { item: 'diamonds-25000', consumed: true },
};

/** A spell's costly component: undefined when it has none; else the item and the bag line holding it (-1 when
 *  missing). Only PCs under the rules casting with a slot need it (items, scrolls and innate spells don't). */
export function componentFor(sh: Sheet, key: string): { item: ItemDef; consumed: boolean; line: number } | undefined {
  const cmp = COMPONENTS[key];
  if (!cmp || !sh.gearRules) return;
  const keys = [cmp.item, ...(cmp.or || [])];
  // the cheapest one that will do
  const line = keys.map(k => sh.inventory.findIndex(l => defOf(l)?.key === k)).find(i => i >= 0) ?? -1;
  return { item: ITEMS[cmp.item], consumed: !!cmp.consumed, line };
}
