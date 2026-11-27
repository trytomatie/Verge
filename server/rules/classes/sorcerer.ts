// Sorcerer behaviour (data: shared/classes/sorcerer.ts). Hooks: server/rules/classes.ts.
// Font of Magic / Flexible Casting (bar features, `item` = slot level), Metamagic (the `meta` cast option:
// `entry` changes the bar entry, `casting` checks, pays and bends the spell, `spare` / `roll` / the dice do
// the rest), Tides of Chaos and the Wild Magic Surge table (automated where the engine can, else narrated).
// Level 6: Elemental Affinity (CHA onto ancestor-type spell damage, resistance for a point) and Bend Luck
// (readied +-1d4 on a creature's next roll this turn; NPC / AI wild sorcerers use it by themselves).
// Levels 14-20: Dragon Wings, Draconic Presence (a concentration aura effect), Controlled Chaos, Spell Bombardment (the
// dice wrapper in `casting`), Sorcerous Restoration (rest).
import { FEATURES, type Feature } from '../../../shared/classes/index.ts';
import { METAMAGIC, PRESENCE, SLOT_COST, ancestryType, metaCost, metaFits, metaKnown, pointsLeft, wearsArmor } from '../../../shared/classes/sorcerer.ts';
import { msg } from '../../../shared/i18n/index.ts';
import { hasFeature, slotFor, used, humanPlays, clsLevel } from '../../../shared/hotbar.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { SPELLS, mod, speedOf, statsOf } from '../../../shared/spells.ts';
import type { Character, Token } from '../../../shared/types.ts';
import { charOfToken, newId, refuse, tokenOfChar, type Ctx, type Result } from '../../table.ts';
import { resist, spendUse, type AttackInfo, type CastInfo, type CastingInfo, type DamageInfo, type RolledInfo, type RollInfo, type SpareInfo, type UseOpts } from '../classes.ts';
import { isRefusal, target } from '../combat.ts';
import { addCond, bodies, dropConds, freeAt, ftPer, gap, has, heal, hostile, isOut, name, rollEv, saveRoll, settle, stamp, type Hit } from '../core.ts';
import { activeOf, endConcentration, endEffect } from '../spells.ts';

const PRESENCE_FX = 'draconic presence'; // the concentration effect of Draconic Presence (its failed creatures are its targets)

const metaList = (m: unknown) => (Array.isArray(m) ? [...new Set(m.map(String))] : []);
const chaMod = (c: Character) => Math.max(1, mod(c.sheet.abilities.cha));
/** A damaging spell of the Draconic sorcerer's ancestor type (Elemental Affinity). */
const affine = (c: Character, key: string) => {
  const sp = SPELLS[key], type = hasFeature(c, 'elemental-affinity') ? ancestryType(c) : '';
  return !!type && !!sp?.dmg && sp.type === type && ['atk', 'save', 'area', 'auto'].includes(sp.kind);
};
const font = () => FEATURES.find(f => f.id === 'font-of-magic')!;
const spendSlot = (c: Character, l: number, n = 1) => void ((c.resources ??= {})[`slot${l}`] = used(c, `slot${l}`) + n);

/* --------------------------------------------------------------- features */

export function use(ctx: Ctx, c: Character, _me: Token, f: Feature, targets: Token[], opts: UseOpts): Result {
  const who = name(c), max = statsOf(c).slotsMax;
  switch (f.id) {
    case 'font-of-magic': {
      // sorcery points -> a spell slot (it may go over the table; a long rest clears it with the counts)
      const slot = Number(opts.item ?? 1);
      if (!(slot >= 1 && slot <= 5) || !Number.isInteger(slot)) return refuse('err.sorcSlotLevel');
      if (!max[slot - 1]) return refuse('err.sorcNoSlotKind', { slot }); // the PHB's minimum levels for 4th / 5th slots (7 / 9) are when the table brings them
      const n = SLOT_COST[slot], left = pointsLeft(c);
      if (n > left) return refuse('err.sorcPoints', { slot, n, left });
      spendUse(c, f, n);
      spendSlot(c, slot, -1);
      ctx.log('act', msg('log.toSlot', { n, slot }), { who });
      return { data: { slot, points: pointsLeft(c) } };
    }
    case 'flexible-casting': {
      // a spell slot -> sorcery points (never above the maximum)
      const slot = opts.item !== undefined ? Number(opts.item) : max.findIndex((m, i) => m - used(c, `slot${i + 1}`) > 0) + 1;
      if (!(slot >= 1 && slot <= 9) || !Number.isInteger(slot)) return refuse('err.sorcSlotLevel');
      if ((max[slot - 1] || 0) - used(c, `slot${slot}`) <= 0) return refuse('err.sorcNoSlot', { slot });
      const n = Math.min(slot, used(c, 'font-of-magic'));
      if (!n) return refuse('err.sorcFull');
      spendSlot(c, slot);
      (c.resources ??= {})['font-of-magic'] = used(c, 'font-of-magic') - n;
      ctx.log('act', msg('log.toPoints', { slot, n }), { who });
      return { data: { slot, points: pointsLeft(c) } };
    }
    case 'tides-of-chaos':
      addCond(c, 'tides', ctx);
      spendUse(c, f);
      ctx.log('act', msg('log.tides'), { who });
      return { data: { done: f.id } };
    case 'elemental-affinity': {
      // right after an ancestor-type spell (cast hook sets _affinity, gone at the next turn start)
      if (!c.resources?._affinity) return refuse('err.affinityNone');
      if (pointsLeft(c) < 1) return refuse('err.affinityPoints');
      spendUse(c, font());
      delete c.resources._affinity;
      timed(ctx, c, 'affinity-resist', 600); // an hour; a rest ends it too
      ctx.log('act', msg('log.affinity', { type: ancestryType(c) }), { who });
      return { data: { resist: ancestryType(c) } };
    }
    case 'dragon-wings': {
      if (has(c, 'dragon-wings')) {
        dropConds(c, y => y === 'dragon-wings');
        ctx.log('act', msg('log.wingsOff'), { who });
        return { data: { wings: false } };
      }
      if (wearsArmor(c)) return refuse('err.wingsArmor');
      addCond(c, 'dragon-wings', ctx);
      ctx.log('act', msg('log.wingsOn'), { who });
      return { data: { wings: true, fly: speedOf(c) } };
    }
    case 'draconic-presence': {
      const left = pointsLeft(c);
      if (left < 5) return refuse('err.presencePoints', { left });
      const kind = PRESENCE.includes(String(opts.item)) ? String(opts.item) : 'fear';
      spendUse(c, font(), 5);
      endConcentration(ctx, c); // it takes your concentration
      (c.effects ??= []).push({ id: newId('e'), spell: PRESENCE_FX, slot: 0, left: 10, targets: [], conc: true, conds: [kind === 'charm' ? 'charmed' : 'frightened'] });
      addCond(c, 'concentrating');
      ctx.log('act', msg('log.presence', { _kind: `presence.${kind}` }), { who });
      return { data: { aura: kind } };
    }
    case 'bend-luck': {
      const r = target(ctx, targets);
      if (isRefusal(r)) return r;
      if (r.c.id === c.id) return refuse('err.bendSelf');
      const left = pointsLeft(c);
      if (left < 2) return refuse('err.bendPoints', { left });
      spendUse(c, font(), 2);
      (r.c.resources ??= {})._bend = hostile(c, r.c) ? -1 : 1;
      ctx.log('act', msg('log.bendReady', { target: name(r.c) }), { who });
      return { data: { bend: name(r.c), sign: r.c.resources._bend } };
    }
  }
  return refuse('err.featPassive', { name: f.name });
}

/* --------------------------------------------------------------- metamagic */

/** A cast in progress (keyed by the action's ctx: a refused cast leaves nothing behind). */
interface Cast {
  c: Character;
  key: string;
  save?: string;
  careful: number; // friendly creatures still to spare (Careful Spell)
  heighten?: string; // creature id with disadvantage on its first save; '' = the first foe that saves
  allDis: boolean; // Wild Magic 21-22: every save has disadvantage
  empower: number; // damage dice still to reroll
  max: boolean; // Wild Magic 33-34: damage dice roll their maximum
  bomb: boolean; // Spell Bombardment still to come this cast
  restore?: () => void;
}
const CASTS = new WeakMap<Ctx, Cast>();

/** Quickened Spell (and Wild Magic 27-28) make it a bonus action; Distant Spell doubles the reach to walk to. */
export function entry(ctx: Ctx, c: Character, e: HotbarEntry, a: { meta?: unknown }) {
  // Wild Magic 81-82: the extra action (the cast that surged spends its own action after the surge)
  const eco = ctx.state.combat?.economy[c.id];
  if (has(c, 'surge-action') && e.cost === 'action' && eco && !eco.action) {
    eco.action = true;
    dropConds(c, y => y === 'surge-action');
  }
  if (e.kind !== 'spell') return;
  const meta = metaList(a.meta);
  if (e.cost === 'action' && (meta.includes('quickened') || has(c, 'surge-quick'))) e.cost = 'bonus';
  if (meta.includes('distant') && e.rangeFt) e.rangeFt = e.rangeFt <= 5 ? 30 : e.rangeFt * 2;
}

/** Checks and pays the Metamagic, bends the spell for this cast, arms the dice and save hooks. */
export function casting(x: CastingInfo): string | void {
  const { ctx, c, sp } = x;
  const meta = metaList(x.meta);
  const dis = has(c, 'surge-dis') && !!sp.save;
  const max = has(c, 'surge-max') && !!sp.dmg && !!sp.type && sp.kind !== 'heal';
  // Elemental Affinity: the spell adds the casting (CHA) modifier to its damage.
  // shortcut: rays and twinned targets each get it (the PHB: one damage roll), fine for the few multi-roll spells
  const aff = affine(c, x.key) && !sp.mod;
  // Spell Bombardment: once a turn (out of a fight: each spell)
  const now = ctx.state.combat ? stamp(ctx.state) : undefined;
  const bomb = !!sp.dmg && sp.kind !== 'heal' && hasFeature(c, 'spell-bombardment') && (now === undefined || c.resources?._bombAt !== now);
  if (!meta.length && !dis && !max && !aff && !bomb) return;
  const copy = { ...sp, ...(aff ? { mod: true } : {}) };
  const cast: Cast = { c, key: x.key, save: sp.save, careful: 0, allDis: dis, empower: 0, max, bomb };
  if (meta.length) {
    const known = metaKnown(c); // a sorcerer's picks and Metamagic Adept's
    const bad = meta.find(m => !METAMAGIC.includes(m) || !known.includes(m));
    if (bad) return refuse('err.metaUnknown', { id: bad });
    if (meta.length > 2 || (meta.length === 2 && !meta.includes('empowered'))) return refuse('err.metaOne');
    const slot = x.slot ?? (slotFor(c, sp.lvl) || sp.lvl);
    const unfit = meta.find(m => !metaFits(m, sp, slot, clsLevel(c, 'sorcerer')));
    if (unfit) return refuse('err.metaFit', { _meta: `meta.${unfit}` });
    const n = meta.reduce((t, m) => t + metaCost(m, sp.lvl), 0), left = pointsLeft(c);
    const names = meta.map(m => `meta.${m}`).join(',');
    if (n > left) return refuse('err.metaPoints', { _meta: names, n, left });
    for (const m of meta) {
      if (m === 'careful') cast.careful = chaMod(c);
      if (m === 'empowered') cast.empower = chaMod(c);
      if (m === 'extended') copy.rounds = sp.rounds * 2;
      if (m === 'distant') {
        copy.range = (sp.range || 0) <= 5 ? 30 : sp.range! * 2;
        addCond(c, 'distant', ctx); // rangeOf (ClassDef.spellRange) reads it during the cast
      }
      if (m === 'heightened') cast.heighten = (x.targets[0] && charOfToken(ctx.state, x.targets[0].id)?.id) || '';
      if (m === 'twinned') {
        if (x.targets.length !== 2 || x.targets[0].id === x.targets[1].id) return refuse('err.twinTwo');
        Object.assign(copy, { count: 2, beams: false, up: sp.up && { ...sp.up, count: 0 } });
      }
      // quickened: the bar entry's cost (entry); subtle: no components to see (narrative)
    }
    spendUse(c, font(), n);
    ctx.log('act', msg('log.metamagic', { _meta: names, n }), { who: name(c) });
  }
  if (dis) dropConds(c, y => y === 'surge-dis');
  if (max) dropConds(c, y => y === 'surge-max');
  if (cast.empower || cast.max || cast.bomb) {
    // shortcut: rerolls / maximises every die of the spell's damage size during the cast (a Bless d4 on a
    // d4 spell too); Empowered rerolls dice at or below half, the player can't pick. Upgrade with tagged rolls.
    // Spell Bombardment's extra die is added to the die that rolled its maximum (the total is right, the die shows more).
    const faces = Number(/d(\d+)/.exec(sp.dmg || '')?.[1]), base = ctx.rng;
    ctx.rng = sides => {
      if (sides !== faces) return base(sides);
      let v = cast.max ? sides : base(sides);
      if (!cast.max && cast.empower > 0 && v <= sides / 2) {
        cast.empower--;
        v = base(sides);
      }
      if (!cast.bomb || v !== sides) return v;
      cast.bomb = false;
      if (now !== undefined) (c.resources ??= {})._bombAt = now;
      ctx.log('act', msg('log.bombard', { sides }), { who: name(c) });
      return v + base(sides);
    };
    cast.restore = () => void (ctx.rng = base);
  }
  x.sp = copy;
  CASTS.set(ctx, cast);
}

/** Careful Spell: friendly creatures (you too) succeed without rolling, up to CHA mod of them. */
export function spare(x: SpareInfo) {
  const cast = CASTS.get(x.ctx);
  if (!cast || cast.c !== x.c || cast.key !== x.key) return;
  for (const y of x.chars) {
    if (cast.careful <= 0) break;
    if (hostile(x.c, y)) continue;
    x.spare(y.id, false);
    cast.careful--;
  }
}

/** After a cast: the dice and range go back to normal; a wild sorcerer's 1st+ level spell may surge. */
export function cast(x: CastInfo) {
  const { ctx, c } = x;
  const st = CASTS.get(ctx);
  if (st && st.c === c) {
    st.restore?.();
    CASTS.delete(ctx);
    dropConds(c, y => y === 'distant');
  }
  if (affine(c, x.key)) (c.resources ??= {})._affinity = 1; // Elemental Affinity's resistance may follow
  if (!hasFeature(c, 'wild-magic-surge') || !SPELLS[x.key]?.lvl) return;
  const who = name(c);
  if (used(c, 'tides-of-chaos')) {
    // Tides of Chaos comes back with a surge (the DM's call in the PHB; Verge always calls it)
    c.resources!['tides-of-chaos'] = 0;
    ctx.log('act', msg('log.tidesBack'), { who });
    return surge(ctx, c);
  }
  const n = rollEv(ctx, who, 'Wild Magic', '1d20').total;
  if (n === 1) surge(ctx, c);
  else ctx.log('roll', msg('log.surgeCalm', { n }), { who });
}

/* ------------------------------------------------------------ passive hooks */

/** Tides of Chaos: advantage on the next attack. */
export function attack(x: AttackInfo) {
  if (!has(x.att, 'tides')) return;
  x.adv(1, 'tides');
  dropConds(x.att, y => y === 'tides');
}

/** Tides of Chaos, the third eye (Perception), Heightened Spell and Wild Magic 21-22 (saves against the cast). */
export function roll(x: RollInfo) {
  if (has(x.c, 'tides')) {
    x.adv(1, 'tides');
    dropConds(x.c, y => y === 'tides');
  }
  if (x.kind === 'check' && x.key === 'perception' && has(x.c, 'third-eye')) x.adv(1, 'third eye');
  const bend = x.kind !== 'init' && x.c.resources?._bend;
  if (bend) {
    // a readied Bend Luck (shortcut: added before the d20, not after it like the PHB's reaction)
    delete x.c.resources!._bend;
    x.bonus += `${bend > 0 ? '+' : '-'}1d4`;
    x.ctx.log('act', msg('log.bend', { target: name(x.c), n: `${bend > 0 ? '+' : '-'}d4` }));
  }
  const cast = CASTS.get(x.ctx);
  if (!cast || x.kind !== 'save' || x.c === cast.c || x.ability !== cast.save) return;
  if (cast.allDis) x.adv(-1, 'wild magic');
  if (cast.heighten !== undefined && (cast.heighten === x.c.id || (cast.heighten === '' && hostile(cast.c, x.c)))) {
    x.adv(-1, 'heightened');
    cast.heighten = undefined;
  }
}

const STUCK = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'potted-plant'];
/** A player at the table decides for their own sorcerer (from the bar); NPCs and the AI's decide at once. */
const atTable = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);

/** Bend Luck: a readied one on the attacker's roll; an NPC / AI wild sorcerer turns a foe's hit on a friend
 *  into a miss when 1d4 can do it. */
export function rolled(x: RolledInfo) {
  const { ctx, att, tgt } = x;
  const bend = att.resources?._bend;
  if (bend) {
    delete att.resources!._bend;
    const n = rollEv(ctx, name(att), 'Bend Luck', '1d4').total * bend;
    x.total += n;
    ctx.log('act', msg('log.bend', { target: name(att), n: n > 0 ? `+${n}` : n }));
  }
  if (x.nat === 1 || x.nat >= x.critOn || x.total < x.ac || x.total - 4 >= x.ac) return;
  for (const b of bodies(ctx.state)) {
    const s = b.c, eco = ctx.state.combat?.economy[s.id];
    if (!hasFeature(s, 'bend-luck') || atTable(ctx, s) || isOut(s) || STUCK.some(y => has(s, y)) || eco?.reaction === false) continue;
    if (!hostile(s, att) || hostile(s, tgt) || pointsLeft(s) < 2 || gap(ctx.state, b.t, x.atok) > 60) continue;
    const n = rollEv(ctx, name(s), 'Bend Luck', '1d4').total;
    x.total -= n;
    spendUse(s, font(), 2);
    if (eco) eco.reaction = false;
    ctx.log('act', msg('log.bend', { target: name(att), n: -n }), { who: name(s) });
    break;
  }
}

/** Wild Magic: resistance to everything (71-72), the potted plant (41-42), piercing vulnerability (95-96);
 *  Elemental Affinity's resistance (not on top of another one). */
export function damaged(x: DamageInfo) {
  let n = x.amount;
  if (has(x.c, 'surge-resist') || (has(x.c, 'affinity-resist') && !!x.type && x.type.includes(ancestryType(x.c)))) n = resist(x, n);
  if (has(x.c, 'potted-plant')) n *= 2;
  if (has(x.c, 'pierce-vulnerable') && /pierc/.test(x.type || '')) n *= 2;
  return n;
}

/** Draconic Presence: a hostile creature that starts its turn within 60 ft of the sorcerer saves (WIS) or is charmed /
 *  frightened until the aura ends; one that saves is immune for a day (until the sorcerer's long rest). */
function presence(ctx: Ctx, c: Character) {
  const s = ctx.state, me = tokenOfChar(s, c.id);
  if (!me || isOut(c)) return;
  for (const w of Object.values(s.characters)) {
    const e = w.id !== c.id ? activeOf(w, PRESENCE_FX) : undefined;
    const wt = e && tokenOfChar(s, w.id);
    if (!e || !wt || e.targets.includes(c.id) || w.resources?.[`presence:${c.id}`] || !hostile(w, c) || gap(s, wt, me) > 60) continue;
    const cond = e.conds?.[0] || 'frightened', dc = statsOf(w).spellDc, sv = saveRoll(ctx, c, 'wis', [cond], dc);
    const ok = sv >= dc;
    ctx.log('roll', msg('log.presenceSave', { target: name(c), sv, dc, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(w) });
    if (ok) (w.resources ??= {})[`presence:${c.id}`] = 1;
    else if (addCond(c, cond, ctx)) e.targets.push(c.id);
  }
}

export function turnStart(ctx: Ctx, c: Character) {
  presence(ctx, c);
  if (c.resources?._affinity) delete c.resources._affinity;
  if (has(c, 'potted-plant')) dropConds(c, y => y === 'potted-plant' || y === 'incapacitated');
  if (has(c, 'surge-regen')) heal(ctx, c, 5, 'Wild Magic');
  if (has(c, 'surging')) surge(ctx, c, true);
}

/** Wild Magic effects counted in turns (`_t:<condition>` in resources, ticking at the creature's turn end). */
export function turnEnd(ctx: Ctx, c: Character) {
  dropConds(c, y => y === 'surge-action');
  for (const x of Object.values(ctx.state.characters)) if (x.resources?._bend) delete x.resources._bend; // Bend Luck lasts this turn
  for (const k of Object.keys(c.resources || {})) {
    if (!k.startsWith('_t:') || --c.resources![k] > 0) continue;
    delete c.resources![k];
    dropConds(c, y => y === k.slice(3));
  }
}

// shortcut: minute-long surge effects only tick in a fight (no fight-end hook for classes); a rest ends them
const TEMP = ['tides', 'surging', 'surge-regen', 'third-eye', 'surge-quick', 'spectral-shield', 'surge-resist', 'pierce-vulnerable', 'potted-plant', 'surge-dis', 'surge-max', 'distant', 'surge-action', 'affinity-resist'];
export function rest(ctx: Ctx, c: Character, kind: 'short' | 'long') {
  // Sorcerous Restoration: 4 sorcery points back after a short rest
  if (kind === 'short' && used(c, 'font-of-magic') && hasFeature(c, 'sorcerous-restoration')) {
    const n = Math.min(4, used(c, 'font-of-magic'));
    c.resources!['font-of-magic'] -= n;
    ctx.log('act', msg('log.restoration', { n }), { who: name(c) });
  }
  dropConds(c, y => TEMP.includes(y));
  const aura = activeOf(c, PRESENCE_FX); // a minute: over after any rest
  if (aura) endEffect(ctx, c, aura, true);
  if (c.resources) for (const k of ['_affinity', '_bend']) delete c.resources[k];
  for (const k of Object.keys(c.resources || {})) if (k.startsWith('_t:')) delete c.resources![k];
}

/* ------------------------------------------------------- wild magic surge */

const timed = (ctx: Ctx, c: Character, cond: string, turns: number) => {
  if (addCond(c, cond, ctx)) (c.resources ??= {})[`_t:${cond}`] = turns; // not on a creature immune to it
};

/** Living creatures within `ft` of c, nearest first (c itself only with `self`). */
function around(ctx: Ctx, c: Character, ft: number, self = false): Character[] {
  const me = tokenOfChar(ctx.state, c.id);
  if (!me) return self ? [c] : [];
  return bodies(ctx.state)
    .filter(b => !has(b.c, 'dead') && (b.c.id === c.id ? self : gap(ctx.state, me, b.t) <= ft))
    .sort((a, b) => gap(ctx.state, me, a.t) - gap(ctx.state, me, b.t))
    .map(b => b.c);
}
const foes = (ctx: Ctx, c: Character, ft: number) => around(ctx, c, ft).filter(x => hostile(c, x));

/** A save-or-suffer burst around the sorcerer (fireball, grease) at the spell save DC. */
function burst(ctx: Ctx, c: Character, list: Character[], ab: 'dex', dice: string, type: string | undefined, cond?: string) {
  const dc = statsOf(c).spellDc;
  const rolled = dice ? rollEv(ctx, name(c), 'Wild Magic', dice).total : 0;
  const hits: Hit[] = list.map(x => {
    const ok = saveRoll(ctx, x, ab, cond ? [cond] : undefined, dc) >= dc;
    return { char: x.id, damage: ok ? Math.floor(rolled / 2) : rolled, type, cond: ok ? undefined : cond, by: c.id };
  });
  settle(ctx, `${name(c)}: Wild Magic`, hits);
}

/** The d100 table, two numbers per entry (1 = 01-02 ... 50 = 99-00); entries not listed are narrated. */
const SURGE: Record<number, (ctx: Ctx, c: Character) => void> = {
  1: (ctx, c) => timed(ctx, c, 'surging', 10),
  4: (ctx, c) => burst(ctx, c, around(ctx, c, 20, true), 'dex', '8d6', 'fire'),
  5: (ctx, c) => {
    const t = foes(ctx, c, 120)[0];
    if (!t) return;
    const each = rollEv(ctx, name(c), 'Wild Magic (each dart)', '1d4+1').total;
    settle(ctx, `${name(c)}: Wild Magic`, [{ char: t.id, damage: each * 7, type: 'force', by: c.id }]);
  },
  6: (ctx, c) => void rollEv(ctx, name(c), 'Wild Magic (inches)', '1d10'),
  8: (ctx, c) => timed(ctx, c, 'surge-regen', 10),
  10: (ctx, c) => burst(ctx, c, around(ctx, c, 5, true), 'dex', '', undefined, 'prone'),
  11: (ctx, c) => addCond(c, 'surge-dis', ctx),
  13: (ctx, c) => timed(ctx, c, 'third-eye', 10),
  14: (ctx, c) => timed(ctx, c, 'surge-quick', 10),
  15: (ctx, c) => {
    const me = tokenOfChar(ctx.state, c.id);
    if (!me) return;
    const r = Math.floor(60 / ftPer(ctx.state)), spots: [number, number][] = [];
    for (let y = me.y - r; y <= me.y + r; y++) for (let x = me.x - r; x <= me.x + r; x++) if (x >= 0 && y >= 0 && (x !== me.x || y !== me.y) && freeAt(ctx.state, x, y, me.size, me.id)) spots.push([x, y]);
    if (!spots.length) return;
    const [x, y] = spots[ctx.rng(spots.length) - 1];
    ctx.emit({ type: 'fx', fx: 'misty step', from: me.id, at: [x, y] });
    Object.assign(me, { x, y });
    ctx.log('act', msg('log.surgeTeleport'), { who: name(c) });
  },
  17: (ctx, c) => addCond(c, 'surge-max', ctx),
  18: (ctx, c) => void rollEv(ctx, name(c), 'Wild Magic (years)', '1d10'),
  20: (ctx, c) => heal(ctx, c, rollEv(ctx, name(c), 'Wild Magic', '2d10').total, 'Wild Magic'),
  21: (ctx, c) => {
    addCond(c, 'potted-plant', ctx);
    addCond(c, 'incapacitated', ctx);
  },
  26: (ctx, c) => timed(ctx, c, 'spectral-shield', 10),
  30: (ctx, c) => {
    const max = statsOf(c).slotsMax;
    const slot = max.findIndex((_m, i) => used(c, `slot${i + 1}`) > 0) + 1;
    if (!slot) return;
    spendSlot(c, slot, -1);
    ctx.log('act', msg('log.surgeSlot', { slot }), { who: name(c) });
  },
  33: (ctx, c) => {
    const list = foes(ctx, c, 30).slice(0, 3);
    if (!list.length) return;
    const n = rollEv(ctx, name(c), 'Wild Magic', '4d10').total;
    settle(ctx, `${name(c)}: Wild Magic`, list.map(x => ({ char: x.id, damage: n, type: 'lightning', by: c.id })));
  },
  34: (ctx, c) => {
    if (around(ctx, c, 1e9).length) timed(ctx, c, 'frightened', 2); // until the end of your next turn
  },
  36: (ctx, c) => timed(ctx, c, 'surge-resist', 10),
  37: (ctx, c) => {
    const list = around(ctx, c, 60);
    if (list.length) settle(ctx, `${name(c)}: Wild Magic`, [{ char: list[ctx.rng(list.length) - 1].id, damage: 0, cond: 'poisoned' }]);
  },
  41: (ctx, c) => void (ctx.state.combat && addCond(c, 'surge-action', ctx)), // used by `entry`, gone at the turn end
  42: (ctx, c) => {
    const list = around(ctx, c, 30);
    if (!list.length) return;
    const hits = list.map(x => ({ char: x.id, damage: rollEv(ctx, name(c), `Wild Magic -> ${name(x)}`, '1d10').total, type: 'necrotic', by: c.id }));
    settle(ctx, `${name(c)}: Wild Magic`, hits);
    heal(ctx, c, hits.reduce((t, h) => t + h.damage, 0), 'Wild Magic');
  },
  45: (ctx, c) => addCond(c, 'invisible', ctx),
  48: (ctx, c) => around(ctx, c, 30, true).forEach(x => timed(ctx, x, 'pierce-vulnerable', 10)),
  50: (ctx, c) => {
    (c.resources ??= {})['font-of-magic'] = 0;
    ctx.log('act', msg('log.surgePoints'), { who: name(c) });
  },
};

/** Surge entries that hurt the sorcerer (Controlled Chaos avoids them): the fireball on you, confusion on you, grease,
 *  the potted plant, silence, fright, the sheep, piercing vulnerability. */
const SELF_HARM = [4, 7, 10, 21, 25, 34, 39, 48];

/** Rolls the Wild Magic Surge table and applies the entry. `again`: 01-02 is rerolled (it is already running). */
export function surge(ctx: Ctx, c: Character, again = false) {
  const once = () => {
    let n = 0;
    do n = rollEv(ctx, name(c), 'Wild Magic Surge', '1d100').total;
    while (again && Math.ceil(n / 2) === 1);
    return n;
  };
  let n = once();
  if (hasFeature(c, 'controlled-chaos')) {
    // Controlled Chaos: two rolls, the player picks. shortcut: the engine keeps the one that doesn't hurt the sorcerer
    const b = once(), keep = SELF_HARM.includes(Math.ceil(n / 2)) && !SELF_HARM.includes(Math.ceil(b / 2)) ? b : n;
    ctx.log('act', msg('log.chaos', { a: n, b, n: keep }), { who: name(c) });
    n = keep;
  }
  const i = Math.ceil(n / 2);
  ctx.log('act', msg('log.surge', { n, _text: `surge.${i}` }), { who: name(c) });
  SURGE[i]?.(ctx, c);
  return i;
}
