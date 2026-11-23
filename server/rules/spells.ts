// Spellcasting: slots and upcasting, rituals, concentration, lasting effects with durations in rounds,
// end-of-turn saves, auras, marks and smites, repeatable spells (Spiritual Weapon), reactions (Shield,
// Hellish Rebuke) and Dispel Magic. Spell data: shared/spells/; combat.ts calls in through castSpell and
// the turn/rest hooks, core.ts through `spellHooks` (damage, conditions, attack rolls).
// Areas that stay (Moonbeam, Cloudkill, Spirit Guardians, the walls...) are zones: server/rules/zones.ts.
// shortcut: sheets' known/prepared limits aren't checked; upgrade with the class framework's spell lists.
import type { Character, Id, ReactionAsk, SpellEffect, Token } from '../../shared/types.ts';
import { SPELLS, checkBonus, dayKey, innateOf, rangeOf, spellCount, spellDice, statsOf, title, type SpellDef } from '../../shared/spells.ts';
import { holdingSpell, used, humanPlays } from '../../shared/hotbar.ts';
import { answerFeature, hooks as classHooks, type CastingInfo } from './classes.ts';
import { msg } from '../../shared/i18n/index.ts';
import { answerOpportunity } from './opportunity.ts';
import { giveAway } from '../sight.ts';
import { zoneCast, zoneShift, zoneTurnEnd, zoneTurnStart } from './zones.ts';
import { charOfToken, controls, newId, refuse, tokenOf, tokenOfChar, type Ctx, type Handler, type Result } from '../table.ts';
import {
  addCond, applyHit, attackRoll, bodies, checkRoll, dropConds, freeAt, ftPer, gap, pointFt, has, heal, hostile, inArea, isOut, name, rollEv,
  rollMods, saveRoll, settle, signed, spellHooks, type Hit,
} from './core.ts';

type Refusal = string;
const isRefusal = (x: unknown): x is Refusal => typeof x === 'string';
/** Conditions that end concentration (and stop a creature from acting). */
export const INCAP = ['asleep', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'down', 'dead'];
const spKey = (key: string) => (key.startsWith('item:') ? `item.${key.slice(5)}` : `sp.${key}`); // potion effects: 'item:<key>'
const condsOf = (sp: SpellDef) => (sp.cond ? sp.cond.split(',') : []);
const up = (sp: SpellDef, slot: number): Record<string, string | number> => (slot > sp.lvl && sp.lvl > 0 ? { _up: 'frag.upcast', slot } : { _up: '' });

/* ------------------------------------------------------------------ slots */

const slotsMax = (c: Character) => statsOf(c).slotsMax;
const slotLeft = (c: Character, l: number) => (slotsMax(c)[l - 1] || 0) - used(c, `slot${l}`);

/** The slot to spend: the asked one (validated) or the lowest free one at or above the spell's level. */
function pickSlot(c: Character, lvl: number, want?: number): number | Refusal {
  if (want !== undefined && want !== null) {
    const w = Math.round(Number(want));
    if (!(w >= lvl)) return refuse('err.slotTooLow', { lvl });
    if (slotLeft(c, w) <= 0) return refuse('err.noSlotLevel', { slot: w });
    return w;
  }
  for (let l = lvl; l <= slotsMax(c).length; l++) if (slotLeft(c, l) > 0) return l;
  return refuse('err.noSlot');
}
const spendSlot = (c: Character, l: number) => void ((c.resources ??= {})[`slot${l}`] = used(c, `slot${l}`) + 1);

/* ---------------------------------------------------------------- effects */

const effectsOf = (c: Character) => (c.effects ??= []);
export const activeOf = (c: Character, key: string) => c.effects?.find(e => e.spell === key);
export const concOf = (c: Character) => c.effects?.find(e => e.conc);

/** Does another effect still put this condition on that creature? */
export function condHeld(ctx: Ctx, charId: Id, cond: string, except: SpellEffect) {
  return Object.values(ctx.state.characters).some(x => x.effects?.some(e => e !== except && e.targets.includes(charId) && e.conds?.includes(cond)));
}

/** Ends an effect: its conditions come off, Aid's hit points go, the caster stops concentrating. */
export function endEffect(ctx: Ctx, caster: Character, e: SpellEffect, quiet = false) {
  const s = ctx.state;
  caster.effects = (caster.effects || []).filter(x => x !== e);
  for (const id of e.targets) {
    const t = s.characters[id];
    if (!t) continue;
    for (const cond of e.conds || []) if (!condHeld(ctx, id, cond, e)) dropConds(t, x => x === cond);
    if (e.hp) {
      t.sheet.hp.max = Math.max(1, t.sheet.hp.max - e.hp);
      t.sheet.hp.cur = Math.min(t.sheet.hp.cur, t.sheet.hp.max);
    }
  }
  if (e.self?.length) dropConds(caster, x => e.self!.includes(x));
  if (e.conc && !concOf(caster)) dropConds(caster, x => x === 'concentrating');
  if (!quiet) ctx.log('act', msg('log.spEnds', { _sp: spKey(e.spell), name: name(caster) }));
}

/** Drops the caster's concentration spell (a new one, damage, being knocked out). */
export function endConcentration(ctx: Ctx, c: Character, lost = false) {
  const e = concOf(c);
  if (!e) return;
  if (lost) ctx.log('act', msg('log.concLost', { name: name(c), _sp: spKey(e.spell) }));
  endEffect(ctx, c, e, lost);
}

/** Puts every remaining effect's conditions back (after a fight or a rest swept the fight conditions). */
export function reapply(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) {
    for (const e of c.effects || []) {
      for (const id of e.targets) for (const cond of e.conds || []) if (ctx.state.characters[id]) addCond(ctx.state.characters[id], cond);
      for (const cond of e.self || []) addCond(c, cond);
      if (e.conc) addCond(c, 'concentrating');
    }
  }
}

/* ------------------------------------------------------------ turn hooks */

/** The start of a creature's turn: its effects count down (Shield ends here), Heroism tops up, zones act. */
export function spellTurnStart(ctx: Ctx, c: Character) {
  const s = ctx.state;
  for (const e of [...(c.effects || [])]) if (--e.left <= 0) endEffect(ctx, c, e);
  zoneTurnStart(ctx, c);
  if (isOut(c)) return;
  for (const x of Object.values(s.characters)) {
    for (const e of x.effects || []) if (e.spell === 'heroism' && e.targets.includes(c.id)) c.sheet.hp.temp = Math.max(c.sheet.hp.temp, statsOf(x).castMod);
  }
}

/** The end of a creature's turn: it saves again against effects that allow it (Hold Person). */
export function spellTurnEnd(ctx: Ctx, c: Character) {
  const s = ctx.state;
  zoneTurnEnd(ctx, c);
  for (const x of Object.values(s.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (!e.save || !e.targets.includes(c.id) || has(c, 'dead')) continue;
      const sv = saveRoll(ctx, c, e.save.ab, e.conds, e.save.dc);
      const ok = sv >= e.save.dc;
      ctx.log('roll', msg('log.repeatSave', { name: name(c), _sp: spKey(e.spell), sv, dc: e.save.dc, _ab: `ab.${e.save.ab}`, _res: ok ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
      if (!ok) {
        const sp = SPELLS[e.spell];
        if (sp?.tick) {
          const n = Math.max(0, rollEv(ctx, name(x), `${title(e.spell)} damage`, spellDice(sp, e.slot, statsOf(x).castLevel, sp.tick)).total);
          settle(ctx, `${name(x)}: ${title(e.spell)}`, [{ char: c.id, damage: n, type: sp.type, by: x.id, spell: true }]);
        }
        continue;
      }
      e.targets = e.targets.filter(id => id !== c.id);
      for (const cond of e.conds || []) if (!condHeld(ctx, c.id, cond, e)) dropConds(c, y => y === cond);
      if (!e.targets.length) endEffect(ctx, x, e);
    }
  }
  // a reaction nobody answered in time is declined
  for (const x of Object.values(s.characters)) if (x.ask) answer(ctx, x, false, true);
}

/** A fight ended: spells of a minute or less are over, the longer ones keep their conditions. */
export function spellFightOver(ctx: Ctx) {
  for (const c of Object.values(ctx.state.characters)) for (const e of [...(c.effects || [])]) if (e.left <= 10) endEffect(ctx, c, e, true);
  for (const c of Object.values(ctx.state.characters)) c.ask = undefined;
  reapply(ctx);
}

/** A rest: a long one ends every spell of the resting casters, a short one (an hour) those up to an hour. */
export function spellRested(ctx: Ctx, chars: Character[], kind: 'short' | 'long') {
  for (const c of chars) for (const e of [...(c.effects || [])]) if (kind === 'long' || e.left <= 600) endEffect(ctx, c, e, true);
  reapply(ctx);
}

/* ------------------------------------------------------------ core hooks */

/** Concentration: damage asks for a CON save (DC 10 or half the damage); 0 HP ends it. */
spellHooks.damaged = (ctx, c, n) => {
  const e = concOf(c);
  if (!e || n <= 0) return;
  if (isOut(c) || INCAP.some(x => has(c, x))) return endConcentration(ctx, c, true);
  if (classHooks.keepFocus(ctx, c, e.spell)) return; // Focused Conjuration
  const dc = Math.max(10, Math.floor(n / 2));
  const sv = saveRoll(ctx, c, 'con', ['concentration'], dc); // War Caster: advantage
  ctx.log('roll', msg('log.concSave', { _sp: spKey(e.spell), sv, dc, _res: sv >= dc ? 'frag.saved' : 'frag.failed' }), { who: name(c) });
  if (sv < dc) endConcentration(ctx, c, true);
};

/** Death Ward: the first drop to 0 HP stops at 1, and the ward is gone. */
spellHooks.zero = (ctx, c) => {
  if (!has(c, 'death ward')) return false;
  for (const x of Object.values(ctx.state.characters)) {
    const e = x.effects?.find(y => y.spell === 'death ward' && y.targets.includes(c.id));
    if (!e) continue;
    e.targets = e.targets.filter(id => id !== c.id);
    if (!e.targets.length) endEffect(ctx, x, e, true);
  }
  dropConds(c, x => x === 'death ward');
  ctx.log('act', msg('log.deathWard', { name: name(c) }));
  return true;
};

/** Incapacitated (asleep, paralyzed, stunned...) creatures stop concentrating. */
spellHooks.cond = (ctx, c, cond) => {
  if (INCAP.includes(cond)) endConcentration(ctx, c, true);
};

/** Extra damage dice of the attacker's marks on a hit (Hex, Hunter's Mark, Divine Favor, smites). */
spellHooks.marks = (ctx, att, targetTok, spell) => {
  const out: { expr: string; names: string[] } = { expr: '', names: [] };
  const spent: SpellEffect[] = [];
  for (const m of att.conditions.filter(x => x.startsWith('mark:'))) {
    const [, key, on] = m.split(':');
    const sp = SPELLS[key];
    if (!sp || (on !== '*' && on !== targetTok)) continue;
    if (spell && (sp.weaponOnly || key !== 'hex')) continue; // only Hex adds to spell attacks
    const e = activeOf(att, key);
    out.expr += `+${spellDice(sp, e?.slot ?? sp.lvl, 1, sp.dice || '1d4')}`;
    out.names.push(key);
    if (sp.once && e) spent.push(e);
  }
  for (const e of spent) endEffect(ctx, att, e);
  return out;
};

/** Can this creature cast this reaction spell right now (known, a slot, its reaction, awake)? */
function canReact(ctx: Ctx, c: Character, key: string) {
  const per = innateOf(c.sheet, key);
  if ((per === undefined && !c.sheet.spells.some(x => x.trim().toLowerCase() === key)) || isOut(c) || INCAP.some(x => has(c, x))) return false;
  const eco = ctx.state.combat?.economy[c.id];
  if (eco && !eco.reaction) return false;
  if (per !== undefined) return !per || used(c, dayKey(key)) < per;
  return !isRefusal(pickSlot(c, SPELLS[key].lvl));
}
/** A player at the table answers their own reactions; everyone else (AI, NPCs) decides at once. */
const asks = (ctx: Ctx, c: Character) => humanPlays(ctx.state, c);

/** Shield: when a hit would miss against AC + 5. Returns 'miss' (cast at once), 'ask' (the player is
 *  asked; the hit waits in `c.ask`) or nothing. */
spellHooks.hit = (ctx, att, tgt, total, ac) => {
  if (total >= ac + 5 || tgt.ask || !canReact(ctx, tgt, 'shield')) return;
  if (asks(ctx, tgt)) {
    tgt.ask = { id: newId('r'), spell: 'shield', by: att.id, byName: name(att), total, ac };
    ctx.log('act', msg('log.reactWait', { name: name(tgt), _sp: spKey('shield') }));
    return 'ask';
  }
  castReaction(ctx, tgt, 'shield', []);
  return 'miss';
};

/** Hellish Rebuke: when damaged by a creature within 60 ft (in a fight). */
spellHooks.hurt = (ctx, c, by) => {
  const s = ctx.state, att = s.characters[by];
  if (!s.combat || !att || att.id === c.id || has(att, 'dead') || c.ask || !canReact(ctx, c, 'hellish rebuke')) return;
  const me = tokenOfChar(s, c.id), them = tokenOfChar(s, att.id);
  if (!me || !them || gap(s, me, them) > 60) return;
  if (asks(ctx, c)) {
    c.ask = { id: newId('r'), spell: 'hellish rebuke', by: att.id, byName: name(att) };
    ctx.log('act', msg('log.reactWait', { name: name(c), _sp: spKey('hellish rebuke') }));
    return;
  }
  castReaction(ctx, c, 'hellish rebuke', [them]);
};

function castReaction(ctx: Ctx, c: Character, key: string, targets: Token[]) {
  const me = tokenOfChar(ctx.state, c.id);
  if (!me) return;
  const r = castSpell(ctx, c, me, key, targets, {});
  if (isRefusal(r)) return;
  const eco = ctx.state.combat?.economy[c.id];
  if (eco) eco.reaction = false;
  if (key === 'shield') ctx.log('act', msg('log.shieldUp', { _sp: spKey(key), ac: acNow(c) }), { who: name(c) });
}
const acNow = (c: Character) => c.sheet.ac + (has(c, 'shield') ? 5 : 0); // only for the log line

/** A player's answer to a reaction offer (also used to decline what nobody answered). */
function answer(ctx: Ctx, c: Character, yes: boolean, expired = false) {
  const ask = c.ask as ReactionAsk;
  c.ask = undefined;
  if (ask.oa) return answerOpportunity(ctx, c, ask.oa, yes, expired); // the walk goes on after it
  if (ask.feature) return void (yes && answerFeature(ctx, c, ask.feature, ask.by)); // a class reaction
  const yesOk = yes && canReact(ctx, c, ask.spell);
  if (ask.spell === 'shield') {
    if (yesOk) {
      castReaction(ctx, c, 'shield', []);
      const tok = tokenOfChar(ctx.state, c.id);
      if (tok) ctx.emit({ type: 'damage', token: tok.id, amount: 0, miss: true });
    } else if (ask.hit) applyHit(ctx, ask.hit as Hit);
  } else if (yesOk) {
    const them = tokenOfChar(ctx.state, ask.by);
    if (them) castReaction(ctx, c, ask.spell, [them]);
  }
}

/** Escape (an action): a STR check (Black Tentacles: STR or DEX, the better) against the spell's DC frees the creature. */
export function escapeSpell(ctx: Ctx, c: Character): Result {
  const h = holdingSpell(ctx.state, c);
  if (!h) return refuse('err.nothingToEscape');
  const dc = h.e.dc ?? statsOf(h.x).spellDc;
  const key = SPELLS[h.e.spell].escape === 'strdex' && checkBonus(c.sheet, 'acrobatics') > checkBonus(c.sheet, 'athletics') ? 'acrobatics' : 'athletics';
  const total = checkRoll(ctx, c, key, `Escape ${title(h.e.spell)} (DC ${dc})`).total;
  const ok = total >= dc;
  ctx.log('roll', msg(ok ? 'log.escapeOk' : 'log.escapeFail', { _sp: spKey(h.e.spell), total, dc }), { who: name(c) });
  if (ok) {
    h.e.targets = h.e.targets.filter(id => id !== c.id);
    for (const k of h.e.conds || []) if (!condHeld(ctx, c.id, k, h.e)) dropConds(c, y => y === k);
  }
  return { data: { escaped: ok, total } };
}

export const spellHandlers: Record<string, Handler> = {
  /** A player answers "Use Shield?" / "Hellish Rebuke?": { char, use }. */
  react(ctx, a: { char: Id; use: boolean }) {
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notYourChar');
    if (!c.ask) return refuse('err.nothingToReact');
    answer(ctx, c, !!a.use);
    return { data: { used: !!a.use } };
  },
};

/* ---------------------------------------------------------------- casting */

const nameOfTok = (ctx: Ctx, t: Token) => charOfToken(ctx.state, t.id)?.sheet.name || t.name || '?';
const tooFar = (ctx: Ctx, me: Token, t: Token, ft: number, what: string) => {
  const d = gap(ctx.state, me, t);
  return d > ft ? refuse('err.tooFarTo', { name: nameOfTok(ctx, t), d, what, ft }) : undefined;
};
function living(ctx: Ctx, list: Token[]): Character[] | Refusal {
  const chars = list.map(t => charOfToken(ctx.state, t.id));
  if (chars.some(x => !x)) return refuse('err.notCreature');
  if (chars.some(x => has(x!, 'dead'))) return refuse('err.pickLiving');
  return chars as Character[];
}

export function aimPoint(me: Token, a: { at?: [number, number]; dir?: string }): [number, number] | undefined {
  if (Array.isArray(a.at) && a.at.length === 2) return [Math.round(Number(a.at[0])), Math.round(Number(a.at[1]))];
  const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[String(a.dir)] as [number, number] | undefined;
  return d ? [me.x + d[0] * me.size, me.y + d[1] * me.size] : undefined;
}

export interface CastOpts {
  at?: [number, number];
  dir?: string;
  slot?: number; // the slot level to spend (upcasting); default: the lowest free one
  ritual?: boolean; // out of a fight, a ritual spell takes no slot
  meta?: string[]; // cast options (Metamagic), checked by the class hooks (`casting`)
  fromItem?: { level: number; dc?: number; atk?: number; noConc?: boolean }; // cast from a magic item (server/rules/items.ts): at this level, no slot; its own DC / attack bonus
}

/** Is the mark of this spell free to move (its creature is down, dead or gone)? */
export function markMovable(s: Ctx['state'], c: Character, key: string) {
  const m = c.conditions.find(x => x.startsWith(`mark:${key}:`));
  if (!m || !activeOf(c, key)) return false;
  const t = tokenOf(s, m.split(':')[2]);
  const tc = t && charOfToken(s, t.id);
  return !tc || isOut(tc);
}

/** Casts a spell from the bar (or as a reaction): checks the cast time, spends the slot, swaps the
 *  concentration, resolves it and records what lasts. */
export function castSpell(ctx: Ctx, c: Character, me: Token, key: string, targets: Token[], a: CastOpts): Result {
  const it = a.fromItem;
  if (!it || (it.dc === undefined && it.atk === undefined)) return cast(ctx, c, me, key, targets, a);
  // an item's own save DC / attack bonus: the sheet's creature spellcasting for the length of this cast
  const keep = c.sheet.spellcasting, st = statsOf(c);
  c.sheet.spellcasting = { ability: (st.castAb as 'int' | 'wis' | 'cha') || 'int', dc: it.dc ?? st.spellDc, atk: it.atk ?? st.spellAtk, fixed: true, ...(keep?.level ? { level: keep.level } : {}) };
  try {
    return cast(ctx, c, me, key, targets, a);
  } finally {
    if (keep) c.sheet.spellcasting = keep;
    else delete c.sheet.spellcasting;
  }
}

function cast(ctx: Ctx, c: Character, me: Token, key: string, targets: Token[], a: CastOpts): Result {
  const s = ctx.state;
  // class hooks (Metamagic) may refuse, or change the spell for this cast only (range, duration, targets)
  const pre: CastingInfo = { ctx, c, me, key, sp: SPELLS[key], targets, slot: a.slot, meta: a.meta };
  const no = classHooks.casting(pre);
  if (no) return no;
  const sp = a.fromItem?.noConc && pre.sp.conc ? { ...pre.sp, conc: false } : pre.sp; // Ring of Invisibility, potions: no concentration
  const active = activeOf(c, key);
  const again = !!(sp.again && active);
  const moveMark = sp.kind === 'mark' && !sp.self && markMovable(s, c, key);
  let slot = 0;
  if (a.fromItem) slot = Math.max(sp.lvl, a.fromItem.level); // a magic item: its level, no slot
  else if (a.ritual) {
    if (!sp.ritual) return refuse('err.notRitual');
    if (s.combat) return refuse('err.ritualFight');
    slot = sp.lvl;
  } else if (again || moveMark) slot = active!.slot;
  else {
    if (s.combat && !['action', 'bonus', 'reaction'].includes(sp.time)) return refuse('err.castTimeFight');
    const per = innateOf(c.sheet, key);
    if (per !== undefined) {
      // a creature's innate spell: no slot, at its own level, one of today's uses
      if (per > 0 && used(c, dayKey(key)) >= per) return refuse('err.noneLeft');
      if (per > 0) (c.resources ??= {})[dayKey(key)] = used(c, dayKey(key)) + 1;
      slot = sp.lvl;
    } else if (sp.lvl) {
      const r = pickSlot(c, sp.lvl, a.slot);
      if (isRefusal(r)) return r;
      slot = r;
      spendSlot(c, slot);
    }
  }
  // a new concentration spell ends the old one (and a recast replaces the same spell's effect)
  if (!again && !moveMark) {
    if (sp.conc) endConcentration(ctx, c);
    else if (active && sp.rounds) endEffect(ctx, c, active, true);
  }
  const alive = Object.values(s.characters).filter(x => !has(x, 'dead')).map(x => x.id);
  if (a.at || targets.some(t => t.id !== me.id)) giveAway(c, me); // casting at someone gives the caster's square away
  const r = resolve(ctx, c, me, key, sp, slot, targets, a, again, moveMark);
  if (isRefusal(r)) return r;
  classHooks.cast({ ctx, c, key, slot, killed: alive.filter(id => s.characters[id] && has(s.characters[id], 'dead')) }); // Arcane Ward, Grim Harvest
  if (a.ritual) ctx.log('act', msg('log.spRitual', { _sp: spKey(key) }), { who: name(c) });
  const hold = r.hold;
  if (again && active && hold.targets.length) {
    active.targets = [...new Set([...active.targets, ...hold.targets])];
    const conds = condsOf(sp);
    if (conds.length) active.conds = conds;
    if (sp.repeat && active.conds) active.save ??= { ab: sp.repeat, dc: statsOf(c).spellDc };
  }
  if (!again && !moveMark && sp.rounds > 0 && (sp.conc || hold.targets.length || hold.self?.length || hold.hp || sp.aura || sp.again || sp.zone)) {
    const e: SpellEffect = { id: newId('e'), spell: key, slot, left: sp.rounds, targets: hold.targets };
    if (sp.conc) e.conc = true;
    const conds = condsOf(sp);
    if (conds.length && hold.targets.length) e.conds = conds;
    if (hold.self?.length) e.self = hold.self;
    if (sp.repeat && e.conds) e.save = { ab: sp.repeat, dc: statsOf(c).spellDc };
    if (hold.hp) e.hp = hold.hp;
    if (sp.aura || sp.zone || sp.escape) e.dc = statsOf(c).spellDc;
    if (hold.on) e.on = hold.on;
    if (sp.zone) e.zone = { at: hold.at || [me.x, me.y], from: { x: me.x, y: me.y, size: me.size } };
    effectsOf(c).push(e);
    if (e.conc) addCond(c, 'concentrating');
    if (e.zone) zoneCast(ctx, c, e);
  }
  return { data: r.data };
}

interface Hold {
  targets: Id[]; // creatures holding the spell's conditions
  self?: string[];
  hp?: number;
  on?: Id;
  at?: [number, number]; // where a zone was aimed
}
type Resolved = { data: unknown; hold: Hold } | Refusal;

function resolve(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, slot: number, targets: Token[], a: CastOpts, again: boolean, moveMark: boolean): Resolved {
  const s = ctx.state, st = statsOf(c), who = name(c), nm = title(key);
  let dmg = spellDice(sp, slot, st.castLevel);
  if (dmg && sp.mod && st.castMod) dmg += signed(st.castMod);
  const n = spellCount(sp, slot, st.castLevel);
  const cast = (target?: Token, at?: [number, number]) => {
    ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: target?.id, at });
    ctx.emit({ type: 'fx', fx: key, from: me.id, to: target?.id, at });
  };
  const inRange = (list: Token[]) => list.map(t => tooFar(ctx, me, t, rangeOf(c, key) || 5, nm)).find(Boolean);
  const unique = () => [...new Set(targets)].slice(0, n);
  // Acid Splash, Chain Lightning: the others near the first; Mass Cure Wounds: all inside one sphere
  const spread = (list: Token[]) => {
    const bad = sp.near ? list.slice(1).find(t => gap(s, list[0], t) > sp.near!) : sp.sphere ? list.find(a => list.some(b => gap(s, a, b) >= sp.sphere! * 2)) : undefined;
    return bad ? refuse(sp.near ? 'err.tooFarFromFirst' : 'err.notInSphere', { name: nameOfTok(ctx, bad), ft: sp.near || sp.sphere || 0 }) : undefined;
  };
  const lineUp = up(sp, slot);
  const conds = condsOf(sp);
  const none: Hold = { targets: [] };

  switch (sp.kind) {
    case 'atk': {
      if (sp.noFirst && !again) {
        cast();
        ctx.log('act', msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { ready: nm }, hold: none };
      }
      if (!targets.length) return refuse('err.pickTarget');
      if (targets.some(t => t.id === me.id)) return refuse('err.attackSelf');
      const ok = living(ctx, targets);
      if (isRefusal(ok)) return ok;
      const far = inRange(targets);
      if (far) return far;
      // rays and beams: one attack each, at the picked targets in order (the last one gets the rest)
      const rays = Array.from({ length: n }, (_, i) => targets[Math.min(i, targets.length - 1)]);
      const hits = rays.map(t => {
        const tc = charOfToken(s, t.id)!;
        const h = attackRoll(ctx, c, me, tc, t, { name: nm, bonus: st.spellAtk, dmg: dmg || '0', type: sp.type || '', melee: (sp.range || 5) <= 5, spell: true });
        if (!h.miss && !h.held && sp.cond) h.cond = sp.cond;
        return h;
      });
      settle(ctx, `${who}: ${nm} -> ${[...new Set(rays.map(t => nameOfTok(ctx, t)))].join(', ')}`, hits);
      const landed = hits.filter(h => !h.miss && !h.held);
      if (sp.drain) {
        const back = Math.floor(landed.reduce((t, h) => t + h.damage, 0) / 2);
        if (back) heal(ctx, c, back, nm);
      }
      const data = rays.length === 1
        ? { target: nameOfTok(ctx, rays[0]), hit: !hits[0].miss, crit: !!hits[0].crit, damage: hits[0].damage }
        : { rays: hits.map((h, i) => ({ target: nameOfTok(ctx, rays[i]), hit: !h.miss, damage: h.damage })) };
      return { data, hold: { targets: conds.length ? [...new Set(landed.map(h => h.char))] : [], on: rays[0].id } };
    }
    case 'save': {
      const list = unique();
      if (!list.length) return refuse('err.pickTarget');
      const far = inRange(list) || spread(list);
      if (far) return far;
      const chars = living(ctx, list);
      if (isRefusal(chars)) return chars;
      let rolled = 0;
      if (dmg) {
        const wounded = sp.hurt && chars[0].sheet.hp.cur < chars[0].sheet.hp.max; // Toll the Dead
        rolled = Math.max(0, rollEv(ctx, who, `${nm} damage`, wounded ? spellDice(sp, slot, st.castLevel, sp.hurt) : dmg).total);
      }
      list.forEach(t => cast(t));
      const r = saves(ctx, c, key, sp, chars, rolled, st.spellDc, slot);
      return { data: r.data, hold: { targets: r.failed } };
    }
    case 'area': {
      const at = sp.origin === 'self' && sp.shape === 'circle' ? ([me.x, me.y] as [number, number]) : aimPoint(me, a);
      if (!at) return refuse('err.aim');
      if (sp.origin === 'point') {
        const d = pointFt(s, me, at);
        if (d > (sp.range || 0)) return refuse('err.tooFarFor', { d, what: nm, ft: sp.range || 0 });
      }
      if (sp.zone && again) {
        // Moonbeam, Flaming Sphere: move the zone (and ram); no slot
        const moved = zoneShift(ctx, c, me, activeOf(c, key)!, at);
        if (isRefusal(moved)) return moved;
        cast(undefined, at);
        ctx.log('act', msg('log.zoneMoved', { _sp: spKey(key) }), { who });
        return { data: { moved: at, hit: moved }, hold: none };
      }
      if (sp.zone && !sp.zone.on.includes('cast')) {
        // it appears and acts later (entering, a turn start or end inside)
        cast(undefined, at);
        ctx.log('act', msg('log.zoneUp', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { zone: at }, hold: { targets: [], at } };
      }
      let inside = bodies(s).filter(b => !has(b.c, 'dead') && inArea(s, sp.shape!, sp.size!, sp.origin!, me, at, b.t, sp.width) && (!sp.foes || hostile(c, b.c)));
      if (sp.foes && sp.count) inside = inside.slice(0, n); // Slow: up to six of the caster's choice
      cast(undefined, at);
      if (!inside.length) {
        ctx.log('act', msg('log.spNobody', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { targets: [] }, hold: { targets: [], at } };
      }
      if (sp.pool) {
        // Sleep, Color Spray: rolled hit points worth of creatures, the weakest first
        let pool = rollEv(ctx, who, `${nm} (HP)`, dmg).total;
        const hits: Hit[] = [];
        for (const b of inside.filter(b => !isOut(b.c)).sort((x, y) => x.c.sheet.hp.cur - y.c.sheet.hp.cur)) {
          if (b.c.sheet.hp.cur > pool) break;
          pool -= b.c.sheet.hp.cur;
          hits.push({ char: b.c.id, damage: 0, cond: sp.cond });
        }
        const names = hits.map(h => name(s.characters[h.char]));
        ctx.log('act', names.length ? msg('log.spPool', { _sp: spKey(key), ...lineUp, _cond: conds.map(x => `cond.${x}`).join(','), names: names.join(', ') }) : msg('log.spPoolNone', { _sp: spKey(key), ...lineUp }), { who });
        settle(ctx, `${who}: ${nm}`, hits);
        return { data: { affected: names }, hold: { targets: hits.map(h => h.char) } };
      }
      const rolled = dmg ? Math.max(0, rollEv(ctx, who, `${nm} damage`, dmg).total) : 0;
      if (!sp.save) {
        // no save (Cloud of Daggers, Hunger of Hadar): everyone inside takes it
        settle(ctx, `${who}: ${nm}`, inside.map(b => ({ char: b.c.id, damage: rolled, type: sp.type, cond: sp.cond, spell: true })));
        return { data: { affected: inside.map(b => name(b.c)), damage: rolled }, hold: { targets: conds.length ? inside.map(b => b.c.id) : [], at } };
      }
      const r = saves(ctx, c, key, sp, inside.map(b => b.c), rolled, st.spellDc, slot);
      return { data: r.data, hold: { targets: r.failed, at } };
    }
    case 'auto': {
      // Magic Missile: one dart per pick (repeats allowed; the last pick gets the rest), one damage roll
      if (!targets.length) return refuse('err.pickTarget');
      const far = inRange(targets);
      if (far) return far;
      const ok = living(ctx, targets);
      if (isRefusal(ok)) return ok;
      const darts = Array.from({ length: n }, (_, i) => targets[Math.min(i, targets.length - 1)]);
      const each = rollEv(ctx, who, n > 1 ? `${nm} (each dart)` : nm, dmg).total;
      const per = new Map<Id, number>();
      for (const t of darts) {
        const tc = charOfToken(s, t.id)!;
        per.set(tc.id, (per.get(tc.id) || 0) + each);
        cast(t);
      }
      ctx.log('act', msg('log.spDarts', { _sp: spKey(key), ...lineUp, hits: [...per].map(([id, d]) => `${name(s.characters[id])} ${d}`).join(', '), type: String(sp.type) }), { who });
      settle(ctx, `${who}: ${nm}`, [...per].map(([char, d]) => ({ char, damage: d, type: sp.type, by: c.id, spell: true })));
      return { data: { damage: Object.fromEntries([...per].map(([id, d]) => [name(s.characters[id]), d])) }, hold: { targets: [], on: darts[0].id } };
    }
    case 'heal': {
      if (sp.noFirst && !again) {
        cast();
        ctx.log('act', msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
        return { data: { ready: nm }, hold: none };
      }
      if (sp.special === 'revivify') {
        const t = targets[0];
        const tc = t && charOfToken(s, t.id);
        if (!t || !tc) return refuse('err.pickTarget');
        const far = inRange([t]);
        if (far) return far;
        if (!has(tc, 'dead')) return refuse('err.notDead', { name: name(tc) });
        cast(t);
        tc.sheet.hp.cur = 1;
        tc.deathSaves = undefined;
        dropConds(tc, x => x === 'dead' || x === 'down' || x === 'stable');
        ctx.log('act', msg('log.revive', { name: name(tc) }), { who });
        return { data: { revived: name(tc) }, hold: none };
      }
      const list = targets.length ? unique() : [me];
      const far = inRange(list.filter(t => t !== me)) || spread(list);
      if (far) return far;
      const chars = list.map(t => charOfToken(s, t.id));
      if (chars.some(x => !x)) return refuse('err.notCreature');
      const dead = chars.find(x => has(x!, 'dead'));
      if (dead) return refuse('err.isDead', { name: name(dead) });
      const bonus = sp.noMod ? 0 : st.castMod + (st.life ? 2 + slot : 0);
      const amount = Math.max(1, rollEv(ctx, who, `${nm} -> ${chars.map(x => name(x!)).join(', ')}`, `${dmg}${bonus ? signed(bonus) : ''}`).total);
      list.forEach(t => cast(t));
      for (const x of chars as Character[]) {
        heal(ctx, x, amount, nm);
        for (const cond of sp.cures || []) {
          if (!has(x, cond)) continue;
          dropConds(x, y => y === cond);
          ctx.log('act', msg('log.spCured', { name: name(x), _cond: `cond.${cond}` }));
        }
      }
      return { data: { targets: chars.map(x => name(x!)), healed: amount }, hold: none };
    }
    case 'buff': {
      const list = sp.range === 0 || !targets.length ? [me] : unique();
      const far = inRange(list.filter(t => t !== me));
      if (far) return far;
      const chars = list.map(t => charOfToken(s, t.id));
      if (chars.some(x => !x)) return refuse('err.notCreature');
      if (key === 'spare the dying' && !chars.every(x => has(x!, 'down'))) return refuse('err.spareTheDying');
      const extra = sp.lvl ? Math.max(0, slot - sp.lvl) : 0;
      const hp = sp.maxHp ? sp.maxHp + extra * (sp.up?.hp || 0) : 0;
      list.forEach(t => cast(t));
      const self = chars.length === 1 && chars[0] === c;
      ctx.log('act', self ? msg('log.spSelf', { _sp: spKey(key), ...lineUp }) : msg('log.spOn', { _sp: spKey(key), ...lineUp, targets: chars.map(x => name(x!)).join(', ') }), { who });
      for (const x of chars as Character[]) {
        for (const cond of conds) addCond(x, cond, ctx); // immunities and auras apply (logged)
        for (const cond of sp.cures || []) {
          if (!has(x, cond)) continue;
          dropConds(x, y => y === cond);
          ctx.log('act', msg('log.spCured', { name: name(x), _cond: `cond.${cond}` }));
        }
        if (hp) {
          x.sheet.hp.max += hp;
          x.sheet.hp.cur += hp;
          ctx.log('act', msg('log.spMaxHp', { name: name(x), n: hp }));
        }
        if (sp.temp) {
          const t = rollEv(ctx, who, `${nm} (temp HP)`, sp.temp).total + extra * (sp.up?.temp || 0);
          x.sheet.hp.temp = Math.max(x.sheet.hp.temp, t);
          ctx.log('act', msg('log.spTemp', { name: name(x), n: t }));
        }
      }
      return { data: { targets: chars.map(x => name(x!)) }, hold: { targets: (conds.length && key !== 'spare the dying') || hp ? chars.map(x => x!.id) : [], hp } };
    }
    case 'mark': {
      let on = '*';
      if (!sp.self) {
        const t = targets[0];
        if (!t) return refuse('err.pickTarget');
        const ok = living(ctx, [t]);
        if (isRefusal(ok)) return ok;
        const far = tooFar(ctx, me, t, sp.range || 90, nm);
        if (far) return far;
        on = t.id;
      }
      const cond = `mark:${key}:${on}`;
      dropConds(c, x => x.startsWith(`mark:${key}:`));
      c.conditions.push(cond);
      const t = on === '*' ? undefined : tokenOf(s, on);
      cast(t);
      if (moveMark) {
        activeOf(c, key)!.self = [cond];
        ctx.log('act', msg('log.spMoveMark', { _sp: spKey(key), target: nameOfTok(ctx, t!) }), { who });
      } else ctx.log('act', t ? msg('log.spOn', { _sp: spKey(key), ...lineUp, targets: nameOfTok(ctx, t) }) : msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
      return { data: { mark: nm, on: t ? nameOfTok(ctx, t) : name(c) }, hold: { targets: [], self: [cond] } };
    }
    case 'move': {
      const at = aimPoint(me, a);
      if (!at) return refuse('err.pickSquare');
      const d = pointFt(s, me, at);
      if (d > (sp.range || 0)) return refuse('err.tooFarFor', { d, what: nm, ft: sp.range || 0 });
      if (!freeAt(s, at[0], at[1], me.size, me.id)) return refuse('err.squareTaken');
      ctx.emit({ type: 'fx', fx: key, from: me.id, at });
      Object.assign(me, { x: at[0], y: at[1] }); // a teleport: no walk, no movement used
      ctx.log('act', msg('log.spCasts', { _sp: spKey(key), ...lineUp }), { who });
      return { data: { at }, hold: none };
    }
    default: {
      if (sp.special === 'dispel') return dispel(ctx, c, me, key, sp, slot, targets);
      cast(targets[0]);
      ctx.log('act', msg('log.spNarrate', { _sp: spKey(key), ...lineUp, _text: `${spKey(key)}.text` }), { who });
      return { data: { cast: nm, narrate: true }, hold: none };
    }
  }
}

/** Saving throws against one damage roll: failed = full damage and the conditions, saved = half or none. */
export function saves(ctx: Ctx, c: Character, key: string, sp: SpellDef, chars: Character[], rolled: number, dc: number, slot = sp.lvl) {
  const hits: Hit[] = [];
  const out: Record<string, string> = {};
  const failed: Id[] = []; // failed and caught by its condition
  const failedAll: Id[] = [];
  const spared = classHooks.spare({ ctx, c, key, slot, chars }); // Sculpt Spells: they succeed without a roll
  for (const x of chars) {
    if (!sp.save) {
      // no save on the cast (Otto's Irresistible Dance): it simply happens; the repeat saves come later
      hits.push({ char: x.id, damage: rolled, type: sp.type, cond: sp.cond, by: c.id });
      out[name(x)] = 'failed';
      failedAll.push(x.id);
      if (sp.cond) failed.push(x.id);
      continue;
    }
    if (spared.has(x.id)) {
      const dmg = spared.get(x.id) || !sp.half ? 0 : Math.floor(rolled / 2);
      if (dmg) hits.push({ char: x.id, damage: dmg, type: sp.type, by: c.id });
      out[name(x)] = 'saved';
      continue;
    }
    const sv = saveRoll(ctx, x, sp.save!, sp.cond?.split(','), dc);
    const ok = sv >= dc;
    const dmg = classHooks.saveDamage({ ctx, c: x, ab: sp.save!, saved: ok, half: !!sp.half, rolled, amount: ok ? (sp.half ? Math.floor(rolled / 2) : 0) : rolled }); // Evasion
    const dealt = sp.noKill ? Math.min(dmg, Math.max(0, x.sheet.hp.cur + x.sheet.hp.temp - 1)) : dmg; // Harm leaves 1 HP
    hits.push({ char: x.id, damage: dealt, type: sp.type, cond: !ok && sp.cond ? sp.cond : undefined, by: c.id });
    out[name(x)] = ok ? 'saved' : 'failed';
    if (!ok) failedAll.push(x.id);
    if (!ok && sp.cond) failed.push(x.id);
    ctx.log('roll', msg('log.spSave', { _sp: spKey(key), target: name(x), sv, dc, dmg: dealt, type: sp.type ? ' ' + sp.type : '', _ab: `ab.${sp.save}`, _res: ok ? 'frag.saved' : 'frag.failed', _dmg: dealt ? 'frag.saveDmg' : '' }), { who: name(c) });
  }
  for (const h of hits) h.spell = true; // spell damage, also at a turn start (Spirit Guardians): Aura of Warding
  settle(ctx, `${name(c)}: ${title(key)}`, hits);
  return { data: { saves: out, damage: rolled }, failed, failedAll };
}

/** Dispel Magic on a creature: spells on it of the slot's level or lower end; higher ones need a check. */
function dispel(ctx: Ctx, c: Character, me: Token, key: string, sp: SpellDef, slot: number, targets: Token[]): Resolved {
  const s = ctx.state;
  const t = targets[0];
  const tc = t && charOfToken(s, t.id);
  if (!t || !tc) return refuse('err.pickTarget');
  const far = tooFar(ctx, me, t, sp.range || 120, title(key));
  if (far) return far;
  ctx.emit({ type: 'anim', token: me.id, anim: 'cast', target: t.id });
  ctx.emit({ type: 'fx', fx: key, from: me.id, to: t.id });
  const ended: string[] = [];
  for (const x of Object.values(s.characters)) {
    for (const e of [...(x.effects || [])]) {
      if (!e.targets.includes(tc.id) && !(x.id === tc.id && e.self?.length)) continue;
      if (e.slot > slot) {
        const dc = 10 + e.slot;
        // a spellcasting ability check: class roll hooks apply (Improved Abjuration, Jack of All Trades)
        const m = rollMods(ctx, c, 'check', statsOf(c).castAb || 'int');
        const total = rollEv(ctx, name(c), `Dispel ${title(e.spell)} (DC ${dc})`, `1d20${signed(statsOf(c).castMod)}${m.bonus}`, { adv: m.adv }).total;
        if (total < dc) {
          ctx.log('roll', msg('log.dispelFail', { _sp: spKey(e.spell), total, dc }), { who: name(c) });
          continue;
        }
      }
      endEffect(ctx, x, e, true);
      ended.push(e.spell);
    }
  }
  ctx.log('act', ended.length ? msg('log.dispel', { _spells: ended.map(spKey).join(','), name: name(tc) }) : msg('log.dispelNone', { name: name(tc) }), { who: name(c) });
  return { data: { ended: ended.map(title) }, hold: { targets: [] } };
}

