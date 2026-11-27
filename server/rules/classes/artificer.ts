// Artificer behaviour (data: shared/classes/artificer.ts). Hooks: server/rules/classes.ts.
//
// Infusions rename the inventory line ("+1 Longsword (Enhanced Weapon)"), so the item rules do the rest; the
// effects no item carries are hooks here, found by the name: Resistant Armor (`damaged`), Mind Sharpener
// (`roll` + `saved` on concentration saves), Enhanced Arcane Focus (`attack`, spell attacks), Helm of Awareness
// (initiative). Companions (Steel Defender, Homunculus Servant, Eldritch Cannon) are characters owned by the
// artificer (Character.owner: its player plays them); the defender and the homunculus act right after it in a
// fight, the cannon has no turn of its own (the artificer's bonus action fires it).
// Levels 14-20: Fortified Position (a second cannon `<id>-cannon2`, both fire with one bonus action, half cover near them),
// Perfected Armor (Guardian pull at a creature's turn end, Infiltrator glow), Improved Defender, Chemical Mastery, Soul of
// Artifice (saves + attuned items, an infusion ends to stay at 1 HP). Magic Item Savant / Master: shared/magic.ts.
import {
  CANNONS, ELIXIRS, INFUSION, MODELS, RESIST_TYPES, TINKER, arcaneOn, baseName, cannonId, cannonSheet, carries, defenderId, defenderSheet,
  fitsInfusion, homunculusId, homunculusSheet, infusedMax, infusedName, knownInfusions, modelOf, storeOptions,
} from '../../../shared/classes/artificer.ts';
import { ARTISAN } from '../../../shared/backgrounds.ts';
import { alwaysPrepared, FEATURES, type Feature } from '../../../shared/classes/index.ts';
import { equipItem, equipOf, dropMissing, rangedOnly } from '../../../shared/equip.ts';
import { msg, tr } from '../../../shared/i18n/index.ts';
import { hasFeature, slotFor, used, usesLeft, clsLevel, levelOf, humanPlays } from '../../../shared/hotbar.ts';
import { addItem, findItem, ITEMS, parseLine, SLOTS, takeItem, type ItemDef } from '../../../shared/items.ts';
import { addDice, classSpells, mod, statsOf } from '../../../shared/spells.ts';
import type { Character, Id, Sheet, Token } from '../../../shared/types.ts';
import { charOfToken, refuse, scene, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { hooks, offerReaction, resist, sheetCost, spendUse, type AttackInfo, type CastInfo, type CastingInfo, type DamageInfo, type HitInfo, type RolledInfo, type RollInfo, type SavedInfo, type UseOpts } from '../classes.ts';
import { isRefusal, target, tooFar, weaponAttack } from '../combat.ts';
import { addCond, adjFt, bodies, cellsFor, damage, dropConds, freeAt, gap, has, heal, hostile, inArea, isOut, name, rollEv, saveRoll, signed, sizeSq, stamp } from '../core.ts';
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

/** Fortified Position (15): the second cannon's character id. */
const cannon2Id = (c: Character) => `${cannonId(c)}2`;
/** The artificer's cannons on the map (the first, then the second of Fortified Position). */
function cannonsOf(ctx: Ctx, c: Character) {
  const s = ctx.state;
  return [cannonId(c), cannon2Id(c)].map(id => s.characters[id]).filter(b => b && !isOut(b)).map(b => ({ b, t: tokenOfChar(s, b.id)! })).filter(x => x.t);
}
/** The artificer's cannons on the map within 60 ft (one bonus action fires them all), or why not. */
function cannons(ctx: Ctx, c: Character, me: Token): { b: Character; t: Token }[] | string {
  const all = cannonsOf(ctx, c);
  if (!all.length) return refuse('err.art.noCannon');
  const near = all.filter(x => gap(ctx.state, me, x.t) <= 60);
  if (!near.length) return refuse('err.art.cannonFar', { d: gap(ctx.state, me, all[0].t) });
  return near;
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
      removeChar(ctx, cannon2Id(c));
      const b = bring(ctx, c, me, cannonId(c), cannonSheet(c, kind), false);
      if (typeof b === 'string') return b;
      // Fortified Position: a second cannon with the same action and slot (shortcut: of the same kind)
      if (hasFeature(c, 'fortified-position')) bring(ctx, c, me, cannon2Id(c), cannonSheet(c, kind), false);
      res(c)._cannonKind = CANNONS.indexOf(kind) + 1;
      ctx.log('act', msg('log.art.cannon', { name: who, _cannon: `cannon.${kind}` }), { who });
      return { data: { cannon: kind, hp: b.sheet.hp.cur } };
    }
    case 'cannon-flamethrower': {
      const cns = cannons(ctx, c, me);
      if (isRefusal(cns)) return cns;
      const at = opts.at || (targets[0] ? ([targets[0].x, targets[0].y] as [number, number]) : undefined);
      if (!at) return refuse('err.pickSquare');
      const out = cns.map(cn => {
        const hit = bodies(s).filter(x => !cns.some(y => y.b.id === x.c.id) && !has(x.c, 'dead') && inArea(s, 'cone', 15, 'self', cn.t, at, x.t)).map(x => x.c);
        ctx.emit({ type: 'anim', token: cn.t.id, anim: 'cast', at });
        return blast(ctx, c, 'Flamethrower', cannonDice(c), 'fire', hit);
      });
      return { data: out.length === 1 ? out[0] : { cannons: out } };
    }
    case 'cannon-force-ballista': {
      const cns = cannons(ctx, c, me);
      if (isRefusal(cns)) return cns;
      const r = target(ctx, targets);
      if (isRefusal(r)) return r;
      const inRange = cns.filter(cn => gap(s, cn.t, r.t) <= 120);
      if (!inRange.length) return refuse('err.art.cannonRange', { d: gap(s, cns[0].t, r.t), ft: 120 });
      let out: Result | undefined;
      for (const cn of inRange) {
        if (has(r.c, 'dead') || !tokenOfChar(s, r.c.id)) break;
        const o = weaponAttack(ctx, cn.b, cn.t, { name: 'Force Ballista', bonus: st.spellAtk, damage: `${cannonDice(c)} force`, range: '120 ft' }, r.t);
        if (isRefusal(o)) return out || o;
        if ((o as { data?: { hit?: boolean } })?.data?.hit && !has(r.c, 'dead')) push(ctx, cn.t, r.t, 5);
        out ??= o;
      }
      return out!;
    }
    case 'cannon-protector': {
      const cns = cannons(ctx, c, me);
      if (isRefusal(cns)) return cns;
      const all: string[] = [];
      let n = 0;
      for (const cn of cns) {
        n = Math.max(0, rollEv(ctx, who, 'Protector', `1d8+${Math.max(1, intMod(c))}`).total);
        const got = bodies(s).filter(x => !isOut(x.c) && !hostile(x.c, c) && x.c.side === c.side && (x.c.id === cn.b.id || gap(s, cn.t, x.t) <= 10)).map(x => x.c);
        for (const x of got) x.sheet.hp.temp = Math.max(x.sheet.hp.temp, n);
        ctx.log('act', msg('log.art.protector', { names: got.map(name).join(', '), n }), { who });
        all.push(...got.map(name));
      }
      return { data: { temp: n, shielded: [...new Set(all)] } };
    }
    case 'cannon-detonate': {
      const cns = cannons(ctx, c, me);
      if (isRefusal(cns)) return cns;
      const cn = cns[cns.length - 1]; // the second cannon first: the first keeps the bar's cannon entries going
      const hit = bodies(s).filter(x => x.c.id !== cn.b.id && !has(x.c, 'dead') && gap(s, cn.t, x.t) <= 20).map(x => x.c);
      ctx.log('act', msg('log.art.detonate'), { who });
      const out = blast(ctx, c, 'Detonate', '3d8', 'force', hit);
      removeChar(ctx, cn.b.id);
      if (!cannonsOf(ctx, c).length) delete res(c)._cannonKind;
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
    case 'perfected-armor-guardian': {
      const tc = targets[0] && charOfToken(s, targets[0].id);
      if (!tc || !c.conditions.includes(`mark:pull:${tc.id}`)) return refuse('err.art.noTrigger'); // asked at the creature's turn end
      dropConds(c, k => k.startsWith('mark:pull:'));
      return { data: pull(ctx, c, me, tc) };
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
    // Improved Defender (15): the attacker takes 1d4 + INT force damage
    const smith = guard.c.owner ? s.characters[guard.c.owner] : undefined;
    if (smith && hasFeature(smith, 'improved-defender')) {
      const n = Math.max(0, rollEv(ctx, name(guard.c), 'Deflect Attack', `1d4+${Math.max(0, intMod(smith))}`).total);
      ctx.log('act', msg('log.art.deflectHurt', { target: name(att), n }), { who: name(guard.c) });
      damage(ctx, att, n, { type: 'force', by: guard.c.id });
    }
  }
  // Perfected Armor (Infiltrator): a glowing creature is easy to hit
  if (tgt.conditions.some(k => k.startsWith('mark:glow:'))) x.adv(1, 'glowing');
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
  // Perfected Armor (Infiltrator): the next hit on a glowing creature deals 1d6 lightning more; a launcher hit makes it glow
  if (x.tgt.conditions.some(k => k.startsWith('mark:glow:'))) {
    if (x.typed) x.typed('+1d6', 'lightning', 'glowing');
    else x.extra('+1d6', 'glowing');
    dropConds(x.tgt, k => k.startsWith('mark:glow:'));
  }
  if (a.name === 'Lightning Launcher' && hasFeature(att, 'perfected-armor-infiltrator') && arcaneOn(att)) addCond(x.tgt, `mark:glow:${x.atok.id}`, ctx);
  // Arcane Jolt: the smith's magic weapon, or its steel defender
  const owner = att.owner ? s.characters[att.owner] : undefined;
  const smith = owner && att.id === defenderId(owner) ? owner : att;
  const jolt = FEAT.get('arcane-jolt')!;
  if (has(smith, 'jolting') && hasFeature(smith, 'arcane-jolt') && usesLeft(smith, jolt) > 0 && (smith !== att || magicWeapon(a))) {
    const dice = hasFeature(smith, 'improved-defender') ? '+4d6' : '+2d6'; // Improved Defender (15)
    if (x.typed) x.typed(dice, 'force', 'arcane-jolt');
    else x.extra(dice, 'arcane-jolt');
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
  if (fortified(x.ctx, x.tgt)) x.ac += 2;
}

/** Fortified Position: the creature is an artillerist's ally (or the artillerist) within 10 ft of one of its cannons: half cover. */
function fortified(ctx: Ctx, t: Character) {
  const s = ctx.state, me = tokenOfChar(s, t.id);
  if (!me || /-cannon2?$/.test(t.id)) return false;
  return bodies(s).some(b => hasFeature(b.c, 'fortified-position') && b.c.side === t.side && !hostile(b.c, t) && cannonsOf(ctx, b.c).some(cn => gap(s, cn.t, me) <= 10));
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
  // Soul of Artifice: +1 to saves per attuned magic item; Fortified Position: half cover on DEX saves
  if (x.kind === 'save' && hasFeature(c, 'soul-of-artifice') && c.sheet.attuned?.length) x.bonus += `+${c.sheet.attuned.length}`;
  if (x.kind === 'save' && x.ability === 'dex' && fortified(x.ctx, c)) x.bonus += '+2';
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
  const c = x.c;
  let n = x.amount;
  if (n <= 0) return n;
  const body = equipOf(c.sheet).body;
  if (x.type && body && carries(body, 'resistant-armor') && body.endsWith(`: ${x.type})`)) n = resist(x, n);
  if (x.type && /acid|poison/.test(x.type) && hasFeature(c, 'chemical-mastery')) n = resist(x, n); // Chemical Mastery
  // Soul of Artifice: dropped to 0 (not killed outright): the reaction ends an infusion and the artificer stays at 1 HP
  // shortcut: taken by itself, the oldest infusion ends
  const hp = c.sheet.hp, cost = sheetCost(x), eco = x.ctx.state.combat?.economy[c.id];
  const list = asList(c.sheet.choices?.infused);
  if (hp.cur > 0 && cost.taken(n) >= hp.cur + hp.temp && cost.taken(n) - hp.cur - hp.temp < hp.max && list.length && eco?.reaction !== false && hasFeature(c, 'soul-of-artifice')) {
    const gone = list.shift()!;
    endInfusion(x.ctx, gone);
    picks(c).infused = list;
    if (eco) eco.reaction = false;
    x.ctx.log('act', msg('log.art.soul', { name: name(c), item: gone.slice(gone.indexOf('|') + 1) }), { who: name(c) });
    n = cost.leaving(Math.max(0, hp.cur + hp.temp - 1));
  }
  return n;
}

/** The companions' condition immunities (charmed, exhausted, poisoned). */
export function immune(c: Character, cond: string) {
  if (cond === 'poisoned' && hasFeature(c, 'chemical-mastery')) return true; // Chemical Mastery
  return /-(steel-defender|homunculus|cannon2?)$/.test(c.id) && !!c.owner && ['charmed', 'exhausted', 'poisoned'].includes(cond);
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
  for (const id of [cannonId(c), cannon2Id(c)]) {
    const ct = tokenOfChar(s, id);
    if (!ct || !cb.order.some(o => o.tokenId === ct.id)) continue;
    const cur = cb.order[cb.turn]?.tokenId;
    cb.order = cb.order.filter(o => o.tokenId !== ct.id);
    cb.turn = Math.max(0, cb.order.findIndex(o => o.tokenId === cur));
  }
  if (me) for (const x of Object.values(s.characters)) dropConds(x, k => k === `mark:thunder:${me.id}` || k === `mark:glow:${me.id}`);
  dropConds(c, k => k === 'jolting');
}

/** A long rest: the cannon is gone, the defender and the homunculus heal, an Alchemist brews its free elixirs
 *  (the old ones lose their magic). */
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  if (kind !== 'long' || !levelOf(c, 'artificer')) return;
  const s = ctx.state;
  for (const id of [cannonId(c), cannon2Id(c)]) if (s.characters[id]) removeChar(ctx, id);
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

/** Perfected Armor (Guardian): pulls a creature up to 25 ft closer (STR save against the spell DC), then strikes it with the
 *  Thunder Gauntlets when it ends up next to the armorer. Spends a use and the reaction. */
function pull(ctx: Ctx, c: Character, me: Token, tc: Character) {
  const s = ctx.state, t = tokenOfChar(s, tc.id), f = FEAT.get('perfected-armor-guardian')!;
  if (!t || isOut(tc)) return { pulled: 0 };
  spendUse(c, f);
  const eco = s.combat?.economy[c.id];
  if (eco) eco.reaction = false;
  const dc = statsOf(c).spellDc, sv = saveRoll(ctx, tc, 'str', undefined, dc), ok = sv >= dc;
  ctx.log('roll', msg('log.art.pullSave', { target: name(tc), sv, dc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
  if (ok) return { pulled: 0 };
  const before = gap(s, me, t);
  push(ctx, me, t, -25);
  const ft = Math.max(0, before - gap(s, me, t));
  ctx.log('act', msg('log.art.pull', { name: name(c), target: name(tc), ft }), { who: name(c) });
  const gauntlets = c.sheet.attacks.find(a => a.name === 'Thunder Gauntlets');
  if (gauntlets && gap(s, me, t) <= adjFt(s) && !has(tc, 'dead')) weaponAttack(ctx, c, me, gauntlets, t);
  return { pulled: ft };
}

/** A creature ends its turn: a Guardian armorer within 30 ft may pull it in (Perfected Armor). Online players are asked, the
 *  AI and NPCs use it on a hostile creature by themselves. */
export function turnEnd(ctx: Ctx, c: Character) {
  const s = ctx.state, t = tokenOfChar(s, c.id);
  if (!s.combat || !t || isOut(c) || sizeSq(s, t) > 3) return;
  const f = FEAT.get('perfected-armor-guardian')!;
  for (const b of bodies(s)) {
    const a = b.c;
    if (a.id === c.id || !hostile(a, c) || !hasFeature(a, f.id) || !arcaneOn(a) || isOut(a) || a.ask || usesLeft(a, f) <= 0) continue;
    if (s.combat.economy[a.id]?.reaction === false || gap(s, b.t, t) > 30 || gap(s, b.t, t) <= adjFt(s)) continue;
    if (humanPlays(s, a)) {
      dropConds(a, k => k.startsWith('mark:pull:'));
      a.conditions.push(`mark:pull:${c.id}`);
      offerReaction(ctx, a, f.id, c);
    } else pull(ctx, a, b.t, c);
    return;
  }
}
