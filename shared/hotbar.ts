// The action bar of a character, computed from the sheet and the game state. Pure: the client renders
// it, the engine (server/rules) resolves `use` through the same entries, so both agree on what exists.
import { english, msg } from './i18n/index.ts';
import type { Hotbar, HotbarEntry, Throwable } from './rules-api.ts';
import type { Attack, Character, Economy, GameState, Id } from './types.ts';
import { SPELLS, cantripScale, mod, scaleDice, spellKey, splitDmg, statsOf, title, weaponInfo, type SpellDef } from './spells.ts';

export interface Feature {
  id: string;
  name: string;
  cls: string;
  min: number; // class level it comes at
  cost: HotbarEntry['cost'];
  target: HotbarEntry['target'];
  ally?: boolean;
  max?: (level: number, c: Character) => number; // uses (Lay on Hands: the pool)
  rest?: 'short' | 'long';
  passive?: boolean;
  text: (level: number) => string; // a shared/i18n message; its English is in en.ts
}

// Names and texts are translated: the name key is `hb.<id>`, the texts are keys in shared/i18n/en.ts.
export const FEATURES: Feature[] = [
  { id: 'second-wind', name: 'Second Wind', cls: 'fighter', min: 1, cost: 'bonus', target: 'self', max: () => 1, rest: 'short', text: L => msg('hb.second-wind.text', { lvl: L }) },
  { id: 'action-surge', name: 'Action Surge', cls: 'fighter', min: 2, cost: 'free', target: 'self', max: () => 1, rest: 'short', text: () => msg('hb.action-surge.text') },
  { id: 'rage', name: 'Rage', cls: 'barbarian', min: 1, cost: 'bonus', target: 'self', max: L => (L < 3 ? 2 : L < 6 ? 3 : L < 12 ? 4 : 5), rest: 'long', text: L => msg('hb.rage.text', { bonus: L < 9 ? 2 : 3 }) },
  { id: 'reckless-attack', name: 'Reckless Attack', cls: 'barbarian', min: 2, cost: 'free', target: 'self', text: () => msg('hb.reckless-attack.text') },
  { id: 'sneak-attack', name: 'Sneak Attack', cls: 'rogue', min: 1, cost: 'free', target: 'none', passive: true, text: L => msg('hb.sneak-attack.text', { dice: Math.ceil(L / 2) }) },
  ...['Dash', 'Disengage', 'Hide'].map((a): Feature => ({ id: `cunning-${a.toLowerCase()}`, name: `Cunning: ${a}`, cls: 'rogue', min: 2, cost: 'bonus', target: 'self', text: () => msg('hb.cunning.text', { _act: `hb.${a.toLowerCase()}` }) })),
  { id: 'lay-on-hands', name: 'Lay on Hands', cls: 'paladin', min: 1, cost: 'action', target: 'token', ally: true, max: L => 5 * L, rest: 'long', text: L => msg('hb.lay-on-hands.text', { pool: 5 * L }) },
  { id: 'martial-arts', name: 'Martial Arts', cls: 'monk', min: 1, cost: 'bonus', target: 'token', text: () => msg('hb.martial-arts.text') },
  { id: 'bardic-inspiration', name: 'Bardic Inspiration', cls: 'bard', min: 1, cost: 'bonus', target: 'token', ally: true, max: (_L, c) => Math.max(1, mod(c.sheet.abilities.cha)), rest: 'long', text: L => msg('hb.bardic-inspiration.text', { die: L < 5 ? 6 : L < 10 ? 8 : 10 }) },
];

// name key `hb.<id>`, text key `hb.<id>.text`
export const COMMON: { id: string; name: string; target: HotbarEntry['target']; ally?: boolean }[] = [
  { id: 'dash', name: 'Dash', target: 'self' },
  { id: 'dodge', name: 'Dodge', target: 'self' },
  { id: 'disengage', name: 'Disengage', target: 'self' },
  { id: 'hide', name: 'Hide', target: 'self' },
  { id: 'help', name: 'Help', target: 'token', ally: true },
  { id: 'shove', name: 'Shove', target: 'token' },
  { id: 'talk', name: 'Talk', target: 'token' }, // a free action: address one creature (the AI DM answers)
];

/** Weapons from the sheet (spells listed as attacks are left out), plus an unarmed strike. */
export function weaponsOf(c: Character): Attack[] {
  const list = c.sheet.attacks.filter(a => !SPELLS[spellKey(a.name)]);
  if (!list.some(a => /unarmed/i.test(a.name))) {
    const st = statsOf(c), s = c.sheet.abilities;
    const monk = st.cls === 'monk';
    const die = monk ? (st.level >= 17 ? 'd10' : st.level >= 11 ? 'd8' : st.level >= 5 ? 'd6' : 'd4') : '';
    const m = mod(monk ? Math.max(s.str, s.dex) : s.str);
    list.push({ name: 'Unarmed strike', bonus: st.prof + m, damage: die ? `1${die}${m ? (m > 0 ? '+' : '') + m : ''} bludgeoning` : `${Math.max(1, 1 + m)} bludgeoning` });
  }
  return list;
}

// Inventory things worth throwing (5e): flasks and vials do their item damage; the rest are improvised
// weapons (1d4 bludgeoning + DEX). Every improvised throw is DEX without proficiency, 20/60 ft.
const IMPROVISED: { re: RegExp; dmg: string; mod?: boolean; icon: string; fx: string; undeadOnly?: boolean }[] = [
  { re: /alchemist'?s? fire/i, dmg: '1d4 fire', icon: 'poison_vial', fx: 'fire' }, // shortcut: no 1d4 burning each turn after, add with ongoing damage
  { re: /\bacid\b/i, dmg: '2d6 acid', icon: 'poison_vial', fx: 'flask' },
  { re: /holy water/i, dmg: '2d6 radiant', icon: 'mana_potion', fx: 'flask', undeadOnly: true },
  { re: /\boil\b/i, dmg: '1d4 bludgeoning', mod: true, icon: 'oil_flask', fx: 'flask' }, // shortcut: no "+5 fire if it burns within a minute", add with lasting conditions
  { re: /\btorch/i, dmg: '1 fire', icon: 'torch', fx: 'fire' },
  { re: /\b(bottle|jug|jar)\b/i, dmg: '1d4 bludgeoning', mod: true, icon: 'oil_flask', fx: 'flask' },
  { re: /\b(rock|stone|brick)s?\b/i, dmg: '1d4 bludgeoning', mod: true, icon: 'gem', fx: 'rock' },
];
const UNDEAD = /undead|fiend|zombie|skeleton|ghoul|ghast|ghost|wight|wraith|vampire|lich|mummy|specter|spectre|devil|demon|\bimp\b/i;

/** Does this holy-water target count as a fiend or undead (race, name or notes)? */
export const isUndead = (c: Character) => UNDEAD.test(`${c.sheet.race || ''} ${c.sheet.name} ${c.sheet.notes || ''}`);

/** What the character can throw: thrown-capable weapons, throwable inventory items, something nearby. */
export function throwablesOf(c: Character): Throwable[] {
  const dex = mod(c.sheet.abilities.dex);
  const out: Throwable[] = [];
  weaponsOf(c).forEach((w, i) => {
    const wi = weaponInfo(w);
    if (wi.thrown && wi.range && wi.reach) out.push({ id: `w:${i}`, name: w.name, rangeFt: wi.range[0], longFt: wi.range[1], hit: w.bonus, dmg: w.damage, fx: /spear|javelin|trident/i.test(w.name) ? 'spear' : 'dagger' });
  });
  const plus = dex ? signed(dex) : '';
  c.sheet.inventory.forEach((item, i) => {
    const k = IMPROVISED.find(x => x.re.test(item));
    if (!k) return;
    const [expr, type] = k.dmg.split(' ');
    out.push({ id: `inv:${i}`, name: item, rangeFt: 20, longFt: 60, hit: dex, dmg: `${expr}${k.mod ? plus : ''} ${type}`, icon: k.icon, fx: k.fx, consumed: true, ...(k.undeadOnly ? { undeadOnly: true } : {}) });
  });
  out.push({ id: 'nearby', name: 'Something nearby', nameMsg: msg('hb.throw.nearby'), rangeFt: 20, longFt: 60, hit: dex, dmg: `1d4${plus} bludgeoning`, icon: 'generic_item', fx: 'rock' });
  return out;
}

/** A throwable by id, else loosely by name ("spear", "oil"). */
export function pickThrowable(c: Character, item: unknown): Throwable | undefined {
  const list = throwablesOf(c), q = String(item ?? '').trim().toLowerCase();
  if (!q) return;
  return list.find(o => o.id === q) || list.find(o => o.name.toLowerCase() === q) || list.find(o => o.name.toLowerCase().includes(q));
}

/** Uses up one of an inventory line: "Flask of oil (3)" -> "(2)", "2 rocks" -> "1 rocks"; the last one goes. */
export function useUpItem(inv: string[], i: number) {
  const s = inv[i];
  const m = /\((\d+)\)|^(\d+)\s|\s[x×](\d+)\b/i.exec(s);
  const n = m ? Number(m[1] || m[2] || m[3]) : 1;
  if (n > 1) inv[i] = s.replace(m![0], m![0].replace(String(n), String(n - 1)));
  else inv.splice(i, 1);
}

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

export const featuresOf = (c: Character) => {
  const st = statsOf(c);
  const named = c.sheet.features.map(f => f.toLowerCase());
  return FEATURES.filter(f => (st.cls === f.cls && st.level >= f.min) || named.some(n => n.startsWith(f.name.toLowerCase())));
};

export const used = (c: Character, key: string) => c.resources?.[key] || 0;
export const usesLeft = (c: Character, f: Feature) => (f.max ? Math.max(0, f.max(statsOf(c).level, c) - used(c, f.id)) : Infinity);

/** The lowest slot level >= lvl that still has a slot, 0 when none (cantrips: 0 too). */
export function slotFor(c: Character, lvl: number) {
  if (!lvl) return 0;
  const max = statsOf(c).slotsMax;
  for (let l = lvl; l <= max.length; l++) if (used(c, `slot${l}`) < (max[l - 1] || 0)) return l;
  return 0;
}

/** The current turn's creature id and a stamp that changes every turn (for once-a-turn things). */
export function turnInfo(s: GameState): { charId?: Id; stamp: number } {
  const cb = s.combat;
  if (!cb) return { stamp: -1 };
  const tokenId = cb.order[cb.turn]?.tokenId;
  const t = tokenId ? s.scenes[s.activeScene]?.tokens[tokenId] : undefined;
  return { charId: t?.charId, stamp: cb.round * 1000 + cb.turn };
}

/** Why the turn or the economy forbids this cost right now (in combat), else undefined. */
export function turnBlock(s: GameState, c: Character, cost: HotbarEntry['cost']): string | undefined {
  if (!s.combat) return;
  if (turnInfo(s).charId !== c.id) return msg('err.notYourTurn');
  const e: Economy | undefined = s.combat.economy[c.id];
  if (!e) return;
  if (cost === 'action' && !e.action) return msg('err.actionUsed');
  if (cost === 'bonus' && !e.bonus) return msg('err.bonusUsed');
  if (cost === 'reaction' && !e.reaction) return msg('err.reactionUsed');
}

// An entry's text / why-disabled: English for the AI and tests, the message for the client.
const text = (m: string) => ({ text: english(m), textMsg: m });
const block = (m: string) => ({ disabled: english(m), disabledMsg: m });

function spellEntry(c: Character, key: string, sp: SpellDef): HotbarEntry {
  const st = statsOf(c);
  const dmg = sp.dmg ? scaleDice(sp.dmg, sp.lvl === 0 ? cantripScale(st.level) : 1) + (sp.mod && st.castMod ? `+${st.castMod}` : '') : undefined;
  const e: HotbarEntry = { id: `spell:${key}`, name: title(key), kind: 'spell', cost: sp.bonus ? 'bonus' : 'action', target: 'none', slot: sp.lvl, text: sp.text };
  if (sp.range) e.rangeFt = sp.range;
  if (sp.count) e.count = sp.count;
  if (sp.save) e.save = { ability: sp.save, dc: st.spellDc };
  if (dmg && sp.type) e.damage = `${dmg}${sp.type ? ' ' + sp.type : ''}`;
  switch (sp.kind) {
    case 'atk':
      Object.assign(e, { target: 'token', hit: st.spellAtk });
      break;
    case 'save':
    case 'auto':
      e.target = 'token';
      break;
    case 'mark':
      e.target = sp.self ? 'self' : 'token';
      break;
    case 'heal':
      Object.assign(e, { target: 'token', ally: true, ...text(msg('hb.heal.text', { dice: `${dmg}+${st.castMod + (st.life ? 2 + sp.lvl : 0)}` })) });
      break;
    case 'buff':
      Object.assign(e, { target: 'token', ally: true });
      break;
    case 'area':
      e.area = { shape: sp.shape!, sizeFt: sp.size! };
      e.target = sp.origin === 'self' && sp.shape === 'circle' ? 'self' : 'area';
      break;
    case 'move':
      e.target = 'area'; // a square to land on (no template)
      break;
  }
  return e;
}

/** Every entry with only its resource limits checked (slots, uses); the turn and economy come on top. */
export function buildEntries(c: Character): HotbarEntry[] {
  const st = statsOf(c);
  const out: HotbarEntry[] = weaponsOf(c).map((w, i) => {
    const wi = weaponInfo(w);
    const { expr, type } = splitDmg(w.damage);
    // a melee weapon stays melee (reach); throwing it is the Throw action
    return {
      id: `w:${i}`, name: w.name, kind: 'weapon', cost: 'action', target: 'token', hit: w.bonus,
      rangeFt: wi.range && !wi.reach ? wi.range[1] : wi.reach, damage: `${expr}${type ? ' ' + type : ''}`,
      ...text(wi.range && !wi.reach ? msg('hb.ranged', { near: wi.range[0], far: wi.range[1] }) : msg('hb.melee', { reach: wi.reach })),
    };
  });
  const spells = [...new Set(c.sheet.spells.map(spellKey))].filter(k => SPELLS[k]).sort((a, b) => SPELLS[a].lvl - SPELLS[b].lvl || a.localeCompare(b));
  for (const k of spells) {
    const e = spellEntry(c, k, SPELLS[k]);
    if (SPELLS[k].lvl && !slotFor(c, SPELLS[k].lvl)) Object.assign(e, block(msg('err.noSlot')));
    out.push(e);
  }
  for (const a of COMMON) out.push({ id: `act:${a.id}`, name: a.name, nameMsg: msg(`hb.${a.id}`), kind: 'action', cost: a.id === 'talk' ? 'free' : 'action', target: a.target, ally: a.ally, ...text(msg(`hb.${a.id}.text`)), ...(a.id === 'help' || a.id === 'shove' ? { rangeFt: 5 } : a.id === 'talk' ? { rangeFt: 60 } : {}) });
  const throws = throwablesOf(c);
  out.push({ id: 'act:throw', name: 'Throw', nameMsg: msg('hb.throw'), kind: 'action', cost: 'action', target: 'token', rangeFt: Math.max(...throws.map(o => o.longFt)), options: throws, ...text(msg('hb.throw.text')) });
  for (const f of featuresOf(c)) {
    const e: HotbarEntry = { id: `feat:${f.id}`, name: f.name, nameMsg: msg(`hb.${f.id}`), kind: 'feature', cost: f.cost, target: f.target, ally: f.ally, ...text(f.text(st.level)) };
    if (f.target === 'token') e.rangeFt = 5;
    if (f.max) {
      e.uses = { left: usesLeft(c, f), max: f.max(st.level, c) };
      if (!e.uses.left) Object.assign(e, block(msg('err.noneLeft')));
    }
    if (f.passive) Object.assign(e, block(msg('err.passive')));
    out.push(e);
  }
  return out;
}

export function hotbarOf(s: GameState, charId: Id): Hotbar {
  const c = s.characters[charId];
  if (!c) return { char: charId, entries: [], slots: [], myTurn: false };
  const max = statsOf(c).slotsMax;
  const slots = max.map((m, i) => ({ level: i + 1, max: m, left: Math.max(0, m - used(c, `slot${i + 1}`)) })).filter(x => x.max);
  const economy = s.combat?.economy[charId];
  const myTurn = !s.combat || turnInfo(s).charId === charId;
  const base = { char: charId, slots, myTurn, ...(economy ? { economy } : {}) };
  if (c.conditions.includes('dead')) return { ...base, entries: [] };
  if (c.conditions.includes('down')) return { ...base, entries: [], down: c.deathSaves || { ok: 0, fail: 0 } };
  const entries = buildEntries(c).map(e => {
    const why = turnBlock(s, c, e.cost);
    return why && !e.disabled ? { ...e, ...block(why) } : e;
  });
  return { ...base, entries };
}
