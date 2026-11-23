// Equipment (BG3-style paper doll): which inventory items a creature wears or holds, and what that does to
// the sheet. Changes are incremental, so whatever else went into the numbers (Defense style, Unarmored
// Defense, a DM's edit) stays: AC and speed move by the difference the armor makes, and only the attacks of
// the weapons that change hands come and go (an unequipped weapon's attack is kept in Sheet.stash and comes
// back unchanged). Sheets without `equip` get a guess from the inventory and attacks, which by construction
// changes no numbers. Used by the server (equip/unequip, server/shop.ts) and by the client for previews.
import { mod } from './classes/common.ts';
import { defOf, findItem, findLine, parseLine, SLOTS, type ItemDef, type Slot } from './items.ts';
import { statsOf } from './spells.ts';
import type { Attack, Character, Sheet } from './types.ts';

export type Equip = Partial<Record<Slot, string>>;
const HANDS = ['main', 'off', 'ranged'] as const;
type Hand = (typeof HANDS)[number];

const has = (d: ItemDef, p: string) => !!d.props?.some(x => x === p || x.startsWith(p + ' '));
/** Bows, crossbows, slings, darts, nets: the ranged slot. */
export const rangedOnly = (d: ItemDef) => d.type === 'weapon' && (has(d, 'ammunition') || d.key === 'dart' || d.key === 'net');
export const twoHanded = (d: ItemDef | undefined) => !!d && has(d, 'two-handed');

/** Can this item go into this slot? */
export function fits(d: ItemDef, slot: Slot): boolean {
  switch (slot) {
    case 'main':
      return d.type === 'weapon' && !rangedOnly(d);
    case 'off':
      return d.type === 'shield' || (d.type === 'weapon' && !rangedOnly(d) && has(d, 'light'));
    case 'ranged':
      return rangedOnly(d);
    case 'body':
      return d.type === 'armor';
    case 'ring1':
    case 'ring2':
      return d.wear === 'ring1';
    default:
      return d.wear === slot;
  }
}

/** The first slot an item fits (rings: the free one), for "equip" without a slot. */
export function slotFor(eq: Equip, d: ItemDef): Slot | undefined {
  const ok = SLOTS.filter(s => fits(d, s));
  return ok.find(s => !eq[s]) || ok[0];
}

/** Is the creature proficient with this weapon or armor? Sheets without proficiency data: yes. */
export function proficient(sh: Sheet, d: ItemDef): boolean {
  if (!sh.profs) return true;
  if (d.type === 'weapon') return sh.profs.weapons.some(p => p === d.cat || p === d.key);
  if (d.type === 'armor') return sh.profs.armor.includes(d.armor!);
  if (d.type === 'shield') return sh.profs.armor.includes('shields');
  return true;
}

/** The attack an item would have in a hand, if the attacks list holds one (by name, else by catalog item). */
function attackIndex(sh: Sheet, name: string, hand: Hand) {
  const off = hand === 'off', key = defOf(name)?.key, n = name.toLowerCase();
  const same = (a: Attack) => !!a.hand === off;
  const i = sh.attacks.findIndex(a => same(a) && a.name.toLowerCase() === n);
  return i >= 0 || !key ? i : sh.attacks.findIndex(a => same(a) && defOf(a.name)?.key === key);
}

/** What a sheet without `equip` wears: armor and shield from the bag, weapons the attacks list uses. */
export function guessEquip(sh: Sheet): Equip {
  const eq: Equip = {};
  for (const line of sh.inventory) {
    const name = parseLine(line).name, d = defOf(line);
    if (!d) continue;
    if (d.type === 'armor') eq.body ??= name;
    else if (d.type === 'shield') eq.off ??= name;
    else if (d.type === 'weapon' && attackIndex(sh, name, 'main') >= 0) {
      if (rangedOnly(d)) eq.ranged ??= name;
      else eq.main ??= name;
    } else if (d.wear === 'ring1') {
      if (!eq.ring1) eq.ring1 = name;
      else eq.ring2 ??= name;
    } else if (d.wear) eq[d.wear] ??= name;
  }
  if (eq.main && eq.off && twoHanded(defOf(eq.main))) delete eq.off;
  return eq;
}

export const equipOf = (sh: Sheet): Equip => sh.equip || guessEquip(sh);

/** AC from what is worn: armor (+ DEX up to its cap) or 10 + DEX, shield, magic pluses, protection items. */
export function armorAc(sh: Sheet, eq: Equip) {
  const dex = mod(sh.abilities.dex);
  const body = eq.body ? findItem(eq.body) : undefined;
  let ac = body?.def.ac ? body.def.ac + Math.min(dex, body.def.dexCap ?? 99) + body.magic : 10 + dex;
  const off = eq.off ? findItem(eq.off) : undefined;
  if (off?.def.type === 'shield') ac += (off.def.ac || 2) + off.magic;
  for (const s of ['head', 'cloak', 'hands', 'feet', 'amulet', 'ring1', 'ring2'] as const) ac += (eq[s] && defOf(eq[s]!)?.acBonus) || 0;
  return ac;
}
/** Heavy armor without the STR for it: -10 ft. */
const slowBy = (sh: Sheet, eq: Equip) => {
  const d = eq.body ? defOf(eq.body) : undefined;
  return d?.str && sh.abilities.str < d.str ? 10 : 0;
};

/** Warnings for what is worn (shown in the paper doll; message keys). */
export function warnings(sh: Sheet, eq: Equip): string[] {
  const out: string[] = [];
  const body = eq.body ? defOf(eq.body) : undefined;
  if (body && !proficient(sh, body)) out.push('eq.warnArmorProf');
  if (body?.str && sh.abilities.str < body.str) out.push('eq.warnStr');
  if (body?.stealth) out.push('eq.warnStealth');
  for (const h of HANDS) {
    const d = eq[h] ? defOf(eq[h]!) : undefined;
    if (d && d.type !== 'shield' && !proficient(sh, d)) out.push('eq.warnWeaponProf');
    if (d?.type === 'shield' && !proficient(sh, d)) out.push('eq.warnArmorProf');
  }
  return [...new Set(out)];
}

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '');

/** The attack a weapon gets in a hand: STR (DEX for ranged, the better one for finesse), proficiency, magic. */
export function weaponAttack(c: Character, name: string, hand: Hand): Attack | undefined {
  const f = findItem(name);
  if (!f || f.def.type !== 'weapon' || !f.def.dmg) return;
  const d = f.def, ab = c.sheet.abilities;
  const m = has(d, 'finesse') ? Math.max(mod(ab.str), mod(ab.dex)) : rangedOnly(d) ? mod(ab.dex) : mod(ab.str);
  const prof = proficient(c.sheet, d) ? statsOf(c).prof : 0;
  const [die, type] = d.dmg!.split(' ');
  const dmgMod = (hand === 'off' && m > 0 ? 0 : m) + f.magic;
  const rng = d.props?.find(p => p.startsWith('range '))?.slice(6);
  const range = rangedOnly(d) ? `${rng} ft` : [has(d, 'reach') && 'reach 10 ft', rng && `thrown ${rng} ft`].filter(Boolean).join(', ');
  const rider = d.rider ? ` plus ${d.rider}` : ''; // Flame Tongue's 2d6 fire, Frost Brand's 1d6 cold
  return { name: parseLine(name).name, bonus: m + prof + f.magic, damage: `${die}${signed(dmgMod)} ${type}${rider}`, ...(range ? { range } : {}), ...(hand === 'off' ? { hand: 'off' as const } : {}) };
}

const isWeapon = (name?: string) => !!name && defOf(name)?.type === 'weapon';

/** Moves the sheet from one equipment to another: AC, speed and the changed hands' attacks. */
function apply(c: Character, from: Equip, to: Equip) {
  const sh = c.sheet;
  sh.ac += armorAc(sh, to) - armorAc(sh, from);
  sh.speed += slowBy(sh, from) - slowBy(sh, to);
  for (const h of HANDS) {
    const was = from[h], now = to[h];
    if (was === now) continue;
    if (isWeapon(was)) {
      const i = attackIndex(sh, was!, h);
      if (i >= 0) (sh.stash ??= {})[`${was}|${h}`] = sh.attacks.splice(i, 1)[0];
    }
    if (isWeapon(now) && attackIndex(sh, now!, h) < 0) {
      const key = `${now}|${h}`;
      const at = sh.stash?.[key] || weaponAttack(c, now!, h);
      if (sh.stash) delete sh.stash[key];
      if (at) sh.attacks.push(at);
    }
  }
  sh.equip = to;
}

/** Equips inventory item `item` (index, line or name) in `slot` (default: the first that fits), or empties
 *  the slot when `item` is undefined. Changes `c`; returns a message key to refuse. A two-handed weapon
 *  empties the off hand (and an off-hand item a two-handed main hand); an item already worn elsewhere moves
 *  unless the stack has enough for both. */
export function equipItem(c: Character, slot: Slot | undefined, item?: string | number): string | void {
  const sh = c.sheet, from = equipOf(sh), to: Equip = { ...from };
  if (item === undefined) {
    if (!slot || !SLOTS.includes(slot)) return 'err.noEquipSlot';
    delete to[slot];
  } else {
    const i = findLine(sh.inventory, item);
    if (i < 0) return 'err.noItem';
    const { name, n } = parseLine(sh.inventory[i]);
    const d = defOf(name);
    if (!d) return 'err.cantEquip';
    slot ??= slotFor(from, d);
    if (!slot || !SLOTS.includes(slot) || !fits(d, slot)) return 'err.cantEquip';
    const elsewhere = SLOTS.filter(s => s !== slot && to[s] === name);
    if (elsewhere.length >= n) delete to[elsewhere[0]];
    to[slot] = name;
    if (slot === 'main' && twoHanded(d)) delete to.off;
    if (slot === 'off' && to.main && twoHanded(defOf(to.main))) delete to.main;
  }
  apply(c, from, to);
}

/** After items left the bag: unequips what is no longer there (or no longer there often enough). */
export function dropMissing(c: Character) {
  const eq = equipOf(c.sheet);
  for (const s of SLOTS) {
    const name = eq[s];
    if (!name) continue;
    const i = findLine(c.sheet.inventory, name);
    const have = i >= 0 && parseLine(c.sheet.inventory[i]).name === name ? parseLine(c.sheet.inventory[i]).n : 0;
    const used = SLOTS.filter(x => equipOf(c.sheet)[x] === name).length;
    if (used > have) equipItem(c, s);
  }
  const names = new Set(c.sheet.inventory.map(l => parseLine(l).name));
  if (c.sheet.attuned?.some(n => !names.has(n))) {
    c.sheet.attuned = c.sheet.attuned.filter(n => names.has(n));
    if (!c.sheet.attuned.length) delete c.sheet.attuned;
  }
}

/** How many of an inventory line are worn (the bag shows the rest). */
export const wornCount = (sh: Sheet, line: string) => {
  const eq = equipOf(sh), name = parseLine(line).name;
  return SLOTS.filter(s => eq[s] === name).length;
};
