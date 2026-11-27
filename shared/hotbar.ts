// The action bar of a character, computed from the sheet and the game state. Pure: the client renders
// it, the engine (server/rules) resolves `use` through the same entries, so both agree on what exists.
import { english, msg } from './i18n/index.ts';
import type { Hotbar, HotbarEntry, Throwable } from './rules-api.ts';
import type { Attack, Character, Economy, GameState, Id, Player, ReadyAction } from './types.ts';
import { SPELLS, castsAs, dayKey, innateOf, innateSpells, mod, rangeOf, ridersOf, spellCount, spellDice, spellKey, splitDmg, statsOf, title, upcasts, weaponInfo, type SpellDef } from './spells.ts';

import { CLASSES, FEATURES, alwaysPrepared, type Feature } from './classes/index.ts';
import { ITEMS, defOf, parseLine, type ItemDef } from './items.ts';
import { activeItems, chargesLeft, scrollDc, scrollSpell } from './magic.ts';
import { POWERS, armKey, perKey, type Power } from './magic/powers.ts';
import type { ClassId, PickOption } from './classes/types.ts';
import { featActionsOf } from './feats.ts';
import { BREATH, DRAGON_TYPES, ancestryOf, breathDice, hasRaceTrait } from './races.ts';
import { doorsNear } from './doors.ts';
import { SURFACE_SPELLS } from './surfaces.ts';
import { BEASTS, crText } from './classes/druid.ts';
import { summonable } from './summons.ts';
import { familiarSummon } from './classes/warlock.ts';
import { armored } from './classes/monk.ts';
import { boxFeet, nearFt } from './grid.ts';
import { abilityEntries } from './monster-actions.ts';
import { ammoKind, ammoLines, componentFor, countsAmmo, loadingOf, versatile } from './gear.ts';

// Class features live in shared/classes (one file per class); names and texts are translated: the name key
// is `hb.<id>`, the texts are keys in the class's dictionaries.
export { FEATURES, type Feature };

// name key `hb.<id>`, text key `hb.<id>.text`
export const COMMON: { id: string; name: string; target: HotbarEntry['target']; ally?: boolean }[] = [
  { id: 'dash', name: 'Dash', target: 'self' },
  { id: 'dodge', name: 'Dodge', target: 'self' },
  { id: 'disengage', name: 'Disengage', target: 'self' },
  { id: 'hide', name: 'Hide', target: 'self' },
  { id: 'help', name: 'Help', target: 'token', ally: true },
  { id: 'shove', name: 'Shove', target: 'token' },
  { id: 'grapple', name: 'Grapple', target: 'token' }, // one attack of the Attack action (server/rules/bactions.ts)
  { id: 'ready', name: 'Ready', target: 'self' }, // the bar opens a "what and when?" form; it sends the `ready` action
  { id: 'talk', name: 'Talk', target: 'token' }, // a free action: address one creature (the AI DM answers)
];

/** Ready (server/rules/bactions.ts): the triggers, and what can be readied (a weapon attack, a spell cast with an
 *  action, or one of the common actions). The bar's Ready form offers the same. */
export const READY_TRIGGERS: ReadyAction['trigger'][] = ['reach', 'range', 'attacks', 'acts', 'other'];
const READY_ACTS = ['act:dash', 'act:disengage', 'act:dodge', 'act:hide', 'act:help', 'act:grapple', 'act:shove', 'act:throw'];
export const readiable = (e: HotbarEntry) =>
  e.kind === 'weapon' || (e.id.startsWith('spell:') && SPELLS[entrySpell(e.id)]?.time === 'action') || READY_ACTS.includes(e.id);

/** Weapons from the sheet (spells listed as attacks are left out), plus an unarmed strike. */
export function weaponsOf(c: Character): Attack[] {
  const list = c.sheet.attacks.filter(a => !SPELLS[spellKey(a.name)]).map(a => versatile(c, a)); // a versatile weapon in both hands: its bigger die
  if (!list.some(a => /unarmed/i.test(a.name))) {
    const st = statsOf(c), s = c.sheet.abilities;
    const die = (!armored(c) && st.classes.map(e => CLASSES[e.id].unarmedDie?.(e.level)).find(Boolean)) || ''; // Martial Arts (no armor or shield), at the monk level
    const monk = !!die;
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
    if (wi.thrown && wi.range && wi.reach) out.push({ id: `w:${i}`, name: w.name, rangeFt: wi.range[0], longFt: wi.range[1], hit: w.bonus, dmg: w.oneHand ?? w.damage, fx: /spear|javelin|trident/i.test(w.name) ? 'spear' : 'dagger' });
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

// Features found by name on a sheet: only names no other class shares ("Fighting Style" is three features).
const BY_NAME = FEATURES.filter(f => FEATURES.filter(g => g.name === f.name).length === 1).map(f => ({ f, re: new RegExp(`^${f.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`) }));

/** The class features a creature has: its class's (and subclass's) up to its level, plus any feature named
 *  on its sheet ("Sneak Attack 1d6" on a monster, "Rage" on anyone) or granted by a feat (`granted`: Martial Adept). */
export const featuresOf = (c: Character): Feature[] => {
  const st = statsOf(c);
  const named = c.sheet.features.map(f => f.toLowerCase());
  const byName = new Set(BY_NAME.filter(x => named.some(n => x.re.test(n))).map(x => x.f));
  const feats = !!c.sheet.feats?.length;
  const own = (f: Feature) => st.classes.some(e => e.id === f.cls && e.level >= f.level && (!f.sub || f.sub === e.subclass)); // each class at its own level (multiclassing)
  return FEATURES.filter(f => (own(f) && (!f.when || f.when(c))) || byName.has(f) || (feats && !!f.granted?.(c)));
};

/** Does the creature have this feature (class, level, subclass or named on the sheet)? */
export const hasFeature = (c: Character, id: string) => featuresOf(c).some(f => f.id === id);

/** The level a class's features work at for this creature: its level in that class (multiclassing), else its level
 *  (a feature named on an NPC sheet or brought by a feat). The class modules read their level with this. */
export const clsLevel = (c: Character, cls: ClassId) => {
  const st = statsOf(c);
  return st.classes.find(e => e.id === cls)?.level || st.level;
};

/** The creature's level in a class, 0 when it doesn't have it (NPCs: read from the cls text). */
export const levelOf = (c: Character, cls: ClassId) => statsOf(c).classes.find(e => e.id === cls)?.level || 0;

export const used = (c: Character, key: string) => c.resources?.[key] || 0;
export const usesLeft = (c: Character, f: Feature) => (f.max ? Math.max(0, f.max(clsLevel(c, f.cls), c) - used(c, f.id)) : Infinity);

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

/* Who plays a PC. A player has one PC of their own (Character.player / Player.charId); during a fight the DM
   may hand them more (Combat.extra, "battle extras"), which go back when the fight ends. */

/** The player who plays this character right now: a battle extra's player first, else its own player. */
export const holderOf = (s: GameState, c: Character | undefined): Id | undefined =>
  c ? s.combat?.extra?.[c.id] ?? (c.owner && c.owner !== c.id ? holderOf(s, s.characters[c.owner]) : c.player) : undefined; // a summon or dominated creature: its master's player

/** Is this a PC an online player plays right now (so they get its prompts; else the AI DM plays it)? */
export function humanPlays(s: GameState, c: Character | undefined): boolean {
  const p = holderOf(s, c);
  return !!c && c.kind === 'pc' && !!p && !!s.players[p]?.online;
}

/** The creature whose turn it is, when an online player plays it (the DM ending that turn tells them so). */
export function playerTurn(s: GameState): Character | undefined {
  const c = s.characters[turnInfo(s).charId ?? ''], p = holderOf(s, c);
  return c && p && s.players[p]?.online ? c : undefined;
}

/** playerTurn, while that player hasn't done anything yet (nothing spent, not moved): the DM's Next turn asks once. */
export function idlePlayerTurn(s: GameState): Character | undefined {
  const c = playerTurn(s), e = c && s.combat?.economy[c.id];
  return c && e && e.action && e.bonus && !e.moved && !e.spells?.length ? c : undefined;
}

/** The player the AI must not act for: a battle extra's player while online (offline, the extra falls back
 *  to the AI), else the PC's own player: in a fight only while online (an offline player's PC is run by the AI
 *  so a fight never stalls), out of a fight online or not. */
export function humanHolder(s: GameState, c: Character): Player | undefined {
  const x = s.combat?.extra?.[c.id];
  if (x) return s.players[x]?.online ? s.players[x] : undefined;
  if (c.owner) {
    const p = holderOf(s, c); // a summon or dominated creature: its master's player while online, else the AI
    return p && s.players[p]?.online ? s.players[p] : undefined;
  }
  const p = c.player ? s.players[c.player] : undefined;
  return p && (p.online || !s.combat) ? p : undefined;
}

/** The characters a player plays: their own PC first, then their battle extras. */
export function heldBy(s: GameState, pid: Id | undefined): Character[] {
  if (!pid) return [];
  const own = s.players[pid]?.charId;
  return Object.values(s.characters)
    .filter(c => holderOf(s, c) === pid)
    .sort((a, b) => Number(b.id === own) - Number(a.id === own));
}

/** The character a player acts as by default: the one whose turn it is if they play it, else their own PC. */
export function actingChar(s: GameState, pid: Id | undefined): Character | undefined {
  const held = heldBy(s, pid);
  const turn = turnInfo(s).charId;
  const own = pid ? s.players[pid]?.charId : undefined;
  return held.find(c => c.id === turn) || held[0] || (own ? s.characters[own] : undefined);
}

/** Why the turn or the economy forbids this cost right now (in combat), else undefined. `weapon`: a weapon
 *  attack, which may still go when the Attack action has attacks left (Extra Attack, Economy.attacks). */
export function turnBlock(s: GameState, c: Character, cost: HotbarEntry['cost'], weapon = false, haste = false): string | undefined {
  if (!s.combat) return;
  if (cost !== 'reaction' && turnInfo(s).charId !== c.id) return msg('err.notYourTurn'); // reactions come on any turn
  if (cost !== 'reaction' && s.combat.order[s.combat.turn]?.waiting) return msg('err.rollInitFirst'); // its place came up before its player rolled
  const e: Economy | undefined = s.combat.economy[c.id];
  if (!e) return;
  if (cost === 'action' && !e.action && !(weapon && e.attacks) && !(haste && e.hasteAction)) return msg('err.actionUsed');
  if (cost === 'bonus' && !e.bonus) return msg('err.bonusUsed');
  // two-weapon fighting (PHB): the off-hand weapon (a weapon on the bonus action) after an attack with the Attack action
  if (cost === 'bonus' && weapon && e.attacks === undefined) return msg('err.offHandFirst');
  if (cost === 'reaction' && !e.reaction) return msg('err.reactionUsed');
}

/** How a spell cast counts for the PHB bonus-action spell rule: 'B' a bonus-action spell, 'A' a leveled spell with
 *  the action, 'A0' an action cantrip; undefined = not a new cast (reactions, Spiritual Weapon's repeat, moving Hex). */
export function castTag(c: Character, key: string, cost: HotbarEntry['cost'], s?: GameState): 'A' | 'A0' | 'B' | undefined {
  const sp = SPELLS[key];
  if (!sp || (cost !== 'action' && cost !== 'bonus')) return;
  const active = c.effects?.some(e => e.spell === key);
  if (sp.again && active) return;
  if (sp.kind === 'mark' && !sp.self && active && markFree(s, c, key)) return;
  return cost === 'bonus' ? 'B' : sp.lvl ? 'A' : 'A0';
}

/** The bonus-action spell rule (PHB): a turn with a bonus-action spell allows no other spell but a cantrip with the
 *  action, so a leveled action spell and a bonus-action spell exclude each other. */
export function spellBlock(s: GameState, c: Character, key: string, cost: HotbarEntry['cost']): string | undefined {
  const done = s.combat?.economy[c.id]?.spells;
  if (!done?.length) return;
  const tag = castTag(c, key, cost, s);
  if ((tag === 'B' && done.includes('A')) || (tag === 'A' && done.includes('B'))) return msg('err.bonusSpellRule');
}
/** The spell holding this creature that it may escape with its action (Web, Entangle, Black Tentacles). */
export function holdingSpell(s: GameState, c: Character) {
  for (const x of Object.values(s.characters)) {
    for (const e of x.effects || []) if (e.targets.includes(c.id) && SPELLS[e.spell]?.escape && e.conds?.some(k => c.conditions.includes(k))) return { x, e };
  }
}

/** The spell key of a bar entry ('spell:<key>' or an item's 'item:<item>|<key>'). */
export const entrySpell = (id: string) => (id.startsWith('spell:') ? id.slice(6) : id.startsWith('item:') && id.includes('|') ? id.slice(id.indexOf('|') + 1) : '');

// An entry's text / why-disabled: English for the AI and tests, the message for the client.
const text = (m: string) => ({ text: english(m), textMsg: m });
const block = (m: string) => ({ disabled: english(m), disabledMsg: m });

/** Is the creature this caster marked (Hex, Hunter's Mark) down or gone, so the mark may move for free? */
function markFree(s: GameState | undefined, c: Character, key: string) {
  const m = c.conditions.find(x => x.startsWith(`mark:${key}:`));
  if (!s || !m) return false;
  const t = s.scenes[s.activeScene]?.tokens[m.split(':')[2]];
  const tc = t?.charId ? s.characters[t.charId] : undefined;
  return !tc || tc.conditions.includes('dead') || tc.conditions.includes('down') || tc.sheet.hp.cur <= 0;
}

function spellEntry(c: Character, key: string, sp: SpellDef, s?: GameState): HotbarEntry {
  const st = statsOf(c);
  const active = c.effects?.some(e => e.spell === key);
  const again = !!(sp.again && active); // Spiritual Weapon & co.: repeat without a slot while it lasts
  const move = sp.kind === 'mark' && !sp.self && active && markFree(s, c, key);
  const dice = spellDice(sp, sp.lvl, st.castLevel);
  const dmg = dice ? dice + (sp.mod && st.castMod ? `+${st.castMod}` : '') : undefined;
  const cost: HotbarEntry['cost'] = again ? sp.again! : move || sp.time === 'bonus' ? 'bonus' : sp.time === 'reaction' ? 'reaction' : 'action';
  const named = { _sp: `sp.${key}` };
  const e: HotbarEntry = {
    id: `spell:${key}`, name: title(key), nameMsg: msg(`sp.${key}`), kind: 'spell', cost, target: 'none', slot: again || move ? 0 : sp.lvl,
    ...text(again ? msg(sp.keep ? 'hb.keep' : 'hb.again', named) : move ? msg('hb.moveMark', named) : msg(`sp.${key}.text`)),
  };
  if (sp.range) e.rangeFt = rangeOf(c, key);
  const n = spellCount(sp, sp.lvl, st.castLevel);
  if (n > 1) e.count = n;
  if (sp.save) e.save = { ability: sp.save, dc: st.spellDc };
  if (dmg && sp.type) e.damage = `${dmg} ${sp.type}`;
  if (sp.conc) e.conc = true;
  if (sp.ritual) e.ritual = true;
  if (upcasts(sp) && !again && !move) {
    const max = st.slotsMax;
    const levels = max.map((m, i) => i + 1).filter(l => l >= sp.lvl && used(c, `slot${l}`) < max[l - 1]);
    if (levels.length > 1) e.upcast = levels;
  }
  if (sp.picks && !again && !move) e.picks = sp.picks.map(id => ({ id, name: english(msg(`pick.${id}`)), nameMsg: msg(`pick.${id}`) })); // which type / form / condition
  if (sp.control === 'polymorph') e.picks = BEASTS.map(b => ({ id: b.id, name: b.name, nameMsg: msg(`beast.${b.id}`), hint: `CR ${crText(b.cr)}` })); // the beast (the target's CR or level caps it)
  const tok = s && Object.values(s.scenes[s.activeScene]?.tokens || {}).find(t => t.charId === c.id);
  if (sp.passenger && s && tok) {
    // Dimension Door: alone, or with a willing creature within 5 ft
    const near = Object.values(s.scenes[s.activeScene].tokens).filter(t => t.charId && t.charId !== c.id && s.characters[t.charId] && s.characters[t.charId].side === c.side && boxFeet(t, tok, s.scenes[s.activeScene].grid.feet || 5) <= nearFt(s.scenes[s.activeScene].grid));
    if (near.length) e.picks = [{ id: 'alone', name: english(msg('pick.alone')), nameMsg: msg('pick.alone') }, ...near.map(t => ({ id: t.charId!, name: s.characters[t.charId!].sheet.name }))];
  }
  const setup = sp.noFirst && !again; // Flame Blade, Aura of Vitality: the cast only sets it up
  switch (sp.kind) {
    case 'atk':
      Object.assign(e, setup ? { target: 'self' } : { target: 'token', hit: st.spellAtk });
      if (sp.blade) {
        // Booming Blade, Green-Flame Blade: the attack is the caster's melee weapon's
        const w = weaponsOf(c).find(x => weaponInfo(x).reach > 0 && !/unarmed/i.test(x.name));
        if (w) Object.assign(e, { hit: w.bonus, damage: w.damage });
        else Object.assign(e, block(msg('err.noMeleeWeapon')));
      }
      break;
    case 'save':
    case 'auto':
      e.target = 'token';
      break;
    case 'mark':
      e.target = sp.self ? 'self' : 'token';
      break;
    case 'heal': {
      const bonus = sp.noMod ? 0 : st.castMod + (st.life ? 2 + sp.lvl : 0);
      if (dmg) e.damage = `${dmg}${bonus ? (bonus > 0 ? '+' : '') + bonus : ''} healing`;
      Object.assign(e, setup ? { target: 'self' } : { target: 'token', ally: true });
      break;
    }
    case 'buff':
      Object.assign(e, sp.range === 0 || sp.aura ? { target: 'self' } : { target: 'token', ally: true });
      break;
    case 'area':
      e.area = { shape: sp.shape!, sizeFt: sp.size!, ...(sp.width ? { widthFt: sp.width } : {}) };
      e.target = sp.origin === 'self' && sp.shape === 'circle' ? 'self' : 'area';
      break;
    case 'move':
      e.target = 'area'; // a square to land on (no template)
      break;
    case 'util':
      if (sp.special === 'dispel' || (sp.quiver && again)) e.target = 'token';
      if (sp.control === 'summon') {
        // which creature (the strongest allowed at the spell's own level first), then where they appear
        e.target = 'area';
        const sm = familiarSummon(c, sp.summon!); // Pact of the Chain: the special familiars too
        e.picks = summonable(sm.from).filter(x => x.cr <= sm.cr).map(x => ({ id: x.id, name: x.name, hint: `CR ${crText(x.cr)}` }));
      }
      if (sp.quiver && again) e.rangeFt = 600;
      // surfaces on (optional rule): Create or Destroy Water is aimed, it pours water there (shared/surfaces.ts)
      if (s?.settings.surfaces && SURFACE_SPELLS[key]?.area) {
        const ar = SURFACE_SPELLS[key].area!;
        e.target = 'area';
        e.area = { shape: ar.shape, sizeFt: ar.size };
      }
      break;
  }
  return e;
}

/** Every entry with only its resource limits checked (slots, uses); the turn and economy come on top. */
export function buildEntries(c: Character, s?: GameState): HotbarEntry[] {
  const st = statsOf(c);
  const out: HotbarEntry[] = weaponsOf(c).map((w, i): HotbarEntry => {
    const wi = weaponInfo(w);
    const { expr, type } = splitDmg(w.damage);
    // a melee weapon stays melee (reach); throwing it is the Throw action
    const e: HotbarEntry = {
      id: `w:${i}`, name: w.name, ...(w.icon ? { icon: w.icon } : {}), kind: 'weapon', cost: w.hand === 'off' ? 'bonus' : 'action', target: 'token', hit: w.bonus, // off hand: two-weapon fighting
      rangeFt: wi.range && !wi.reach ? wi.range[1] : wi.reach,
      damage: [{ expr, type }, ...ridersOf(w.damage)].map(d => `${d.expr}${d.type ? ' ' + d.type : ''}`).join(' + '),
      ...text(wi.range && !wi.reach ? msg('hb.ranged', { near: wi.range[0], far: wi.range[1] }) : msg(w.oneHand ? 'hb.meleeTwoHands' : 'hb.melee', { reach: wi.reach })),
    };
    // ammunition (shared/gear.ts): the count on the slot, a pick when there are several kinds, blocked without any
    if (countsAmmo(c, w)) {
      const lines = ammoLines(c.sheet, w), n = lines.reduce((t, x) => t + x.n, 0);
      e.uses = { left: n, max: n };
      if (lines.length > 1) e.picks = lines.map(x => ({ id: x.name, name: x.name, hint: String(x.n) }));
      if (!n) Object.assign(e, block(msg('err.noAmmo', { what: w.name, _ammo: `item.${ammoKind(w)}` })));
    }
    return e;
  }).filter((e, i, all) => all.findIndex(x => x.name === e.name && x.cost === e.cost && x.hit === e.hit && x.damage === e.damage && x.rangeFt === e.rangeFt) === i); // the same attack twice on a sheet (an item given twice): one button, ids stay w:<index>
  const spells = [...new Set([...c.sheet.spells, ...alwaysPrepared(c.sheet)].map(spellKey).concat(innateSpells(c.sheet)))].filter(k => SPELLS[k]).sort((a, b) => SPELLS[a].lvl - SPELLS[b].lvl || a.localeCompare(b));
  // prepared casters with a prepared list (Sheet.prepared): unprepared leveled spells stay off the bar, but a
  // spellbook caster (known + prepared: the wizard) keeps its book's rituals, to cast as rituals only
  // multiclassed: Sheet.prepared is the spellbook class's (the wizard's); spells another class casts need no book
  const multi = st.classes.length > 1;
  const cs = multi ? st.classes.map(e => CLASSES[e.id].spellcasting).find(x => x?.known && x.prepared) : st.cls ? CLASSES[st.cls].spellcasting : undefined;
  const prepared = cs?.prepared ? c.sheet.prepared?.map(spellKey) : undefined;
  const always = alwaysPrepared(c.sheet).map(spellKey);
  const others = multi ? st.classes.filter(e => CLASSES[e.id].spellcasting !== cs) : [];
  for (const k of spells) {
    const sp = SPELLS[k];
    const unprepared = !!prepared && sp.lvl > 0 && !prepared.includes(k) && !always.includes(k) && innateOf(c.sheet, k) === undefined && !others.some(e => castsAs(e, k)); // feat spells need no preparing
    if (unprepared && !(sp.ritual && cs?.known && cs.ritual)) continue;
    const e = spellEntry(c, k, sp, s);
    // a spell that takes a minute or more (Augury, Find Familiar, Mending) can't be cast in a fight (rules/spells.ts castSpell);
    // a repeat of one already running (Spiritual Weapon) or moving a mark is not a new cast
    const repeat = (sp.again || sp.kind === 'mark') && c.effects?.some(x => x.spell === k);
    if (s?.combat && !repeat && !['action', 'bonus', 'reaction'].includes(sp.time)) Object.assign(e, block(msg('err.castTimeFight')));
    const per = innateOf(c.sheet, k);
    if (per !== undefined) {
      // a creature's innate spell: no slot, N per day (or at will)
      Object.assign(e, { slot: 0, innate: true, upcast: undefined });
      if (per > 0) {
        e.uses = { left: Math.max(0, per - used(c, dayKey(k))), max: per };
        if (!e.uses.left) Object.assign(e, block(msg('err.noneLeft')));
      }
      out.push(e);
      continue;
    }
    // no slot: blocked, unless it repeats for free, or it's a ritual out of a fight
    if (e.slot && !slotFor(c, sp.lvl) && !(sp.ritual && s && !s.combat)) Object.assign(e, block(msg('err.noSlot')));
    if (unprepared && !e.disabled) Object.assign(e, block(msg('err.notPrepared')));
    // a costly material component (Revivify's diamond): a PC needs it in the bag (shared/gear.ts)
    const comp = c.kind === 'pc' && !repeat ? componentFor(c.sheet, k) : undefined;
    if (comp && comp.line < 0 && !e.disabled) Object.assign(e, block(msg('err.noComponent', { _item: `item.${comp.item.key}` })));
    out.push(e);
  }
  out.push(...abilityEntries(c, s)); // a stat block's breath weapons, legendary and lair actions (shared/monster-actions.ts)
  for (const a of COMMON) out.push({ id: `act:${a.id}`, name: a.name, nameMsg: msg(`hb.${a.id}`), kind: 'action', cost: a.id === 'talk' ? 'free' : a.id === 'shove' ? 'bonus' : 'action', target: a.target, ally: a.ally, ...text(msg(`hb.${a.id}.text`)), ...(a.id === 'shove' || a.id === 'grapple' ? { rangeFt: 5 } : a.id === 'talk' ? { rangeFt: 60 } : {}) });
  const sc0 = s?.scenes[s.activeScene], me0 = sc0 && Object.values(sc0.tokens).find(t => t.charId === c.id);
  // Help: with an attack against which foe within 5 ft (they're distracted), or with an ability check
  const help = out.find(e => e.id === 'act:help');
  if (help && s && sc0 && me0) {
    const foes = Object.values(sc0.tokens).flatMap(t => {
      const x = t.charId ? s.characters[t.charId] : undefined;
      const foe = x && x.side !== c.side && x.side !== 'neutral' && c.side !== 'neutral' && !x.conditions.includes('dead') && !x.conditions.includes('down') && x.sheet.hp.cur > 0;
      return foe && !t.hidden && boxFeet(t, me0, sc0.grid.feet || 5) <= nearFt(sc0.grid) ? [{ id: t.id, name: x.sheet.name }] : [];
    });
    help.picks = [...foes.map(f => ({ ...f, nameMsg: msg('pick.helpVs', { name: f.name }) })), { id: 'check', name: english(msg('pick.helpCheck')), nameMsg: msg('pick.helpCheck') }];
  }
  // grappled by a creature: Escape (an action); grappling one: Let go (free)
  if (c.conditions.includes('grappled') && c.grappledBy) out.push({ id: 'act:escape-grapple', name: 'Escape grapple', nameMsg: msg('hb.escapeGrapple'), kind: 'action', cost: 'action', target: 'self', ...text(msg('hb.escapeGrapple.text')) });
  if (c.conditions.includes('grappling')) out.push({ id: 'act:release', name: 'Let go', nameMsg: msg('hb.release'), kind: 'action', cost: 'free', target: 'self', ...text(msg('hb.release.text')) });
  // knocked prone: Stand up costs half the speed (a free entry; server/rules/core.ts standUp checks the movement left)
  if (c.conditions.includes('prone')) out.push({ id: 'act:stand', name: 'Stand up', nameMsg: msg('hb.stand'), kind: 'action', cost: 'free', target: 'self', ...text(msg('hb.stand.text')) });
  // concentrating: drop it any time, for free (PHB: no action needed)
  const conc = c.effects?.find(e => e.conc);
  if (conc) out.push({ id: 'act:drop-conc', name: 'Stop concentrating', nameMsg: msg('hb.dropConc'), kind: 'action', cost: 'free', target: 'self', ...text(msg('hb.dropConc.text', { _sp: conc.spell.startsWith('item:') ? `item.${conc.spell.slice(5)}` : `sp.${conc.spell}` })) });
  // a familiar (Find Familiar, Pact of the Chain): send it away any time, for free (as in BG3)
  if (c.effects?.some(e => SPELLS[e.spell]?.summon?.from === 'familiar' && e.summoned?.length)) out.push({ id: 'act:dismiss-familiar', name: 'Dismiss familiar', nameMsg: msg('hb.dismissFamiliar'), kind: 'action', cost: 'free', target: 'self', ...text(msg('hb.dismissFamiliar.text')) });
  if (c.effects?.some(e => e.spell === 'expeditious retreat')) out.push({ id: 'act:dash-bonus', name: 'Dash', nameMsg: msg('hb.dashBonus'), kind: 'action', cost: 'bonus', target: 'self', ...text(msg('hb.dashBonus.text')) });
  // Jump: a long leap to a square (three times the Strength score in feet)
  if (c.conditions.includes('jumping')) out.push({ id: 'act:jump', name: 'Jump', nameMsg: msg('hb.jump'), kind: 'action', cost: 'free', target: 'area', rangeFt: c.sheet.abilities.str * 3, ...text(msg('hb.jump.text')) });
  const held = s && holdingSpell(s, c);
  if (held) {
    // Web: Escape; Phantasmal Force: Investigate (see through it); Otto's Irresistible Dance: a WIS save; Caustic Brew: scrape it off
    const how = SPELLS[held.e.spell].escape, k = how === 'int' ? 'hb.seeThrough' : how === 'wis' ? 'hb.danceSave' : how === 'scrape' ? 'hb.scrape' : 'hb.escape';
    out.push({ id: 'act:escape', name: english(msg(k)), nameMsg: msg(k), kind: 'action', cost: 'action', target: 'self', ...text(msg(`${k}.text`)) });
  }
  // a door within 5 ft: open or close the nearest one (a free object interaction, server/rules/doors.ts)
  const sc = s?.scenes[s.activeScene], tok = sc && Object.values(sc.tokens).find(t => t.charId === c.id);
  const door = tok && sc.doors?.length ? doorsNear(sc, tok)[0] : undefined;
  if (door) out.push({ id: 'act:door', name: door.open ? 'Close door' : 'Open door', nameMsg: msg(door.open ? 'hb.doorClose' : 'hb.doorOpen'), kind: 'action', cost: 'free', target: 'self', ...text(msg('hb.door.text')) });
  const throws = throwablesOf(c);
  out.push(...itemEntries(c, s));
  // give a potion to a creature next to you (an unconscious ally too): an action (server/rules/items.ts feedPotion)
  const potions = [...new Map(c.sheet.inventory.map(l => defOf(l)).filter((d): d is ItemDef => !!d && !!(d.heal || d.potion)).map(d => [d.key, d])).values()];
  if (potions.length) out.push({ id: 'act:feed', name: 'Give potion', nameMsg: msg('hb.feed'), kind: 'action', cost: 'action', target: 'token', ally: true, rangeFt: 5, ...text(msg('hb.feed.text')),
    ...(potions.length > 1 ? { picks: potions.map(d => ({ id: d.key, name: d.name, nameMsg: msg(`item.${d.key}`) })) } : {}) });
  out.push({ id: 'act:throw', name: 'Throw', nameMsg: msg('hb.throw'), kind: 'action', cost: 'action', target: 'token', rangeFt: Math.max(...throws.map(o => o.longFt)), options: throws, ...text(msg('hb.throw.text')) });
  for (const f of [...featuresOf(c), ...(featActionsOf(c) as unknown as Feature[])]) { // feats' entries too (shared/feats.ts FEAT_ACTIONS)
    if (!f.cost) continue; // sheet-only feature
    const e: HotbarEntry = { id: `feat:${f.id}`, name: f.name, nameMsg: msg(`hb.${f.id}`), kind: 'feature', cost: f.cost, target: f.target || 'self', ally: f.ally, ...(f.text ? text(f.text(clsLevel(c, f.cls))) : {}) };
    if (f.target === 'token') e.rangeFt = f.rangeFt ?? 5;
    if (f.max) {
      const left = usesLeft(c, f);
      e.uses = f.pool ? f.pool(clsLevel(c, f.cls), c) : { left, max: f.max(clsLevel(c, f.cls), c) }; // ki: the pool (3/5), not 0/0 when it's out
      if (!left) Object.assign(e, block(msg('err.noneLeft')));
    }
    const no = !e.disabled && f.blocked?.(c);
    if (no) Object.assign(e, block(no));
    if (f.passive) Object.assign(e, block(msg('err.passive')));
    if (f.peace && s?.combat && !e.disabled) Object.assign(e, block(msg(f.peace)));
    if (f.picks) e.picks = f.picks(c);
    out.push(e);
  }
  const breath = breathEntry(c);
  if (breath) out.push(breath);
  return out;
}

/** The dragonborn's Breath Weapon (`feat:race-breath`, server/rules/races.ts): its ancestry's area, damage type and
 *  save (DC 8 + CON + proficiency), damage by character level, once per short or long rest. */
export const BREATH_ID = 'race-breath';
export function breathOf(c: Character) {
  const color = hasRaceTrait(c.sheet, 'breath_weapon') ? ancestryOf(c.sheet) : undefined;
  if (!color) return;
  const st = statsOf(c), b = BREATH[color];
  return { ...b, color, type: DRAGON_TYPES[color], dice: breathDice(st.level), dc: 8 + mod(c.sheet.abilities.con) + st.prof };
}
function breathEntry(c: Character): HotbarEntry | undefined {
  const b = breathOf(c);
  if (!b) return;
  const left = used(c, BREATH_ID) ? 0 : 1;
  const e: HotbarEntry = {
    id: `feat:${BREATH_ID}`, name: 'Breath Weapon', nameMsg: msg('hb.race-breath'), kind: 'feature', cost: 'action', target: 'area', rangeFt: b.size,
    area: { shape: b.shape, sizeFt: b.size }, save: { ability: b.save, dc: b.dc }, damage: `${b.dice} ${b.type}`, uses: { left, max: 1 },
    ...text(msg('hb.race-breath.text', { dice: b.dice, _type: `dmg.${b.type}`, _shape: `breath.${b.shape}`, _ab: `ab.${b.save}`, dc: b.dc })),
  };
  if (!left) Object.assign(e, block(msg('err.noneLeft')));
  return e;
}

/** Item entries (server/rules/items.ts resolves them): potions to drink (a bonus action with the BG3 house
 *  rule), an item's own action (Pearl of Power, manuals), and spells from items that work for the creature
 *  (charges, at will, once a day), from spell potions and from scrolls ("Spell scroll: Fireball"). */
export function itemEntries(c: Character, s?: GameState): HotbarEntry[] {
  const out: HotbarEntry[] = [];
  const st = statsOf(c);
  const seen = new Set<string>();
  const lines = c.sheet.inventory.map(l => [parseLine(l).name, defOf(l)] as const).filter((x): x is readonly [string, ItemDef] => !!x[1]);
  const active = new Set(activeItems(c.sheet).map(([, d]) => d.key));
  const spellFrom = (d: ItemDef, key: string, o: { cost?: number; per?: number; level?: number; maxLevel?: number; dc?: number; atk?: number; scroll?: boolean; potion?: boolean }) => {
    const sp = SPELLS[key];
    const id = `item:${d.key}|${key}`;
    if (!sp || seen.has(id)) return;
    seen.add(id);
    const e = spellEntry(c, key, sp, s);
    const lvl = o.level ?? sp.lvl;
    Object.assign(e, { id, name: title(key), nameMsg: msg('hb.itemSpell', { _item: `item.${d.key}`, _sp: `sp.${key}` }), slot: 0, upcast: undefined, innate: true });
    const dice = spellDice(sp, lvl, st.castLevel);
    if (dice && sp.type && sp.kind !== 'heal') e.damage = `${dice} ${sp.type}`;
    if (o.dc !== undefined && e.save) e.save = { ...e.save, dc: o.dc };
    if (o.atk !== undefined && e.hit !== undefined) e.hit = o.atk;
    if (o.potion || o.scroll) e.uses = undefined;
    else if (o.per) {
      e.uses = { left: Math.max(0, o.per - used(c, `iday:${d.key}|${key}`)), max: o.per };
      if (!e.uses.left) Object.assign(e, block(msg('err.noneLeft')));
    } else if (o.cost) {
      const left = chargesLeft(c, d);
      e.uses = { left, max: d.charges?.max || left };
      if (left < o.cost) Object.assign(e, block(msg('err.noCharges', { _item: `item.${d.key}`, n: left })));
      else if (o.maxLevel && o.maxLevel > lvl) e.upcast = Array.from({ length: Math.min(o.maxLevel - lvl, left - o.cost) + 1 }, (_, i) => lvl + i);
    }
    if (s?.combat && !['action', 'bonus', 'reaction'].includes(sp.time)) Object.assign(e, block(msg('err.castTimeFight')));
    out.push(e);
  };
  for (const [nm, d] of lines) {
    if ((d.heal || d.potion) && !seen.has(d.key)) {
      seen.add(d.key);
      const heal = d.heal || d.potion?.heal;
      out.push({ id: `item:${d.key}`, name: d.name, nameMsg: msg(`item.${d.key}`), kind: 'action', cost: s?.settings.potionBonus ? 'bonus' : 'action', target: 'self', ...(heal ? { damage: `${heal} healing` } : {}), ...text(heal ? msg('hb.drink', { heal }) : msg(`item.${d.key}.text`)) });
    }
    if (d.use && !seen.has(d.key) && (!d.attune || c.sheet.attuned?.includes(nm))) {
      seen.add(d.key);
      const e: HotbarEntry = { id: `item:${d.key}`, name: d.name, nameMsg: msg('hb.itemUse', { _item: `item.${d.key}` }), kind: 'action', cost: 'action', target: 'self', ...text(msg(`item.${d.key}.text`)) };
      if (d.use !== 'book') {
        e.uses = { left: used(c, `iday:${d.key}`) ? 0 : 1, max: 1 };
        if (!e.uses.left) Object.assign(e, block(msg('err.noneLeft')));
      }
      out.push(e);
    }
    if (d.type === 'scroll') {
      const k = scrollSpell(nm);
      if (k) spellFrom(d, k, { scroll: true, ...scrollDc(SPELLS[k].lvl) });
    }
    if (POWERS[d.key] && active.has(d.key) && !seen.has(d.key)) {
      seen.add(d.key);
      for (const p of POWERS[d.key].filter(q => !q.out)) out.push(powerEntry(c, d, p));
    }
    if (!d.spells) continue;
    const potion = d.mtype === 'potion';
    if (!potion && !active.has(d.key)) continue;
    for (const is of d.spells) spellFrom(d, is.key, { ...is, cost: is.per || potion ? 0 : (is.cost ?? 1), potion });
  }
  // an item that is a creature now (the Staff of the Python's snake): its call-back, while the item is out of the bag
  for (const e of c.effects || []) {
    const key = e.spell.startsWith('item:') ? e.spell.slice(5) : '', d = ITEMS[key];
    for (const p of (d && e.summoned?.length && POWERS[key]?.filter(q => q.out)) || []) out.push(powerEntry(c, d, p));
  }
  return out;
}

/** A charged item's own power (shared/magic/powers.ts): `item:<key>` or `item:<key>@<mode>`, its charges (or daily
 *  uses) as `uses`; an arm toggle (Staff of Striking) shows how many charges wait for the next hit, a running toggle
 *  (Boots of Speed) offers to stop. */
function powerEntry(c: Character, d: ItemDef, p: Power): HotbarEntry {
  const _item = `item.${d.key}`, armed = used(c, armKey(d.key, p)), _mode = `pw.${p.mode}`;
  const left = p.per ? Math.max(0, p.per - used(c, perKey(d.key, p))) : chargesLeft(c, d);
  const on = p.toggle && c.effects?.some(x => x.spell === `item:${d.key}`);
  const nameMsg = on ? msg('hb.itemStop', { _item })
    : p.arm && p.per ? msg(armed ? 'hb.itemModeArmed' : 'hb.itemMode', { _item, _mode })
    : p.arm && armed ? msg('hb.itemArmed', { _item, n: armed }) : p.arm ? msg('hb.itemArm', { _item }) : p.mode ? msg('hb.itemMode', { _item, _mode }) : msg('hb.itemUse', { _item });
  const e: HotbarEntry = { id: `item:${d.key}${p.mode ? `@${p.mode}` : ''}`, name: english(nameMsg), nameMsg, kind: 'action', cost: p.time || 'action', target: p.target || 'self', ...text(msg(`${_item}.text`)) };
  if (p.per || d.charges) e.uses = { left, max: p.per || d.charges?.max || left };
  if (p.range) e.rangeFt = p.range;
  if (p.area) e.area = { shape: p.area.shape, sizeFt: p.area.size };
  if (p.hit !== undefined) e.hit = p.hit;
  if (p.save) e.save = { ability: p.save.ab, dc: p.save.dc };
  if (p.damage) e.damage = p.damage;
  if (p.picks) e.picks = p.picks.map(k => pickOf(d, p, k));
  const need = armed || on ? 0 : p.arm || p.per ? 1 : p.pickCost ? 1 : (p.cost ?? 1);
  if (left < need) Object.assign(e, block(p.per ? msg('err.noneLeft') : msg('err.noCharges', { _item, n: left })));
  return e;
}

/** One option of a power's "which one?" menu: charges (Ring of the Ram), a face (Cube of Force), a creature... */
function pickOf(d: ItemDef, p: Power, k: string): PickOption {
  const n = Number(k);
  const nameMsg = k === 'off' ? msg('pw.off') : d.key === 'cube-of-force' ? msg(`pw.face${k}`) : n ? msg('pw.charges', { n }) : msg(`pw.pick.${k}`);
  const m = n && p.damage ? /^(\d+)d(\d+) (\w+)$/.exec(p.damage) : null;
  const hint = d.key === 'cube-of-force' && n ? msg('pw.charges', { n }) : m ? `${Number(m[1]) * n}d${m[2]} ${m[3]}` : undefined;
  return { id: k, name: english(nameMsg), nameMsg, ...(hint ? { hint } : {}) };
}

/** A loading weapon (crossbow) already fired with this entry's action, bonus action or reaction this turn. */
export function loadBlock(c: Character, e: HotbarEntry, eco: Economy | undefined): string | undefined {
  if (e.kind !== 'weapon' || !eco?.loaded?.includes(e.cost as 'action')) return;
  const w = weaponsOf(c)[Number(e.id.slice(2))];
  return w && loadingOf(c, w) ? msg('err.loading', { what: w.name }) : undefined;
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
  const entries = buildEntries(c, s).map(e => {
    if (e.id === 'act:drop-conc' || e.id === 'act:dismiss-familiar') return e; // free, any time, also on someone else's turn (rules/combat.ts use)
    const key = e.kind === 'spell' ? entrySpell(e.id) : '';
    const rage = e.id.startsWith('spell:') && c.conditions.includes('raging') ? msg('err.rageNoSpells') : undefined; // no spells while raging (an item's spell still works)
    // Ready: only in a fight, one at a time (server/rules/bactions.ts)
    const ready = e.id === 'act:ready' ? (!s.combat ? msg('err.readyFight') : c.ready ? msg('err.readyAlready', { name: c.sheet.name }) : undefined) : undefined;
    const why = rage || ready || turnBlock(s, c, e.cost, e.kind === 'weapon' || e.id === 'act:grapple', e.kind === 'weapon' || ['act:dash', 'act:disengage', 'act:hide'].includes(e.id)) || (key ? spellBlock(s, c, key, e.cost) : undefined) || loadBlock(c, e, economy);
    return why && !e.disabled ? { ...e, ...block(why) } : e;
  });
  return { ...base, entries };
}
