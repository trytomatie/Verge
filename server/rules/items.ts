// Items in play. Using one from the bag (hotbar entries built by shared/hotbar.ts itemEntries):
//   item:<key>          drink a potion (healing, temporary HP, conditions for a while, cures, poison), read a
//                       manual or tome (+2 to a score), regain a spell slot (Pearl of Power, Rod of the Pact Keeper)
//   item:<key>|<spell>  cast a spell from a wand / staff / ring... (charges, at will, or once a day), a spell
//                       scroll ("Spell scroll: Fireball") or a potion that is a spell
//   item:<key>[@<mode>] a charged item's own power (shared/magic/powers.ts, resolved in item-powers.ts)
// and the magic items' hook module (run after the classes' and feats', server/rules/classes.ts): attack
// riders and slayer dice, crit effects, displacement, resistances, save / check bonuses and advantage,
// condition immunity, the Ring of Evasion, the Scarab of Protection, Staff of Striking / Withering charges
// spent on a hit, Staff of Thunder and Lightning's on-hit powers, Boots of Speed against opportunity attacks,
// Sword of Wounding (wounds, healing held back), Ring of Regeneration, and the dawn recharge on a long rest.
// shortcut: charges and daily uses are counted per creature and item kind (Character.resources `chg:<key>`,
// `iday:<key>|<spell>`), so two wands of the same kind share them and a traded wand arrives full.
import { msg } from '../../shared/i18n/index.ts';
import { addItem, defOf, findLine, ITEMS, parseLine, takeItem, type ItemDef } from '../../shared/items.ts';
import { POWERS, armKey, perKey, powerCost, powerOf, type Power } from '../../shared/magic/powers.ts';
import { activeItems, attuneMax, chargesLeft, ignoresItemLimits, itemFx, itemUse, namedType, scrollDc, scrollSpell, shiftAbility } from '../../shared/magic.ts';
import { dropMissing } from '../../shared/equip.ts';
import { ALL_SPELLS, classSpells, type CasterClass } from '../../shared/spells/index.ts';
import { SPELLS, statsOf } from '../../shared/spells.ts';
import { used } from '../../shared/hotbar.ts';
import type { Ability, Character, Id, SpellEffect, Token } from '../../shared/types.ts';
import { newId, refuse, tokenOfChar, type Ctx, type Result } from '../table.ts';
import { isRefusal } from './combat.ts';
import type { AttackedInfo, AttackInfo, DamageInfo, HitInfo, RolledInfo, RollInfo, SavedInfo } from './classes.ts';
import { addCond, adjFt, checkRoll, damage, dropConds, gap, has, heal, name, natOf, rollEv, saveRoll, settle, stamp } from './core.ts';
import { castSpell, endEffect } from './spells.ts';
import { pythonBack, usePower } from './item-powers.ts';
import type { Recovery } from '../../shared/classes/types.ts';

const res = (c: Character) => (c.resources ??= {});
const CASTERS: CasterClass[] = ['bard', 'cleric', 'druid', 'paladin', 'ranger', 'sorcerer', 'warlock', 'wizard', 'artificer'];

/** The bag line of an item kind (and, for scrolls, of that spell). */
function lineOf(c: Character, key: string, spell?: string) {
  return c.sheet.inventory.findIndex(l => defOf(l)?.key === key && (!spell || defOf(l)?.type !== 'scroll' || scrollSpell(l) === spell));
}

/** Uses one of a consumable line up. */
function useUp(c: Character, i: number) {
  takeItem(c.sheet.inventory, i, 1);
  dropMissing(c);
}

/** Staff sheets (assets/sprites/fx-staff-*, STAFF_FX in client spellfx.ts): what plays when a staff breaks, and on a
 *  creature hit with charges spent. The plain uses' sheets are in item-powers.ts. */
const BREAK_FX: Record<string, string> = { 'staff-of-birdcalls': 'staff_birds_burst', 'staff-of-flowers': 'staff_petals' };
const HIT_FX: Record<string, string> = { 'staff-of-striking': 'staff_striking', 'staff-of-withering': 'staff_withering' };
const fxOn = (ctx: Ctx, c: Character, fx: string | undefined) => {
  const t = fx && tokenOfChar(ctx.state, c.id);
  if (t) ctx.emit({ type: 'fx', fx: fx!, to: t.id });
};

/** Spends charges; after the last one an item that can be destroyed rolls a d20: on a 1 it's gone. One that is
 *  `gone` with its last charge always goes; `into` = what is left instead (Wand of Scowls -> Wand of Smiles). */
function spendCharges(ctx: Ctx, c: Character, d: ItemDef, n: number) {
  res(c)[`chg:${d.key}`] = used(c, `chg:${d.key}`) + n;
  const ch = d.charges;
  if (chargesLeft(c, d) > 0 || !ch || (!ch.destroy && !ch.gone)) return;
  if (!ch.gone) {
    const r = rollEv(ctx, name(c), `${d.name}: last charge`, '1d20');
    if (natOf(r) !== 1) return;
  }
  const i = lineOf(c, d.key);
  const known = ch.into && ITEMS[ch.into];
  const into = known ? known.name : ch.into;
  if (i >= 0) useUp(c, i);
  if (into) addItem(c.sheet.inventory, into);
  fxOn(ctx, c, BREAK_FX[d.key]);
  delete res(c)[`chg:${d.key}`];
  delete res(c)[`arm:${d.key}`];
  ctx.log('act', msg(into ? 'log.itemTurns' : 'log.itemDestroyed', { name: name(c), _item: `item.${d.key}`, _into: known ? `item.${ch.into}` : into || '' }));
}

export function useItem(ctx: Ctx, c: Character, me: Token, id: string, targets: Token[] = [], a: { at?: [number, number]; dir?: string; slot?: number; item?: string } = {}): Result {
  const [head, spell] = id.split('|');
  const [key, mode] = head.split('@');
  if (powerOf(key, mode)?.out) return pythonBack(ctx, c, ITEMS[key]); // the staff is a snake now, not in the bag
  const d = ITEMS[key];
  const i = d ? lineOf(c, key, spell) : -1;
  if (!d || i < 0 || findLine(c.sheet.inventory, i) < 0) return refuse('err.noItem', { item: key });
  const line = c.sheet.inventory[i];
  if (spell) return castFromItem(ctx, c, me, d, line, i, spell, targets, a);
  const p = powerOf(key, mode);
  if (p) return powerFromItem(ctx, c, me, d, p, targets, a);
  if (d.heal || d.potion) return drink(ctx, c, me, d, line, i);
  if (d.use) return useOwn(ctx, c, d, i);
  return refuse('err.cantUse', { item: d.name });
}

/** A spell out of an item: charges / daily uses / a scroll / a spell potion, then the spell engine. */
function castFromItem(ctx: Ctx, c: Character, me: Token, d: ItemDef, line: string, i: number, spell: string, targets: Token[], a: { at?: [number, number]; dir?: string; slot?: number }): Result {
  const sp = SPELLS[spell];
  if (!sp) return refuse('err.cantUse', { item: d.name });
  if (d.type === 'scroll') return readScroll(ctx, c, me, d, line, i, spell, targets, a);
  const is = d.spells?.find(x => x.key === spell);
  if (!is) return refuse('err.cantUse', { item: d.name });
  const potion = d.mtype === 'potion';
  if (!potion && !activeItems(c.sheet).some(([, x]) => x.key === d.key)) return refuse(d.attune ? 'err.notAttuned' : 'err.notWorn', { _item: `item.${d.key}` });
  const base = is.level ?? sp.lvl;
  const level = is.maxLevel && a.slot ? Math.max(base, Math.min(is.maxLevel, Math.round(Number(a.slot)))) : base;
  const cost = is.per || potion ? 0 : (is.cost ?? 1) + (level - base);
  if (is.per && used(c, `iday:${d.key}|${spell}`) >= is.per) return refuse('err.noneLeft');
  if (cost && chargesLeft(c, d) < cost) return refuse('err.noCharges', { _item: `item.${d.key}`, n: chargesLeft(c, d) });
  const r = castSpell(ctx, c, me, spell, targets, { at: a.at, dir: a.dir, fromItem: { level, dc: is.dc, atk: is.atk, noConc: is.noConc || potion } });
  if (isRefusal(r)) return r;
  ctx.log('act', msg('log.itemCast', { name: name(c), _item: `item.${d.key}`, _sp: `sp.${spell}` }));
  if (potion) useUp(c, i);
  else if (is.per) res(c)[`iday:${d.key}|${spell}`] = used(c, `iday:${d.key}|${spell}`) + 1;
  else if (cost) spendCharges(ctx, c, d, cost);
  return r;
}

/** A charged item's own power: it must work (worn / held, attuned), the pick must be one of its options and the
 *  charges must be there; they are spent once it worked (item-powers.ts). */
function powerFromItem(ctx: Ctx, c: Character, me: Token, d: ItemDef, p: Power, targets: Token[], a: { at?: [number, number]; dir?: string; item?: string }): Result {
  if (!activeItems(c.sheet).some(([, x]) => x.key === d.key)) return refuse(d.attune ? 'err.notAttuned' : 'err.notWorn', { _item: `item.${d.key}` });
  const pick = a.item === undefined || a.item === '' ? undefined : String(a.item);
  if (p.picks && pick !== undefined && !p.picks.includes(pick)) return refuse('err.badPick', { pick, picks: p.picks.join(', ') });
  const cost = d.charges ? powerCost(p, pick) : 0, left = chargesLeft(c, d);
  const arming = p.arm && pick !== 'off' && !res(c)[armKey(d.key, p)];
  // a daily use (Staff of Thunder and Lightning, Boots of Speed): an arm spends it on the hit, turning a toggle off is free
  const stopping = p.toggle && c.effects?.some(x => x.spell === `item:${d.key}`);
  if (p.per && (arming || (!p.arm && !stopping)) && used(c, perKey(d.key, p)) >= p.per) return refuse('err.noneLeft');
  if (!p.per && (left < cost || (arming && !left))) return refuse('err.noCharges', { _item: `item.${d.key}`, n: left });
  const r = usePower(ctx, c, me, d, p, targets, { ...a, item: pick });
  if (isRefusal(r)) return r;
  if (cost) spendCharges(ctx, c, d, cost);
  if (p.per && !p.arm && !stopping) res(c)[perKey(d.key, p)] = used(c, perKey(d.key, p)) + 1;
  return r;
}

/** A spell scroll: the spell must be on the reader's class list; above what it can cast, a spellcasting check
 *  DC 10 + level or the spell is lost. The scroll's own DC and attack bonus (by level). It crumbles either way. */
function readScroll(ctx: Ctx, c: Character, me: Token, d: ItemDef, line: string, i: number, spell: string, targets: Token[], a: { at?: [number, number]; dir?: string }): Result {
  const sp = SPELLS[spell], st = statsOf(c);
  const lists = st.classes.map(e => e.id).filter(x => CASTERS.includes(x as CasterClass)) as CasterClass[]; // multiclassed: any of its classes' lists
  const list = CASTERS.includes(st.cls as CasterClass) ? (st.cls as CasterClass) : st.castAb ? 'wizard' : undefined; // Eldritch Knight, Arcane Trickster: the wizard list
  const umd = ignoresItemLimits(c.sheet); // Use Magic Device (Thief 13): any scroll, no check for its level
  if (!umd && (!list || ![list, ...lists].some(l => classSpells(l).includes(spell)))) return refuse('err.scrollNotYours', { _sp: `sp.${spell}` });
  if (d.scroll !== undefined && d.scroll !== sp.lvl) return refuse('err.cantUse', { item: parseLine(line).name });
  const top = st.slotsMax.reduce((m, n, j) => (n > 0 ? j + 1 : m), 0);
  if (sp.lvl > top && !umd) {
    const r = checkRoll(ctx, c, st.castAb || 'int', `${parseLine(line).name}: ${st.castAb?.toUpperCase() || 'INT'} check`);
    if (r.total < 10 + sp.lvl) {
      useUp(c, i);
      ctx.log('act', msg('log.scrollFails', { name: name(c), _sp: `sp.${spell}`, total: r.total, dc: 10 + sp.lvl }));
      return { data: { failed: true } };
    }
  }
  const { dc, atk } = scrollDc(sp.lvl);
  const r = castSpell(ctx, c, me, spell, targets, { at: a.at, dir: a.dir, fromItem: { level: sp.lvl, dc, atk } });
  if (isRefusal(r)) return r;
  useUp(c, i);
  ctx.log('act', msg('log.scrollRead', { name: name(c), _sp: `sp.${spell}` }));
  return r;
}

/** Drinks a potion (or uses dust / perfume / ointment): healing, temporary HP, a lasting effect, cures, poison. */
function drink(ctx: Ctx, giver: Character, me: Token, d: ItemDef, line: string, i: number, to?: Character): Result {
  const p = d.potion || {};
  const out: Record<string, unknown> = {};
  const c = to || giver; // who drinks it: the user, or the creature it is given to (feedPotion)
  useUp(giver, i);
  ctx.log('act', to ? msg('log.feed', { name: name(giver), target: name(to), _item: `item.${d.key}` }) : msg('log.drink', { name: name(c), _item: `item.${d.key}` }));
  const h = d.heal || p.heal;
  if (h) {
    const r = rollEv(ctx, name(c), d.name, h, { token: me.id });
    heal(ctx, c, r.total, d.name);
    out.healed = r.total;
  }
  if (p.temp) c.sheet.hp.temp = Math.max(c.sheet.hp.temp, p.temp);
  if (p.cures?.length) dropConds(c, x => p.cures!.includes(x));
  if (p.dmg) {
    const [expr, type] = p.dmg.split(' ');
    const n = Math.max(0, rollEv(ctx, name(c), d.name, expr).total);
    settle(ctx, `${name(c)}: ${d.name}`, [{ char: c.id, damage: n, type }]);
  }
  const conds = (p.conds || []).map(x => (x === 'resist:named' ? (namedType(line) ? `resist:${namedType(line)}` : '') : x)).filter(Boolean);
  if (p.save && saveRoll(ctx, c, p.save.ab, [p.save.cond], p.save.dc) < p.save.dc) conds.push(p.save.cond);
  if ((p.conds || []).includes('resist:named') && !namedType(line)) ctx.log('act', msg('log.itemDm', { _item: `item.${d.key}` }), { secret: true });
  const landed = conds.filter(x => addCond(c, x, ctx));
  if (landed.length && p.rounds) {
    const e: SpellEffect = { id: newId('e'), spell: `item:${d.key}`, slot: 0, left: p.rounds, targets: [], self: landed };
    (c.effects ??= []).push(e);
    out.conds = landed;
  }
  return { data: out };
}

/** Gives a potion (or a goodberry) from the bag to a creature within 5 ft, an unconscious one too: an action, the
 *  potion works on them. `item`: its key or name (default the first one in the bag). */
export function feedPotion(ctx: Ctx, c: Character, me: Token, targets: Token[], item?: string): Result {
  const t = targets[0];
  const tc = t?.charId ? ctx.state.characters[t.charId] : undefined;
  if (!t || !tc) return refuse('err.pickAlly');
  if (tc.id === c.id) return refuse('err.feedSelf');
  if (has(tc, 'dead')) return refuse('err.alreadyDead', { name: name(tc) });
  if (gap(ctx.state, me, t) > adjFt(ctx.state)) return refuse('err.tooFarTo', { name: name(tc), d: gap(ctx.state, me, t), what: 'potion', ft: adjFt(ctx.state) });
  const q = String(item ?? '').trim().toLowerCase();
  const i = c.sheet.inventory.findIndex(l => {
    const d = defOf(l);
    return !!d && !!(d.heal || d.potion) && (!q || d.key === q || parseLine(l).name.toLowerCase() === q);
  });
  if (i < 0) return refuse('err.noPotion');
  const d = defOf(c.sheet.inventory[i])!;
  return drink(ctx, c, me, d, c.sheet.inventory[i], i, tc);
}

/** An item's own action: regain a spell slot (once a day), or read a manual / tome. */
function useOwn(ctx: Ctx, c: Character, d: ItemDef, i: number): Result {
  if (d.attune && !c.sheet.attuned?.includes(parseLine(c.sheet.inventory[i]).name)) return refuse('err.notAttuned', { _item: `item.${d.key}` });
  if (d.use === 'book' && d.book) {
    if (ctx.state.combat) return refuse('err.notInFight');
    const { ab, n } = d.book;
    const room = Math.max(0, 22 - c.sheet.abilities[ab]); // shortcut: the raised maximum is 22 (a second manual of the same kind can't go past it)
    shiftAbility(c, ab, Math.min(n, room));
    useUp(c, i);
    ctx.log('act', msg('log.itemBook', { name: name(c), _item: `item.${d.key}`, _ab: `ab.${ab}`, score: c.sheet.abilities[ab] }));
    return { data: { [ab]: c.sheet.abilities[ab] } };
  }
  // Pearl of Power (up to 3rd level), Rod of the Pact Keeper (a warlock slot): once a day
  const k = `iday:${d.key}`;
  if (used(c, k) >= 1) return refuse('err.noneLeft');
  const top = d.use === 'slot' ? 3 : 9;
  const lvl = [...Array(top).keys()].map(x => top - x).find(l => used(c, `slot${l}`) > 0 && (statsOf(c).slotsMax[l - 1] || 0) > 0);
  if (!lvl) return refuse('err.noSlotUsed');
  res(c)[`slot${lvl}`] = used(c, `slot${lvl}`) - 1;
  res(c)[k] = 1;
  ctx.log('act', msg('log.itemSlot', { name: name(c), _item: `item.${d.key}`, slot: lvl }));
  return { data: { slot: lvl } };
}

/** Attunes `c` to an item line (or ends it). The caller checked control; refusal keys. */
export function attune(c: Character, item: unknown, on: boolean): string | { name: string } {
  const sh = c.sheet;
  const i = findLine(sh.inventory, item);
  if (i < 0) return refuse('err.noItem', { item: String(item ?? '') });
  const nm = parseLine(sh.inventory[i]).name, d = defOf(nm);
  const why = itemUse(sh, d, on);
  if (why) return refuse(why, { _item: d ? `item.${d.key}` : '', item: nm, n: attuneMax(sh) });
  sh.attuned = on ? [...(sh.attuned || []), nm] : (sh.attuned || []).filter(x => x !== nm);
  if (!sh.attuned.length) delete sh.attuned;
  return { name: nm };
}

/* ------------------------------------------------------------------ hooks */

/** The creature's type words (library template type, else race / name), lower case. */
function kindOf(ctx: Ctx, c: Character) {
  const tpl = c.libraryId ? ctx.state.library[c.libraryId] : undefined;
  return `${tpl?.type || ''} ${c.sheet.race || ''} ${tpl ? '' : c.sheet.name}`.toLowerCase();
}
const isKind = (ctx: Ctx, c: Character, types: string[]) => types.some(t => new RegExp(`\\b${t}s?\\b`).test(kindOf(ctx, c)));
/** The magic weapon an attack is made with (by the attack's name). */
const weaponDef = (x: AttackInfo) => (x.a.spell ? undefined : defOf(x.a.name));

// typed damage of a hit that lands once the hit stands (attacked): Holy Avenger's radiant, Sword of Life Stealing
const due = new WeakMap<Ctx, { att: Id; hits: { dmg: string; type?: string; label: string }[]; behead?: boolean; temp?: number; wither?: boolean; thunder?: boolean; wound?: boolean; wounding?: boolean }>();
const THUNDER = 'staff-of-thunder-and-lightning', WOUNDING = 'sword-of-wounding';

export function attack(x: AttackInfo) {
  const fx = itemFx(x.tgt);
  if (fx.attackedDis) x.adv(-1, 'displaced');
  if (fx.spellAttackedDis && x.a.spell) x.adv(-1, 'spellguard');
  if (fx.noCrit) x.critOn = 21; // shortcut: Adamantine Armor also stops a natural 20 from always hitting
  if (has(x.tgt, 'scintillating')) x.adv(-1, 'scintillating'); // Robe of Scintillating Colors
  if (has(x.tgt, 'speedy') && x.opportunity) x.adv(-1, 'speedy'); // Boots of Speed
}

/** Sword of Wounding: at the start of its turn a wounded creature takes 1d4 necrotic per wound, then a CON save DC 15
 *  ends them all. */
export function turnStart(ctx: Ctx, c: Character) {
  const n = c.resources?.wounds || 0;
  if (!n || has(c, 'dead')) return;
  const who = name(c), before = c.sheet.hp.cur;
  const dmg = Math.max(0, rollEv(ctx, who, `${ITEMS[WOUNDING].name}: ${n}d4`, `${n}d4`).total);
  settle(ctx, `${who}: ${ITEMS[WOUNDING].name}`, [{ char: c.id, damage: dmg, type: 'necrotic' }]);
  res(c).woundHp = (res(c).woundHp || 0) + Math.max(0, before - c.sheet.hp.cur);
  if (has(c, 'dead') || has(c, 'down')) return;
  const sv = saveRoll(ctx, c, 'con', [], 15, 0, { spell: `item:${WOUNDING}` });
  ctx.log('roll', msg('log.spSave', { _sp: `item.${WOUNDING}`, target: who, sv, dc: 15, _ab: 'ab.con', _res: sv >= 15 ? 'frag.saved' : 'frag.failed', _dmg: '' }), { who });
  if (sv < 15) return;
  delete res(c).wounds;
  ctx.log('act', msg('log.woundsClose', { name: who }));
}

/** Ring of Regeneration: 1d6 HP while at 1 HP or more. shortcut: the engine has no clock, so it heals at the end of
 *  each fight and on each short rest instead of every 10 minutes (a long rest heals fully anyway). */
function regenerate(ctx: Ctx, c: Character) {
  const hp = c.sheet.hp;
  if (hp.cur < 1 || hp.cur >= hp.max || has(c, 'dead') || !activeItems(c.sheet).some(([, d]) => d.key === 'ring-of-regeneration')) return;
  heal(ctx, c, rollEv(ctx, name(c), ITEMS['ring-of-regeneration'].name, '1d6').total, ITEMS['ring-of-regeneration'].name);
}

/** The fight is over (combat.ts endCombat): the Ring of Regeneration heals; Sword of Wounding wounds stop bleeding
 *  (shortcut: out of a fight there are no turns to bleed on). */
export function itemsFightOver(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) {
    delete c.resources?.wounds;
    regenerate(ctx, c);
  }
}

/** After every action (table.ts act): a Staff of the Python's snake that died takes the staff with it. */
export function itemsAfter(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) for (const e of [...(c.effects || [])]) {
    if (e.spell !== 'item:staff-of-the-python' || !e.summoned?.length) continue;
    const snake = ctx.state.characters[e.summoned[0]];
    if (snake && !has(snake, 'dead')) continue;
    endEffect(ctx, c, e, true);
    ctx.log('act', msg('pw.pythonDies', { name: name(c), _item: 'item.staff-of-the-python' }));
  }
}

export function rolled(x: RolledInfo) {
  const fx = itemFx(x.tgt);
  if (fx.acRanged && !x.a.melee && !x.a.spell) x.ac += fx.acRanged;
}

export function hit(x: HitInfo) {
  const d = weaponDef(x);
  const fx = itemFx(x.att);
  if (fx.bowDmg && !x.a.melee && /\b(long|short) ?bow\b/i.test(`${x.a.name} ${d?.name || ''} ${d?.dmg ? d.key : ''}`)) x.extra(`+${fx.bowDmg}`, 'archery');
  if (!d) return;
  const later: { dmg: string; type?: string; label: string }[] = [];
  if (d.vs && d.vs.dmg !== '0' && isKind(x.ctx, x.tgt, d.vs.types)) {
    if (d.vs.type) later.push({ dmg: d.vs.dmg, type: d.vs.type, label: d.name });
    else x.extra(`+${d.vs.dmg}`, 'slayer');
  }
  // Staff of Striking / Withering, readied on the bar: the charges go on this hit
  const armed = res(x.att)[`arm:${d.key}`] || 0, pw = POWERS[d.key]?.find(q => q.arm);
  let wither = false;
  if (armed && pw?.damage && chargesLeft(x.att, d) > 0) {
    const n = Math.min(armed, chargesLeft(x.att, d));
    const [die, type] = pw.damage.split(' ');
    const m = /^(\d+)d(\d+)$/.exec(die);
    const expr = `+${m ? `${Number(m[1]) * n}d${m[2]}` : die}`;
    if (x.typed) x.typed(expr, type, 'item-charge');
    else x.extra(expr, 'item-charge');
    delete res(x.att)[`arm:${d.key}`];
    fxOn(x.ctx, x.tgt, HIT_FX[d.key]);
    spendCharges(x.ctx, x.att, d, n);
    wither = d.key === 'staff-of-withering';
  }
  // Staff of Thunder and Lightning, readied on the bar: Lightning (+2d6 lightning), Thunder (a CON save or stunned),
  // or both together with the fifth power; each once a dawn, spent on this melee hit
  let thunder = false;
  if (d.key === THUNDER && x.a.melee) {
    const ready = (m: string) => !!res(x.att)[`arm:${d.key}@${m}`] && !used(x.att, `iday:${d.key}@${m}`);
    const spend = (m: string) => {
      delete res(x.att)[`arm:${d.key}@${m}`];
      res(x.att)[`iday:${d.key}@${m}`] = 1;
    };
    const both = ready('both'), light = both || ready('lightning');
    thunder = both || ready('thunder');
    if (both) spend('both');
    else for (const m of ['lightning', 'thunder']) if (ready(m)) spend(m);
    if (light) {
      if (x.typed) x.typed('+2d6', 'lightning', 'staff-lightning');
      else x.extra('+2d6', 'staff-lightning');
    }
    if (light || thunder) fxOn(x.ctx, x.tgt, 'staff_thunder');
  }
  // Sword of Wounding: once per turn a hit wounds (wounds stack); what it takes comes back only with a rest
  const wounding = d.key === WOUNDING && activeItems(x.att.sheet).some(([, y]) => y.key === d.key);
  const now = stamp(x.ctx.state) + 1; // +1: a stamp of 0 still counts; out of a fight (0) there are no turns
  const wound = wounding && (!now || res(x.att)['wound-turn'] !== now);
  if (wound && now) res(x.att)['wound-turn'] = now;
  let behead = false, temp = 0;
  if (x.crit && d.crit) {
    const living = !isKind(x.ctx, x.tgt, ['construct', 'undead']);
    if (d.crit.dmg && (living || !d.crit.temp)) {
      if (d.crit.type) later.push({ dmg: d.crit.dmg, type: d.crit.type, label: d.name });
      else x.extra(`+${d.crit.dmg}`, 'vicious');
    }
    if (d.crit.temp && living) temp = d.crit.temp;
    behead = !!d.crit.behead;
  }
  if (later.length || behead || temp || wither || thunder || wounding) due.set(x.ctx, { att: x.att.id, hits: later, behead, temp, wither, thunder, wound, wounding });
}

export function attacked(x: AttackedInfo) {
  const d = due.get(x.ctx);
  if (!d || d.att !== x.att.id) return;
  due.delete(x.ctx);
  if (!x.hit || x.out.held) return; // shortcut: lost when the hit waits for a Shield answer
  const who = name(x.att);
  const hits = d.hits.map(h => ({ char: x.tgt.id, damage: Math.max(0, rollEv(x.ctx, who, h.label, h.dmg, { crit: x.crit }).total), type: h.type, by: x.att.id }));
  if (hits.length) settle(x.ctx, `${who}: ${d.hits[0].label}`, hits);
  if (d.temp) x.att.sheet.hp.temp = Math.max(x.att.sheet.hp.temp, d.temp);
  // Staff of Withering: CON save DC 15 or disadvantage on STR and CON checks and saves for an hour
  if (d.wither && !has(x.tgt, 'dead')) {
    const sv = saveRoll(x.ctx, x.tgt, 'con', ['withered'], 15, 0, { spell: 'item:staff-of-withering', by: x.att.id });
    x.ctx.log('roll', msg('log.spSave', { _sp: 'item.staff-of-withering', target: name(x.tgt), sv, dc: 15, _ab: 'ab.con', _res: sv >= 15 ? 'frag.saved' : 'frag.failed', _dmg: '' }), { who });
    if (sv < 15 && addCond(x.tgt, 'withered', x.ctx)) {
      (x.att.effects ??= []).push({ id: newId('e'), spell: 'item:staff-of-withering', slot: 0, left: 600, targets: [x.tgt.id], conds: ['withered'] });
      x.ctx.log('act', msg('log.isCond', { name: name(x.tgt), _cond: 'cond.withered' }));
    }
  }
  // Staff of Thunder and Lightning's Thunder: CON save DC 17 or stunned until the end of the wielder's next turn
  if (d.thunder && !has(x.tgt, 'dead')) {
    const sv = saveRoll(x.ctx, x.tgt, 'con', ['stunned'], 17, 0, { spell: `item:${THUNDER}`, by: x.att.id });
    x.ctx.log('roll', msg('log.spSave', { _sp: `item.${THUNDER}`, target: name(x.tgt), sv, dc: 17, _ab: 'ab.con', _res: sv >= 17 ? 'frag.saved' : 'frag.failed', _dmg: '' }), { who });
    if (sv < 17 && addCond(x.tgt, 'stunned', x.ctx)) {
      (x.tgt.timed ??= []).push({ cond: 'stunned', end: 'end', of: x.att.id, set: stamp(x.ctx.state) });
      x.ctx.log('act', msg('log.isCond', { name: name(x.tgt), _cond: 'cond.stunned' }));
    }
  }
  // Sword of Wounding: its damage only comes back with a rest (shortcut: the rolled damage, up to the HP left);
  // the wound bleeds at the start of each of the target's turns (turnStart)
  if (d.wounding) {
    const r = res(x.tgt), dealt = x.out.damage + (x.out.parts || []).reduce((n, p) => n + p.damage, 0);
    r.woundHp = (r.woundHp || 0) + Math.min(dealt, Math.max(0, x.tgt.sheet.hp.cur));
    if (d.wound && !has(x.tgt, 'dead')) {
      r.wounds = (r.wounds || 0) + 1;
      x.ctx.log('act', msg('log.wounded', { name: name(x.tgt), n: r.wounds }));
    }
  }
  // Vorpal Sword: the head comes off (not the headless, not legendary creatures: the 6d8 above instead)
  if (d.behead && !/legendary|headless|no head/i.test([...x.tgt.sheet.features, x.tgt.sheet.notes || ''].join(' ')) && x.tgt.sheet.hp.cur > 0) {
    ctx_log(x, 'log.behead');
    damage(x.ctx, x.tgt, x.tgt.sheet.hp.cur + x.tgt.sheet.hp.temp, { type: 'slashing', by: x.att.id });
  }
}
const ctx_log = (x: AttackedInfo, key: string) => x.ctx.log('act', msg(key, { name: name(x.att), target: name(x.tgt) }));

export function roll(x: RollInfo) {
  const fx = itemFx(x.c);
  if (has(x.c, 'withered') && x.kind !== 'init' && (x.ability === 'str' || x.ability === 'con')) x.adv(-1, 'withered'); // Staff of Withering
  if (x.kind === 'save') {
    if (fx.save) x.bonus += `+${fx.save}`;
    if (fx.adv?.includes(`save:${x.key}`)) x.adv(1, 'item');
    if (fx.spellSaveAdv && x.spell && ALL_SPELLS[x.spell]) x.adv(1, 'item'); // Scarab of Protection: against spells
  } else if (x.kind === 'check') {
    if (fx.check) x.bonus += `+${fx.check}`;
    if (fx.adv?.includes(x.key)) x.adv(1, 'item');
  } else if (fx.adv?.includes('init')) x.adv(1, 'item');
}

export function damaged(x: DamageInfo) {
  const fx = itemFx(x.c), t = x.type || '';
  if (!t || x.amount <= 0) return x.amount;
  if (fx.immune?.includes(t)) return 0;
  if ((fx.resist?.includes(t) || fx.resist?.includes('all')) && !x.c.sheet.resist?.includes(t)) return Math.floor(x.amount / 2);
  return x.amount;
}

export function immune(c: Character, cond: string) {
  return !!itemFx(c).condImmune?.includes(cond);
}

/** Ring of Evasion: a failed DEX save succeeds instead, for a charge; Scarab of Protection: a failed save against a
 *  necromancy spell or an undead's effect, for a charge (used at once; shortcut: no prompt, no reaction spent). */
export function saved(x: SavedInfo) {
  const fx = itemFx(x.c), by = x.by ? x.ctx.state.characters[x.by] : undefined;
  const dex = x.ab === 'dex' && !!fx.dexSaveCharge;
  const necro = !!fx.necroSaveCharge && ((!!x.spell && ALL_SPELLS[x.spell]?.school === 'nec') || (!!by && isKind(x.ctx, by, ['undead'])));
  if (!dex && !necro) return x.total;
  const d = activeItems(x.c.sheet).map(([, d]) => d).find(d => ((dex && d.fx?.dexSaveCharge) || (necro && d.fx?.necroSaveCharge)) && chargesLeft(x.c, d) > 0);
  if (!d) return x.total;
  spendCharges(x.ctx, x.c, d, 1);
  x.ctx.log('act', msg('log.itemSave', { name: name(x.c), _item: `item.${d.key}` }));
  return x.dc;
}

/** Dawn (a long rest): items regain charges, daily item spells and uses come back (combat.ts keeps `chg:`). */
export function rest(ctx: Ctx, c: Character, kind: Recovery) {
  const r = res(c);
  // Sword of Wounding: a rest brings its hit points back and ends the wounds
  delete r.wounds;
  delete r.woundHp;
  if (kind === 'short') regenerate(ctx, c);
  if (kind !== 'long') return;
  for (const k of Object.keys(r)) {
    if (k.startsWith('iday:')) delete r[k];
    if (!k.startsWith('chg:')) continue;
    const d = ITEMS[k.slice(4)];
    if (!d?.charges?.regain) continue;
    const n = /d/.test(d.charges.regain) ? rollEv(ctx, name(c), `${d.name}: charges`, d.charges.regain).total : Number(d.charges.regain);
    r[k] = Math.max(0, r[k] - n);
    if (!r[k]) delete r[k];
  }
}

export type { Ability };
