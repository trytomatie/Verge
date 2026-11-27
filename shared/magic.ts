// Magic item rules shared by server and client: attunement, which items work, their passive effects
// (Fx, shared/magic/data.ts) and the sheet numbers they change.
//
// An item works when it is worn or held (items that fit no slot: carried in the bag) and, if it needs
// attunement, the creature is attuned to it (Sheet.attuned, at most 3). Effects the engine reads live
// (resistances, save / check bonuses, advantage, spell DC) are asked for with itemFx(c). Effects that
// change the sheet's own numbers (AC, speed, ability scores and what follows from them, max HP) are put
// on by syncItems(c), which the server runs after every action: it keeps what it applied in
// Sheet.itemFx and moves the sheet by the difference, so DM edits and other bonuses stay (like equip.ts).
import { hasSubclass, levelIn, mod } from './classes/common.ts';
import { equipOf, fits, rangedOnly } from './equip.ts';
import { defOf, findItem, parseLine, SLOTS, type ItemDef } from './items.ts';
import type { Fx } from './magic/data.ts';
import { SKILLS } from './classes/common.ts';
import { ALL_SPELLS } from './spells/index.ts';
import { spellKey } from './spells.ts';
import type { Ability, Character, Sheet } from './types.ts';

export const ATTUNE_MAX = 3;
/** Items a creature can be attuned to at once: 3, an artificer more (Magic Item Adept 10: 4; Savant 14: 5; Master 18: 6). */
export const attuneMax = (sh: Sheet) => { const L = levelIn(sh, 'artificer'); return ATTUNE_MAX + (L >= 18 ? 3 : L >= 14 ? 2 : L >= 10 ? 1 : 0); }; // the artificer level (multiclassing)
const DAMAGE = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
const DRAGON: Record<string, string> = { black: 'acid', blue: 'lightning', brass: 'fire', bronze: 'lightning', copper: 'acid', gold: 'fire', green: 'poison', red: 'fire', silver: 'cold', white: 'cold' };

/** The damage type an item line names: "Ring of resistance (fire)", "Red dragon scale mail" -> fire. */
export function namedType(line: string): string | undefined {
  const s = parseLine(line).name.toLowerCase();
  const t = DAMAGE.find(x => new RegExp(`\\b${x}\\b`).test(s));
  if (t) return t;
  const c = Object.keys(DRAGON).find(x => new RegExp(`\\b${x}\\b`).test(s));
  return c && DRAGON[c];
}

/** Does a spellcaster's sheet cast spells (class casting, slots or a stat block's spellcasting)? */
const castsSpells = (sh: Sheet) => !!(sh.spellcasting || sh.slots?.some(n => n > 0) || sh.spells.length);

/** Use Magic Device (Thief 13), Magic Item Savant (artificer 14): class, race and level requirements of magic items don't
 *  apply (attunement, scrolls). */
export const ignoresItemLimits = (sh: Sheet) => (hasSubclass(sh, 'thief') && levelIn(sh, 'rogue') >= 13) || levelIn(sh, 'artificer') >= 14;

/** Why this creature can't attune to the item (a message key), or undefined when it can. */
export function attuneBlock(sh: Sheet, d: ItemDef): string | undefined {
  if (!d.attune) return 'err.noAttune';
  if (typeof d.attune !== 'string' || ignoresItemLimits(sh)) return;
  const [kind, list = ''] = d.attune.split(':');
  const who = list.split(',');
  if (kind === 'caster') return castsSpells(sh) ? undefined : 'err.attuneCaster';
  if (kind === 'cls') return who.some(c => sh.classId === c || (sh.cls || '').toLowerCase().includes(c)) ? undefined : 'err.attuneClass';
  if (kind === 'race') return who.some(r => (sh.race || '').toLowerCase().includes(r)) ? undefined : 'err.attuneRace';
  return; // alignment: the sheet has none, the DM decides (the tooltip shows the requirement)
}

/** Is the creature attuned to this item line (by its name)? */
export const isAttuned = (sh: Sheet, line: string) => !!sh.attuned?.includes(parseLine(line).name);

/** Can the item go into any equipment slot (else it works from the bag)? */
export const wearable = (d: ItemDef) => SLOTS.some(s => fits(d, s));

/** The magic items that work for this creature right now: [line name, item def]. */
export function activeItems(sh: Sheet): [string, ItemDef][] {
  const eq = equipOf(sh), worn = new Set(Object.values(eq));
  const out: [string, ItemDef][] = [];
  const seen = new Set<string>();
  for (const line of sh.inventory) {
    const name = parseLine(line).name, d = defOf(name);
    if (!d?.rarity || seen.has(name)) continue;
    seen.add(name);
    if (d.attune && !sh.attuned?.includes(name)) continue;
    if (wearable(d) && !worn.has(name)) continue;
    out.push([name, d]);
  }
  return out;
}

/** Every item effect combined, with conditions from potions ('resist:fire', 'setab:str:21'). */
export function itemFx(c: Character): Fx {
  const sh = c.sheet, out: Fx = {};
  const num = (k: keyof Fx, n?: number) => n && ((out as Record<string, number>)[k] = ((out as Record<string, number>)[k] || 0) + n);
  const list = (k: 'resist' | 'immune' | 'condImmune' | 'adv', xs?: string[]) => xs?.length && (out[k] = [...new Set([...(out[k] || []), ...xs])]);
  const eq = equipOf(sh);
  const body = eq.body ? defOf(eq.body) : undefined, shield = eq.off ? defOf(eq.off)?.type === 'shield' : false;
  for (const [name, d] of activeItems(sh)) {
    const f = d.fx;
    if (!f) continue;
    for (const k of ['ac', 'acRanged', 'save', 'check', 'spellDc', 'spellAtk', 'hpPerLevel', 'bowDmg', 'prof'] as const) num(k, f[k]);
    if (!body) num('ac', f.acNoArmor);
    if (!body && !shield) num('ac', f.acNoShield);
    list('resist', f.resist?.map(x => (x === 'named' ? namedType(name) || '' : x)).filter(Boolean));
    list('immune', f.immune);
    list('condImmune', f.condImmune);
    list('adv', f.adv);
    for (const [ab, n] of Object.entries(f.setAb || {})) out.setAb = { ...out.setAb, [ab]: Math.max(out.setAb?.[ab as Ability] || 0, n) };
    for (const [ab, n] of Object.entries(f.upAb || {})) out.upAb = { ...out.upAb, [ab]: (out.upAb?.[ab as Ability] || 0) + n };
    if (f.speedMin) out.speedMin = Math.max(out.speedMin || 0, f.speedMin);
    if (f.darkvision) out.darkvision = Math.max(out.darkvision || 0, f.darkvision);
    for (const k of ['attackedDis', 'spellAttackedDis', 'noCrit', 'dexSaveCharge', 'spellSaveAdv', 'necroSaveCharge'] as const) if (f[k]) out[k] = true;
  }
  for (const cond of c.conditions) {
    const [k, a, b] = cond.split(':');
    if (k === 'resist' && a) list('resist', [a]);
    if (k === 'setab' && a && b) out.setAb = { ...out.setAb, [a]: Math.max(out.setAb?.[a as Ability] || 0, Number(b)) };
  }
  return out;
}

/** What syncItems last put on the sheet (Sheet.itemFx). */
export interface Applied {
  ac?: number;
  speed?: number;
  ab?: Partial<Record<Ability, number>>; // score points added
  hp?: number;
}

/** Changes an ability score by `n` points and moves what follows from it: saves and skills stored as
 *  totals, initiative (DEX), weapon attacks that use it, and max HP (CON). */
export function shiftAbility(c: Character, ab: Ability, n: number) {
  const sh = c.sheet;
  if (!n) return;
  const was = { ...sh.abilities };
  sh.abilities[ab] += n;
  const dm = mod(sh.abilities[ab]) - mod(was[ab]);
  if (!dm) return;
  if (sh.saves[ab] !== undefined) sh.saves[ab]! += dm;
  for (const [k, a] of Object.entries(SKILLS)) if (a === ab && sh.skills[k] !== undefined) sh.skills[k] += dm;
  if (ab === 'dex') sh.initBonus += dm;
  if (ab === 'con') {
    const hp = dm * Math.max(1, sh.level || 1);
    sh.hp.max = Math.max(1, sh.hp.max + hp);
    sh.hp.cur = Math.max(sh.hp.cur > 0 ? 1 : 0, Math.min(sh.hp.max, sh.hp.cur + hp));
  }
  if (ab !== 'str' && ab !== 'dex') return;
  const now = sh.abilities;
  for (const a of [...sh.attacks, ...Object.values(sh.stash || {})]) {
    const d = findItem(a.name)?.def;
    if (!d || d.type !== 'weapon') continue;
    const fin = d.props?.includes('finesse');
    const use = (s: typeof was) => (fin ? Math.max(mod(s.str), mod(s.dex)) : rangedOnly(d) ? mod(s.dex) : mod(s.str));
    const step = use(now) - use(was);
    if (!step) continue;
    a.bonus += step;
    if (a.hand === 'off' && use(was) > 0 && use(now) > 0) continue; // off hand: no positive modifier to damage
    a.damage = a.damage.replace(/^(\d*d\d+|\d+)([+-]\d+)?/, (_m, die: string, m?: string) => {
      const v = (m ? Number(m) : 0) + step;
      return `${die}${v > 0 ? '+' + v : v < 0 ? v : ''}`;
    });
  }
}

/** Puts the sheet-changing item effects on (and takes old ones off): AC, speed, ability scores, max HP. */
export function syncItems(c: Character) {
  const sh = c.sheet;
  if (c.form) return; // shortcut: a Wild Shape / Polymorph body keeps its own numbers; items apply again after it
  const fx = itemFx(c), old: Applied = sh.itemFx || {};
  const want: Applied = {};
  if (fx.ac) want.ac = fx.ac;
  // abilities: the base score is what's there minus what items added
  for (const ab of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as Ability[]) {
    const base = sh.abilities[ab] - (old.ab?.[ab] || 0);
    let score = base;
    if (fx.upAb?.[ab]) score = Math.max(score, Math.min(20, score + fx.upAb[ab]!));
    if (fx.setAb?.[ab]) score = Math.max(score, fx.setAb[ab]!);
    if (score !== base) (want.ab ??= {})[ab] = score - base;
  }
  const baseSpeed = sh.speed - (old.speed || 0);
  if (fx.speedMin && baseSpeed < fx.speedMin) want.speed = fx.speedMin - baseSpeed;
  if (fx.hpPerLevel) want.hp = fx.hpPerLevel * Math.max(1, sh.level || 1);
  if (JSON.stringify(want) === JSON.stringify(old)) return;
  sh.ac += (want.ac || 0) - (old.ac || 0);
  sh.speed += (want.speed || 0) - (old.speed || 0);
  for (const ab of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as Ability[]) shiftAbility(c, ab, (want.ab?.[ab] || 0) - (old.ab?.[ab] || 0));
  const dhp = (want.hp || 0) - (old.hp || 0);
  if (dhp) {
    sh.hp.max = Math.max(1, sh.hp.max + dhp);
    sh.hp.cur = Math.min(sh.hp.max, Math.max(sh.hp.cur > 0 ? 1 : 0, sh.hp.cur + dhp));
  }
  if (Object.keys(want).length) sh.itemFx = want;
  else delete sh.itemFx;
}

/** Why attuning (on) or ending it (off) isn't possible, as a message key; undefined = fine. */
export function itemUse(sh: Sheet, d: ItemDef | undefined, on: boolean): string | undefined {
  if (!d?.attune) return 'err.noAttune';
  const have = sh.attuned || [], nm = d && sh.inventory.map(l => parseLine(l).name).find(n => defOf(n)?.key === d.key);
  if (!on) return nm && have.includes(nm) ? undefined : 'err.notAttuned';
  if (nm && have.includes(nm)) return 'err.alreadyAttuned';
  if (have.length >= attuneMax(sh)) return 'err.attuneFull';
  return attuneBlock(sh, d);
}

/** A spell scroll's save DC and attack bonus by spell level (DMG). */
export function scrollDc(lvl: number) {
  const t = [[13, 5], [13, 5], [13, 5], [15, 7], [15, 7], [17, 9], [17, 9], [18, 10], [18, 10], [19, 11]][Math.max(0, Math.min(9, lvl))];
  return { dc: t[0], atk: t[1] };
}

/** The spell a scroll line holds: "Spell scroll: Fireball", "Scroll of fireball", "Spell scroll (3rd level): Fly". */
export function scrollSpell(line: string): string | undefined {
  const s = parseLine(line).name;
  const m = /:\s*(.+)$/.exec(s) || /\bof\s+(.+)$/i.exec(s);
  const k = m && spellKey(m[1].trim());
  return k && ALL_SPELLS[k] ? k : undefined;
}

/** Charges an item line has left (Character.resources `chg:<key>` counts the used ones). */
export function chargesLeft(c: Character, d: ItemDef) {
  return d.charges ? Math.max(0, d.charges.max - (c.resources?.[`chg:${d.key}`] || 0)) : 0;
}
