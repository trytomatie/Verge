// Artificer behaviour (data: shared/classes/artificer.ts). Hooks: server/rules/classes.ts.
//
// Infusions rename the inventory line ("+1 Longsword (Enhanced Weapon)"), so the item rules do the rest; the
// effects no item carries are hooks here, found by the name: Resistant Armor (`damaged`), Mind Sharpener
// (`roll` + `saved` on concentration saves), Enhanced Arcane Focus (`attack`, spell attacks), Helm of Awareness
// (initiative). Companions (Steel Defender, Homunculus Servant, Eldritch Cannon) are characters owned by the
// artificer (Character.owner: its player plays them); the defender and the homunculus act right after it in a
// fight, the cannon has no turn of its own (the artificer's bonus action fires it).
import {
  CANNONS, ELIXIRS, INFUSION, MODELS, RESIST_TYPES, TINKER, arcaneOn, baseName, cannonId, cannonSheet, carries, defenderId, defenderSheet,
  fitsInfusion, homunculusId, homunculusSheet, infusedMax, infusedName, knownInfusions, modelOf, storeOptions,
} from '../../../shared/classes/artificer.ts';
import { ARTISAN } from '../../../shared/backgrounds.ts';
import { alwaysPrepared, FEATURES, type Feature } from '../../../shared/classes/index.ts';
import { equipItem, equipOf, dropMissing, rangedOnly } from '../../../shared/equip.ts';
import { msg, tr } from '../../../shared/i18n/index.ts';
import { hasFeature, slotFor, used, usesLeft, clsLevel, levelOf } from '../../../shared/hotbar.ts';
import { addItem, findItem, ITEMS, parseLine, SLOTS, takeItem, type ItemDef } from '../../../shared/items.ts';
import { addDice, classSpells, mod, statsOf } from '../../../shared/spells.ts';
import type { Character, Id, Sheet, Token } from '../../../shared/types.ts';
import { charOfToken, refuse, scene, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { hooks, resist, spendUse, type AttackInfo, type CastInfo, type CastingInfo, type DamageInfo, type HitInfo, type RolledInfo, type RollInfo, type SavedInfo, type UseOpts } from '../classes.ts';
import { isRefusal, target, tooFar, weaponAttack } from '../combat.ts';
import { addCond, adjFt, bodies, cellsFor, damage, dropConds, freeAt, gap, has, heal, hostile, inArea, isOut, name, rollEv, saveRoll, signed, stamp } from '../core.ts';
import { push } from '../spells.ts';

const EN = 'en' as const;
const res = (c: Character) => (c.resources ??= {});
const picks = (c: Character) => (c.sheet.choices ??= {});
const pickOf = (o: UseOpts) => (typeof o.item === 'string' ? o.item.trim() : '');
const intMod = (c: Character) => mod(c.sheet.abilities.int);
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);
const FEAT = new Map(FEATURES.filter(f => f.cls === 'artificer').map(f => [f.id, f]));
const ARTIFICER_LIST = new Set(classSpells('artificer'));
/** An artificer spell of this creature: the class list or its subclass spells. */
const artSpell = (c: Character, key: string) => ARTIFICER_LIST.has(key) || alwaysPrepared(c.sheet).includes(key);

/** Spends the lowest spell slot left; 0 when none. */
function spendSlot(c: Character) {
  const l = slotFor(c, 1);
  if (l) res(c)[`slot${l}`] = used(c, `slot${l}`) + 1;
  return l;
}

/* ------------------------------------------------------------ companions */

/** Takes a companion off the map and out of the fight. */
function removeChar(ctx: Ctx, id: Id) {
  const s = ctx.state;
  for (const sc of Object.values(s.scenes)) for (const t of Object.values(sc.tokens)) if (t.charId === id) {
    delete sc.tokens[t.id];
    if (s.combat) {
      const cur = s.combat.order[s.combat.turn]?.tokenId;
      s.combat.order = s.combat.order.filter(o => o.tokenId !== t.id);
      s.combat.turn = Math.max(0, s.combat.order.findIndex(o => o.tokenId === cur));
    }
  }
  delete s.characters[id];
}

/** A companion next to the artificer: the living one brought up to date (its damage stays), else a new one.
 *  `ownTurn`: in a fight it acts right after the artificer (like a summon). */
function bring(ctx: Ctx, c: Character, me: Token, id: Id, fresh: Sheet, ownTurn: boolean): Character | string {
  const s = ctx.state, old = s.characters[id];
  if (old && !has(old, 'dead') && old.sheet.hp.cur > 0) {
    const lost = old.sheet.hp.max - old.sheet.hp.cur;
    Object.assign(old.sheet, { level: fresh.level, ac: fresh.ac, attacks: fresh.attacks, saves: fresh.saves, skills: fresh.skills, hp: { ...old.sheet.hp, max: fresh.hp.max, cur: Math.max(1, fresh.hp.max - lost) } });
    Object.assign(old, { side: c.side, owner: c.id });
  } else {
    if (old) removeChar(ctx, id);
    s.characters[id] = { id, kind: 'npc', side: c.side, sheet: fresh, conditions: [], owner: c.id };
  }
  const b = s.characters[id];
  if (tokenOfChar(s, id)) return b;
  const g = scene(s).grid, k = cellsFor(s, 1);
  let spot: [number, number] | undefined;
  for (let r = k; r <= 2 * k && !spot; r++)
    for (let dy = -r; dy <= r + me.size - 1 && !spot; dy++)
      for (let dx = -r; dx <= r + me.size - 1 && !spot; dx++) {
        const x = me.x + dx, y = me.y + dy;
        if (x >= 0 && y >= 0 && x < g.cols && y < g.rows && freeAt(s, x, y, k)) spot = [x, y];
      }
  if (!spot) return refuse('err.art.noRoom');
  const tid = `t${id}`;
  scene(s).tokens[tid] = { id: tid, charId: id, x: spot[0], y: spot[1], size: k };
  const cb = s.combat;
  if (cb && ownTurn) {
    const mine = cb.order.findIndex(o => scene(s).tokens[o.tokenId]?.charId === c.id);
    if (mine >= 0) {
      const cur = cb.order[cb.turn]?.tokenId;
      cb.order.splice(mine + 1, 0, { tokenId: tid, init: cb.order[mine].init });
      cb.turn = Math.max(0, cb.order.findIndex(o => o.tokenId === cur));
      cb.economy[id] = { action: true, bonus: true, reaction: true, moved: 0, creative: 0 };
    }
  }
  return b;
}

/** The artificer's cannon on the map within 60 ft, or why not. */
function cannon(ctx: Ctx, c: Character, me: Token): { b: Character; t: Token } | string {
  const s = ctx.state, b = s.characters[cannonId(c)], t = b && tokenOfChar(s, b.id);
  if (!b || !t || isOut(b)) return refuse('err.art.noCannon');
  const d = gap(s, me, t);
  if (d > 60) return refuse('err.art.cannonFar', { d });
  return { b, t };
}
const cannonDice = (c: Character, n = 2) => `${n + (clsLevel(c, 'artificer') >= 9 ? 1 : 0)}d8`;

/** A DEX save for half against `dice` of `type` for each creature (Flamethrower, Detonate). */
function blast(ctx: Ctx, c: Character, label: string, dice: string, type: string, hit: Character[]) {
  const dc = statsOf(c).spellDc;
  const rolled = Math.max(0, rollEv(ctx, name(c), `${label} damage`, dice).total);
  for (const t of hit) {
    const saved = saveRoll(ctx, t, 'dex', undefined, dc) >= dc;
    const amount = hooks.saveDamage({ ctx, c: t, ab: 'dex', saved, half: true, rolled, amount: saved ? Math.floor(rolled / 2) : rolled });
    damage(ctx, t, amount, { type, by: c.id });
  }
  return { rolled, hit: hit.map(name) };
}

/* ------------------------------------------------------------ infusions */

/** Renames one item of an inventory line, keeping it worn where it was. */
function rename(c: Character, from: string, to: string) {
  const sh = c.sheet, slot = SLOTS.find(x => equipOf(sh)[x] === from);
  if (slot) equipItem(c, slot);
  const i = sh.inventory.findIndex(l => parseLine(l).name === from);
  if (i < 0) return;
  takeItem(sh.inventory, i, 1);
  addItem(sh.inventory, to);
  if (slot) equipItem(c, slot, to);
}

/** Ends an infusion ("<infusion>|<line name>"), wherever the item went. */
function endInfusion(ctx: Ctx, entry: string) {
  const inf = entry.slice(0, entry.indexOf('|')), item = entry.slice(entry.indexOf('|') + 1);
  if (inf === 'homunculus-servant') return removeChar(ctx, item);
  for (const x of Object.values(ctx.state.characters)) {
    const i = x.sheet.inventory.findIndex(l => parseLine(l).name === item);
    if (i < 0) continue;
    if (INFUSION[inf]?.kind === 'none') {
      takeItem(x.sheet.inventory, i, 1); // a replicated item (or the ring) is gone
      dropMissing(x);
    } else rename(x, item, baseName(item));
    ctx.log('act', msg('log.art.infusionEnds', { item }));
    return;
  }
}

function infuse(ctx: Ctx, c: Character, me: Token, opts: UseOpts): Result {
  if (ctx.state.combat) return refuse('err.art.fight');
  const [id, line, type] = pickOf(opts).split('|');
  const inf = INFUSION[id];
  if (!inf) return refuse('err.art.pickInfusion');
  if (!knownInfusions(c.sheet).includes(id)) return refuse('err.art.unknownInfusion');
  const st = statsOf(c), who = name(c);
  if (inf.level > clsLevel(c, 'artificer')) return refuse('err.art.infusionLevel', { n: inf.level });
  let made: string;
  if (inf.item) {
    made = ITEMS[inf.item].name;
    addItem(c.sheet.inventory, made);
    ctx.log('act', msg('log.art.replicated', { name: who, item: made, _inf: `infusion.${id}` }), { who });
  } else if (id === 'homunculus-servant') {
    const b = bring(ctx, c, me, homunculusId(c), homunculusSheet(c, st.spellAtk), true);
    if (typeof b === 'string') return b;
    made = b.id;
    ctx.log('act', msg('log.art.homunculus', { name: who }), { who });
  } else if (id === 'spell-refueling-ring') {
    made = 'Spell-refueling ring';
    addItem(c.sheet.inventory, made);
    ctx.log('act', msg('log.art.replicated', { name: who, item: made, _inf: `infusion.${id}` }), { who });
  } else {
    if (!line) return refuse('err.art.pickInfusion');
    if (!c.sheet.inventory.some(l => parseLine(l).name === line)) return refuse('err.noItem', { item: line });
    if (!fitsInfusion(inf, line)) return refuse('err.art.noItemFor', { item: line });
    if (id === 'resistant-armor' && !RESIST_TYPES.includes(type)) return refuse('err.art.pickInfusion');
    made = infusedName(inf, line, clsLevel(c, 'artificer'), id === 'resistant-armor' ? type : undefined);
    rename(c, line, made);
    ctx.log('act', msg('log.art.infused', { name: who, item: line, _inf: `infusion.${id}` }), { who });
  }
  // one infusion too many ends the oldest (a homunculus already replaced keeps its place: same id)
  const list = [...asList(picks(c).infused).filter(x => x !== `${id}|${made}`), `${id}|${made}`];
  while (list.length > infusedMax(c)) endInfusion(ctx, list.shift()!);
  picks(c).infused = list;
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast' });
  return { data: { infused: made, infusion: id, active: list.length, max: infusedMax(c) } };
}

/** Items a creature wears that carry the infusion (armor, helmet, boots...). */
const wears = (c: Character, inf: string) => Object.values(equipOf(c.sheet)).some(n => !!n && carries(n, inf));
/** Enhanced Arcane Focus: +1 (+2 for an "II" focus) to spell attacks while carried. */
function focusBonus(c: Character) {
  const n = c.sheet.inventory.map(l => parseLine(l).name).filter(x => carries(x, 'enhanced-arcane-focus'));
  return n.length ? (n.some(x => / II\)$/.test(x)) ? 2 : 1) : 0;
}

/* ------------------------------------------------------------ features */

export function use(ctx: Ctx, c: Character, me: Token, f: Feature, targets: Token[], opts: UseOpts = {}): Result {
  const s = ctx.state, who = name(c), st = statsOf(c), pick = pickOf(opts);
  switch (f.id) {
    case 'magical-tinkering': {
      const p = TINKER.includes(pick) ? pick : TINKER[0];
      ctx.log('act', msg('log.art.tinker', { name: who, _pick: `tinker.${p}` }), { who });
      return { data: { tinker: p } };
    }
    case 'infuse-item':
      return infuse(ctx, c, me, opts);
    case 'right-tool': {
      if (s.combat) return refuse('err.art.fight');
      if (!ARTISAN.includes(pick)) return refuse('err.art.pickTool');
      const old = String(c.sheet.choices?.['right-tool'] || '');
      const i = old ? c.sheet.inventory.findIndex(l => parseLine(l).name === old) : -1;
      if (i >= 0) takeItem(c.sheet.inventory, i, 1);
      const item = tr(EN, `prof.${pick}`); // inventory lines stay English (campaign content)
      addItem(c.sheet.inventory, item);
      picks(c)['right-tool'] = item;
      ctx.log('act', msg('log.art.tool', { name: who, item }), { who });
      return { data: { made: item } };
    }
    case 'flash-of-genius': {
      const r = target(ctx, targets.length ? targets : [me]);
      if (isRefusal(r)) return r;
      const far = tooFar(ctx, me, r.t, 30, f.name);
      if (far) return far;
      const n = Math.max(1, intMod(c));
      addCond(r.c, 'flash-of-genius');
      res(r.c)._flash = n;
      spendUse(c, f);
      ctx.log('act', msg('log.art.flashReady', { name: who, target: name(r.c), n }), { who });
      return { data: { target: name(r.c), bonus: n } };
    }
    case 'spell-storing-item': {
      if (s.combat) return refuse('err.art.fight');
      const k = pick.toLowerCase();
      if (!storeOptions(c.sheet).includes(k)) return refuse('err.art.pickSpell');
      picks(c)['spell-storing-item'] = k;
      ctx.log('act', msg('log.art.stored', { name: who, _sp: `sp.${k}`, n: Math.max(1, intMod(c)) }), { who });
      return { data: { stored: k } };
    }
    case 'experimental-elixir': {
      if (!ELIXIRS.includes(pick)) return refuse('err.art.pickElixir');
      if (!spendSlot(c)) return refuse('err.art.noSlotFor');
      addItem(c.sheet.inventory, ITEMS[`experimental-elixir-${pick}`].name);
      ctx.log('act', msg('log.art.elixir', { name: who, _elixir: `elixir.${pick}` }), { who });
      return { data: { elixir: pick } };
    }
    case 'arcane-armor': {
      if (!equipOf(c.sheet).body) return refuse('err.art.noArmor');
      const model = MODELS.includes(pick) ? pick : modelOf(c);
      Object.assign(picks(c), { 'armor-model': model, 'arcane-armor': 'on' });
      const m = intMod(c);
      c.sheet.attacks = c.sheet.attacks.filter(a => a.name !== 'Thunder Gauntlets' && a.name !== 'Lightning Launcher');
      c.sheet.attacks.push(model === 'guardian'
        ? { name: 'Thunder Gauntlets', bonus: st.prof + m, damage: `1d8${m ? signed(m) : ''} thunder` }
        : { name: 'Lightning Launcher', bonus: st.prof + m, damage: `1d6${m ? signed(m) : ''} lightning`, range: '90/300 ft' });
      ctx.log('act', msg('log.art.armorOn', { name: who, _model: `model.${model}` }), { who });
      return { data: { model } };
    }
    case 'defensive-field': {
      const n = clsLevel(c, 'artificer');
      c.sheet.hp.temp = Math.max(c.sheet.hp.temp, n);
      spendUse(c, f);
      ctx.log('act', msg('log.art.field', { name: who, n }), { who });
      return { data: { temp: n } };
    }
    case 'eldritch-cannon': {
      const kind = CANNONS.includes(pick) ? pick : CANNONS[0];
      if (res(c)._cannonFree) {
        const slot = spendSlot(c);
        if (!slot) return refuse('err.art.noSlotFor');
        ctx.log('act', msg('log.art.cannonSlot', { name: who, slot }), { who });
      } else res(c)._cannonFree = 1;
      removeChar(ctx, cannonId(c));
      const b = bring(ctx, c, me, cannonId(c), cannonSheet(c, kind), false);
      if (typeof b === 'string') return b;
      res(c)._cannonKind = CANNONS.indexOf(kind) + 1;
      ctx.log('act', msg('log.art.cannon', { name: who, _cannon: `cannon.${kind}` }), { who });
      return { data: { cannon: kind, hp: b.sheet.hp.cur } };
    }
    case 'cannon-flamethrower': {
      const cn = cannon(ctx, c, me);
      if (isRefusal(cn)) return cn;
      const at = opts.at || (targets[0] ? ([targets[0].x, targets[0].y] as [number, number]) : undefined);
      if (!at) return refuse('err.pickSquare');
      const hit = bodies(s).filter(x => x.c.id !== cn.b.id && !has(x.c, 'dead') && inArea(s, 'cone', 15, 'self', cn.t, at, x.t)).map(x => x.c);
      ctx.emit({ type: 'anim', token: cn.t.id, anim: 'cast', at });
      return { data: blast(ctx, c, 'Flamethrower', cannonDice(c), 'fire', hit) };
    }
    case 'cannon-force-ballista': {
      const cn = cannon(ctx, c, me);
      if (isRefusal(cn)) return cn;
      const r = target(ctx, targets);
      if (isRefusal(r)) return r;
      const d = gap(s, cn.t, r.t);
      if (d > 120) return refuse('err.art.cannonRange', { d, ft: 120 });
      const out = weaponAttack(ctx, cn.b, cn.t, { name: 'Force Ballista', bonus: st.spellAtk, damage: `${cannonDice(c)} force`, range: '120 ft' }, r.t);
      if (isRefusal(out)) return out;
      if ((out as { data?: { hit?: boolean } })?.data?.hit && !has(r.c, 'dead')) push(ctx, cn.t, r.t, 5);
      return out;
    }
    case 'cannon-protector': {
      const cn = cannon(ctx, c, me);
      if (isRefusal(cn)) return cn;
      const n = Math.max(0, rollEv(ctx, who, 'Protector', `1d8+${Math.max(1, intMod(c))}`).total);
      const got = bodies(s).filter(x => !isOut(x.c) && !hostile(x.c, c) && x.c.side === c.side && (x.c.id === cn.b.id || gap(s, cn.t, x.t) <= 10)).map(x => x.c);
      for (const x of got) x.sheet.hp.temp = Math.max(x.sheet.hp.temp, n);
      ctx.log('act', msg('log.art.protector', { names: got.map(name).join(', '), n }), { who });
      return { data: { temp: n, shielded: got.map(name) } };
    }
    case 'cannon-detonate': {
      const cn = cannon(ctx, c, me);
      if (isRefusal(cn)) return cn;
      const hit = bodies(s).filter(x => x.c.id !== cn.b.id && !has(x.c, 'dead') && gap(s, cn.t, x.t) <= 20).map(x => x.c);
      ctx.log('act', msg('log.art.detonate'), { who });
      const out = blast(ctx, c, 'Detonate', '3d8', 'force', hit);
      removeChar(ctx, cn.b.id);
      delete res(c)._cannonKind;
      return { data: out };
    }
    case 'steel-defender': {
      const old = s.characters[defenderId(c)];
      if (!old || has(old, 'dead') || old.sheet.hp.cur <= 0) {
        if (res(c)._sdFree) {
          const slot = spendSlot(c);
          if (!slot) return refuse('err.art.noSlotFor');
          ctx.log('act', msg('log.art.defenderSlot', { name: who, slot }), { who });
        } else res(c)._sdFree = 1;
      }
      const b = bring(ctx, c, me, defenderId(c), defenderSheet(c, st.spellAtk), true);
      if (typeof b === 'string') return b;
      ctx.log('act', msg('log.art.defender', { name: who, hp: b.sheet.hp.cur }), { who });
      return { data: { defender: b.id, hp: b.sheet.hp.cur } };
    }
    case 'defender-repair': {
      // run by the defender itself (its sheet names "Repair")
      const r = target(ctx, targets.length ? targets : [me]);
      if (isRefusal(r)) return r;
      if (r.c.id !== c.id && !/construct|object/i.test(r.c.sheet.race || '')) return refuse('err.art.notConstruct', { name: name(r.c) });
      const far = tooFar(ctx, me, r.t, adjFt(s), f.name);
      if (far) return far;
      const owner = c.owner ? s.characters[c.owner] : undefined;
      const n = Math.max(0, rollEv(ctx, who, 'Repair', `2d8+${statsOf(owner || c).prof}`).total);
      spendUse(c, f);
      ctx.log('act', msg('log.art.repair', { name: who, target: name(r.c) }), { who });
      heal(ctx, r.c, n, f.name);
      return { data: { target: name(r.c), healed: n } };
    }
    case 'arcane-jolt': {
      if (has(c, 'jolting')) {
        dropConds(c, x => x === 'jolting');
        ctx.log('act', msg('log.art.joltOff', { name: who }), { who });
        return { data: { jolt: false } };
      }
      addCond(c, 'jolting');
      ctx.log('act', msg('log.art.joltOn', { name: who }), { who });
      return { data: { jolt: true } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/* ------------------------------------------------------------ hooks */

/** Extra Attack (Armorer, Battle Smith 5). */
export function attacks(c: Character) {
  return hasFeature(c, 'extra-attack-armorer') || hasFeature(c, 'extra-attack-battle-smith') ? 2 : 1;
}

/** A magic weapon of an attack: catalog magic, a +N or an infusion. */
const magicWeapon = (a: { name: string; spell?: boolean }): ItemDef | undefined => {
  if (a.spell) return;
  const f = findItem(a.name);
  return f && f.def.type === 'weapon' && (f.magic || f.def.rarity || /\)\s*$/.test(a.name)) ? f.def : undefined;
};
/** Battle Ready: how much INT beats the ability the weapon's attack uses (0 when it doesn't). */
function readyGain(c: Character, d: ItemDef) {
  const ab = c.sheet.abilities, fin = !!d.props?.includes('finesse');
  const used = fin ? Math.max(mod(ab.str), mod(ab.dex)) : rangedOnly(d) ? mod(ab.dex) : mod(ab.str);
  return Math.max(0, mod(ab.int) - used);
}

/** Battle Ready (to hit), Thunder Gauntlets (a marked creature attacking someone else), Enhanced Arcane Focus,
 *  and the steel defender's Deflect Attack (taken by itself, like the paladin's Protection). */
export function attack(x: AttackInfo) {
  const { att, tgt, a, ctx } = x, s = ctx.state;
  const w = hasFeature(att, 'battle-ready') ? magicWeapon(a) : undefined;
  const gain = w ? readyGain(att, w) : 0;
  if (gain) x.bonus += `+${gain}`;
  const mark = att.conditions.find(k => k.startsWith('mark:thunder:'));
  if (mark && mark.split(':')[2] !== x.ttok.id) x.adv(-1, 'thunder-gauntlets');
  if (a.spell) {
    const n = focusBonus(att);
    if (n) x.bonus += `+${n}`;
  }
  const guard = bodies(s).find(b => b.c.id !== tgt.id && b.c.id !== att.id && hasFeature(b.c, 'defender-deflect') && !isOut(b.c) && hostile(b.c, att) && !hostile(b.c, tgt)
    && gap(s, b.t, x.ttok) <= adjFt(s) && s.combat?.economy[b.c.id]?.reaction);
  if (guard) {
    s.combat!.economy[guard.c.id].reaction = false;
    x.adv(-1, 'deflect-attack');
    ctx.log('act', msg('log.art.deflect', { name: name(guard.c), target: name(tgt) }), { who: name(guard.c) });
  }
}

let firearmFor: Id | undefined; // Arcane Firearm: the caster whose attack spell's first hit gets the d8
let savant: { c: Id; target: Id } | undefined; // Alchemical Savant: who a healing spell heals first

/** Battle Ready (damage), Lightning Launcher (once a turn), Thunder Gauntlets (the mark), Arcane Jolt, Arcane Firearm. */
export function hit(x: HitInfo) {
  const { att, a, ctx } = x, s = ctx.state;
  const w = hasFeature(att, 'battle-ready') ? magicWeapon(a) : undefined;
  const gain = w ? readyGain(att, w) : 0;
  if (gain) x.extra(`+${gain}`, 'battle-ready');
  if (a.name === 'Lightning Launcher' && hasFeature(att, 'lightning-launcher')) {
    const st = stamp(s);
    if (!s.combat || res(att)._llAt !== st) {
      res(att)._llAt = st;
      x.extra('+1d6', 'lightning-launcher');
    }
  }
  if (a.name === 'Thunder Gauntlets' && hasFeature(att, 'thunder-gauntlets')) addCond(x.tgt, `mark:thunder:${x.atok.id}`, ctx);
  // Arcane Jolt: the smith's magic weapon, or its steel defender
  const owner = att.owner ? s.characters[att.owner] : undefined;
  const smith = owner && att.id === defenderId(owner) ? owner : att;
  const jolt = FEAT.get('arcane-jolt')!;
  if (has(smith, 'jolting') && hasFeature(smith, 'arcane-jolt') && usesLeft(smith, jolt) > 0 && (smith !== att || magicWeapon(a))) {
    if (x.typed) x.typed('+2d6', 'force', 'arcane-jolt');
    else x.extra('+2d6', 'arcane-jolt');
    spendUse(smith, jolt);
    dropConds(smith, k => k === 'jolting');
  }
  if (a.spell && firearmFor === att.id) {
    firearmFor = undefined;
    x.extra('+1d8', 'arcane-firearm');
  }
}

/** An Experimental Elixir of Resilience: +1 AC. */
export function rolled(x: RolledInfo) {
  if (has(x.tgt, 'elixir-resilience')) x.ac += 1;
}

let concFor: Id | undefined; // Mind Sharpener: the creature rolling a concentration save right now

/** Flash of Genius (readied), Dampening Field (Stealth), Helm of Awareness (initiative), Mind Sharpener (marks a
 *  concentration save for `saved`). */
export function roll(x: RollInfo) {
  const { c } = x;
  if ((x.kind === 'check' || x.kind === 'save') && has(c, 'flash-of-genius')) {
    x.bonus += `+${c.resources?._flash || 1}`;
    dropConds(c, k => k === 'flash-of-genius');
    delete res(c)._flash;
  }
  if (x.kind === 'check' && x.key === 'stealth' && hasFeature(c, 'dampening-field') && arcaneOn(c)) x.adv(1, 'dampening-field');
  if (x.kind === 'init' && wears(c, 'helm-of-awareness')) x.adv(1, 'helm-of-awareness');
  if (x.kind === 'save') concFor = x.against?.includes('concentration') && wears(c, 'mind-sharpener') ? c.id : concFor === c.id ? undefined : concFor;
}

/** A failed save: Mind Sharpener keeps concentration (4 charges per long rest); Flash of Genius from an artificer
 *  within 30 ft (or itself) turns it into a success when its INT is enough, by itself (reaction + a use). */
export function saved(x: SavedInfo) {
  const s = x.ctx.state;
  if (concFor === x.c.id) {
    concFor = undefined;
    if ((x.c.resources?._mindSharp || 0) < 4) {
      res(x.c)._mindSharp = (x.c.resources?._mindSharp || 0) + 1;
      x.ctx.log('act', msg('log.art.mindSharpener', { name: name(x.c) }), { who: name(x.c) });
      return Math.max(x.total, x.dc);
    }
  }
  const me = tokenOfChar(s, x.c.id);
  if (!me) return x.total;
  const f = FEAT.get('flash-of-genius')!;
  for (const b of bodies(s)) {
    if (!hasFeature(b.c, 'flash-of-genius') || isOut(b.c) || b.c.side !== x.c.side || gap(s, b.t, me) > 30 || usesLeft(b.c, f) <= 0) continue;
    const eco = s.combat?.economy[b.c.id];
    if (eco && !eco.reaction) continue;
    const n = Math.max(1, intMod(b.c));
    if (x.total + n < x.dc) continue;
    spendUse(b.c, f);
    if (eco) eco.reaction = false;
    x.ctx.log('act', msg('log.art.flash', { name: name(b.c), target: name(x.c), n }), { who: name(b.c) });
    return x.total + n;
  }
  return x.total;
}

/** Resistant Armor: half damage of the armor's type. */
export function damaged(x: DamageInfo) {
  if (!x.type || x.amount <= 0) return x.amount;
  const body = equipOf(x.c.sheet).body;
  return body && carries(body, 'resistant-armor') && body.endsWith(`: ${x.type})`) ? resist(x) : x.amount;
}

/** The companions' condition immunities (charmed, exhausted, poisoned). */
export function immune(c: Character, cond: string) {
  return /-(steel-defender|homunculus|cannon)$/.test(c.id) && !!c.owner && ['charmed', 'exhausted', 'poisoned'].includes(cond);
}

/** Alchemical Savant (+INT on acid / fire / necrotic / poison damage spells, a healing spell heals more) and Arcane
 *  Firearm (+1d8: an attack spell's first hit, a save spell's damage). shortcut: no focus needed; cantrips with a
 *  save get no d8 (their dice scale with the level). */
export function casting(x: CastingInfo) {
  savant = undefined;
  firearmFor = undefined;
  const { c, key, ctx } = x, sp = x.sp;
  if (!levelOf(c, 'artificer') || !artSpell(c, key)) return;
  if (hasFeature(c, 'alchemical-savant')) {
    if (sp.kind === 'heal') savant = { c: c.id, target: (x.targets[0] && charOfToken(ctx.state, x.targets[0].id)?.id) || c.id };
    else if (sp.dmg && ['acid', 'fire', 'necrotic', 'poison'].includes(sp.type || '') && !sp.mod) x.sp = { ...x.sp, mod: true };
  }
  if (hasFeature(c, 'arcane-firearm') && sp.dmg && sp.kind !== 'heal') {
    if (sp.kind === 'atk') firearmFor = c.id;
    else if (sp.lvl > 0) x.sp = { ...x.sp, dmg: addDice(x.sp.dmg!, '1d8') };
  }
}

export function cast(x: CastInfo) {
  const sv = savant;
  savant = undefined;
  firearmFor = undefined;
  if (!sv || sv.c !== x.c.id) return;
  const t = x.ctx.state.characters[sv.target];
  if (!t || has(t, 'dead') || t.sheet.hp.cur >= t.sheet.hp.max) return;
  const n = Math.max(1, intMod(x.c));
  x.ctx.log('act', msg('log.art.savant', { n, target: name(t) }), { who: name(x.c) });
  heal(x.ctx, t, n, 'Alchemical Savant');
}

/** The cannon has no turn of its own; Thunder Gauntlets' marks and a readied jolt end at the artificer's next turn. */
export function turnStart(ctx: Ctx, c: Character) {
  const s = ctx.state, cb = s.combat, me = tokenOfChar(s, c.id);
  if (!cb || !levelOf(c, 'artificer')) return;
  const ct = tokenOfChar(s, cannonId(c));
  if (ct && cb.order.some(o => o.tokenId === ct.id)) {
    const cur = cb.order[cb.turn]?.tokenId;
    cb.order = cb.order.filter(o => o.tokenId !== ct.id);
    cb.turn = Math.max(0, cb.order.findIndex(o => o.tokenId === cur));
  }
  if (me) for (const x of Object.values(s.characters)) dropConds(x, k => k === `mark:thunder:${me.id}`);
  dropConds(c, k => k === 'jolting');
}

/** A long rest: the cannon is gone, the defender and the homunculus heal, an Alchemist brews its free elixirs
 *  (the old ones lose their magic). */
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  if (kind !== 'long' || !levelOf(c, 'artificer')) return;
  const s = ctx.state;
  if (s.characters[cannonId(c)]) removeChar(ctx, cannonId(c));
  for (const id of [defenderId(c), homunculusId(c)]) {
    const b = s.characters[id];
    if (!b || has(b, 'dead')) continue;
    b.sheet.hp.cur = b.sheet.hp.max;
    b.resources = {};
  }
  if (!hasFeature(c, 'experimental-elixir')) return;
  const inv = c.sheet.inventory, before = inv.length;
  c.sheet.inventory = inv.filter(l => !/^experimental elixir/i.test(parseLine(l).name));
  if (c.sheet.inventory.length < before) ctx.log('act', msg('log.art.elixirsFade', { name: name(c) }));
  const n = clsLevel(c, 'artificer') >= 15 ? 3 : clsLevel(c, 'artificer') >= 6 ? 2 : 1;
  for (let i = 0; i < n; i++) {
    const e = ELIXIRS[ctx.rng(6) - 1] || ELIXIRS[0];
    addItem(c.sheet.inventory, ITEMS[`experimental-elixir-${e}`].name);
    ctx.log('act', msg('log.art.elixir', { name: name(c), _elixir: `elixir.${e}` }), { who: name(c) });
  }
}
